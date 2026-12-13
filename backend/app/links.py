"""Import documents from a link: a Google Drive folder or file, a Google
Doc/Sheet/Slide (as PDF), a Dropbox link, or any direct PDF/photo URL.

The server fetches what people paste, so every request goes through
`safe_get`: http(s) only, public internet addresses only (no localhost,
private networks or cloud metadata), redirects re-checked hop by hop, a size
cap, and a timeout.
"""

from __future__ import annotations

import html
import ipaddress
import re
import socket
from dataclasses import dataclass
from urllib.parse import parse_qs, unquote, urljoin, urlparse

import httpx

from app.config import get_settings

MAX_BYTES = 10 * 1024 * 1024
MAX_ITEMS = 50
TIMEOUT = httpx.Timeout(30.0, connect=10.0)
UA = {"User-Agent": "CareKagaz-Importer/1.0"}

_ID = r"[A-Za-z0-9_-]{10,}"


class LinkError(Exception):
    """Something the person can fix (bad link, not shared, too big...)."""


@dataclass
class Item:
    source: str  # what /import/one takes back: drive:<id>, gdoc:<kind>:<id> or url:<url>
    name: str


@dataclass
class Listing:
    title: str
    items: list[Item]
    skipped: list[str]


# ---------- understanding the link ----------


def parse(link: str) -> tuple[str, str]:
    """('folder', id) | ('drive', id) | ('gdoc', 'document:id') | ('url', url)."""
    link = link.strip()
    if not re.match(r"^https?://", link, re.I):
        link = "https://" + link
    u = urlparse(link)
    host = (u.hostname or "").lower()
    if not host or " " in link:
        raise LinkError("That doesn't look like a link. Copy the full link and paste it again.")
    if host in ("drive.google.com", "docs.google.com"):
        if m := re.search(rf"/folders/({_ID})", u.path):
            return "folder", m.group(1)
        if m := re.search(rf"/(document|spreadsheets|presentation)/d/({_ID})", u.path):
            return "gdoc", f"{m.group(1)}:{m.group(2)}"
        q = parse_qs(u.query)
        rk = q.get("resourcekey", [""])[0]
        rk = f":{rk}" if re.fullmatch(r"[A-Za-z0-9_-]+", rk) else ""
        if m := re.search(rf"/file/d/({_ID})", u.path):
            return "drive", m.group(1) + rk
        if "id" in q and re.fullmatch(_ID, q["id"][0]):
            return ("folder", q["id"][0]) if "folderview" in u.path else ("drive", q["id"][0] + rk)
        raise LinkError("This Google link isn't a file or folder. Open the folder in Drive and copy its link.")
    if host.endswith("dropbox.com"):
        # ?dl=0 opens a web page; ?dl=1 is the file itself.
        link = re.sub(r"([?&])dl=0", r"\1dl=1", link)
        if "dl=1" not in link and "raw=1" not in link:
            link += ("&" if u.query else "?") + "dl=1"
    return "url", link


def listing(link: str) -> Listing:
    kind, ref = parse(link)
    if kind == "folder":
        return _folder(ref)
    if kind == "drive":
        return Listing("Google Drive file", [Item(f"drive:{ref}", "Google Drive file")], [])
    if kind == "gdoc":
        what = ref.split(":")[0]
        label = {"document": "Google Doc", "spreadsheets": "Google Sheet", "presentation": "Google Slides"}[what]
        return Listing(label, [Item(f"gdoc:{ref}", label)], [])
    name = unquote(urlparse(ref).path.rsplit("/", 1)[-1]) or "Linked file"
    return Listing("Linked file", [Item(f"url:{ref}", name[:120])], [])


# ---------- Drive folders ----------

_ENTRY = re.compile(
    r'<a href="(?P<href>[^"]+)"[^>]*>.*?<div class="flip-entry-title">(?P<title>.*?)</div>',
    re.S,
)


def _folder(folder_id: str, depth: int = 0) -> Listing:
    key = get_settings().google_api_key
    entries = _folder_via_api(folder_id, key) if key else _folder_via_page(folder_id)
    items: list[Item] = []
    skipped: list[str] = []
    for kind, ref, name in entries:
        if kind == "folder":
            if depth < 2:  # also look one or two folders deep
                sub = _folder(ref, depth + 1)
                items += sub.items
                skipped += sub.skipped
        elif kind == "skip":
            skipped.append(name)
        else:
            items.append(Item(f"{kind}:{ref}", name))
        if len(items) >= MAX_ITEMS:
            break
    if depth == 0 and not items and not skipped:
        raise LinkError("This folder is empty, or it isn't shared. In Drive, share it as 'Anyone with the link'.")
    return Listing("Google Drive folder", items[:MAX_ITEMS], skipped)


_GDOC_MIME = {
    "application/vnd.google-apps.document": "document",
    "application/vnd.google-apps.spreadsheet": "spreadsheets",
    "application/vnd.google-apps.presentation": "presentation",
}
_OK_NAME = re.compile(r"\.(pdf|jpe?g|png|webp|heic)$", re.I)


def _classify(name: str, mime: str | None) -> str:
    if mime == "application/vnd.google-apps.folder":
        return "folder"
    if mime in _GDOC_MIME:
        return "gdoc"
    if mime and (mime == "application/pdf" or mime.startswith("image/")):
        return "drive"
    if mime is None and _OK_NAME.search(name):
        return "drive"
    return "skip"


