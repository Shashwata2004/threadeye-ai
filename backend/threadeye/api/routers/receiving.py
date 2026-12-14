"""Receiving: master data, deliveries (lots), rolls and QR labels (M1)."""

from __future__ import annotations

import tempfile
import uuid
from collections.abc import Iterable, Sequence
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer
from sqlalchemy.sql import Subquery

from threadeye.api.deps import client_ip, require
from threadeye.api.schemas.receiving import (
    BuyerOut,
    CorrectionIn,
    CorrectionOut,
    CorrectionReview,
    LotCreate,
    LotDecisionIn,
    LotDecisionOut,
    LotOut,
    LotRollVerdict,
    LotRulesOut,
    LotVerdictOut,
    MachineOut,
    MillScorecard,
    NamedRef,
    RegistrationSuggestions,
    RollDetails,
    RollListItem,
    RollOut,
    RollsBulkCreate,
    RollVideoBatch,
    RollVideoBatchItem,
    RollVideoPreview,
    RollVideoRegistration,
    RuleProfileSummary,
    SamplingSuggestionOut,
    ScorecardDelivery,
    ScorecardMonth,
    ScorecardShare,
    SupplierIn,
    SupplierOut,
)
from threadeye.core.ids import ROLL_CODE_MAX_LENGTH
from threadeye.db import audit
from threadeye.db.models import (
    Buyer,
    ClaimArchive,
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
from threadeye.db.session import get_db
from threadeye.reports.labels import LabelData, build_labels_pdf
from threadeye.security.rbac import Perm, has_perm
from threadeye.services import datasets, live, roll_uploads
from threadeye.services import receiving as svc
from threadeye.services import scorecard as sc
from threadeye.settings import get_settings

router = APIRouter(tags=["receiving"])
PDF: dict[int | str, dict[str, Any]] = {200: {"content": {"application/pdf": {}}, "description": "PDF document"}}


def _fail(exc: svc.ReceivingError) -> HTTPException:
    return HTTPException(exc.status, str(exc))


def _profile_summary(row: RuleProfileRow) -> RuleProfileSummary:
    return RuleProfileSummary(
        id=row.id,
        buyer_id=row.buyer_id,
        name=row.name,
        version=row.version,
        status=row.status,
        threshold_per_100=float(row.rules.get("threshold_per_100", 40.0)),
    )


def _roll_counts() -> Subquery:
    ranked = (
        select(
            Inspection.roll_id,
            Inspection.roll_revision,
            Inspection.final_verdict,
            func.row_number()
            .over(
                partition_by=(Inspection.roll_id, Inspection.roll_revision),
                order_by=(Inspection.finalized_at.desc(), Inspection.id.desc()),
            )
            .label("rank"),
        )
        .where(Inspection.finalized_at.is_not(None))
        .subquery()
    )
    latest = select(ranked).where(ranked.c.rank == 1).subquery()
    return (
        select(
            Roll.lot_id,
            func.count(Roll.id).label("registered"),
            func.count(latest.c.roll_id).label("inspected"),
            func.count(latest.c.final_verdict).label("decided"),
        )
        .outerjoin(latest, (latest.c.roll_id == Roll.id) & (latest.c.roll_revision == Roll.revision))
        .group_by(Roll.lot_id)
        .subquery()
    )


def _lot_out(db: Session, lot: Lot) -> LotOut:
    supplier = db.get(Supplier, lot.supplier_id)
    buyer = db.get(Buyer, lot.buyer_id)
    profile = db.get(RuleProfileRow, lot.rule_profile_id)
    assert supplier and buyer
    counts = _roll_counts()
    row = db.execute(select(counts).where(counts.c.lot_id == lot.id)).one_or_none()
    return (
        _lot_data(lot, supplier, buyer, profile, row.registered, row.inspected, row.decided)
        if row
        else _lot_data(lot, supplier, buyer, profile, 0)
    )


def _lot_data(
    lot: Lot,
    supplier: Supplier,
    buyer: Buyer,
    profile: RuleProfileRow | None,
    registered: int,
    inspected: int = 0,
    decided: int = 0,
) -> LotOut:
    return LotOut(
        id=lot.id,
        challan_no=lot.challan_no,
        supplier=NamedRef(id=supplier.id, name=supplier.name, is_sample_data=supplier.is_sample_data),
        buyer=NamedRef(id=buyer.id, name=buyer.name, is_sample_data=buyer.is_sample_data),
        order_ref=lot.order_ref,
        fabric_type=lot.fabric_type,
        colour=lot.colour,
        received_at=lot.received_at,
        declared_rolls=lot.declared_rolls,
        declared_total_yd=lot.declared_total_yd,
        rule_profile=_profile_summary(profile) if profile else None,
        sampling_pct=lot.sampling_pct,
        status=lot.status,
        lot_verdict=lot.lot_verdict,
        decision=lot.decision,
        rolls_registered=registered,
        rolls_inspected=inspected,
        rolls_decided=decided,
        is_sample_data=lot.is_sample_data,
        created_at=lot.created_at,
    )


def _get_lot(db: Session, lot_id: uuid.UUID, *, lock: bool = False) -> Lot:
    lot = db.get(Lot, lot_id, with_for_update={"key_share": True} if lock else None)
    if lot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "lot not found")
    return lot


