"""Planned repair deadline and completion evidence."""

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None

TABLE = "planned_repair_proposals"


def upgrade():
    op.add_column(TABLE, sa.Column("due_at", sa.DateTime(timezone=True)))
    op.add_column(TABLE, sa.Column("after_photo_id", sa.Uuid(), sa.ForeignKey("photos.id")))
    op.add_column(TABLE, sa.Column("completed_pits", sa.Integer()))


def downgrade():
    for column in ("completed_pits", "after_photo_id", "due_at"):
        op.drop_column(TABLE, column)
