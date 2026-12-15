"""Ручные правки улиц, отчество гражданина и подрядчик планового ремонта.

Revision ID: 0007
Revises: 0006
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "streets",
        sa.Column("catalog_edited", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column("citizens", sa.Column("patronymic", sa.String(100)))
    op.add_column(
        "planned_repair_proposals",
        sa.Column(
            "contractor_id",
            sa.BigInteger(),
            sa.ForeignKey(
                "contractors.id",
                name="fk_planned_repair_proposals_contractor_id_contractors",
                ondelete="RESTRICT",
            ),
        ),
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_planned_repair_proposals_contractor_id_contractors",
        "planned_repair_proposals",
        type_="foreignkey",
    )
    op.drop_column("planned_repair_proposals", "contractor_id")
    op.drop_column("citizens", "patronymic")
    op.drop_column("streets", "catalog_edited")
