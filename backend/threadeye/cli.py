"""``threadeye`` command-line tool."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any


def _export_openapi(args: argparse.Namespace) -> int:
    from threadeye.api.app import create_app

    spec = create_app().openapi()
    text = json.dumps(spec, indent=2, ensure_ascii=False) + "\n"
    if args.output == "-":
        sys.stdout.write(text)
    else:
        Path(args.output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.output).write_text(text, encoding="utf-8")
        print(f"wrote {args.output} ({len(spec.get('paths', {}))} paths)")
    return 0


def _validate_dataset(args: argparse.Namespace) -> int:
    from threadeye.datasets.contracts import format_report, validate_dataset

    report, _ = validate_dataset(args.directory, require_media=not args.no_media)
    format_report(report)
    return 0 if report.ok else 1


def _migrate(args: argparse.Namespace) -> int:
    from alembic import command

    from threadeye.db.migrate import alembic_config

    # sql=True prints the statements instead of connecting, so the schema can be created
    # through Supabase's Management API (`supabase db query`), which needs no DB password.
    command.upgrade(alembic_config(), "head", sql=args.sql)
    return 0


def _backfill_roll_codes(_: argparse.Namespace) -> int:
    from threadeye.db.session import get_sessionmaker
    from threadeye.services.receiving import backfill_roll_codes

    with get_sessionmaker().begin() as db:
        changes = backfill_roll_codes(db)
    for old_code, new_code in changes:
        print(f"{old_code} -> {new_code}")
    print(f"Updated {len(changes)} roll codes.")
    return 0


def _seed_demo_users(args: argparse.Namespace) -> int:
    from threadeye.security.seed import seed_demo_users, seed_demo_users_sql
    from threadeye.settings import get_settings

    password = get_settings().demo_password
    if not password:
        print("THREADEYE_DEMO_PASSWORD is not set; skipping demo users", file=sys.stderr)
        return 1
    if args.sql:
        print(seed_demo_users_sql(password))
        return 0

    from threadeye.db.session import get_sessionmaker

    with get_sessionmaker()() as db:
        created = seed_demo_users(db, password)
    print(f"demo users created: {', '.join(created) if created else 'none (already present)'}")
    return 0


def _seed_sample_data(_: argparse.Namespace) -> int:
    from threadeye.db.session import get_sessionmaker
    from threadeye.services.receiving import seed_sample_data

    with get_sessionmaker()() as db:
        created = seed_sample_data(db)
    print(f"sample data created: {', '.join(created) if created else 'none (already present)'}")
    return 0


def _run_sample(args: argparse.Namespace) -> int:
    import json as _json

    from threadeye.core.scoring.profile import default_profile, simulator_parity_profile
    from threadeye.services.benchmark import run_roll

    profile = simulator_parity_profile() if args.profile == "parity" else default_profile()
    run = run_roll(args.directory, preset=args.preset, profile=profile, use_video=args.video)
    s, e, ev = run.score, run.expected, run.evaluation
    if args.json:
        print(
            _json.dumps(
                {
                    "dataset": run.dataset,
                    "provider": run.provider_label,
                    "simulated": True,
                    "preset": dict(run.preset),
                    "profile": run.profile_name,
                    "frames": run.frames,
                    "frames_sampled": run.frames_sampled,
                    "coverage_pct": run.coverage_pct,
                    "score": {"points": s.total_points, "per_100": round(s.per_100, 2), "verdict": s.verdict},
                    "expected": e,
                    "matches_expected": run.matches_expected,
                    "evaluation": ev.as_dict(),
                    "defects": run.defects,
                },
                indent=2,
            )
        )
    else:
        print(
            f"SIMULATED DETECTIONS ({run.provider_label}, not AI) · dataset {run.dataset} · profile {run.profile_name}"
        )
        print(
            f"frames {run.frames}, sampled {run.frames_sampled} "
            f"({run.frames_sampled / max(run.frames, 1):.1%}), roll coverage {run.coverage_pct}%"
        )
        print(f"\n{'defect':<7}{'kind':<14}{'class':<14}{'yd':>8}{'len in':>8}{'pts':>5}  explanation")
        for d in run.defects:
            kind = d["nondefect_category"] or "defect"
            print(
                f"{d['defect_no']:<7}{kind:<14}{d['current_cls']:<14}{d['center_yd']:>8.3f}"
                f"{d['length_in']:>8.2f}{d['points'] or 0:>5}  {d['explanation']}"
            )
        print("\nper yard: " + ", ".join(f"yd{c}={p}" for c, p in s.cells.items()))
        for line in s.explanation[-1:]:
            print(line)
        print(
            f"expected (roll_meta): {e['total_points']} points, {e['points_per_100_sq_yd']} → {e['verdict']}"
            f"   {'MATCH' if run.matches_expected else 'MISMATCH'}"
        )
        print(
            f"detection vs answer key: precision {ev.precision:.2f}, recall {ev.recall:.2f}, F1 {ev.f1:.2f}, "
            f"FP {ev.fp} {ev.fp_by_type or ''}, missed {ev.missed or 'none'}"
        )
        if ev.nondefects_ignored:
            print(f"non-defects shown but not scored: {ev.nondefects_ignored}")
    return 1 if args.expect and not run.matches_expected else 0


def _cloud_check(_: argparse.Namespace) -> int:
    from threadeye.db.cloud_check import run_cloud_check

    report = run_cloud_check()
    print(report.render())
    return 0 if report.ok else 1


def _bulk_session() -> Any:
    """A session for moving large files (videos, models) to or from Supabase: through the session pooler or
    direct connection (THREADEYE_MIGRATION_DATABASE_URL). The transaction pooler stalls on inserts of tens of
    MB (a 70 MB insert was still running after 5 minutes; through the session pooler it took 31 s)."""
    from sqlalchemy.orm import sessionmaker

    from threadeye.db.session import make_engine
    from threadeye.settings import get_settings

    url = get_settings().ddl_database_url.replace(":6543/", ":5432/")
    return sessionmaker(bind=make_engine(url, cloud=True, serverless=True), expire_on_commit=False)()


def _upload_video(args: argparse.Namespace) -> int:
    """Cloud profile: keep a simulated roll's video in the shared database, for hosts without local files."""
    from threadeye.services import storage
    from threadeye.settings import get_settings

    if not get_settings().is_cloud:
        print("upload-video is for the cloud profile: run `make cloud-upload-video`")
        return 1
    directory = Path(args.directory)
    video = directory / "roll_video.mp4"
    if not video.is_file():
        print(f"{video} not found")
        return 1
    data = video.read_bytes()
    key = storage.video_key(directory.name)
    sha = _put_in_pieces(key, data, "video/mp4")  # piece by piece: one large insert stalls on a home link
    print(f"uploaded {video} ({len(data) / 1e6:.1f} MB, sha256 {sha[:16]}) as {key}")
    return 0


