import datetime
import html
import secrets
from db import db_controller
from db.db_factory import db
import os
from typing import Optional
from urllib.parse import urlencode
from fastapi import APIRouter, HTTPException, Query, Security
from fastapi.responses import HTMLResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import jwt
import httpx
from pydantic import BaseModel

security = HTTPBearer()

_notion_indexes_ready = False


def _get_api_token() -> Optional[str]:
    return os.getenv("API_TOKEN")


def _get_jwt_secret() -> Optional[str]:
    return os.getenv("JWT_SECRET")


async def _ensure_notion_indexes() -> None:
    global _notion_indexes_ready
    if _notion_indexes_ready:
        return

    await db.notion_link_repo.initialize()
    _notion_indexes_ready = True


def _html_page(
    title: str, heading: str, message: str, accent: str = "#0f9d58"
) -> HTMLResponse:
    safe_title = html.escape(title)
    safe_heading = html.escape(heading)
    safe_message = html.escape(message)
    body = f"""<!DOCTYPE html>
        <html lang="en">
        <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{safe_title}</title>
        <style>
            body {{
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            background: #111318;
            color: #f3f4f6;
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            margin: 0;
            padding: 1.5rem;
            }}
            .card {{
            max-width: 440px;
            width: 100%;
            background: #1b1f27;
            border: 1px solid #2b313d;
            border-top: 4px solid {accent};
            border-radius: 12px;
            padding: 2rem;
            box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
            }}
            h1 {{ margin: 0 0 0.75rem; font-size: 1.4rem; }}
            p {{ margin: 0; line-height: 1.5; color: #c7ccd6; }}
        </style>
        </head>
        <body>
        <div class="card">
            <h1>{safe_heading}</h1>
            <p>{safe_message}</p>
        </div>
        </body>
        </html>"""
    return HTMLResponse(content=body)


def verify_api_token(credentials: HTTPAuthorizationCredentials = Security(security)):
    expected_token = _get_api_token()
    if not expected_token or not secrets.compare_digest(
        credentials.credentials, expected_token
    ):
        raise HTTPException(status_code=401, detail="Invalid or missing API Token")
    return credentials.credentials


router = APIRouter(prefix="/api", tags=["Nexsplit Dashboard API"])


class OAuthCallback(BaseModel):
    code: str


@router.post("/auth/discord/callback", tags=["Authentication"])
async def discord_oauth_callback(payload: OAuthCallback):
    """Exchanges Discord code for an access token and returns a session JWT."""
    client_id = os.getenv("CLIENTID")
    client_secret = os.getenv("CLIENTSECRET")
    redirect_uri = os.getenv("REDIRECTAPIURI")
    jwt_secret = os.getenv("JWTSECRET")

    async with httpx.AsyncClient() as client:
        token_res = await client.post(
            "https://discord.com/api/oauth2/token",
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "grant_type": "authorization_code",
                "code": payload.code,
                "redirect_uri": redirect_uri,
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )

        if token_res.status_code != 200:
            raise HTTPException(status_code=400, detail="Invalid Discord Auth Code")

        token_data = token_res.json()
        access_token = token_data.get("access_token")

        user_res = await client.get(
            "https://discord.com/api/users/@me",
            headers={"Authorization": f"Bearer {access_token}"},
        )

        if user_res.status_code != 200:
            raise HTTPException(status_code=400, detail="Failed to fetch Discord user")

        discord_user = user_res.json()
        discord_id = discord_user.get("id")

    expiration = datetime.datetime.now(datetime.UTC) + datetime.timedelta(days=7)
    jwt_payload = {"sub": discord_id, "access_token": access_token, "exp": expiration}

    session_token = jwt.encode(jwt_payload, jwt_secret, algorithm="HS256")

    return {
        "token": session_token,
        "user": {
            "id": discord_id,
            "username": discord_user.get("username"),
            "avatar": discord_user.get("avatar"),
        },
    }


def verify_user_session(credentials: HTTPAuthorizationCredentials = Security(security)):
    """Validates the JWT session token provided by the React web client."""
    jwt_secret = _get_jwt_secret()
    token = credentials.credentials

    try:
        decoded = jwt.decode(token, jwt_secret, algorithms=["HS256"])
        discord_id = decoded.get("sub")
        access_token = decoded.get("access_token")

        if not discord_id:
            raise ValueError("Invalid token payload")

        return {"discord_id": discord_id, "access_token": access_token}

    except (jwt.ExpiredSignatureError, jwt.InvalidTokenError, ValueError) as e:
        raise HTTPException(
            status_code=401, detail=f"Session Invalid or Expired: {str(e)}"
        )


NOTION_OAUTH_AUTHORIZE_URL = "https://api.notion.com/v1/oauth/authorize"
NOTION_OAUTH_TOKEN_URL = "https://api.notion.com/v1/oauth/token"
NOTION_OAUTH_STATE_TTL_SECONDS = 600


