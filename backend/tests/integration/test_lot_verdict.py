"""Lot verdict (PLAN.md §7.2 step 10) through the API: computed from the rolls' finalized verdicts, decided by a
supervisor, audited."""

from __future__ import annotations

import shutil
import subprocess
from datetime import UTC, datetime
from typing import Any
from unittest.mock import patch
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.conftest import login
from tests.integration.test_live_inspection import META, _run_to_end, _start
from threadeye.db.models import AuditLog, CuttingPlan, Inspection, Lot
from threadeye.db.session import get_sessionmaker


def _lot(client: TestClient, challan: str, rolls: int) -> tuple[str, list[str]]:
    login(client, "store")
    supplier = client.get("/api/v1/suppliers").json()[0]["id"]
    buyer = client.get("/api/v1/buyers").json()[0]["id"]
    profile = next(p["id"] for p in client.get("/api/v1/rule-profiles").json() if p["name"] == "Simulator parity")
    lot = client.post(
        "/api/v1/lots",
        json={
            "challan_no": challan,
            "supplier_id": supplier,
            "buyer_id": buyer,
            "fabric_type": "Cotton twill",
            "received_at": "2026-10-26",
            "declared_rolls": rolls,
            "rule_profile_id": profile,
        },
    ).json()
    created = client.post(
        f"/api/v1/lots/{lot['id']}/rolls",
        json={
            "rolls": [
                {"mill_roll_no": f"R{i}", "declared_length_yd": 100, "declared_width_in": META["fabric_width_in"]}
                for i in range(rolls)
            ]
        },
    ).json()
    return lot["id"], [r["roll_code"] for r in created]


def _inspect_to_verdict(client: TestClient, roll_code: str) -> str:
    insp_id = _start(client, roll_code)["id"]
    _run_to_end(client, insp_id)
    assert client.post(f"/api/v1/inspections/{insp_id}/complete").status_code == 200
    defects: list[dict[str, Any]] = client.get(f"/api/v1/inspections/{insp_id}/defects").json()
    for d in defects:
        if d["kind"] == "defect" and d["status"] == "pending":
            client.post(f"/api/v1/defects/{d['id']}/confirm", json={}, headers={"Idempotency-Key": f"k-{d['id']}"})
    final = client.post(f"/api/v1/inspections/{insp_id}/finalize")
    assert final.status_code == 200, final.text
    assert final.json()["system_verdict"] == META["expected_score"]["verdict"] == "FAIL"
    return str(insp_id)


