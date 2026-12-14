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
from threadeye.services import datasets, receiving, roll_uploads

pytestmark = pytest.mark.integration


def refs(client: TestClient) -> tuple[str, str]:
    supplier = client.get("/api/v1/suppliers").json()[0]["id"]
    buyer = client.get("/api/v1/buyers").json()[0]["id"]
    return supplier, buyer


def new_lot(
    client: TestClient, challan: str = "CH-2026-0042", rolls: int = 5, *, supplier_id: str | None = None
) -> dict:  # type: ignore[type-arg]
    supplier, buyer = refs(client)
    r = client.post(
        "/api/v1/lots",
        json={
            "challan_no": challan,
            "supplier_id": supplier_id or supplier,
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
    assert lot["sampling_pct"] == 100.0
    assert lot["is_sample_data"] is True  # fictional mill and buyer propagate the flag
    assert lot["status"] == "registered"

    r = client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": ROLLS})
    assert r.status_code == 201, r.text
    rolls = r.json()
    codes = [x["roll_code"] for x in rolls]
    assert len(set(codes)) == 5
    for code, roll in zip(codes, ROLLS, strict=True):
        assert code.startswith("DTL-")
        assert f"-{roll['mill_roll_no']}-20261004-" in code
        assert code.rsplit("-", 1)[1].isdigit()
    assert client.get(f"/api/v1/lots/{lot['id']}").json()["rolls_registered"] == 5

    s = client.get(f"/api/v1/lots/{lot['id']}/sampling-suggestion").json()
    assert (s["total_rolls"], s["suggested_count"], s["registered_rolls"]) == (5, 5, 5)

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


def test_readable_roll_codes_with_long_numbers_are_unique_and_usable(client: TestClient) -> None:
    login(client, "store")
    mills = client.get("/api/v1/suppliers").json()
    mill = next(item for item in mills if item["name"] == "Sample Mill B, Narayanganj (fictional)")
    number = "রোল-" + "ABC123" * 10
    expected_roll_token = number.upper()
    codes = []
    for challan in ("CH-LONG-CODE-A", "CH-LONG-CODE-B"):
        lot = new_lot(client, challan, rolls=1, supplier_id=mill["id"])
        result = client.post(
            f"/api/v1/lots/{lot['id']}/rolls",
            json={
                "rolls": [
                    {
                        **ROLLS[0],
                        "mill_roll_no": number,
                    }
                ]
            },
        )
        assert result.status_code == 201, result.text
        (roll,) = result.json()
        code = roll["roll_code"]
        assert code.startswith(f"SMBN-{expected_roll_token}-20261004-")
        assert len(code) > 64
        (searched,) = client.get("/api/v1/rolls", params={"code": code.lower()}).json()
        assert searched["id"] == roll["id"]
        labels = client.get(f"/api/v1/rolls/{roll['id']}/label.pdf")
        assert labels.status_code == 200 and labels.content.startswith(b"%PDF-")
        assert "filename*=UTF-8''" in labels.headers["Content-Disposition"]
        codes.append(code)
    assert codes[0] != codes[1]
    assert _start(client, codes[0])["roll"]["roll_code"] == codes[0]


def test_old_label_and_current_roll_code_resolve_to_the_same_roll(client: TestClient) -> None:
    login(client, "store")
    lot = new_lot(client, rolls=1)
    (original,) = client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": ROLLS[:1]}).json()
    serial = original["roll_code"].rsplit("-", 1)[1]
    old_code = f"DBLTEXTI-CH-2026-0042-{serial}"
    with get_sessionmaker().begin() as db:
        roll = db.get(Roll, uuid.UUID(original["id"]))
        assert roll is not None
        roll.roll_code = old_code
        db.flush()
        assert receiving.backfill_roll_codes(db) == [(old_code, original["roll_code"])]
    for code in [old_code, original["roll_code"]]:
        found = client.get(f"/api/v1/rolls/by-code/{code.lower()}").json()
        assert found["id"] == original["id"] and found["roll_code"] == original["roll_code"]
    (found,) = client.get("/api/v1/rolls", params={"code": "DBLTEXTI-CH-2026"}).json()
    assert found["id"] == original["id"] and found["roll_code"] == original["roll_code"]
    assert _start(client, old_code)["roll"]["roll_code"] == original["roll_code"]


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
    login(client, "inspector")
    workflow = "/api/v1/workflow-notifications"
    assert [entry["event"] for entry in client.get(workflow).json()] == ["lot.create"]
    login(client, "store")
    created = client.post(url + "/roll-videos", json={"rolls": batch})
    assert created.status_code == 201, created.text
    rolls = created.json()
    assert [item["id"] for item in rolls] == [item["upload_id"] for item in batch]
    assert client.post(url + "/roll-videos", json={"rolls": batch}).json() == rolls
    login(client, "supervisor")
    received, new_challan = client.get(workflow).json()
    assert (received["event"], new_challan["event"]) == ("rolls.create", "lot.create")
    assert received["roll_codes"] == [roll["roll_code"] for roll in rolls]
    login(client, "store")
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


def test_receiving_validation_status_and_lookup(client: TestClient) -> None:
    login(client, "store")
    assert client.get("/api/v1/system/status").json()["sample_data_present"] is False
    lot = new_lot(client, "CH-017")
    assert client.get("/api/v1/system/status").json()["sample_data_present"] is True
    supplier, buyer = refs(client)
    for field in ("challan_no", "fabric_type"):
        body = dict(
            challan_no="CH-016",
            supplier_id=supplier,
            buyer_id=buyer,
            fabric_type="Twill",
            received_at="2026-10-04",
            declared_rolls=10,
        )
        body[field] = "  \t "
        assert client.post("/api/v1/lots", json=body).status_code == 422
    roll = client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": ROLLS[:1]}).json()[0]
    new_lot(client, "CH-018")
    for search in ("CH-017", roll["roll_code"].lower()):
        result = client.get("/api/v1/lots", params={"q": search, "limit": 1, "progress": "pending"})
        assert result.headers["X-Total-Count"] == "1" and result.json()[0]["id"] == lot["id"]
    assert client.get("/api/v1/lots?offset=1&limit=1").json()[0]["id"] == lot["id"]
    assert client.get("/api/v1/lots?q=%25").json() == []
    assert client.get("/api/v1/lots?date_from=2026-10-05&date_to=2026-10-01").status_code == 422


def test_inspected_roll_changes_require_review(client: TestClient) -> None:
    login(client, "store")
    lot = new_lot(client)
    roll = client.post(f"/api/v1/lots/{lot['id']}/rolls", json={"rolls": ROLLS[:1]}).json()[0]
    run = _start(client, roll["roll_code"])
    url = f"/api/v1/rolls/{roll['id']}"
    login(client, "store")
    change = {**ROLLS[0], "declared_length_yd": 80}
    assert client.patch(url, json=change).status_code == 409
    payload = {**change, "reason": "correct mill invoice"}
    req = client.post(url + "/corrections", json=payload)
    assert req.status_code == 201
    assert client.post(url + "/corrections", json=payload).status_code == 409
    body = {"approve": True, "request_id": req.json()["id"]}
    assert client.post(url + "/corrections/review", json=body).status_code == 403
    login(client, "supervisor")
    assert client.post(url + "/corrections/review", json=body).status_code == 409
    assert client.post(f"/api/v1/inspections/{run['id']}/abort").status_code == 200
    assert client.post(url + "/corrections/review", json=body).status_code == 200
    assert client.post(url + "/corrections/review", json=body).status_code == 409
    assert client.get(url).json()["declared_length_yd"] == 80
    assert client.get(f"/api/v1/inspections/{run['id']}").json()["roll"]["declared_length_yd"] == 101


def test_large_lot_list_has_constant_query_count(client: TestClient) -> None:
    from sqlalchemy import event

    from threadeye.db.models import Lot
    from threadeye.db.session import get_engine

    login(client, "store")
    lot = new_lot(client, "BULK-0000")
    with get_sessionmaker()() as db:
        first = db.get(Lot, uuid.UUID(lot["id"]))
        assert first
        db.add_all(
            Lot(
                challan_no=f"BULK-{i:04}",
                buyer_id=first.buyer_id,
                supplier_id=first.supplier_id,
                received_at=first.received_at,
                rule_profile_id=first.rule_profile_id,
                sampling_pct=100,
                fabric_type=first.fabric_type,
                declared_rolls=1,
            )
            for i in range(1, 1000)
        )
        db.commit()
    params = dict(
        supplier_id=lot["supplier"]["id"],
        buyer_id=lot["buyer"]["id"],
        date_from="2026-10-04",
        date_to="2026-10-04",
        sort="challan",
        q="BULK",
    )
    calls: list[object] = []

    def record(*args: object) -> None:
        calls.append(args[2])

    engine = get_engine()
    for size in (25, 200):
        calls.clear()
        event.listen(engine, "before_cursor_execute", record)
        try:
            result = client.get("/api/v1/lots", params={**params, "offset": 1000 - size, "limit": size})
        finally:
            event.remove(engine, "before_cursor_execute", record)
        assert result.headers["X-Total-Count"] == "1000"
        assert len(result.json()) == size and result.json()[-1]["challan_no"] == "BULK-0999"
        assert len(calls) <= 5
