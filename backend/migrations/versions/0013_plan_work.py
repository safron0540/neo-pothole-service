"""Preserve each assigned repair cycle for reports and contractor history."""

from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE plan_work (
            proposal_id bigint NOT NULL REFERENCES planned_repair_proposals(id) ON DELETE CASCADE,
            detected_at timestamptz NOT NULL,
            contractor_id bigint NOT NULL REFERENCES contractors(id),
            assigned_at timestamptz,
            completed_at timestamptz,
            planned_due_at timestamptz,
            address varchar(200) NOT NULL,
            district_id bigint,
            street_group varchar(1),
            PRIMARY KEY (proposal_id, detected_at)
        )
    """)
    op.create_index("ix_plan_work_contractor_id", "plan_work", ["contractor_id"])
    # Старые записи содержат только время последнего решения.
    op.execute("""
        INSERT INTO plan_work (proposal_id, detected_at, contractor_id, assigned_at,
                               completed_at, planned_due_at, address, district_id, street_group)
        SELECT p.id, p.created_at, p.contractor_id,
               CASE WHEN p.status='planned' THEN p.decided_at END,
               CASE WHEN p.status='done' THEN p.decided_at END,
               p.due_at, s.name, s.district_id, s.street_group
        FROM planned_repair_proposals p JOIN streets s ON s.id=p.street_id
        WHERE p.status IN ('planned','done') AND p.contractor_id IS NOT NULL
    """)


def downgrade():
    op.drop_table("plan_work")
