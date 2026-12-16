"""Проверка ключа Firebase и получения OAuth access token для FCM."""

import argparse
import json
from pathlib import Path

import httpx2
import jwt

from app.config import get_settings
from app.modules.notifications.push import FcmClient


def verify_credentials(path: Path, project_id: str, oauth: bool) -> None:
    try:
        credentials = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(
            f"Firebase credentials file could not be read ({type(error).__name__})."
        ) from error

    if not isinstance(credentials, dict):
        raise ValueError("Firebase credentials file must contain a JSON object.")
    if credentials.get("project_id") != project_id:
        raise ValueError("Firebase credentials project_id does not match --project.")

    required = ("client_email", "private_key", "token_uri")
    if any(not isinstance(credentials.get(key), str) or not credentials[key] for key in required):
        raise ValueError("Firebase credentials are missing required service-account fields.")

    print(f"Firebase credentials are readable for project '{project_id}'.")
    if not oauth:
        return

    client = FcmClient(credentials)
    try:
        client.access_token()
    except (httpx2.HTTPError, jwt.PyJWTError, KeyError, TypeError, ValueError) as error:
        message = f"Google OAuth token request failed ({type(error).__name__})."
        raise RuntimeError(message) from error
    finally:
        client.http.close()

    print("Google OAuth access token obtained; token value was not displayed.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True, help="Expected Firebase project ID")
    parser.add_argument(
        "--oauth",
        action="store_true",
        help="Request a Google OAuth access token to verify credentials and network access",
    )
    args = parser.parse_args()

    credentials_file = get_settings().fcm_credentials_file
    if not credentials_file:
        parser.error("FCM_CREDENTIALS_FILE is not set.")

    try:
        verify_credentials(Path(credentials_file), args.project, args.oauth)
    except (ValueError, RuntimeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
