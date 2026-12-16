"""Проверка диагностической команды FCM без обращения к Google."""

import json

import pytest

from app.modules.notifications.push import FcmClient
from scripts.check_fcm import verify_credentials

CREDENTIALS = {
    "project_id": "pothole-test",
    "client_email": "push@pothole-test.iam.gserviceaccount.com",
    "private_key": "test-key",
    "token_uri": "https://oauth2.example/token",
}


def write_credentials(tmp_path, credentials=CREDENTIALS):
    path = tmp_path / "firebase.json"
    path.write_text(json.dumps(credentials), encoding="utf-8")
    return path


def test_verify_credentials_checks_project_id(tmp_path):
    path = write_credentials(tmp_path)

    verify_credentials(path, "pothole-test", oauth=False)

    with pytest.raises(ValueError, match="does not match"):
        verify_credentials(path, "another-project", oauth=False)


def test_verify_credentials_requests_oauth_without_printing_token(tmp_path, monkeypatch, capsys):
    path = write_credentials(tmp_path)

    def fake_access_token(client):
        assert client.credentials["project_id"] == "pothole-test"
        return "test-access-token"

    monkeypatch.setattr(FcmClient, "access_token", fake_access_token)

    verify_credentials(path, "pothole-test", oauth=True)

    output = capsys.readouterr().out
    assert "OAuth access token obtained" in output
    assert "test-access-token" not in output


def test_verify_credentials_reports_invalid_json(tmp_path):
    path = tmp_path / "firebase.json"
    path.write_text("{", encoding="utf-8")

    with pytest.raises(ValueError, match="JSONDecodeError"):
        verify_credentials(path, "pothole-test", oauth=False)
