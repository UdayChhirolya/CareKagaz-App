"""Where family members and documents are kept: Supabase Postgres (via
PostgREST) for rows and Supabase Storage for the original photos/PDFs.

Every function takes the signed-in user's id (`owner`) and only ever touches
that user's rows, so one family can never see another's papers.
Tables and the bucket come from supabase/schema.sql.
"""

import io
import json
import re
import secrets
import threading
import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal

import httpx
from pydantic import BaseModel, Field, field_validator

from app import crypto
from app.ai.schemas import ExtractedDocument
from app.config import get_settings

BUCKET = "documents"
EXT = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/heic": "heic",
    "application/pdf": "pdf",
    "text/plain": "txt",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "video/3gpp": "3gp",
}
SUMMARY_COLS = (
    "id,member_id,category,title,issuer,document_date,expiry_date,amount,mime_type,created_at,"
    "pinned:data->pinned,note:data->>note,note_sealed:data->>note_sealed,pages:data->pages,reminders:data->reminders,deleted_at:data->>deleted_at,"
    "keywords:data->>keywords,media:data->media,folder:data->>folder"
)
# Deleted documents wait in "Recently deleted" for this long, then go for good.
TRASH_DAYS = 30
# Only documents that are not in Recently deleted.
LIVE = {"data->>deleted_at": "is.null"}
RELATIONS = ("self", "spouse", "father", "mother", "son", "daughter", "grandfather", "grandmother", "sibling", "other")


class EmergencyInfo(BaseModel):
    """What a doctor or helper needs in an emergency. All optional."""

    blood_group: str | None = Field(default=None, max_length=8)
    allergies: str | None = Field(default=None, max_length=300)
    conditions: str | None = Field(default=None, max_length=300)
    medicines: str | None = Field(default=None, max_length=300)
    doctor: str | None = Field(default=None, max_length=120)
    contact_name: str | None = Field(default=None, max_length=80)
    contact_phone: str | None = Field(default=None, max_length=24)
    notes: str | None = Field(default=None, max_length=400)


class Member(BaseModel):
    id: str
    name: str
    relation: str
    created_at: str
    info: EmergencyInfo = Field(default_factory=EmergencyInfo)

    @field_validator("info", mode="before")
    @classmethod
    def _null_info(cls, v):
        return v or {}


class Reminder(BaseModel):
    """A reminder the user set on one paper. Nothing is reminded unless they ask."""

    id: str = Field(min_length=1, max_length=40)
    on: Literal["expiry", "date"] = "expiry"  # the paper's expiry date, or a date they picked
    date: str | None = Field(None, description="YYYY-MM-DD, when on == 'date'")
    before_days: int = Field(0, ge=0, le=365)
    channels: list[Literal["push", "email"]] = Field(min_length=1)
    repeat: Literal["none", "monthly", "yearly"] = "none"
    label: str | None = Field(None, max_length=80)
    time: str = Field("09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$", description="HH:MM, India time")


class Media(BaseModel):
    """A photo or video attached to a note or document."""

    id: str
    kind: Literal["image", "video"]
    mime_type: str
    size: int
    added_at: str


class PaperExtras(BaseModel):
    """What the user adds on top of what the AI read."""

    note: str | None = None
    pinned: bool = False
    pages: int = 1
    reminders: list[Reminder] = []
    media: list[Media] = []
    # one of the user's own folders (folders.py), or None for the AI's category
    folder: str | None = None

    @field_validator("pinned", "pages", "reminders", "media", mode="before")
    @classmethod
    def _none_is_default(cls, v, info):
        if v is None:
            return {"pinned": False, "pages": 1, "reminders": [], "media": []}[info.field_name]
        return v


class StoredDocument(PaperExtras, ExtractedDocument):
    id: str
    member_id: str
    mime_type: str
    created_at: str


class DocumentSummary(PaperExtras):
    id: str
    member_id: str
    category: str
    title: str
    issuer: str | None
    document_date: str | None
    expiry_date: str | None
    amount: float | None
    mime_type: str
    created_at: str
    deleted_at: str | None = None
    # search words in English, Hindi and Hinglish, written when the document was read
    keywords: str | None = None


