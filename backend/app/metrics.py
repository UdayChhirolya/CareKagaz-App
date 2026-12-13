"""Usage numbers: who used the app, for how long,
which features, how fast, and how often something failed.

Only counts and timings are kept, never what anyone stored or asked. Each
request adds to a small buffer in memory; once a minute the buffer is added
onto that day's file in storage (`_system/metrics/YYYY-MM-DD.json`, India
time). Adding (not overwriting) means a restart loses at most a minute and two
server copies during a deploy don't undo each other.

Time in app: the app pings on open, every minute while open, and when it goes
to the background. Any signed-in request counts as a touch too, so older app
builds still show up, just with rougher times. The gap between two touches
of the same person counts as time in app when it is short (GAP_SECONDS).
"""

import logging
import threading
import time
from copy import deepcopy
from datetime import datetime, timedelta, timezone

from app import store

log = logging.getLogger("uvicorn.error")

IST = timezone(timedelta(hours=5, minutes=30))
PREFIX = "_system/metrics/"
GAP_SECONDS = 150  # the app beats every 60 s; a longer silence starts a new session
FLUSH_SECONDS = 60
MAX_ERRORS = 50
# Response time buckets (ms). A count per bucket gives rough percentiles cheaply.
BUCKETS = (100, 250, 500, 1000, 2000, 5000, 10000, 20000, 45000)

_lock = threading.Lock()
_buf: dict[str, dict] = {}  # day -> delta not yet written
# Per person: (last touch, monotonic-free unix time; session still open?)
_live: dict[str, tuple[float, bool]] = {}


def day_of(ts: float) -> str:
    return datetime.fromtimestamp(ts, IST).date().isoformat()


def _empty(day: str) -> dict:
    return {"date": day, "users": {}, "routes": {}, "ai_models": {}, "hours": [0] * 24, "errors": []}


def _day(day: str) -> dict:
    d = _buf.get(day)
    if d is None:
        d = _buf[day] = _empty(day)
    return d


def _user(d: dict, uid: str) -> dict:
    u = d["users"].get(uid)
    if u is None:
        u = d["users"][uid] = {"first": None, "last": None, "seconds": 0, "sessions": 0, "requests": 0, "pings": 0}
    return u


def _bucket(ms: float) -> int:
    return next((i for i, b in enumerate(BUCKETS) if ms <= b), len(BUCKETS))


def touch(uid: str, now: float | None = None, kind: str = "request", platform: str | None = None, version: str | None = None) -> None:
    """Someone used the app. kind: "request" (any signed-in call), "active"
    (app open / heartbeat) or "background" (app left; ends the session)."""
    if not uid:
        return
    now = time.time() if now is None else now
    iso = datetime.fromtimestamp(now, timezone.utc).isoformat()
    with _lock:
        u = _user(_day(day_of(now)), uid)
        last = _live.get(uid)
        if last and last[1] and 0 <= now - last[0] <= GAP_SECONDS:
            u["seconds"] += round(now - last[0], 1)
        elif kind != "background":
            u["sessions"] += 1
        _live[uid] = (now, kind != "background")
        u["first"] = min(u["first"] or iso, iso)
        u["last"] = max(u["last"] or iso, iso)
        if kind == "request":
            u["requests"] += 1
        else:
            u["pings"] += 1
        if platform:
            u["platform"] = platform[:20]
        if version:
            u["version"] = version[:20]
        if len(_live) > 20000:  # a stale entry only costs one extra "session"
            _live.clear()


def request(method: str, route: str, status: int, ms: float, now: float | None = None, error: str | None = None) -> None:
    """One finished request, by its route pattern (never the real path, which may hold ids)."""
    now = time.time() if now is None else now
    key = f"{method} {route}"
    with _lock:
        d = _day(day_of(now))
        r = d["routes"].get(key)
        if r is None:
            r = d["routes"][key] = {"n": 0, "e4": 0, "e5": 0, "ms": 0.0, "max": 0.0, "b": [0] * (len(BUCKETS) + 1)}
        r["n"] += 1
        r["ms"] += ms
        r["max"] = max(r["max"], ms)
        r["b"][_bucket(ms)] += 1
        if 400 <= status < 500:
            r["e4"] += 1
        elif status >= 500:
            r["e5"] += 1
            d["errors"].append({"at": datetime.fromtimestamp(now, timezone.utc).isoformat(), "route": key, "status": status, "error": (error or "")[:80]})
            del d["errors"][:-MAX_ERRORS]
        d["hours"][datetime.fromtimestamp(now, IST).hour] += 1


