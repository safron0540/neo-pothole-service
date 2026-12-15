"""Предложения планового ремонта (REQ-046, UC-10): участок улицы 100 м с малыми ямами."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.requests.schemas import RequestSummary
from app.schemas import GeoLineString, Point, Ref, StreetGroup, UtcDateTime

# open/closed ставит пересчёт; planned, declined, done — решение диспетчера (В-16)
ProposalStatus = Literal["open", "closed", "planned", "declined", "done"]
# plan — включить в план, spot — оставить точечный ремонт, done — ремонт по плану выполнен
Decision = Literal["plan", "spot", "done"]


class PlannedRepairOut(BaseModel):
    id: int
    street: Ref
    district: Ref | None
    street_group: StreetGroup | None = Field(description="текущая группа улицы (В-14)")
    segment_idx: int = Field(description="номер участка 100 м от начала линии улицы")
    segment: GeoLineString = Field(description="сам участок для карты, [долгота, широта]")
    center: Point
    pits_count: int = Field(description="отклонённых малых ям с причиной small_pit (В-15)")
    threshold: int = Field(description="порог группы: открыто, если ям больше порога")
    due_at: UtcDateTime | None = None
    photo_after_url: str | None = None
    completed_pits: int | None = None
    status: ProposalStatus
    decided_at: UtcDateTime | None = Field(description="когда диспетчер принял решение")
    contractor: Ref | None = None
    decision_comment: str | None
    created_at: UtcDateTime
    updated_at: UtcDateTime


class PlannedRepairDetail(PlannedRepairOut):
    suggested_contractor_id: int | None = Field(
        None, description="Подрядчик по центру участка, пока диспетчер не подтвердил назначение"
    )
    requests: list[RequestSummary] = Field(description="заявки, из которых сложилось предложение")


class DecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Decision = Field(
        description="plan — передать открытый участок подрядчику, done — завершить ремонт"
    )
    comment: str | None = Field(None, max_length=1000)
    contractor_id: int | None = Field(None, gt=0)
