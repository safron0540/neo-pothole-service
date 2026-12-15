"""Справочники и сотрудники (диспетчер).

Справочник, на который ссылаются заявки, не удаляется: 409 (UC-12 А2).
"""

from fastapi import APIRouter, status

from app.deps import DbSession, DispatcherUser, Paging
from app.errors import ERROR_RESPONSES
from app.modules.admin import service
from app.modules.admin.schemas import (
    ContractorDistricts,
    ContractorIn,
    ContractorOut,
    ContractorUpdate,
    DistrictIn,
    DistrictOut,
    PasswordReset,
    StreetCatalogDetail,
    StreetCatalogRow,
    StreetGroupOut,
    StreetGroupUpdate,
    StreetIn,
    StreetOut,
    StreetUpdate,
    UserCreate,
    UserOut,
    UserUpdate,
)
from app.schemas import Page, Role, StreetGroup

router = APIRouter(tags=["admin"], responses=ERROR_RESPONSES)


# --- Районы ---------------------------------------------------------------------------


@router.get("/districts", response_model=list[DistrictOut], summary="Районы")
def list_districts(user: DispatcherUser, session: DbSession) -> list[DistrictOut]:
    return service.list_districts(session)


@router.post(
    "/districts",
    response_model=DistrictOut,
    status_code=status.HTTP_201_CREATED,
    summary="Добавить район",
)
def create_district(body: DistrictIn, user: DispatcherUser, session: DbSession) -> DistrictOut:
    return service.create_district(session, body.name)


@router.patch("/districts/{district_id}", response_model=DistrictOut, summary="Переименовать район")
def update_district(
    district_id: int, body: DistrictIn, user: DispatcherUser, session: DbSession
) -> DistrictOut:
    return service.update_district(session, district_id, body.name)


@router.delete(
    "/districts/{district_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Удалить район"
)
def delete_district(district_id: int, user: DispatcherUser, session: DbSession) -> None:
    """Район, на который ссылаются улицы или заявки, не удаляется: 409."""
    service.delete_district(session, district_id)


# --- Группы улиц ----------------------------------------------------------------------


@router.get("/street-groups", response_model=list[StreetGroupOut], summary="Группы улиц А–Е")
def list_street_groups(user: DispatcherUser, session: DbSession) -> list[StreetGroupOut]:
    return service.list_street_groups(session)


@router.put(
    "/street-groups/{code}", response_model=StreetGroupOut, summary="Срок и порог группы улиц"
)
def update_street_group(
    code: StreetGroup, body: StreetGroupUpdate, user: DispatcherUser, session: DbSession
) -> StreetGroupOut:
    """Новый срок действует для новых заявок; рассчитанные сроки не меняются (REQ-074)."""
    return service.update_street_group(session, code, body)


# --- Улицы ----------------------------------------------------------------------------


@router.get("/street-catalog", response_model=Page[StreetCatalogRow], summary="Справочник улиц")
def list_street_catalog(
    user: DispatcherUser,
    session: DbSession,
    paging: Paging,
    q: str | None = None,
    unnamed: bool = False,
    district_id: int | None = None,
    missing_district: bool = False,
    street_group: StreetGroup | None = None,
) -> Page[StreetCatalogRow]:
    return service.list_street_catalog(
        session, paging, q, unnamed, district_id, missing_district, street_group
    )


@router.get(
    "/street-catalog/{street_id}", response_model=StreetCatalogDetail, summary="Части улицы"
)
def street_catalog_detail(
    street_id: int, user: DispatcherUser, session: DbSession
) -> StreetCatalogDetail:
    return service.street_catalog_detail(session, street_id)


@router.patch(
    "/street-catalog/{street_id}",
    response_model=StreetCatalogDetail,
    summary="Изменить улицу целиком",
)
def update_street_catalog(
    street_id: int, body: StreetUpdate, user: DispatcherUser, session: DbSession
) -> StreetCatalogDetail:
    return service.update_street_catalog(session, street_id, body)


@router.get("/streets", response_model=Page[StreetOut], summary="Фрагменты улиц")
def list_streets(
    user: DispatcherUser,
    session: DbSession,
    paging: Paging,
    q: str | None = None,
    district_id: int | None = None,
    street_group: StreetGroup | None = None,
) -> Page[StreetOut]:
    return service.list_streets(session, paging, q, district_id, street_group)