def _labels(db: Session, rolls: Sequence[Roll]) -> list[LabelData]:
    out = []
    for r in rolls:
        lot = db.get(Lot, r.lot_id)
        assert lot
        supplier, buyer = db.get(Supplier, lot.supplier_id), db.get(Buyer, lot.buyer_id)
        out.append(
            LabelData(
                roll_code=r.roll_code,
                mill_roll_no=r.mill_roll_no,
                challan_no=lot.challan_no,
                supplier=supplier.name if supplier else "",
                buyer=buyer.name if buyer else "",
                fabric_type=lot.fabric_type,
                declared_length_yd=r.declared_length_yd,
                declared_width_in=r.declared_width_in,
                dye_lot=r.dye_lot,
                is_sample_data=r.is_sample_data,
            )
        )
    return out


def _pdf(content: bytes, filename: str) -> Response:
    encoded_filename = quote(filename, safe="")
    return Response(
        content,
        media_type="application/pdf",
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{encoded_filename}", "Cache-Control": "no-store"},
    )


def _suggestions[T](values: Iterable[T | None]) -> list[T]:
    return list(dict.fromkeys(value for value in values if value is not None and value != ""))[:100]


@router.get(
    "/receiving/suggestions",
    response_model=RegistrationSuggestions,
    dependencies=[Depends(require(Perm.ROLLS_WRITE))],
)
def registration_suggestions(db: Session = Depends(get_db)) -> RegistrationSuggestions:
    lots = db.execute(
        select(Lot.challan_no, Lot.order_ref, Lot.fabric_type, Lot.colour)
        .order_by(Lot.created_at.desc(), Lot.id.desc())
        .limit(1000)
    ).all()
    rolls = db.execute(
        select(Roll.mill_roll_no, Roll.dye_lot, Roll.declared_length_yd, Roll.declared_width_in)
        .order_by(Roll.created_at.desc(), Roll.id.desc())
        .limit(1000)
    ).all()
    return RegistrationSuggestions(
        challan_no=_suggestions(lot.challan_no for lot in lots),
        order_ref=_suggestions(lot.order_ref for lot in lots),
        fabric_type=_suggestions(lot.fabric_type for lot in lots),
        colour=_suggestions(lot.colour for lot in lots),
        mill_roll_no=_suggestions(roll.mill_roll_no for roll in rolls),
        dye_lot=_suggestions(roll.dye_lot for roll in rolls),
        declared_length_yd=_suggestions(roll.declared_length_yd for roll in rolls),
        declared_width_in=_suggestions(roll.declared_width_in for roll in rolls),
    )


# ------------------------------------------------------------------------------------------- master data
@router.get("/suppliers", response_model=list[SupplierOut], dependencies=[Depends(require(Perm.MASTER_DATA_READ))])
def list_suppliers(db: Session = Depends(get_db)) -> list[Supplier]:
    return list(db.scalars(select(Supplier).order_by(Supplier.name)))