class _Shared(httpx.Client):
    """One connection pool for the whole server. Opening a fresh TLS connection
    to Supabase cost about half a second on the small server, several times per
    request; reusing it makes each call a few milliseconds. `with _client()`
    still works everywhere, it just doesn't close the pool."""

    def __enter__(self) -> "_Shared":
        return self  # httpx would refuse to open the same client twice

    def __exit__(self, *exc) -> None:
        return None


_pool: httpx.Client | None = None


def _client() -> httpx.Client:
    global _pool
    if _pool is None:
        s = get_settings()
        key = s.supabase_service_key
        _pool = _Shared(
            base_url=s.supabase_url.rstrip("/"),
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
            timeout=httpx.Timeout(30, connect=10),
            limits=httpx.Limits(max_connections=40, max_keepalive_connections=20, keepalive_expiry=300),
        )
    return _pool


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _object_path(owner: str, doc_id: str, mime_type: str) -> str:
    return f"{owner}/{doc_id}.{EXT.get(mime_type, 'bin')}"


def _data_where(owner: str, doc_id: str) -> str:
    """What the sealed details of a document are bound to."""
    return f"{owner}/{doc_id}/data"


# Every change to a document's details is read-change-write of one JSON value.
# One change at a time per document, each from a fresh read, so a slow write
# (e.g. counting a wrong share PIN) can never bring back a share link the
# owner just stopped. (The API runs as one server process.)
_locks: defaultdict[str, threading.RLock] = defaultdict(threading.RLock)
_locks_guard = threading.Lock()


def doc_lock(doc_id: str) -> threading.RLock:
    with _locks_guard:
        return _locks[doc_id]


def _open_row(owner: str, doc_id: str, data: dict) -> dict:
    """A row's details with the private part decrypted. An older row still in
    plain text is sealed now, so every document ends up encrypted."""
    if crypto.needs_sealing(data):
        try:
            with doc_lock(doc_id), _client() as c:
                r = c.get("/rest/v1/documents", params={"select": "data", "id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"})
                r.raise_for_status()
                rows = r.json()
                if not rows or not crypto.needs_sealing(rows[0]["data"]):
                    return crypto.open_fields(owner, _data_where(owner, doc_id), rows[0]["data"] if rows else data)
                sealed = crypto.seal_fields(owner, _data_where(owner, doc_id), rows[0]["data"])
                c.patch(
                    "/rest/v1/documents",
                    params={"id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"},
                    json={"data": sealed},
                    headers={"Prefer": "return=minimal"},
                ).raise_for_status()
            return crypto.open_fields(owner, _data_where(owner, doc_id), sealed)
        except httpx.HTTPError:
            pass  # try again next time; reading must not fail because of this
    return crypto.open_fields(owner, _data_where(owner, doc_id), data)



# ---------- members ----------


# The `info` column comes from migration 003. Until it has been run, members
# are read without it so the app keeps working.
_has_info: bool | None = None


def _member_row(c: httpx.Client, owner: str, m: dict) -> Member:
    """A member with their emergency card opened. A card still in plain text
    is sealed now, so every card ends up encrypted."""
    info = m.get("info")
    if crypto.info_needs_sealing(info):
        try:
            c.patch(
                "/rest/v1/members",
                params={"id": f"eq.{m['id']}", "owner_id": f"eq.{owner}"},
                json={"info": crypto.seal_info(owner, m["id"], info)},
                headers={"Prefer": "return=minimal"},
            ).raise_for_status()
        except httpx.HTTPError:
            pass  # try again next time
    return Member(**{**m, "info": crypto.open_info(owner, m["id"], info)})


def list_members(owner: str) -> list[Member]:
    global _has_info
    params = {"owner_id": f"eq.{owner}", "order": "created_at.asc"}
    with _client() as c:
        if _has_info is not False:
            r = c.get("/rest/v1/members", params={**params, "select": "id,name,relation,created_at,info"})
            if r.status_code == 400 and "info" in r.text:
                _has_info = False
            else:
                r.raise_for_status()
                _has_info = True
                return [_member_row(c, owner, m) for m in r.json()]
        r = c.get("/rest/v1/members", params={**params, "select": "id,name,relation,created_at"})
        r.raise_for_status()
    return [Member(**m) for m in r.json()]


class NeedsMigration(RuntimeError):
    pass