@router.get("/auth/notion/start", tags=["Notion Auth"])
async def notion_oauth_start(
    discord_id: str = Query(..., min_length=1, max_length=32),
    _: str = Security(verify_api_token),
):
    """Generates a short-lived Notion OAuth URL bound to a Discord user ID."""
    client_id = os.getenv("NOTION_OAUTH_CLIENT_ID")
    redirect_uri = os.getenv("NOTION_OAUTH_REDIRECT_URI")
    jwt_secret = _get_jwt_secret()

    if not client_id or not redirect_uri or not jwt_secret:
        raise HTTPException(
            status_code=500,
            detail="Notion OAuth is not configured on the backend (missing NOTION_OAUTH_CLIENT_ID, NOTION_OAUTH_REDIRECT_URI, or JWT_SECRET).",
        )

    expiration = datetime.datetime.now(datetime.UTC) + datetime.timedelta(
        seconds=NOTION_OAUTH_STATE_TTL_SECONDS
    )
    state = jwt.encode(
        {"sub": discord_id, "type": "notion_oauth", "exp": expiration},
        jwt_secret,
        algorithm="HS256",
    )

    params = urlencode(
        {
            "client_id": client_id,
            "response_type": "code",
            "owner": "user",
            "redirect_uri": redirect_uri,
            "state": state,
        }
    )
    return {
        "authorize_url": f"{NOTION_OAUTH_AUTHORIZE_URL}?{params}",
        "expires_in": NOTION_OAUTH_STATE_TTL_SECONDS,
    }


@router.get("/auth/notion/callback", response_class=HTMLResponse, tags=["Notion Auth"])
async def notion_oauth_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
):
    """Handles Notion OAuth redirect, verifies state, and stores the linked Notion user."""
    if error:
        return _html_page(
            "Notion Link Canceled",
            "Connection canceled",
            f"Notion returned an error: {error}. You can return to Discord and run /login again.",
            accent="#ff0000",
        )

    if not code or not state:
        return _html_page(
            "Notion Link Failed",
            "Missing authorization data",
            "The callback URL is missing code or state. Please run /login again in Discord.",
            accent="#ff0000",
        )

    jwt_secret = _get_jwt_secret()
    client_id = os.getenv("NOTION_OAUTH_CLIENT_ID")
    client_secret = os.getenv("NOTION_OAUTH_CLIENT_SECRET")
    redirect_uri = os.getenv("NOTION_OAUTH_REDIRECT_URI")

    if not jwt_secret or not client_id or not client_secret or not redirect_uri:
        return _html_page(
            "Notion Link Failed",
            "Server misconfigured",
            "Notion OAuth environment variables are missing on the backend.",
            accent="#ff0000",
        )

    try:
        decoded = jwt.decode(state, jwt_secret, algorithms=["HS256"])
        if decoded.get("type") != "notion_oauth":
            raise ValueError("Invalid state type")
        discord_id = decoded.get("sub")
        if not discord_id:
            raise ValueError("Missing Discord ID in state")
    except (jwt.ExpiredSignatureError, jwt.InvalidTokenError, ValueError):
        return _html_page(
            "Notion Link Expired",
            "Link expired or invalid",
            "This login link has expired or is invalid. Please run /login again in Discord.",
            accent="#ff0000",
        )

    async with httpx.AsyncClient(timeout=15.0) as client:
        token_res = await client.post(
            NOTION_OAUTH_TOKEN_URL,
            auth=(client_id, client_secret),
            json={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect_uri,
            },
            headers={"Content-Type": "application/json"},
        )

    if token_res.status_code != 200:
        return _html_page(
            "Notion Link Failed",
            "Authorization failed",
            "Could not exchange the authorization code with Notion. Please run /login again in Discord.",
            accent="#ff0000",
        )

    token_data = token_res.json()
    owner = token_data.get("owner") or {}
    notion_user = owner.get("user") if owner.get("type") == "user" else None

    if not notion_user or not notion_user.get("id"):
        return _html_page(
            "Notion Link Failed",
            "No Notion user returned",
            "Notion did not return a user profile for this authorization. Make sure you chose your account and try /login again.",
            accent="#ff0000",
        )

    notion_user_id = notion_user["id"]
    notion_name = notion_user.get("name")
    notion_email = (notion_user.get("person") or {}).get("email")

    await _ensure_notion_indexes()
    await db_controller.upsert_notion_link(
        discord_id=discord_id,
        notion_user_id=notion_user_id,
        notion_email=notion_email,
        notion_name=notion_name,
        workspace_id=token_data.get("workspace_id"),
        workspace_name=token_data.get("workspace_name"),
        verified=True,
    )

    display_identity = notion_email or notion_name or notion_user_id
    return _html_page(
        "Notion Linked",
        "Notion account linked!",
        f"Your Discord account is now linked to {display_identity}. You can close this tab and return to Discord.",
        accent="#0f9d58",
    )


@router.get("/notion/link/{discord_id}", tags=["Notion Auth"])
async def get_notion_link(
    discord_id: str,
    _: str = Security(verify_api_token),
):
    """Returns the linked Notion account for a Discord user."""
    await _ensure_notion_indexes()
    link = await db_controller.get_notion_link_by_discord(discord_id)
    if not link:
        raise HTTPException(
            status_code=404, detail="No Notion account linked for this Discord user."
        )
    return link


@router.delete("/notion/link/{discord_id}", tags=["Notion Auth"])
async def delete_notion_link(
    discord_id: str,
    _: str = Security(verify_api_token),
):
    """Unlinks a Discord user's Notion account."""

    await _ensure_notion_indexes()
    deleted = await db_controller.delete_notion_link_by_discord(discord_id)
    if not deleted:
        raise HTTPException(
            status_code=404, detail="No Notion account linked for this Discord user."
        )
    return {"unlinked": True, "discord_id": discord_id}


@router.get("/test")
async def test():
    return "Hello, world!"
