"""Keep older roll codes usable after a roll is recoded."""

import sqlalchemy as sa
from alembic import op

revision = "0010_legacy_roll_codes"
down_revision = "0009_roll_code_length"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("rolls", sa.Column("legacy_roll_code", sa.String(128)), schema="threadeye")
    op.create_unique_constraint("uq_rolls_legacy_roll_code", "rolls", ["legacy_roll_code"], schema="threadeye")


def downgrade() -> None:
    # Restore the original identifiers before removing their aliases.
    op.execute("UPDATE threadeye.rolls SET roll_code = legacy_roll_code WHERE legacy_roll_code IS NOT NULL")
    op.drop_constraint("uq_rolls_legacy_roll_code", "rolls", schema="threadeye", type_="unique")
    op.drop_column("rolls", "legacy_roll_code", schema="threadeye")
