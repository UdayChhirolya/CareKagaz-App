import asyncio
import csv
import hashlib
import hmac
import io
import json
import logging
import re
from pathlib import Path
import tempfile
import time
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Literal

import httpx
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.gzip import DEFAULT_EXCLUDED_CONTENT_TYPES, GZipMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from app import access, activity, crypto, filing, folders, links, mail, metrics, ratelimit, reminders, security, store
from app.ai.provider import AIBusyError, get_provider
from app.ai.schemas import Category, ExtractedDocument
from app.auth import Account, cached_user_id, current_account, current_user, signed_in_account
from app.config import get_settings

ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"}
MAX_BYTES = 10 * 1024 * 1024

GOOGLE_SITE_TOKEN = "eb142db869c21e5b"  # Search Console ownership file for this server

app = FastAPI(title="CareKagaz API", version="0.5.0")
if not crypto.enabled():
    import logging

    logging.getLogger("uvicorn.error").warning("ENCRYPTION_KEY is not set: new files are stored without encryption.")
# Lists and answers are JSON and shrink to a fraction when compressed. Files
# (PDFs, photos, videos, ZIPs) are already compressed, so they are sent as they are.
app.add_middleware(
    GZipMiddleware,
    minimum_size=1024,
    exclude_content_types=(*DEFAULT_EXCLUDED_CONTENT_TYPES, "application/pdf", "image/*", "application/octet-stream"),
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origin_list,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Standard browser protections on every response: no framing (clickjacking),
    no guessing file types, HTTPS only, and no leaking links to other sites."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers.setdefault("Content-Security-Policy", "frame-ancestors 'none'")
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


_relay_woken = 0.0
_relay_tasks: set = set()  # keeps the background pings alive until done


@app.middleware("http")
async def wake_ai_relay(request: Request, call_next):
    """The Gemini relay (free plan) sleeps when idle and takes ~50 s to wake.
    Any request here means someone is using the app, so nudge the relay awake
    in the background before they ask the AI anything."""
    global _relay_woken
    base = get_settings().gemini_base_url
    now = time.monotonic()
    if base and now - _relay_woken > 240:
        _relay_woken = now

        async def ping():
            try:
                async with httpx.AsyncClient(timeout=90) as c:
                    await c.get(base.rstrip("/") + "/health")
            except httpx.HTTPError:
                pass

        task = asyncio.get_running_loop().create_task(ping())
        _relay_tasks.add(task)
        task.add_done_callback(_relay_tasks.discard)
    return await call_next(request)

# Not counted as using the app: uptime checks.
UNTRACKED = ("/health", "/favicon")


@app.middleware("http")
async def track_usage(request: Request, call_next):
    """Usage counts (metrics.py): which feature, how long it took,
    did it fail, and who was active. Route patterns only, never the content."""
    path = request.url.path
    if path.startswith(UNTRACKED):
        return await call_next(request)
    t0 = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception as e:
        _record(request, 500, t0, type(e).__name__)
        raise
    _record(request, response.status_code, t0)
    return response


def _record(request: Request, status: int, t0: float, error: str | None = None) -> None:
    try:
        route = getattr(request.scope.get("route"), "path", None) or "(unknown)"
        metrics.request(request.method, route, status, (time.perf_counter() - t0) * 1000, error=error)
        uid = cached_user_id(request.headers.get("authorization"))
        if uid and route != "/me/ping" and status < 500:
            metrics.touch(uid)
    except Exception:  # noqa: BLE001 - counting must never break a request
        pass


app.router.on_startup.append(metrics.start)
app.router.on_shutdown.append(metrics.stop)


# Whose documents a request works on: yours, or a vault shared with you.
Owner = Depends(access.vault_owner)
# Always the signed-in person (their photo, question history, PIN, family access).
Me = Depends(current_user)
MeAccount = Depends(current_account)
# Routes that call the AI: limited per person (see ratelimit.py).
AI = [Depends(ratelimit.ai_limit)]


MAX_TOTAL = 30 * 1024 * 1024
MAX_PAGES = 20


def _sniff(data: bytes, claimed: str | None) -> str | None:
    """The real type from the first bytes. Phones sometimes label a file
    "application/octet-stream" or leave the type out."""
    if data[:4] == b"%PDF":
        return "application/pdf"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc"):
        return "image/heic"
    return (claimed or "").split(";")[0] or None


def _read_limited(file: UploadFile, limit: int, too_big: str) -> bytes:
    """Read at most limit bytes, so a huge upload can't fill the server's memory."""
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, too_big)
    return data


def _read_upload(file: UploadFile) -> tuple[bytes, str]:
    data = _read_limited(file, MAX_BYTES, "File is larger than 10 MB")
    mime = _sniff(data, file.content_type)
    if mime not in ALLOWED_TYPES:
        raise HTTPException(415, f"Unsupported file type: {mime or 'unknown'}. Use a PDF or a photo.")
    return data, mime


def _images_to_pdf(images: list[bytes]) -> bytes:
    """Several photos of one paper become a single PDF, one page per photo."""
    from PIL import Image, ImageOps

    pages = []
    for raw in images:
        try:
            im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
        except Exception as e:
            raise HTTPException(415, "One of the photos could not be read. Try JPG or PNG.") from e
        im.thumbnail((2000, 2000))
        pages.append(im)
    out = io.BytesIO()
    pages[0].save(out, format="PDF", save_all=True, append_images=pages[1:], resolution=150)
    return out.getvalue()


MAX_JOINED_PAGES = 200


def _join_pdf(blobs: list[bytes], mimes: list[str]) -> tuple[bytes, int]:
    """Photos and PDFs, in the order picked, joined into one PDF."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.errors import PdfReadError

    out = PdfWriter()
    for blob, mime in zip(blobs, mimes):
        part = blob if mime == "application/pdf" else _images_to_pdf([blob])
        try:
            reader = PdfReader(io.BytesIO(part))
            if reader.is_encrypted:
                raise HTTPException(415, "One of the PDFs is password-protected. Remove the password and try again.")
            for page in reader.pages:
                out.add_page(page)
                if len(out.pages) > MAX_JOINED_PAGES:
                    raise HTTPException(413, f"Up to {MAX_JOINED_PAGES} pages in one document")
        except (PdfReadError, ValueError, KeyError) as e:
            raise HTTPException(415, "One of the PDFs could not be read.") from e
    buf = io.BytesIO()
    out.write(buf)
    return buf.getvalue(), len(out.pages)


def _read_paper(files: list[UploadFile]) -> tuple[bytes, str, int, str]:
    """One uploaded document: a single photo or PDF, or several photos (pages).
    Also returns a fingerprint of the original files, to spot duplicates."""
    if not files:
        raise HTTPException(422, "Add a photo or PDF")
    if len(files) > MAX_PAGES:
        raise HTTPException(413, f"Up to {MAX_PAGES} pages per document")
    read = [_read_upload(f) for f in files]
    blobs = [b for b, _ in read]
    mimes = [m for _, m in read]
    if sum(len(b) for b in blobs) > MAX_TOTAL:
        raise HTTPException(413, "These pages are larger than 30 MB together")
    h = hashlib.sha256()
    for b in blobs:
        h.update(hashlib.sha256(b).digest())
    fingerprint = h.hexdigest()
    if len(files) == 1:
        return blobs[0], mimes[0], 1, fingerprint
    if "application/pdf" in mimes:
        joined, pages = _join_pdf(blobs, mimes)
        return joined, "application/pdf", pages, fingerprint
    return _images_to_pdf(blobs), "application/pdf", len(files), fingerprint


# ---------- public pages Google and visitors can read without the app ----------

STATIC = Path(__file__).parent / "static"


def _page(name: str, media_type: str = "text/html; charset=utf-8") -> Response:
    return Response((STATIC / name).read_bytes(), media_type=media_type, headers={"Cache-Control": "public, max-age=3600"})


@app.get("/privacy", include_in_schema=False)
def privacy_page() -> Response:
    return _page("privacy.html")


@app.get("/terms", include_in_schema=False)
def terms_page() -> Response:
    return _page("terms.html")


@app.get("/legal.css", include_in_schema=False)
def legal_css() -> Response:
    return _page("legal.css", "text/css; charset=utf-8")


@app.get("/google{token}.html", include_in_schema=False)
def site_verification(token: str) -> Response:
    """Google Search Console ownership file for this server's address."""
    if token != GOOGLE_SITE_TOKEN:
        raise HTTPException(404)
    return Response(f"google-site-verification: google{token}.html", media_type="text/html")


