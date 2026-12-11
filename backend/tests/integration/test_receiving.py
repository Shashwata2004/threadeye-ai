"""M1 acceptance (backend side): register a delivery with 5 rolls and print their QR labels."""

from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.conftest import login
from tests.integration.test_live_inspection import _start
from threadeye.db.models import AuditLog, Blob, Roll, Setting
from threadeye.db.session import get_sessionmaker
from threadeye.services import datasets, roll_uploads

pytestmark = pytest.mark.integration


def refs(client: TestClient) -> tuple[str, str]:
    supplier = client.get("/api/v1/suppliers").json()[0]["id"]
    buyer = client.get("/api/v1/buyers").json()[0]["id"]
    return supplier, buyer


def new_lot(client: TestClient, challan: str = "CH-2026-0042", rolls: int = 5) -> dict:  # type: ignore[type-arg]
    supplier, buyer = refs(client)
    r = client.post(
        "/api/v1/lots",
        json={
            "challan_no": challan,
            "supplier_id": supplier,
            "buyer_id": buyer,
            "fabric_type": "Cotton twill 3/1",
            "colour": "Navy",
            "received_at": "2026-10-04",
            "declared_rolls": rolls,
        },
    )
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


ROLLS = [
    {"mill_roll_no": f"R{i:02d}", "declared_length_yd": 100 + i, "declared_width_in": 58, "dye_lot": "DL7"}
    for i in range(1, 6)
]


def test_register_a_five_roll_lot_and_print_labels(client: TestClient) -> None:
    login(client, "store")
    lot = new_lot(client)
    assert lot["rule_profile"]["name"] == "Default 4-point"
    assert lot["sampling_pct"] == 10.0
    assert lot["is_sample_data"] is True  # fictional mill and buyer propagate the flag
    assert lot["status"] == "registered"

    r = client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": ROLLS})
    assert r.status_code == 201, r.text
    rolls = r.json()
    codes = [x["roll_code"] for x in rolls]
    assert len(set(codes)) == 5 and all(c.startswith("TE-") and len(c) == 9 for c in codes)
    assert client.get(f"/api/v1/lots/{lot['id']}").json()["rolls_registered"] == 5

    s = client.get(f"/api/v1/lots/{lot['id']}/sampling-suggestion").json()
    assert (s["total_rolls"], s["suggested_count"], s["registered_rolls"]) == (5, 1, 5)

    pdf = client.get(f"/api/v1/lots/{lot['id']}/labels.pdf")
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF-")
    assert pdf.content.count(b"/Type /Page\n") == 5 or pdf.content.count(b"/Type /Page") >= 5
    one = client.get(f"/api/v1/rolls/{rolls[0]['id']}/label.pdf")
    assert one.status_code == 200 and one.content.startswith(b"%PDF-")

    found = client.get(f"/api/v1/rolls/by-code/{codes[2].lower()}")
    assert found.status_code == 200 and found.json()["mill_roll_no"] == "R03"

    with get_sessionmaker()() as db:
        printed = db.scalars(select(Roll.label_printed_at).where(Roll.lot_id == lot["id"])).all()
        actions = set(db.scalars(select(AuditLog.action)).all())
    assert all(printed)
    assert {"lot.create", "rolls.create", "labels.print"} <= actions


def test_receiving_rejects_duplicates_and_bad_references(client: TestClient) -> None:
    login(client, "store")
    lot = new_lot(client, "CH-DUP")
    supplier, buyer = refs(client)
    again = client.post(
        "/api/v1/lots",
        json={
            "challan_no": "CH-DUP",
            "supplier_id": supplier,
            "buyer_id": buyer,
            "fabric_type": "x",
            "received_at": "2026-10-04",
            "declared_rolls": 1,
        },
    )
    assert again.status_code == 409
    bad = client.post(
        "/api/v1/lots",
        json={
            "challan_no": "CH-X",
            "supplier_id": buyer,
            "buyer_id": buyer,
            "fabric_type": "x",
            "received_at": "2026-10-04",
            "declared_rolls": 1,
        },
    )
    assert bad.status_code == 422
    assert client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": ROLLS[:2]}).status_code == 201
    assert client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": ROLLS[1:3]}).status_code == 409
    twice = [ROLLS[3], ROLLS[3]]
    assert client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": twice}).status_code == 409
    assert client.get(f"/api/v1/lots/{lot['id']}/labels.pdf").status_code == 200


