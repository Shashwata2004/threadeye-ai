from __future__ import annotations

import io
import json
import shutil
import subprocess
import uuid
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.conftest import MICRO_ROLL, login
from tests.integration.test_live_inspection import _lot_with_roll, _run_to_end, _start
from threadeye.db.models import DefectRow, Inspection, InspectionFrame, Lot, Roll, Setting, User
from threadeye.db.session import get_sessionmaker
from threadeye.services import datasets, demo_archive, operations, receiving

pytestmark = pytest.mark.integration


def evaluation_body(client: TestClient) -> dict:
    machine = client.get("/api/v1/machines").json()[0]["id"]
    return {
        "dataset_ids": ["micro_roll"],
        "machine_id": machine,
        "provider_id": "simulated",
        "preset": "perfect",
        "min_recall": 1,
        "max_false_alarms": 0,
        "max_score_delta": 0.01,
    }


def test_verification_green_red_history_and_machine_warning_data(client: TestClient) -> None:
    login(client, "supervisor")
    body = evaluation_body(client)
    response = client.post("/api/v1/verification/runs", json=body)
    assert response.status_code == 202, response.text
    green = client.get("/api/v1/verification/runs").json()[0]
    assert green["status"] == "completed" and green["result"]["passed"] is True
    assert green["result"]["rolls"][0]["funnel"]["raw_mapped"] > 0
    assert client.post("/api/v1/verification/runs", json={**body, "preset": "realistic"}).status_code == 202
    red = client.get("/api/v1/verification/runs").json()[0]
    assert red["result"]["passed"] is False
    dash = client.get("/api/v1/dashboard").json()
    assert dash["verification"][body["machine_id"]]["passed"] is False
    login(client, "inspector")
    assert client.post("/api/v1/verification/runs", json=body).status_code == 403
    assert client.get("/api/v1/verification/runs").status_code == 200


