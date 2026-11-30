"""Inspect a recorded MP4 and prepare it for roll inspection on this host."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import shutil
import subprocess
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

from threadeye.datasets.contracts import FRAMES_COLUMNS, GT_COLUMNS, NUISANCE_COLUMNS, validate_dataset
from threadeye.services import datasets

MAX_UPLOAD_BYTES = 100 * 1024 * 1024


class VideoUploadError(ValueError):
    pass


@dataclass(frozen=True)
class VideoInfo:
    seconds: float
    width_px: int
    height_px: int
    fps: float
    frames: int
    tags: dict[str, str]
    demo: datasets.DatasetInfo | None = None
    calibrated_source: datasets.DatasetInfo | None = None


def calibration_sources() -> Path:
    """Operator-installed source bundles beside the local upload cache."""
    return datasets.upload_root().parent / "roll-video-sources"


def _calibrated_source(path: Path) -> datasets.DatasetInfo | None:
    size = path.stat().st_size
    candidates = []
    for source in datasets.list_datasets(calibration_sources()):
        original = source.path / "roll_video.mp4"
        if original.is_file() and original.stat().st_size == size:
            candidates.append((source, original))
    if not candidates:
        return None
    with path.open("rb") as video:
        fingerprint = hashlib.file_digest(video, "sha256").digest()
    for source, original in candidates:
        with original.open("rb") as video:
            if hashlib.file_digest(video, "sha256").digest() == fingerprint:
                return source
    return None


def _bundled_demo(path: Path) -> datasets.DatasetInfo | None:
    try:
        assets = json.loads((datasets.root() / "demo-assets.json").read_text(encoding="utf-8"))["files"]
        size = path.stat().st_size
        candidates = [entry for entry in assets if entry["bytes"] == size and entry["path"].endswith("/roll_video.mp4")]
        if candidates:
            with path.open("rb") as video:
                digest = hashlib.file_digest(video, "sha256").hexdigest()
            for entry in candidates:
                if entry["sha256"] == digest:
                    return datasets.get_dataset(Path(entry["path"]).parent.name)
    except (OSError, KeyError, ValueError, TypeError, datasets.DatasetNotFound):
        return None
    return None


def probe(path: Path) -> VideoInfo:
    if path.suffix.lower() != ".mp4":
        raise VideoUploadError("use an H.264 MP4 video")
    ffprobe = shutil.which("ffprobe")
    if ffprobe is None:
        raise VideoUploadError("ffprobe is required to inspect uploaded videos on this host")
    try:
        result = subprocess.run(  # noqa: S603
            [
                ffprobe,
                "-v",
                "error",
                "-show_format",
                "-show_streams",
                "-of",
                "json",
                str(path),
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise VideoUploadError("ffprobe could not inspect this MP4; use a readable H.264 video") from exc
    try:
        data = json.loads(result.stdout)
        video = next(stream for stream in data["streams"] if stream.get("codec_type") == "video")
        if video.get("codec_name") != "h264":
            raise VideoUploadError("use an H.264 MP4 video")
        width = int(video["width"])
        height = int(video["height"])
        fps = float(Fraction(video.get("avg_frame_rate") or video["r_frame_rate"]))
        seconds = float(data["format"]["duration"])
        frames = int(video.get("nb_frames") or round(seconds * fps))
    except (KeyError, StopIteration, TypeError, ValueError, ZeroDivisionError, json.JSONDecodeError) as exc:
        raise VideoUploadError("video metadata is incomplete or invalid") from exc

    if not (0 < seconds <= 1800 and 0 < fps <= 120 and 0 < width <= 4096 and 0 < height <= 4096):
        raise VideoUploadError("video duration, frame rate or resolution is outside the supported range")
    if not 2 <= frames <= 30000:
        raise VideoUploadError("video must contain between 2 and 30,000 frames")

    tags = {str(k).lower(): str(v) for stream in data["streams"] for k, v in stream.get("tags", {}).items()}
    tags.update({str(k).lower(): str(v) for k, v in data["format"].get("tags", {}).items()})
    if tags.get("threadeye_media_role", "").lower() == "inspection_playback":
        raise VideoUploadError("This file is a viewer playback export. Upload the original camera video.")
    return VideoInfo(seconds, width, height, fps, frames, tags, _bundled_demo(path), _calibrated_source(path))


def write_track(folder: Path, info: VideoInfo, length_yd: float, width_in: float, simulated: bool) -> None:
    if info.calibrated_source:
        _write_calibrated_track(folder, info, info.calibrated_source, length_yd, width_in, simulated)
        return
    width_cm = width_in * 2.54
    px_per_cm = info.width_px / width_cm
    px_per_yard = px_per_cm * 91.44
    view_yd = info.height_px / px_per_yard
    travel = length_yd - view_yd
    if not math.isfinite(travel) or travel <= 0:
        raise VideoUploadError("declared roll length must exceed the fabric length visible in one frame")
    speed = travel * 0.9144 * 60 / ((info.frames - 1) / info.fps)
    meta = {
        "simulated": simulated,
        "mode": "clean",
        "source": "uploaded_recording",
        "note": "Uploaded recording; yard positions estimated from declared dimensions and constant roll speed.",
        "view_region": {"x": 0, "y": 0, "w": info.width_px, "h": info.height_px},
        "frame_size": [info.width_px, info.height_px],
        "fabric_width_cm": width_cm,
        "fabric_width_in": width_in,
        "roll_length_yd": length_yd,
        "px_per_cm": px_per_cm,
        "selvage_band_px": 0,
        "fps": info.fps,
        "frames": info.frames,
        "expected_score": {"total_points": 0, "points_per_100_sq_yd": 0, "threshold": 40, "verdict": "PASS"},
    }
    (folder / "roll_meta.json").write_text(json.dumps(meta), encoding="utf-8")
    with (folder / "frames.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(FRAMES_COLUMNS)
        for frame in range(info.frames):
            top = travel * frame / (info.frames - 1)
            writer.writerow((frame, frame / info.fps, top * px_per_yard, top, top + view_yd, speed, "running", 0, 0))
    _write_empty_labels(folder)


def _write_calibrated_track(
    folder: Path, info: VideoInfo, source: datasets.DatasetInfo, length_yd: float, width_in: float, simulated: bool
) -> None:
    if (length_yd, width_in) != (source.roll_length_yd, source.fabric_width_in) or simulated != source.is_simulated:
        raise VideoUploadError("Use the dimensions and camera source from the registered video calibration.")
    _, parsed = validate_dataset(source.path)
    if (
        parsed is None
        or parsed.meta.frames != info.frames
        or not math.isclose(parsed.meta.fps, info.fps, abs_tol=0.001)
    ):
        raise VideoUploadError("The registered camera frame calibration does not match this video.")
    view = parsed.meta.view_region
    if view.x + view.w > info.width_px or view.y + view.h > info.height_px:
        raise VideoUploadError("The registered camera view is outside this video.")
    meta = parsed.meta.model_dump(mode="json")
    meta.update(
        simulated=source.is_simulated,
        source="uploaded_calibrated_recording",
        video="roll_video.mp4",
        frame_size=[info.width_px, info.height_px],
        note="Uploaded recording using the registered camera frame positions and calibration.",
        defect_count=0,
        nuisance_count=0,
        classes=[],
        expected_score={"total_points": 0, "points_per_100_sq_yd": 0, "threshold": 40, "verdict": "PASS"},
    )
    meta.pop("shared_video_bytes", None)
    meta.pop("shared_video_sha256", None)
    (folder / "roll_meta.json").write_text(json.dumps(meta), encoding="utf-8")
    shutil.copyfile(source.path / "frames.csv", folder / "frames.csv")
    _write_empty_labels(folder)


def _write_empty_labels(folder: Path) -> None:
    for filename, columns in (("ground_truth.csv", GT_COLUMNS), ("nuisance.csv", NUISANCE_COLUMNS)):
        with (folder / filename).open("w", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerow(columns)