@app.get("/health")
def health() -> dict:
    s = get_settings()
    return {
        "status": "ok",
        "ai_provider": s.ai_provider,
        "ai_configured": bool(s.gemini_api_key),
        "encryption": crypto.enabled(),
    }


# ---------- family members ----------


class MemberIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    relation: Literal[store.RELATIONS]  # type: ignore[valid-type]


# ---------- your own folders ----------


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=folders.MAX_NAME)


@app.get("/folders", response_model=list[folders.Folder])
def list_folders(owner: str = Owner) -> list[folders.Folder]:
    return folders.list_folders(owner)


@app.post("/folders", response_model=folders.Folder, status_code=201)
def create_folder(body: FolderIn, owner: str = Owner) -> folders.Folder:
    try:
        return folders.create(owner, body.name)
    except folders.FolderError as e:
        raise HTTPException(422, str(e)) from e


@app.put("/folders/{folder_id}", response_model=folders.Folder)
def rename_folder(folder_id: str, body: FolderIn, owner: str = Owner) -> folders.Folder:
    try:
        f = folders.rename(owner, folder_id, body.name)
    except folders.FolderError as e:
        raise HTTPException(422, str(e)) from e
    if not f:
        raise HTTPException(404, "Folder not found")
    return f


@app.delete("/folders/{folder_id}", status_code=204)
def delete_folder(folder_id: str, owner: str = Owner) -> None:
    """The folder goes; its documents stay and go back to their category."""
    if not folders.remove(owner, folder_id):
        raise HTTPException(404, "Folder not found")
    filing.forget_folder(owner, folder_id)


class RuleIn(BaseModel):
    folder_id: str = Field(min_length=1, max_length=40)
    what: str = Field(min_length=1, max_length=filing.MAX_WHAT)


@app.get("/filing-rules", response_model=list[filing.Rule])
def list_filing_rules(owner: str = Owner) -> list[filing.Rule]:
    return filing.list_rules(owner)


@app.post("/filing-rules", response_model=filing.Rule, status_code=201)
def add_filing_rule(body: RuleIn, owner: str = Owner) -> filing.Rule:
    """New documents of this kind go into this folder by themselves."""
    try:
        return filing.add(owner, body.folder_id, body.what)
    except filing.RuleError as e:
        raise HTTPException(422, str(e)) from e


@app.delete("/filing-rules/{rule_id}", status_code=204)
def delete_filing_rule(rule_id: str, owner: str = Owner) -> None:
    if not filing.remove(owner, rule_id):
        raise HTTPException(404, "Rule not found")


@app.get("/members", response_model=list[store.Member])
def list_members(owner: str = Owner) -> list[store.Member]:
    return store.list_members(owner)


@app.post("/members", response_model=store.Member, status_code=201)
def add_member(body: MemberIn, owner: str = Owner) -> store.Member:
    return store.add_member(owner, body.name.strip(), body.relation)


@app.put("/members/{member_id}", response_model=store.Member)
def update_member(member_id: str, body: MemberIn, owner: str = Owner) -> store.Member:
    m = store.update_member(owner, member_id, body.name.strip(), body.relation)
    if not m:
        raise HTTPException(404, "Family member not found")
    return m


@app.put("/members/{member_id}/info", response_model=store.Member)
def set_member_info(member_id: str, body: store.EmergencyInfo, owner: str = Owner) -> store.Member:
    clean = store.EmergencyInfo(**{k: (v.strip() or None) if isinstance(v, str) else v for k, v in body.model_dump().items()})
    try:
        m = store.update_member_info(owner, member_id, clean)
    except store.NeedsMigration as e:
        raise HTTPException(503, str(e)) from e
    if not m:
        raise HTTPException(404, "Family member not found")
    return m


@app.delete("/members/{member_id}", status_code=204)
def delete_member(member_id: str, owner: str = Owner) -> None:
    if not store.delete_member(owner, member_id):
        raise HTTPException(404, "Family member not found")


# ---------- documents ----------


# Plain `def` endpoints run in a worker thread, so a slow AI call
# doesn't freeze the server for other requests.
class Duplicate(BaseModel):
    id: str
    title: str


class ExtractOut(ExtractedDocument):
    duplicate_of: Duplicate | None = None
    # one of your own folders, when a filing rule of yours matched
    folder: str | None = None
    folder_name: str | None = None


def _rule_folder(owner: str, doc: ExtractedDocument) -> str | None:
    return filing.folder_for(owner, (doc.folder_rule or "").removeprefix("rule:").strip() or None)


@app.post("/documents/extract", response_model=ExtractOut, dependencies=AI)
def extract_document(files: list[UploadFile] = File(...), owner: str = Owner) -> ExtractOut:
    data, mime, _, fingerprint = _read_paper(files)
    dup = store.find_by_hash(owner, fingerprint)
    try:
        doc = get_provider().extract(data, mime, rules=filing.for_ai(owner))
        folder = _rule_folder(owner, doc)
        name = folders.get(owner, folder).name if folder and folders.get(owner, folder) else None
        return ExtractOut(**doc.model_dump(), duplicate_of=Duplicate(**dup) if dup else None, folder=folder if name else None, folder_name=name)
    except AIBusyError as e:
        raise HTTPException(503, str(e)) from e
    except ValidationError as e:
        raise HTTPException(502, "We couldn't understand this document. Try a clearer photo.") from e


@app.post("/documents", response_model=store.StoredDocument, status_code=201)
def save_document(
    files: list[UploadFile] = File(...),
    document: str = Form(..., description="ExtractedDocument JSON, as confirmed by the user"),
    member_id: str = Form(...),
    note: str | None = Form(None, max_length=300, description="The user's own note, typed while uploading"),
    folder: str | None = Form(None, max_length=40, description="One of your own folders to file it in"),
    owner: str = Owner,
) -> store.StoredDocument:
    data, mime, pages, fingerprint = _read_paper(files)
    try:
        doc = ExtractedDocument.model_validate_json(document)
    except ValidationError as e:
        raise HTTPException(422, "Document details are invalid") from e
    if not store.get_member(owner, member_id):
        raise HTTPException(422, "Choose who this document belongs to")
    if folder and not folders.get(owner, folder):
        folder = None  # the folder was deleted meanwhile: file it in its category
    return store.save(owner, doc, member_id, data, mime, pages, fingerprint, note=(note or "").strip() or None, folder=folder or None)


# ---------- import from a link ----------


class ImportListIn(BaseModel):
    url: str = Field(min_length=4, max_length=2000)


class ImportItem(BaseModel):
    source: str
    name: str


