"""Security PIN (asked before the vault opens on the website) and PINs on
share links. PINs are never stored, only a slow salted hash."""

import hashlib
import hmac
import secrets
import time

from app import crypto, store
from app.config import get_settings

MAX_TRIES = 5
# A forgotten PIN can be reset only this soon after signing in with Google again.
FRESH_SIGN_IN_SECONDS = 15 * 60
_ROUNDS = 120_000


def _peppered(pin: str) -> bytes | None:
    """The PIN mixed with a server-only key, so a copy of the stored hashes
    can't be tried against every 4-6 digit PIN without that key."""
    key = crypto.derived_key("pin-pepper")
    return hmac.new(key, pin.encode(), hashlib.sha256).digest() if key else None


def hash_pin(pin: str) -> str:
    salt = secrets.token_hex(16)
    peppered = _peppered(pin)
    if peppered is not None:
        digest = hashlib.pbkdf2_hmac("sha256", peppered, bytes.fromhex(salt), _ROUNDS).hex()
        return f"p1${salt}${digest}"
    digest = hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), _ROUNDS).hex()
    return f"{salt}${digest}"


def pin_matches(pin: str, stored: str) -> bool:
    parts = stored.split("$")
    try:
        if len(parts) == 3 and parts[0] == "p1":
            peppered = _peppered(pin)
            if peppered is None:
                return False
            _, salt, digest = parts
            got = hashlib.pbkdf2_hmac("sha256", peppered, bytes.fromhex(salt), _ROUNDS).hex()
        elif len(parts) == 2:  # made before the pepper
            salt, digest = parts
            got = hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), _ROUNDS).hex()
        else:
            return False
    except ValueError:
        return False
    return hmac.compare_digest(got, digest)


def valid_pin(pin: str, length: int | tuple[int, int] = 6) -> bool:
    lo, hi = (length, length) if isinstance(length, int) else length
    return pin.isdigit() and lo <= len(pin) <= hi


# ---------- the account's security PIN ----------


def _path(user: str) -> str:
    return f"{user}/security-pin.json"


def read(user: str) -> dict | None:
    data = store.read_json(_path(user))
    return data if isinstance(data, dict) and data.get("hash") else None


def write(user: str, pin: str) -> None:
    store.write_json(_path(user), {"hash": hash_pin(pin), "fails": 0, "set_at": time.time()})
    _pin_set.pop(user, None)


# ---------- the PIN as a real lock on the website ----------
# The website asks for the PIN before the vault opens. The server keeps the
# unlock (per sign-in session, kept while it is used, gone after 15 idle
# minutes) and refuses browser requests without it, so the lock can't be
# skipped by editing the page. The phone app has its own device lock and
# sends no Origin header, so it is not affected.

IDLE_SECONDS = 15 * 60
_PIN_SET_SECONDS = 60
_pin_set: dict[str, tuple[bool, float]] = {}
_unlocked: dict[tuple[str, str], float] = {}


def pin_is_set(user: str) -> bool:
    hit = _pin_set.get(user)
    now = time.monotonic()
    if hit and hit[1] > now:
        return hit[0]
    has = read(user) is not None
    if len(_pin_set) > 5000:
        _pin_set.clear()
    _pin_set[user] = (has, now + _PIN_SET_SECONDS)
    return has


def mark_unlocked(user: str, session: str) -> None:
    if len(_unlocked) > 5000:
        cutoff = time.monotonic() - IDLE_SECONDS
        for k in [k for k, at in _unlocked.items() if at < cutoff]:
            _unlocked.pop(k, None)
    _unlocked[(user, session)] = time.monotonic()


def is_unlocked(user: str, session: str) -> bool:
    """True (and kept open) if this sign-in session entered the PIN and was used in the last 15 minutes."""
    at = _unlocked.get((user, session))
    now = time.monotonic()
    if at is None or now - at > IDLE_SECONDS:
        _unlocked.pop((user, session), None)
        return False
    _unlocked[(user, session)] = now
    return True


def verify(user: str) -> "Verifier":
    return Verifier(user)


class Verifier:
    def __init__(self, user: str):
        self.user = user
        self.record = read(user)

    @property
    def locked(self) -> bool:
        return bool(self.record) and self.record.get("fails", 0) >= MAX_TRIES

    def check(self, pin: str) -> tuple[bool, int]:
        """(right?, tries left). Too many wrong tries locks the PIN until the
        person signs in with Google again and sets a new one."""
        if not self.record:
            return False, 0
        if self.locked:
            return False, 0
        if pin_matches(pin, self.record["hash"]):
            if self.record.get("fails"):
                store.write_json(_path(self.user), {**self.record, "fails": 0})
            return True, MAX_TRIES
        fails = self.record.get("fails", 0) + 1
        store.write_json(_path(self.user), {**self.record, "fails": fails})
        return False, max(0, MAX_TRIES - fails)


def fresh_sign_in(signed_in_at: float) -> bool:
    return signed_in_at > 0 and time.time() - signed_in_at <= FRESH_SIGN_IN_SECONDS


# ---------- share links with a PIN ----------


def _share_secret(purpose: str) -> bytes:
    """Server-only key for share links: from the encryption master key, or
    (when encryption is off, e.g. local tests) the service key."""
    return crypto.derived_key(purpose) or (get_settings().supabase_service_key or "dev").encode()


def share_key(token: str) -> str:
    """Proof that the PIN for this link was entered, used to fetch the file.
    Derived from the link, so it needs no storage and dies with the link."""
    return hmac.new(_share_secret("share-key"), f"share:{token}".encode(), hashlib.sha256).hexdigest()[:32]


def share_id(token: str) -> str:
    """The stored stand-in for a share link's token (a keyed hash)."""
    return hmac.new(_share_secret("share-id"), f"share-id:{token}".encode(), hashlib.sha256).hexdigest()


# ---------- one-time email code (before deleting an account) ----------

CODE_MINUTES = 10
RESEND_SECONDS = 60


def _code_path(user: str) -> str:
    return f"{user}/delete-code.json"


def new_code(user: str) -> str | None:
    """A fresh 6-digit code, kept only as a hash. None if one was sent under a minute ago."""
    old = store.read_json(_code_path(user))
    if isinstance(old, dict) and time.time() - old.get("sent_at", 0) < RESEND_SECONDS:
        return None
    code = f"{secrets.randbelow(1_000_000):06d}"
    store.write_json(_code_path(user), {"hash": hash_pin(code), "sent_at": time.time(), "fails": 0})
    return code


def check_code(user: str, code: str) -> tuple[bool, str]:
    """(right?, what to tell the person)."""
    rec = store.read_json(_code_path(user))
    if not isinstance(rec, dict) or not rec.get("hash"):
        return False, "Send yourself a code first."
    if time.time() - rec.get("sent_at", 0) > CODE_MINUTES * 60:
        return False, "This code has expired. Send a new one."
    if rec.get("fails", 0) >= MAX_TRIES:
        return False, "Too many wrong tries. Send a new code."
    if valid_pin(code) and pin_matches(code, rec["hash"]):
        store.delete_json(_code_path(user))  # works only once
        return True, ""
    fails = rec.get("fails", 0) + 1
    store.write_json(_code_path(user), {**rec, "fails": fails})
    left = MAX_TRIES - fails
    return False, f"That code isn't right. {left} {'try' if left == 1 else 'tries'} left." if left else "Too many wrong tries. Send a new code."
