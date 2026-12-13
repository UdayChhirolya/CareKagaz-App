"""Gemini relay.

Google refuses Gemini calls from the API's Singapore server ("User location is
not supported"). This tiny service runs in a supported region and passes the
API's Gemini calls through unchanged. It holds no keys: every call must carry
its own Gemini API key, and only Gemini's generateContent paths are forwarded.
"""
import logging
import re
import time

import httpx
from fastapi import FastAPI, Request, Response

UPSTREAM = "https://generativelanguage.googleapis.com"
ALLOWED = re.compile(r"^(v1|v1beta)/models/[A-Za-z0-9._-]+:(generateContent|countTokens)$")
PASS_HEADERS = ("content-type", "x-goog-api-key", "x-goog-api-client", "user-agent")

log = logging.getLogger("uvicorn.error")
app = FastAPI(title="CareKagaz Gemini relay", docs_url=None, redoc_url=None, openapi_url=None)
client = httpx.AsyncClient(base_url=UPSTREAM, timeout=httpx.Timeout(120.0, connect=10.0))


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/{path:path}")
async def relay(path: str, request: Request):
    if not ALLOWED.match(path) or not request.headers.get("x-goog-api-key"):
        return Response(status_code=404)
    body = await request.body()
    if len(body) > 40 * 1024 * 1024:
        return Response(status_code=413)
    headers = {k: v for k in PASS_HEADERS if (v := request.headers.get(k))}
    log.info("relay start %s (%d bytes)", path, len(body))
    started = time.monotonic()
    try:
        upstream = await client.post("/" + path, params=dict(request.query_params), content=body, headers=headers)
    except httpx.HTTPError as e:
        log.warning("relay failed %s after %.1fs: %r", path, time.monotonic() - started, e)
        return Response(status_code=504)
    log.info("relay done %s -> %d in %.1fs", path, upstream.status_code, time.monotonic() - started)
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", "application/json"),
    )
