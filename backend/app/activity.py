"""Activity log: what family members did in a vault shared with them.

When someone with family access opens, adds, edits or deletes something in
your documents, a line is written to your log ("rahul@gmail.com opened
Aadhaar card"). Only the owner can read it. It's stored encrypted, next to
the owner's other files, and keeps the latest 300 entries.
"""

import json
import re
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import Request
from pydantic import BaseModel

from app import crypto, store

KEEP = 300
SAME_WITHIN = timedelta(minutes=10)  # opening the same thing again soon isn't logged twice


class Entry(BaseModel):
    id: str
    at: str
    by: str  # the family member's email
    action: str
    doc_id: str | None = None
    title: str | None = None  # filled in when the log is read


def _path(owner: str) -> str:
    return f"{owner}/activity.json"


def read(owner: str) -> list[dict]:
    raw = store.read_raw(_path(owner))
    if raw is None:
        return []
    try:
        data = json.loads(crypto.open_(owner, _path(owner), raw))
    except ValueError:
        return []
    return data if isinstance(data, list) else []


def _write(owner: str, items: list[dict]) -> None:
    store.write_raw(_path(owner), crypto.seal(owner, _path(owner), json.dumps(items[:KEEP]).encode()))


def forget(owner: str) -> None:
    store.delete_json(_path(owner))


# (method, path pattern) -> what it means. Only these are logged; lists,
# searches and thumbnails are not.
_DOC = r"/documents/(?P<doc>[A-Za-z0-9]+)"
RULES: list[tuple[str, str, str]] = [
    ("GET", rf"^{_DOC}$", "opened"),
    ("GET", rf"^{_DOC}/media/[^/]+$", "viewed a photo or video in"),
    ("PATCH", rf"^{_DOC}$", "edited"),
    ("PUT", rf"^{_DOC}/reminders$", "changed reminders on"),
    ("DELETE", rf"^{_DOC}$", "moved to Recently deleted:"),
    ("POST", rf"^{_DOC}/restore$", "restored"),
    ("POST", rf"^{_DOC}/media$", "added photos or videos to"),
    ("DELETE", rf"^{_DOC}/media/[^/]+$", "deleted a photo or video from"),
    ("POST", rf"^{_DOC}/share$", "made a share link for"),
    ("DELETE", rf"^{_DOC}/share$", "stopped sharing"),
    ("POST", r"^/documents$", "added a new document"),
    ("POST", r"^/notes$", "added a note"),
    ("POST", r"^/ask$", "asked a question"),
    ("GET", r"^/export$", "downloaded all documents"),
    ("POST", r"^/members$", "added a family member"),
    ("PUT", r"^/members/[^/]+(/info)?$", "edited a family member"),
    ("POST", r"^/folders$", "made a folder"),
    ("PUT", r"^/folders/[^/]+$", "renamed a folder"),
    ("DELETE", r"^/folders/[^/]+$", "deleted a folder"),
    ("POST", r"^/filing-rules$", "set an auto-filing rule"),
    ("DELETE", r"^/filing-rules/[^/]+$", "removed an auto-filing rule"),
]


def describe(request: Request) -> tuple[str, str | None] | None:
    method, path = request.method.upper(), request.url.path
    for m, pattern, action in RULES:
        hit = re.match(pattern, path) if m == method else None
        if hit:
            return action, hit.groupdict().get("doc")
    return None


def record(owner: str, by: str, action: str, doc_id: str | None) -> None:
    """Add one line (runs after the response is sent). Never breaks the request."""
    try:
        items = read(owner)
        now = datetime.now(timezone.utc)
        recent = next((x for x in items if x.get("by") == by and x.get("action") == action and x.get("doc_id") == doc_id), None)
        if recent and now - datetime.fromisoformat(recent["at"]) < SAME_WITHIN:
            return
        entry = Entry(id=uuid.uuid4().hex[:12], at=now.isoformat(), by=by, action=action, doc_id=doc_id)
        _write(owner, [entry.model_dump(exclude={"title"}), *items])
    except Exception:  # noqa: BLE001 - the log is a convenience, never a reason to fail
        pass


def listing(owner: str) -> list[Entry]:
    """Newest first, with each document's current title."""
    titles = {d.id: d.title for d in store.list_documents(owner, include_deleted=True)}
    return [Entry(**x, title=titles.get(x.get("doc_id") or "")) for x in read(owner)]