@router.post("/suppliers", response_model=SupplierOut, status_code=status.HTTP_201_CREATED)
def create_supplier(
    body: SupplierIn,
    request: Request,
    actor: User = Depends(require(Perm.MASTER_DATA_WRITE)),
    db: Session = Depends(get_db),
) -> Supplier:
    name = body.name.strip()
    if db.scalar(select(Supplier.id).where(func.lower(Supplier.name) == name.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "a mill with this name exists")
    supplier = Supplier(name=name, country=body.country)
    db.add(supplier)
    db.flush()
    audit.record(
        db,
        action="supplier.create",
        actor_user_id=actor.id,
        actor_role=actor.role,
        entity_type="supplier",
        entity_id=str(supplier.id),
        after={"name": name, "country": body.country},
        ip=client_ip(request),
    )
    db.commit()
    return supplier


@router.get("/buyers", response_model=list[BuyerOut], dependencies=[Depends(require(Perm.MASTER_DATA_READ))])
def list_buyers(db: Session = Depends(get_db)) -> list[Buyer]:
    return list(db.scalars(select(Buyer).order_by(Buyer.name)))


@router.get("/machines", response_model=list[MachineOut], dependencies=[Depends(require(Perm.MASTER_DATA_READ))])
def list_machines(db: Session = Depends(get_db)) -> list[Machine]:
    return list(db.scalars(select(Machine).where(Machine.active.is_(True)).order_by(Machine.code)))


@router.get(
    "/rule-profiles", response_model=list[RuleProfileSummary], dependencies=[Depends(require(Perm.PROFILES_READ))]
)
def list_rule_profiles(buyer_id: uuid.UUID | None = None, db: Session = Depends(get_db)) -> list[RuleProfileSummary]:
    q = select(RuleProfileRow).where(RuleProfileRow.status == "active").order_by(RuleProfileRow.name)
    if buyer_id:
        q = q.where((RuleProfileRow.buyer_id == buyer_id) | RuleProfileRow.buyer_id.is_(None))
    return [_profile_summary(r) for r in db.scalars(q)]


# ------------------------------------------------------------------------------------------- lots
@router.get("/lots", response_model=list[LotOut], dependencies=[Depends(require(Perm.LOTS_READ))])
def list_lots(
    response: Response,
    include_archived: bool = False,
    limit: int = Query(200, ge=1, le=200),
    offset: int = Query(0, ge=0),
    q: str = Query("", max_length=128),
    supplier_id: uuid.UUID | None = None,
    buyer_id: uuid.UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    progress: Literal["pending", "complete", "awaiting_qc", "decided"] | None = None,
    sort: Literal["newest", "oldest", "challan", "received"] = "newest",
    db: Session = Depends(get_db),
) -> list[LotOut]:
    """Filter deliveries and return the total before pagination in X-Total-Count."""
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "Start date must not follow end date.")
    counts = _roll_counts()
    inspected = func.coalesce(counts.c.inspected, 0)
    decided = func.coalesce(counts.c.decided, 0)
    query = (
        select(Lot, Supplier, Buyer, RuleProfileRow, func.coalesce(counts.c.registered, 0), inspected, decided)
        .join(Supplier, Lot.supplier_id == Supplier.id)
        .join(Buyer, Lot.buyer_id == Buyer.id)
        .join(RuleProfileRow, Lot.rule_profile_id == RuleProfileRow.id)
        .outerjoin(counts, counts.c.lot_id == Lot.id)
    )
    if not include_archived:
        query = query.where(Lot.status != "archived")
    term = q.strip()
    if term:
        match = (
            select(Roll.id)
            .where(
                Roll.lot_id == Lot.id,
                or_(
                    Roll.roll_code.icontains(term, autoescape=True),
                    Roll.legacy_roll_code.icontains(term, autoescape=True),
                    Roll.mill_roll_no.icontains(term, autoescape=True),
                ),
            )
            .exists()
        )
        query = query.where(or_(Lot.challan_no.icontains(term, autoescape=True), match))
    if supplier_id:
        query = query.where(Lot.supplier_id == supplier_id)
    if buyer_id:
        query = query.where(Lot.buyer_id == buyer_id)
    if date_from:
        query = query.where(Lot.received_at >= date_from)
    if date_to:
        query = query.where(Lot.received_at <= date_to)
    if progress:
        query = query.where(
            {
                "pending": inspected < Lot.declared_rolls,
                "complete": inspected >= Lot.declared_rolls,
                "awaiting_qc": inspected > decided,
                "decided": decided >= Lot.declared_rolls,
            }[progress]
        )
    ordering: Any = {
        "newest": Lot.created_at.desc(),
        "oldest": Lot.created_at.asc(),
        "challan": Lot.challan_no.asc(),
        "received": Lot.received_at.desc(),
    }[sort]
    response.headers["X-Total-Count"] = str(db.scalar(select(func.count()).select_from(query.subquery())))
    return [
        _lot_data(lot, supplier, buyer, profile, registered, done, signed)
        for lot, supplier, buyer, profile, registered, done, signed in db.execute(
            query.options(defer(Lot.decision_snapshot)).order_by(ordering, Lot.id.desc()).limit(limit).offset(offset)
        )
    ]


