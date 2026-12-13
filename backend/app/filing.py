"""Auto-filing rules: "loan papers and NOCs go in my Loan Documents folder".

The user sets a rule on a folder, or just says it in the chat. When a new
document is read, the AI is shown the rules and picks the one it clearly
fits (if any); the document is then saved straight into that folder.
Rules are a small encrypted file next to the owner's other files.
"""

import json
import uuid
from datetime import datetime, timezone

from pydantic import BaseModel

from app import crypto, folders, store

MAX_RULES = 30
MAX_WHAT = 200


class Rule(BaseModel):
    id: str
    folder_id: str
    what: str  # which documents, in the user's words: "Loan papers, NOCs, loan statements"
    created_at: str


class RuleError(ValueError):
    pass


def _path(owner: str) -> str:
    return f"{owner}/filing-rules.json"


def _lock(owner: str):
    return store.doc_lock(f"filing:{owner}")


def _read(owner: str) -> list[dict]:
    raw = store.read_raw(_path(owner))
    if raw is None:
        return []
    try:
        data = json.loads(crypto.open_(owner, _path(owner), raw))
    except ValueError:
        return []
    return [r for r in data if isinstance(r, dict) and r.get("id") and r.get("folder_id")] if isinstance(data, list) else []


def _write(owner: str, items: list[dict]) -> None:
    store.write_raw(_path(owner), crypto.seal(owner, _path(owner), json.dumps(items).encode()))


def list_rules(owner: str) -> list[Rule]:
    """Rules whose folder still exists."""
    alive = {f.id for f in folders.list_folders(owner)}
    return [Rule(**r) for r in _read(owner) if r["folder_id"] in alive]


def add(owner: str, folder_id: str, what: str) -> Rule:
    what = " ".join(what.split())[:MAX_WHAT]
    if not what:
        raise RuleError("Say which documents should go in this folder.")
    if not folders.get(owner, folder_id):
        raise RuleError("That folder no longer exists.")
    with _lock(owner):
        items = _read(owner)
        if len(items) >= MAX_RULES:
            raise RuleError(f"You can have up to {MAX_RULES} rules.")
        r = Rule(id=uuid.uuid4().hex[:12], folder_id=folder_id, what=what, created_at=datetime.now(timezone.utc).isoformat())
        _write(owner, [*items, r.model_dump()])
    return r


def remove(owner: str, rule_id: str) -> bool:
    with _lock(owner):
        items = _read(owner)
        keep = [r for r in items if r["id"] != rule_id]
        if len(keep) == len(items):
            return False
        _write(owner, keep)
    return True


def forget_folder(owner: str, folder_id: str) -> None:
    with _lock(owner):
        items = _read(owner)
        keep = [r for r in items if r["folder_id"] != folder_id]
        if len(keep) != len(items):
            _write(owner, keep)


def for_ai(owner: str) -> list[dict]:
    """The rules as the AI sees them: [{id, folder, what}]."""
    names = {f.id: f.name for f in folders.list_folders(owner)}
    return [{"id": r["id"], "folder": names[r["folder_id"]], "what": r["what"]} for r in _read(owner) if r["folder_id"] in names]


def folder_for(owner: str, rule_id: str | None) -> str | None:
    """The folder a matched rule points to, if the rule and folder still exist."""
    if not rule_id:
        return None
    return next((r.folder_id for r in list_rules(owner) if r.id == rule_id), None)
