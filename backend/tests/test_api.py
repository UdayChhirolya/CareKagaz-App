"""API tests against an in-memory fake of Supabase (PostgREST + Storage + Auth)."""

import base64
import io
import json
import zipfile

import httpx
import pytest
from fastapi.testclient import TestClient

from app import access, auth, security, store
from app.config import get_settings
from app.main import app

client = TestClient(app)
ALICE = {"Authorization": "Bearer alice-token"}
BOB = {"Authorization": "Bearer bob-token"}

DOC = {
    "category": "warranty",
    "title": "Refrigerator warranty",
    "issuer": "Croma",
    "document_date": "2025-03-12",
    "expiry_date": "2027-03-11",
    "amount": 32990,
    "summary": "Two-year warranty.",
    "full_text": "warranty card",
}


def _matches(row: dict, params) -> bool:
    for k, v in params.items():
        if k in ("select", "order", "limit"):
            continue
        if k.startswith("data->>"):
            have = (row.get("data") or {}).get(k[7:])
            if v == "is.null":
                if have is not None:
                    return False
            elif v == "not.is.null":
                if have is None:
                    return False
            elif str(have) != v.removeprefix("eq."):
                return False
        elif k.startswith("data->") and v.startswith("cs."):
            want = json.loads(v[3:])
            have = (row.get("data") or {}).get(k[6:]) or []
            if not all(any(w.items() <= h.items() for h in have) for w in want):
                return False
        elif str(row.get(k)) != v.removeprefix("eq."):
            return False
    return True


def _select(row: dict, select: str) -> dict:
    """Mimic PostgREST column aliases like `note:data->>note`."""
    out = {k: v for k, v in row.items() if k != "owner_id" or "owner_id" in select.split(",")}
    for item in select.split(","):
        if ":" in item and "->" in item:
            alias, path = item.split(":", 1)
            key = path.split("->")[-1].lstrip(">")
            out[alias] = (row.get("data") or {}).get(key)
    return out


@pytest.fixture(autouse=True)
def fake_supabase(monkeypatch):
    tables: dict[str, dict[str, dict]] = {"members": {}, "documents": {}}
    objects: dict[str, bytes] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        path = req.url.path
        obj = "/storage/v1/object/documents/"
        if path.startswith(obj):
            key = path[len(obj):]
            if req.method == "POST":
                objects[key] = req.content
                return httpx.Response(200, json={})
            return httpx.Response(200, content=objects[key]) if key in objects else httpx.Response(404)
        if path == "/storage/v1/object/documents" and req.method == "DELETE":
            for p in json.loads(req.content)["prefixes"]:
                objects.pop(p, None)
            return httpx.Response(200, json=[])
        if path.startswith("/rest/v1/"):
            rows = tables[path.removeprefix("/rest/v1/")]
            if req.method == "POST":
                row = json.loads(req.content)
                rows[row["id"]] = row
                return httpx.Response(201)
            hits = [r for r in rows.values() if _matches(r, req.url.params)]
            if req.method == "DELETE":
                for r in hits:
                    rows.pop(r["id"])
                return httpx.Response(204)
            if req.method == "PATCH":
                for r in hits:
                    r.update(json.loads(req.content))
            hits.sort(key=lambda r: r["created_at"], reverse=req.url.params.get("order", "").endswith("desc"))
            return httpx.Response(200, json=[_select(r, req.url.params.get("select", "*")) for r in hits])
        return httpx.Response(404)

    monkeypatch.setattr(
        store, "_client", lambda: httpx.Client(base_url="https://x.supabase.co", transport=httpx.MockTransport(handler))
    )
    monkeypatch.setattr(
        auth,
        "_lookup",
        lambda token: {
            "alice-token": {"id": "alice", "email": "alice@example.com"},
            "bob-token": {"id": "bob", "email": "bob@example.com"},
            "carol-token": {"id": "carol", "email": "carol@example.com"},
        }.get(token),
    )
    auth._cache.clear()
    access._cache = None
    # Tests run with encryption on, like the live server.
    monkeypatch.setattr(get_settings(), "encryption_key", base64.b64encode(b"k" * 32).decode())
    return tables, objects


def _member(headers, name="Rajesh Kumar", relation="father") -> str:
    r = client.post("/members", json={"name": name, "relation": relation}, headers=headers)
    assert r.status_code == 201
    return r.json()["id"]


