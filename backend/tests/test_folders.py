"""Your own folders: make, rename, delete, and move documents into them."""

import io
import zipfile

from test_api import ALICE, BOB, _member, _save, client, fake_supabase  # noqa: F401  (fixture)


def _folder(name, headers=ALICE):
    r = client.post("/folders", json={"name": name}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_make_rename_and_list_folders():
    fid = _folder("  Papa's   pension ")
    assert [f["name"] for f in client.get("/folders", headers=ALICE).json()] == ["Papa's pension"]
    r = client.put(f"/folders/{fid}", json={"name": "Pension"}, headers=ALICE)
    assert r.status_code == 200 and r.json()["name"] == "Pension"
    assert client.get("/folders", headers=BOB).json() == []  # only yours


def test_folder_names_must_be_new_and_short():
    _folder("Flat")
    assert client.post("/folders", json={"name": "flat"}, headers=ALICE).status_code == 422
    assert client.post("/folders", json={"name": "   "}, headers=ALICE).status_code == 422
    assert client.post("/folders", json={"name": "x" * 41}, headers=ALICE).status_code == 422


def test_move_a_document_into_a_folder_and_out_again():
    doc = _save(ALICE, _member(ALICE))
    fid = _folder("Flat purchase")
    r = client.patch(f"/documents/{doc}", json={"folder": fid}, headers=ALICE)
    assert r.status_code == 200 and r.json()["folder"] == fid
    listed = next(d for d in client.get("/documents", headers=ALICE).json() if d["id"] == doc)
    assert listed["folder"] == fid
    assert client.patch(f"/documents/{doc}", json={"folder": ""}, headers=ALICE).json()["folder"] is None


def test_cannot_move_into_a_folder_that_is_not_yours():
    doc = _save(ALICE, _member(ALICE))
    bobs = _folder("Bob's", headers=BOB)
    assert client.patch(f"/documents/{doc}", json={"folder": bobs}, headers=ALICE).status_code == 422
    assert client.patch(f"/documents/{doc}", json={"folder": "nope"}, headers=ALICE).status_code == 422


def test_deleting_a_folder_keeps_its_documents():
    doc = _save(ALICE, _member(ALICE))
    fid = _folder("Old")
    client.patch(f"/documents/{doc}", json={"folder": fid}, headers=ALICE)
    assert client.delete(f"/folders/{fid}", headers=ALICE).status_code == 204
    assert client.get("/folders", headers=ALICE).json() == []
    d = client.get(f"/documents/{doc}", headers=ALICE).json()
    assert d["folder"] is None and d["title"]
    assert client.delete(f"/folders/{fid}", headers=ALICE).status_code == 404


def test_folder_list_is_stored_encrypted(fake_supabase):
    _, files = fake_supabase
    _folder("Secret court case")
    stored = next(v for k, v in files.items() if k.endswith("folders.json"))
    assert b"Secret court case" not in stored


def test_export_uses_the_folder_name():
    doc = _save(ALICE, _member(ALICE))
    fid = _folder("Flat purchase")
    client.patch(f"/documents/{doc}", json={"folder": fid}, headers=ALICE)
    z = zipfile.ZipFile(io.BytesIO(client.get("/export", headers=ALICE).content))
    assert any(n.startswith("Flat purchase/") for n in z.namelist())


def test_view_only_family_member_cannot_make_folders():
    client.post("/access", json={"email": "bob@example.com"}, headers=ALICE)
    vault = {**BOB, "X-Vault": "alice"}
    assert client.get("/folders", headers=vault).status_code == 200
    assert client.post("/folders", json={"name": "Mine"}, headers=vault).status_code == 403


def test_a_note_typed_while_uploading_is_saved_with_the_document(fake_supabase):
    import json

    from test_api import DOC

    tables, _ = fake_supabase
    m = _member(ALICE)
    r = client.post(
        "/documents",
        files={"files": ("w.png", b"\x89PNG fake", "image/png")},
        data={"document": json.dumps(DOC), "member_id": m, "note": "  Original in the blue file  "},
        headers=ALICE,
    )
    assert r.status_code == 201, r.text
    doc = r.json()["id"]
    assert r.json()["note"] == "Original in the blue file"
    assert "blue file" not in str(tables["documents"][doc]["data"])  # stored encrypted
    too_long = client.post(
        "/documents",
        files={"files": ("x.png", b"\x89PNG other", "image/png")},
        data={"document": json.dumps(DOC), "member_id": m, "note": "x" * 301},
        headers=ALICE,
    )
    assert too_long.status_code == 422
