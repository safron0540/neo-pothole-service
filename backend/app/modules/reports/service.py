"""Отчёты, рейтинг и история подрядчика.

Количество и среднее время — в разрезе района, подрядчика или группы улиц. Фильтр общий
с картой для обращений. В аналитике работ малые ямы заменяет один назначенный участок.
"""

from datetime import UTC, datetime

from sqlalchemy import ColumnElement, and_, case, func, literal, select, union_all
from sqlalchemy.orm import Session

from app.core import rules
from app.core.statuses import DONE, IN_PROGRESS, STATUSES
from app.deps import Pagination
from app.errors import ApiError
from app.modules.geo.models import Contractor, District
from app.modules.planned_repair.models import PlanWork
from app.modules.reports.schemas import (
    AvgTimeReport,
    AvgTimeRow,
    CountReport,
    CountRow,
    GroupBy,
    HistoryRow,
    RatingRow,
    RepairType,
    ReportKey,
)
from app.modules.requests.filters import RequestFilter, conditions
from app.modules.requests.models import Request, RequestEvent
from app.schemas import Page, Ref, StatusOut

NO_VALUE = "Не указан"


def _entries(f: RequestFilter, now: datetime, repair_type: RepairType):
    """Одна строка на обычную заявку или цикл участка. Не соединяем участок с его ямами."""
    regular = select(
        Request.id,
        Request.status,
        Request.street_group,
        Request.district_id,
        Request.contractor_id,
        Request.detected_at,
        Request.completed_at,
        Request.planned_due_at,
        Request.defect_class,
        Request.address,
        literal("regular").label("repair_type"),
        literal(None, type_=PlanWork.assigned_at.type).label("assigned_at"),
    ).where(*conditions(f, now), Request.reject_reason.is_distinct_from("small_pit"))
    if repair_type == "regular":
        return regular.subquery()

    status = case((PlanWork.completed_at.is_(None), IN_PROGRESS), else_=DONE)
    plans = select(
        PlanWork.proposal_id.label("id"),
        status.label("status"),
        PlanWork.street_group,
        PlanWork.district_id,
        PlanWork.contractor_id,
        PlanWork.detected_at,
        PlanWork.completed_at,
        PlanWork.planned_due_at,
        literal("small").label("defect_class"),
        PlanWork.address,
        literal("planned").label("repair_type"),
        PlanWork.assigned_at,
    )
    if f.statuses:
        plans = plans.where(status.in_(f.statuses))
    if f.detected_from:
        plans = plans.where(PlanWork.detected_at >= f.detected_from)
    if f.detected_to:
        plans = plans.where(PlanWork.detected_at < f.detected_to)
    if f.defect_class:
        plans = plans.where(f.defect_class == "small")
    for field in ("district_id", "contractor_id", "street_group"):
        value = getattr(f, field)
        if value is not None:
            plans = plans.where(getattr(PlanWork, field) == value)
    return (plans if repair_type == "planned" else union_all(regular, plans)).subquery()


def _late(entry, now):
    return and_(entry.status.in_(rules.OVERDUE_STATUSES), entry.planned_due_at < now)


def _key_columns(entry, group_by: GroupBy) -> tuple[ColumnElement, ColumnElement, list]:
    """(id, название, присоединения) для разреза отчёта."""
    if group_by == "district":
        return entry.district_id, District.name, [(District, District.id == entry.district_id)]
    if group_by == "contractor":
        return (
            entry.contractor_id,
            Contractor.name,
            [(Contractor, Contractor.id == entry.contractor_id)],
        )
    return literal(None), entry.street_group, []


def _key(key_id: int | None, name: str | None) -> ReportKey:
    return ReportKey(id=key_id, name=name or NO_VALUE)


def _grouped(query, joins):
    for model, on in joins:
        query = query.outerjoin(model, on)
    return query


def _sort(rows: list, attr: str) -> list:
    """Сначала самые нагруженные, «Не указан» в конце, при равенстве — по алфавиту."""
    return sorted(rows, key=lambda r: (r.key.name == NO_VALUE, -getattr(r, attr), r.key.name))


