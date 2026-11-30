import hashlib
import json
from types import SimpleNamespace

import pytest

from threadeye.services import live
from threadeye.services.model_activation import ACTIVATION, MODEL_FILES, validated_local_model


def test_normal_shared_model_has_no_local_pin(tmp_path):
    assert not validated_local_model(tmp_path)


def test_local_pin_requires_passing_release_and_exact_all_artifacts(tmp_path):
    files = {name: name.encode() for name in MODEL_FILES}
    for name, data in files.items():
        (tmp_path / name).write_bytes(data)
    marker = {"release_passed": True, "sha256": {n: hashlib.sha256(b).hexdigest() for n, b in files.items()}}
    (tmp_path / ACTIVATION).write_text(json.dumps(marker))
    assert validated_local_model(tmp_path)
    (tmp_path / "model_info.json").write_bytes(b"changed")
    with pytest.raises(ValueError, match="changed or is missing"):
        validated_local_model(tmp_path)
    marker["release_passed"] = False
    (tmp_path / ACTIVATION).write_text(json.dumps(marker))
    with pytest.raises(ValueError, match="no passing release"):
        validated_local_model(tmp_path)


def test_open_inspection_can_resume_with_its_pinned_model_after_switch(tmp_path, monkeypatch):
    model = tmp_path / "threadeye_s.onnx"
    model.write_bytes(b"previous model")
    card = tmp_path / "model_info.json"
    card.write_text("{}")
    config = {"model_path": str(model), "info_path": str(card), "sha256": live._sha256(model)}
    inspection = SimpleNamespace(status="paused", provider_snapshot={"provider_id": "local_model", "config": config})
    monkeypatch.setattr(live, "_local_model_config", lambda: {"sha256": "new"})
    assert not live.model_outdated(inspection)

    model.write_bytes(b"replacement bytes")
    assert live.model_outdated(inspection)