@router.post("/lots", response_model=LotOut, status_code=status.HTTP_201_CREATED)
def create_lot(
    body: LotCreate,
    request: Request,
    actor: User = Depends(require(Perm.LOTS_WRITE)),
    db: Session = Depends(get_db),
) -> LotOut:
    if body.supplier_name is not None and not has_perm(actor.role, Perm.MASTER_DATA_WRITE):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "adding a new mill requires master-data permission")
    try:
        lot = svc.create_lot(db, svc.NewLot(**body.model_dump()), actor, ip=client_ip(request))
    except IntegrityError as exc:
        db.rollback()
        if getattr(exc.orig, "sqlstate", None) == "23505":
            raise HTTPException(409, "The mill or challan was already registered.") from exc
        raise
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc
    db.commit()
    return _lot_out(db, lot)


@router.get("/lots/{lot_id}", response_model=LotOut, dependencies=[Depends(require(Perm.LOTS_READ))])
def get_lot(lot_id: uuid.UUID, db: Session = Depends(get_db)) -> LotOut:
    return _lot_out(db, _get_lot(db, lot_id))


@router.delete("/lots/{lot_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_lot(
    lot_id: uuid.UUID,
    request: Request,
    actor: User = Depends(require(Perm.LOTS_DELETE)),
    db: Session = Depends(get_db),
) -> None:
    try:
        svc.delete_lot(db, lot_id, actor, ip=client_ip(request))
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc


def _verdict_out(db: Session, lot: Lot, summary: svc.LotSummary) -> LotVerdictOut:
    r = summary.result
    decision = None
    if lot.decision:
        by = db.get(User, lot.decision_by) if lot.decision_by else None
        decision = LotDecisionOut(
            decision=lot.decision,
            reason=lot.decision_reason,
            decided_by=(lot.decision_snapshot or {}).get("signed_by") or (by.display_name if by else None),
            decided_at=lot.decision_at,
            lot_verdict=lot.lot_verdict,
        )
    return LotVerdictOut(
        status=r.status,
        required_sample=r.required_sample,
        inspected=r.inspected,
        failed=r.failed,
        fail_pct=r.fail_pct,
        total_rolls=summary.total_rolls,
        rules=LotRulesOut(**summary.rules.model_dump()),
        rolls=[
            LotRollVerdict(
                roll_id=i.roll.id,
                roll_code=i.roll.roll_code,
                inspection_id=i.inspection.id if i.inspection else None,
                verdict=i.verdict,
                system_verdict=i.inspection.system_verdict if i.inspection else None,
                final_verdict=i.inspection.final_verdict if i.inspection else None,
                points_per_100=i.inspection.points_per_100 if i.inspection else None,
            )
            for i in summary.rolls
        ],
        decision=decision,
        can_reject=svc.can_reject(summary),
        claim_eligible=bool(svc.claim_items(db, lot)),
        claim_versions=list(
            db.scalars(
                select(ClaimArchive.version).where(ClaimArchive.lot_id == lot.id).order_by(ClaimArchive.version.desc())
            )
        )
        if lot.decision
        else [],
    )