def update_member_info(owner: str, member_id: str, info: EmergencyInfo) -> Member | None:
    global _has_info
    with _client() as c:
        r = c.patch(
            "/rest/v1/members",
            params={"id": f"eq.{member_id}", "owner_id": f"eq.{owner}", "select": "id,name,relation,created_at,info"},
            json={"info": crypto.seal_info(owner, member_id, info.model_dump())},
            headers={"Prefer": "return=representation"},
        )
        if r.status_code == 400 and "info" in r.text:
            _has_info = False
            raise NeedsMigration("Emergency info needs a one-time database update (migration 003).")
        r.raise_for_status()
    _has_info = True
    rows = r.json()
    return Member(**{**rows[0], "info": info.model_dump()}) if rows else None


def get_member(owner: str, member_id: str) -> Member | None:
    return next((m for m in list_members(owner) if m.id == member_id), None)


def add_member(owner: str, name: str, relation: str) -> Member:
    m = Member(id=uuid.uuid4().hex, name=name, relation=relation, created_at=_now())
    with _client() as c:
        c.post(
            "/rest/v1/members",
            # `info` is left out so this still works before migration 003 adds the column.
            json={**m.model_dump(exclude={"info"}), "owner_id": owner},
            headers={"Prefer": "return=minimal"},
        ).raise_for_status()
    return m


def update_member(owner: str, member_id: str, name: str, relation: str) -> Member | None:
    with _client() as c:
        r = c.patch(
            "/rest/v1/members",
            params={"id": f"eq.{member_id}", "owner_id": f"eq.{owner}", "select": "id,name,relation,created_at"},
            json={"name": name, "relation": relation},
            headers={"Prefer": "return=representation"},
        )
        r.raise_for_status()
    rows = r.json()
    return Member(**rows[0]) if rows else None


def delete_member(owner: str, member_id: str) -> bool:
    """Removes the person and every document filed under them."""
    if not get_member(owner, member_id):
        return False
    for d in list_documents(owner, member_id, include_deleted=True):
        delete(owner, d.id)
    with _client() as c:
        c.delete("/rest/v1/members", params={"id": f"eq.{member_id}", "owner_id": f"eq.{owner}"}).raise_for_status()
    return True


# ---------- documents ----------


def save(
    owner: str,
    doc: ExtractedDocument,
    member_id: str,
    data: bytes,
    mime_type: str,
    pages: int = 1,
    file_hash: str | None = None,
    note: str | None = None,
    folder: str | None = None,
) -> StoredDocument:
    doc_id = uuid.uuid4().hex
    created = _now()
    extras = PaperExtras(pages=pages, note=note, folder=folder)
    row = {
        "id": doc_id,
        "owner_id": owner,
        "member_id": member_id,
        "category": doc.category.value,
        "title": doc.title,
        "issuer": doc.issuer,
        "document_date": doc.document_date,
        "expiry_date": doc.expiry_date,
        "amount": doc.amount,
        "mime_type": mime_type,
        "data": crypto.seal_fields(
            owner, _data_where(owner, doc_id), {**json.loads(doc.model_dump_json(exclude={"folder_rule"})), **extras.model_dump(), "hash": file_hash}
        ),
        "created_at": created,
    }
    path = _object_path(owner, doc_id, mime_type)
    with _client() as c:
        c.post(
            f"/storage/v1/object/{BUCKET}/{path}",
            content=crypto.seal(owner, path, data),
            headers={"Content-Type": "application/octet-stream" if crypto.enabled() else mime_type},
        ).raise_for_status()
        c.post("/rest/v1/documents", json=row, headers={"Prefer": "return=minimal"}).raise_for_status()
    return StoredDocument(
        **doc.model_dump(), **extras.model_dump(), id=doc_id, member_id=member_id, mime_type=mime_type, created_at=created
    )


def list_documents(owner: str, member_id: str | None = None, include_deleted: bool = False) -> list[DocumentSummary]:
    params = {"select": SUMMARY_COLS, "owner_id": f"eq.{owner}", "order": "created_at.desc", **({} if include_deleted else LIVE)}
    if member_id:
        params["member_id"] = f"eq.{member_id}"
    with _client() as c:
        r = c.get("/rest/v1/documents", params=params)
        r.raise_for_status()
    return [DocumentSummary(**_open_note(owner, d)) for d in r.json()]


