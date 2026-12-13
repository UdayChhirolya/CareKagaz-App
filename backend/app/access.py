"""Family access: an owner lets someone else (by their Google email) see their
vault, with the rights the owner picks: view always, plus add & edit and/or
delete. Both use the same documents; nothing is copied."""

import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Literal

from fastapi import BackgroundTasks, Depends, Header, HTTPException, Request
from pydantic import BaseModel

from app import activity, store
from app.auth import Account, current_account

PATH = "_system/family-access.json"
_CACHE_SECONDS = 20
_cache: tuple[list[dict], float] | None = None

Need = Literal["view", "add", "delete", "owner"]


class Grant(BaseModel):
    id: str
    owner_id: str
    owner_name: str = ""
    owner_email: str = ""
    email: str
    can_add: bool = False
    can_delete: bool = False
    created_at: str = ""


# Changes to the list are made one at a time, each from a fresh copy, so two
# owners saving at once can't undo each other's change. (One server process.)
_lock = threading.RLock()


def _all(fresh: bool = False) -> list[dict]:
    global _cache
    if not fresh and _cache and _cache[1] > time.monotonic():
        return _cache[0]
    data = store.read_json(PATH)
    grants = data.get("grants", []) if isinstance(data, dict) else []
    _cache = (grants, time.monotonic() + _CACHE_SECONDS)
    return grants


def _save(grants: list[dict]) -> None:
    global _cache
    store.write_json(PATH, {"grants": grants})
    _cache = (grants, time.monotonic() + _CACHE_SECONDS)


def given_by(owner: str) -> list[Grant]:
    return [Grant(**g) for g in _all() if g["owner_id"] == owner]


def given_to(email: str) -> list[Grant]:
    email = email.lower()
    return [Grant(**g) for g in _all() if email and g["email"] == email]


def grant(owner: Account, owner_name: str, email: str, can_add: bool, can_delete: bool) -> Grant:
    email = email.strip().lower()
    g = Grant(
        id=uuid.uuid4().hex[:12],
        owner_id=owner.id,
        owner_name=owner_name,
        owner_email=owner.email,
        email=email,
        can_add=can_add,
        can_delete=can_delete,
        created_at=datetime.now(timezone.utc).isoformat(),
    )
    with _lock:
        grants = [g for g in _all(fresh=True) if not (g["owner_id"] == owner.id and g["email"] == email)]
        _save([*grants, g.model_dump()])
    return g


def change(owner: str, grant_id: str, can_add: bool, can_delete: bool) -> Grant | None:
    with _lock:
        grants = _all(fresh=True)
        hit = next((g for g in grants if g["id"] == grant_id and g["owner_id"] == owner), None)
        if not hit:
            return None
        hit = {**hit, "can_add": can_add, "can_delete": can_delete}
        _save([hit if g["id"] == grant_id else g for g in grants])
    return Grant(**hit)


def remove(account: Account, grant_id: str) -> bool:
    """The owner takes access away, or the person leaves a vault shared with them."""
    with _lock:
        grants = _all(fresh=True)
        keep = [g for g in grants if not (g["id"] == grant_id and (g["owner_id"] == account.id or g["email"] == account.email))]
        if len(keep) == len(grants):
            return False
        _save(keep)
    return True


def forget(account: Account) -> None:
    """Every grant this person gave or was given (when they delete their account)."""
    with _lock:
        grants = _all(fresh=True)
        keep = [g for g in grants if g["owner_id"] != account.id and g["email"] != account.email]
        if len(keep) != len(grants):
            _save(keep)


# What each kind of request needs when it is made in someone else's vault.
READ_ONLY_POSTS = ("/ask", "/ask/transcribe")
# Only these spellings of ?forever= mean "no"; anything else the route could
# read as yes (on, t, y, ...) is treated as a permanent delete.
_FOREVER_NO = ("", "0", "false", "f", "no", "n", "off")


def _need(request: Request) -> Need:
    method = request.method.upper()
    if method in ("GET", "HEAD") or request.url.path in READ_ONLY_POSTS:
        return "view"
    path = request.url.path
    if method == "DELETE":
        # Removing something for good stays with the owner: a family member
        # with delete rights can only move documents to Recently deleted.
        # Photos and videos on a document have no Recently deleted, so
        # removing one is for good too.
        forever = any(v.strip().lower() not in _FOREVER_NO for v in request.query_params.getlist("forever"))
        if forever or path == "/trash" or path.startswith("/members/") or "/media/" in path:
            return "owner"
        if not path.endswith("/share"):
            return "delete"
    return "add"


def vault_owner(
    request: Request,
    background: BackgroundTasks,
    account: Account = Depends(current_account),
    x_vault: str | None = Header(default=None),
) -> str:
    """Whose vault this request works on: your own, or one shared with you
    (X-Vault header) if the owner gave you the right for this action."""
    if not x_vault or x_vault == account.id:
        return account.id
    g = next((g for g in given_to(account.email) if g.owner_id == x_vault), None)
    if not g:
        raise HTTPException(403, "You no longer have access to these documents.")
    need = _need(request)
    if need == "owner":
        raise HTTPException(403, "Only the owner can remove this for good.")
    if need == "add" and not g.can_add:
        raise HTTPException(403, "You can only view these documents. Ask the owner for permission to add or edit.")
    if need == "delete" and not g.can_delete:
        raise HTTPException(403, "You can't delete in this vault. Ask the owner for permission.")
    # Write it to the owner's activity log, after the response is sent.
    what = activity.describe(request)
    if what:
        background.add_task(activity.record, g.owner_id, account.email, *what)
    return g.owner_id
