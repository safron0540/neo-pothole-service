"""Verified addresses and continuous planning lines."""

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "streets",
        sa.Column("district_manual", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.execute("UPDATE streets SET district_manual=true WHERE catalog_edited OR osm_id IS NULL")
    op.add_column("requests", sa.Column("deadline_snapshot", sa.Interval()))
    op.execute(
        "UPDATE requests SET deadline_snapshot=planned_due_at-detected_at "
        "WHERE planned_due_at IS NOT NULL"
    )
    op.add_column("buildings", sa.Column("street_name", sa.Text()))
    op.alter_column("streets", "district_id", nullable=True)
    op.add_column("streets", sa.Column("route_id", sa.BigInteger(), sa.ForeignKey("streets.id")))
    op.add_column(
        "streets", sa.Column("route_geom", Geometry("LINESTRING", 4326, spatial_index=False))
    )
    op.create_index("ix_streets_route_id", "streets", ["route_id"])
    op.execute("""UPDATE requests r SET duplicate_of_id=NULL WHERE duplicate_of_id IS NOT NULL
        AND (r.status IN ('done','rejected') OR EXISTS (SELECT FROM requests m
        WHERE m.id=r.duplicate_of_id AND (m.status IN ('done','rejected')
        OR m.merged_into_id IS NOT NULL OR m.defect_class<>r.defect_class)))""")


def downgrade():
    # Refuse to invent districts or discard route indexing on populated data.
    op.execute("""DO $$ BEGIN IF EXISTS(SELECT FROM streets WHERE route_id IS NOT NULL
        OR district_id IS NULL) THEN RAISE EXCEPTION 'Restore pre-reindex backup first';
        END IF; END $$""")
    op.drop_index("ix_streets_route_id", table_name="streets")
    op.drop_column("streets", "district_manual")
    op.drop_column("streets", "route_geom")
    op.drop_column("streets", "route_id")
    op.alter_column("streets", "district_id", nullable=False)
    op.drop_column("requests", "deadline_snapshot")
    op.drop_column("buildings", "street_name")