def count_report(
    session: Session, f: RequestFilter, group_by: GroupBy, repair_type: RepairType = "all"
) -> CountReport:
    now = datetime.now(UTC)
    entries = _entries(f, now, repair_type)
    entry = entries.c
    key_id, key_name, joins = _key_columns(entry, group_by)
    if group_by != "contractor":
        joins.append((Contractor, Contractor.id == entry.contractor_id))
    done = entry.status == DONE
    on_time = and_(done, entry.completed_at <= entry.planned_due_at)
    query = _grouped(
        select(
            key_id,
            key_name,
            entry.status,
            func.array_agg(func.coalesce(Contractor.name, "Без подрядчика").distinct()),
            func.count(),
            func.count().filter(on_time),
            func.count().filter(_late(entry, now)),
            func.count().filter(entry.repair_type == "planned"),
            func.count().filter(done, entry.planned_due_at.is_not(None)),
        ).select_from(entries),
        joins,
    )
    rows: dict[tuple, CountRow] = {}
    for (
        kid,
        name,
        status,
        names,
        count,
        on_time_count,
        overdue,
        planned,
        with_due,
    ) in session.execute(query.group_by(key_id, key_name, entry.status)):
        row = rows.setdefault(
            (kid, name),
            CountRow(
                contractor_names=[],
                key=_key(kid, name),
                total=0,
                by_status=dict.fromkeys(STATUSES, 0),
                done=0,
                done_on_time=0,
                overdue=0,
            ),
        )
        row.contractor_names = sorted(set(row.contractor_names).union(names))
        row.total += count
        row.planned += planned
        row.done_with_due += with_due
        row.by_status[status] = count
        row.done += count if status == DONE else 0
        row.done_on_time += on_time_count
        row.overdue += overdue
    result = _sort(list(rows.values()), "total")
    appeals = session.scalar(select(func.count(Request.id)).where(*conditions(f, now)))
    return CountReport(
        citizen_requests=appeals,
        group_by=group_by,
        rows=result,
        total=sum(r.total for r in result),
        generated_at=now,
    )


def avg_time_report(
    session: Session, f: RequestFilter, group_by: GroupBy, repair_type: RepairType = "all"
) -> AvgTimeReport:
    """Только выполненные заявки: completed_at − detected_at (REQ-068)."""
    now = datetime.now(UTC)
    entries = _entries(f, now, repair_type)
    entry = entries.c
    key_id, key_name, joins = _key_columns(entry, group_by)
    hours = func.extract("epoch", entry.completed_at - entry.detected_at) / 3600
    on_time = entry.completed_at <= entry.planned_due_at
    query = _grouped(
        select(
            key_id,
            key_name,
            func.count(),
            func.avg(hours),
            func.sum(hours),
            func.min(hours),
            func.max(hours),
            func.count().filter(on_time),
            func.count().filter(entry.planned_due_at.is_not(None)),
        ).select_from(entries),
        joins,
    ).where(entry.status == DONE, entry.completed_at.is_not(None))
    rows = [
        AvgTimeRow(
            key=_key(kid, name),
            done=count,
            total_hours=float(total or 0),
            avg_hours=round(float(avg), 1) if avg is not None else None,
            min_hours=round(float(low), 1) if low is not None else None,
            max_hours=round(float(high), 1) if high is not None else None,
            on_time_share=round(on_time_count / with_due, 3) if with_due else None,
        )
        for kid, name, count, avg, total, low, high, on_time_count, with_due in session.execute(
            query.group_by(key_id, key_name)
        )
    ]
    return AvgTimeReport(group_by=group_by, rows=_sort(rows, "done"), generated_at=now)


# --- Рейтинг и история подрядчика ---------------------------------------------------------


def _work_started():
    """Момент перехода заявки в «В работе» из истории (первый такой переход)."""
    return (
        select(RequestEvent.request_id, func.min(RequestEvent.created_at).label("started"))
        .where(
            RequestEvent.type == "status_changed",
            RequestEvent.payload["to"].astext == IN_PROGRESS,
        )
        .group_by(RequestEvent.request_id)
        .subquery()
    )


def _completion_period(entry, start: datetime | None, end: datetime | None):
    if start is not None and end is not None and start >= end:
        raise ApiError(422, "invalid_period", "Начало периода должно предшествовать концу")
    filters = [entry.status == DONE]
    if start is not None:
        filters.append(entry.completed_at >= start)
    if end is not None:
        filters.append(entry.completed_at < end)
    return filters