def _folder_via_api(folder_id: str, key: str) -> list[tuple[str, str, str]]:
    """Drive API with a plain API key: works for folders shared with anyone."""
    out: list[tuple[str, str, str]] = []
    token = None
    with httpx.Client(timeout=TIMEOUT) as c:
        while True:
            r = c.get(
                "https://www.googleapis.com/drive/v3/files",
                params={
                    "q": f"'{folder_id}' in parents and trashed = false",
                    "fields": "nextPageToken, files(id, name, mimeType)",
                    "pageSize": 100,
                    "key": key,
                    **({"pageToken": token} if token else {}),
                },
            )
            if r.status_code == 404:
                raise LinkError("We couldn't open this folder. In Drive, share it as 'Anyone with the link'.")
            r.raise_for_status()
            body = r.json()
            for f in body.get("files", []):
                kind = _classify(f["name"], f["mimeType"])
                ref = f"{_GDOC_MIME[f['mimeType']]}:{f['id']}" if kind == "gdoc" else f["id"]
                out.append((kind, ref, f["name"]))
            token = body.get("nextPageToken")
            if not token or len(out) >= MAX_ITEMS * 2:
                return out


def _folder_via_page(folder_id: str) -> list[tuple[str, str, str]]:
    """Without an API key: Drive's public embedded folder view lists the files."""
    body, _, _ = safe_get(f"https://drive.google.com/embeddedfolderview?id={folder_id}", limit=4 * 1024 * 1024)
    return parse_folder_page(body.decode("utf-8", "replace"))


def parse_folder_page(page: str) -> list[tuple[str, str, str]]:
    out: list[tuple[str, str, str]] = []
    for m in _ENTRY.finditer(page):
        href = html.unescape(m.group("href"))
        name = html.unescape(re.sub(r"<[^>]+>", "", m.group("title"))).strip() or "Untitled"
        if f := re.search(rf"/folders/({_ID})", href):
            out.append(("folder", f.group(1), name))
        elif f := re.search(rf"/(document|spreadsheets|presentation)/d/({_ID})", href):
            out.append(("gdoc", f"{f.group(1)}:{f.group(2)}", name))
        elif f := re.search(rf"/file/d/({_ID})", href):
            # The page has no type, so go by the name. Files with no extension
            # are still tried and checked once downloaded.
            has_ext = re.search(r"\.[A-Za-z0-9]{2,5}$", name)
            rk = re.search(r"resourcekey=([A-Za-z0-9_-]+)", href)
            ref = f"{f.group(1)}:{rk.group(1)}" if rk else f.group(1)
            out.append(("drive" if not has_ext or _OK_NAME.search(name) else "skip", ref, name))
    return out


# ---------- fetching one file ----------


def fetch(source: str) -> tuple[bytes, str | None, str]:
    """Download one item. Returns (bytes, content type, file name)."""
    kind, _, ref = source.partition(":")
    fid, _, rk = ref.partition(":")
    if kind == "drive" and re.fullmatch(_ID, fid) and re.fullmatch(r"[A-Za-z0-9_-]*", rk):
        url = f"https://drive.usercontent.google.com/download?id={fid}&export=download&confirm=t"
        if rk:
            url += f"&resourcekey={rk}"
    elif kind == "gdoc":
        what, _, fid = ref.partition(":")
        if what not in ("document", "spreadsheets", "presentation") or not re.fullmatch(_ID, fid):
            raise LinkError("This link can't be imported.")
        url = f"https://docs.google.com/{what}/d/{fid}/export?format=pdf"
    elif kind == "url":
        url = ref
    else:
        raise LinkError("This link can't be imported.")
    data, ctype, name = safe_get(url)
    ctype = (ctype or "").split(";")[0].strip().lower() or None
    if ctype == "text/html" or data[:15].lstrip().lower().startswith((b"<!doctype", b"<html")):
        if kind in ("drive", "gdoc"):
            raise LinkError("This file isn't shared. In Drive, set it to 'Anyone with the link' and try again.")
        raise LinkError("This link opens a web page, not a PDF or photo.")
    return data, ctype, name


def _filename(disposition: str | None, url: str) -> str:
    if disposition:
        if m := re.search(r"filename\*=UTF-8''([^;]+)", disposition, re.I):
            return unquote(m.group(1)).strip()[:120]
        if m := re.search(r'filename="?([^";]+)"?', disposition, re.I):
            return m.group(1).strip()[:120]
    tail = unquote(urlparse(url).path.rsplit("/", 1)[-1])
    return tail[:120] or "Linked file"


def _check_host(url: str) -> None:
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise LinkError("Only http and https links can be imported.")
    if u.username or u.password:
        raise LinkError("Links with a password in them can't be imported.")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
    except socket.gaierror as e:
        raise LinkError("We couldn't find that website. Check the link.") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global or ip.is_multicast:
            raise LinkError("This link points to a private address and can't be imported.")


def safe_get(url: str, limit: int = MAX_BYTES) -> tuple[bytes, str | None, str]:
    """GET a public URL, checking every redirect, with a size cap."""
    with httpx.Client(timeout=TIMEOUT, follow_redirects=False, headers=UA) as c:
        for _ in range(6):
            _check_host(url)
            with c.stream("GET", url) as r:
                if r.is_redirect:
                    url = urljoin(url, r.headers.get("location", ""))
                    continue
                if r.status_code in (401, 403, 404):
                    raise LinkError("We couldn't open this link. Check that it's shared publicly.")
                if r.status_code >= 400:
                    raise LinkError(f"The website answered with an error ({r.status_code}). Try again later.")
                size = int(r.headers.get("content-length") or 0)
                if size > limit:
                    raise LinkError("This file is larger than 10 MB.")
                buf = bytearray()
                for chunk in r.iter_bytes():
                    buf += chunk
                    if len(buf) > limit:
                        raise LinkError("This file is larger than 10 MB.")
                return bytes(buf), r.headers.get("content-type"), _filename(r.headers.get("content-disposition"), str(r.url))
    raise LinkError("This link redirects too many times.")