MODEL_KEY = "models/current"
MODEL_STAGING = "models/staging"
MODEL_FILES = ("model_info.json", "test_report.json")
CHUNK = 2 << 20
"""Large files go up in pieces of this size, each its own short transaction, retried on a dropped link: one
36 MB insert stalled for over 10 minutes on a home connection (2026-10-21, ~180 KB/s, links dropping)."""


def _put_in_pieces(key: str, data: bytes, content_type: str, attempts: int = 6) -> str:
    """Store ``data`` under ``key`` piece by piece and check it whole on the server; returns its SHA-256."""
    import hashlib
    import time

    from sqlalchemy import text

    sha = hashlib.sha256(data).hexdigest()

    def run(sql: str, **params: Any) -> Any:
        for attempt in range(attempts):
            try:
                with _bulk_session() as db:
                    db.execute(text("SET LOCAL statement_timeout = '5min'"))
                    res = db.execute(text(sql), params)
                    out = res.first() if res.returns_rows else None
                    db.commit()
                    return out
            except Exception as exc:
                if attempt == attempts - 1:
                    raise
                print(f"    retry ({type(exc).__name__}): {str(exc).splitlines()[0][:80]}")
                time.sleep(5 * (attempt + 1))
        return None

    run(
        "INSERT INTO threadeye.blobs (key, data, sha256, size, content_type) VALUES (:k, '', '', 0, :ct) "
        "ON CONFLICT (key) DO UPDATE SET data = '', sha256 = '', size = 0, content_type = :ct",
        k=key,
        ct=content_type,
    )
    for i in range(0, len(data), CHUNK):
        run("UPDATE threadeye.blobs SET data = data || :d WHERE key = :k", d=data[i : i + CHUNK], k=key)
        print(f"    {min(i + CHUNK, len(data)) / 1e6:.0f}/{len(data) / 1e6:.0f} MB")
    got = run("SELECT encode(sha256(data), 'hex'), length(data) FROM threadeye.blobs WHERE key = :k", k=key)
    if got is None or got[0] != sha or got[1] != len(data):
        raise RuntimeError(f"{key}: the server holds {got}, expected sha256 {sha[:16]} and {len(data)} bytes")
    run("UPDATE threadeye.blobs SET sha256 = :s, size = :n WHERE key = :k", s=sha, n=len(data), k=key)
    return sha