def _open_note(owner: str, row: dict) -> dict:
    sealed = row.pop("note_sealed", None)
    if sealed:
        row["note"] = crypto.open_text(owner, f"{_data_where(owner, row['id'])}/note", sealed)
    return row


# ---------- recently deleted ----------


def trash(owner: str, doc_id: str) -> bool:
    """Move to Recently deleted. Share links stop at once."""
    if not get(owner, doc_id):
        return False
    _patch_data(owner, doc_id, {"deleted_at": _now(), "shares": []})
    return True


def restore(owner: str, doc_id: str) -> DocumentSummary | None:
    if not get(owner, doc_id, include_deleted=True):
        return None
    _patch_data(owner, doc_id, {"deleted_at": None})
    return next((d for d in list_documents(owner) if d.id == doc_id), None)


def list_deleted(owner: str) -> list[DocumentSummary]:
    """What is in Recently deleted, newest first. Anything older than
    TRASH_DAYS is removed for good on the way."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=TRASH_DAYS)).isoformat()
    out: list[DocumentSummary] = []
    for d in list_documents(owner, include_deleted=True):
        if not d.deleted_at:
            continue
        if d.deleted_at < cutoff:
            delete(owner, d.id)
        else:
            out.append(d)
    return sorted(out, key=lambda d: d.deleted_at or "", reverse=True)


def _patch_data(owner: str, doc_id: str, changes: dict) -> None:
    with doc_lock(doc_id), _client() as c:
        r = c.get("/rest/v1/documents", params={"select": "data", "id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"})
        r.raise_for_status()
        rows = r.json()
        if not rows:
            return
        c.patch(
            "/rest/v1/documents",
            params={"id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"},
            json={"data": {**rows[0]["data"], **changes}},
            headers={"Prefer": "return=minimal"},
        ).raise_for_status()


# ---------- question history ----------
# Kept as one small JSON file per family next to their documents, newest first.

HISTORY_MAX = 200


def _history_path(owner: str) -> str:
    return f"{owner}/history.json"


def read_history(owner: str) -> list[dict]:
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{_history_path(owner)}")
    if r.status_code in (400, 404):
        return []
    r.raise_for_status()
    try:
        data = json.loads(crypto.open_(owner, _history_path(owner), r.content))
    except ValueError:
        return []
    return data if isinstance(data, list) else []


def write_history(owner: str, items: list[dict]) -> None:
    with _client() as c:
        c.post(
            f"/storage/v1/object/{BUCKET}/{_history_path(owner)}",
            content=crypto.seal(owner, _history_path(owner), json.dumps(items[:HISTORY_MAX]).encode()),
            headers={"Content-Type": "application/json", "x-upsert": "true"},
        ).raise_for_status()


def add_history(owner: str, question: str, answer: str, docs: list[dict], facts: list[dict] | None = None) -> dict:
    item = {"id": uuid.uuid4().hex, "question": question, "answer": answer, "documents": docs, "facts": facts or [], "asked_at": _now()}
    write_history(owner, [item, *read_history(owner)])
    return item


# ---------- profile photo ----------


def _photo_path(owner: str) -> str:
    return f"{owner}/profile.jpg"


LAST_RUN_PATH = "_system/reminders-last-run.json"


def read_last_run() -> str | None:
    """When reminder emails were last worked out (ISO time), so none is missed or sent twice."""
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{LAST_RUN_PATH}")
    if r.status_code in (400, 404):
        return None
    r.raise_for_status()
    try:
        return json.loads(r.content).get("at")
    except (ValueError, AttributeError):
        return None


def write_last_run(at: str) -> None:
    with _client() as c:
        c.post(
            f"/storage/v1/object/{BUCKET}/{LAST_RUN_PATH}",
            content=json.dumps({"at": at}).encode(),
            headers={"Content-Type": "application/json", "x-upsert": "true"},
        ).raise_for_status()


STATE_PATH = "_system/reminders-state.json"


def read_reminder_state() -> dict | None:
    """Which reminder emails went out ("sent": key -> time) and which are
    waiting for the sender to confirm ("pending": run time -> keys).
    None until the first run with this record."""
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{STATE_PATH}")
    if r.status_code in (400, 404):
        return None
    r.raise_for_status()
    try:
        data = json.loads(r.content)
    except ValueError:
        return None
    return {"sent": dict(data.get("sent") or {}), "pending": dict(data.get("pending") or {})}


def write_reminder_state(state: dict) -> None:
    with _client() as c:
        c.post(
            f"/storage/v1/object/{BUCKET}/{STATE_PATH}",
            content=json.dumps(state).encode(),
            headers={"Content-Type": "application/json", "x-upsert": "true"},
        ).raise_for_status()


def save_photo(owner: str, jpeg: bytes) -> None:
    with _client() as c:
        c.post(
            f"/storage/v1/object/{BUCKET}/{_photo_path(owner)}",
            content=crypto.seal(owner, _photo_path(owner), jpeg),
            headers={"Content-Type": "application/octet-stream", "x-upsert": "true"},
        ).raise_for_status()


def read_photo(owner: str) -> bytes | None:
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{_photo_path(owner)}")
    if r.status_code in (400, 404):
        return None
    r.raise_for_status()
    return crypto.open_(owner, _photo_path(owner), r.content)


def delete_photo(owner: str) -> None:
    with _client() as c:
        c.request("DELETE", f"/storage/v1/object/{BUCKET}", json={"prefixes": [_photo_path(owner)]}).raise_for_status()


def get(owner: str, doc_id: str, include_deleted: bool = False) -> StoredDocument | None:
    params = {"select": "*", "id": f"eq.{doc_id}", "owner_id": f"eq.{owner}", **({} if include_deleted else LIVE)}
    with _client() as c:
        r = c.get("/rest/v1/documents", params=params)
        r.raise_for_status()
    rows = r.json()
    if not rows:
        return None
    row = rows[0]
    return StoredDocument(
        **_open_row(owner, row["id"], row["data"]), id=row["id"], member_id=row["member_id"], mime_type=row["mime_type"], created_at=row["created_at"]
    )


def file_info(owner: str, doc_id: str) -> tuple[str, str] | None:
    """Just the file type and title (deleted documents too, for thumbnails).
    Opening a file doesn't need the private details, so they aren't fetched or decrypted."""
    params = {"select": "mime_type,title", "id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"}
    with _client() as c:
        r = c.get("/rest/v1/documents", params=params)
        r.raise_for_status()
    rows = r.json()
    return (rows[0]["mime_type"], rows[0]["title"] or "") if rows else None


# Columns kept next to the JSON so lists can be filtered and sorted.
COLUMNS = ("category", "title", "issuer", "document_date", "expiry_date", "amount")


def update(owner: str, doc_id: str, changes: dict) -> StoredDocument | None:
    """Apply the user's edits (any ExtractedDocument field, member_id, note, pinned, reminders)."""
    with doc_lock(doc_id), _client() as c:
        r = c.get("/rest/v1/documents", params={"select": "data,member_id", "id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"})
        r.raise_for_status()
        rows = r.json()
        if not rows:
            return None
        data = {**_open_row(owner, doc_id, rows[0]["data"]), **{k: v for k, v in changes.items() if k != "member_id"}}
        patch: dict = {"data": crypto.seal_fields(owner, _data_where(owner, doc_id), data), **{k: data.get(k) for k in COLUMNS}}
        if "member_id" in changes:
            patch["member_id"] = changes["member_id"]
        c.patch(
            "/rest/v1/documents",
            params={"id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"},
            json=patch,
            headers={"Prefer": "return=minimal"},
        ).raise_for_status()
    return get(owner, doc_id)