def test_lot_can_register_a_new_mill_from_typed_name(client: TestClient) -> None:
    login(client, "store")
    _, buyer = refs(client)
    body = {
        "challan_no": "CH-TYPED-MILL-1",
        "supplier_name": "  New Fabric Mill Ltd  ",
        "buyer_id": buyer,
        "fabric_type": "Cotton twill",
        "received_at": "2026-10-04",
        "declared_rolls": 2,
    }

    created = client.post("/api/v1/lots", json=body)
    assert created.status_code == 201, created.text
    lot = created.json()
    assert lot["supplier"]["name"] == "New Fabric Mill Ltd"
    assert lot["supplier"]["is_sample_data"] is False

    body["challan_no"] = "CH-TYPED-MILL-2"
    body["supplier_name"] = "new fabric mill ltd"
    reused = client.post("/api/v1/lots", json=body)
    assert reused.status_code == 201, reused.text
    assert reused.json()["supplier"]["id"] == lot["supplier"]["id"]
    assert sum(s["name"].lower() == "new fabric mill ltd" for s in client.get("/api/v1/suppliers").json()) == 1


def test_lot_requires_exactly_one_mill_selection_or_name(client: TestClient) -> None:
    login(client, "store")
    supplier, buyer = refs(client)
    body = {
        "challan_no": "CH-MILL-CHOICE",
        "buyer_id": buyer,
        "fabric_type": "Cotton twill",
        "received_at": "2026-10-04",
        "declared_rolls": 1,
    }
    assert client.post("/api/v1/lots", json=body).status_code == 422
    assert (
        client.post("/api/v1/lots", json={**body, "supplier_id": supplier, "supplier_name": "Another Mill"}).status_code
        == 422
    )


def test_labels_need_rolls_and_permissions(client: TestClient) -> None:
    login(client, "store")
    lot = new_lot(client, "CH-EMPTY", rolls=3)
    assert client.get(f"/api/v1/lots/{lot['id']}/labels.pdf").status_code == 409
    login(client, "inspector")
    assert client.get("/api/v1/lots").status_code == 200  # read
    assert client.get(f"/api/v1/lots/{lot['id']}/labels.pdf").status_code == 403
    supplier, buyer = refs(client)
    r = client.post(
        "/api/v1/lots",
        json={
            "challan_no": "CH-NO",
            "supplier_id": supplier,
            "buyer_id": buyer,
            "fabric_type": "x",
            "received_at": "2026-10-04",
            "declared_rolls": 1,
        },
    )
    assert r.status_code == 403


def test_master_data_endpoints(client: TestClient) -> None:
    login(client, "merchandiser")
    suppliers = client.get("/api/v1/suppliers").json()
    assert any("fictional" in s["name"] for s in suppliers)
    common = {s["name"]: s for s in suppliers}
    assert common["Envoy Textiles Limited"]["country"] == "Bangladesh"
    assert common["Hengli Textile"]["country"] == "China"
    assert common["Envoy Textiles Limited"]["is_sample_data"] is False
    r = client.post("/api/v1/suppliers", json={"name": "Real Mill Ltd", "country": "China"})
    assert r.status_code == 201 and r.json()["is_sample_data"] is False
    assert client.post("/api/v1/suppliers", json={"name": "real mill ltd"}).status_code == 409
    assert [m["code"] for m in client.get("/api/v1/machines").json()] == ["M-01"]
    names = {p["name"] for p in client.get("/api/v1/rule-profiles").json()}
    assert {"Default 4-point", "Simulator parity"} <= names