def _upload_model(args: argparse.Namespace) -> int:
    """Cloud profile: keep the trained detector (ONNX + model card) in Supabase for the demo laptops."""
    from sqlalchemy import delete, text

    from threadeye.db.models import Blob
    from threadeye.settings import get_settings

    if not get_settings().is_cloud:
        print("upload-model is for the cloud profile: run `make cloud-upload-model`")
        return 1
    directory = Path(args.directory)
    onnx = sorted(directory.glob("threadeye_*.onnx"))
    if len(onnx) != 1 or not all((directory / f).is_file() for f in MODEL_FILES):
        print(f"{directory} needs one threadeye_*.onnx and {', '.join(MODEL_FILES)}")
        return 1
    # Up to a staging key first, piece by piece and checked; then the current model is swapped in one short
    # transaction, so a broken upload never leaves a half model as the current one.
    files = (onnx[0], *(directory / n for n in MODEL_FILES))
    for f in files:
        data = f.read_bytes()
        sha = _put_in_pieces(f"{MODEL_STAGING}/{f.name}", data, "application/octet-stream")
        print(f"  {f.name}: {len(data) / 1e6:.1f} MB, sha256 {sha[:16]} (staged)")
    with _bulk_session() as db:
        db.execute(delete(Blob).where(Blob.key.like(f"{MODEL_KEY}/%")))
        db.execute(
            text("UPDATE threadeye.blobs SET key = :cur || substr(key, length(:stg) + 1) WHERE key LIKE :pat"),
            {"cur": MODEL_KEY, "stg": MODEL_STAGING, "pat": f"{MODEL_STAGING}/%"},
        )
        db.commit()
    print(f"uploaded the model in {directory} as {MODEL_KEY}/")
    return 0


def _fetch_demo_assets(args: argparse.Namespace) -> int:
    """Cloud profile: download what git does not carry (roll videos, the trained model) to this machine.
    Files already here with the same SHA-256 are kept."""
    import hashlib
    import os

    from sqlalchemy import select

    from threadeye.db.models import Blob
    from threadeye.services import storage
    from threadeye.settings import get_settings

    if not get_settings().is_cloud:
        print("fetch-demo-assets reads Supabase: use the cloud profile (.env.cloud)")
        return 1

    def same(path: Path, sha: str) -> bool:
        return path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == sha

    def write(path: Path, data: bytes) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".part")
        tmp.write_bytes(data)
        os.replace(tmp, path)

    data_dir, model_dir = Path(args.data), Path(args.model_dir)
    from threadeye.services.model_activation import validated_local_model

    pinned = validated_local_model(model_dir)
    wanted: dict[str, Path] = {}
    for meta in sorted(data_dir.glob("*/roll_meta.json")):
        wanted[storage.video_key(meta.parent.name)] = meta.parent / "roll_video.mp4"
    missing = 0
    with _bulk_session() as db:
        rows = [] if pinned else db.execute(select(Blob.key, Blob.sha256).where(Blob.key.like(f"{MODEL_KEY}/%"))).all()
        for key, _ in rows:
            wanted[key] = model_dir / key.rsplit("/", 1)[1]
        shas = dict(db.execute(select(Blob.key, Blob.sha256).where(Blob.key.in_(list(wanted)))).all())
        for key, path in wanted.items():
            if key not in shas:
                if key.startswith("datasets/"):
                    print(f"  {path}: not in Supabase (fine if this roll has no video)")
                continue
            if same(path, shas[key]):
                print(f"  {path}: up to date")
                continue
            write(path, storage.get(db, key))
            print(f"  {path}: downloaded ({path.stat().st_size / 1e6:.1f} MB)")
    if pinned:
        print("  retained locally validated model (local_activation.json); shared model download skipped")
    elif not rows:
        print("  no trained model in Supabase yet (run `make cloud-upload-model` on the training laptop)")
        missing = 1
    return missing