def _save(headers, member_id) -> str:
    r = client.post(
        "/documents",
        files={"files": ("w.png", b"\x89PNG fake", "image/png")},
        data={"document": json.dumps(DOC), "member_id": member_id},
        headers=headers,
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_health_is_public():
    assert client.get("/health").json()["status"] == "ok"


def test_data_needs_sign_in():
    assert client.get("/documents").status_code == 401
    assert client.get("/members", headers={"Authorization": "Bearer nope"}).status_code == 401


def test_extract_rejects_unsupported_type():
    r = client.post("/documents/extract", files={"files": ("a.txt", b"hello", "text/plain")}, headers=ALICE)
    assert r.status_code == 415


def test_members_crud():
    mid = _member(ALICE)
    assert [m["name"] for m in client.get("/members", headers=ALICE).json()] == ["Rajesh Kumar"]
    r = client.put(f"/members/{mid}", json={"name": "Rajesh K.", "relation": "father"}, headers=ALICE)
    assert r.json()["name"] == "Rajesh K."
    assert client.post("/members", json={"name": "X", "relation": "alien"}, headers=ALICE).status_code == 422
    assert client.get("/members", headers=BOB).json() == []


def test_documents_round_trip_and_isolation():
    mid = _member(ALICE)
    doc_id = _save(ALICE, mid)

    assert [d["id"] for d in client.get("/documents", params={"member_id": mid}, headers=ALICE).json()] == [doc_id]
    assert client.get(f"/documents/{doc_id}", headers=ALICE).json()["expiry_date"] == "2027-03-11"
    assert client.get(f"/documents/{doc_id}/file", headers=ALICE).content == b"\x89PNG fake"

    # Bob can't see or touch Alice's papers, or file into her family.
    assert client.get("/documents", headers=BOB).json() == []
    assert client.get(f"/documents/{doc_id}", headers=BOB).status_code == 404
    assert client.delete(f"/documents/{doc_id}", headers=BOB).status_code == 404
    r = client.post(
        "/documents",
        files={"files": ("w.png", b"x", "image/png")},
        data={"document": json.dumps(DOC), "member_id": mid},
        headers=BOB,
    )
    assert r.status_code == 422

    assert client.delete(f"/documents/{doc_id}", headers=ALICE).status_code == 204
    assert client.get(f"/documents/{doc_id}", headers=ALICE).status_code == 404
    assert client.get("/documents", headers=ALICE).json() == []


def test_deleting_member_removes_their_documents(fake_supabase):
    tables, objects = fake_supabase
    mid = _member(ALICE)
    _save(ALICE, mid)
    assert client.delete(f"/members/{mid}", headers=ALICE).status_code == 204
    assert tables["documents"] == {} and objects == {}


def test_save_rejects_bad_document_json():
    mid = _member(ALICE)
    r = client.post(
        "/documents",
        files={"files": ("w.png", b"x", "image/png")},
        data={"document": "{not json", "member_id": mid},
        headers=ALICE,
    )
    assert r.status_code == 422


class FakeAI:
    def __init__(self):
        self.context = ""

    def extract(self, data, mime_type, rules=None):
        from app.ai.schemas import ExtractedDocument

        self.rules = rules
        return ExtractedDocument(**DOC)

    def transcribe(self, data, mime_type):
        return "When does the fridge warranty end?"

    def file_note(self, text, family, today, language="en"):
        from app.ai.schemas import AnswerFact, Category, FiledNote, NoteEmergency

        self.note_language = language
        if "pan" in text.lower():
            return FiledNote(category=Category.identity, title="Papa's PAN", person="papa", summary="PAN of father.",
                             details=[AnswerFact(label="PAN", value="ABCDE1234F")], remind_on="2030-01-05",
                             confirmation="Saved to IDs.")
        return FiledNote(category=Category.medical_other, title="Blood group", person="me", summary="Blood group is B+.",
                         details=[AnswerFact(label="Blood group", value="B+")], emergency=NoteEmergency(blood_group="B+"),
                         confirmation="Saved to Medical: your blood group is B+.")

    def answer(self, question, context, previous="", language="en"):
        from app.ai.schemas import Answer, AnswerChoice, AnswerFact

        self.context, self.previous, self.language = context, previous, language
        if "hai" in question:  # telling, not asking
            return Answer(remember=True, answer="")
        doc_id = context.split("[doc:")[1].split("]")[0]
        if "account" in question:
            return Answer(
                answer="You have two bank accounts. Which one do you mean?",
                choices=[AnswerChoice(label="SBI", question="SBI account number and IFSC"), AnswerChoice(label="", question="")],
            )
        return Answer(
            answer="**Your fridge warranty** ends on 11 Mar 2027 [doc:%s]." % doc_id,
            facts=[AnswerFact(label="Warranty ends:", value="**11 Mar 2027**"), AnswerFact(label="Empty", value=" ")],
            doc_ids=[doc_id, "nope"],
        )


def test_ask_answers_from_own_papers_and_cites_them(monkeypatch):
    from app import main

    ai = FakeAI()
    monkeypatch.setattr(main, "get_provider", lambda: ai)
    doc_id = _save(ALICE, _member(ALICE))

    r = client.post("/ask", json={"question": "fridge warranty kab tak?"}, headers=ALICE)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["answer"] == "Your fridge warranty ends on 11 Mar 2027."
    assert body["facts"] == [{"label": "Warranty ends", "value": "11 Mar 2027"}]
    assert [d["id"] for d in body["documents"]] == [doc_id]
    assert "Rajesh Kumar (father)" in ai.context

    # A follow-up carries the earlier turn; ambiguous questions come back with choices.
    r = client.post(
        "/ask",
        json={"question": "bank account number?", "previous": [{"question": "hi", "answer": "hello"}]},
        headers=ALICE,
    ).json()
    assert r["choices"] == [{"label": "SBI", "question": "SBI account number and IFSC"}] and r["documents"] == []
    assert "Q: hi" in ai.previous

    # Bob has no family yet, so the AI is never asked.
    ai.context = ""
    assert client.post("/ask", json={"question": "fridge?"}, headers=BOB).json()["documents"] == []
    assert ai.context == ""


def test_notes_are_filed_like_documents(monkeypatch):
    from app import main

    ai = FakeAI()
    monkeypatch.setattr(main, "get_provider", lambda: ai)
    me = client.post("/members", json={"name": "Uday Chhirolya", "relation": "self"}, headers=ALICE).json()["id"]
    papa = _member(ALICE, "Rajesh Kumar", "father")

    # Told in Ask, in Hindi: saved as a Medical note, and the blood group lands on the emergency card.
    r = client.post("/ask", json={"question": "mera blood group B+ hai", "language": "hi"}, headers=ALICE).json()
    assert r["saved"] is True and r["answer"].startswith("Saved to Medical")
    assert r["facts"] == [{"label": "Blood group", "value": "B+"}]
    assert ai.language == "hi" and ai.note_language == "hi"
    doc = r["documents"][0]
    assert doc["category"] == "medical_other" and doc["mime_type"] == "text/plain" and doc["member_id"] == me
    assert client.get(f"/documents/{doc['id']}/file", headers=ALICE).content.decode().startswith("mera blood group B+ hai")
    card = next(m for m in client.get("/members", headers=ALICE).json() if m["id"] == me)
    assert card["info"]["blood_group"] == "B+"

    # From the note screen: about papa, with a reminder at the usual time.
    n = client.post("/notes", json={"text": "Papa ka PAN ABCDE1234F, renew remind 5 Jan 2030", "reminder_time": "20:15"}, headers=ALICE)
    assert n.status_code == 201, n.text
    n = n.json()
    assert n["document"]["member_id"] == papa and n["document"]["category"] == "identity" and n["reminder"] is True
    assert n["document"]["reminders"][0] | {"id": "x"} == {
        "id": "x", "on": "date", "date": "2030-01-05", "before_days": 0, "channels": ["push", "email"],
        "repeat": "none", "label": "Papa's PAN", "time": "20:15",
    }
    assert client.post("/notes", json={"text": "x"}, headers=ALICE).status_code == 422
    assert client.post("/notes", json={"text": "hello there"}, headers=BOB).status_code == 422  # no family yet


def test_reminders_endpoint_needs_secret(monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    assert client.post("/internal/reminders/due").status_code == 403
    assert client.post("/internal/reminders/due", headers={"X-Cron-Secret": "wrong"}).status_code == 403


def test_edit_pin_note_and_reminders():
    mid = _member(ALICE)
    me = _member(ALICE, "Alice Rao", "self")
    doc_id = _save(ALICE, mid)

    r = client.patch(
        f"/documents/{doc_id}",
        json={"title": "LG fridge warranty", "expiry_date": "2027-06-30", "note": "Blue file, almirah", "pinned": True, "member_id": me},
        headers=ALICE,
    )
    assert r.status_code == 200, r.text
    d = r.json()
    assert (d["title"], d["expiry_date"], d["note"], d["pinned"], d["member_id"]) == (
        "LG fridge warranty", "2027-06-30", "Blue file, almirah", True, me,
    )
    assert client.patch(f"/documents/{doc_id}", json={"expiry_date": "30/06/2027"}, headers=ALICE).status_code == 422
    assert client.patch(f"/documents/{doc_id}", json={"member_id": "nobody"}, headers=ALICE).status_code == 422
    assert client.patch(f"/documents/{doc_id}", json={"note": "x"}, headers=BOB).status_code == 404

    rem = {"id": "r1", "on": "expiry", "before_days": 15, "channels": ["email", "push"], "repeat": "none"}
    r = client.put(f"/documents/{doc_id}/reminders", json={"reminders": [rem]}, headers=ALICE)
    assert r.status_code == 200, r.text
    listed = client.get("/documents", headers=ALICE).json()[0]
    assert listed["pinned"] is True and listed["note"] == "Blue file, almirah"
    assert listed["reminders"][0]["before_days"] == 15
    bad = {**rem, "on": "date", "date": None}
    assert client.put(f"/documents/{doc_id}/reminders", json={"reminders": [bad]}, headers=ALICE).status_code == 422
    assert client.put(f"/documents/{doc_id}/reminders", json={"reminders": [{**rem, "channels": []}]}, headers=ALICE).status_code == 422


def test_several_photos_become_one_pdf(fake_supabase):
    import io

    from PIL import Image

    tables, objects = fake_supabase

    def png():
        b = io.BytesIO()
        Image.new("RGB", (40, 60), "white").save(b, format="PNG")
        return b.getvalue()

    mid = _member(ALICE)
    r = client.post(
        "/documents",
        files=[("files", ("p1.png", png(), "image/png")), ("files", ("p2.png", png(), "image/png"))],
        data={"document": json.dumps(DOC), "member_id": mid},
        headers=ALICE,
    )
    assert r.status_code == 201, r.text
    assert r.json()["mime_type"] == "application/pdf" and r.json()["pages"] == 2
    f = client.get(f"/documents/{r.json()['id']}/file", headers=ALICE)
    assert f.content.startswith(b"%PDF")
    assert 'filename="Refrigerator warranty.pdf"' in f.headers["content-disposition"]


def test_reminder_dates():
    from datetime import date

    from app.reminders import due_on, occurrence_on
    from app.store import DocumentSummary, Member, Reminder

    def doc(expiry=None, reminders=()):
        return DocumentSummary(
            id="d", member_id="m1", category="insurance", title="Car insurance", issuer=None, document_date=None,
            expiry_date=expiry, amount=None, mime_type="image/png", created_at="2026-01-01", reminders=list(reminders),
        )

    once = Reminder(id="a", on="expiry", before_days=15, channels=["email"])
    d = doc("2026-12-01", [once])
    assert occurrence_on(once, d, date(2026, 11, 16)) == date(2026, 12, 1)
    assert occurrence_on(once, d, date(2026, 11, 17)) is None

    monthly = Reminder(id="b", on="date", date="2026-01-31", before_days=1, channels=["email"], repeat="monthly")
    assert occurrence_on(monthly, d, date(2026, 2, 27)) == date(2026, 2, 28)  # 31st → end of February
    assert occurrence_on(monthly, d, date(2026, 4, 29)) == date(2026, 4, 30)
    assert occurrence_on(monthly, d, date(2025, 12, 30)) is None  # before it starts

    yearly = Reminder(id="c", on="expiry", before_days=0, channels=["push"], repeat="yearly")
    assert occurrence_on(yearly, doc("2026-03-10"), date(2028, 3, 10)) == date(2028, 3, 10)

    members = [Member(id="m1", name="Rajesh", relation="father", created_at="x")]
    got = due_on([doc("2026-12-01", [once, yearly])], members, date(2026, 11, 16), "email")
    assert [(g.title, g.who, g.days) for g in got] == [("Car insurance", "Rajesh", 15)]


def test_reminders_due_lists_todays_emails(monkeypatch):
    from datetime import date, timedelta

    from app import reminders
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    monkeypatch.setattr(reminders, "AUTO_BEFORE", ())  # only the reminders people set, here
    from datetime import datetime

    day = date.fromisoformat(DOC["expiry_date"]) - timedelta(days=7)
    clock = {"now": datetime(day.year, day.month, day.day, 9, 20, tzinfo=reminders.IST)}
    monkeypatch.setattr(reminders, "now_ist", lambda: clock["now"])
    monkeypatch.setattr(
        store,
        "list_accounts",
        lambda: [
            store.Account(id="alice", email="alice@example.com", name="Alice Rao", email_reminders=True),
            store.Account(id="bob", email="bob@example.com", name="Bob", email_reminders=False),
        ],
    )
    doc_id = _save(ALICE, _member(ALICE))
    # No reminder set yet: nobody is emailed.
    assert client.post("/internal/reminders/due", headers={"X-Cron-Secret": "s3cret"}).json()["emails"] == []
    rem = {"id": "r1", "on": "expiry", "before_days": 7, "channels": ["email"], "time": "18:30"}
    client.put(f"/documents/{doc_id}/reminders", json={"reminders": [rem]}, headers=ALICE)
    # Set for 6:30 pm, so the morning runs send nothing...
    clock["now"] = clock["now"].replace(hour=10)
    assert client.post("/internal/reminders/due", headers={"X-Cron-Secret": "s3cret"}).json()["emails"] == []
    # ...and a late run (7:40 pm, two hours missed) still sends it, once.
    clock["now"] = clock["now"].replace(hour=19, minute=40)
    r = client.post("/internal/reminders/due", headers={"X-Cron-Secret": "s3cret"})
    assert r.status_code == 200
    body = r.json()
    assert [e["to"] for e in body["emails"]] == ["alice@example.com"]
    assert "Refrigerator warranty" in body["emails"][0]["body"] and "in 7 days" in body["emails"][0]["body"]
    assert "Refrigerator warranty" in body["emails"][0]["html"] and "Open CareKagaz" in body["emails"][0]["html"]
    clock["now"] = clock["now"].replace(hour=20, minute=30)
    assert client.post("/internal/reminders/due", headers={"X-Cron-Secret": "s3cret"}).json()["emails"] == []
    bad = {**rem, "time": "25:00"}
    assert client.put(f"/documents/{doc_id}/reminders", json={"reminders": [bad]}, headers=ALICE).status_code == 422
    sample = client.post("/internal/reminders/due?sample=true", headers={"X-Cron-Secret": "s3cret"}).json()["emails"]
    assert len(sample) == 1 and "Passport" in sample[0]["html"]


def test_reminder_is_retried_until_the_sender_confirms(monkeypatch):
    from datetime import date, datetime, timedelta

    from app import reminders
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    monkeypatch.setattr(reminders, "AUTO_BEFORE", ())
    day = date.fromisoformat(DOC["expiry_date"])
    clock = {"now": datetime(day.year, day.month, day.day, 15, 0, tzinfo=reminders.IST)}
    monkeypatch.setattr(reminders, "now_ist", lambda: clock["now"])
    monkeypatch.setattr(store, "list_accounts", lambda: [store.Account(id="alice", email="alice@example.com", name="Alice", email_reminders=True)])
    H = {"X-Cron-Secret": "s3cret"}
    doc_id = _save(ALICE, _member(ALICE))
    client.post("/internal/reminders/due", headers=H)  # an earlier run marks 3 pm
    rem = {"id": "r1", "on": "expiry", "before_days": 0, "channels": ["email"], "time": "15:20"}
    client.put(f"/documents/{doc_id}/reminders", json={"reminders": [rem]}, headers=ALICE)

    # 3:30 pm: listed, but Gmail failed so the sender never confirms...
    clock["now"] = clock["now"].replace(minute=30)
    first = client.post("/internal/reminders/due?commit=false", headers=H).json()
    assert len(first["emails"]) == 1
    # ...so the 3:40 run lists it again, and this time it is confirmed.
    clock["now"] = clock["now"].replace(minute=40)
    second = client.post("/internal/reminders/due?commit=false", headers=H).json()
    assert len(second["emails"]) == 1
    assert client.post("/internal/reminders/sent", params={"until": second["until"]}, headers=H).status_code == 200
    clock["now"] = clock["now"].replace(minute=50)
    assert client.post("/internal/reminders/due?commit=false", headers=H).json()["emails"] == []
    # Only the cron job may confirm, and never a time in the future.
    assert client.post("/internal/reminders/sent", params={"until": second["until"]}).status_code == 403
    future = (clock["now"] + timedelta(hours=2)).isoformat()
    assert client.post("/internal/reminders/sent", params={"until": future}, headers=H).status_code == 422


def test_duplicate_upload_is_flagged(monkeypatch):
    from app import main

    monkeypatch.setattr(main, "get_provider", lambda: FakeAI())
    doc_id = _save(ALICE, _member(ALICE))
    same = client.post("/documents/extract", files={"files": ("w.png", b"\x89PNG fake", "image/png")}, headers=ALICE)
    assert same.json()["duplicate_of"] == {"id": doc_id, "title": "Refrigerator warranty"}
    other = client.post("/documents/extract", files={"files": ("x.png", b"\x89PNG other", "image/png")}, headers=ALICE)
    assert other.json()["duplicate_of"] is None
    # Another family's identical file is not a duplicate for Bob.
    bob = client.post("/documents/extract", files={"files": ("w.png", b"\x89PNG fake", "image/png")}, headers=BOB)
    assert bob.json()["duplicate_of"] is None


def test_share_link_opens_one_document_until_stopped():
    doc_id = _save(ALICE, _member(ALICE))
    assert client.post(f"/documents/{doc_id}/share", json={"hours": 24}, headers=BOB).status_code == 404
    r = client.post(f"/documents/{doc_id}/share", json={"hours": 24}, headers=ALICE)
    assert r.status_code == 200, r.text
    token = r.json()["url"].rsplit("/s/", 1)[1]

    meta = client.get(f"/public/share/{token}")
    assert meta.status_code == 200 and meta.json()["title"] == "Refrigerator warranty"
    assert "owner_id" not in meta.json()
    assert client.get(f"/public/share/{token}/file").content == b"\x89PNG fake"
    assert client.get("/public/share/not-a-token").status_code == 404

    assert client.delete(f"/documents/{doc_id}/share", headers=ALICE).status_code == 204
    assert client.get(f"/public/share/{token}").status_code == 404


def test_expired_share_link_is_gone(fake_supabase):
    tables, _ = fake_supabase
    doc_id = _save(ALICE, _member(ALICE))
    tables["documents"][doc_id]["data"]["shares"] = [{"token": "old", "expires_at": "2020-01-01T00:00:00+00:00"}]
    assert client.get("/public/share/old").status_code == 404


def test_emergency_info_is_saved_per_member():
    mid = _member(ALICE)
    r = client.put(f"/members/{mid}/info", json={"blood_group": " B+ ", "contact_phone": "98765 43210", "allergies": ""}, headers=ALICE)
    assert r.status_code == 200, r.text
    assert r.json()["info"]["blood_group"] == "B+"
    assert r.json()["info"]["allergies"] is None
    assert client.get("/members", headers=ALICE).json()[0]["info"]["contact_phone"] == "98765 43210"
    assert client.put(f"/members/{mid}/info", json={"blood_group": "O+"}, headers=BOB).status_code == 404


def test_voice_question_is_transcribed(monkeypatch):
    from app import main

    monkeypatch.setattr(main, "get_provider", lambda: FakeAI())
    r = client.post("/ask/transcribe", files={"audio": ("q.webm", b"fake-audio", "audio/webm;codecs=opus")}, headers=ALICE)
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "When does the fridge warranty end?"
    bad = client.post("/ask/transcribe", files={"audio": ("q.txt", b"x", "text/plain")}, headers=ALICE)
    assert bad.status_code == 415


def test_members_work_before_info_migration(fake_supabase, monkeypatch):
    """A database without the `info` column must still add and list people."""
    real = store._client

    def strict():
        c = real()
        inner = c._transport.handler

        def handler(req):
            body = req.content.decode() if req.content else ""
            if req.url.path == "/rest/v1/members" and ("info" in req.url.params.get("select", "") or '"info"' in body):
                return httpx.Response(400, json={"message": "column members.info does not exist"})
            return inner(req)

        return httpx.Client(base_url="https://x.supabase.co", transport=httpx.MockTransport(handler))

    monkeypatch.setattr(store, "_client", strict)
    monkeypatch.setattr(store, "_has_info", True, raising=False)
    mid = _member(ALICE)
    got = client.get("/members", headers=ALICE).json()
    assert [m["id"] for m in got] == [mid]
    assert not any(got[0]["info"].values())


def test_phone_upload_without_a_type_is_read_by_its_contents(monkeypatch):
    """Android can send a PDF as application/octet-stream; the bytes decide."""
    from app import main

    seen = {}

    class AI(FakeAI):
        def extract(self, data, mime_type, rules=None):
            seen["mime"] = mime_type
            return super().extract(data, mime_type, rules)

    monkeypatch.setattr(main, "get_provider", lambda: AI())
    r = client.post("/documents/extract", files={"files": ("scan", b"%PDF-1.4 tiny", "application/octet-stream")}, headers=ALICE)
    assert r.status_code == 200, r.text
    assert seen["mime"] == "application/pdf"
    # A text file pretending to be a photo is still refused.
    bad = client.post("/documents/extract", files={"files": ("a.jpg", b"hello", "application/octet-stream")}, headers=ALICE)
    assert bad.status_code == 415


# ---------- import from a link ----------


def test_links_understand_drive_docs_dropbox_and_plain_urls():
    from app import links

    assert links.parse("drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing") == ("drive", "1AbCdEfGhIjKlMnOp")
    assert links.parse("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?resourcekey=0-xY") == ("drive", "1AbCdEfGhIjKlMnOp:0-xY")
    assert links.parse("https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOp?usp=sharing") == ("folder", "1AbCdEfGhIjKlMnOp")
    assert links.parse("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit") == ("gdoc", "spreadsheets:1AbCdEfGhIjKlMnOp")
    assert links.parse("https://www.dropbox.com/s/abc/bill.pdf?dl=0") == ("url", "https://www.dropbox.com/s/abc/bill.pdf?dl=1")
    assert links.parse("https://example.com/report.pdf") == ("url", "https://example.com/report.pdf")


def test_drive_folder_page_is_read_and_unsupported_files_skipped():
    from app import links

    page = """
    <div class="flip-entry"><a href="https://drive.google.com/file/d/1FileAAAAAAAAAA/view?usp=drive_web&amp;resourcekey=0-K1"><div class="flip-entry-title">bill.pdf</div></a></div>
    <div class="flip-entry"><a href="https://docs.google.com/document/d/1DocBBBBBBBBBBB/edit"><div class="flip-entry-title">Notes</div></a></div>
    <div class="flip-entry"><a href="https://drive.google.com/drive/folders/1SubCCCCCCCCCCC"><div class="flip-entry-title">Medical</div></a></div>
    <div class="flip-entry"><a href="https://drive.google.com/file/d/1VidDDDDDDDDDDD/view"><div class="flip-entry-title">trip.mp4</div></a></div>
    """
    assert links.parse_folder_page(page) == [
        ("drive", "1FileAAAAAAAAAA:0-K1", "bill.pdf"),
        ("gdoc", "document:1DocBBBBBBBBBBB", "Notes"),
        ("folder", "1SubCCCCCCCCCCC", "Medical"),
        ("skip", "1VidDDDDDDDDDDD", "trip.mp4"),
    ]


def test_links_to_private_addresses_are_refused():
    import pytest

    from app import links

    for url in ("http://127.0.0.1/x.pdf", "http://169.254.169.254/latest", "http://10.0.0.5/a.pdf", "file:///etc/passwd"):
        with pytest.raises(links.LinkError):
            links.safe_get(url)
    with pytest.raises(links.LinkError):
        links.fetch("drive:../../etc")


def test_import_files_each_link_item_and_skips_duplicates(monkeypatch):
    from app import links, main

    monkeypatch.setattr(main, "get_provider", lambda: FakeAI())
    monkeypatch.setattr(
        links, "listing", lambda url: links.Listing("Google Drive folder", [links.Item("drive:1FileAAAAAAAAAA", "bill.pdf")], ["trip.mp4"])
    )
    monkeypatch.setattr(links, "fetch", lambda source: (b"%PDF-1.4 warranty", "application/octet-stream", "bill.pdf"))
    mid = _member(ALICE)

    found = client.post("/import/list", json={"url": "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp"}, headers=ALICE).json()
    assert found["items"] == [{"source": "drive:1FileAAAAAAAAAA", "name": "bill.pdf"}] and found["skipped"] == ["trip.mp4"]

    first = client.post("/import/one", json={"source": "drive:1FileAAAAAAAAAA"}, headers=ALICE)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["status"] == "saved" and body["document"]["member_id"] == mid and body["document"]["mime_type"] == "application/pdf"

    again = client.post("/import/one", json={"source": "drive:1FileAAAAAAAAAA"}, headers=ALICE).json()
    assert again["status"] == "duplicate" and again["duplicate_of"]["id"] == body["document"]["id"]
    assert len(client.get("/documents", headers=ALICE).json()) == 1


def test_import_reports_link_problems_plainly(monkeypatch):
    from app import links

    def fail(source):
        raise links.LinkError("This file isn't shared. In Drive, set it to 'Anyone with the link' and try again.")

    monkeypatch.setattr(links, "fetch", fail)
    r = client.post("/import/one", json={"source": "drive:1FileAAAAAAAAAA"}, headers=ALICE)
    assert r.status_code == 422 and "Anyone with the link" in r.json()["detail"]
    bad = client.post("/import/list", json={"url": "not a link at all"}, headers=ALICE)
    assert bad.status_code == 422
    assert client.post("/import/list", json={"url": "https://x.com/a.pdf"}).status_code == 401


def test_deleted_documents_wait_30_days_and_can_come_back(fake_supabase):
    tables, objects = fake_supabase
    mid = _member(ALICE)
    doc_id = _save(ALICE, mid)
    client.post(f"/documents/{doc_id}/share", json={"hours": 24}, headers=ALICE)

    assert client.delete(f"/documents/{doc_id}", headers=ALICE).status_code == 204
    assert client.get("/documents", headers=ALICE).json() == []
    trash = client.get("/trash", headers=ALICE).json()
    assert [d["id"] for d in trash] == [doc_id] and trash[0]["deleted_at"]
    assert client.get("/trash", headers=BOB).json() == []
    assert tables["documents"][doc_id]["data"]["shares"] == []  # links stop at once
    assert objects  # the file is still kept

    back = client.post(f"/documents/{doc_id}/restore", headers=ALICE)
    assert back.status_code == 200 and back.json()["deleted_at"] is None
    assert [d["id"] for d in client.get("/documents", headers=ALICE).json()] == [doc_id]
    assert client.post(f"/documents/{doc_id}/restore", headers=BOB).status_code == 404

    # After 30 days in the bin it is removed for good.
    client.delete(f"/documents/{doc_id}", headers=ALICE)
    tables["documents"][doc_id]["data"]["deleted_at"] = "2020-01-01T00:00:00+00:00"
    assert client.get("/trash", headers=ALICE).json() == []
    assert tables["documents"] == {} and objects == {}


def test_delete_forever_and_empty_bin(fake_supabase):
    tables, objects = fake_supabase
    mid = _member(ALICE)
    a, b = _save(ALICE, mid), _save(ALICE, mid)
    assert client.delete(f"/documents/{a}", params={"forever": "true"}, headers=ALICE).status_code == 204
    assert a not in tables["documents"]
    client.delete(f"/documents/{b}", headers=ALICE)
    assert client.delete("/trash", headers=ALICE).status_code == 204
    assert tables["documents"] == {} and objects == {}


def test_deleted_document_is_not_a_duplicate(monkeypatch):
    from app import main

    monkeypatch.setattr(main, "get_provider", lambda: FakeAI())
    monkeypatch.setattr(main.links, "fetch", lambda source: (b"%PDF-1.4 warranty", "application/pdf", "bill.pdf"))
    _member(ALICE, "Asha", "self")
    first = client.post("/import/one", json={"source": "drive:1FileAAAAAAAAAA"}, headers=ALICE).json()
    client.delete(f"/documents/{first['document']['id']}", headers=ALICE)
    again = client.post("/import/one", json={"source": "drive:1FileAAAAAAAAAA"}, headers=ALICE).json()
    assert again["status"] == "saved"


def test_profile_photo_is_squared_and_private():
    from PIL import Image

    raw = io.BytesIO()
    Image.new("RGB", (900, 600), (20, 120, 90)).save(raw, format="PNG")
    assert client.get("/me/photo", headers=ALICE).status_code == 404
    r = client.put("/me/photo", files={"photo": ("me.png", raw.getvalue(), "image/png")}, headers=ALICE)
    assert r.status_code == 204, r.text
    got = client.get("/me/photo", headers=ALICE)
    assert got.status_code == 200 and got.headers["content-type"] == "image/jpeg"
    assert Image.open(io.BytesIO(got.content)).size == (512, 512)
    assert client.get("/me/photo", headers=BOB).status_code == 404
    assert client.put("/me/photo", files={"photo": ("x.png", b"not an image", "image/png")}, headers=ALICE).status_code == 415

    # The part placed in the circle is what's kept: left half red, right half blue; keep the right.
    two = Image.new("RGB", (800, 400), (200, 30, 30))
    two.paste((30, 30, 200), (400, 0, 800, 400))
    raw = io.BytesIO()
    two.save(raw, format="PNG")
    crop = '{"x": 0.5, "y": 0, "w": 0.5, "h": 1}'
    r = client.put("/me/photo", files={"photo": ("me.png", raw.getvalue(), "image/png")}, data={"crop": crop}, headers=ALICE)
    assert r.status_code == 204, r.text
    px = Image.open(io.BytesIO(client.get("/me/photo", headers=ALICE).content)).getpixel((256, 256))
    assert px[2] > 150 and px[0] < 80
    bad = client.put("/me/photo", files={"photo": ("me.png", raw.getvalue(), "image/png")}, data={"crop": "nope"}, headers=ALICE)
    assert bad.status_code == 422
    assert client.delete("/me/photo", headers=ALICE).status_code == 204
    assert client.get("/me/photo", headers=ALICE).status_code == 404


def test_export_zips_everything_in_category_folders():
    mid = _member(ALICE, "Rajesh Kumar", "father")
    _save(ALICE, mid)
    _save(ALICE, mid)
    gone = _save(ALICE, mid)
    client.delete(f"/documents/{gone}", headers=ALICE)

    r = client.get("/export", headers=ALICE)
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    z = zipfile.ZipFile(io.BytesIO(r.content))
    names = sorted(z.namelist())
    assert names == [
        "Bills & warranty/Refrigerator warranty - Rajesh Kumar (2).png",
        "Bills & warranty/Refrigerator warranty - Rajesh Kumar.png",
        "CareKagaz - list of documents.csv",
    ]
    assert z.read(names[1]) == b"\x89PNG fake"
    assert "Croma" in z.read("CareKagaz - list of documents.csv").decode("utf-8-sig")
    assert zipfile.ZipFile(io.BytesIO(client.get("/export", headers=BOB).content)).namelist() == ["CareKagaz - list of documents.csv"]


def test_questions_are_kept_in_history_and_can_be_cleared(monkeypatch):
    from app import main

    monkeypatch.setattr(main, "get_provider", lambda: FakeAI())
    doc_id = _save(ALICE, _member(ALICE))
    assert client.get("/history", headers=ALICE).json() == []

    client.post("/ask", json={"question": "fridge warranty kab tak?"}, headers=ALICE)
    client.post("/ask", json={"question": "when does the warranty end?"}, headers=ALICE)
    h = client.get("/history", headers=ALICE).json()
    assert [x["question"] for x in h] == ["when does the warranty end?", "fridge warranty kab tak?"]
    assert h[0]["answer"].startswith("Your fridge warranty") and h[0]["documents"][0]["id"] == doc_id
    assert client.get("/history", headers=BOB).json() == []

    assert client.delete(f"/history/{h[0]['id']}", headers=ALICE).status_code == 204
    assert [x["question"] for x in client.get("/history", headers=ALICE).json()] == ["fridge warranty kab tak?"]
    assert client.delete("/history", headers=ALICE).status_code == 204
    assert client.get("/history", headers=ALICE).json() == []
    assert client.get("/history").status_code == 401


def test_documents_ending_soon_are_emailed_without_a_reminder(monkeypatch):
    from datetime import date, datetime, timedelta

    from app import reminders
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    end = date.fromisoformat(DOC["expiry_date"])
    clock = {"now": datetime.combine(end - timedelta(days=31), datetime.min.time(), reminders.IST).replace(hour=23)}
    monkeypatch.setattr(reminders, "now_ist", lambda: clock["now"])
    monkeypatch.setattr(
        store,
        "list_accounts",
        lambda: [store.Account(id="alice", email="alice@example.com", name="Alice", email_reminders=True, reminder_time="08:30")],
    )
    H = {"X-Cron-Secret": "s3cret"}
    doc_id = _save(ALICE, _member(ALICE))
    client.post("/internal/reminders/due", headers=H)

    def run_at(days_before: int, hour: int, minute: int) -> list[str]:
        d = end - timedelta(days=days_before)
        clock["now"] = datetime(d.year, d.month, d.day, hour, minute, tzinfo=reminders.IST)
        return [e["subject"] for e in client.post("/internal/reminders/due", headers=H).json()["emails"]]

    # 30 days before, at the person's usual time (8:30), not before it.
    assert run_at(30, 8, 0) == []
    assert run_at(30, 8, 40) == ["Refrigerator warranty expires in 30 days"]
    assert run_at(29, 9, 0) == []
    assert run_at(15, 8, 35) == ["Refrigerator warranty expires in 15 days"]
    # A reminder they set for the same day replaces the automatic one, so only one email goes.
    rem = {"id": "r1", "on": "expiry", "before_days": 7, "channels": ["email"], "time": "18:00"}
    client.put(f"/documents/{doc_id}/reminders", json={"reminders": [rem]}, headers=ALICE)
    assert run_at(7, 8, 45) == []
    assert run_at(7, 18, 5) == ["Refrigerator warranty expires in 7 days"]
    assert run_at(1, 8, 31) == ["Refrigerator warranty expires tomorrow"]


def test_shared_supabase_client_can_be_used_many_times():
    """The real client is one pool reused by every call; it must survive repeated `with`."""
    from app.store import _Shared

    pool = _Shared(base_url="https://x.supabase.co")
    for _ in range(3):
        with pool as c:
            assert c is pool
    assert not pool.is_closed
    pool.close()


def test_reminder_saved_after_its_time_is_still_emailed_once(monkeypatch):
    """Set at 3:17 pm for 3:00 pm today: it must still go, on the next run, and only once."""
    from datetime import date, datetime

    from app import reminders
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    monkeypatch.setattr(reminders, "AUTO_BEFORE", ())
    day = date.fromisoformat(DOC["expiry_date"])
    clock = {"now": datetime(day.year, day.month, day.day, 15, 10, tzinfo=reminders.IST)}
    monkeypatch.setattr(reminders, "now_ist", lambda: clock["now"])
    monkeypatch.setattr(store, "list_accounts", lambda: [store.Account(id="alice", email="alice@example.com", name="Alice", email_reminders=True)])
    H = {"X-Cron-Secret": "s3cret"}
    doc_id = _save(ALICE, _member(ALICE))
    client.post("/internal/reminders/due", headers=H)  # the 3:10 run, before the reminder exists

    clock["now"] = clock["now"].replace(minute=17)
    rem = {"id": "late", "on": "expiry", "before_days": 0, "channels": ["email"], "time": "15:00"}
    client.put(f"/documents/{doc_id}/reminders", json={"reminders": [rem]}, headers=ALICE)

    clock["now"] = clock["now"].replace(minute=20)
    run = client.post("/internal/reminders/due?commit=false", headers=H).json()
    assert len(run["emails"]) == 1
    assert client.post("/internal/reminders/sent", params={"until": run["until"]}, headers=H).status_code == 200
    clock["now"] = clock["now"].replace(minute=25)
    assert client.post("/internal/reminders/due?commit=false", headers=H).json()["emails"] == []

    # Moving it to a new time sends it again at that time.
    rem["time"] = "15:28"
    client.put(f"/documents/{doc_id}/reminders", json={"reminders": [rem]}, headers=ALICE)
    clock["now"] = clock["now"].replace(minute=30)
    assert len(client.post("/internal/reminders/due?commit=false", headers=H).json()["emails"]) == 1


CAROL = {"Authorization": "Bearer carol-token"}


def test_share_link_with_pin_shows_nothing_until_the_pin_is_right():
    doc_id = _save(ALICE, _member(ALICE))
    assert client.post(f"/documents/{doc_id}/share", json={"hours": 24, "pin": "12"}, headers=ALICE).status_code == 422
    r = client.post(f"/documents/{doc_id}/share", json={"hours": 24, "pin": "4321"}, headers=ALICE)
    assert r.status_code == 200 and r.json()["has_pin"] is True
    token = r.json()["url"].rsplit("/s/", 1)[1]

    meta = client.get(f"/public/share/{token}").json()
    assert meta["needs_pin"] is True and meta["title"] == "Protected document"
    assert client.get(f"/public/share/{token}/file").status_code == 403
    bad = client.post(f"/public/share/{token}/unlock", json={"pin": "0000"})
    assert bad.status_code == 403 and "4 tries left" in bad.json()["detail"]
    ok = client.post(f"/public/share/{token}/unlock", json={"pin": "4321"}).json()
    assert ok["title"] == "Refrigerator warranty" and ok["key"]
    assert client.get(f"/public/share/{token}/file", params={"key": ok["key"]}).content == b"\x89PNG fake"
    assert client.get(f"/public/share/{token}/file", params={"key": "guess"}).status_code == 403

    for _ in range(security.MAX_TRIES):
        client.post(f"/public/share/{token}/unlock", json={"pin": "9999"})
    assert client.get(f"/public/share/{token}").status_code == 404


def test_security_pin_set_check_lock_and_reset_after_new_sign_in(monkeypatch):
    assert client.get("/me/pin", headers=ALICE).json() == {"set": False, "locked": False}
    assert client.put("/me/pin", json={"pin": "12345"}, headers=ALICE).status_code == 422
    assert client.put("/me/pin", json={"pin": "246810"}, headers=ALICE).json()["set"] is True
    assert client.post("/me/pin/check", json={"pin": "246810"}, headers=ALICE).json() == {"ok": True, "left": 5}
    assert client.post("/me/pin/check", json={"pin": "111111"}, headers=ALICE).json() == {"ok": False, "left": 4}
    # changing it needs the current PIN (the sign-in is not fresh in tests)
    assert client.put("/me/pin", json={"pin": "135790"}, headers=ALICE).status_code == 403
    assert client.put("/me/pin", json={"pin": "135790", "current": "246810"}, headers=ALICE).status_code == 200
    for _ in range(5):
        client.post("/me/pin/check", json={"pin": "000000"}, headers=ALICE)
    assert client.get("/me/pin", headers=ALICE).json()["locked"] is True
    assert client.post("/me/pin/check", json={"pin": "135790"}, headers=ALICE).json()["ok"] is False
    # Forgot PIN: signing in with Google again allows a new one
    monkeypatch.setattr(security, "fresh_sign_in", lambda at: True)
    assert client.put("/me/pin", json={"pin": "112233"}, headers=ALICE).status_code == 200
    assert client.post("/me/pin/check", json={"pin": "112233"}, headers=ALICE).json()["ok"] is True
    # someone else's PIN is their own
    assert client.get("/me/pin", headers=BOB).json()["set"] is False


def test_family_access_follows_the_rights_the_owner_picks():
    mid = _member(ALICE, "Alice Rao", "self")
    doc_id = _save(ALICE, mid)
    as_alice_vault = lambda h: {**h, "X-Vault": "alice"}  # noqa: E731

    # no access yet
    assert client.get("/documents", headers=as_alice_vault(BOB)).status_code == 403
    assert client.post("/access", json={"email": "alice@example.com"}, headers=ALICE).status_code == 422
    g = client.post("/access", json={"email": "Bob@Example.com"}, headers=ALICE).json()
    assert g["email"] == "bob@example.com" and g["owner_name"] == "Alice Rao"

    # view only
    got = client.get("/access", headers=BOB).json()
    assert [x["owner_id"] for x in got["received"]] == ["alice"]
    assert [d["id"] for d in client.get("/documents", headers=as_alice_vault(BOB)).json()] == [doc_id]
    assert client.get(f"/documents/{doc_id}/file", headers=as_alice_vault(BOB)).status_code == 200
    assert client.patch(f"/documents/{doc_id}", json={"title": "x"}, headers=as_alice_vault(BOB)).status_code == 403
    assert client.delete(f"/documents/{doc_id}", headers=as_alice_vault(BOB)).status_code == 403
    # Bob's own vault is untouched
    assert client.get("/documents", headers=BOB).json() == []
    # Carol was never given access
    assert client.get("/documents", headers=as_alice_vault(CAROL)).status_code == 403

    # add & edit, then delete
    client.put(f"/access/{g['id']}", json={"can_add": True}, headers=ALICE)
    assert client.patch(f"/documents/{doc_id}", json={"title": "Fridge"}, headers=as_alice_vault(BOB)).status_code == 200
    assert client.delete(f"/documents/{doc_id}", headers=as_alice_vault(BOB)).status_code == 403
    assert client.put(f"/access/{g['id']}", json={"can_add": True, "can_delete": True}, headers=BOB).status_code == 404
    client.put(f"/access/{g['id']}", json={"can_add": True, "can_delete": True}, headers=ALICE)
    # even full access can't remove anything for good: that stays with the owner
    assert client.delete(f"/documents/{doc_id}?forever=true", headers=as_alice_vault(BOB)).status_code == 403
    assert client.delete(f"/members/{mid}", headers=as_alice_vault(BOB)).status_code == 403
    assert client.delete("/trash", headers=as_alice_vault(BOB)).status_code == 403
    assert client.delete(f"/documents/{doc_id}", headers=as_alice_vault(BOB)).status_code == 204
    assert [d["id"] for d in client.get("/trash", headers=ALICE).json()] == [doc_id]

    # Bob leaves; access is gone
    assert client.delete(f"/access/{g['id']}", headers=BOB).status_code == 204
    assert client.get("/documents", headers=as_alice_vault(BOB)).status_code == 403


def test_search_finds_words_in_full_text_and_hindi_keywords():
    mid = _member(ALICE)
    r = client.post(
        "/documents",
        files={"files": ("k.png", b"\x89PNG khatauni", "image/png")},
        data={
            "document": json.dumps({**DOC, "title": "Land record", "category": "property", "full_text": "खतौनी ग्राम उरई खाता संख्या 112",
                                   "keywords": "land record, khatauni, खतौनी, Orai, उरई", "language": "Hindi"}),
            "member_id": mid,
        },
        headers=ALICE,
    )
    assert r.status_code == 201, r.text
    doc_id = r.json()["id"]
    _save(ALICE, mid)
    assert client.get("/documents/search", params={"q": "khatauni"}, headers=ALICE).json() == [doc_id]
    assert client.get("/documents/search", params={"q": "खाता 112"}, headers=ALICE).json() == [doc_id]
    assert client.get("/documents/search", params={"q": "ORAI"}, headers=ALICE).json() == [doc_id]
    assert client.get("/documents/search", params={"q": "khatauni"}, headers=BOB).json() == []
    summary = next(d for d in client.get("/documents", headers=ALICE).json() if d["id"] == doc_id)
    assert "खतौनी" in summary["keywords"]


def test_security_headers_are_on_every_response():
    r = client.get("/health")
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["X-Frame-Options"] == "DENY"
    assert "max-age" in r.headers["Strict-Transport-Security"]


def test_ai_routes_are_limited_per_person(monkeypatch):
    from app import ratelimit

    monkeypatch.setattr(ratelimit, "MAX_CALLS", 2)
    ratelimit._calls.clear()
    for _ in range(2):  # no family yet, so /ask answers without calling the AI
        assert client.post("/ask", json={"question": "hi"}, headers=ALICE).status_code != 429
    assert client.post("/ask", json={"question": "hi"}, headers=ALICE).status_code == 429
    # someone else is not affected
    assert client.post("/ask", json={"question": "hi"}, headers=BOB).status_code != 429
    ratelimit._calls.clear()


def test_oversized_upload_is_refused_without_reading_it_all(monkeypatch):
    from app import main

    monkeypatch.setattr(main, "MAX_BYTES", 10)
    r = client.post("/documents/extract", files={"files": ("big.png", b"\x89PNG" + b"x" * 50, "image/png")}, headers=ALICE)
    assert r.status_code == 413


def test_files_and_private_text_are_encrypted_at_rest(fake_supabase):
    tables, objects = fake_supabase
    mid = _member(ALICE)
    doc_id = _save(ALICE, mid)

    # what Supabase holds is scrambled: no file bytes, no summary or full text
    (stored,) = [v for k, v in objects.items() if doc_id in k]
    assert stored.startswith(b"CKE1") and b"PNG fake" not in stored
    row = tables["documents"][doc_id]["data"]
    assert "full_text" not in row and "summary" not in row and "warranty card" not in json.dumps(row)
    # title and dates stay readable, for lists and reminder emails
    assert tables["documents"][doc_id]["title"] == "Refrigerator warranty"

    # the owner gets everything back as normal
    assert client.get(f"/documents/{doc_id}", headers=ALICE).json()["full_text"] == "warranty card"
    assert client.get(f"/documents/{doc_id}/file", headers=ALICE).content == b"\x89PNG fake"
    assert client.get("/documents/search", params={"q": "warranty card"}, headers=ALICE).json() == [doc_id]
    # editing keeps it sealed
    client.patch(f"/documents/{doc_id}", json={"summary": "Secret note"}, headers=ALICE)
    assert "Secret note" not in json.dumps(tables["documents"][doc_id]["data"])
    assert client.get(f"/documents/{doc_id}", headers=ALICE).json()["summary"] == "Secret note"


def test_a_sealed_file_only_opens_for_its_own_user_and_place():
    from cryptography.exceptions import InvalidTag

    from app import crypto

    blob = crypto.seal("alice", "alice/doc1.pdf", b"secret")
    assert crypto.open_("alice", "alice/doc1.pdf", blob) == b"secret"
    for owner, where in [("bob", "alice/doc1.pdf"), ("alice", "alice/doc2.pdf")]:
        with pytest.raises(InvalidTag):
            crypto.open_(owner, where, blob)
    tampered = blob[:-1] + bytes([blob[-1] ^ 1])
    with pytest.raises(InvalidTag):
        crypto.open_("alice", "alice/doc1.pdf", tampered)


def test_older_unencrypted_documents_still_open_and_get_encrypted(fake_supabase, monkeypatch):
    tables, objects = fake_supabase
    monkeypatch.setattr(get_settings(), "encryption_key", "")
    mid = _member(ALICE)
    doc_id = _save(ALICE, mid)
    (path,) = [k for k in objects if doc_id in k]
    assert objects[path] == b"\x89PNG fake"  # stored plain, like before this change

    monkeypatch.setattr(get_settings(), "encryption_key", base64.b64encode(b"k" * 32).decode())
    assert client.get(f"/documents/{doc_id}", headers=ALICE).json()["full_text"] == "warranty card"
    assert client.get(f"/documents/{doc_id}/file", headers=ALICE).content == b"\x89PNG fake"
    # opened once, and now both are encrypted in storage
    assert objects[path].startswith(b"CKE1")
    assert "warranty card" not in json.dumps(tables["documents"][doc_id]["data"])
    assert client.get(f"/documents/{doc_id}/file", headers=ALICE).content == b"\x89PNG fake"


def test_question_history_and_photo_are_encrypted(fake_supabase, monkeypatch):
    _, objects = fake_supabase
    store.add_history("alice", "Where is the FD receipt?", "In the locker.", [])
    assert b"locker" not in objects["alice/history.json"]
    assert store.read_history("alice")[0]["answer"] == "In the locker."


MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 40
JPG = b"\xff\xd8\xff\xe0 photo"


def test_photos_and_videos_attach_encrypted_and_follow_the_document(fake_supabase):
    tables, objects = fake_supabase
    mid = _member(ALICE)
    doc_id = _save(ALICE, mid)
    r = client.post(
        f"/documents/{doc_id}/media",
        files=[("files", ("a.jpg", JPG, "image/jpeg")), ("files", ("clip.mp4", MP4, "video/mp4"))],
        headers=ALICE,
    )
    assert r.status_code == 201, r.text
    media = r.json()["media"]
    assert [m["kind"] for m in media] == ["image", "video"] and media[1]["mime_type"] == "video/mp4"

    # stored encrypted, served back as the original
    stored = [v for k, v in objects.items() if "/media/" in k]
    assert len(stored) == 2 and all(v.startswith(b"CKE1") for v in stored)
    got = client.get(f"/documents/{doc_id}/media/{media[1]['id']}", headers=ALICE)
    assert got.content == MP4 and got.headers["content-type"] == "video/mp4"
    # lists know about it too
    assert len(client.get("/documents", headers=ALICE).json()[0]["media"]) == 2

    # someone else can't see it
    assert client.get(f"/documents/{doc_id}/media/{media[0]['id']}", headers=BOB).status_code == 404
    # only photos and videos
    bad = client.post(f"/documents/{doc_id}/media", files={"files": ("x.exe", b"MZ\x90\x00", "application/octet-stream")}, headers=ALICE)
    assert bad.status_code == 415

    # remove one, then deleting the document for good removes the rest
    left = client.delete(f"/documents/{doc_id}/media/{media[0]['id']}", headers=ALICE).json()["media"]
    assert [m["id"] for m in left] == [media[1]["id"]]
    assert client.delete(f"/documents/{doc_id}?forever=true", headers=ALICE).status_code == 204
    assert not [k for k in objects if "/media/" in k]


def test_media_limit_per_document():
    from app import store

    mid = _member(ALICE)
    doc_id = _save(ALICE, mid)
    files = [("files", (f"{i}.jpg", JPG, "image/jpeg")) for i in range(store.MAX_MEDIA + 1)]
    assert client.post(f"/documents/{doc_id}/media", files=files, headers=ALICE).status_code == 413


def test_owner_sees_what_family_members_did(fake_supabase):
    _, objects = fake_supabase
    mid = _member(ALICE, "Alice Rao", "self")
    doc_id = _save(ALICE, mid)
    g = client.post("/access", json={"email": "bob@example.com", "can_add": True}, headers=ALICE).json()
    in_alice = {**BOB, "X-Vault": "alice"}

    client.get(f"/documents/{doc_id}", headers=in_alice)
    client.get(f"/documents/{doc_id}", headers=in_alice)  # again soon: logged once
    client.patch(f"/documents/{doc_id}", json={"title": "Fridge bill"}, headers=in_alice)
    client.get("/documents", headers=in_alice)  # just the list: not logged
    client.get(f"/documents/{doc_id}", headers=ALICE)  # the owner's own use: not logged

    log = client.get("/activity", headers=ALICE).json()
    assert [(e["by"], e["action"], e["title"]) for e in log] == [
        ("bob@example.com", "edited", "Fridge bill"),
        ("bob@example.com", "opened", "Fridge bill"),
    ]
    # kept encrypted, and only the owner reads it
    assert b"bob@example.com" not in objects["alice/activity.json"]
    assert client.get("/activity", headers=BOB).json() == []
    assert g["email"] == "bob@example.com"


def test_delete_my_account_removes_everything(fake_supabase):
    tables, objects = fake_supabase
    mid = _member(ALICE, "Alice Rao", "self")
    doc_id = _save(ALICE, mid)
    client.post(f"/documents/{doc_id}/media", files={"files": ("a.jpg", JPG, "image/jpeg")}, headers=ALICE)
    store.add_history("alice", "q", "a", [])
    client.post("/access", json={"email": "bob@example.com"}, headers=ALICE)
    bob_doc = _save(BOB, _member(BOB, "Bob", "self"))

    code = _delete_code(ALICE)
    assert client.request("DELETE", "/me", json={"confirm": "nope", "code": code}, headers=ALICE).status_code == 422
    assert client.request("DELETE", "/me", json={"confirm": "DELETE", "code": code}, headers=ALICE).status_code == 204

    assert not [k for k in objects if k.startswith("alice/")]
    assert not [r for r in tables["documents"].values() if r["owner_id"] == "alice"]
    assert not [r for r in tables["members"].values() if r["owner_id"] == "alice"]
    assert client.get("/access", headers=BOB).json()["received"] == []
    # nobody else is touched
    assert [d["id"] for d in client.get("/documents", headers=BOB).json()] == [bob_doc]


def _delete_code(headers) -> str:
    """Ask for the email code and catch it on its way out."""
    from app import mail

    sent: list[tuple[str, str]] = []
    mp = pytest.MonkeyPatch()
    mp.setattr(mail, "send", lambda to, subject, body: sent.append((to, subject)))
    try:
        r = client.post("/me/delete-code", headers=headers)
    finally:
        mp.undo()
    assert r.status_code == 200, r.text
    return sent[-1][1].split()[0]


def test_deleting_an_account_needs_the_emailed_code(monkeypatch):
    from app import mail

    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(mail, "send", lambda to, subject, body: sent.append((to, subject)))
    _member(ALICE, "Alice Rao", "self")

    # no code yet, or a wrong one: nothing is deleted
    assert client.request("DELETE", "/me", json={"confirm": "DELETE", "code": "123456"}, headers=ALICE).status_code == 403
    r = client.post("/me/delete-code", headers=ALICE)
    assert r.json()["sent_to"] == "al***@example.com"
    assert sent[0][0] == "alice@example.com"  # only ever to the account's own address
    code = sent[0][1].split()[0]
    assert len(code) == 6 and code.isdigit()
    # asking again right away is refused
    assert client.post("/me/delete-code", headers=ALICE).status_code == 429

    wrong = "000000" if code != "000000" else "111111"
    r = client.request("DELETE", "/me", json={"confirm": "DELETE", "code": wrong}, headers=ALICE)
    assert r.status_code == 403 and "4 tries left" in r.json()["detail"]
    # Bob can't use Alice's code
    assert client.request("DELETE", "/me", json={"confirm": "DELETE", "code": code}, headers=BOB).status_code == 403
    assert client.get("/members", headers=ALICE).json() != []

    assert client.request("DELETE", "/me", json={"confirm": "DELETE", "code": code}, headers=ALICE).status_code == 204
    assert client.get("/members", headers=ALICE).json() == []


def test_delete_code_is_locked_after_five_wrong_tries(monkeypatch):
    from app import mail

    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(mail, "send", lambda to, subject, body: sent.append((to, subject)))
    client.post("/me/delete-code", headers=ALICE)
    code = sent[0][1].split()[0]
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        client.request("DELETE", "/me", json={"confirm": "DELETE", "code": wrong}, headers=ALICE)
    r = client.request("DELETE", "/me", json={"confirm": "DELETE", "code": code}, headers=ALICE)
    assert r.status_code == 403 and "new code" in r.json()["detail"]


def test_delete_code_without_mail_set_up_says_so(monkeypatch):
    monkeypatch.setattr(get_settings(), "mail_url", "")
    assert client.post("/me/delete-code", headers=ALICE).status_code == 503


def test_lists_are_compressed_but_files_are_not():
    mid = _member(ALICE)
    for _ in range(4):
        doc_id = _save(ALICE, mid)
    gz = {**ALICE, "Accept-Encoding": "gzip"}
    assert client.get("/documents", headers=gz).headers.get("content-encoding") == "gzip"
    f = client.get(f"/documents/{doc_id}/file", headers=gz)
    assert "content-encoding" not in f.headers and f.content == b"\x89PNG fake"
    assert client.get("/documents/nope/file", headers=ALICE).status_code == 404


def test_photo_thumbnails_are_small_kept_encrypted_and_deleted(fake_supabase):
    import io

    from PIL import Image

    _, objects = fake_supabase
    big = io.BytesIO()
    Image.effect_noise((2000, 1500), 80).convert("RGB").save(big, "JPEG", quality=95)
    mid = _member(ALICE)
    r = client.post(
        "/documents",
        files={"files": ("p.jpg", big.getvalue(), "image/jpeg")},
        data={"document": json.dumps(DOC), "member_id": mid},
        headers=ALICE,
    )
    doc_id = r.json()["id"]

    t = client.get(f"/documents/{doc_id}/file", params={"thumb": "true"}, headers=ALICE)
    assert t.headers["content-type"] == "image/jpeg" and len(t.content) < len(big.getvalue()) / 10
    assert max(Image.open(io.BytesIO(t.content)).size) <= 240
    key = next(k for k in objects if k.endswith(f"{doc_id}/thumb.jpg"))
    assert not objects[key].startswith(b"\xff\xd8")  # stored encrypted
    assert client.get(f"/documents/{doc_id}/file", params={"thumb": "true"}, headers=ALICE).content == t.content
    assert client.get(f"/documents/{doc_id}/file", params={"thumb": "true"}, headers=BOB).status_code == 404
    # the full file is unchanged
    assert client.get(f"/documents/{doc_id}/file", headers=ALICE).content == big.getvalue()

    client.delete(f"/documents/{doc_id}", params={"forever": "true"}, headers=ALICE)
    assert key not in objects


def test_thumbnail_falls_back_to_the_original_when_unreadable():
    doc_id = _save(ALICE, _member(ALICE))  # "\x89PNG fake" isn't a real picture
    assert client.get(f"/documents/{doc_id}/file", params={"thumb": "true"}, headers=ALICE).content == b"\x89PNG fake"