@router.get(
    "/suppliers/scorecard",
    response_model=list[MillScorecard],
    dependencies=[Depends(require(Perm.SUPPLIERS_SCORECARD))],
)
def supplier_scorecards(db: Session = Depends(get_db)) -> list[MillScorecard]:
    """Report scorecard pass rate and signed QC acceptance for each mill, with points, claims,
    shortage, monthly trends, defect mix and delivery history."""
    months = sc.months_back(datetime.now(sc.DHAKA).date())
    out = []
    for m in sc.scorecards(db):
        total = sum(m.mix.values())
        pass_rate = m.pass_rate
        out.append(
            MillScorecard(
                id=m.id,
                name=m.name,
                country=m.country,
                rolls_inspected=m.rolls,
                pass_rate=pass_rate,
                acceptance=pass_rate,
                qc_accepted=m.qc_accepted,
                qc_decided=m.qc_decided,
                qc_acceptance_rate=m.qc_acceptance_rate,
                avg_points_per_100=m.avg_points,
                claims=m.claims,
                shortage=m.shortage,
                trend=[
                    ScorecardMonth(
                        month=mo,
                        avg_points_per_100=m.month_avg(mo),
                        rolls=len(m.by_month[mo]),
                    )
                    for mo in months
                ],
                mix=[ScorecardShare(cls=c, share=round(100 * n / total, 1)) for c, n in m.mix.most_common()],
                deliveries=[
                    ScorecardDelivery(
                        lot_id=d.lot_id,
                        challan=d.challan,
                        received=d.received,
                        fabric=d.fabric,
                        passed=d.passed,
                        review=d.review,
                        failed=d.failed,
                        avg_points_per_100=d.avg_points,
                        shortage_yd=d.shortage_yd,
                        claims=d.claims,
                        status=d.status,
                        lot_decision=d.lot_decision,
                        claim_eligible=d.claim_eligible,
                    )
                    for d in m.deliveries
                ],
            )
        )
    return out


@router.get("/lots/{lot_id}/verdict", response_model=LotVerdictOut, dependencies=[Depends(require(Perm.LOTS_READ))])
def get_lot_verdict(lot_id: uuid.UUID, db: Session = Depends(get_db)) -> LotVerdictOut:
    """The lot verdict from the rolls inspected so far (each roll's latest finalized inspection; a supervisor's
    roll decision counts over the system verdict), and the supervisor's decision on the lot, if taken."""
    lot = _get_lot(db, lot_id)
    return _verdict_out(db, lot, svc.lot_summary(db, lot))


@router.post("/lots/{lot_id}/decision", response_model=LotVerdictOut)
def decide_lot(
    lot_id: uuid.UUID,
    body: LotDecisionIn,
    request: Request,
    actor: User = Depends(require(Perm.VERDICT_DECIDE)),
    db: Session = Depends(get_db),
) -> LotVerdictOut:
    """Record a final delivery decision once. Acceptance needs a Supervisor decision for every roll."""
    lot = _get_lot(db, lot_id, lock=True)
    try:
        summary = svc.decide_lot(db, lot, body.decision, body.reason, actor, ip=client_ip(request))
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc
    db.commit()
    return _verdict_out(db, lot, summary)


@router.post("/lots/{lot_id}/rolls", response_model=list[RollOut], status_code=status.HTTP_201_CREATED)
def add_rolls(
    lot_id: uuid.UUID,
    body: RollsBulkCreate,
    request: Request,
    actor: User = Depends(require(Perm.ROLLS_WRITE)),
    db: Session = Depends(get_db),
) -> list[Roll]:
    lot = _get_lot(db, lot_id)
    try:
        rolls = svc.add_rolls(
            db, lot, [svc.NewRoll(**r.model_dump()) for r in body.rolls], actor, ip=client_ip(request)
        )
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc
    db.commit()
    return rolls


def _video_stage(actor_id: uuid.UUID, lot_id: uuid.UUID) -> Path:
    return datasets.upload_root() / ".staging" / actor_id.hex / lot_id.hex


ROLL_CODE_TEMPLATE_FILE = "roll-code-template.txt"


def _require_local_upload(lot: Lot) -> None:
    if get_settings().is_serverless:
        raise HTTPException(409, "Upload roll videos on the local ThreadEye app.")
    if lot.status == "archived":
        raise HTTPException(409, "This delivery is archived.")