def read_file(owner: str, doc_id: str, mime_type: str) -> bytes:
    path = _object_path(owner, doc_id, mime_type)
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{path}")
        r.raise_for_status()
        blob = r.content
        if crypto.enabled() and not crypto.is_sealed(blob):
            # an older file stored before encryption: lock it now
            c.post(
                f"/storage/v1/object/{BUCKET}/{path}",
                content=crypto.seal(owner, path, blob),
                headers={"Content-Type": "application/octet-stream", "x-upsert": "true"},
            )
            return blob
    return crypto.open_(owner, path, blob)


# ---------- photos and videos attached to a document or note ----------

MAX_MEDIA = 10


THUMB_PX = 240  # lists show photos at about 44 x 56 points


def _thumb_path(owner: str, doc_id: str) -> str:
    return f"{owner}/{doc_id}/thumb.jpg"


def read_thumb(owner: str, doc_id: str, mime_type: str) -> bytes:
    """A small JPEG of a photo document, for lists. Made the first time it's asked
    for and kept (encrypted) next to the document, so lists never download the
    full-size photos. A document's file never changes, so it never goes stale."""
    path = _thumb_path(owner, doc_id)
    kept = read_raw(path)
    if kept:
        try:
            return crypto.open_(owner, path, kept)
        except ValueError:
            pass  # damaged: make it again
    from PIL import Image, ImageOps

    im = ImageOps.exif_transpose(Image.open(io.BytesIO(read_file(owner, doc_id, mime_type)))).convert("RGB")
    im.thumbnail((THUMB_PX, THUMB_PX))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=75, optimize=True)
    small = out.getvalue()
    try:
        write_raw(path, crypto.seal(owner, path, small))
    except httpx.HTTPError:
        pass  # still answer; it's made again next time
    return small


