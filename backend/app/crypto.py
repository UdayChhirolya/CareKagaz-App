"""Encryption at rest: every user's files and private text are locked with
their own key before they are stored in Supabase.

How it works
- One master key lives only in the server's environment (ENCRYPTION_KEY on
  Render). It is never stored next to the data.
- Each user's key is derived from it: HKDF-SHA256(master key, user id). So
  every family has a different key, and none is ever written down anywhere.
- Data is sealed with AES-256-GCM, which also detects tampering. The storage
  path is bound in as "associated data", so an encrypted file copied to
  another user's folder or another document will not open.

Someone who gets a copy of the database or the file storage, without the
server's master key, sees only scrambled bytes.

Format of a sealed blob: b"CKE1" + 12-byte random nonce + ciphertext + 16-byte tag.
Anything without that prefix is an older, unencrypted file and is read as is.
"""

import base64
import json
import os
from functools import lru_cache

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.config import get_settings

MAGIC = b"CKE1"
NONCE = 12


def enabled() -> bool:
    return bool(get_settings().encryption_key)


@lru_cache
def _master() -> bytes:
    key = base64.b64decode(get_settings().encryption_key)
    if len(key) != 32:
        raise RuntimeError("ENCRYPTION_KEY must be 32 random bytes, base64-encoded")
    return key


@lru_cache(maxsize=1024)
def _user_key(owner: str) -> AESGCM:
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=b"carekagaz-v1", info=owner.encode()).derive(_master())
    return AESGCM(key)


def derived_key(purpose: str) -> bytes | None:
    """A server-only key for one purpose (share-link ids, PIN pepper, ...),
    derived from the master key. None when encryption is off."""
    return _derived(purpose) if enabled() else None


@lru_cache(maxsize=16)
def _derived(purpose: str) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"carekagaz-v1", info=f"purpose:{purpose}".encode()).derive(_master())


def is_sealed(blob: bytes) -> bool:
    return blob[:4] == MAGIC


def seal(owner: str, where: str, plain: bytes) -> bytes:
    """Encrypt for this user. `where` names the place it is stored (e.g. its path)."""
    if not enabled():
        return plain
    nonce = os.urandom(NONCE)
    return MAGIC + nonce + _user_key(owner).encrypt(nonce, plain, where.encode())


def open_(owner: str, where: str, blob: bytes) -> bytes:
    """Decrypt what seal() made. Older unencrypted data passes through unchanged."""
    if not is_sealed(blob):
        return blob
    nonce, body = blob[4 : 4 + NONCE], blob[4 + NONCE :]
    return _user_key(owner).decrypt(nonce, body, where.encode())


# Private parts of a document's details. They are kept as one sealed value
# ("sealed") inside the database row. Title, dates, category and search words
# stay readable to the server: lists, sorting and reminder emails need them.
PRIVATE_FIELDS = ("summary", "full_text", "lab_values", "medicines", "person_name")
# The user's own note is sealed on its own ("note_sealed"), so lists can show
# it without fetching and opening the whole document text.
NOTE = "note"


def seal_text(owner: str, where: str, text: str) -> str:
    return base64.b64encode(seal(owner, where, text.encode())).decode()


def open_text(owner: str, where: str, b64: str) -> str:
    return open_(owner, where, base64.b64decode(b64)).decode()


def seal_fields(owner: str, where: str, data: dict) -> dict:
    if not enabled():
        return data
    out = dict(data)
    private = {k: out.pop(k) for k in PRIVATE_FIELDS if k in out}
    if private:
        out["sealed"] = base64.b64encode(seal(owner, where, json.dumps(private).encode())).decode()
    if NOTE in out:
        note = out.pop(NOTE)
        out.pop("note_sealed", None)
        if note:
            out["note_sealed"] = seal_text(owner, f"{where}/note", note)
    return out


def open_fields(owner: str, where: str, data: dict) -> dict:
    out = dict(data)
    if "note_sealed" in out:
        out[NOTE] = open_text(owner, f"{where}/note", out.pop("note_sealed"))
    if "sealed" in out:
        out.update(json.loads(open_(owner, where, base64.b64decode(out.pop("sealed")))))
    return out


def needs_sealing(data: dict) -> bool:
    """An older row whose private text (or note) is still in plain form."""
    return enabled() and (any(k in data for k in PRIVATE_FIELDS) or bool(data.get(NOTE)))


# Emergency card of a family member (allergies, conditions, medicines, ...).
def seal_info(owner: str, member_id: str, info: dict) -> dict:
    if not enabled():
        return info
    return {"sealed": seal_text(owner, f"members/{owner}/{member_id}/info", json.dumps(info))}


def open_info(owner: str, member_id: str, info) -> dict:
    if isinstance(info, dict) and "sealed" in info:
        return json.loads(open_text(owner, f"members/{owner}/{member_id}/info", info["sealed"]))
    return info or {}


def info_needs_sealing(info) -> bool:
    return enabled() and isinstance(info, dict) and "sealed" not in info and any(v for v in info.values())
