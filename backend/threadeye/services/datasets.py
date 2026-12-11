"""Simulated rolls that can be inspected: directories under ``THREADEYE_DATASETS_DIR``.

A roll directory holds the simulator's files (roll_meta.json, frames.csv, ...) and, for the live
screen, a browser-playable video. A roll with a ``HIDDEN`` file is not offered for new inspections (an old demo
roll kept for the tests); it can still be opened by id. This module only reads public facts about a roll (length, width,
frame count, video file). It never reads the answer key.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import uuid
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from threadeye.db.session import get_sessionmaker
from threadeye.services import storage
from threadeye.settings import get_settings
from threadeye.sources.simulated_roll import TrackFrameSource, VideoFileSource

logger = logging.getLogger(__name__)

DATASET_ID = re.compile(r"^[a-z0-9][a-z0-9_\-]{0,63}$")
# First match wins: a small web preview (scripts/make_web_preview.py) before the full-size video.
VIDEO_FILES = (("roll_web.webm", "video/webm"), ("roll_web.mp4", "video/mp4"), ("roll_video.mp4", "video/mp4"))
PREFERRED = ("linescan_roll", "sample_roll", "demo_roll")
HIDDEN = "HIDDEN"
UPLOAD_TRACK_FILES = ("roll_meta.json", "frames.csv", "ground_truth.csv", "nuisance.csv")


class DatasetNotFound(LookupError):
    pass


@dataclass(frozen=True)
class DatasetInfo:
    id: str
    path: Path
    roll_length_yd: float
    fabric_width_in: float
    fabric_width_cm: float
    frames: int
    fps: float
    mode: str
    note: str | None
    video_file: str | None
    video_type: str | None
    is_simulated: bool = True
    shared_video_bytes: int | None = None
    shared_video_sha256: str | None = None

    @property
    def video_path(self) -> Path | None:
        return self.path / self.video_file if self.video_file else None


def root() -> Path:
    return Path(get_settings().datasets_dir)


def upload_root() -> Path:
    if get_settings().is_serverless:
        return Path(tempfile.gettempdir()) / "threadeye-roll-uploads"
    return Path(get_settings().storage_dir) / "roll-uploads"


def upload_dataset_id(roll_id: uuid.UUID) -> str:
    return f"upload-{roll_id.hex}"


def upload_registry_key(roll_id: uuid.UUID) -> str:
    return f"roll-video:{roll_id.hex}"


def cleanup_lot_uploads(lot_id: uuid.UUID, roll_ids: list[uuid.UUID]) -> None:
    """Remove local upload files after a challan and its registered rolls are deleted."""
    root = upload_root()
    paths = [root / upload_dataset_id(roll_id) for roll_id in roll_ids]
    staging = root / ".staging"
    if staging.is_dir():
        paths.extend(actor_dir / lot_id.hex for actor_dir in staging.iterdir() if actor_dir.is_dir())

    for path in paths:
        try:
            if path.is_symlink() or path.is_file():
                path.unlink(missing_ok=True)
            elif path.exists():
                shutil.rmtree(path)
        except OSError:
            logger.exception("Could not remove deleted challan upload path %s", path)


def _info(directory: Path) -> DatasetInfo | None:
    try:
        meta: dict[str, Any] = json.loads((directory / "roll_meta.json").read_text(encoding="utf-8"))
        video = next(((name, kind) for name, kind in VIDEO_FILES if (directory / name).is_file()), (None, None))
        return DatasetInfo(
            id=directory.name,
            path=directory,
            roll_length_yd=float(meta["roll_length_yd"]),
            fabric_width_in=float(meta["fabric_width_in"]),
            fabric_width_cm=float(meta["fabric_width_cm"]),
            frames=int(meta["frames"]),
            fps=float(meta["fps"]),
            mode=str(meta.get("mode", "")),
            note=meta.get("fixture_note") or meta.get("note"),
            video_file=video[0],
            video_type=video[1],
            is_simulated=bool(meta.get("simulated", True)),
            shared_video_bytes=meta.get("shared_video_bytes"),
            shared_video_sha256=meta.get("shared_video_sha256"),
        )
    except (OSError, ValueError, KeyError, TypeError):
        return None


def list_datasets(base: Path | None = None) -> list[DatasetInfo]:
    base = base or root()
    if not base.is_dir():
        return []
    found = []
    for d in sorted(base.iterdir()):
        if (
            d.is_dir()
            and DATASET_ID.match(d.name)
            and (d / "roll_meta.json").is_file()
            and (d / "frames.csv").is_file()
            and not (d / HIDDEN).exists()
        ):
            info = _info(d)
            if info:
                found.append(info)
    # The line-scan roll first (the demo), then the first sample roll, the synthetic demo roll, the rest.
    return sorted(found, key=lambda i: (PREFERRED.index(i.id) if i.id in PREFERRED else len(PREFERRED), i.id))


def get_dataset(dataset_id: str, base: Path | None = None) -> DatasetInfo:
    if not DATASET_ID.match(dataset_id):
        raise DatasetNotFound(dataset_id)
    directory = (base or (upload_root() if dataset_id.startswith("upload-") else root())) / dataset_id
    info = _info(directory) if (directory / "frames.csv").is_file() else None
    if info is None and base is None and dataset_id.startswith("upload-") and get_settings().is_cloud:
        _cache_shared_track(directory)
        info = _info(directory)
    if info is None:
        raise DatasetNotFound(dataset_id)
    return info


def save_shared_upload(db: Session, dataset_id: str, folder: Path) -> None:
    size, sha256 = storage.put_video_parts(db, dataset_id, folder / "roll_video.mp4")
    meta_path = folder / "roll_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta.update(shared_video_bytes=size, shared_video_sha256=sha256)
    meta_path.write_text(json.dumps(meta), encoding="utf-8")
    for name in UPLOAD_TRACK_FILES:
        content_type = "application/json" if name.endswith(".json") else "text/csv"
        storage.put(db, f"datasets/{dataset_id}/{name}", (folder / name).read_bytes(), content_type)


def _cache_shared_track(directory: Path) -> None:
    try:
        with get_sessionmaker()() as db:
            files = {name: storage.get(db, f"datasets/{directory.name}/{name}") for name in UPLOAD_TRACK_FILES}
    except FileNotFoundError as exc:
        raise DatasetNotFound(directory.name) from exc
    directory.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory.parent) as scratch:
        temp = Path(scratch)
        for name, data in files.items():
            (temp / name).write_bytes(data)
        try:
            temp.rename(directory)
        except OSError:
            if _info(directory) is None:
                raise


def cache_shared_video(info: DatasetInfo) -> None:
    """Materialize a verified copy for code paths that decode from a local file."""
    target = info.path / "roll_video.mp4"
    if target.is_file() or not info.shared_video_bytes:
        return
    digest = hashlib.sha256()
    with tempfile.NamedTemporaryFile(dir=info.path, delete=False) as stream:
        temp = Path(stream.name)
        try:
            with get_sessionmaker()() as db:
                for part in storage.iter_video_parts(db, info.id, info.shared_video_bytes):
                    stream.write(part)
                    digest.update(part)
            if stream.tell() != info.shared_video_bytes or digest.hexdigest() != info.shared_video_sha256:
                raise OSError("uploaded video failed its integrity check")
            stream.flush()
            os.replace(temp, target)
        finally:
            temp.unlink(missing_ok=True)


@lru_cache(maxsize=8)
def _source(path: str, mtime: float) -> TrackFrameSource:
    return TrackFrameSource(path)


def track_source(info: DatasetInfo) -> TrackFrameSource:
    """Parsed positions of a roll, cached until frames.csv changes."""
    return _source(str(info.path), (info.path / "frames.csv").stat().st_mtime)


def video_source(info: DatasetInfo) -> VideoFileSource:
    """A roll whose frames are decoded here (for detectors that look at the image). One per runner:
    it reads the video sequentially and keeps its position."""
    cache_shared_video(info)
    return VideoFileSource(info.path)
