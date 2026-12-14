"""Supplier (mill) scorecards (M5): how each mill's deliveries fared, from the finalized inspections.

Per mill: pass rate, QC acceptance among signed rolls, mean points per 100 sq yd, the rolls the supervisor
accepted with a claim or rejected (the claims raised against the mill), the yardage shortage (declared length
against the yards inspected), a monthly trend, the mix of confirmed defect classes and every delivery. Use the
signed set for closed deliveries and the latest finalized inspection per current revision for open ones.
"""

from __future__ import annotations

import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from threadeye.db.models import DefectRow, Inspection, Lot, Roll, Supplier
from threadeye.services.receiving import claim_block_reason, historical_fields, roll_verdict

CLAIM_DECISIONS = frozenset({"ACCEPT_WITH_CLAIM", "REJECT"})
DHAKA = ZoneInfo("Asia/Dhaka")
TREND_MONTHS = 6


@dataclass
class DeliveryCard:
    lot_id: uuid.UUID
    challan: str
    received: date
    fabric: str
    passed: int = 0
    review: int = 0
    failed: int = 0
    points: list[float] = field(default_factory=list)
    shortage_yd: float = 0.0
    claims: int = 0
    status: str = "review"
    """accepted | review | rejected: from the supervisor's lot decision (review until there is one)."""
    lot_decision: str | None = None

    @property
    def claim_eligible(self) -> bool:
        return claim_block_reason(self.lot_decision, self.claims) is None

    @property
    def avg_points(self) -> float | None:
        return round(sum(self.points) / len(self.points), 2) if self.points else None


@dataclass
class MillCard:
    id: uuid.UUID
    name: str
    country: str | None
    deliveries: list[DeliveryCard] = field(default_factory=list)
    by_month: dict[str, list[float]] = field(default_factory=lambda: defaultdict(list))
    mix: Counter[str] = field(default_factory=Counter)
    declared_yd: float = 0.0
    short_yd: float = 0.0
    qc_accepted: int = 0
    qc_decided: int = 0

    @property
    def rolls(self) -> int:
        return sum(d.passed + d.review + d.failed for d in self.deliveries)

    @property
    def pass_rate(self) -> float | None:
        inspected = self.rolls
        return round(sum(d.passed for d in self.deliveries) / inspected, 4) if inspected else None

    @property
    def qc_acceptance_rate(self) -> float | None:
        return round(self.qc_accepted / self.qc_decided, 4) if self.qc_decided else None

    @property
    def avg_points(self) -> float | None:
        pts = [p for d in self.deliveries for p in d.points]
        return round(sum(pts) / len(pts), 2) if pts else None

    @property
    def claims(self) -> int:
        return sum(d.claims for d in self.deliveries)

    def month_avg(self, month: str) -> float | None:
        pts = self.by_month.get(month, [])
        return round(sum(pts) / len(pts), 2) if pts else None

    @property
    def shortage(self) -> float | None:
        return round(self.short_yd / self.declared_yd, 4) if self.declared_yd else None


def _status(lot: Lot) -> str:
    if lot.decision in ("ACCEPT", "ACCEPT_WITH_REJECTS"):
        return "accepted"
    if lot.decision == "REJECT":
        return "rejected"
    return "review"


def months_back(today: date, n: int = TREND_MONTHS) -> list[str]:
    """The last ``n`` months as YYYY-MM, oldest first, ending with this month."""
    y, m = today.year, today.month
    out = []
    for _ in range(n):
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y, m - 1) if m > 1 else (y - 1, 12)
    return out[::-1]


def scorecards(db: Session) -> list[MillCard]:
    mills = {s.id: MillCard(s.id, s.name, s.country) for s in db.scalars(select(Supplier).order_by(Supplier.name))}
    lots = {lot.id: lot for lot in db.scalars(select(Lot).where(Lot.status != "archived"))}
    rolls = {r.id: r for r in db.scalars(select(Roll))}
    latest: dict[uuid.UUID, Inspection] = {}
    # Use the signed roll set for closed deliveries, including when later inspections exist.
    pinned = {
        lot.id: {item["inspection_id"] for item in lot.decision_snapshot["items"]}
        for lot in lots.values()
        if lot.decision_snapshot
    }
    done = (
        select(Inspection).where(Inspection.finalized_at.is_not(None)).order_by(Inspection.finalized_at, Inspection.id)
    )
    for insp in db.scalars(done):
        owner = lots.get(rolls[insp.roll_id].lot_id)
        if not owner:
            continue
        if owner.id in pinned:
            if str(insp.id) not in pinned[owner.id]:
                continue
        elif owner.decision in {"REJECT", "ACCEPT_WITH_REJECTS", "ACCEPT"} and owner.decision_at:
            if insp.finalized_at and insp.finalized_at > owner.decision_at:
                continue
        elif insp.roll_revision != rolls[insp.roll_id].revision:
            continue
        latest[insp.roll_id] = insp
    cards: dict[uuid.UUID, DeliveryCard] = {}
    for roll_id, insp in latest.items():
        roll = rolls.get(roll_id)
        lot = lots.get(roll.lot_id) if roll else None
        mill = mills.get(lot.supplier_id) if lot else None
        if roll is None or lot is None or mill is None:
            continue
        card = cards.get(lot.id)
        if card is None:
            card = cards[lot.id] = DeliveryCard(
                lot.id,
                lot.challan_no,
                lot.received_at,
                lot.fabric_type,
                status=_status(lot),
                lot_decision=lot.decision,
            )
            mill.deliveries.append(card)
        # A claim counts against mill quality even when QC accepts the roll for use.
        if insp.final_verdict:
            mill.qc_decided += 1
            if insp.final_verdict in {"ACCEPT", "ACCEPT_WITH_CLAIM"}:
                mill.qc_accepted += 1
        verdict = roll_verdict(insp)
        if verdict == "PASS":
            card.passed += 1
        elif verdict == "FAIL":
            card.failed += 1
        else:
            card.review += 1
        if insp.points_per_100 is not None:
            card.points.append(float(insp.points_per_100))
            assert insp.finalized_at is not None
            month = insp.finalized_at.astimezone(DHAKA).strftime("%Y-%m")
            mill.by_month[month].append(float(insp.points_per_100))
        if insp.final_verdict in CLAIM_DECISIONS:
            card.claims += 1
        if insp.yards_inspected is not None:
            declared = float(historical_fields(db, roll, insp)["declared_length_yd"])
            short = max(0.0, declared - float(insp.yards_inspected))
            card.shortage_yd = round(card.shortage_yd + short, 2)
            mill.declared_yd += declared
            mill.short_yd += short
    if latest:
        for cls, roll_id in db.execute(
            select(DefectRow.current_cls, Inspection.roll_id)
            .join(Inspection, Inspection.id == DefectRow.inspection_id)
            .where(
                DefectRow.inspection_id.in_([i.id for i in latest.values()]),
                DefectRow.kind == "defect",
                DefectRow.status == "confirmed",
            )
        ).all():
            lot = lots[rolls[roll_id].lot_id]
            mills[lot.supplier_id].mix[cls] += 1
    for mill in mills.values():
        mill.deliveries.sort(key=lambda d: d.received, reverse=True)
    return list(mills.values())