def contractor_rating(
    session: Session,
    f: RequestFilter,
    completed_from: datetime | None = None,
    completed_to: datetime | None = None,
    repair_type: RepairType = "all",
) -> list[RatingRow]:
    """Подрядчики по доле выполненных в срок, затем по числу выполненных (REQ-066)."""
    now = datetime.now(UTC)
    entries = _entries(f, now, repair_type)
    entry = entries.c
    started = _work_started()
    done = and_(*_completion_period(entry, completed_from, completed_to))
    hours = func.extract("epoch", entry.completed_at - entry.detected_at) / 3600
    work_hours = (
        func.extract(
            "epoch", entry.completed_at - func.coalesce(entry.assigned_at, started.c.started)
        )
        / 3600
    )
    rows = session.execute(
        select(
            Contractor,
            func.count(entry.id).filter(done),
            func.count(entry.id).filter(done, entry.completed_at <= entry.planned_due_at),
            func.count(entry.id).filter(done, entry.planned_due_at.is_not(None)),
            func.count(entry.id).filter(entry.status == IN_PROGRESS),
            func.count(entry.id).filter(_late(entry, now)),
            func.avg(hours).filter(done),
            func.avg(work_hours).filter(done),
        )
        .select_from(Contractor)
        .outerjoin(entries, entry.contractor_id == Contractor.id)
        .outerjoin(started, and_(entry.repair_type == "regular", started.c.request_id == entry.id))
        .group_by(Contractor.id)
    ).all()

    def share(on_time: int, with_due: int) -> float | None:
        return round(on_time / with_due, 3) if with_due else None

    def rounded(value) -> float | None:
        return round(float(value), 1) if value is not None else None

    result = [
        RatingRow(
            place=0,
            contractor=Ref(id=c.id, name=c.name),
            is_active=c.is_active,
            done=done_count,
            done_on_time=on_time,
            done_late=with_due - on_time,
            on_time_share=share(on_time, with_due),
            in_progress=in_work,
            overdue_now=overdue,
            avg_hours=rounded(avg),
            avg_work_hours=rounded(avg_work),
        )
        for c, done_count, on_time, with_due, in_work, overdue, avg, avg_work in rows
    ]
    result.sort(
        key=lambda r: (
            r.on_time_share is None,
            -(r.on_time_share or 0),
            -r.done,
            r.contractor.name,
        )
    )
    for place, row in enumerate(result, start=1):
        row.place = place
    return result


def contractor_history(
    session: Session,
    contractor_id: int,
    paging: Pagination,
    completed_only: bool = False,
    completed_from: datetime | None = None,
    completed_to: datetime | None = None,
    repair_type: RepairType = "all",
) -> Page[HistoryRow]:
    """История выполнения по выбранному периоду (REQ-065)."""
    if session.get(Contractor, contractor_id) is None:
        raise ApiError(404, "not_found", "Подрядчик не найден")
    now = datetime.now(UTC)
    entries = _entries(RequestFilter(contractor_id=contractor_id), now, repair_type)
    entry = entries.c
    where = []
    order_date = entry.detected_at
    if completed_only or completed_from is not None or completed_to is not None:
        where.extend(_completion_period(entry, completed_from, completed_to))
        order_date = entry.completed_at
    total = session.scalar(select(func.count()).select_from(entries).where(*where))
    rows = session.execute(
        select(entries)
        .where(*where)
        .order_by(order_date.desc(), entry.id.desc(), entry.repair_type, entry.detected_at.desc())
        .limit(paging.limit)
        .offset(paging.offset)
    )
    return Page(
        items=[
            HistoryRow(
                repair_type=r.repair_type,
                id=r.id,
                status=StatusOut.of(r.status),
                defect_class=r.defect_class,
                address=r.address,
                detected_at=r.detected_at,
                planned_due_at=r.planned_due_at,
                completed_at=r.completed_at,
                on_time=rules.done_on_time(r.completed_at, r.planned_due_at),
                hours=rules.hours_between(r.detected_at, r.completed_at),
                is_overdue=rules.is_overdue(r.status, r.planned_due_at, now),
            )
            for r in rows
        ],
        total=total,
        limit=paging.limit,
        offset=paging.offset,
    )