@router.post(
    "/lots/{lot_id}/roll-video",
    response_model=RollVideoPreview,
    openapi_extra={
        "requestBody": {"required": True, "content": {"video/mp4": {"schema": {"type": "string", "format": "binary"}}}}
    },
)
async def upload_roll_video(
    lot_id: uuid.UUID,
    request: Request,
    actor: User = Depends(require(Perm.ROLLS_WRITE)),
    db: Session = Depends(get_db),
) -> RollVideoPreview:
    _require_local_upload(_get_lot(db, lot_id))
    stage = _video_stage(actor.id, lot_id)
    stage.mkdir(parents=True, exist_ok=True)
    upload_id = uuid.uuid4()
    with tempfile.TemporaryDirectory(dir=stage) as temporary:
        folder = Path(temporary)
        path = folder / "roll_video.mp4"
        size = 0
        with path.open("wb") as video:
            async for chunk in request.stream():
                size += len(chunk)
                if size > roll_uploads.MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "The MP4 must be 100 MB or smaller.")
                video.write(chunk)
        try:
            info = await run_in_threadpool(roll_uploads.probe, path)
        except roll_uploads.VideoUploadError as exc:
            raise HTTPException(422, str(exc)) from exc
        target = stage / upload_id.hex
        lot = _get_lot(db, lot_id, lock=True)
        _require_local_upload(lot)
        try:
            svc.check_roll_capacity(db, lot, 1)
        except svc.ReceivingError as exc:
            raise _fail(exc) from exc
        template = svc.roll_code_template(db, lot)
        (folder / ROLL_CODE_TEMPLATE_FILE).write_text(template, encoding="utf-8")
        folder.rename(target)
    calibrated = info.calibrated_source
    simulated = (
        calibrated.is_simulated
        if calibrated
        else bool(info.demo) or info.tags.get("simulated", "").lower() in {"1", "true", "yes"}
    )
    return RollVideoPreview(
        upload_id=upload_id,
        roll_code_template=template,
        seconds=info.seconds,
        width_px=info.width_px,
        height_px=info.height_px,
        mill_roll_no=info.tags.get("mill_roll_no", "").strip()[:64] or None,
        declared_length_yd=calibrated.roll_length_yd if calibrated else None,
        declared_width_in=calibrated.fabric_width_in if calibrated else None,
        dye_lot=info.tags.get("dye_lot", "").strip()[:64] or ("SIMULATED" if simulated else None),
        simulated=simulated,
    )


def _register_roll_videos(
    db: Session,
    lot_id: uuid.UUID,
    items: list[RollVideoBatchItem],
    actor: User,
    ip: str | None,
) -> list[Roll]:
    lot = _get_lot(db, lot_id, lock=True)
    _require_local_upload(lot)
    if len({item.upload_id for item in items}) != len(items):
        raise HTTPException(422, "Use a separate uploaded video for each roll.")
    existing: dict[uuid.UUID, Roll] = {}
    pending = []
    stage_root = _video_stage(actor.id, lot_id)
    for item in items:
        registered = db.get(Setting, datasets.upload_registry_key(item.upload_id))
        if registered is not None and registered.value.get("uploaded_by") == str(actor.id):
            roll = db.get(Roll, item.upload_id)
            if roll is not None and roll.lot_id == lot.id:
                existing[item.upload_id] = roll
                continue
        stage = stage_root / item.upload_id.hex
        if not (stage / "roll_video.mp4").is_file():
            raise HTTPException(404, "Upload the roll video again.")
        pending.append((item, stage))
    if not pending:
        return [existing[item.upload_id] for item in items]

    moved = []
    try:
        svc.check_roll_capacity(db, lot, len(pending))
        details = []
        for item, stage in pending:
            dataset_id = datasets.upload_dataset_id(item.upload_id)
            template_file = stage / ROLL_CODE_TEMPLATE_FILE
            if template_file.is_file():
                template = template_file.read_text(encoding="utf-8")
            else:
                template = svc.roll_code_template(db, lot)
            info = roll_uploads.probe(stage / "roll_video.mp4")
            roll_uploads.write_track(stage, info, item.declared_length_yd, item.declared_width_in, item.simulated)
            if get_settings().is_cloud:
                datasets.save_shared_upload(db, dataset_id, stage)
            db.add(
                Setting(
                    key=datasets.upload_registry_key(item.upload_id),
                    value={"dataset": dataset_id, "uploaded_by": str(actor.id)},
                )
            )
            details.append(
                svc.NewRoll(
                    item.mill_roll_no,
                    (item.dye_lot or "").strip() or None,
                    item.declared_length_yd,
                    item.declared_width_in,
                    None,
                    id=item.upload_id,
                    roll_code=svc.format_roll_code(template, item.mill_roll_no),
                )
            )
        for roll in svc.add_rolls(db, lot, details, actor, ip=ip):
            existing[roll.id] = roll
        for item, stage in pending:
            target = datasets.upload_root() / datasets.upload_dataset_id(item.upload_id)
            stage.rename(target)
            moved.append((target, stage))
        db.commit()
    except roll_uploads.VideoUploadError as exc:
        raise HTTPException(422, str(exc)) from exc
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc
    except Exception:
        for target, stage in reversed(moved):
            target.rename(stage)
        raise
    return [existing[item.upload_id] for item in items]


