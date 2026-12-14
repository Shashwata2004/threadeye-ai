"""Contract v0: receiving (master data, lots, rolls). Implemented in M1."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator

from threadeye.api.schemas.common import ApiModel

RollStatus = Literal["registered", "in_inspection", "inspected", "on_hold", "released", "returned"]
LotVerdict = Literal["PENDING_ROLLS", "PENDING_SAMPLE", "ACCEPT", "HOLD_INSPECT_ALL", "ACCEPT_WITH_REJECTS", "REJECT"]
LotDecision = Literal["ACCEPT", "ACCEPT_WITH_REJECTS", "REJECT", "INSPECT_ALL"]


class NamedRef(ApiModel):
    id: uuid.UUID
    name: str
    is_sample_data: bool = False


class SupplierIn(ApiModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
    country: str | None = Field(default=None, max_length=64)


class SupplierOut(NamedRef):
    country: str | None


class BuyerOut(NamedRef):
    pass


class MachineOut(ApiModel):
    id: uuid.UUID
    code: str
    name: str
    active: bool


class RuleProfileSummary(ApiModel):
    id: uuid.UUID
    buyer_id: uuid.UUID | None
    name: str
    version: int
    status: Literal["draft", "active", "retired"]
    threshold_per_100: float


class LotCreate(ApiModel):
    challan_no: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    supplier_id: uuid.UUID | None = None
    supplier_name: str | None = Field(default=None, min_length=1, max_length=128)
    buyer_id: uuid.UUID
    order_ref: str | None = Field(default=None, max_length=64)
    fabric_type: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
    colour: str | None = Field(default=None, max_length=64)
    received_at: date
    declared_rolls: int = Field(ge=1, le=10_000)
    declared_total_yd: float | None = Field(default=None, gt=0)
    rule_profile_id: uuid.UUID | None = None
    sampling_pct: float | None = Field(default=None, gt=0, le=100)

    @model_validator(mode="after")
    def require_one_supplier(self) -> LotCreate:
        if (self.supplier_id is None) == (self.supplier_name is None):
            raise ValueError("provide either supplier_id or supplier_name")
        if self.supplier_name is not None and not self.supplier_name.strip():
            raise ValueError("supplier_name cannot be blank")
        return self


class LotOut(ApiModel):
    id: uuid.UUID
    challan_no: str
    supplier: NamedRef
    buyer: NamedRef
    order_ref: str | None
    fabric_type: str
    colour: str | None
    received_at: date
    declared_rolls: int
    declared_total_yd: float | None
    rule_profile: RuleProfileSummary | None
    sampling_pct: float
    status: str
    lot_verdict: LotVerdict | None
    decision: LotDecision | None = Field(
        default=None, description="Recorded challan decision or full inspection instruction."
    )
    rolls_inspected: int = 0
    rolls_decided: int = 0
    rolls_registered: int
    is_sample_data: bool
    created_at: datetime


class RollDetails(ApiModel):
    mill_roll_no: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    dye_lot: str | None = Field(default=None, max_length=64)
    declared_length_yd: float = Field(gt=0, le=2000)
    declared_width_in: float = Field(gt=0, le=200)


class RollCreate(RollDetails):
    gsm: float | None = Field(default=None, gt=0)


class RollsBulkCreate(ApiModel):
    rolls: list[RollCreate] = Field(min_length=1, max_length=1000)


class RollVideoPreview(ApiModel):
    upload_id: uuid.UUID
    roll_code_template: str = Field(
        description="Reserved code with a {roll_number} placeholder for the store-entered number."
    )
    seconds: float
    width_px: int
    height_px: int
    mill_roll_no: str | None
    declared_length_yd: float | None
    declared_width_in: float | None
    dye_lot: str | None
    simulated: bool


class RollVideoRegistration(RollDetails):
    simulated: bool = False


class RollVideoBatchItem(RollVideoRegistration):
    upload_id: uuid.UUID


class RollVideoBatch(ApiModel):
    rolls: list[RollVideoBatchItem] = Field(min_length=1, max_length=10000)


class RollOut(ApiModel):
    id: uuid.UUID
    lot_id: uuid.UUID
    roll_code: str
    mill_roll_no: str
    dye_lot: str | None
    declared_length_yd: float
    declared_width_in: float
    gsm: float | None
    status: RollStatus
    selected_for_inspection: bool
    label_printed_at: datetime | None
    is_sample_data: bool


class CorrectionIn(RollDetails):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=500)]


class CorrectionReview(ApiModel):
    request_id: uuid.UUID
    approve: bool


class CorrectionOut(ApiModel):
    id: uuid.UUID
    before: RollDetails
    proposed: RollDetails
    reason: str
    requested_at: datetime


class RollListItem(RollOut):
    open_inspection_id: uuid.UUID | None = None
    open_status: str | None = None
    revision: int = 1
    edit_locked: bool = False
    pending_correction: CorrectionOut | None = None
    supervisor_decision: str | None


class RegistrationSuggestions(ApiModel):
    challan_no: list[str]
    order_ref: list[str]
    fabric_type: list[str]
    colour: list[str]
    mill_roll_no: list[str]
    dye_lot: list[str]
    declared_length_yd: list[float]
    declared_width_in: list[float]


class LotRollVerdict(ApiModel):
    roll_id: uuid.UUID
    roll_code: str
    inspection_id: uuid.UUID | None
    """The roll's latest finalized inspection."""
    verdict: Literal["PASS", "FAIL", "BORDERLINE"] | None
    system_verdict: str | None
    final_verdict: str | None
    points_per_100: float | None


