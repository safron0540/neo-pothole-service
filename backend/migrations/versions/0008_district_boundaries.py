"""Store district boundaries for assigning contractor zones."""

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "districts",
        sa.Column("boundary", Geometry("MULTIPOLYGON", srid=4326, spatial_index=False)),
    )


def downgrade() -> None:
    op.drop_column("districts", "boundary")