@router.post(
    "/streets",
    response_model=StreetOut,
    status_code=status.HTTP_201_CREATED,
    summary="Добавить улицу",
)
def create_street(body: StreetIn, user: DispatcherUser, session: DbSession) -> StreetOut:
    return service.create_street(session, body)


@router.patch("/streets/{street_id}", response_model=StreetOut, summary="Изменить улицу")
def update_street(
    street_id: int, body: StreetUpdate, user: DispatcherUser, session: DbSession
) -> StreetOut:
    """Правка не меняет уже поданные заявки: адрес и группа в них — снимок.
    Меняются только переданные поля; street_group: null снимает группу."""
    return service.update_street(session, street_id, body)


@router.delete(
    "/streets/{street_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Удалить улицу"
)
def delete_street(street_id: int, user: DispatcherUser, session: DbSession) -> None:
    service.delete_street(session, street_id)


# --- Подрядчики -----------------------------------------------------------------------


@router.get("/contractors", response_model=list[ContractorOut], summary="Подрядчики")
def list_contractors(
    user: DispatcherUser, session: DbSession, is_active: bool | None = None
) -> list[ContractorOut]:
    return service.list_contractors(session, is_active)


@router.post(
    "/contractors",
    response_model=ContractorOut,
    status_code=status.HTTP_201_CREATED,
    summary="Добавить подрядчика",
)
def create_contractor(
    body: ContractorIn, user: DispatcherUser, session: DbSession
) -> ContractorOut:
    """422 — зона некорректна или пересекается с чужой."""
    return service.create_contractor(session, body)


@router.put(
    "/contractor-districts",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Сохранить распределение районов между подрядчиками",
)
def update_contractor_districts(
    body: list[ContractorDistricts], user: DispatcherUser, session: DbSession
) -> None:
    service.update_contractor_districts(session, body)


@router.patch(
    "/contractors/{contractor_id}", response_model=ContractorOut, summary="Изменить подрядчика"
)
def update_contractor(
    contractor_id: int, body: ContractorUpdate, user: DispatcherUser, session: DbSession
) -> ContractorOut:
    """Меняются только переданные поля; is_active: false — подрядчику больше не назначают."""
    return service.update_contractor(session, contractor_id, body)


@router.delete(
    "/contractors/{contractor_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Удалить подрядчика",
)
def delete_contractor(contractor_id: int, user: DispatcherUser, session: DbSession) -> None:
    """Если на подрядчика ссылаются заявки — 409, предлагается сделать его неактивным."""
    service.delete_contractor(session, contractor_id)


# --- Сотрудники -----------------------------------------------------------------------


@router.get("/users", response_model=Page[UserOut], summary="Пользователи")
def list_users(
    user: DispatcherUser,
    session: DbSession,
    paging: Paging,
    role: Role | None = None,
    is_active: bool | None = None,
    staff_only: bool = False,
) -> Page[UserOut]:
    return service.list_users(session, paging, role, is_active, staff_only)


@router.post(
    "/users",
    response_model=UserOut,
    status_code=status.HTTP_201_CREATED,
    summary="Добавить сотрудника",
)
def create_user(body: UserCreate, user: DispatcherUser, session: DbSession) -> UserOut:
    """Только диспетчер или подрядчик; подрядчику обязателен contractor_id. 409 — логин занят."""
    return service.create_user(session, body)


@router.patch("/users/{user_id}", response_model=UserOut, summary="Изменить или отключить")
def update_user(
    user_id: int, body: UserUpdate, user: DispatcherUser, session: DbSession
) -> UserOut:
    """При отключении отзываются все refresh-токены пользователя."""
    return service.update_user(session, user_id, body, user.id)


@router.delete(
    "/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Удалить сотрудника"
)
def delete_user(user_id: int, user: DispatcherUser, session: DbSession) -> None:
    """Сохраняет авторство в истории. Себя и последнего активного диспетчера удалить нельзя."""
    service.delete_user(session, user_id, user.id)


@router.post(
    "/users/{user_id}/reset-password",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Новый пароль сотрудника",
)
def reset_password(
    user_id: int, body: PasswordReset, user: DispatcherUser, session: DbSession
) -> None:
    """Старые сессии сотрудника отзываются."""
    service.reset_password(session, user_id, body.password)
