"""Record completion separately from cutting approval and receipt."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0012_cutting_completion"
down_revision = "0011_roll_integrity"
branch_labels = None
depends_on = None
S = "threadeye"


def upgrade() -> None:
    op.add_column(
        "cutting_plans",
        sa.Column("completed_by", UUID(), sa.ForeignKey("threadeye.users.id")),
        schema=S,
    )
    op.add_column("cutting_plans", sa.Column("completed_at", sa.DateTime(timezone=True)), schema=S)


def downgrade() -> None:
    op.drop_column("cutting_plans", "completed_at", schema=S)
    op.drop_column("cutting_plans", "completed_by", schema=S)