def _media_path(owner: str, doc_id: str, m: Media) -> str:
    return f"{owner}/{doc_id}/media/{m.id}.{EXT.get(m.mime_type, 'bin')}"


def add_media(owner: str, doc_id: str, items: list[tuple[bytes, str]]) -> StoredDocument | None:
    """Store each (bytes, mime type) encrypted, and list it on the document."""
    d = get(owner, doc_id)
    if not d:
        return None
    added = []
    with _client() as c:
        for data, mime in items:
            m = Media(id=uuid.uuid4().hex[:12], kind="video" if mime.startswith("video/") else "image", mime_type=mime, size=len(data), added_at=_now())
            path = _media_path(owner, doc_id, m)
            c.post(
                f"/storage/v1/object/{BUCKET}/{path}",
                content=crypto.seal(owner, path, data),
                headers={"Content-Type": "application/octet-stream"},
            ).raise_for_status()
            added.append(m.model_dump())
    return update(owner, doc_id, {"media": [*(m.model_dump() for m in d.media), *added]})


def read_media(owner: str, doc_id: str, media_id: str) -> tuple[bytes, Media] | None:
    d = get(owner, doc_id)
    m = next((m for m in d.media if m.id == media_id), None) if d else None
    if not m:
        return None
    path = _media_path(owner, doc_id, m)
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{path}")
        r.raise_for_status()
    return crypto.open_(owner, path, r.content), m


def delete_media(owner: str, doc_id: str, media_id: str) -> StoredDocument | None:
    d = get(owner, doc_id)
    m = next((m for m in d.media if m.id == media_id), None) if d else None
    if not m:
        return None
    with _client() as c:
        c.request("DELETE", f"/storage/v1/object/{BUCKET}", json={"prefixes": [_media_path(owner, doc_id, m)]}).raise_for_status()
    return update(owner, doc_id, {"media": [x.model_dump() for x in d.media if x.id != media_id]})


def delete(owner: str, doc_id: str) -> bool:
    """Gone for good: the row, the file, its thumbnail and any photos or videos on it."""
    d = get(owner, doc_id, include_deleted=True)
    if not d:
        return False
    paths = [_object_path(owner, doc_id, d.mime_type), _thumb_path(owner, doc_id), *(_media_path(owner, doc_id, m) for m in d.media)]
    with _client() as c:
        c.request("DELETE", f"/storage/v1/object/{BUCKET}", json={"prefixes": paths}).raise_for_status()
        c.delete("/rest/v1/documents", params={"id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"}).raise_for_status()
    return True


def list_documents_full(owner: str) -> list[StoredDocument]:
    """Every document with its read details, newest first (for answering questions)."""
    with _client() as c:
        r = c.get(
            "/rest/v1/documents",
            params={"select": "id,member_id,mime_type,created_at,data", "owner_id": f"eq.{owner}", "order": "created_at.desc", **LIVE},
        )
        r.raise_for_status()
    return [
        StoredDocument(**_open_row(owner, d["id"], d["data"]), id=d["id"], member_id=d["member_id"], mime_type=d["mime_type"], created_at=d["created_at"])
        for d in r.json()
    ]


# ---------- accounts (for daily reminder emails) ----------


