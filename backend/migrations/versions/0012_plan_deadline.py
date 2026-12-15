"""Recalculate active plan deadlines from threshold crossing."""

from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        UPDATE planned_repair_proposals
        SET status='open', decided_at=NULL, decided_by=NULL
        WHERE status='planned' AND contractor_id IS NULL
    """)
    op.execute("""
        UPDATE planned_repair_proposals p
        SET due_at=p.created_at + interval '24 hours' * CASE s.street_group
            WHEN 'А' THEN 5 WHEN 'Б' THEN 5 WHEN 'В' THEN 7
            WHEN 'Г' THEN 10 WHEN 'Д' THEN 14 WHEN 'Е' THEN 20 END
        FROM streets s
        WHERE s.id=p.street_id AND p.status IN ('open','planned')
          AND s.street_group IS NOT NULL
    """)
    op.create_check_constraint(
        "plan_has_contractor",
        "planned_repair_proposals",
        "status != 'planned' OR contractor_id IS NOT NULL",
    )


def downgrade():
    op.drop_constraint("plan_has_contractor", "planned_repair_proposals", type_="check")