@router.post("/lots/{lot_id}/roll-video/{upload_id}", response_model=RollOut, status_code=201)
def register_roll_video(
    lot_id: uuid.UUID,
    upload_id: uuid.UUID,
    body: RollVideoRegistration,
    request: Request,
    actor: User = Depends(require(Perm.ROLLS_WRITE)),
    db: Session = Depends(get_db),
) -> Roll:
    item = RollVideoBatchItem(upload_id=upload_id, **body.model_dump())
    return _register_roll_videos(db, lot_id, [item], actor, client_ip(request))[0]


@router.post("/lots/{lot_id}/roll-videos", response_model=list[RollOut], status_code=201)
def register_roll_videos(
    lot_id: uuid.UUID,
    body: RollVideoBatch,
    request: Request,
    actor: User = Depends(require(Perm.ROLLS_WRITE)),
    db: Session = Depends(get_db),
) -> list[Roll]:
    return _register_roll_videos(db, lot_id, body.rolls, actor, client_ip(request))


@router.get(
    "/lots/{lot_id}/sampling-suggestion",
    response_model=SamplingSuggestionOut,
    dependencies=[Depends(require(Perm.LOTS_READ))],
)
def sampling_suggestion(lot_id: uuid.UUID, db: Session = Depends(get_db)) -> SamplingSuggestionOut:
    s = svc.sampling_suggestion(db, _get_lot(db, lot_id))
    return SamplingSuggestionOut(
        total_rolls=s.total_rolls,
        registered_rolls=s.registered_rolls,
        suggested_count=s.suggested_count,
        sampling_pct=s.sampling_pct,
        basis="profile",
        mill_recent_fail_rate=s.mill_recent_fail_rate,
        mill_recent_rolls=s.mill_recent_rolls,
    )


@router.get("/lots/{lot_id}/labels.pdf", response_class=Response, responses=PDF)
def lot_labels_pdf(
    lot_id: uuid.UUID,
    request: Request,
    actor: User = Depends(require(Perm.LABELS_PRINT)),
    db: Session = Depends(get_db),
) -> Response:
    lot = _get_lot(db, lot_id)
    rolls = list(db.scalars(select(Roll).where(Roll.lot_id == lot.id).order_by(Roll.roll_code)))
    if not rolls:
        raise HTTPException(status.HTTP_409_CONFLICT, "this lot has no rolls yet")
    content = build_labels_pdf(_labels(db, rolls))
    svc.mark_labels_printed(db, rolls, actor, ip=client_ip(request))
    db.commit()
    return _pdf(content, f"labels-{lot.challan_no}.pdf")