class ImportListOut(BaseModel):
    title: str
    items: list[ImportItem]
    skipped: list[str]


class ImportOneIn(BaseModel):
    source: str = Field(min_length=6, max_length=2100)
    member_id: str | None = None


class ImportOneOut(BaseModel):
    status: Literal["saved", "duplicate"]
    document: store.StoredDocument | None = None
    duplicate_of: Duplicate | None = None
    name: str


def _guess_member(owner: str, person: str | None) -> str:
    members = store.list_members(owner)
    if not members:
        raise HTTPException(422, "Add yourself first, then import.")
    if person:
        n = re.sub(r"^(mr|mrs|ms|smt|shri|dr)\.?\s+", "", person.lower())
        for m in members:
            if m.name.split(" ")[0].lower() in n:
                return m.id
    return next((m.id for m in members if m.relation == "self"), members[0].id)


@app.post("/import/list", response_model=ImportListOut)
def import_list(body: ImportListIn, owner: str = Owner) -> ImportListOut:
    """What a link holds: one file, or every PDF/photo/Google Doc in a Drive folder."""
    try:
        found = links.listing(body.url)
    except links.LinkError as e:
        raise HTTPException(422, str(e)) from e
    except httpx.HTTPError as e:
        raise HTTPException(502, "We couldn't reach that link. Try again in a minute.") from e
    return ImportListOut(title=found.title, items=[ImportItem(source=i.source, name=i.name) for i in found.items], skipped=found.skipped)


@app.post("/import/one", response_model=ImportOneOut, dependencies=AI)
def import_one(body: ImportOneIn, owner: str = Owner) -> ImportOneOut:
    """Fetch one item, read it, and file it in its category (like an upload)."""
    try:
        data, ctype, name = links.fetch(body.source)
    except links.LinkError as e:
        raise HTTPException(422, str(e)) from e
    except httpx.HTTPError as e:
        raise HTTPException(502, "We couldn't download this file. Try again in a minute.") from e
    mime = _sniff(data, ctype)
    if mime not in ALLOWED_TYPES:
        raise HTTPException(415, "Not a PDF or photo, so it was skipped.")
    fingerprint = hashlib.sha256(hashlib.sha256(data).digest()).hexdigest()
    if dup := store.find_by_hash(owner, fingerprint):
        return ImportOneOut(status="duplicate", duplicate_of=Duplicate(**dup), name=name)
    try:
        doc = get_provider().extract(data, mime, rules=filing.for_ai(owner))
    except AIBusyError as e:
        raise HTTPException(503, str(e)) from e
    except ValidationError as e:
        raise HTTPException(502, "We couldn't understand this document.") from e
    member = body.member_id if body.member_id and store.get_member(owner, body.member_id) else _guess_member(owner, doc.person_name)
    saved = store.save(owner, doc, member, data, mime, 1, fingerprint, folder=_rule_folder(owner, doc))
    return ImportOneOut(status="saved", document=saved, name=name)


@app.get("/documents", response_model=list[store.DocumentSummary])
def list_documents(member_id: str | None = None, owner: str = Owner) -> list[store.DocumentSummary]:
    return store.list_documents(owner, member_id)


def _fold(text: str) -> str:
    return " ".join(text.casefold().split())


@app.get("/documents/search", response_model=list[str])
def search_documents(q: str, owner: str = Owner) -> list[str]:
    """Ids of documents whose text matches, in any language or script: the
    full text, summary, keywords and notes, not only the title."""
    words = [w for w in _fold(q).split() if len(w) >= 2]
    if not words:
        return []
    out = []
    for d in store.list_documents_full(owner):
        hay = _fold(" ".join(filter(None, [d.title, d.issuer, d.summary, d.full_text, d.keywords, d.note, d.person_name])))
        if all(w in hay for w in words):
            out.append(d.id)
    return out


@app.get("/documents/{doc_id}", response_model=store.StoredDocument)
def get_document(doc_id: str, owner: str = Owner) -> store.StoredDocument:
    doc = store.get(owner, doc_id)
    if not doc:
        raise HTTPException(404, "Document not found")
    return doc


DATE = r"^\d{4}-\d{2}-\d{2}$"


class DocumentPatch(BaseModel):
    """Fields the user can correct or add. Send only what changed."""

    title: str | None = Field(None, min_length=1, max_length=120)
    category: Category | None = None
    member_id: str | None = None
    person_name: str | None = Field(None, max_length=120)
    issuer: str | None = Field(None, max_length=120)
    document_date: str | None = Field(None, pattern=DATE)
    expiry_date: str | None = Field(None, pattern=DATE)
    amount: float | None = Field(None, ge=0)
    summary: str | None = Field(None, max_length=1000)
    note: str | None = Field(None, max_length=300)
    pinned: bool | None = None
    # one of your own folders; "" takes it out and back to its category
    folder: str | None = Field(None, max_length=40)


@app.patch("/documents/{doc_id}", response_model=store.StoredDocument)
def edit_document(doc_id: str, body: DocumentPatch, owner: str = Owner) -> store.StoredDocument:
    changes = body.model_dump(mode="json", exclude_unset=True)
    # An empty string clears an optional field.
    changes = {k: (None if v == "" else v) for k, v in changes.items()}
    if changes.get("title") is None:
        changes.pop("title", None)
    if "member_id" in changes and not store.get_member(owner, changes["member_id"] or ""):
        raise HTTPException(422, "Choose who this document belongs to")
    if changes.get("folder") and not folders.get(owner, changes["folder"]):
        raise HTTPException(422, "That folder no longer exists")
    doc = store.update(owner, doc_id, changes)
    if not doc:
        raise HTTPException(404, "Document not found")
    return doc


class RemindersIn(BaseModel):
    reminders: list[store.Reminder] = Field(max_length=10)


@app.put("/documents/{doc_id}/reminders", response_model=store.StoredDocument)
def set_reminders(doc_id: str, body: RemindersIn, owner: str = Owner) -> store.StoredDocument:
    for r in body.reminders:
        if r.on == "date" and not (r.date and re.match(DATE, r.date)):
            raise HTTPException(422, "Pick a date for the reminder")
    doc = store.update(owner, doc_id, {"reminders": [r.model_dump() for r in body.reminders]})
    if not doc:
        raise HTTPException(404, "Document not found")
    return doc


