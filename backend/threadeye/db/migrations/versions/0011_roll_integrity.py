"""Pin decision evidence, preserve roll revisions and archive exported claims."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0011_roll_integrity"
down_revision = "0010_legacy_roll_codes"
branch_labels = None
depends_on = None
S = "threadeye"


def upgrade() -> None:
    op.add_column("lots", sa.Column("decision_snapshot", JSONB()), schema=S)
    op.add_column("rolls", sa.Column("revision", sa.Integer(), nullable=False, server_default="1"), schema=S)
    op.add_column("inspections", sa.Column("roll_revision", sa.Integer(), nullable=False, server_default="1"), schema=S)
    # Enforce new entries without rewriting pre-existing incomplete records.
    for name in ("challan_no", "fabric_type"):
        op.execute(
            f"ALTER TABLE threadeye.lots ADD CONSTRAINT ck_lots_{name}_present "
            f"CHECK ({name} ~ '[^[:space:]]') NOT VALID"
        )
    op.create_table(
        "roll_corrections",
        sa.Column("id", UUID(), primary_key=True),
        sa.Column("roll_id", UUID(), sa.ForeignKey("threadeye.rolls.id"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("before", JSONB(), nullable=False),
        sa.Column("proposed", JSONB(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("requested_by", UUID(), sa.ForeignKey("threadeye.users.id"), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("reviewed_by", UUID(), sa.ForeignKey("threadeye.users.id")),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column("approved", sa.Boolean()),
        schema=S,
    )
    op.create_index(
        "uq_pending_correction",
        "roll_corrections",
        ["roll_id"],
        unique=True,
        postgresql_where=sa.text("approved IS NULL"),
        schema=S,
    )
    op.create_table(
        "claim_archives",
        sa.Column("lot_id", UUID(), sa.ForeignKey("threadeye.lots.id"), primary_key=True),
        sa.Column("version", sa.Integer(), primary_key=True),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("manifest", JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        schema=S,
    )
    for name in ("roll_corrections", "claim_archives"):
        op.execute(f"ALTER TABLE threadeye.{name} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("claim_archives", schema=S)
    op.drop_table("roll_corrections", schema=S)
    for name in ("challan_no", "fabric_type"):
        op.execute(f"ALTER TABLE threadeye.lots DROP CONSTRAINT ck_lots_{name}_present")
    op.drop_column("inspections", "roll_revision", schema=S)
    op.drop_column("rolls", "revision", schema=S)
    op.drop_column("lots", "decision_snapshot", schema=S)
