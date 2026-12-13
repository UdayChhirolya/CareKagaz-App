"""A simple per-person limit on the AI routes (reading documents, Ask, voice).

The free Gemini quota is shared by everyone, so one account (or a stolen
token) shouldn't be able to use it all up. The count lives in memory: the
server runs as a single process, and a restart only resets the counts.
"""

import threading
import time
from collections import defaultdict, deque

from fastapi import Depends, HTTPException

from app.auth import current_user

WINDOW_SECONDS = 10 * 60
MAX_CALLS = 60  # enough for a batch of 20 documents plus plenty of questions

_calls: dict[str, deque[float]] = defaultdict(deque)
_lock = threading.Lock()


def ai_limit(user: str = Depends(current_user)) -> None:
    now = time.monotonic()
    with _lock:
        q = _calls[user]
        while q and q[0] <= now - WINDOW_SECONDS:
            q.popleft()
        if len(q) >= MAX_CALLS:
            wait = int(q[0] + WINDOW_SECONDS - now) // 60 + 1
            raise HTTPException(429, f"Too many requests. Please try again in {wait} min.")
        q.append(now)
