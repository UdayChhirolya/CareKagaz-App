"""Regression tests for the security audit fixes (run-1)."""

import csv
import io
import threading
import time
import zipfile

import pytest

from app import access, crypto, security, store
from test_api import ALICE, BOB, DOC, _member, _save, client, fake_supabase  # noqa: F401  (fixture)

WEB = {"Origin": "https://carekagaz.expo.app"}


@pytest.fixture(autouse=True)
def _fresh_pin_state():
    security._unlocked.clear()
    security._pin_set.clear()
    yield
    security._unlocked.clear()
    security._pin_set.clear()


def _grant_bob(**rights):
    r = client.post("/access", json={"email": "bob@example.com", **rights}, headers=ALICE)
    assert r.status_code == 201, r.text
    return r.json()["id"]


# ---------- family rights ----------


@pytest.mark.parametrize("value", ["on", "t", "y", "On", "YES", "1"])
def test_delete_right_cannot_delete_for_good_with_any_spelling(fake_supabase, value):
    tables, _ = fake_supabase
    doc = _save(ALICE, _member(ALICE))
    _grant_bob(can_delete=True)
    r = client.delete(f"/documents/{doc}?forever={value}", headers={**BOB, "X-Vault": "alice"})
    assert r.status_code == 403
    assert doc in tables["documents"]
    # moving it to Recently deleted is still allowed
    assert client.delete(f"/documents/{doc}", headers={**BOB, "X-Vault": "alice"}).status_code == 204
    assert doc in tables["documents"]


def test_delete_right_cannot_erase_photos_for_good():
    doc = _save(ALICE, _member(ALICE))
    r = client.post(f"/documents/{doc}/media", files=[("files", ("a.png", b"\x89PNG photo", "image/png"))], headers=ALICE)
    assert r.status_code == 201, r.text
    media = r.json()["media"][0]["id"]
    _grant_bob(can_delete=True)
    assert client.delete(f"/documents/{doc}/media/{media}", headers={**BOB, "X-Vault": "alice"}).status_code == 403
    assert client.delete(f"/documents/{doc}/media/{media}", headers=ALICE).status_code == 200


def test_a_grant_change_is_made_from_a_fresh_list():
    _grant_bob()
    # another request's (stale) copy of the list says nobody has access
    access._cache = ([], time.monotonic() + 60)
    r = client.post("/access", json={"email": "carol@example.com"}, headers=ALICE)
    assert r.status_code == 201
    emails = sorted(g["email"] for g in store.read_json(access.PATH)["grants"])
    assert emails == ["bob@example.com", "carol@example.com"]


# ---------- export ----------


def test_export_csv_cells_never_run_as_formulas(fake_supabase):
    m = _member(ALICE)
    r = client.post(
        "/documents",
        files={"files": ("w.png", b"\x89PNG fake", "image/png")},
        data={"document": __import__("json").dumps({**DOC, "title": "=HYPERLINK(\"http://x\",\"y\")", "issuer": "+91 bank"}), "member_id": m},
        headers=ALICE,
    )
    assert r.status_code == 201
    z = zipfile.ZipFile(io.BytesIO(client.get("/export", headers=ALICE).content))
    rows = list(csv.reader(io.StringIO(z.read("CareKagaz - list of documents.csv").decode("utf-8-sig"))))
    assert rows[1][1] == "'=HYPERLINK(\"http://x\",\"y\")"
    assert rows[1][4] == "'+91 bank"


# ---------- encryption at rest ----------


def test_emergency_card_and_notes_are_encrypted_at_rest(fake_supabase):
    tables, _ = fake_supabase
    m = _member(ALICE)
    info = {"blood_group": "B+", "allergies": "PENICILLIN", "medicines": "METFORMIN"}
    assert client.put(f"/members/{m}/info", json=info, headers=ALICE).status_code == 200
    stored = str(tables["members"][m]["info"])
    assert "PENICILLIN" not in stored and "METFORMIN" not in stored
    assert client.get("/members", headers=ALICE).json()[0]["info"]["allergies"] == "PENICILLIN"

    doc = _save(ALICE, m)
    assert client.patch(f"/documents/{doc}", json={"note": "SECRET NOTE"}, headers=ALICE).status_code == 200
    assert "SECRET NOTE" not in str(tables["documents"][doc]["data"])
    assert client.get(f"/documents/{doc}", headers=ALICE).json()["note"] == "SECRET NOTE"
    assert next(d for d in client.get("/documents", headers=ALICE).json() if d["id"] == doc)["note"] == "SECRET NOTE"


def test_older_plain_card_and_note_still_open_and_get_encrypted(fake_supabase):
    tables, _ = fake_supabase
    m = _member(ALICE)
    tables["members"][m]["info"] = {"allergies": "OLD ALLERGY"}
    doc = _save(ALICE, m)
    tables["documents"][doc]["data"]["note"] = "OLD NOTE"
    assert client.get("/members", headers=ALICE).json()[0]["info"]["allergies"] == "OLD ALLERGY"
    assert "OLD ALLERGY" not in str(tables["members"][m]["info"])
    assert client.get(f"/documents/{doc}", headers=ALICE).json()["note"] == "OLD NOTE"
    assert "OLD NOTE" not in str(tables["documents"][doc]["data"])
    assert client.get(f"/documents/{doc}", headers=ALICE).json()["summary"] == DOC["summary"]


