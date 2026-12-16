"""Предложения планового ремонта: участок улицы 100 м с отклонёнными малыми ямами.

Состав предложения не хранится: он считается запросом по street_id и segment_idx.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class PlannedRepairProposal(Base):
    __tablename__ = "planned_repair_proposals"
    __table_args__ = (
        UniqueConstraint("street_id", "segment_idx"),
        CheckConstraint("segment_idx >= 0", name="segment_idx_not_negative"),
        CheckConstraint(
            "status IN ('open', 'closed', 'planned', 'declined', 'done')", name="status"
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    street_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("streets.id", ondelete="RESTRICT")
    )
    segment_idx: Mapped[int] = mapped_column(Integer)
    pits_count: Mapped[int] = mapped_column(Integer)  # снимок последнего пересчёта
    threshold: Mapped[int] = mapped_column(Integer)  # порог группы на момент пересчёта
    # open/closed ставит пересчёт; planned, declined, done — решение диспетчера (В-16)
    status: Mapped[str] = mapped_column(String(8))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="RESTRICT")
    )
    contractor_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("contractors.id", ondelete="RESTRICT")
    )
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    after_photo_id: Mapped[UUID | None] = mapped_column(ForeignKey("photos.id"))
    completed_pits: Mapped[int | None] = mapped_column(Integer)
    decision_comment: Mapped[str | None] = mapped_column(String(1000))
    # После declined и done ямы участка считаются заново: только поданные позже этого
    counted_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PlanWork(Base):
    """Отдельная работа на каждый цикл ремонта одного и того же участка."""

    __tablename__ = "plan_work"
    proposal_id: Mapped[int] = mapped_column(
        ForeignKey("planned_repair_proposals.id", ondelete="CASCADE"), primary_key=True
    )
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    contractor_id: Mapped[int] = mapped_column(ForeignKey("contractors.id"), index=True)
    assigned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    planned_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    address: Mapped[str] = mapped_column(String(200))
    district_id: Mapped[int | None] = mapped_column(BigInteger)
    street_group: Mapped[str | None] = mapped_column(String(1))