def test_lot_verdict_follows_the_rolls_and_a_supervisor_decides(client: TestClient) -> None:
    lot_id, codes = _lot(client, "CH-LOT-1", 2)

    # No inspection has been finalized yet.
    login(client, "supervisor")
    v = client.get(f"/api/v1/lots/{lot_id}/verdict").json()
    assert client.get(f"/api/v1/lots/{lot_id}").json()["decision"] is None
    assert (v["status"], v["required_sample"], v["inspected"], v["total_rolls"]) == ("PENDING_ROLLS", 2, 0, 2)
    early = client.post(f"/api/v1/lots/{lot_id}/decision", json={"decision": "ACCEPT", "reason": "looks fine"})
    assert early.status_code == 409

    # The first failure is visible, but the second roll still needs an independent inspection.
    insp_id = _inspect_to_verdict(client, codes[0])
    login(client, "supervisor")
    v = client.get(f"/api/v1/lots/{lot_id}/verdict").json()
    assert (v["status"], v["inspected"], v["failed"], v["fail_pct"]) == ("PENDING_ROLLS", 1, 1, 100.0)
    assert [(r["roll_code"], r["verdict"]) for r in v["rolls"]] == [(codes[0], "FAIL"), (codes[1], None)]

    # The supervisor's roll decision counts over the system verdict.
    client.post(f"/api/v1/inspections/{insp_id}/decision", json={"final_verdict": "ACCEPT", "reason": "minor, ok"})
    v = client.get(f"/api/v1/lots/{lot_id}/verdict").json()
    assert (v["status"], v["failed"]) == ("PENDING_ROLLS", 0) and v["rolls"][0]["verdict"] == "PASS"

    # Only a role that decides verdicts may decide the lot; the decision is kept with its verdict and audited.
    login(client, "store")
    denied = client.post(f"/api/v1/lots/{lot_id}/decision", json={"decision": "ACCEPT", "reason": "x" * 5})
    assert denied.status_code == 403
    login(client, "supervisor")
    url = f"/api/v1/lots/{lot_id}/decision"
    acceptance = {"decision": "ACCEPT", "reason": "both rolls accepted"}
    assert client.post(url, json=acceptance).status_code == 409
    instruction = client.post(url, json={"decision": "INSPECT_ALL", "reason": "review every roll"})
    assert instruction.status_code == 409
    assert client.get(f"/api/v1/lots/{lot_id}").json()["decision"] is None
    second_id = _inspect_to_verdict(client, codes[1])
    login(client, "supervisor")
    assert client.post(url, json=acceptance).status_code == 409  # Automatic verdict alone is insufficient.
    assert (
        client.post(
            f"/api/v1/inspections/{second_id}/decision", json={"final_verdict": "ACCEPT", "reason": "minor, ok"}
        ).status_code
        == 200
    )
    for viewer in ("inspector", "supervisor", "admin"):
        login(client, viewer)
        r = client.get(f"/api/v1/rolls?code={codes[1]}")
        (selected,) = r.json()
        assert (selected["roll_code"], selected["supervisor_decision"]) == (codes[1], "ACCEPT")
    login(client, "supervisor")
    r = client.post(url, json=acceptance)
    assert r.status_code == 200, r.text
    d = r.json()["decision"]
    assert (d["decision"], d["reason"], d["lot_verdict"]) == ("ACCEPT", "both rolls accepted", "ACCEPT")
    assert d["decided_by"] and d["decided_at"]
    assert client.post(url, json=acceptance).json()["decision"] == d
    assert client.post(url, json={**acceptance, "reason": "changed reason"}).status_code == 409
    assert client.post(url, json={"decision": "REJECT", "reason": "changed decision"}).status_code == 409
    assert client.get(f"/api/v1/lots/{lot_id}/verdict").json()["decision"] == d
    with get_sessionmaker()() as db:
        entries = list(db.scalars(select(AuditLog).where(AuditLog.action == "lot.decision")))
        assert len(entries) == 1  # Only the final disposition is recorded.
    for viewer in ("inspector", "supervisor", "admin"):
        login(client, viewer)
        (selected,) = client.get("/api/v1/lots").json()
        assert selected["id"] == lot_id and selected["decision"] == "ACCEPT"


