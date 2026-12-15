"""Пароли и токены без базы: argon2, JWT, хэш refresh, зависимость «роль»."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.security import HTTPAuthorizationCredentials

from app.deps import CurrentUser, current_user, require
from app.errors import ApiError
from app.modules.auth import security


def bearer(token: str) -> HTTPAuthorizationCredentials:
    return HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)


def test_bz_2_password_hash_is_argon2_and_verifies():
    password_hash = security.hash_password("Secret123")
    assert password_hash.startswith("$argon2")
    assert "Secret123" not in password_hash
    assert security.verify_password(password_hash, "Secret123")
    assert not security.verify_password(password_hash, "secret123")
    assert not security.verify_password("not-a-hash", "Secret123")


def test_access_token_roundtrip():
    token = security.create_access_token(7, "contractor", 3, datetime.now(UTC), 1)
    payload = security.decode_access_token(token)
    assert payload["sub"] == "7" and payload["role"] == "contractor" and payload["cid"] == 3


@pytest.mark.parametrize(
    ("ttl", "minutes", "active"),
    [
        (30, 29, True),
        (30, 30, False),
        (30, 31, False),
        (300, 31, True),
        (300, 299, True),
        (300, 300, False),
        (300, 301, False),
    ],
)
def test_access_token_lifetime(monkeypatch, ttl, minutes, active):
    monkeypatch.setattr(security.get_settings(), "jwt_access_minutes", ttl)
    issued = datetime.now(UTC) - timedelta(minutes=minutes)
    token = security.create_access_token(1, "citizen", None, issued, 1)
    assert (security.decode_access_token(token) is not None) == active


def test_access_token_with_wrong_signature_rejected():
    token = security.create_access_token(1, "citizen", None, datetime.now(UTC), 1)
    assert security.decode_access_token(token[:-2] + "xx") is None


def test_refresh_stored_as_sha256():
    token = security.new_refresh_token()
    digest = security.hash_refresh_token(token)
    assert len(digest) == 64 and token not in digest
    assert security.new_refresh_token() != token


def test_current_user_requires_token():
    with pytest.raises(ApiError) as error:
        current_user(None, None)
    assert error.value.status == 401


def test_current_user_from_token():
    token = security.create_access_token(5, "dispatcher", None, datetime.now(UTC), 1)
    from unittest.mock import Mock

    session = Mock()
    from collections import namedtuple

    row = namedtuple("Row", "id role contractor_id")
    session.execute.return_value.one_or_none.return_value = row(5, "dispatcher", None)
    assert current_user(bearer(token), session) == CurrentUser(id=5, role="dispatcher")


def test_role_dependency_forbids_other_roles():
    check = require("dispatcher")
    assert check(CurrentUser(1, "dispatcher")).id == 1
    with pytest.raises(ApiError) as error:
        check(CurrentUser(2, "citizen"))
    assert error.value.status == 403
