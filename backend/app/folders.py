"""Folders the user makes themselves ("Papa's pension", "Flat purchase").

A document is filed by the AI in a category automatically. The user can also
move it into one of their own folders; it then shows in that folder instead.
The list of folders is a small encrypted file next to the owner's other files.
Each document remembers its folder in its own data ("folder": folder id).
"""

import json
import uuid
from datetime import datetime, timezone

from pydantic import BaseModel

from app import crypto, store

MAX_FOLDERS = 50
MAX_NAME = 40


class Folder(BaseModel):
    id: str
    name: str
    created_at: str


class FolderError(ValueError):
    pass


def _path(owner: str) -> str:
    return f"{owner}/folders.json"


def _lock(owner: str):
    return store.doc_lock(f"folders:{owner}")


def _read(owner: str) -> list[dict]:
    raw = store.read_raw(_path(owner))
    if raw is None:
        return []
    try:
        data = json.loads(crypto.open_(owner, _path(owner), raw))
    except ValueError:
        return []
    return [f for f in data if isinstance(f, dict) and f.get("id") and f.get("name")] if isinstance(data, list) else []


def _write(owner: str, items: list[dict]) -> None:
    store.write_raw(_path(owner), crypto.seal(owner, _path(owner), json.dumps(items).encode()))


def list_folders(owner: str) -> list[Folder]:
    return [Folder(**f) for f in _read(owner)]


def get(owner: str, folder_id: str) -> Folder | None:
    return next((f for f in list_folders(owner) if f.id == folder_id), None)


def _clean(name: str, others: list[dict]) -> str:
    name = " ".join(name.split())
    if not name:
        raise FolderError("Give the folder a name.")
    if len(name) > MAX_NAME:
        raise FolderError(f"Keep the name under {MAX_NAME} letters.")
    if any(f["name"].lower() == name.lower() for f in others):
        raise FolderError("You already have a folder with this name.")
    return name


def create(owner: str, name: str) -> Folder:
    with _lock(owner):
        items = _read(owner)
        if len(items) >= MAX_FOLDERS:
            raise FolderError(f"You can make up to {MAX_FOLDERS} folders.")
        f = Folder(id=uuid.uuid4().hex[:12], name=_clean(name, items), created_at=datetime.now(timezone.utc).isoformat())
        _write(owner, [*items, f.model_dump()])
    return f


def rename(owner: str, folder_id: str, name: str) -> Folder | None:
    with _lock(owner):
        items = _read(owner)
        hit = next((f for f in items if f["id"] == folder_id), None)
        if not hit:
            return None
        hit = {**hit, "name": _clean(name, [f for f in items if f["id"] != folder_id])}
        _write(owner, [hit if f["id"] == folder_id else f for f in items])
    return Folder(**hit)


def remove(owner: str, folder_id: str) -> bool:
    """Delete the folder. Its documents are kept and go back to their category."""
    with _lock(owner):
        items = _read(owner)
        keep = [f for f in items if f["id"] != folder_id]
        if len(keep) == len(items):
            return False
        _write(owner, keep)
    for d in store.list_documents(owner, include_deleted=True):
        if d.folder == folder_id:
            store.update(owner, d.id, {"folder": None})
    return True
