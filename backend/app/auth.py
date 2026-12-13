"""Who is calling? Every data endpoint needs a signed-in Supabase user.

The app signs in with Supabase Auth (Google) and sends the access token as
`Authorization: Bearer <token>`. We ask Supabase who the token belongs to and
cache the answer for a few minutes so each request doesn't pay a round trip.
"""

import base64
import hashlib
import json
import time

import httpx
from fastapi import Header, HTTPException, Request
from pydantic import BaseModel

from app.config import get_settings

# Short, so a phone signed out by a newer sign-in elsewhere stops within a minute.
CACHE_SECONDS = 60
_cache: dict[str, tuple["Account", float]] = {}
# Kept open between requests so checking a sign-in doesn't pay a new TLS handshake.
_http = httpx.Client(timeout=10)


class Account(BaseModel):
    id: str
    email: str = ""
    # When this sign-in happened (Unix seconds), from the token. Lets a
    # forgotten security PIN be reset only right after signing in again.
    signed_in_at: float = 0
    # Which sign-in this is (stays the same when the token is refreshed).
    session: str = ""
    # Supabase has confirmed this email belongs to them (always so for Google).
    email_verified: bool = False


def _lookup(token: str) -> dict | None:
    s = get_settings()
    try:
        r = _http.get(
            f"{s.supabase_url.rstrip('/')}/auth/v1/user",
            headers={"apikey": s.supabase_service_key, "Authorization": f"Bearer {token}"},
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Sign-in service is not reachable. Please try again.")
    # Supabase refuses tokens whose session was ended, e.g. when the same
    # account signed in on another device (only one sign-in stays active).
    if r.status_code != 200:
        return None
    return r.json()


def _claims(token: str) -> dict:
    """The token's claims (already checked by Supabase in _lookup)."""
    try:
        part = token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        return claims if isinstance(claims, dict) else {}
    except (IndexError, ValueError, TypeError):
        return {}


def _signed_in_at(token: str) -> float:
    """The newest sign-in time in the token's `amr` claim."""
    try:
        return float(max((a.get("timestamp", 0) for a in _claims(token).get("amr") or []), default=0))
    except (ValueError, TypeError, AttributeError):
        return 0


def _session(token: str) -> str:
    sid = _claims(token).get("session_id")
    return str(sid) if sid else "t:" + hashlib.sha256(token.encode()).hexdigest()[:32]


# Reached before the website's PIN is entered: reading and setting the PIN itself.
PIN_FREE = ("/me/pin", "/me/pin/check")


def _pin_gate(request: Request | None, account: "Account") -> None:
    """On the website (a browser always sends Origin), a vault with a security
    PIN stays shut until the PIN was entered in this sign-in session."""
    if request is None or not request.headers.get("origin") or request.url.path in PIN_FREE:
        return
    from app import security  # imports store, which must not import auth

    if security.pin_is_set(account.id) and not security.is_unlocked(account.id, account.session):
        raise HTTPException(423, "Enter your security PIN to continue.")


def current_account(request: Request = None, authorization: str | None = Header(default=None)) -> Account:  # type: ignore[assignment]
    account = _account(authorization)
    _pin_gate(request, account)
    return account


def _account(authorization: str | None) -> Account:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Please sign in again.")
    token = authorization.split(" ", 1)[1].strip()

    now = time.monotonic()
    hit = _cache.get(token)
    if hit and hit[1] > now:
        return hit[0]

    user = _lookup(token)
    if not user or not user.get("id"):
        raise HTTPException(401, "Please sign in again.")
    account = Account(
        id=user["id"],
        email=(user.get("email") or "").lower(),
        signed_in_at=_signed_in_at(token),
        session=_session(token),
        email_verified=bool(user.get("email_confirmed_at") or user.get("confirmed_at")),
    )
    if len(_cache) > 1000:
        _cache.clear()
    _cache[token] = (account, now + CACHE_SECONDS)
    return account


def current_user(request: Request = None, authorization: str | None = Header(default=None)) -> str:  # type: ignore[assignment]
    return current_account(request, authorization).id


def signed_in_account(authorization: str | None = Header(default=None)) -> Account:
    """The signed-in person, without the website's PIN gate. Only for calls that
    read or change nothing in the vault (the app's usage ping)."""
    return _account(authorization)



def cached_user_id(authorization: str | None) -> str | None:
    """Who made a request that has already been checked (from the cache only,
    never a new lookup). For counting usage after the response."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    hit = _cache.get(authorization.split(" ", 1)[1].strip())
    return hit[0].id if hit else None