def _fetch_training_checkpoints(args: argparse.Namespace) -> int:
    """Cloud profile: download the checkpoint copies a Kaggle training session sent to Supabase."""
    from sqlalchemy import select

    from threadeye.db.models import Blob
    from threadeye.settings import get_settings

    if not get_settings().is_cloud:
        print("fetch-training-checkpoints reads Supabase: use the cloud profile (.env.cloud)")
        return 1
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    with _bulk_session() as db:
        rows = db.execute(select(Blob.key, Blob.size, Blob.created_at).where(Blob.key.like("models/training/%"))).all()
        for key, size, at in rows:
            path = out / key.removeprefix("models/training/")
            path.parent.mkdir(parents=True, exist_ok=True)
            blob = db.get(Blob, key)
            assert blob is not None
            path.write_bytes(blob.data)
            print(f"  {path} ({size / 1e6:.0f} MB, sent {at:%Y-%m-%d %H:%M} UTC)")
    if not rows:
        print("  no checkpoint copies in Supabase")
    return 0


def _spike_pdf(args: argparse.Namespace) -> int:
    from threadeye.reports.spike import build_spike_pdf

    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(build_spike_pdf())
    print(f"wrote {out}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="threadeye", description="ThreadEye AI tools")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("export-openapi", help="write the OpenAPI contract")
    p.add_argument("output", nargs="?", default="-")
    p.set_defaults(fn=_export_openapi)

    p = sub.add_parser("validate-dataset", help="check a simulator dataset against the data contracts")
    p.add_argument("directory")
    p.add_argument("--no-media", action="store_true", help="allow missing video/preview (CSV fixtures)")
    p.set_defaults(fn=_validate_dataset)

    p = sub.add_parser("migrate", help="apply database migrations (alembic upgrade head)")
    p.add_argument("--sql", action="store_true", help="print the SQL instead of connecting")
    p.set_defaults(fn=_migrate)

    p = sub.add_parser(
        "backfill-roll-codes", help="update existing roll codes and retain their printed codes as aliases"
    )
    p.set_defaults(fn=_backfill_roll_codes)

    p = sub.add_parser("seed-demo-users", help="create one demo account per role (password from env)")
    p.add_argument("--sql", action="store_true", help="print the SQL instead of connecting")
    p.set_defaults(fn=_seed_demo_users)

    p = sub.add_parser(
        "seed-sample-data",
        help="rule profiles, a machine, sample records and common mill names",
    )
    p.set_defaults(fn=_seed_sample_data)

    p = sub.add_parser("run-sample", help="run a simulated roll headless and score it (SIMULATED, not AI)")
    p.add_argument("directory")
    p.add_argument("--preset", choices=["perfect", "realistic"], default="perfect")
    p.add_argument("--profile", choices=["parity", "default"], default="parity")
    p.add_argument("--video", action="store_true", help="decode roll_video.mp4 (needs the vision extra)")
    p.add_argument("--json", action="store_true")
    p.add_argument("--expect", action="store_true", help="exit 1 unless the score equals roll_meta.expected_score")
    p.set_defaults(fn=_run_sample)

    p = sub.add_parser("cloud-check", help="verify a cloud database: schema, guards, audit chain")
    p.set_defaults(fn=_cloud_check)

    p = sub.add_parser("upload-video", help="cloud: store a simulated roll's video in Supabase")
    p.add_argument("directory")
    p.set_defaults(fn=_upload_video)

    p = sub.add_parser("upload-model", help="cloud: store the trained model (ONNX + model card) in Supabase")
    p.add_argument("directory")
    p.set_defaults(fn=_upload_model)

    p = sub.add_parser("fetch-demo-assets", help="cloud: download roll videos and the trained model to this machine")
    p.add_argument("--data", default="../data")
    p.add_argument("--model-dir", default="../data/model")
    p.set_defaults(fn=_fetch_demo_assets)

    p = sub.add_parser("fetch-training-checkpoints", help="cloud: download checkpoints a Kaggle session sent")
    p.add_argument("--out", default="../data/training_checkpoints")
    p.set_defaults(fn=_fetch_training_checkpoints)

    p = sub.add_parser("spike-pdf", help="render the Bangla shaping spike PDF")
    p.add_argument("output", nargs="?", default="out/spike_bangla.pdf")
    p.set_defaults(fn=_spike_pdf)

    args = parser.parse_args(argv)
    return int(args.fn(args))


if __name__ == "__main__":
    raise SystemExit(main())
