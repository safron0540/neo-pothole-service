"""Плановый ремонт: предложения по участкам улиц 100 м (REQ-046, UC-10)."""

from typing import Annotated

from fastapi import APIRouter, Query, UploadFile

from app.deps import ContractorStaff, DbSession, DispatcherUser, Paging
from app.errors import ERROR_RESPONSES, ApiError
from app.modules.media.router import read_limited
from app.modules.planned_repair import service
from app.modules.planned_repair.schemas import (
    DecisionIn,
    PlannedRepairDetail,
    PlannedRepairOut,
    ProposalStatus,
)
from app.schemas import Page, StreetGroup

router = APIRouter(tags=["reports"], responses=ERROR_RESPONSES)


@router.get(
    "/planned-repairs",
    response_model=Page[PlannedRepairOut],
    summary="Предложения планового ремонта",
)
def list_planned_repairs(
    user: DispatcherUser,
    session: DbSession,
    paging: Paging,
    status: ProposalStatus | None = "open",
    district_id: int | None = None,
    street_group: Annotated[list[StreetGroup] | None, Query()] = None,
) -> Page[PlannedRepairOut]:
    """По умолчанию только открытые. Предложение открывается, когда отклонённых малых ям
    на участке 100 м больше порога группы улицы, и закрывается само, когда их не больше.
    Решение диспетчера — POST /planned-repairs/{id}/decision [D] (В-16)."""
    return service.list_proposals(session, paging, status, district_id, street_group)


@router.get(
    "/planned-repairs/{proposal_id}",
    response_model=PlannedRepairDetail,
    summary="Предложение и его заявки",
)
def get_planned_repair(
    proposal_id: int, user: DispatcherUser, session: DbSession
) -> PlannedRepairDetail:
    return service.get_proposal(session, proposal_id)


@router.post(
    "/planned-repairs/{proposal_id}/decision",
    response_model=PlannedRepairDetail,
    summary="Решение по предложению",
)
def decide_planned_repair(
    proposal_id: int, body: DecisionIn, user: DispatcherUser, session: DbSession
) -> PlannedRepairDetail:
    """«Включить в план» (plan), «Оставить точечный ремонт» (spot), «Ремонт выполнен» (done).
    После spot и done ямы участка считаются заново с момента решения [D] (В-16)."""
    return service.decide(session, user.id, proposal_id, body)


@router.get("/contractor/planned-repairs", summary="Участки моей организации")
def contractor_plans(
    user: ContractorStaff, session: DbSession, paging: Paging
) -> Page[PlannedRepairOut]:
    if user.contractor_id is None:
        raise ApiError(403, "no_contractor", "Организация не назначена")
    return service.list_proposals(session, paging, None, None, None, user.contractor_id)


@router.post("/contractor/planned-repairs/{proposal_id}/complete", status_code=204)
def complete_plan(
    proposal_id: int, image: UploadFile, user: ContractorStaff, session: DbSession
) -> None:
    if user.contractor_id is None:
        raise ApiError(403, "no_contractor", "Организация не назначена")
    service.complete(session, user.id, user.contractor_id, proposal_id, read_limited(image))
