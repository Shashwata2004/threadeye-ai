"""Allow readable roll codes with a mill, roll number, date and sequence."""

import sqlalchemy as sa
from alembic import op

revision = "0009_roll_code_length"
down_revision = "0008_operations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("rolls", "roll_code", type_=sa.String(128), schema="threadeye")


def downgrade() -> None:
    op.alter_column("rolls", "roll_code", type_=sa.String(32), schema="threadeye")
