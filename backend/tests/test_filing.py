"""Auto-filing rules, and photos + PDFs joined into one document."""

import io
import json

from PIL import Image

from app import main
from test_api import ALICE, DOC, FakeAI, _member, client, fake_supabase  # noqa: F401  (fixture)


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 60), "white").save(buf, format="PNG")
    return buf.getvalue()


def _pdf(pages: int) -> bytes:
    ims = [Image.new("RGB", (40, 60), "white") for _ in range(pages)]
    buf = io.BytesIO()
    ims[0].save(buf, format="PDF", save_all=True, append_images=ims[1:])
    return buf.getvalue()


def _folder(name):
    return client.post("/folders", json={"name": name}, headers=ALICE).json()["id"]


class RuleAI(FakeAI):
    """Picks the first filing rule it is shown, like a document that fits it."""

    def extract(self, data, mime_type, rules=None):
        doc = super().extract(data, mime_type, rules)
        return doc.model_copy(update={"folder_rule": f"rule:{rules[0]['id']}" if rules else None})


# ---------- one document from photos and PDFs ----------


def test_photos_and_pdfs_join_into_one_document(fake_supabase):
    tables, _ = fake_supabase
    m = _member(ALICE)
    files = [
        ("files", ("a.png", _png(), "image/png")),
        ("files", ("b.pdf", _pdf(3), "application/pdf")),
        ("files", ("c.png", _png(), "image/png")),
    ]
    r = client.post("/documents", files=files, data={"document": json.dumps(DOC), "member_id": m}, headers=ALICE)
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["mime_type"] == "application/pdf" and d["pages"] == 5


def test_a_broken_pdf_is_refused_when_joining():
    m = _member(ALICE)
    files = [("files", ("a.png", _png(), "image/png")), ("files", ("b.pdf", b"%PDF-1.4 broken", "application/pdf"))]
    r = client.post("/documents", files=files, data={"document": json.dumps(DOC), "member_id": m}, headers=ALICE)
    assert r.status_code == 415


# ---------- rules ----------


def test_set_list_and_remove_a_rule():
    fid = _folder("Loan Documents")
    r = client.post("/filing-rules", json={"folder_id": fid, "what": "Loan papers, NOCs"}, headers=ALICE)
    assert r.status_code == 201
    rid = r.json()["id"]
    assert [x["what"] for x in client.get("/filing-rules", headers=ALICE).json()] == ["Loan papers, NOCs"]
    assert client.delete(f"/filing-rules/{rid}", headers=ALICE).status_code == 204
    assert client.get("/filing-rules", headers=ALICE).json() == []
    assert client.post("/filing-rules", json={"folder_id": "nope", "what": "x"}, headers=ALICE).status_code == 422


def test_a_matching_upload_is_filed_in_the_rules_folder(monkeypatch):
    ai = RuleAI()
    monkeypatch.setattr(main, "get_provider", lambda: ai)
    fid = _folder("Loan Documents")
    client.post("/filing-rules", json={"folder_id": fid, "what": "Loan papers, NOCs"}, headers=ALICE)
    m = _member(ALICE)
    r = client.post("/documents/extract", files={"files": ("n.png", _png(), "image/png")}, headers=ALICE)
    assert r.status_code == 200, r.text
    out = r.json()
    assert ai.rules[0]["folder"] == "Loan Documents" and ai.rules[0]["what"] == "Loan papers, NOCs"
    assert out["folder"] == fid and out["folder_name"] == "Loan Documents"
    saved = client.post(
        "/documents",
        files={"files": ("n.png", _png(), "image/png")},
        data={"document": json.dumps({k: v for k, v in out.items() if k in DOC}), "member_id": m, "folder": out["folder"]},
        headers=ALICE,
    ).json()
    assert saved["folder"] == fid


def test_no_rules_means_no_folder(monkeypatch):
    ai = RuleAI()
    monkeypatch.setattr(main, "get_provider", lambda: ai)
    _member(ALICE)
    out = client.post("/documents/extract", files={"files": ("n.png", _png(), "image/png")}, headers=ALICE).json()
    assert out["folder"] is None and ai.rules == []


def test_deleting_a_folder_drops_its_rules():
    fid = _folder("Old loans")
    client.post("/filing-rules", json={"folder_id": fid, "what": "Loan papers"}, headers=ALICE)
    client.delete(f"/folders/{fid}", headers=ALICE)
    assert client.get("/filing-rules", headers=ALICE).json() == []


def test_telling_the_chat_sets_a_rule_and_makes_the_folder(monkeypatch):
    from app.ai.schemas import Answer, FilingRuleAsk

    class ChatAI(FakeAI):
        def answer(self, question, context, previous="", language="en"):
            self.context = context
            return Answer(answer="", filing_rule=FilingRuleAsk(folder="Loan Documents", what="Loan papers and NOCs"))

    ai = ChatAI()
    monkeypatch.setattr(main, "get_provider", lambda: ai)
    _member(ALICE)
    r = client.post("/ask", json={"question": "jo bhi loan ka upload karu woh Loan Documents folder me jaye"}, headers=ALICE)
    assert r.status_code == 200, r.text
    assert r.json()["rule_saved"] is True and "Loan Documents" in r.json()["answer"]
    folders = client.get("/folders", headers=ALICE).json()
    assert [f["name"] for f in folders] == ["Loan Documents"]
    rules = client.get("/filing-rules", headers=ALICE).json()
    assert rules[0]["folder_id"] == folders[0]["id"] and rules[0]["what"] == "Loan papers and NOCs"
    # a second time uses the same folder, and the AI sees the folder names
    client.post("/ask", json={"question": "NOC bhi wahi daalo"}, headers=ALICE)
    assert len(client.get("/folders", headers=ALICE).json()) == 1
    assert '"Loan Documents"' in ai.context


def test_rules_file_is_encrypted(fake_supabase):
    _, files = fake_supabase
    fid = _folder("Loan Documents")
    client.post("/filing-rules", json={"folder_id": fid, "what": "Secret loan papers"}, headers=ALICE)
    stored = next(v for k, v in files.items() if k.endswith("filing-rules.json"))
    assert b"Secret loan papers" not in stored
