"""Решение диспетчера по предложению планового ремонта (В-16) [D]: в план, точечный
ремонт, выполнено. После точечного ремонта и выполнения ямы считаются заново."""

from datetime import UTC, datetime, timedelta

import pytest

from app.modules.media import service as media
from app.modules.planned_repair.models import PlannedRepairProposal
from app.modules.planned_repair.service import _start_cycle
from tests.images import image_bytes
from tests.integration.conftest import ZONE, add_contractor, add_user, login
from tests.integration.test_planned_repair import (
    API,
    dispatcher,  # noqa: F401 — фикстура
    proposal,
    reject,
    small_pit,
    street,  # noqa: F401 — фикстура
)


def open_proposal(client, session, headers, street_id, **fields) -> int:
    for _ in range(3):  # порог группы А — 2
        reject(client, headers, small_pit(session, street_id, **fields))
    response = client.get(f"{API}/planned-repairs", headers=headers)
    return next(p["id"] for p in response.json()["items"] if p["street"]["id"] == street_id)


def decide(client, headers, proposal_id, decision, expected=200, **body):
    response = client.post(
        f"{API}/planned-repairs/{proposal_id}/decision",
        json={"decision": decision, **body},
        headers=headers,
    )
    assert response.status_code == expected, response.text
    return response.json()


def test_v_16_plan_then_done(client, session, dispatcher, street):  # noqa: F811
    proposal_id = open_proposal(client, session, dispatcher, street)
    contractor_id = add_contractor(session)
    body = decide(
        client,
        dispatcher,
        proposal_id,
        "plan",
        comment="Ремонт участка в мае",
        contractor_id=contractor_id,
    )
    assert body["contractor"]["id"] == contractor_id
    assert body["status"] == "planned" and body["decision_comment"] == "Ремонт участка в мае"
    assert body["decided_at"] is not None and len(body["requests"]) == 3
    # Включённый в план участок не закрывается сам, даже если ямы пропали из подсчёта
    finished = decide(client, dispatcher, proposal_id, "done")
    assert finished["status"] == "done" and finished["contractor"]["id"] == contractor_id
    assert tuple(proposal(session, street)) == ("done", 0, 2)


def test_v_16_spot_repair_restarts_count(client, session, dispatcher, street):  # noqa: F811
    proposal_id = open_proposal(client, session, dispatcher, street)
    body = decide(client, dispatcher, proposal_id, "spot")
    assert body["status"] == "declined" and body["pits_count"] == 0 and body["requests"] == []
    later = datetime.now(UTC) + timedelta(minutes=1)
    reject(client, dispatcher, small_pit(session, street, detected_at=later))
    reject(client, dispatcher, small_pit(session, street, detected_at=later))
    assert tuple(proposal(session, street)) == ("declined", 2, 2)  # 2 новых — не больше порога
    reject(client, dispatcher, small_pit(session, street, detected_at=later))
    assert tuple(proposal(session, street)) == ("open", 3, 2)  # набралось снова


@pytest.mark.parametrize(
    ("first", "second"), [("plan", "spot"), ("spot", "plan"), ("spot", "done")]
)
def test_v_16_invalid_transition_409(client, session, dispatcher, street, first, second):  # noqa: F811
    proposal_id = open_proposal(client, session, dispatcher, street)
    decide(
        client,
        dispatcher,
        proposal_id,
        first,
        **({"contractor_id": add_contractor(session)} if first == "plan" else {}),
    )
    error = decide(client, dispatcher, proposal_id, second, expected=409)
    assert error["code"] == "invalid_transition"


def test_v_16_done_needs_plan_and_unknown_is_404(client, session, dispatcher, street):  # noqa: F811
    proposal_id = open_proposal(client, session, dispatcher, street)
    decide(client, dispatcher, proposal_id, "done", expected=409)
    decide(client, dispatcher, 10**9, "plan", expected=404)


def test_plan_photo(client, session, dispatcher, street, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(media.get_settings(), "photos_dir", str(tmp_path))
    pid = open_proposal(client, session, dispatcher, street)
    org = add_contractor(session)
    worker = login(client, add_user(session, "contractor", org))
    other = login(client, add_user(session, "contractor"))
    decide(client, dispatcher, pid, "plan", expected=422)
    url = f"{API}/contractor/planned-repairs"
    assert client.get(url, headers=worker).json()["total"] == 0
    before = client.get(f"{API}/planned-repairs/{pid}", headers=dispatcher).json()
    due = datetime.fromisoformat(before["due_at"])
    assert due - datetime.fromisoformat(before["created_at"]) == timedelta(days=5)
    decide(client, dispatcher, pid, "plan", expected=422, contractor_id=org, due_at=due.isoformat())
    reject(client, dispatcher, small_pit(session, street))
    assigned = decide(client, dispatcher, pid, "plan", contractor_id=org)
    assert assigned["due_at"] == before["due_at"]
    decide(client, dispatcher, pid, "plan", expected=409, contractor_id=org)
    assert client.get(url, headers=worker).json()["items"][0]["id"] == pid
    assert client.get(url, headers=other).json()["total"] == 0
    files = {"image": ("after.jpg", image_bytes(), "image/jpeg")}
    action = f"{url}/{pid}/complete"
    assert client.post(action, headers=other, files=files).status_code == 404
    assert client.post(action, headers=worker, files=files).status_code == 204
    assert client.post(action, headers=worker, files=files).status_code == 409
    row = client.get(f"{API}/planned-repairs/{pid}", headers=dispatcher).json()
    assert row["status"] == "done" and row["completed_pits"] == 4 and row["photo_after_url"]


@pytest.mark.parametrize(
    ("group", "days"), [("А", 5), ("Б", 5), ("В", 7), ("Г", 10), ("Д", 14), ("Е", 20)]
)
def test_threshold_clock(group, days):
    prior = datetime.now(UTC) - timedelta(days=30)
    plan = PlannedRepairProposal(created_at=prior, due_at=prior)
    start = datetime.now(UTC)
    _start_cycle(plan, group)
    assert start <= plan.created_at <= datetime.now(UTC)
    assert plan.due_at - plan.created_at == timedelta(days=days)


def test_plan_suggestion(client, session, dispatcher, street):  # noqa: F811
    pid = open_proposal(client, session, dispatcher, street)
    url = f"{API}/planned-repairs/{pid}"

    def detail():
        return client.get(url, headers=dispatcher).json()

    add_contractor(session, zone=ZONE, is_active=False)
    assert detail()["suggested_contractor_id"] is None
    suggested = add_contractor(session, zone=ZONE)
    worker = login(client, add_user(session, "contractor", suggested))
    plans = f"{API}/contractor/planned-repairs"
    row = detail()
    assert row["suggested_contractor_id"] == suggested
    assert row["contractor"] is None and row["status"] == "open"
    assert client.get(plans, headers=worker).json()["total"] == 0
    override = add_contractor(session)
    other = login(client, add_user(session, "contractor", override))
    result = decide(client, dispatcher, pid, "plan", contractor_id=override)
    assert result["suggested_contractor_id"] is None
    assert result["contractor"]["id"] == override
    assert client.get(plans, headers=worker).json()["total"] == 0
    assert client.get(plans, headers=other).json()["items"][0]["id"] == pid