class Account(BaseModel):
    id: str
    email: str | None
    name: str | None
    email_reminders: bool
    reminder_time: str = "09:00"


def list_accounts() -> list[Account]:
    out: list[Account] = []
    page = 1
    with _client() as c:
        while True:
            r = c.get("/auth/v1/admin/users", params={"page": page, "per_page": 200})
            r.raise_for_status()
            users = r.json().get("users", [])
            for u in users:
                meta = u.get("user_metadata") or {}
                out.append(
                    Account(
                        id=u["id"],
                        email=u.get("email"),
                        name=meta.get("full_name") or meta.get("name"),
                        email_reminders=meta.get("email_reminders", True) is not False,
                        reminder_time=meta.get("reminder_time") if re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(meta.get("reminder_time") or "")) else "09:00",
                    )
                )
            if len(users) < 200:
                return out
            page += 1


# ---------- duplicates ----------


def find_by_hash(owner: str, file_hash: str) -> dict | None:
    """An already-saved document with exactly the same file(s), if any."""
    with _client() as c:
        r = c.get(
            "/rest/v1/documents",
            params={"select": "id,title", "owner_id": f"eq.{owner}", "data->>hash": f"eq.{file_hash}", "limit": "1", **LIVE},
        )
        r.raise_for_status()
    rows = r.json()
    return rows[0] if rows else None


# ---------- share links ----------
# A share is a random token kept in the document's data with an end time.
# Anyone with the link can see that one document until then.


def share_id(token: str) -> str:
    """What is stored for a share link: a keyed hash of its token, never the
    token itself, so a copy of the database holds no working links."""
    from app import security  # security imports store

    return security.share_id(token)


def _stored_share(x: dict) -> dict:
    """An older share record that still holds its token: keep only the hash."""
    if "token" in x:
        x = {**{k: v for k, v in x.items() if k != "token"}, "id": share_id(x["token"])}
    return x


def add_share(owner: str, doc_id: str, hours: int, pin_hash: str | None = None) -> dict | None:
    """A new link. Returns its record with the token (shown once, never stored)."""
    with doc_lock(doc_id):
        with _client() as c:
            r = c.get("/rest/v1/documents", params={"select": "data", "id": f"eq.{doc_id}", "owner_id": f"eq.{owner}"})
            r.raise_for_status()
            rows = r.json()
        if not rows:
            return None
        now = datetime.now(timezone.utc)
        live = [_stored_share(x) for x in rows[0]["data"].get("shares") or [] if x.get("expires_at", "") > now.isoformat()]
        token = secrets.token_urlsafe(18)
        share = {"id": share_id(token), "expires_at": (now + timedelta(hours=hours)).isoformat()}
        if pin_hash:
            share["pin"] = pin_hash
        update(owner, doc_id, {"shares": [*live[-4:], share]})
    return {**share, "token": token}


def revoke_shares(owner: str, doc_id: str) -> bool:
    with doc_lock(doc_id):
        return update(owner, doc_id, {"shares": []}) is not None


def find_share(token: str, include_record: bool = False) -> dict | None:
    """The shared document's row (owner_id, id, title, ...) if the link is still
    valid, with the link's own record as "share" (and all of them as "shares"
    when include_record)."""
    sid = share_id(token)
    rows: list = []
    # Links made before tokens were hashed are still found by the token itself.
    for match in ({"id": sid}, {"token": token}):
        with _client() as c:
            r = c.get(
                "/rest/v1/documents",
                params={
                    "select": "id,owner_id,title,category,issuer,document_date,expiry_date,mime_type,shares:data->shares",
                    "data->shares": "cs." + json.dumps([match]),
                    "limit": "1",
                    **LIVE,
                },
            )
            r.raise_for_status()
        rows = r.json()
        if rows:
            break
    if not rows:
        return None
    row = rows[0]
    shares = row.pop("shares") or []
    share = next((x for x in shares if x.get("id") == sid or x.get("token") == token), None)
    if not share or share.get("expires_at", "") <= datetime.now(timezone.utc).isoformat():
        return None
    out = {**row, "expires_at": share["expires_at"], "share": share}
    if include_record:
        out["shares"] = shares
    return out


# ---------- small JSON records kept in storage (PINs, family access) ----------