# ---------- share links ----------


def _share(doc, pin=None):
    r = client.post(f"/documents/{doc}/share", json={"hours": 24, **({"pin": pin} if pin else {})}, headers=ALICE)
    assert r.status_code == 200, r.text
    return r.json()["url"].rsplit("/", 1)[1]


def test_share_token_is_not_stored_and_pin_hash_needs_the_server_key(fake_supabase):
    tables, _ = fake_supabase
    doc = _save(ALICE, _member(ALICE))
    token = _share(doc, pin="4321")
    data = tables["documents"][doc]["data"]
    assert token not in str(data)
    assert data["shares"][0]["pin"].startswith("p1$")
    assert client.post(f"/public/share/{token}/unlock", json={"pin": "4321"}).status_code == 200


def test_share_links_made_before_hashing_still_work_and_lose_their_token(fake_supabase):
    tables, _ = fake_supabase
    doc = _save(ALICE, _member(ALICE))
    future = "2999-01-01T00:00:00+00:00"
    tables["documents"][doc]["data"]["shares"] = [{"token": "old-token", "expires_at": future}]
    assert client.get("/public/share/old-token").status_code == 200
    _share(doc)  # any later change rewrites older records without their token
    assert "old-token" not in str(tables["documents"][doc]["data"])
    assert client.get("/public/share/old-token").status_code == 200


def test_wrong_pins_sent_all_at_once_still_lock_the_link(fake_supabase):
    doc = _save(ALICE, _member(ALICE))
    token = _share(doc, pin="4321")
    out = []

    def guess():
        out.append(client.post(f"/public/share/{token}/unlock", json={"pin": "0000"}).status_code)

    threads = [threading.Thread(target=guess) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert out.count(403) == security.MAX_TRIES
    assert client.post(f"/public/share/{token}/unlock", json={"pin": "4321"}).status_code == 404


def test_a_slow_pin_try_cannot_bring_back_a_stopped_link(fake_supabase, monkeypatch):
    tables, _ = fake_supabase
    doc = _save(ALICE, _member(ALICE))
    token = _share(doc, pin="4321")
    real = store.find_share
    stopper: list[threading.Thread] = []

    def find_then_stop(tok, include_record=False):
        row = real(tok, include_record)
        if include_record and not stopper:
            # the owner stops sharing right after the wrong try read the list of links
            t = threading.Thread(target=lambda: client.delete(f"/documents/{doc}/share", headers=ALICE))
            stopper.append(t)
            t.start()
            t.join(0.3)
        return row

    monkeypatch.setattr(store, "find_share", find_then_stop)
    assert client.post(f"/public/share/{token}/unlock", json={"pin": "0000"}).status_code == 403
    stopper[0].join(5)
    assert tables["documents"][doc]["data"]["shares"] == []
    assert client.get(f"/public/share/{token}").status_code == 404


# ---------- website security PIN ----------


def test_website_pin_is_enforced_by_the_server():
    assert client.put("/me/pin", json={"pin": "123456"}, headers={**ALICE, **WEB}).status_code == 200
    security._unlocked.clear()  # a new visit: the PIN hasn't been entered yet
    r = client.get("/members", headers={**ALICE, **WEB})
    assert r.status_code == 423
    # setting the "unlocked" flag in the page changes nothing; the phone app (no Origin) is not affected
    assert client.get("/members", headers=ALICE).status_code == 200
    assert client.get("/me/pin", headers={**ALICE, **WEB}).status_code == 200
    bad = client.post("/me/pin/check", json={"pin": "000000"}, headers={**ALICE, **WEB}).json()
    assert bad["ok"] is False
    assert client.get("/members", headers={**ALICE, **WEB}).status_code == 423
    ok = client.post("/me/pin/check", json={"pin": "123456"}, headers={**ALICE, **WEB}).json()
    assert ok["ok"] is True
    assert client.get("/members", headers={**ALICE, **WEB}).status_code == 200


def test_website_without_a_pin_is_not_blocked():
    assert client.get("/members", headers={**ALICE, **WEB}).status_code == 200


def test_pin_unlock_ends_after_15_idle_minutes(monkeypatch):
    security.mark_unlocked("alice", "s1")
    assert security.is_unlocked("alice", "s1")
    now = time.monotonic()
    monkeypatch.setattr(security.time, "monotonic", lambda: now + security.IDLE_SECONDS + 1)
    assert not security.is_unlocked("alice", "s1")


def test_derived_keys_need_encryption_on(monkeypatch):
    assert crypto.derived_key("pin-pepper")
    monkeypatch.setattr(crypto, "enabled", lambda: False)
    assert crypto.derived_key("pin-pepper") is None