@app.get("/documents/{doc_id}/file")
def get_document_file(doc_id: str, owner: str = Owner, thumb: bool = False) -> Response:
    """The original file. ?thumb=true: a small JPEG for lists (photos only)."""
    info = store.file_info(owner, doc_id)  # deleted ones too: thumbnails in Recently deleted
    if not info:
        raise HTTPException(404, "Document not found")
    mime_type, title = info
    if thumb and mime_type.startswith("image/"):
        try:
            small = store.read_thumb(owner, doc_id, mime_type)
        except OSError:  # Pillow can't read it: send the original instead
            small = None
        if small is not None:
            return Response(small, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=604800"})
    ext = store.EXT.get(mime_type, "bin")
    name = re.sub(r"[^A-Za-z0-9 ._-]+", "", title).strip() or "document"
    return Response(
        store.read_file(owner, doc_id, mime_type),
        media_type=mime_type,
        headers={
            "Cache-Control": "private, max-age=86400",
            "Content-Disposition": f'inline; filename="{name}.{ext}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


# ---------- share one document with a link that runs out ----------


class ShareIn(BaseModel):
    hours: int = Field(ge=1, le=24 * 30)
    # Optional 4-6 digit PIN the person opening the link must type.
    pin: str | None = None


class ShareOut(BaseModel):
    url: str
    expires_at: str
    has_pin: bool = False


# ---------- photos and videos on a note or document ----------

IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic"}
MAX_VIDEO_BYTES = 40 * 1024 * 1024


def _video_type(data: bytes) -> str | None:
    """What kind of video these bytes are, from the file itself."""
    if data[:4] == b"\x1aE\xdf\xa3":
        return "video/webm"
    if data[4:8] == b"ftyp":
        brand = data[8:12]
        if brand == b"qt  ":
            return "video/quicktime"
        if brand.startswith(b"3g"):
            return "video/3gpp"
        if brand not in (b"heic", b"heix", b"mif1", b"msf1", b"hevc"):
            return "video/mp4"
    return None


def _read_media(file: UploadFile) -> tuple[bytes, str]:
    if (file.content_type or "").startswith("video/"):
        data = _read_limited(file, MAX_VIDEO_BYTES, "Videos can be up to 40 MB. Try a shorter clip.")
        mime = _video_type(data)
        if not mime:
            raise HTTPException(415, "This video type isn't supported. Use MP4, MOV or WebM.")
        return data, mime
    data = _read_limited(file, MAX_BYTES, "Photos can be up to 10 MB.")
    mime = _video_type(data) or _sniff(data, file.content_type)
    if mime not in IMAGE_TYPES and not (mime or "").startswith("video/"):
        raise HTTPException(415, "Add photos or videos only.")
    return data, mime


@app.post("/documents/{doc_id}/media", response_model=store.StoredDocument, status_code=201)
def add_media(doc_id: str, files: list[UploadFile] = File(...), owner: str = Owner) -> store.StoredDocument:
    """Attach photos or videos. They are encrypted like the document itself."""
    doc = store.get(owner, doc_id)
    if not doc:
        raise HTTPException(404, "Document not found")
    if len(doc.media) + len(files) > store.MAX_MEDIA:
        raise HTTPException(413, f"Up to {store.MAX_MEDIA} photos and videos per document.")
    items = [_read_media(f) for f in files]
    saved = store.add_media(owner, doc_id, items)
    if not saved:
        raise HTTPException(404, "Document not found")
    return saved


@app.get("/documents/{doc_id}/media/{media_id}")
def get_media(doc_id: str, media_id: str, owner: str = Owner) -> Response:
    found = store.read_media(owner, doc_id, media_id)
    if not found:
        raise HTTPException(404, "Not found")
    data, m = found
    return Response(data, media_type=m.mime_type, headers={"Cache-Control": "private, max-age=86400"})


@app.delete("/documents/{doc_id}/media/{media_id}", response_model=store.StoredDocument)
def delete_media(doc_id: str, media_id: str, owner: str = Owner) -> store.StoredDocument:
    doc = store.delete_media(owner, doc_id, media_id)
    if not doc:
        raise HTTPException(404, "Not found")
    return doc


@app.post("/documents/{doc_id}/share", response_model=ShareOut)
def share_document(doc_id: str, body: ShareIn, owner: str = Owner) -> ShareOut:
    pin = (body.pin or "").strip()
    if pin and not security.valid_pin(pin, (4, 6)):
        raise HTTPException(422, "The link PIN must be 4 to 6 digits.")
    share = store.add_share(owner, doc_id, body.hours, security.hash_pin(pin) if pin else None)
    if not share:
        raise HTTPException(404, "Document not found")
    return ShareOut(url=f"{get_settings().app_url}/s/{share['token']}", expires_at=share["expires_at"], has_pin=bool(pin))


@app.delete("/documents/{doc_id}/share", status_code=204)
def stop_sharing(doc_id: str, owner: str = Owner) -> None:
    if not store.revoke_shares(owner, doc_id):
        raise HTTPException(404, "Document not found")


class SharedDocument(BaseModel):
    title: str
    category: str
    issuer: str | None
    document_date: str | None
    expiry_date: str | None
    mime_type: str
    expires_at: str
    # PIN links show nothing until the PIN is typed; then `key` opens the file.
    needs_pin: bool = False
    key: str | None = None


class UnlockIn(BaseModel):
    pin: str


GONE = "This link has ended or was stopped. Ask for a new one."


@app.get("/public/share/{token}", response_model=SharedDocument)
def shared_document(token: str) -> SharedDocument:
    row = store.find_share(token)
    if not row:
        raise HTTPException(404, GONE)
    if row["share"].get("pin"):
        if row["share"].get("fails", 0) >= security.MAX_TRIES:
            raise HTTPException(404, LOCKED)
        return SharedDocument(title="Protected document", category="other", issuer=None, document_date=None, expiry_date=None, mime_type="", expires_at=row["expires_at"], needs_pin=True)
    return SharedDocument(**row)


LOCKED = "This link was locked after too many wrong PINs. Ask for a new one."


@app.post("/public/share/{token}/unlock", response_model=SharedDocument)
def unlock_shared(token: str, body: UnlockIn) -> SharedDocument:
    row = store.find_share(token)
    if not row:
        raise HTTPException(404, GONE)
    if not row["share"].get("pin"):
        return SharedDocument(**row)
    # One try at a time per document, counted from a fresh read, so guesses
    # sent all at once can't slip past the 5-try lock.
    with store.doc_lock(row["id"]):
        row = store.find_share(token)
        if not row:
            raise HTTPException(404, GONE)
        share = row["share"]
        fails = share.get("fails", 0)
        if fails >= security.MAX_TRIES:
            raise HTTPException(404, LOCKED)
        if not security.pin_matches(body.pin.strip(), share["pin"]):
            store.update_share(token, {"fails": fails + 1})
            left = security.MAX_TRIES - fails - 1
            raise HTTPException(403, f"Wrong PIN. {left} {'try' if left == 1 else 'tries'} left." if left else LOCKED)
        if fails:
            store.update_share(token, {"fails": 0})
    return SharedDocument(**row, key=security.share_key(token))


@app.get("/public/share/{token}/file")
def shared_file(token: str, key: str | None = None) -> Response:
    row = store.find_share(token)
    if not row:
        raise HTTPException(404, GONE)
    if row["share"].get("pin") and not (key and hmac.compare_digest(key, security.share_key(token))):
        raise HTTPException(403, "Enter the PIN to open this document.")
    ext = store.EXT.get(row["mime_type"], "bin")
    name = re.sub(r"[^A-Za-z0-9 ._-]+", "", row["title"]).strip() or "document"
    return Response(
        store.read_file(row["owner_id"], row["id"], row["mime_type"]),
        media_type=row["mime_type"],
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f'inline; filename="{name}.{ext}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@app.delete("/documents/{doc_id}", status_code=204)
def delete_document(doc_id: str, forever: bool = False, owner: str = Owner, me: str = Me) -> None:
    """Moves the document to Recently deleted (30 days), or removes it for good."""
    if forever and owner != me:
        # Checked here too, with the same reading of `forever` the line below uses.
        raise HTTPException(403, "Only the owner can remove this for good.")
    ok = store.delete(owner, doc_id) if forever else store.trash(owner, doc_id)
    if not ok:
        raise HTTPException(404, "Document not found")


# ---------- recently deleted ----------


@app.get("/trash", response_model=list[store.DocumentSummary])
def list_trash(owner: str = Owner) -> list[store.DocumentSummary]:
    return store.list_deleted(owner)


@app.post("/documents/{doc_id}/restore", response_model=store.DocumentSummary)
def restore_document(doc_id: str, owner: str = Owner) -> store.DocumentSummary:
    doc = store.restore(owner, doc_id)
    if not doc:
        raise HTTPException(404, "Document not found")
    return doc


@app.delete("/trash", status_code=204)
def empty_trash(owner: str = Owner) -> None:
    for d in store.list_deleted(owner):
        store.delete(owner, d.id)


# ---------- profile photo ----------


@app.get("/me/photo")
def get_photo(owner: str = Me) -> Response:
    data = store.read_photo(owner)
    if not data:
        raise HTTPException(404, "No photo")
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, no-cache"})


@app.put("/me/photo", status_code=204)
def set_photo(photo: UploadFile = File(...), crop: str | None = Form(default=None), owner: str = Me) -> None:
    from PIL import Image, ImageOps

    data = _read_limited(photo, MAX_BYTES, "This photo is larger than 10 MB")
    try:
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    except Exception as e:
        raise HTTPException(415, "This photo couldn't be read. Try a JPG or PNG.") from e
    if crop:  # the part the user placed in the circle, as fractions of the photo
        try:
            box = {k: min(1.0, max(0.0, float(v))) for k, v in json.loads(crop).items() if k in ("x", "y", "w", "h")}
            W, H = im.size
            left, top = round(box["x"] * W), round(box["y"] * H)
            right, bottom = min(W, left + max(1, round(box["w"] * W))), min(H, top + max(1, round(box["h"] * H)))
            im = im.crop((left, top, right, bottom))
        except (ValueError, KeyError, TypeError, AttributeError) as e:
            raise HTTPException(422, "The crop couldn't be read.") from e
    im = ImageOps.fit(im, (512, 512), Image.Resampling.LANCZOS)  # square, from the centre
    out = io.BytesIO()
    im.save(out, format="JPEG", quality=86, optimize=True)
    store.save_photo(owner, out.getvalue())


class PingIn(BaseModel):
    # "active": opened or still open (sent every minute); "background": left the app.
    state: Literal["active", "background"] = "active"
    platform: str | None = Field(default=None, max_length=20)
    version: str | None = Field(default=None, max_length=20)


@app.post("/me/ping", status_code=204)
def usage_ping(body: PingIn, account: Account = Depends(signed_in_account)) -> None:
    """How long the app is open, for the owner's usage numbers. Carries no content."""
    metrics.touch(account.id, kind=body.state, platform=body.platform, version=body.version)


@app.delete("/me/photo", status_code=204)
def remove_photo(owner: str = Me) -> None:
    store.delete_photo(owner)


# ---------- download everything (backup) ----------

FOLDERS = {
    "Medical": ("lab_report", "prescription", "medical_other"),
    "Bills & warranty": ("bill", "warranty"),
    "Insurance": ("insurance",),
    "Personal": ("identity", "education", "work"),
    "Bank & money": ("bank",),
    "Home & vehicle": ("property", "vehicle"),
}


def _folder_name(category: str, own: str | None = None) -> str:
    if own:
        return _safe(own)
    return next((name for name, kinds in FOLDERS.items() if category in kinds), "Other")


def _safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9 .,()&_-]+", "", name).strip()[:80] or "document"


def _cell(v):
    """A CSV cell that Excel or Sheets will show as text, never run as a formula."""
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + v
    return v


@app.get("/export")
def export_all(owner: str = Owner) -> StreamingResponse:
    """Every document in one ZIP, in category folders, with a list of what's inside."""
    docs = store.list_documents(owner)
    people = {m.id: m.name for m in store.list_members(owner)}
    own = {f.id: f.name for f in folders.list_folders(owner)}
    buf = tempfile.SpooledTemporaryFile(max_size=32 * 1024 * 1024)
    used: set[str] = set()
    index = io.StringIO()
    rows = csv.writer(index)
    rows.writerow(["File", "Title", "Category", "Person", "Issuer", "Date", "Ends on", "Amount (INR)", "Note", "Added"])
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
        for d in docs:
            ext = store.EXT.get(d.mime_type, "bin")
            who = people.get(d.member_id, "")
            base = f"{_folder_name(d.category, own.get(d.folder or ''))}/{_safe(d.title)}" + (f" - {_safe(who)}" if who else "")
            path, n = f"{base}.{ext}", 2
            while path.lower() in used:
                path, n = f"{base} ({n}).{ext}", n + 1
            used.add(path.lower())
            try:
                z.writestr(path, store.read_file(owner, d.id, d.mime_type))
            except httpx.HTTPError:
                path = "(missing) " + path
            for i, m in enumerate(d.media, 1):
                try:
                    data, _ = store.read_media(owner, d.id, m.id) or (b"", None)
                    z.writestr(f"{base} - media/{i}.{store.EXT.get(m.mime_type, 'bin')}", data)
                except httpx.HTTPError:
                    pass
            rows.writerow(
                [
                    _cell(x)
                    for x in (path, d.title, _folder_name(d.category, own.get(d.folder or "")), who, d.issuer or "", d.document_date or "", d.expiry_date or "", d.amount or "", d.note or "", d.created_at[:10])
                ]
            )
        z.writestr("CareKagaz - list of documents.csv", "\ufeff" + index.getvalue(), compress_type=zipfile.ZIP_DEFLATED)
    size = buf.tell()
    buf.seek(0)

    def chunks():
        try:
            while block := buf.read(256 * 1024):
                yield block
        finally:
            buf.close()

    name = f"CareKagaz backup {datetime.now(timezone.utc):%Y-%m-%d}.zip"
    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Content-Length": str(size),
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


# ---------- ask a question about your papers ----------


class Turn(BaseModel):
    question: str = Field(max_length=500)
    answer: str = Field(max_length=2000)


Language = Literal["en", "hi", "hinglish"]
HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    # The last few turns, so short follow-ups ("and the IFSC?") make sense.
    previous: list[Turn] = Field(default_factory=list, max_length=4)
    language: Language = "en"
    # The user's usual reminder time, for anything they ask to be reminded of.
    reminder_time: str = Field("09:00", pattern=HHMM)


class AnswerFact(BaseModel):
    label: str
    value: str


class AnswerChoice(BaseModel):
    label: str
    question: str


class AskOut(BaseModel):
    answer: str
    facts: list[AnswerFact] = []
    choices: list[AnswerChoice] = []
    documents: list[store.DocumentSummary]
    saved: bool = False  # the message was something to keep, and it was filed as a note
    rule_saved: bool = False  # the message set an auto-filing rule for one of your folders


# ---------- notes: things you tell CareKagaz to keep ----------


class NoteIn(BaseModel):
    text: str = Field(min_length=2, max_length=2000)
    member_id: str | None = None
    language: Language = "en"
    reminder_time: str = Field("09:00", pattern=HHMM)


class NoteOut(BaseModel):
    document: store.StoredDocument
    confirmation: str
    details: list[AnswerFact] = []
    emergency_updated: bool = False
    reminder: bool = False


EMERGENCY_FIELDS = ("blood_group", "allergies", "conditions", "medicines", "doctor", "contact_name", "contact_phone")


def _note_member(members: list[store.Member], person: str | None) -> store.Member:
    me = next((m for m in members if m.relation == "self"), members[0])
    p = (person or "").strip().lower()
    if not p or p in {"me", "my", "mine", "myself", "i", "self", "mera", "meri", "main"}:
        return me
    for m in members:  # a relation ("father", "papa") or a first name
        rel = {"father": ("father", "papa", "dad", "pita"), "mother": ("mother", "mummy", "mom", "maa", "mata")}.get(m.relation, (m.relation,))
        if any(r in p for r in rel) or m.name.split(" ")[0].lower() in p:
            return m
    return me


def file_note(owner: str, text: str, language: str, reminder_time: str, member_id: str | None = None) -> NoteOut:
    members = store.list_members(owner)
    if not members:
        raise HTTPException(422, "Add yourself first, then save notes.")
    today = reminders.today_ist()
    family = ", ".join(f"{m.name} ({'the user' if m.relation == 'self' else m.relation})" for m in members)
    try:
        note = get_provider().file_note(text.strip(), family, f"{today:%A, %d %b %Y}", language)
    except AIBusyError as e:
        raise HTTPException(503, str(e)) from e

    member = next((m for m in members if m.id == member_id), None) or _note_member(members, note.person)
    details = [AnswerFact(label=d.label.strip(" *:"), value=d.value.strip(" *`")) for d in note.details if d.value.strip()][:12]
    body = text.strip() + ("\n\n" + "\n".join(f"{d.label}: {d.value}" for d in details) if details else "")
    doc = ExtractedDocument(
        category=note.category,
        title=note.title.strip()[:80] or "Note",
        person_name=member.name,
        issuer=None,
        document_date=today.isoformat(),
        expiry_date=note.expiry_date if _iso_date(note.expiry_date) else None,
        amount=None,
        summary=note.summary.strip(),
        full_text=body,
    )
    saved = store.save(owner, doc, member.id, body.encode("utf-8"), "text/plain")

    # Emergency-card details go straight onto that person's card too.
    updated = False
    if note.emergency:
        new = {k: v.strip() for k, v in note.emergency.model_dump().items() if k in EMERGENCY_FIELDS and v and v.strip()}
        if new:
            try:
                store.update_member_info(owner, member.id, member.info.model_copy(update=new))
                updated = True
            except (store.NeedsMigration, httpx.HTTPError):
                pass

    has_reminder = False
    if _iso_date(note.remind_on) and note.remind_on >= today.isoformat():
        at = note.remind_time if note.remind_time and re.match(HHMM, note.remind_time) else reminder_time
        r = store.Reminder(id=uuid.uuid4().hex[:8], on="date", date=note.remind_on, before_days=0, channels=["push", "email"], time=at, label=note.title[:80])
        changed = store.update(owner, saved.id, {"reminders": [r.model_dump()]})
        saved = changed or saved
        has_reminder = True
    return NoteOut(document=saved, confirmation=note.confirmation.strip(), details=details, emergency_updated=updated, reminder=has_reminder)


def _iso_date(v: str | None) -> bool:
    try:
        return bool(v) and bool(datetime.strptime(v, "%Y-%m-%d"))
    except ValueError:
        return False


@app.post("/notes", response_model=NoteOut, status_code=201)
def add_note(body: NoteIn, owner: str = Owner) -> NoteOut:
    if body.member_id and not store.get_member(owner, body.member_id):
        raise HTTPException(422, "Choose who this note is about")
    return file_note(owner, body.text, body.language, body.reminder_time, body.member_id)


_io = ThreadPoolExecutor(max_workers=12, thread_name_prefix="db")  # parallel database reads
_ai_log = logging.getLogger("uvicorn.error")
CONTEXT_LIMIT = 70_000  # characters of document text we send to the AI
FULL_DOCS = 8  # the most relevant documents go with their whole text
_WORD = re.compile(r"[a-z0-9]{3,}")
_SKIP = {"the", "and", "what", "when", "where", "which", "how", "does", "did", "my", "mera", "meri", "mere", "kab", "kya", "hai", "kar", "ke", "do", "batao", "tell", "give", "show", "with", "for", "from", "this", "that"}


def _words(text: str) -> set[str]:
    return {w for w in _WORD.findall(text.lower()) if w not in _SKIP}


def _relevance(d: store.StoredDocument, who: str, q: set[str]) -> float:
    """How well a document matches the question's words (title and names count most)."""
    head = _words(" ".join(filter(None, [d.title, d.issuer, d.category.value.replace("_", " "), who, d.person_name or ""])))
    body = _words(" ".join(filter(None, [d.summary, d.note or "", d.full_text])))
    return 3 * len(q & head) + len(q & body)


def _doc_context(d: store.StoredDocument, who: str, full: bool) -> str:
    parts = [f"[doc:{d.id}] {d.title} ({d.category.value}) for {who}"]
    for label, v in (
        ("issuer", d.issuer),
        ("date", d.document_date),
        ("expires", d.expiry_date),
        ("amount INR", d.amount),
        ("added", d.created_at[:10]),
        ("original kept at / note", d.note),
    ):
        if v:
            parts.append(f"{label}: {v}")
    parts.append(f"summary: {d.summary}")
    if d.lab_values:
        parts.append(
            "results: "
            + "; ".join(f"{v.test_name} {v.value} {v.unit or ''} (range {v.normal_range or '?'})" for v in d.lab_values)
        )
    if d.medicines:
        parts.append(
            "medicines: " + "; ".join(f"{m.name} {m.dose or ''} {m.timing or ''} {m.duration or ''}".strip() for m in d.medicines)
        )
    parts.append(f"full text: {d.full_text[:6000] if full else d.full_text[:400]}")
    return "\n".join(parts)


AUDIO_TYPES = {"audio/webm", "audio/ogg", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac", "audio/mpeg", "audio/wav", "audio/3gpp"}


class Transcript(BaseModel):
    text: str


@app.post("/ask/transcribe", response_model=Transcript, dependencies=AI)
def transcribe(audio: UploadFile = File(...), owner: str = Owner) -> Transcript:
    data = _read_limited(audio, 5 * 1024 * 1024, "Keep the question under a minute")
    mime = (audio.content_type or "").split(";")[0]
    if data[4:8] == b"ftyp" and mime not in AUDIO_TYPES:
        mime = "audio/mp4"  # m4a recorded on the phone, sent without a type
    if mime in ("audio/m4a", "audio/x-m4a"):
        mime = "audio/mp4"
    if mime not in AUDIO_TYPES:
        raise HTTPException(415, f"Unsupported audio type: {mime}")
    try:
        text = get_provider().transcribe(data, mime).strip()
    except AIBusyError as e:
        raise HTTPException(503, str(e)) from e
    if not text:
        raise HTTPException(422, "We couldn't hear a question. Try again a little closer to the phone.")
    return Transcript(text=text[:500])


def _summary(d: store.StoredDocument) -> store.DocumentSummary:
    """The list view of a document we already hold, so answering needs no second read."""
    return store.DocumentSummary.model_validate(d.model_dump())


def _set_rule_from_chat(owner: str, me: str, question: str, folder_name: str, what: str) -> AskOut:
    """ "Loan papers should go to Loan Documents": find (or make) that folder and keep the rule."""
    name = " ".join(folder_name.split()).strip(" \"'")[: folders.MAX_NAME]
    f = next((x for x in folders.list_folders(owner) if x.name.lower() == name.lower()), None)
    try:
        if not f:
            f = folders.create(owner, name)
        filing.add(owner, f.id, what or name)
    except (folders.FolderError, filing.RuleError) as e:
        return AskOut(answer=str(e), documents=[])
    answer = f'Done. From now on, {what.rstrip(".") or "these documents"} will go to your "{f.name}" folder when you upload them.'
    try:
        store.add_history(me, question, answer, [], [])
    except httpx.HTTPError:
        pass
    return AskOut(answer=answer, documents=[], rule_saved=True)


@app.post("/ask", response_model=AskOut, dependencies=AI)
def ask(body: AskIn, background: BackgroundTasks, owner: str = Owner, me: str = Me) -> AskOut:
    t0 = time.monotonic()
    # Three reads from the database at once instead of one after another.
    f_members = _io.submit(store.list_members, owner)
    f_docs = _io.submit(store.list_documents_full, owner)
    f_folders = _io.submit(folders.list_folders, owner)
    members, docs, own_folders = f_members.result(), f_docs.result(), f_folders.result()
    t_read = time.monotonic() - t0
    if not members:
        return AskOut(answer="Add yourself first, then ask.", documents=[])

    who = {m.id: m.name + ("" if m.relation == "self" else f" ({m.relation})") for m in members}
    header = f"Today is {reminders.today_ist():%d %b %Y}. Family: " + ", ".join(
        f"{m.name} ({'the user' if m.relation == 'self' else m.relation})" for m in members
    )
    if own_folders:
        header += ". The user's own folders: " + ", ".join(f'"{f.name}"' for f in own_folders)
    # Follow-ups lean on the earlier question too ("and its IFSC?").
    q = _words(" ".join([body.question, *(t.question for t in body.previous[-2:])]))
    ranked = sorted(docs, key=lambda d: _relevance(d, who.get(d.member_id, ""), q), reverse=True)
    top = {d.id for d in ranked[:FULL_DOCS] if _relevance(d, who.get(d.member_id, ""), q) > 0}
    chunks, used = [header], len(header)
    for d in ranked:
        c = _doc_context(d, who.get(d.member_id, "someone"), d.id in top)
        if used + len(c) > CONTEXT_LIMIT:
            continue
        chunks.append(c)
        used += len(c)
    previous = "\n".join(f"Q: {t.question}\nA: {t.answer}" for t in body.previous[-4:])

    t1 = time.monotonic()
    try:
        out = get_provider().answer(body.question.strip(), "\n\n".join(chunks), previous, body.language)
    except AIBusyError as e:
        raise HTTPException(503, str(e)) from e
    _ai_log.info("ask timing: read %.2fs (%d docs), prepare %.2fs, ai %.2fs, context %d chars",
                 t_read, len(docs), t1 - t0 - t_read, time.monotonic() - t1, used)

    if out.filing_rule and out.filing_rule.folder.strip():
        if owner != me:
            return AskOut(answer="Rules can only be set in your own vault. Switch to your documents to set this.", documents=[])
        return _set_rule_from_chat(owner, me, body.question.strip(), out.filing_rule.folder, out.filing_rule.what)

    if out.remember and owner != me:  # in someone else's vault: answer only, never file notes
        return AskOut(answer="Notes can only be saved in your own vault. Switch to your documents to save this.", documents=[])
    if out.remember:  # "my blood group is B+": keep it, filed in the right place
        note = file_note(owner, body.question, body.language, body.reminder_time)
        summary = next(d for d in store.list_documents(owner) if d.id == note.document.id)
        try:
            store.add_history(me, body.question.strip(), note.confirmation, [{"id": summary.id, "title": summary.title, "category": summary.category}], [f.model_dump() for f in note.details])
        except httpx.HTTPError:
            pass
        return AskOut(answer=note.confirmation, facts=note.details, documents=[summary], saved=True)

    # Tidy what the model wrote: no markdown, no leftover citations.
    clean = re.sub(r"\s*\[doc:[^\]]*\]", "", out.answer)
    clean = re.sub(r"\*\*|__|`", "", clean).replace("* ", "").strip()
    cited = [*out.doc_ids, *re.findall(r"\[doc:([0-9a-f]+)\]", out.answer)]
    summaries = {d.id: _summary(d) for d in docs}
    found: list[store.DocumentSummary] = []
    for i in cited:
        if i in summaries and summaries[i] not in found:
            found.append(summaries[i])
    facts = [AnswerFact(label=f.label.strip(" *:"), value=f.value.strip(" *`")) for f in out.facts if f.value.strip()][:12]
    choices = [AnswerChoice(label=c.label.strip(), question=c.question.strip()) for c in out.choices if c.question.strip()][:6]
    # History is a convenience: saved after the answer is sent, never failing it.
    background.add_task(
        _save_history,
        me,
        body.question.strip(),
        clean,
        [{"id": d.id, "title": d.title, "category": d.category} for d in found],
        [f.model_dump() for f in facts],
    )
    return AskOut(answer=clean, facts=facts, choices=choices, documents=found)


def _save_history(*args) -> None:
    try:
        store.add_history(*args)
    except httpx.HTTPError:
        pass


# ---------- history of questions ----------


class HistoryDoc(BaseModel):
    id: str
    title: str
    category: str


class HistoryItem(BaseModel):
    id: str
    question: str
    answer: str
    documents: list[HistoryDoc] = []
    facts: list[AnswerFact] = []
    asked_at: str


@app.get("/history", response_model=list[HistoryItem])
def get_history(owner: str = Me) -> list[dict]:
    return store.read_history(owner)


@app.delete("/history", status_code=204)
def clear_history(owner: str = Me) -> None:
    store.write_history(owner, [])


@app.delete("/history/{item_id}", status_code=204)
def delete_history_item(item_id: str, owner: str = Me) -> None:
    store.write_history(owner, [h for h in store.read_history(owner) if h.get("id") != item_id])


# ---------- daily reminder email (called by a scheduler) ----------
# Render's free plan blocks outgoing mail, so this only works out who should
# get which email today. A Google Apps Script runs every 5 minutes, calls it
# and sends the emails from Gmail.


class OutgoingEmail(BaseModel):
    to: str
    subject: str
    body: str
    html: str = ""


@app.post("/internal/reminders/due")
def reminders_due(x_cron_secret: str | None = Header(default=None), sample: bool = False, commit: bool = True) -> dict:
    """Who should get which reminder email now. With commit=false nothing is marked
    sent until the sender confirms through /internal/reminders/sent, so an email
    that fails to go out is tried again on the next run."""
    s = get_settings()
    if not s.cron_secret or not x_cron_secret or not hmac.compare_digest(x_cron_secret, s.cron_secret):
        raise HTTPException(403, "Not allowed")

    now = reminders.now_ist()
    today = now.date()
    if sample:  # a preview of the real email, sent only to the CareKagaz mailbox
        items = reminders.sample(today)
        subject, body = reminders.email_text("Friend", items, s.app_url)
        html = reminders.email_html("Friend", items, s.app_url)
        return {"date": today.isoformat(), "skipped": 0, "emails": [OutgoingEmail(to="", subject=subject, body=body, html=html).model_dump()]}
    # Each reminder is sent once: we keep which ones went out. Anything whose
    # moment has come and that has not gone yet is sent now, so a late run, or
    # a reminder saved after its time had already passed, still goes.
    state = store.read_reminder_state()
    if state is None:  # first run with this record: what fell before the last run already went
        state = {"sent": {}, "pending": {}}
        try:
            last = datetime.fromisoformat(store.read_last_run() or "")
        except ValueError:
            last = None
        if last:
            for acc in store.list_accounts():
                old = reminders.due_between(
                    store.list_documents(acc.id), store.list_members(acc.id), now - reminders.CATCH_UP, last.astimezone(reminders.IST),
                    "email", auto_at=reminders.fire_time_of(acc.reminder_time),
                )
                state["sent"].update({i.key: last.isoformat() for i in old})
    sent = set(state["sent"])
    emails: list[OutgoingEmail] = []
    keys: list[str] = []
    skipped = 0
    for acc in store.list_accounts():
        if not acc.email or not acc.email_reminders:
            skipped += 1
            continue
        items = reminders.due_unsent(
            store.list_documents(acc.id), store.list_members(acc.id), now, sent, auto_at=reminders.fire_time_of(acc.reminder_time)
        )
        if items:
            subject, body = reminders.email_text(acc.name, items, s.app_url)
            html = reminders.email_html(acc.name, items, s.app_url)
            emails.append(OutgoingEmail(to=acc.email, subject=subject, body=body, html=html))
            keys.extend(i.key for i in items)
    until = now.isoformat()
    if commit:
        _mark_sent(state, keys, until)
        store.write_last_run(until)
    else:
        state["pending"][until] = keys
    _prune(state, now)
    store.write_reminder_state(state)
    return {"date": today.isoformat(), "until": until, "skipped": skipped, "emails": [e.model_dump() for e in emails]}


def _mark_sent(state: dict, keys: list[str], at: str) -> None:
    for k in keys:
        state["sent"][k] = at


def _prune(state: dict, now: datetime) -> None:
    """Forget what is too old to be sent again anyway."""
    cutoff = (now - reminders.CATCH_UP - timedelta(days=1)).isoformat()
    state["sent"] = {k: v for k, v in state["sent"].items() if v >= cutoff}
    state["pending"] = {k: v for k, v in state["pending"].items() if k >= cutoff}


@app.post("/internal/reminders/sent")
def reminders_sent(until: str, x_cron_secret: str | None = Header(default=None)) -> dict:
    """The sender confirms every email up to `until` went out."""
    s = get_settings()
    if not s.cron_secret or not x_cron_secret or not hmac.compare_digest(x_cron_secret, s.cron_secret):
        raise HTTPException(403, "Not allowed")
    try:
        at = datetime.fromisoformat(until)
    except ValueError:
        raise HTTPException(422, "until must be an ISO time")
    if at.tzinfo is None or at > reminders.now_ist() + timedelta(minutes=5):
        raise HTTPException(422, "until must be a past time with a timezone")
    state = store.read_reminder_state() or {"sent": {}, "pending": {}}
    _mark_sent(state, state["pending"].pop(until, []), at.isoformat())
    _prune(state, reminders.now_ist())
    store.write_reminder_state(state)
    store.write_last_run(at.isoformat())
    return {"ok": True}


# ---------- security PIN (asked before the vault opens on the website) ----------


class PinState(BaseModel):
    set: bool
    locked: bool = False


class PinIn(BaseModel):
    pin: str
    # The PIN in use now; not needed right after signing in with Google again.
    current: str | None = None


class PinCheckIn(BaseModel):
    pin: str


class PinCheckOut(BaseModel):
    ok: bool
    left: int


@app.get("/me/pin", response_model=PinState)
def pin_state(me: str = Me) -> PinState:
    v = security.verify(me)
    return PinState(set=bool(v.record), locked=v.locked)


@app.put("/me/pin", response_model=PinState)
def set_pin(body: PinIn, account: Account = MeAccount) -> PinState:
    if not security.valid_pin(body.pin):
        raise HTTPException(422, "The security PIN must be 6 digits.")
    v = security.verify(account.id)
    if v.record and not security.fresh_sign_in(account.signed_in_at):
        ok, _ = v.check(body.current or "") if body.current else (False, 0)
        if not ok:
            raise HTTPException(403, "Enter your current PIN, or use Forgot PIN to sign in again and set a new one.")
    security.write(account.id, body.pin)
    security.mark_unlocked(account.id, account.session)
    return PinState(set=True)


@app.post("/me/pin/check", response_model=PinCheckOut)
def check_pin(body: PinCheckIn, account: Account = MeAccount) -> PinCheckOut:
    v = security.verify(account.id)
    if not v.record:
        return PinCheckOut(ok=True, left=security.MAX_TRIES)
    ok, left = v.check(body.pin.strip())
    if ok:
        security.mark_unlocked(account.id, account.session)
    return PinCheckOut(ok=ok, left=left)


# ---------- family access: let someone else see your vault ----------


class AccessIn(BaseModel):
    email: str = Field(min_length=3, max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    can_add: bool = False
    can_delete: bool = False


class AccessRights(BaseModel):
    can_add: bool = False
    can_delete: bool = False


class AccessOut(BaseModel):
    given: list[access.Grant]
    received: list[access.Grant]


@app.get("/access", response_model=AccessOut)
def list_access(account: Account = MeAccount) -> AccessOut:
    return AccessOut(given=access.given_by(account.id), received=access.given_to(account.email))


@app.post("/access", response_model=access.Grant, status_code=201)
def give_access(body: AccessIn, account: Account = MeAccount) -> access.Grant:
    if body.email.strip().lower() == account.email:
        raise HTTPException(422, "That's your own email. Enter the email of the person you want to share with.")
    if len(access.given_by(account.id)) >= 10:
        raise HTTPException(422, "You can share with up to 10 people.")
    self_member = next((m for m in store.list_members(account.id) if m.relation == "self"), None)
    return access.grant(account, self_member.name if self_member else "", body.email, body.can_add, body.can_delete)


@app.put("/access/{grant_id}", response_model=access.Grant)
def change_access(grant_id: str, body: AccessRights, me: str = Me) -> access.Grant:
    g = access.change(me, grant_id, body.can_add, body.can_delete)
    if not g:
        raise HTTPException(404, "Not found")
    return g


@app.delete("/access/{grant_id}", status_code=204)
def remove_access(grant_id: str, account: Account = MeAccount) -> None:
    if not access.remove(account, grant_id):
        raise HTTPException(404, "Not found")


@app.get("/activity", response_model=list[activity.Entry])
def list_activity(account: Account = MeAccount) -> list[activity.Entry]:
    """What family members did in your documents, newest first. Only you see this."""
    return activity.listing(account.id)


# ---------- delete my account ----------


class CodeSent(BaseModel):
    sent_to: str


def _masked(email: str) -> str:
    """"ra****@gmail.com": enough to recognise, not enough to copy."""
    name, _, domain = email.partition("@")
    return f"{name[:2]}{'*' * max(2, len(name) - 2)}@{domain}"


@app.post("/me/delete-code", response_model=CodeSent)
def send_delete_code(account: Account = MeAccount) -> CodeSent:
    """Email a 6-digit code to the account's own address. Deleting needs it, so
    someone holding an unlocked phone or open browser can't delete on their own."""
    if not account.email:
        raise HTTPException(422, "This account has no email address.")
    code = security.new_code(account.id)
    if code is None:
        raise HTTPException(429, "A code was just sent. Wait a minute before asking for another.")
    try:
        mail.send(
            account.email,
            f"{code} is your CareKagaz code",
            f"Your code to delete your CareKagaz account is {code}.\n\n"
            f"It works for {security.CODE_MINUTES} minutes. If you didn't ask to delete your account, "
            "ignore this email; your documents are safe, but sign out of CareKagaz on devices you don't use.",
        )
    except mail.MailNotSetUp as e:
        raise HTTPException(503, str(e)) from e
    except httpx.HTTPError as e:
        raise HTTPException(502, "Couldn't send the email. Please try again.") from e
    return CodeSent(sent_to=_masked(account.email))


class DeleteAccountIn(BaseModel):
    confirm: str
    code: str


@app.delete("/me", status_code=204)
def delete_my_account(body: DeleteAccountIn, account: Account = MeAccount) -> None:
    """Delete every document, photo, note, family member and setting, every
    family access given or received, and the sign-in itself. Cannot be undone.
    Needs DELETE typed and the code emailed to the account's address."""
    if body.confirm.strip().upper() != "DELETE":
        raise HTTPException(422, "Type DELETE to confirm.")
    ok, why = security.check_code(account.id, body.code.strip())
    if not ok:
        raise HTTPException(403, why)
    access.forget(account)
    store.delete_account(account.id)