@pytest.mark.parametrize("deleting_user", ["store", "admin"])
def test_roll_video_batch_and_challan_deletion(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, deleting_user: str
) -> None:
    monkeypatch.setattr(datasets, "upload_root", lambda: tmp_path)
    monkeypatch.setattr(roll_uploads, "probe", lambda _: None)
    monkeypatch.setattr(roll_uploads, "write_track", lambda *_: None)
    login(client, "store")
    lot = new_lot(client, "CH-VIDEO-BATCH", rolls=2)
    url = f"/api/v1/lots/{lot['id']}"
    user = client.get("/api/v1/auth/me").json()["id"]
    batch = []
    for details in ROLLS[:2]:
        upload_id = uuid.uuid4()
        stage = tmp_path / ".staging" / uuid.UUID(user).hex / uuid.UUID(lot["id"]).hex / upload_id.hex
        stage.mkdir(parents=True)
        (stage / "roll_video.mp4").write_bytes(b"staged MP4")
        batch.append({**details, "upload_id": str(upload_id)})

    assert (
        client.post(url + "/roll-videos", json={"rolls": [batch[0], {**batch[1], "mill_roll_no": " "}]}).status_code
        == 422
    )
    assert client.post(url + "/rolls", json={"rolls": ROLLS[:3]}).status_code == 409
    assert client.get(url).json()["rolls_registered"] == 0
    created = client.post(url + "/roll-videos", json={"rolls": batch})
    assert created.status_code == 201, created.text
    rolls = created.json()
    assert [item["id"] for item in rolls] == [item["upload_id"] for item in batch]
    assert client.post(url + "/roll-videos", json={"rolls": batch}).json() == rolls
    paths = [tmp_path / datasets.upload_dataset_id(uuid.UUID(item["id"])) for item in rolls]
    assert all((path / "roll_video.mp4").is_file() for path in paths)
    original_dataset = paths[0].name
    remapped_dataset = datasets.upload_dataset_id(uuid.uuid4())
    with get_sessionmaker().begin() as db:
        registry = db.get(Setting, datasets.upload_registry_key(uuid.UUID(rolls[0]["id"])))
        assert registry is not None
        registry.value = {**registry.value, "dataset": remapped_dataset}
        for dataset in (original_dataset, remapped_dataset):
            db.add(Blob(key=f"datasets/{dataset}/video-parts/000", data=b"video", size=5, sha256="0" * 64))
    edit = client.patch(f"/api/v1/rolls/{rolls[0]['id']}", json={**ROLLS[0], "mill_roll_no": "REVISED"})
    assert edit.status_code == 200
    assert edit.json()["roll_code"] == rolls[0]["roll_code"]
    suggestions = client.get("/api/v1/receiving/suggestions").json()
    assert "REVISED" in suggestions["mill_roll_no"]

    protected = new_lot(client, "CH-HISTORY", rolls=1)
    protected_roll = client.post(f"/api/v1/lots/{protected['id']}/rolls", json={"rolls": ROLLS[:1]}).json()[0]
    _start(client, protected_roll["roll_code"])
    login(client, "supervisor")
    assert client.delete(url).status_code == 403
    login(client, deleting_user)
    protected_url = f"/api/v1/lots/{protected['id']}"
    assert client.delete(protected_url).status_code == 409
    assert client.get(protected_url).status_code == 200
    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == 404
    assert all(not path.exists() for path in paths)
    assert all(client.get(f"/api/v1/rolls/{item['id']}").status_code == 404 for item in rolls)
    with get_sessionmaker()() as db:
        assert db.get(Blob, f"datasets/{original_dataset}/video-parts/000") is None
        assert db.get(Blob, f"datasets/{remapped_dataset}/video-parts/000") is None
        assert db.get(Setting, datasets.upload_registry_key(uuid.UUID(rolls[0]["id"]))) is None
