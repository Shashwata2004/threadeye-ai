"""Receiving: register deliveries (lots), review corrections and sign decisions.

Every mutation writes an audit row in the same transaction; the caller commits.
"""

from __future__ import annotations

import hashlib
import re
import tempfile
import unicodedata
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from threadeye.core.ids import uuid7
from threadeye.core.scoring.lot import LotResult, lot_verdict, required_sample
from threadeye.core.scoring.profile import LotRules, RuleProfile, default_profile, simulator_parity_profile
from threadeye.db import audit
from threadeye.db.models import (
    ROLL_CODE_SEQ,
    Blob,
    Buyer,
    Inspection,
    Lot,
    Machine,
    Roll,
    RollCorrection,
    RuleProfileRow,
    Setting,
    Supplier,
    User,
)
from threadeye.services import datasets

DEFAULT_PROFILE_NAME = "Default 4-point"
PARITY_PROFILE_NAME = "Simulator parity"


class ReceivingError(ValueError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def lock_lot(db: Session, lot_id: uuid.UUID) -> Lot:
    lot = db.get(Lot, lot_id, populate_existing=True, with_for_update=True)
    if lot is None:
        raise ReceivingError(404, "lot not found")
    return lot


# ------------------------------------------------------------------------------------------- profiles
def profile_of(row: RuleProfileRow) -> RuleProfile:
    return RuleProfile.model_validate(row.rules)


def resolve_profile(db: Session, buyer_id: uuid.UUID, profile_id: uuid.UUID | None) -> RuleProfileRow:
    if profile_id is not None:
        row = db.get(RuleProfileRow, profile_id)
        if row is None or row.status != "active":
            raise ReceivingError(422, "rule profile not found or not active")
        return row
    for_buyer = db.scalars(
        select(RuleProfileRow)
        .where(RuleProfileRow.buyer_id == buyer_id, RuleProfileRow.status == "active")
        .order_by(RuleProfileRow.version.desc())
    ).first()
    if for_buyer:
        return for_buyer
    default = db.scalars(
        select(RuleProfileRow)
        .where(
            RuleProfileRow.buyer_id.is_(None),
            RuleProfileRow.name == DEFAULT_PROFILE_NAME,
            RuleProfileRow.status == "active",
        )
        .order_by(RuleProfileRow.version.desc())
    ).first()
    if default is None:
        raise ReceivingError(422, "no active rule profile: run `threadeye seed-sample-data`")
    return default


# ------------------------------------------------------------------------------------------- lots
@dataclass(frozen=True)
class NewLot:
    challan_no: str
    supplier_id: uuid.UUID | None
    supplier_name: str | None
    buyer_id: uuid.UUID
    order_ref: str | None
    fabric_type: str
    colour: str | None
    received_at: date
    declared_rolls: int
    declared_total_yd: float | None
    rule_profile_id: uuid.UUID | None
    sampling_pct: float | None


def create_lot(db: Session, new: NewLot, actor: User, *, ip: str | None = None) -> Lot:
    if new.supplier_name is not None:
        supplier_name = new.supplier_name.strip()
        if not supplier_name:
            raise ReceivingError(422, "mill name cannot be blank")
        supplier = db.scalar(select(Supplier).where(func.lower(Supplier.name) == supplier_name.lower()))
        if supplier is None:
            supplier = Supplier(name=supplier_name)
            db.add(supplier)
            db.flush()
            audit.record(
                db,
                action="supplier.create",
                actor_user_id=actor.id,
                actor_role=actor.role,
                entity_type="supplier",
                entity_id=str(supplier.id),
                after={"name": supplier_name, "country": None},
                ip=ip,
            )
    elif new.supplier_id is not None:
        supplier = db.get(Supplier, new.supplier_id)
    else:
        raise ReceivingError(422, "select a mill or enter a new mill name")
    buyer = db.get(Buyer, new.buyer_id)
    if supplier is None:
        raise ReceivingError(422, "unknown supplier (mill)")
    if buyer is None:
        raise ReceivingError(422, "unknown buyer")
    exists = db.scalar(select(Lot.id).where(Lot.supplier_id == supplier.id, Lot.challan_no == new.challan_no.strip()))
    if exists:
        raise ReceivingError(409, "this challan is already registered for this mill")
    profile_row = resolve_profile(db, buyer.id, new.rule_profile_id)
    sampling = 100.0  # Compatibility field. Every declared roll must be examined.
    lot = Lot(
        challan_no=new.challan_no.strip(),
        supplier_id=supplier.id,
        buyer_id=buyer.id,
        order_ref=new.order_ref,
        fabric_type=new.fabric_type.strip(),
        colour=new.colour,
        received_at=new.received_at,
        declared_rolls=new.declared_rolls,
        declared_total_yd=new.declared_total_yd,
        rule_profile_id=profile_row.id,
        sampling_pct=sampling,
        is_sample_data=supplier.is_sample_data or buyer.is_sample_data,
        created_by=actor.id,
    )
    db.add(lot)
    db.flush()
    audit.record(
        db,
        action="lot.create",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="lot",
        entity_id=str(lot.id),
        after={"challan_no": lot.challan_no, "supplier": supplier.name, "declared_rolls": lot.declared_rolls},
        ip=ip,
    )
    return lot


@dataclass(frozen=True)
class NewRoll:
    mill_roll_no: str
    dye_lot: str | None
    declared_length_yd: float
    declared_width_in: float
    gsm: float | None
    id: uuid.UUID | None = None
    roll_code: str | None = None


def _code_token(value: str, limit: int | None = None) -> str:
    value = unicodedata.normalize("NFC", value).upper()
    token = "".join(char if char.isalnum() or unicodedata.category(char).startswith("M") else "-" for char in value)
    return re.sub(r"-+", "-", token).strip("-")[:limit].rstrip("-")


def roll_code_template(db: Session, lot: Lot, serial: int | None = None) -> str:
    if serial is None:
        serial = db.scalar(select(ROLL_CODE_SEQ.next_value()))
        if serial is None:
            raise RuntimeError("roll code sequence returned nothing")
    supplier = db.get(Supplier, lot.supplier_id)
    assert supplier is not None
    name = re.sub(r"\([^)]*\)", " ", supplier.name)
    words = _code_token(name).split("-")
    mill = ("".join(word[0] for word in words) if len(words) > 1 else words[0])[:8] or "MILL"
    return f"{mill}-{{roll_number}}-{lot.received_at:%Y%m%d}-{serial:06d}"


def format_roll_code(template: str, mill_roll_no: str) -> str:
    return template.replace("{roll_number}", _code_token(mill_roll_no, 64) or "ROLL")


def backfill_roll_codes(db: Session) -> list[tuple[str, str]]:
    """Assign readable codes to existing rolls while keeping their printed codes resolvable."""
    rolls = list(db.execute(select(Roll, Lot).join(Lot).order_by(Roll.id).with_for_update(of=Roll)))
    used_codes = {code for roll, _ in rolls for code in (roll.roll_code, roll.legacy_roll_code) if code is not None}
    changes = []
    for roll, lot in rolls:
        if roll.legacy_roll_code is not None:
            continue
        old_code = roll.roll_code
        suffix = re.search(r"-([0-9]{6,19})$", old_code)
        serial = int(suffix[1]) if suffix else None
        code = format_roll_code(roll_code_template(db, lot, serial), roll.mill_roll_no)
        if code == old_code:
            continue
        while code in used_codes:
            code = format_roll_code(roll_code_template(db, lot), roll.mill_roll_no)
        roll.legacy_roll_code = old_code
        roll.roll_code = code
        used_codes.add(code)
        audit.record(
            db,
            action="roll.recode",
            entity_type="roll",
            entity_id=str(roll.id),
            before={"roll_code": old_code},
            after={"roll_code": code, "legacy_roll_code": old_code},
        )
        changes.append((old_code, code))
    return changes


def add_rolls(db: Session, lot: Lot, rolls: Sequence[NewRoll], actor: User, *, ip: str | None = None) -> list[Roll]:
    lot = lock_lot(db, lot.id)
    check_roll_capacity(db, lot, len(rolls))
    numbers = [r.mill_roll_no.strip() for r in rolls]
    if any(not number for number in numbers):
        raise ReceivingError(422, "every roll needs a roll number")
    if len(set(numbers)) != len(numbers):
        raise ReceivingError(409, "the same mill roll number appears twice in this batch")
    clash = db.scalars(select(Roll.mill_roll_no).where(Roll.lot_id == lot.id, Roll.mill_roll_no.in_(numbers))).all()
    if clash:
        raise ReceivingError(409, f"already registered in this lot: {', '.join(sorted(clash))}")
    created = []
    for r, number in zip(rolls, numbers, strict=True):
        roll = Roll(
            id=r.id or uuid7(),
            lot_id=lot.id,
            roll_code=r.roll_code or format_roll_code(roll_code_template(db, lot), number),
            mill_roll_no=number,
            dye_lot=r.dye_lot,
            declared_length_yd=r.declared_length_yd,
            declared_width_in=r.declared_width_in,
            gsm=r.gsm,
            is_sample_data=lot.is_sample_data,
        )
        db.add(roll)
        created.append(roll)
    db.flush()
    audit.record(
        db,
        action="rolls.create",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="lot",
        entity_id=str(lot.id),
        after={"roll_codes": [r.roll_code for r in created], "roll_ids": [str(r.id) for r in created]},
        ip=ip,
    )
    return created


def roll_count(db: Session, lot_id: uuid.UUID) -> int:
    return int(db.scalar(select(func.count()).select_from(Roll).where(Roll.lot_id == lot_id)) or 0)


def check_roll_capacity(db: Session, lot: Lot, count: int) -> None:
    if lot.decision in ACCEPTANCE_DECISIONS:
        raise ReceivingError(409, "this challan has already been accepted")
    if roll_count(db, lot.id) + count > lot.declared_rolls:
        raise ReceivingError(409, "the number of rolls would exceed the declared roll count")


def locked_roll(db: Session, roll_id: uuid.UUID) -> Roll:
    roll = db.get(Roll, roll_id)
    if roll is None:
        raise ReceivingError(404, "roll not found")
    lot = lock_lot(db, roll.lot_id)
    if lot.status == "archived":
        raise ReceivingError(409, "Archived deliveries cannot be changed.")
    roll = db.get(Roll, roll_id, populate_existing=True, with_for_update=True)
    if roll is None:
        raise ReceivingError(404, "roll not found")
    return roll


def has_history(db: Session, roll: Roll) -> bool:
    return db.scalar(select(Inspection.id).where(Inspection.roll_id == roll.id).limit(1)) is not None


def roll_fields(roll: Roll) -> dict[str, Any]:
    return {
        field: getattr(roll, field) for field in ("mill_roll_no", "declared_length_yd", "declared_width_in", "dye_lot")
    }


def historical_fields(db: Session, roll: Roll, insp: Inspection) -> dict[str, Any]:
    if roll.revision == insp.roll_revision:
        return roll_fields(roll)
    before = db.scalar(
        select(RollCorrection.before).where(
            RollCorrection.roll_id == roll.id,
            RollCorrection.revision == insp.roll_revision,
            RollCorrection.approved.is_(True),
        )
    )
    if before is None:
        raise ReceivingError(409, "Missing roll revision")
    return dict(before)


def request_correction(
    db: Session, roll_id: uuid.UUID, proposed: dict[str, Any], reason: str, actor: User
) -> RollCorrection:
    roll = locked_roll(db, roll_id)
    if not has_history(db, roll):
        raise ReceivingError(409, "Edit the uninspected roll directly.")
    if db.scalar(select(RollCorrection.id).where(RollCorrection.roll_id == roll.id, RollCorrection.approved.is_(None))):
        raise ReceivingError(409, "A correction is already pending.")
    old = roll_fields(roll)
    if old == proposed:
        raise ReceivingError(422, "Change at least one roll detail.")
    row = RollCorrection(
        roll_id=roll.id, revision=roll.revision, before=old, proposed=proposed, reason=reason, requested_by=actor.id
    )
    db.add(row)
    db.flush()
    audit.record(
        db,
        action="roll.correction.request",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="roll",
        entity_id=str(roll.id),
        before=old,
        after={"request_id": str(row.id), "reason": reason, "proposed": proposed},
    )
    return row


def review_correction(db: Session, roll_id: uuid.UUID, request_id: uuid.UUID, approve: bool, actor: User) -> Roll:
    roll = locked_roll(db, roll_id)
    row = db.get(RollCorrection, request_id, with_for_update=True)
    if not row or row.roll_id != roll.id or row.approved is not None or row.revision != roll.revision:
        raise ReceivingError(409, "This correction is no longer pending.")
    if row.requested_by == actor.id:
        raise ReceivingError(403, "Another supervisor must review this correction.")
    if approve:
        if db.scalar(
            select(Inspection.id)
            .where(Inspection.roll_id == roll.id, Inspection.status != "aborted", Inspection.finalized_at.is_(None))
            .limit(1)
        ):
            raise ReceivingError(409, "Finish or abort the current inspection before approval.")
        if db.scalar(
            select(Roll.id).where(
                Roll.lot_id == roll.lot_id, Roll.mill_roll_no == row.proposed["mill_roll_no"], Roll.id != roll.id
            )
        ):
            raise ReceivingError(409, "This mill roll number is already in use.")
        for key, value in row.proposed.items():
            setattr(roll, key, value)
        roll.revision += 1
        roll.status = "registered"
        roll.label_printed_at = None
    row.approved = approve
    row.reviewed_at = datetime.now(UTC)
    row.reviewed_by = actor.id
    audit.record(
        db,
        action="roll.correction.approve" if approve else "roll.correction.decline",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="roll",
        entity_id=str(roll.id),
        before=row.before,
        after={"request_id": str(row.id), "revision": roll.revision, "details": roll_fields(roll)},
    )
    return roll


def update_roll(
    db: Session,
    roll_id: uuid.UUID,
    *,
    mill_roll_no: str,
    declared_length_yd: float,
    declared_width_in: float,
    dye_lot: str | None,
    actor: User,
    ip: str | None = None,
) -> Roll:
    roll = locked_roll(db, roll_id)
    if has_history(db, roll):
        raise ReceivingError(409, "Inspected roll details require a reviewed correction.")
    clash = db.scalar(
        select(Roll.id).where(Roll.lot_id == roll.lot_id, Roll.mill_roll_no == mill_roll_no, Roll.id != roll_id)
    )
    if clash is not None:
        raise ReceivingError(409, f"already registered in this lot: {mill_roll_no}")
    changes = {
        "mill_roll_no": mill_roll_no,
        "declared_length_yd": declared_length_yd,
        "declared_width_in": declared_width_in,
        "dye_lot": dye_lot,
    }
    before = {key: getattr(roll, key) for key in changes}
    for key, value in changes.items():
        setattr(roll, key, value)
    audit.record(
        db,
        action="roll.update",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="roll",
        entity_id=str(roll.id),
        before=before,
        after=changes,
        ip=ip,
    )
    return roll


def delete_lot(db: Session, lot_id: uuid.UUID, actor: User, *, ip: str | None = None) -> None:
    lot = lock_lot(db, lot_id)
    # Inspection creation holds the same roll lock when adding history.
    rolls = list(db.scalars(select(Roll).where(Roll.lot_id == lot.id).order_by(Roll.id).with_for_update()))
    if rolls and db.scalar(select(Inspection.id).where(Inspection.roll_id.in_([r.id for r in rolls])).limit(1)):
        raise ReceivingError(409, "This challan cannot be deleted because it has inspection history.")

    root = datasets.upload_root()
    paths = list((root / ".staging").glob(f"*/{lot.id.hex}"))
    dataset_ids = {datasets.upload_dataset_id(roll.id) for roll in rolls}
    registry_keys = [datasets.upload_registry_key(roll.id) for roll in rolls]
    if registry_keys:
        registrations = list(db.scalars(select(Setting).where(Setting.key.in_(registry_keys))))
        for registration in registrations:
            dataset_id = registration.value.get("dataset")
            if isinstance(dataset_id, str) and re.fullmatch(r"upload-[0-9a-f]{32}", dataset_id):
                dataset_ids.add(dataset_id)
            db.delete(registration)
        db.flush()
        shared = db.scalars(
            select(Setting.value["dataset"].astext).where(
                Setting.key.startswith("roll-video:"), Setting.value["dataset"].astext.in_(dataset_ids)
            )
        )
        for dataset_id in dataset_ids.difference(shared):
            db.execute(delete(Blob).where(Blob.key.startswith(f"datasets/{dataset_id}/")))
            cache = root / dataset_id
            if cache.is_dir():
                paths.append(cache)
    for roll in rolls:
        db.delete(roll)
    db.flush()
    db.delete(lot)
    audit.record(
        db,
        action="lot.delete",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="lot",
        entity_id=str(lot.id),
        before={"challan_no": lot.challan_no, "roll_codes": [roll.roll_code for roll in rolls]},
        ip=ip,
    )

    if not paths:
        db.commit()
        return
    # Keep files recoverable until the database deletion commits.
    with tempfile.TemporaryDirectory(dir=root) as quarantine:
        moved = []
        try:
            for index, original in enumerate(paths):
                target = Path(quarantine) / str(index)
                original.rename(target)
                moved.append((target, original))
            db.commit()
        except Exception:
            for target, original in reversed(moved):
                target.rename(original)
            raise


@dataclass(frozen=True)
class SamplingSuggestion:
    total_rolls: int
    registered_rolls: int
    suggested_count: int
    sampling_pct: float
    mill_recent_fail_rate: float | None
    mill_recent_rolls: int


def sampling_suggestion(db: Session, lot: Lot) -> SamplingSuggestion:
    total = max(lot.declared_rolls, roll_count(db, lot.id))
    # Mill history: completed inspections of this mill's rolls (verdicts arrive in M2).
    recent = db.scalar(
        select(func.count())
        .select_from(Inspection)
        .join(Roll, Roll.id == Inspection.roll_id)
        .join(Lot, Lot.id == Roll.lot_id)
        .where(Lot.supplier_id == lot.supplier_id, Inspection.status == "completed")
    )
    return SamplingSuggestion(
        total_rolls=total,
        registered_rolls=roll_count(db, lot.id),
        suggested_count=total,
        sampling_pct=100.0,
        mill_recent_fail_rate=None,
        mill_recent_rolls=int(recent or 0),
    )


def mark_labels_printed(db: Session, rolls: Sequence[Roll], actor: User, *, ip: str | None = None) -> None:
    now = datetime.now(UTC)
    for r in rolls:
        r.label_printed_at = now
    audit.record(
        db,
        action="labels.print",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="roll",
        entity_id=",".join(r.roll_code for r in rolls)[:128],
        after={"count": len(rolls)},
        ip=ip,
    )


# ------------------------------------------------------------------------------------------- lot verdict
ROLL_FAILED_DECISIONS = frozenset({"REJECT", "ACCEPT_WITH_CLAIM"})
"""A supervisor's roll decisions that count as a failed roll for the lot: accepted with a claim is still a roll
the mill delivered below standard."""
LOT_DECISIONS = ("ACCEPT", "ACCEPT_WITH_REJECTS", "REJECT", "INSPECT_ALL")
ACCEPTANCE_DECISIONS = frozenset({"ACCEPT", "ACCEPT_WITH_REJECTS"})


def claim_block_reason(decision: str | None, claim_rolls: int) -> str | None:
    """A claim needs an explicit delivery disposition and signed roll-level claim evidence."""
    if decision not in {"ACCEPT_WITH_REJECTS", "REJECT"}:
        return "finalize the delivery as accept with rejects or reject before creating a claim pack"
    if not claim_rolls:
        return "no roll has a QC decision to reject or accept with claim: nothing to claim"
    return None


def roll_verdict(insp: Inspection) -> str | None:
    """PASS | FAIL | BORDERLINE of a finalized inspection: the supervisor's decision when there is one."""
    if insp.final_verdict:
        return "FAIL" if insp.final_verdict in ROLL_FAILED_DECISIONS else "PASS"
    return insp.system_verdict


@dataclass(frozen=True)
class LotRoll:
    roll: Roll
    inspection: Inspection | None
    """The roll's latest finalized inspection."""
    verdict: str | None


@dataclass(frozen=True)
class LotSummary:
    result: LotResult
    total_rolls: int
    rules: LotRules
    rolls: list[LotRoll]


def lot_summary(db: Session, lot: Lot, *, signed: bool = False) -> LotSummary:
    """The lot verdict from the verdicts of its rolls (each roll's latest finalized inspection), under the lot's
    rule profile. The delivery counts as many rolls as declared, or as registered if more."""
    rolls = list(db.scalars(select(Roll).where(Roll.lot_id == lot.id).order_by(Roll.roll_code)))
    latest: dict[uuid.UUID, Inspection] = {}
    if rolls:
        done = (
            select(Inspection)
            .where(Inspection.roll_id.in_([r.id for r in rolls]), Inspection.finalized_at.is_not(None))
            .order_by(Inspection.finalized_at, Inspection.id)
        )
        if signed and lot.decision_snapshot:
            ids = [uuid.UUID(item["inspection_id"]) for item in lot.decision_snapshot["items"]]
            done = done.where(Inspection.id.in_(ids))
        elif signed and lot.decision_at:
            # Legacy records have no pinned IDs. Never substitute a later reinspection.
            done = done.where(Inspection.finalized_at <= lot.decision_at)
        elif not signed:
            done = done.join(Roll, Roll.id == Inspection.roll_id).where(Inspection.roll_revision == Roll.revision)
        for insp in db.scalars(done):
            latest[insp.roll_id] = insp
    items = [LotRoll(r, latest.get(r.id), roll_verdict(latest[r.id]) if r.id in latest else None) for r in rolls]
    row = db.get(RuleProfileRow, lot.rule_profile_id)
    rules = profile_of(row).lot if row else default_profile().lot
    total = max(lot.declared_rolls, len(rolls))
    result = lot_verdict(total, [i.verdict for i in items if i.verdict], rules)
    return LotSummary(result, total, rules, items)


def can_reject(summary: LotSummary) -> bool:
    # Preserve the buyer's prior minimum evidence threshold for early rejection only.
    return summary.result.inspected >= max(1, required_sample(summary.total_rolls, summary.rules))


def claim_items(db: Session, lot: Lot) -> list[LotRoll]:
    if lot.decision not in {"REJECT", "ACCEPT_WITH_REJECTS"} or not lot.decision_at:
        return []
    return [
        x
        for x in lot_summary(db, lot, signed=True).rolls
        if x.inspection and x.inspection.final_verdict in ROLL_FAILED_DECISIONS
    ]


def roll_rejected_at_lot_signoff(db: Session, lot: Lot, roll_id: uuid.UUID) -> bool:
    """Check the return decision recorded for one roll in a partially accepted lot."""
    if lot.decision_snapshot is not None:
        roll_key = str(roll_id)
        return any(
            item["roll_id"] == roll_key and item["verdict"] == "REJECT" for item in lot.decision_snapshot["items"]
        )
    if lot.decision_at is None:
        return False
    # Use the same cutoff as the claim for deliveries signed before snapshots were stored.
    signed_verdict = db.scalar(
        select(Inspection.final_verdict)
        .where(Inspection.roll_id == roll_id, Inspection.finalized_at <= lot.decision_at)
        .order_by(Inspection.finalized_at.desc(), Inspection.id.desc())
        .limit(1)
    )
    return signed_verdict == "REJECT"


def decide_lot(db: Session, lot: Lot, decision: str, reason: str, actor: User, *, ip: str | None = None) -> LotSummary:
    """Record a delivery decision together with the computed verdict at the time."""
    if decision not in LOT_DECISIONS:
        raise ReceivingError(422, f"unknown lot decision {decision!r}")
    lot = lock_lot(db, lot.id)
    if lot.decision == decision and lot.decision_reason == reason:
        return lot_summary(db, lot)
    # Inspect-all requests direct the work before final disposition.
    if lot.decision and lot.decision != "INSPECT_ALL":
        raise ReceivingError(409, "The final challan decision has already been recorded.")
    if lot.decision == decision == "INSPECT_ALL":
        raise ReceivingError(409, "A full inspection has already been requested.")
    summary = lot_summary(db, lot)
    if decision in ACCEPTANCE_DECISIONS and (
        len(summary.rolls) < lot.declared_rolls
        or any(not item.inspection or not item.inspection.final_verdict for item in summary.rolls)
    ):
        raise ReceivingError(409, "Record a Supervisor decision for every roll before accepting this challan.")
    if decision == "ACCEPT" and summary.result.failed > 0:
        raise ReceivingError(
            409, "This challan has rejected rolls or rolls accepted with a claim. Choose Accept with rejects or Reject."
        )
    if decision == "REJECT" and not can_reject(summary):
        raise ReceivingError(409, "Insufficient inspection evidence to reject this delivery.")
    if decision == "INSPECT_ALL":
        raise ReceivingError(409, "All rolls already require inspection.")
    if decision in ACCEPTANCE_DECISIONS and db.scalar(
        select(RollCorrection.id).join(Roll).where(Roll.lot_id == lot.id, RollCorrection.approved.is_(None)).limit(1)
    ):
        raise ReceivingError(409, "Review pending corrections before acceptance.")
    profile = db.get(RuleProfileRow, lot.rule_profile_id)
    lot.decision_snapshot = {
        "version": 1,
        "rules_hash": profile.rules_hash if profile else None,
        "signed_by": actor.display_name,
        "items": [
            {
                "roll_id": str(item.roll.id),
                "revision": item.roll.revision,
                "inspection_id": str(item.inspection.id),
                "sequence": item.inspection.last_seq,
                "provider": item.inspection.provider_snapshot.get("info"),
                "source_hashes": {
                    key: value for key, value in item.inspection.source_descriptor.items() if key.endswith("_sha256")
                },
                "points": item.inspection.points_total,
                "points_per_100": item.inspection.points_per_100,
                "system_verdict": item.inspection.system_verdict,
                "verdict": item.inspection.final_verdict,
            }
            for item in summary.rolls
            if item.inspection
        ],
    }
    before = {"decision": lot.decision, "lot_verdict": lot.lot_verdict}
    lot.decision = decision
    lot.decision_reason = reason
    lot.decision_by = actor.id
    lot.decision_at = datetime.now(UTC)
    lot.lot_verdict = summary.result.status
    audit.record(
        db,
        action="lot.decision",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="lot",
        entity_id=str(lot.id),
        before=before,
        after={
            "decision": decision,
            "reason": reason,
            "lot_verdict": summary.result.status,
            "inspected": summary.result.inspected,
            "failed": summary.result.failed,
            "evidence_sha256": hashlib.sha256(audit.canonical(lot.decision_snapshot).encode()).hexdigest(),
        },
        ip=ip,
    )
    return summary


# ------------------------------------------------------------------------------------------- seed
SAMPLE_SUPPLIERS = (
    ("Sample Mill A, Shaoxing (fictional)", "China"),
    ("Sample Mill B, Narayanganj (fictional)", "Bangladesh"),
)
COMMON_SUPPLIERS = (
    ("Envoy Textiles Limited", "Bangladesh"),
    ("DBL Textiles Limited", "Bangladesh"),
    ("Hengli Textile", "China"),
    ("Weiqiao Textile Company Limited", "China"),
)
SAMPLE_BUYERS = ("Sample Buyer (fictional brand)",)


def seed_sample_data(db: Session) -> list[str]:
    """Seed rule profiles, sample records, and a small common-mill directory. Safe to run again."""
    created: list[str] = []
    for profile in (default_profile(), simulator_parity_profile()):
        if not db.scalar(select(RuleProfileRow.id).where(RuleProfileRow.name == profile.name)):
            db.add(
                RuleProfileRow(
                    name=profile.name,
                    version=1,
                    status="active",
                    rules=profile.model_dump(mode="json"),
                    rules_hash=profile.rules_hash(),
                )
            )
            created.append(f"profile:{profile.name}")
    if not db.scalar(select(Machine.id).where(Machine.code == "M-01")):
        db.add(Machine(code="M-01", name="Inspection machine 1"))
        created.append("machine:M-01")
    for name, country in SAMPLE_SUPPLIERS:
        if not db.scalar(select(Supplier.id).where(Supplier.name == name)):
            db.add(Supplier(name=name, country=country, is_sample_data=True))
            created.append(f"supplier:{name}")
    for name, country in COMMON_SUPPLIERS:
        if not db.scalar(select(Supplier.id).where(func.lower(Supplier.name) == name.lower())):
            db.add(Supplier(name=name, country=country))
            created.append(f"supplier:{name}")
    for name in SAMPLE_BUYERS:
        if not db.scalar(select(Buyer.id).where(Buyer.name == name)):
            db.add(Buyer(name=name, is_sample_data=True))
            created.append(f"buyer:{name}")
    if created:
        db.flush()
        audit.record(db, action="system.seed_sample_data", entity_type="seed", after={"created": created})
    db.commit()
    return created