def test_supervisor_can_record_missing_roll_decision_after_legacy_lot_acceptance(client: TestClient) -> None:
    lot_id, (roll_code,) = _lot(client, "CH-LEGACY-ACCEPTED", 1)
    inspection_id = _inspect_to_verdict(client, roll_code)
    login(client, "supervisor")
    supervisor = client.get("/api/v1/auth/me").json()
    with get_sessionmaker().begin() as db:
        lot = db.get(Lot, UUID(lot_id))
        assert lot is not None
        # Older versions allowed the challan to be accepted before the roll decision was recorded.
        lot.decision = "ACCEPT"
        lot.decision_reason = "Prior challan acceptance"
        lot.decision_by = UUID(supervisor["id"])
        lot.decision_at = datetime.now(UTC)
        lot.lot_verdict = "ACCEPT"

    url = f"/api/v1/lots/{lot_id}/verdict"
    before = client.get(url).json()
    assert before["decision"]["decision"] == "ACCEPT"
    assert before["rolls"][0]["final_verdict"] is None

    response = client.post(
        f"/api/v1/inspections/{inspection_id}/decision",
        json={"final_verdict": "ACCEPT", "reason": "Reviewed the roll inspection"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["final_verdict"] == "ACCEPT"
    assert response.json()["decision_by"] == supervisor["display_name"]

    after = client.get(url).json()
    assert after["decision"] == before["decision"]
    assert after["rolls"][0]["final_verdict"] == "ACCEPT"
    (roll,) = client.get("/api/v1/rolls", params={"lot_id": lot_id}).json()
    assert roll["supervisor_decision"] == "ACCEPT"


def test_a_failed_roll_counts_as_failed_when_accepted_with_a_claim(client: TestClient) -> None:
    lot_id, codes = _lot(client, "CH-LOT-2", 1)
    insp_id = _inspect_to_verdict(client, codes[0])
    login(client, "supervisor")
    claim = {"final_verdict": "ACCEPT_WITH_CLAIM", "reason": "claim"}
    assert client.post(f"/api/v1/inspections/{insp_id}/decision", json=claim).status_code == 200
    v = client.get(f"/api/v1/lots/{lot_id}/verdict").json()
    # Every roll inspected, the only one failed: above the 50 % reject limit.
    assert (v["status"], v["failed"], v["rolls"][0]["verdict"]) == ("REJECT", 1, "FAIL")
    response = client.post(f"/api/v1/lots/{lot_id}/decision", json={"decision": "ACCEPT", "reason": "Receive delivery"})
    assert response.status_code == 409


def test_scorecard_separates_passes_from_signed_qc_acceptance(client: TestClient) -> None:
    _, codes = _lot(client, "CH-QC-RATES", 4)
    ids = [_inspect_to_verdict(client, code) for code in codes]
    login(client, "supervisor")

    def scorecard() -> dict[str, Any]:
        cards = client.get("/api/v1/suppliers/scorecard").json()
        return next(m for m in cards if m["rolls_inspected"])

    pending = scorecard()
    assert pending["rolls_inspected"] == 4
    assert pending["qc_decided"] == 0 and pending["qc_acceptance_rate"] is None
    for inspection_id in ids[:3]:
        response = client.post(
            f"/api/v1/inspections/{inspection_id}/decision", json={"final_verdict": "ACCEPT", "reason": "QC override"}
        )
        assert response.is_success
    partial = scorecard()
    assert (partial["qc_accepted"], partial["qc_decided"], partial["qc_acceptance_rate"]) == (3, 3, 1.0)
    response = client.post(
        f"/api/v1/inspections/{ids[3]}/decision",
        json={"final_verdict": "ACCEPT_WITH_CLAIM", "reason": "keep and claim"},
    )
    assert response.is_success
    mill = scorecard()
    assert (mill["pass_rate"], mill["qc_acceptance_rate"]) == (0.75, 1.0)
    assert (mill["qc_accepted"], mill["qc_decided"], mill["claims"]) == (4, 4, 1)
    assert mill["deliveries"][0]["failed"] == 1
    assert mill["acceptance"] == mill["pass_rate"]


def test_supplier_scorecard_from_finalized_rolls(client: TestClient) -> None:
    _, codes = _lot(client, "CH-SCORE-1", 2)
    insp_id = _inspect_to_verdict(client, codes[0])  # FAIL, 46.45 points per 100 sq yd
    login(client, "supervisor")
    claim = {"final_verdict": "ACCEPT_WITH_CLAIM", "reason": "claim the mill"}
    assert client.post(f"/api/v1/inspections/{insp_id}/decision", json=claim).status_code == 200

    login(client, "store")
    assert client.get("/api/v1/suppliers/scorecard").status_code == 403  # not the store's business
    login(client, "merchandiser")
    cards = client.get("/api/v1/suppliers/scorecard").json()
    mill = next(m for m in cards if m["rolls_inspected"])
    assert (mill["rolls_inspected"], mill["acceptance"], mill["claims"]) == (1, 0.0, 1)
    assert mill["avg_points_per_100"] == META["expected_score"]["points_per_100_sq_yd"]
    assert len(mill["trend"]) == 6 and mill["trend"][-1]["rolls"] == 1  # this month
    assert mill["mix"] and abs(sum(x["share"] for x in mill["mix"]) - 100) < 0.5
    (delivery,) = mill["deliveries"]
    summary = (delivery["challan"], delivery["failed"], delivery["claims"], delivery["status"])
    assert summary == ("CH-SCORE-1", 1, 1, "review")
    assert delivery["claim_eligible"] is False and delivery["lot_decision"] is None
    # The roll covers less than the declared 100 yd: the gap is the shortage.
    assert delivery["shortage_yd"] > 0 and 0 < mill["shortage"] <= 1


def test_scorecard_uses_dhaka_midnight_for_rolls_and_six_month_window(client: TestClient) -> None:
    _, codes = _lot(client, "CH-MONTH", 3)
    ids = [UUID(_inspect_to_verdict(client, code)) for code in codes]
    times = [
        datetime(2026, 11, 30, 17, 59, 59, tzinfo=UTC),  # November in Dhaka
        datetime(2026, 11, 30, 18, 0, tzinfo=UTC),  # December 1, midnight
        datetime(2026, 12, 31, 18, 0, tzinfo=UTC),  # January 1, midnight
    ]
    with get_sessionmaker()() as db:
        for inspection_id, at in zip(ids, times, strict=True):
            inspection = db.get(Inspection, inspection_id)
            assert inspection is not None
            inspection.finalized_at = at
        db.commit()

    login(client, "merchandiser")
    with patch("threadeye.api.routers.receiving.datetime") as clock:
        clock.now.side_effect = lambda tz: times[-1].astimezone(tz)
        cards = client.get("/api/v1/suppliers/scorecard").json()
    trend = next(m["trend"] for m in cards if m["rolls_inspected"])
    assert [(m["month"], m["rolls"]) for m in trend] == [
        ("2026-08", 0),
        ("2026-09", 0),
        ("2026-10", 0),
        ("2026-11", 1),
        ("2026-12", 1),
        ("2027-01", 1),
    ]


def test_claim_pack_contains_evidence_and_records_the_zip_checksum_in_audit(client: TestClient) -> None:
    import hashlib
    import io
    import zipfile

    lot_id, codes = _lot(client, "CH-CLAIM-1", 1)
    login(client, "merchandiser")
    assert client.get(f"/api/v1/lots/{lot_id}/claim-pack.zip").status_code == 409  # nothing failed yet
    insp_id = _inspect_to_verdict(client, codes[0])  # FAIL; its run captured frame 110 (the stain's photo)

    # Neither an automatic FAIL nor a signed roll claim bypasses the delivery decision.
    login(client, "merchandiser")
    assert client.get(f"/api/v1/lots/{lot_id}/claim-pack.zip").status_code == 409
    login(client, "supervisor")
    assert (
        client.post(
            f"/api/v1/inspections/{insp_id}/decision", json={"final_verdict": "REJECT", "reason": "bad roll"}
        ).status_code
        == 200
    )
    lot_url = f"/api/v1/lots/{lot_id}"
    invalid = client.post(lot_url + "/decision", json={"decision": "ACCEPT", "reason": "Accept delivery"})
    assert invalid.status_code == 409
    assert "Accept with rejects" in invalid.json()["detail"]
    assert client.get(lot_url).json()["decision"] is None
    decided = client.post(lot_url + "/decision", json={"decision": "ACCEPT_WITH_REJECTS", "reason": "exclude bad roll"})
    assert decided.status_code == 200 and decided.json()["claim_eligible"] is True
    assert (
        client.post(
            f"/api/v1/lots/{lot_id}/decision", json={"decision": "REJECT", "reason": "changed mind"}
        ).status_code
        == 409
    )

    login(client, "store")
    assert client.get(f"/api/v1/lots/{lot_id}/claim-pack.zip").status_code == 403
    login(client, "merchandiser")
    cards = client.get("/api/v1/suppliers/scorecard").json()
    mill = next(m for m in cards if m["rolls_inspected"])
    assert (mill["qc_accepted"], mill["qc_decided"], mill["qc_acceptance_rate"]) == (0, 1, 0.0)
    delivery = next(d for d in mill["deliveries"] if d["lot_id"] == lot_id)
    assert delivery["claim_eligible"] is True and delivery["lot_decision"] == "ACCEPT_WITH_REJECTS"
    r = client.get(f"/api/v1/lots/{lot_id}/claim-pack.zip")
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/zip"
    assert "claim-pack-CH-CLAIM-1.zip" in r.headers["content-disposition"]
    z = zipfile.ZipFile(io.BytesIO(r.content))
    names = set(z.namelist())
    assert {"claim_letter.pdf", f"rolls/{codes[0]}/report.pdf"} <= names
    assert not names.intersection({"manifest.json", "SHA256SUMS.txt"})
    assert any(n.startswith(f"photos/{codes[0]}/") and n.endswith(".jpg") for n in names)
    assert z.read("claim_letter.pdf").startswith(b"%PDF")
    with get_sessionmaker()() as db:
        entry = db.scalar(select(AuditLog).where(AuditLog.action == "claim.pack"))
        assert entry is not None and entry.after is not None
        assert entry.after["inspections"] == {codes[0]: insp_id}
        assert entry.after["zip_sha256"] == hashlib.sha256(r.content).hexdigest()


def test_claim_remains_bound_to_signed_inspection(client: TestClient) -> None:
    lot_id, (code,) = _lot(client, "HISTORY", 1)
    first = _inspect_to_verdict(client, code)
    login(client, "supervisor")
    assert (
        client.post(
            f"/api/v1/inspections/{first}/decision", json={"final_verdict": "REJECT", "reason": "defect"}
        ).status_code
        == 200
    )
    url = f"/api/v1/lots/{lot_id}"
    assert client.post(url + "/decision", json={"decision": "REJECT", "reason": "defect"}).status_code == 200
    login(client, "merchandiser")
    original = client.get(url + "/claim-pack.zip")
    assert original.status_code == 200
    second = _inspect_to_verdict(client, code)
    login(client, "merchandiser")
    current = client.get(url + "/verdict").json()
    assert current["rolls"][0]["inspection_id"] == second
    assert current["claim_eligible"]
    assert client.get(url + "/claim-pack.zip").content == original.content
    assert client.get(url + "/claim-pack.zip?version=1").content == original.content
    assert client.get(url + "/claim-pack.zip?version=2").status_code == 404
    assert client.get("/api/v1/suppliers/scorecard").json()
    with get_sessionmaker()() as db:
        entries = list(db.scalars(select(AuditLog).where(AuditLog.action == "claim.pack")))
        assert all(e.after and e.after["inspections"] == {code: first} for e in entries)


def test_new_revision_preserves_cutting_receipt_and_needs_fresh_review(client: TestClient) -> None:
    lot_id, (code,) = _lot(client, "REVISION", 1)
    run = _inspect_to_verdict(client, code)
    url = f"/api/v1/inspections/{run}"
    login(client, "supervisor")
    assert client.get("/api/v1/lots?progress=awaiting_qc").json()[0]["rolls_inspected"] == 1
    assert client.post(url + "/decision", json={"final_verdict": "ACCEPT", "reason": "checked"}).status_code == 200
    assert client.get("/api/v1/lots?progress=decided").json()[0]["rolls_decided"] == 1
    assert client.post(url + "/cutting/approve").status_code == 200
    login(client, "cutting")
    acknowledgment = client.post(url + "/cutting/acknowledge").json()
    assert acknowledgment["status"] == "acknowledged"
    login(client, "store")
    rolls_url = f"/api/v1/rolls?lot_id={lot_id}"
    roll = client.get(rolls_url).json()[0]
    changes = f"/api/v1/rolls/{roll['id']}/corrections"
    req = client.post(
        changes, json=dict(mill_roll_no="R0", declared_length_yd=99, declared_width_in=55, reason="correct measurement")
    )
    assert req.status_code == 201
    login(client, "cutting")
    assert client.get(rolls_url).json()[0]["pending_correction"] is None
    login(client, "supervisor")
    lot_url = f"/api/v1/lots/{lot_id}"
    accept = {"decision": "ACCEPT", "reason": "checked"}
    assert client.post(lot_url + "/decision", json=accept).status_code == 409
    assert client.post(changes + "/review", json={"request_id": req.json()["id"], "approve": True}).status_code == 200
    current = client.get(rolls_url).json()[0]
    assert current["revision"] == 2 and current["supervisor_decision"] is None
    assert client.get(lot_url).json()["rolls_inspected"] == 0
    assert client.get(lot_url + "/verdict").json()["status"] == "PENDING_ROLLS"
    assert client.post(lot_url + "/decision", json=accept).status_code == 409
    assert client.get(url).json()["roll"]["declared_length_yd"] == 100
    previous = client.get(url + "/cutting").json()
    assert previous["approval_block_reason"] == "superseded"
    assert previous["acknowledged_at"] == acknowledgment["acknowledged_at"]
    assert client.get("/api/v1/cutting").json() == []
    fresh = _inspect_to_verdict(client, code)
    login(client, "supervisor")
    assert client.get(f"/api/v1/inspections/{fresh}").json()["roll"]["declared_length_yd"] == 99
    assert client.get(lot_url).json()["rolls_inspected"] == 1
    assert client.get(lot_url).json()["rolls_decided"] == 0


@pytest.mark.parametrize("legacy", [False, True])
def test_reinspection_cannot_release_roll_signed_for_return(client: TestClient, legacy: bool) -> None:
    lot_id, (returned_code, kept_code) = _lot(client, "CH-PARTIAL-RETURN", 2)
    returned_id = _inspect_to_verdict(client, returned_code)
    kept_id = _inspect_to_verdict(client, kept_code)
    login(client, "supervisor")
    for inspection_id, decision in [(returned_id, "REJECT"), (kept_id, "ACCEPT_WITH_CLAIM")]:
        response = client.post(
            f"/api/v1/inspections/{inspection_id}/decision", json={"final_verdict": decision, "reason": "QC review"}
        )
        assert response.is_success, response.text
    lot_url = f"/api/v1/lots/{lot_id}"
    assert client.post(
        lot_url + "/decision", json={"decision": "ACCEPT_WITH_REJECTS", "reason": "One roll for return"}
    ).is_success
    if legacy:
        with get_sessionmaker()() as db:
            lot = db.get(Lot, UUID(lot_id))
            assert lot is not None
            lot.decision_snapshot = None
            db.commit()
    login(client, "merchandiser")
    claim_url = lot_url + "/claim-pack.zip"
    claim = client.get(claim_url)
    assert claim.is_success, claim.text

    fresh_id = _inspect_to_verdict(client, returned_code)
    login(client, "supervisor")
    roll_url = f"/api/v1/inspections/{fresh_id}"
    assert client.post(roll_url + "/decision", json={"final_verdict": "ACCEPT", "reason": "Rechecked"}).is_success
    cutting_url = roll_url + "/cutting"
    sheet = client.get(cutting_url).json()
    assert sheet["approval_block_reason"] == "lot_roll_rejected"
    assert client.post(cutting_url + "/approve").status_code == 409

    kept_cutting_url = f"/api/v1/inspections/{kept_id}/cutting"
    assert client.post(kept_cutting_url + "/approve").is_success
    # A plan approved before this fix also needs to be filtered out of cutting work.
    with get_sessionmaker()() as db:
        lot = db.get(Lot, UUID(lot_id))
        assert lot is not None
        db.add(
            CuttingPlan(
                inspection_id=UUID(fresh_id),
                source_hash=sheet["source_hash"],
                plan=sheet["plan"],
                approved_at=datetime.now(UTC),
                approved_by=lot.decision_by,
            )
        )
        db.commit()

    login(client, "cutting")
    assert [row["inspection_id"] for row in client.get("/api/v1/cutting").json()] == [kept_id]
    assert client.post(cutting_url + "/acknowledge").status_code == 409
    assert client.post(cutting_url + "/complete").status_code == 409
    assert client.post(kept_cutting_url + "/acknowledge").is_success
    if not legacy and (pdftotext := shutil.which("pdftotext")):
        pdf = client.get(cutting_url + ".pdf?lang=en")
        assert pdf.is_success
        output = subprocess.run(  # noqa: S603 - fixed command with an isolated test PDF
            [pdftotext, "-", "-"], input=pdf.content, capture_output=True, check=True
        ).stdout.decode()
        assert "DO NOT CUT. This roll is marked for return in the delivery decision." in output

    login(client, "merchandiser")
    assert client.get(claim_url).content == claim.content


def test_first_claim_after_reinspection_and_later_evidence_versions(client: TestClient) -> None:
    import io
    import zipfile

    from threadeye.db.models import ClaimArchive, OperationRun
    from threadeye.services import storage

    lot_id, (code,) = _lot(client, "CH-LATE-CLAIM", 1)
    first = _inspect_to_verdict(client, code)
    login(client, "supervisor")
    assert client.post(
        f"/api/v1/inspections/{first}/decision", json={"final_verdict": "REJECT", "reason": "hole"}
    ).is_success
    url = f"/api/v1/lots/{lot_id}"
    assert client.post(url + "/decision", json={"decision": "REJECT", "reason": "hole"}).is_success
    second = _inspect_to_verdict(client, code)
    login(client, "supervisor")
    assert client.post(
        f"/api/v1/inspections/{second}/decision", json={"final_verdict": "ACCEPT", "reason": "checked"}
    ).is_success
    login(client, "merchandiser")
    download = url + "/claim-pack.zip"
    original = client.get(download)
    assert original.headers["X-Claim-Version"] == "1"
    with get_sessionmaker()() as db:
        lot = db.get(Lot, UUID(lot_id))
        assert lot and lot.decision_by
        storage.put(db, "fixtures/clip.mp4", b"sample evidence", "video/mp4")
        db.add(
            OperationRun(
                kind="clip",
                status="completed",
                inspection_id=UUID(first),
                actor_id=lot.decision_by,
                inputs={},
                result={"storage_key": "fixtures/clip.mp4"},
            )
        )
        db.commit()
    latest = client.get(download)
    assert latest.headers["X-Claim-Version"] == "2"
    assert any(f.endswith(".mp4") for f in zipfile.ZipFile(io.BytesIO(latest.content)).namelist())
    assert client.get(download + "?version=1").content == original.content
    assert client.get(url + "/verdict").json()["claim_versions"] == [2, 1]
    with get_sessionmaker()() as db:
        archive = db.get(ClaimArchive, (UUID(lot_id), 1))
        assert archive and archive.manifest["inspections"] == {code: first}
        storage.put(db, f"claims/{lot_id}/1-{archive.sha256}.zip", b"damaged", "application/zip")
        db.commit()
    assert client.get(download + "?version=1").status_code == 409
    assert client.get(download).content == latest.content