def read_json(path: str):
    """A small JSON file from storage, or None when it isn't there."""
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{path}")
    if r.status_code in (400, 404):
        return None
    r.raise_for_status()
    try:
        return json.loads(r.content)
    except ValueError:
        return None


def write_json(path: str, data) -> None:
    with _client() as c:
        c.post(
            f"/storage/v1/object/{BUCKET}/{path}",
            content=json.dumps(data).encode(),
            headers={"Content-Type": "application/json", "x-upsert": "true"},
        ).raise_for_status()


def read_raw(path: str) -> bytes | None:
    """A small file from storage as bytes, or None when it isn't there."""
    with _client() as c:
        r = c.get(f"/storage/v1/object/{BUCKET}/{path}")
    if r.status_code in (400, 404):
        return None
    r.raise_for_status()
    return r.content


def write_raw(path: str, data: bytes) -> None:
    with _client() as c:
        c.post(
            f"/storage/v1/object/{BUCKET}/{path}",
            content=data,
            headers={"Content-Type": "application/octet-stream", "x-upsert": "true"},
        ).raise_for_status()


# ---------- deleting an account ----------


def delete_account(owner: str) -> None:
    """Everything this person stored, then the sign-in itself. Cannot be undone."""
    for d in list_documents(owner, include_deleted=True):
        delete(owner, d.id)
    with _client() as c:
        c.delete("/rest/v1/members", params={"owner_id": f"eq.{owner}"}).raise_for_status()
        own_files = [_history_path(owner), _photo_path(owner), f"{owner}/security-pin.json", f"{owner}/activity.json", f"{owner}/delete-code.json", f"{owner}/folders.json", f"{owner}/filing-rules.json"]
        c.request("DELETE", f"/storage/v1/object/{BUCKET}", json={"prefixes": own_files}).raise_for_status()
        r = c.delete(f"/auth/v1/admin/users/{owner}")
        if r.status_code != 404:
            r.raise_for_status()


def delete_json(path: str) -> None:
    with _client() as c:
        c.request("DELETE", f"/storage/v1/object/{BUCKET}", json={"prefixes": [path]})


def update_share(token: str, changes: dict) -> None:
    """Change one share link's record (e.g. count wrong PIN tries). Read fresh
    under the document's lock: if the link was stopped (or the document moved
    to Recently deleted) in the meantime, nothing is written back."""
    row = find_share(token)
    if not row:
        return
    with doc_lock(row["id"]):
        row = find_share(token, include_record=True)
        if not row:
            return
        sid = share_id(token)
        shares = [
            _stored_share({**x, **changes} if (x.get("id") == sid or x.get("token") == token) else x) for x in row["shares"]
        ]
        update(row["owner_id"], row["id"], {"shares": shares})


# ---------- whole-app counts ----------
# Only the columns named by the caller are read. Callers never ask
# for titles, names, notes or the sealed details.


def all_rows(table: str, select: str, page_size: int = 1000) -> list[dict]:
    """Every row of a table (paged, as Supabase returns at most 1000 at once)."""
    out: list[dict] = []
    offset = 0
    with _client() as c:
        while True:
            r = c.get(
                f"/rest/v1/{table}",
                params={"select": select, "order": "created_at.asc"},
                headers={"Range-Unit": "items", "Range": f"{offset}-{offset + page_size - 1}"},
            )
            r.raise_for_status()
            rows = r.json()
            out.extend(rows)
            if len(rows) < page_size:
                return out
            offset += page_size


def list_users() -> list[dict]:
    """Every sign-in account: id, email, name, when it was made and last signed in."""
    out: list[dict] = []
    page = 1
    with _client() as c:
        while True:
            r = c.get("/auth/v1/admin/users", params={"page": page, "per_page": 200})
            r.raise_for_status()
            users = r.json().get("users", [])
            for u in users:
                meta = u.get("user_metadata") or {}
                out.append(
                    {
                        "id": u["id"],
                        "email": u.get("email"),
                        "name": meta.get("full_name") or meta.get("name"),
                        "created_at": u.get("created_at"),
                        "last_sign_in_at": u.get("last_sign_in_at"),
                        "provider": (u.get("app_metadata") or {}).get("provider"),
                    }
                )
            if len(users) < 200:
                return out
            page += 1