# ------------------------------------------------------------------------------------------- rolls
@router.get("/rolls", response_model=list[RollListItem])
def list_rolls(
    actor: User = Depends(require(Perm.ROLLS_READ)),
    lot_id: uuid.UUID | None = None,
    status_filter: str | None = None,
    code: Annotated[str | None, Query(max_length=ROLL_CODE_MAX_LENGTH)] = None,
    db: Session = Depends(get_db),
) -> list[RollListItem]:
    can_review = has_perm(actor.role, Perm.ROLLS_WRITE) or has_perm(actor.role, Perm.VERDICT_DECIDE)
    decision = (
        select(Inspection.final_verdict)
        .where(
            Inspection.roll_id == Roll.id,
            Inspection.roll_revision == Roll.revision,
            Inspection.finalized_at.is_not(None),
        )
        .order_by(Inspection.finalized_at.desc(), Inspection.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    current = (
        select(Inspection)
        .where(
            Inspection.roll_id == Roll.id, Inspection.roll_revision == Roll.revision, Inspection.status.in_(live.OPEN)
        )
        .order_by(Inspection.created_at.desc())
        .limit(1)
        .correlate(Roll)
    )
    history = select(Inspection.id).where(Inspection.roll_id == Roll.id).exists()
    q = (
        select(
            Roll,
            decision,
            history,
            RollCorrection,
            current.with_only_columns(Inspection.id).scalar_subquery(),
            current.with_only_columns(Inspection.status).scalar_subquery(),
        )
        .outerjoin(RollCorrection, (RollCorrection.roll_id == Roll.id) & RollCorrection.approved.is_(None))
        .order_by(Roll.roll_code)
    )
    q = q.where(Roll.lot_id == lot_id) if lot_id else q.limit(1000)
    if code:
        prefix = code.strip().upper()
        q = q.where(
            or_(
                Roll.roll_code.startswith(prefix, autoescape=True),
                Roll.legacy_roll_code.startswith(prefix, autoescape=True),
            )
        )
    if status_filter:
        q = q.where(Roll.status == status_filter)
    return [
        RollListItem(
            **RollOut.model_validate(roll).model_dump(),
            supervisor_decision=verdict,
            revision=roll.revision,
            edit_locked=locked,
            open_inspection_id=open_id,
            open_status=open_status,
            pending_correction=CorrectionOut.model_validate(pending) if pending and can_review else None,
        )
        for roll, verdict, locked, pending, open_id, open_status in db.execute(q)
    ]


@router.get("/rolls/by-code/{roll_code}", response_model=RollOut, dependencies=[Depends(require(Perm.ROLLS_READ))])
def roll_by_code(roll_code: str, db: Session = Depends(get_db)) -> Roll:
    code = roll_code.strip().upper()
    roll = db.scalar(select(Roll).where(or_(Roll.roll_code == code, Roll.legacy_roll_code == code)))
    if roll is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no roll with this code")
    return roll


@router.get("/rolls/{roll_id}", response_model=RollOut, dependencies=[Depends(require(Perm.ROLLS_READ))])
def get_roll(roll_id: uuid.UUID, db: Session = Depends(get_db)) -> Roll:
    roll = db.get(Roll, roll_id)
    if roll is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "roll not found")
    return roll


@router.patch("/rolls/{roll_id}", response_model=RollOut)
def update_roll(
    roll_id: uuid.UUID,
    body: RollDetails,
    request: Request,
    actor: User = Depends(require(Perm.ROLLS_WRITE)),
    db: Session = Depends(get_db),
) -> Roll:
    try:
        roll = svc.update_roll(db, roll_id, **body.model_dump(), actor=actor, ip=client_ip(request))
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc
    db.commit()
    return roll


@router.get("/rolls/{roll_id}/label.pdf", response_class=Response, responses=PDF)
def roll_label_pdf(
    roll_id: uuid.UUID,
    request: Request,
    actor: User = Depends(require(Perm.LABELS_PRINT)),
    db: Session = Depends(get_db),
) -> Response:
    roll = get_roll(roll_id, db)
    content = build_labels_pdf(_labels(db, [roll]))
    svc.mark_labels_printed(db, [roll], actor, ip=client_ip(request))
    db.commit()
    return _pdf(content, f"label-{roll.roll_code}.pdf")


@router.post("/rolls/{roll_id}/corrections", response_model=CorrectionOut, status_code=201)
def request_correction(
    roll_id: uuid.UUID,
    body: CorrectionIn,
    actor: User = Depends(require(Perm.ROLLS_WRITE)),
    db: Session = Depends(get_db),
) -> RollCorrection:
    try:
        row = svc.request_correction(db, roll_id, body.model_dump(exclude={"reason"}), body.reason, actor)
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc
    db.commit()
    return row


@router.post("/rolls/{roll_id}/corrections/review", response_model=RollOut)
def review_correction(
    roll_id: uuid.UUID,
    body: CorrectionReview,
    actor: User = Depends(require(Perm.VERDICT_DECIDE)),
    db: Session = Depends(get_db),
) -> Roll:
    try:
        row = svc.review_correction(db, roll_id, body.request_id, body.approve, actor)
    except svc.ReceivingError as exc:
        raise _fail(exc) from exc
    db.commit()
    return row