class LotRulesOut(ApiModel):
    min_sample_pct: float
    min_sample_rolls: int
    hold_if_fail_pct_over: float
    reject_if_fail_pct_over: float
    borderline_counts_as: Literal["fail", "pass"]


class LotDecisionOut(ApiModel):
    decision: LotDecision
    reason: str | None
    decided_by: str | None
    """Display name of the supervisor."""
    decided_at: datetime | None
    lot_verdict: LotVerdict | None
    """The computed verdict the decision was taken on."""


class LotVerdictOut(ApiModel):
    status: LotVerdict
    required_sample: int
    inspected: int
    failed: int
    fail_pct: float
    total_rolls: int
    rules: LotRulesOut
    rolls: list[LotRollVerdict]
    decision: LotDecisionOut | None
    can_reject: bool = False
    claim_versions: list[int] = Field(default_factory=list)
    claim_eligible: bool = False


class LotDecisionIn(ApiModel):
    decision: LotDecision
    reason: str = Field(min_length=3, max_length=1000)


class ScorecardDelivery(ApiModel):
    lot_id: uuid.UUID
    challan: str
    received: date
    fabric: str
    passed: int
    review: int
    failed: int
    avg_points_per_100: float | None
    shortage_yd: float
    claims: int
    status: Literal["accepted", "review", "rejected"]
    lot_decision: LotDecision | None = None
    claim_eligible: bool = False


class ScorecardMonth(ApiModel):
    month: str
    """YYYY-MM"""
    avg_points_per_100: float | None
    rolls: int


class ScorecardShare(ApiModel):
    cls: str
    share: float
    """Percent of the mill's confirmed defects."""


class MillScorecard(ApiModel):
    id: uuid.UUID
    name: str
    country: str | None
    rolls_inspected: int
    pass_rate: float | None = Field(
        description="Scorecard passes divided by inspected rolls. Claims count as failures."
    )
    acceptance: float | None = Field(deprecated=True, description="Legacy alias for pass_rate.")
    qc_accepted: int = Field(description="Rolls signed ACCEPT or ACCEPT_WITH_CLAIM by a supervisor.")
    qc_decided: int = Field(description="Rolls with a supervisor decision, including rejections.")
    qc_acceptance_rate: float | None = Field(description="qc_accepted divided by qc_decided, or null if none decided.")
    avg_points_per_100: float | None
    claims: int
    """Rolls the supervisor accepted with a claim or rejected."""
    shortage: float | None
    """Share (0-1) of the declared yards missing on inspection."""
    trend: list[ScorecardMonth]
    mix: list[ScorecardShare]
    deliveries: list[ScorecardDelivery]


class SamplingSuggestionOut(ApiModel):
    total_rolls: int
    registered_rolls: int
    suggested_count: int
    sampling_pct: float
    basis: Literal["profile"]
    mill_recent_fail_rate: float | None
    mill_recent_rolls: int