def test_benchmark_requires_test_manifest_and_rejects_training(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import shutil

    shutil.copytree(MICRO_ROLL, tmp_path / "micro_roll")
    monkeypatch.setattr(datasets, "root", lambda: tmp_path)
    login(client, "supervisor")
    body = evaluation_body(client)
    assert client.post("/api/v1/benchmark/runs", json=body).status_code == 422
    manifest = tmp_path / "micro_roll/evaluation_manifest.json"
    manifest.write_text(json.dumps({"split": "train", "training_excluded": True}))
    assert client.post("/api/v1/benchmark/runs", json=body).status_code == 422
    manifest.write_text(json.dumps({"split": "test", "training_excluded": True}))
    response = client.post("/api/v1/benchmark/runs", json=body)
    assert response.status_code == 202, response.text
    history = client.get("/api/v1/benchmark/runs").json()
    assert history[0]["status"] == "completed"
    assert history[0]["result"]["rolls"][0]["evaluation"]["fn"] == 0


def test_schedule_runs_once_per_machine_per_day(client: TestClient) -> None:
    login(client, "supervisor")
    body = evaluation_body(client)
    assert client.put("/api/v1/verification/schedules", json={**body, "enabled": True}).status_code == 200
    operations.schedule_daily()
    operations.schedule_daily()
    history = client.get("/api/v1/verification/runs").json()
    assert len(history) == 1 and history[0]["status"] == "queued"
    assert operations.work_once() is True
    assert operations.work_once() is False
    assert client.get("/api/v1/verification/runs").json()[0]["status"] == "completed"


def test_revoked_permission_disables_a_recurring_verification(client: TestClient) -> None:
    login(client, "supervisor")
    assert (
        client.put("/api/v1/verification/schedules", json={**evaluation_body(client), "enabled": True}).status_code
        == 200
    )
    with get_sessionmaker()() as db:
        user = db.scalar(select(User).where(User.username == "supervisor"))
        assert user
        user.role = "inspector"
        db.commit()
    operations.schedule_daily()
    assert client.get("/api/v1/verification/runs").json() == []


def test_job_failure_is_persisted_and_does_not_expose_exception(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*args: object) -> dict:
        raise ValueError("private runtime detail")

    monkeypatch.setattr(operations, "evaluate", fail)
    login(client, "supervisor")
    assert client.post("/api/v1/verification/runs", json=evaluation_body(client)).status_code == 202
    run = client.get("/api/v1/verification/runs").json()[0]
    assert run["status"] == "failed" and "private" not in run["error"]


def finalized(client: TestClient, roll_code: str | None = None) -> str:
    code = roll_code or _lot_with_roll(client)
    inspection = _start(client, code)
    id_ = inspection["id"]
    _run_to_end(client, id_)
    assert client.post(f"/api/v1/inspections/{id_}/complete").status_code == 200
    assert client.post(f"/api/v1/inspections/{id_}/defects/confirm-pending", json={}).status_code == 200
    response = client.post(f"/api/v1/inspections/{id_}/finalize")
    assert response.status_code == 200, response.text
    return str(id_)


def test_workflow_feed_routes_receiving_and_inspection_events_to_the_right_roles(client: TestClient) -> None:
    feed = "/api/v1/workflow-notifications"
    assert client.get(feed).status_code == 401
    code = _lot_with_roll(client)
    assert client.get(feed).status_code == 403  # Store In-charge publishes the events.

    for role in ("inspector", "supervisor"):
        login(client, role)
        response = client.get(feed)
        assert response.status_code == 200, response.text
        batch, challan = response.json()
        assert [batch["event"], challan["event"]] == ["rolls.create", "lot.create"]
        assert batch["lot_id"] == challan["lot_id"]
        assert batch["roll_codes"] == [code]
        assert batch["roll_count"] == 1

    inspection = _start(client, code)
    inspection_id = inspection["id"]
    complete = f"/api/v1/inspections/{inspection_id}/complete"
    assert client.post(complete).status_code == 409
    _run_to_end(client, inspection_id)
    assert client.post(complete).status_code == 200
    assert client.post(complete).status_code == 409
    assert len(client.get(feed).json()) == 2

    login(client, "supervisor")
    finished, *_ = client.get(feed).json()
    assert (finished["event"], finished["inspection_id"], finished["roll_codes"]) == (
        "inspection.complete",
        inspection_id,
        [code],
    )
    assert finished["inspection_finalized"] is False
    assert client.post(f"/api/v1/inspections/{inspection_id}/defects/confirm-pending", json={}).status_code == 200
    assert client.post(f"/api/v1/inspections/{inspection_id}/finalize").status_code == 200
    final = client.get(feed).json()
    assert len(final) == 3
    assert final[0] == {**finished, "inspection_finalized": True}


def test_dashboard_filters_by_dhaka_day_mill_and_challan(client: TestClient) -> None:
    current = finalized(client)
    earlier = finalized(client, _lot_with_roll(client, profile="Default 4-point"))
    with get_sessionmaker()() as db:
        older = db.get(Inspection, uuid.UUID(earlier))
        assert older is not None
        older.finalized_at = datetime.now(ZoneInfo("Asia/Dhaka")) - timedelta(days=1)
        yesterday = older.finalized_at.date().isoformat()
        db.commit()
    login(client, "supervisor")
    current_lot = client.get(f"/api/v1/inspections/{current}").json()["roll"]["lot_id"]
    older_lot = client.get(f"/api/v1/inspections/{earlier}").json()["roll"]["lot_id"]
    today = client.get("/api/v1/dashboard")
    assert today.status_code == 200, today.text
    assert today.json()["rolls"] == 1
    all_time = client.get("/api/v1/dashboard", params={"all_time": "true"}).json()
    assert all_time["date"] is None and all_time["rolls"] == 2
    assert today.json()["today"] == today.json()["date"]
    options = today.json()["filter_options"]
    assert {item["id"] for item in options["lots"]} == {current_lot, older_lot}
    assert options["mills"]
    past = client.get("/api/v1/dashboard", params={"day": yesterday}).json()
    assert past["date"] == yesterday and past["rolls"] == 1
    option = next(item for item in past["filter_options"]["lots"] if item["id"] == older_lot)
    challan_only = client.get("/api/v1/dashboard", params={"lot_id": older_lot}).json()
    assert challan_only["date"] is None and challan_only["rolls"] == 1
    assert challan_only["verdicts"] == past["verdicts"]
    mill_only = client.get("/api/v1/dashboard", params={"mill_id": option["mill_id"]}).json()
    assert mill_only["date"] is None and mill_only["rolls"] == 2
    both = client.get("/api/v1/dashboard", params={"mill_id": option["mill_id"], "lot_id": older_lot}).json()
    assert both["date"] is None and both["rolls"] == 1
    today_and_challan = client.get(
        "/api/v1/dashboard", params={"day": today.json()["today"], "lot_id": older_lot}
    ).json()
    assert today_and_challan["rolls"] == 0
    params = {"day": yesterday, "mill_id": option["mill_id"], "lot_id": option["id"]}
    assert client.get("/api/v1/dashboard", params=params).json()["verdicts"] == past["verdicts"]
    assert client.get("/api/v1/dashboard", params={**params, "lot_id": current_lot}).json()["rolls"] == 0
    assert client.get("/api/v1/dashboard", params={**params, "mill_id": str(uuid.uuid4())}).json()["rolls"] == 0
    empty_day = client.get("/api/v1/dashboard", params={"day": "2000-01-01"}).json()
    assert empty_day["rolls"] == 0
    assert empty_day["filter_options"] == options


def test_delivery_decision_appears_for_merchandisers(client: TestClient) -> None:
    id_ = finalized(client)
    login(client, "supervisor")
    roll = client.get(f"/api/v1/inspections/{id_}").json()["roll"]
    assert client.get("/api/v1/delivery-notifications").status_code == 403
    login(client, "merchandiser")
    assert client.get("/api/v1/delivery-notifications").json() == []
    login(client, "supervisor")
    decision = client.post(
        f"/api/v1/lots/{roll['lot_id']}/decision", json={"decision": "REJECT", "reason": "Reviewed the delivery"}
    )
    assert decision.status_code == 200, decision.text
    with get_sessionmaker().begin() as db:
        inspection = db.get(Inspection, uuid.UUID(id_))
        assert inspection is not None
        stored_roll = db.get(Roll, inspection.roll_id)
        assert stored_roll is not None
        stored_roll.legacy_roll_code = "TE-000001"
    login(client, "merchandiser")
    feed = client.get("/api/v1/delivery-notifications")
    assert feed.status_code == 200, feed.text
    (entry,) = feed.json()
    assert (entry["lot_id"], entry["challan"], entry["decision"]) == (roll["lot_id"], roll["challan_no"], "REJECT")
    assert entry["roll_codes"] == [roll["roll_code"]]
    assert entry["roll_count"] == 1
    login(client, "admin")
    assert client.get("/api/v1/delivery-notifications").json() == [entry]
    assert client.get("/api/v1/cutting-notifications").status_code == 200


def test_cutting_policy_defaults_persists_and_locks_without_changing_score(client: TestClient) -> None:
    id_ = finalized(client)
    login(client, "supervisor")
    url = f"/api/v1/inspections/{id_}/cutting"
    original = client.get(url).json()
    assert client.get("/api/v1/cutting").json() == []
    listed = client.get("/api/v1/inspections").json()[0]
    assert listed["cutting_status"] == "not_issued"
    assert listed["final_verdict"] == client.get(f"/api/v1/inspections/{id_}").json()["final_verdict"]
    score = client.get(f"/api/v1/inspections/{id_}").json()
    assert original["policy_selection"] == "buyer" and original["policy_locked"] is False
    assert original["plan"]["policy"]["min_points_to_cut"] == 2
    assert original["plan"]["policy"]["min_piece_yd"] == 0.5
    assert original["plan"]["policy"]["margin_in"] == 2
    for selection, points in [("all", 1), ("three_plus", 3), ("four_plus", 4), ("two_plus", 2), ("buyer", 2)]:
        response = client.put(url + "/policy", json={"selection": selection})
        assert response.status_code == 200, response.text
        assert response.json()["policy_selection"] == selection
        assert response.json()["plan"]["policy"]["min_points_to_cut"] == points
        assert client.get(url).json()["source_hash"] == response.json()["source_hash"]
    assert client.get(url).json()["source_hash"] == original["source_hash"]
    all_defects = client.put(url + "/policy", json={"selection": "all"}).json()
    assert all_defects["plan"]["policy"]["min_piece_yd"] == 0.5
    assert client.get(url).json()["source_hash"] == all_defects["source_hash"]
    assert client.get("/api/v1/inspections").json()[0]["cutting_status"] == "draft"
    assert all_defects["plan"]["skipped_yd"] >= original["plan"]["skipped_yd"]
    assert client.put(url + "/policy", json={"selection": "invalid"}).status_code == 422
    login(client, "cutting")
    assert client.put(url + "/policy", json={"selection": "buyer"}).status_code == 403
    login(client, "supervisor")
    assert (
        client.post(
            f"/api/v1/inspections/{id_}/decision",
            json={"final_verdict": "ACCEPT", "reason": "Accepted for cutting"},
        ).status_code
        == 200
    )
    assert client.post(url + "/approve").json()["policy_locked"] is True
    assert client.put(url + "/policy", json={"selection": "buyer"}).status_code == 409
    persisted = client.get(url).json()
    assert client.get("/api/v1/inspections").json()[0]["cutting_status"] == "approved"
    login(client, "cutting")
    queue = client.get("/api/v1/cutting").json()
    assert len(queue) == 1 and queue[0]["inspection_id"] == id_
    assert queue[0]["status"] == "approved" and queue[0]["roll_code"]
    assert queue[0]["usable_yd"] == persisted["plan"]["usable_yd"]
    assert client.post(url + "/acknowledge").status_code == 200
    assert client.get("/api/v1/cutting").json()[0]["status"] == "acknowledged"
    assert client.get("/api/v1/inspections").json()[0]["cutting_status"] == "acknowledged"
    login(client, "store")
    assert client.get("/api/v1/cutting").status_code == 403
    login(client, "supervisor")
    assert persisted["policy_selection"] == "all" and persisted["status"] == "approved"
    assert persisted["source_hash"] == all_defects["source_hash"]
    after = client.get(f"/api/v1/inspections/{id_}").json()
    for field in ("points_total", "points_per_100", "system_verdict", "rule_profile_id"):
        assert after[field] == score[field]
    from threadeye.db.models import CuttingPlan

    with get_sessionmaker()() as db:
        saved = db.scalar(select(CuttingPlan).where(CuttingPlan.inspection_id == uuid.UUID(id_)))
        assert saved is not None
        saved.source_hash = "obsolete-approval"
        db.commit()
    assert client.get("/api/v1/cutting").json() == []


@pytest.mark.parametrize("decision", [None, "REJECT", "ACCEPT", "ACCEPT_WITH_CLAIM"])
def test_cutting_requires_supervisor_acceptance(client: TestClient, decision: str | None) -> None:
    id_ = finalized(client)
    login(client, "supervisor")
    if decision:
        response = client.post(
            f"/api/v1/inspections/{id_}/decision",
            json={"final_verdict": decision, "reason": "Reviewed roll disposition"},
        )
        assert response.status_code == 200, response.text
    url = f"/api/v1/inspections/{id_}/cutting"
    blocked = decision not in {"ACCEPT", "ACCEPT_WITH_CLAIM"}
    plan = client.get(url)
    assert plan.status_code == 200
    assert bool(plan.json()["approval_block_reason"]) == blocked
    assert client.post(url + "/approve").status_code == (409 if blocked else 200)
    login(client, "cutting")
    assert len(client.get("/api/v1/cutting").json()) == (0 if blocked else 1)
    assert client.post(url + "/acknowledge").status_code == (409 if blocked else 200)


def test_later_rejected_inspection_blocks_old_cutting_work(client: TestClient) -> None:
    id_ = finalized(client)
    login(client, "supervisor")
    inspection = client.get(f"/api/v1/inspections/{id_}").json()
    assert (
        client.post(
            f"/api/v1/inspections/{id_}/decision",
            json={"final_verdict": "ACCEPT", "reason": "Accepted for cutting"},
        ).status_code
        == 200
    )
    url = f"/api/v1/inspections/{id_}/cutting"
    approved = client.post(url + "/approve").json()
    login(client, "cutting")
    acknowledged = client.post(url + "/acknowledge").json()
    assert len(client.get("/api/v1/cutting").json()) == 1
    newer = finalized(client, inspection["roll"]["roll_code"])
    login(client, "supervisor")
    assert (
        client.post(
            f"/api/v1/inspections/{newer}/decision",
            json={"final_verdict": "REJECT", "reason": "Return after reinspection"},
        ).status_code
        == 200
    )
    assert client.post(url + "/approve").status_code == 409
    login(client, "cutting")
    assert client.get("/api/v1/cutting").json() == []
    assert client.post(url + "/acknowledge").status_code == 409
    history = client.get(url).json()
    assert history["approval_block_reason"] == "rejected"
    assert history["approved_at"] == approved["approved_at"]
    assert history["acknowledged_at"] == acknowledged["acknowledged_at"]


@pytest.mark.parametrize("lot_decision", ["REJECT", "ACCEPT_WITH_REJECTS"])
def test_whole_delivery_decision_controls_approved_cutting(client: TestClient, lot_decision: str) -> None:
    id_ = finalized(client)
    login(client, "supervisor")
    inspection_url = f"/api/v1/inspections/{id_}"
    lot_id = client.get(inspection_url).json()["roll"]["lot_id"]
    response = client.post(
        inspection_url + "/decision", json={"final_verdict": "ACCEPT", "reason": "Accepted for cutting"}
    )
    assert response.status_code == 200, response.text
    cutting_url = inspection_url + "/cutting"
    approved = client.post(cutting_url + "/approve")
    assert approved.status_code == 200, approved.text
    assert len(client.get("/api/v1/cutting").json()) == 1

    decision = client.post(
        f"/api/v1/lots/{lot_id}/decision", json={"decision": lot_decision, "reason": "Reviewed the delivery"}
    )
    assert decision.status_code == 200, decision.text
    blocked = lot_decision == "REJECT"
    plan = client.get(cutting_url).json()
    assert plan["approval_block_reason"] == ("lot_rejected" if blocked else None)
    assert plan["approved_at"] == approved.json()["approved_at"]
    assert client.post(cutting_url + "/approve").status_code == (409 if blocked else 200)

    login(client, "cutting")
    queue = client.get("/api/v1/cutting").json()
    assert [item["inspection_id"] for item in queue] == ([] if blocked else [id_])
    assert client.post(cutting_url + "/acknowledge").status_code == (409 if blocked else 200)
    if blocked and (pdftotext := shutil.which("pdftotext")):
        pdf = client.get(cutting_url + ".pdf?lang=en")
        assert pdf.status_code == 200
        text = subprocess.run(  # noqa: S603 - fixed pdftotext command, isolated test PDF on stdin
            [pdftotext, "-", "-"], input=pdf.content, capture_output=True, check=True
        ).stdout.decode()
        assert "DO NOT CUT" in text


def test_cutting_completion_requires_receipt_and_notifies_once(client: TestClient) -> None:
    inspection_id = finalized(client)
    url = f"/api/v1/inspections/{inspection_id}"
    cutting = url + "/cutting"
    feed = "/api/v1/cutting-notifications"
    login(client, "supervisor")
    assert client.post(url + "/decision", json={"final_verdict": "ACCEPT", "reason": "Accepted for cutting"}).is_success
    assert client.post(cutting + "/approve").is_success
    assert client.post(cutting + "/complete").status_code == 403

    login(client, "cutting")
    assert client.post(cutting + "/complete").status_code == 409
    receipt = client.post(cutting + "/acknowledge").json()
    assert receipt["status"] == "acknowledged" and receipt["completed_at"] is None
    response = client.post(cutting + "/complete")
    assert response.is_success, response.text
    done = response.json()
    assert done["status"] == "completed" and done["acknowledged_at"] == receipt["acknowledged_at"]
    assert done["completed_at"] is not None
    assert client.post(cutting + "/complete").json()["completed_at"] == done["completed_at"]
    assert client.get(cutting).json()["status"] == "completed"
    (listed,) = client.get("/api/v1/inspections").json()
    assert listed["id"] == inspection_id and listed["cutting_status"] == "completed"
    (work,) = client.get("/api/v1/cutting").json()
    assert (work["status"], work["completed_at"]) == ("completed", done["completed_at"])

    login(client, "supervisor")
    complete_notice, receipt_notice = client.get(feed).json()
    assert complete_notice["event"] == "cutting.complete"
    assert complete_notice["inspection_id"] == inspection_id
    assert complete_notice["completed_by"] == receipt_notice["acknowledged_by"]
    assert complete_notice["roll_code"] == work["roll_code"] and complete_notice["challan"] == work["challan"]
    assert receipt_notice["event"] == "cutting.acknowledge"
    login(client, "admin")
    assert client.get(feed).json()[0] == complete_notice


def test_cutting_approval_acknowledgment_pdf_and_labels(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    id_ = finalized(client)
    legacy_code = "TE-000001"
    with get_sessionmaker().begin() as db:
        inspection = db.get(Inspection, uuid.UUID(id_))
        assert inspection is not None
        stored_roll = db.get(Roll, inspection.roll_id)
        assert stored_roll is not None
        stored_roll.roll_code = legacy_code
    login(client, "supervisor")
    feed_url = "/api/v1/cutting-notifications"
    assert client.get(feed_url).json() == []
    roll = client.get(f"/api/v1/inspections/{id_}").json()["roll"]
    plan = client.get(f"/api/v1/inspections/{id_}/cutting").json()
    assert plan["status"] == "draft"
    with get_sessionmaker()() as db:
        confirmed = list(
            db.scalars(
                select(DefectRow).where(
                    DefectRow.inspection_id == uuid.UUID(id_),
                    DefectRow.status == "confirmed",
                    DefectRow.kind == "defect",
                    DefectRow.excluded_reason.is_(None),
                )
            )
        )
        assert {d["id"] for d in plan["defects"]} == {str(d.id) for d in confirmed}
    from threadeye.services import roll_image

    monkeypatch.setattr(roll_image, "image_bytes", lambda _: b"fabric-jpeg")
    image = client.get(f"/api/v1/inspections/{id_}/cutting/fabric.jpg")
    assert image.status_code == 200 and image.content == b"fabric-jpeg"
    assert image.headers["content-type"] == "image/jpeg"
    assert image.headers["cache-control"].startswith("private")
    login(client, "inspector")
    assert client.get(f"/api/v1/inspections/{id_}/cutting/fabric.jpg").status_code == 403
    login(client, "supervisor")
    assert plan["plan"]["usable_yd"] + plan["plan"]["skipped_yd"] == pytest.approx(
        plan["plan"]["length_yd"], abs=0.0001
    )
    login(client, "cutting")
    assert client.post(f"/api/v1/inspections/{id_}/cutting/acknowledge").status_code == 409
    assert client.post(f"/api/v1/inspections/{id_}/cutting/approve").status_code == 403
    login(client, "supervisor")
    assert (
        client.post(
            f"/api/v1/inspections/{id_}/decision",
            json={"final_verdict": "ACCEPT", "reason": "Accepted for cutting"},
        ).status_code
        == 200
    )
    assert client.post(f"/api/v1/inspections/{id_}/cutting/approve").json()["status"] == "approved"
    assert client.post(f"/api/v1/inspections/{id_}/cutting/approve").status_code == 200
    if pdftotext := shutil.which("pdftotext"):
        pending_pdf = client.get(f"/api/v1/inspections/{id_}/cutting.pdf?lang=en")
        text = subprocess.run(  # noqa: S603 - fixed pdftotext command, isolated test PDF on stdin
            [pdftotext, "-", "-"], input=pending_pdf.content, capture_output=True, check=True
        ).stdout.decode()
        assert "Acknowledged by: Not yet recorded" in text
    login(client, "cutting")
    assert client.get(feed_url).status_code == 403
    assert client.post(f"/api/v1/inspections/{id_}/cutting/acknowledge").json()["status"] == "acknowledged"
    assert client.post(f"/api/v1/inspections/{id_}/cutting/acknowledge").status_code == 200
    with get_sessionmaker().begin() as db:
        (change,) = receiving.backfill_roll_codes(db)
        old_code, new_code = change
        assert old_code == legacy_code
        assert new_code.endswith("-R01-20261005-000001")
        assert receiving.backfill_roll_codes(db) == []
    (work,) = client.get("/api/v1/cutting").json()
    assert (work["roll_code"], work["status"]) == (new_code, "acknowledged")
    login(client, "supervisor")
    feed = client.get(feed_url)
    assert feed.status_code == 200, feed.text
    (receipt,) = feed.json()
    assert receipt["inspection_id"] == id_
    assert receipt["challan"] == roll["challan_no"]
    assert receipt["roll_code"] == new_code
    assert receipt["acknowledged_by"]
    login(client, "cutting")
    pdf = client.get(f"/api/v1/inspections/{id_}/cutting.pdf?lang=bn")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")
    if pdftotext := shutil.which("pdftotext"):
        for lang in ("en", "bn"):
            pdf = client.get(f"/api/v1/inspections/{id_}/cutting.pdf?lang={lang}")
            text = subprocess.run(  # noqa: S603 - fixed pdftotext command, isolated test PDF on stdin
                [pdftotext, "-", "-"], input=pdf.content, capture_output=True, check=True
            ).stdout.decode()
            assert "(cutting)" in text and "(supervisor)" in text
            assert "Asia/Dhaka" in text and "+06:00" in text
            if lang == "en":
                assert "Acknowledged by:" in text and "Approved by:" in text
    login(client, "admin")
    result = client.get(f"/api/v1/inspections/{id_}/labels.zip")
    assert result.status_code == 200
    with zipfile.ZipFile(io.BytesIO(result.content)) as archive:
        exported = json.loads(archive.read("annotations.json"))
        assert exported["info"]["simulated_video"] is True
        assert "not_training_ready" in exported["info"]


def test_measurements_rescore_are_idempotent_and_lock_after_finalize(client: TestClient) -> None:
    login(client, "admin")
    original = client.get("/api/v1/admin/rule-profiles").json()[0]["rules"]
    rules = {**original, "name": "Measured width test", "width_basis": "measured"}
    assert client.post("/api/v1/admin/rule-profiles", json={"rules": rules}).status_code == 201
    code = _lot_with_roll(client, profile="Measured width test")
    inspection = _start(client, code)
    id_ = inspection["id"]
    _run_to_end(client, id_)
    before = client.get(f"/api/v1/inspections/{id_}/score").json()["per_100_provisional"]
    width = inspection["roll"]["declared_width_in"] / 2
    body = {"kind": "width", "value": width, "unit": "in"}
    response = client.post(
        f"/api/v1/inspections/{id_}/measurements", json=body, headers={"Idempotency-Key": "measure1"}
    )
    assert response.status_code == 201, response.text
    after = client.get(f"/api/v1/inspections/{id_}/score").json()["per_100_provisional"]
    assert after == pytest.approx(before * 2, abs=0.02)
    assert (
        client.post(
            f"/api/v1/inspections/{id_}/measurements", json=body, headers={"Idempotency-Key": "measure1"}
        ).status_code
        == 201
    )
    assert client.post(f"/api/v1/inspections/{id_}/measurements", json={**body, "unit": "yd"}).status_code == 422
    assert client.post(f"/api/v1/inspections/{id_}/complete").status_code == 200
    assert client.post(f"/api/v1/inspections/{id_}/defects/confirm-pending", json={}).status_code == 200
    assert client.post(f"/api/v1/inspections/{id_}/finalize").status_code == 200
    assert client.post(f"/api/v1/inspections/{id_}/measurements", json=body).status_code == 409
    report = client.get(f"/api/v1/inspections/{id_}/report.pdf?lang=bn")
    assert report.status_code == 200 and report.content.startswith(b"%PDF-")


def test_profiles_version_without_changing_existing_lot_and_preview_uses_engine(client: TestClient) -> None:
    code = _lot_with_roll(client)
    inspection = _start(client, code)
    login(client, "admin")
    profiles = client.get("/api/v1/admin/rule-profiles").json()
    old = next(p for p in profiles if p["id"] == inspection["rule_profile_id"])
    rules = {**old["rules"], "threshold_per_100": 15}
    response = client.post("/api/v1/admin/rule-profiles", json={"buyer_id": old["buyer_id"], "rules": rules})
    assert response.status_code == 201, response.text
    assert response.json()["version"] == old["version"] + 1
    assert client.get(f"/api/v1/inspections/{inspection['id']}").json()["rule_profile_id"] == old["id"]
    preview = client.post(
        "/api/v1/admin/rule-profiles/preview",
        json={
            "rules": rules,
            "length_yd": 10,
            "width_in": 60,
            "defects": [{"cls": "stain", "start_yd": 2, "end_yd": 2.1, "length_in": 4}],
        },
    ).json()
    assert preview["points"] == 2 and preview["per_100"] == 12


def test_machine_edit_persists(client: TestClient) -> None:
    login(client, "admin")
    response = client.post(
        "/api/v1/admin/machines",
        json={"code": "M-NEW", "name": "New machine", "calibration": {"px_per_cm": 24, "view_width_px": 1920}},
    )
    assert response.status_code == 201, response.text
    id_ = response.json()["id"]
    assert (
        client.patch(
            f"/api/v1/admin/machines/{id_}", json={"code": "M-NEW", "name": "Renamed", "active": False}
        ).status_code
        == 200
    )
    assert next(m for m in client.get("/api/v1/admin/machines").json() if m["id"] == id_)["name"] == "Renamed"


def test_dashboard_shares_finalized_totals_and_keeps_open_work_scoped(client: TestClient) -> None:
    completed_id = finalized(client)
    code = client.get(f"/api/v1/inspections/{completed_id}").json()["roll"]["roll_code"]
    active = _start(client, code)
    with get_sessionmaker().begin() as db:
        supervisor_id = db.scalar(select(User.id).where(User.username == "supervisor"))
        assert supervisor_id is not None
        for inspection_id in (completed_id, active["id"]):
            inspection = db.get(Inspection, uuid.UUID(inspection_id))
            assert inspection is not None
            inspection.inspector_id = supervisor_id

    url = "/api/v1/dashboard"
    params = {"all_time": True}
    inspector = client.get(url, params=params).json()
    assert inspector["scope"] == "all"
    assert inspector["rolls"] == 1
    assert inspector["active"] == []
    for role in ("supervisor", "admin"):
        login(client, role)
        result = client.get(url, params=params).json()
        assert [row["id"] for row in result.pop("active")] == [active["id"]]
        assert result == {key: value for key, value in inspector.items() if key != "active"}


def test_provider_default_is_deployment_scoped(client: TestClient) -> None:
    login(client, "admin")
    assert client.put("/api/v1/admin/provider", json={"provider_id": "simulated"}).status_code == 200
    assert client.get("/health").json()["simulated_mode"] is True
    with get_sessionmaker()() as db:
        assert db.get(Setting, "detector_provider:edge").value == "simulated"
        assert db.get(Setting, "detector_provider:serverless") is None


def test_dashboard_counts_finalized_roll_and_honest_sample_label(client: TestClient) -> None:
    id_ = finalized(client)
    dashboard = client.get("/api/v1/dashboard").json()
    assert dashboard["rolls"] == 1 and dashboard["simulated_rolls"] == 1
    with get_sessionmaker()() as db:
        inspection = db.get(Inspection, uuid.UUID(id_))
        assert inspection
        assert dashboard["avg_per_100"] == inspection.points_per_100
    assert not list(client.get("/api/v1/verification/runs").json())


def test_coco_export_uses_saved_image_scale_and_preserves_source_group(client: TestClient) -> None:
    id_ = finalized(client)
    with get_sessionmaker()() as db:
        frame = db.scalar(
            select(InspectionFrame).where(
                InspectionFrame.inspection_id == uuid.UUID(id_), InspectionFrame.image_key.is_not(None)
            )
        )
        defect = db.scalar(
            select(DefectRow).where(DefectRow.inspection_id == uuid.UUID(id_), DefectRow.status == "confirmed")
        )
        assert frame and defect
        defect.best_frame, defect.best_bbox_px = frame.frame, [20, 20, 100, 100]
        expected_scale = frame.image_scale or 1
        db.commit()
    login(client, "admin")
    with zipfile.ZipFile(io.BytesIO(client.get(f"/api/v1/inspections/{id_}/labels.zip").content)) as archive:
        exported = json.loads(archive.read("annotations.json"))
        assert exported["images"][0]["source_group"] == "micro_roll"
        assert exported["annotations"][0]["bbox"] == pytest.approx(
            [20 * expected_scale, 20 * expected_scale, 80 * expected_scale, 80 * expected_scale]
        )
        assert exported["annotations"][0]["label_source"] == "inspector"
        assert exported["annotations"][0]["source"] == "answer_key"


def test_clip_job_encodes_a_real_mp4(client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import shutil
    import subprocess

    executable = shutil.which("ffmpeg")
    if not executable:
        pytest.skip("ffmpeg is required for the edge clip export test")
    shutil.copytree(MICRO_ROLL, tmp_path / "micro_roll")
    video = tmp_path / "micro_roll/roll_video.mp4"
    subprocess.run(  # noqa: S603 -- local encoder, fixed synthetic input
        [
            executable,
            "-nostdin",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=gray:s=320x160:r=30",
            "-t",
            "10",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(video),
        ],
        check=True,
        capture_output=True,
        timeout=30,
    )
    monkeypatch.setattr(datasets, "root", lambda: tmp_path)
    id_ = finalized(client)
    defect = client.get(f"/api/v1/inspections/{id_}/defects").json()[0]
    login(client, "supervisor")
    response = client.post(f"/api/v1/inspections/{id_}/defects/{defect['id']}/clip")
    assert response.status_code == 202, response.text
    clips = client.get(f"/api/v1/inspections/{id_}/clips").json()
    assert clips[0]["status"] == "completed", clips
    content = client.get(f"/api/v1/inspections/{id_}/clips/{clips[0]['id']}.mp4")
    assert content.status_code == 200 and b"ftyp" in content.content[:32]


def test_demo_archive_preserves_evidence_and_never_archives_unmarked_lots(client: TestClient) -> None:
    id_ = finalized(client)
    login(client, "admin")
    assert client.get("/api/v1/admin/demo-archive/schedule").json()["enabled"] is False
    response = client.post("/api/v1/admin/demo-archive")
    assert response.status_code == 200 and response.json()["archived_deliveries"] == 1
    assert client.get("/api/v1/lots").json() == []
    assert len(client.get("/api/v1/lots?include_archived=true").json()) == 1
    assert client.get(f"/api/v1/inspections/{id_}/report.pdf").status_code == 200
    with get_sessionmaker()() as db:
        lot = db.scalar(select(Lot))
        assert lot
        lot.status, lot.is_sample_data = "registered", False
        db.commit()
    assert client.post("/api/v1/admin/demo-archive").json()["archived_deliveries"] == 0


def test_nightly_demo_archive_is_explicit_and_starts_tomorrow(client: TestClient) -> None:
    from datetime import datetime, timedelta
    from zoneinfo import ZoneInfo

    finalized(client)
    login(client, "admin")
    response = client.put("/api/v1/admin/demo-archive/schedule", json={"enabled": True})
    assert response.status_code == 200
    now = datetime.now(ZoneInfo("Asia/Dhaka"))
    demo_archive.scheduled(now)
    assert len(client.get("/api/v1/lots").json()) == 1
    demo_archive.scheduled((now + timedelta(days=1)).replace(hour=4))
    assert client.get("/api/v1/lots").json() == []