def ai_model(model: str, outcome: str, ms: float, now: float | None = None) -> None:
    """One call to an AI model: outcome "ok", "busy", "timeout" or "error"."""
    now = time.time() if now is None else now
    with _lock:
        m = _day(day_of(now))["ai_models"].setdefault(model[:60], {"ok": 0, "busy": 0, "timeout": 0, "error": 0, "ms": 0.0})
        m[outcome if outcome in m else "error"] += 1
        if outcome == "ok":
            m["ms"] += ms


# ---------- adding the buffer onto the stored day files ----------


def _merge(into: dict, delta: dict) -> dict:
    for uid, u in delta.get("users", {}).items():
        have = into["users"].get(uid)
        if have is None:
            into["users"][uid] = dict(u)
            continue
        for k in ("seconds", "sessions", "requests", "pings"):
            have[k] = have.get(k, 0) + u.get(k, 0)
        have["first"] = min(x for x in (have.get("first"), u.get("first")) if x) if (have.get("first") or u.get("first")) else None
        have["last"] = max(x for x in (have.get("last"), u.get("last")) if x) if (have.get("last") or u.get("last")) else None
        for k in ("platform", "version"):
            if u.get(k):
                have[k] = u[k]
    for key, r in delta.get("routes", {}).items():
        have = into["routes"].get(key)
        if have is None:
            into["routes"][key] = deepcopy(r)
            continue
        for k in ("n", "e4", "e5", "ms"):
            have[k] = have.get(k, 0) + r.get(k, 0)
        have["max"] = max(have.get("max", 0), r.get("max", 0))
        b = have.get("b") or [0] * (len(BUCKETS) + 1)
        have["b"] = [x + y for x, y in zip(b, r.get("b") or [0] * len(b))]
    for name, m in delta.get("ai_models", {}).items():
        have = into["ai_models"].setdefault(name, {"ok": 0, "busy": 0, "timeout": 0, "error": 0, "ms": 0.0})
        for k, v in m.items():
            have[k] = have.get(k, 0) + v
    into["hours"] = [x + y for x, y in zip(into.get("hours") or [0] * 24, delta.get("hours") or [0] * 24)]
    into["errors"] = (into.get("errors") or []) + delta.get("errors", [])
    del into["errors"][:-MAX_ERRORS]
    return into


def _normal(stored) -> dict | None:
    if not isinstance(stored, dict):
        return None
    out = _empty(stored.get("date", ""))
    return _merge(out, stored)


def flush() -> None:
    """Write what was gathered since the last flush. Kept in memory on failure."""
    with _lock:
        pending = dict(_buf)
        _buf.clear()
    for day, delta in sorted(pending.items()):
        try:
            stored = _normal(store.read_json(PREFIX + day + ".json")) or _empty(day)
            store.write_json(PREFIX + day + ".json", _merge(stored, delta))
        except Exception as e:  # noqa: BLE001 - try again next minute
            log.warning("metrics: could not save %s (%s)", day, type(e).__name__)
            with _lock:
                newer = _buf.get(day)
                _buf[day] = _merge(delta, newer) if newer else delta


def load_day(day: str) -> dict:
    """A day's numbers: what is stored plus what is still in memory."""
    stored = _normal(store.read_json(PREFIX + day + ".json")) or _empty(day)
    with _lock:
        pending = deepcopy(_buf.get(day))
    return _merge(stored, pending) if pending else stored


_flusher: threading.Thread | None = None
_stop = threading.Event()


def start() -> None:
    """Start the once-a-minute writer (on server start; not in tests)."""
    global _flusher
    if _flusher and _flusher.is_alive():
        return
    _stop.clear()

    def run() -> None:
        while not _stop.wait(FLUSH_SECONDS):
            flush()

    _flusher = threading.Thread(target=run, name="metrics-flush", daemon=True)
    _flusher.start()


def stop() -> None:
    _stop.set()
    flush()


def reset() -> None:
    """Forget everything in memory (tests)."""
    with _lock:
        _buf.clear()
        _live.clear()

