# ThreadEye AI

**কাপড় পরীক্ষার স্মার্ট সহকারী** · A fabric inspection assistant for garment factories in Bangladesh.

ThreadEye tracks each roll from an incoming challan to a signed QC decision, cutting instructions
and evidence for mill claims. Inspectors review detections against recorded video. Supervisors
decide whether to use each roll and sign off on the delivery separately. The interface and roll
reports support Bangla and English.

International AI Builders Congress 2026 · *Idea to Unicorn* · IndustrySphere AI → **Quality Vision**

[Live demo](https://threadeye-web.vercel.app) · [Judge walkthrough](docs/submission/judge-access-note.md) ·
[Presentation video](https://youtu.be/dFBMcYwV3NI) · [Run offline](#quick-start-edge-box-works-offline) ·
[Team setup](#team-demo-with-supabase) · [Troubleshooting](#troubleshooting)

## What runs the inspection

The five bundled videos simulate a camera feed. The **trained YOLOX-S detector** (`local_model`)
reads video pixels using ONNX Runtime on the CPU. The separate `simulated` detector uses an
answer key for repeatable tests. New inspections started through **Inspect a roll** require
`local_model`. The inspector selects a registered roll and machine, with no detector preset to choose.

| Environment | Database | Detector configuration |
|---|---|---|
| Laptop, `make demo` | Shared Supabase | Launcher selects `local_model` |
| Offline Docker | Local PostgreSQL | Set `local_model` as shown below. The example environment defaults to `simulated` |
| Vercel | Supabase | Deployment script bundles the model and sets `local_model` as the default |

A saved **Admin → Detectors** selection overrides the environment for new inspections. The
serverless setting is separate from the one used by a long-running API. Check the mode banner
for the current default and the inspection's provider badge or report for the detector actually
used. Existing inspections keep their provider, model and rule snapshots.

## Team demo with Supabase

From the repository root on a laptop with the team's private `.env.cloud` and an up-to-date database:

```bash
make demo
```

Open [localhost:3000](http://localhost:3000) and [sign in](http://localhost:3000/login).
The home page includes a 3D workflow preview. [Documentation](http://localhost:3000/docs)
shows live system details. Use the language and theme controls to switch languages or appearance.

**After pulling changes that include database migrations**, run the following once for that database
before starting the updated demo. `make demo` checks connectivity but does not migrate Supabase.

```bash
make cloud-migrate
make demo
```

- Use a Linux shell with Bash, Make, `setsid`, curl, Python 3, uv (backend Python 3.12),
  Node.js 20.9+ and pnpm 10. Install FFmpeg with `ffprobe` for local video uploads.
- The launcher syncs Python dependencies, installs missing frontend packages and checks the
  bundled assets. Incomplete checkouts can fetch assets from Supabase. The launcher starts
  FastAPI, the jobs worker and Next.js. Ctrl-C stops the processes it launched.
- Next.js proxies `/api` and `/health`. The API takes port 8099 or the next free port.
  Use the port printed at startup for direct API calls.
- This profile shares records, evidence photos and registered uploads with other teammates.
  Use the [offline stack](#quick-start-edge-box-works-offline) for experiments and disposable data.

### New Supabase project

```bash
make cloud-env       # create .env.cloud from a connection string entered privately
make cloud-setup     # migrate, seed demo users and check the database
```

For a new demo database that also needs example mills, a buyer, a machine and rule profiles,
run the following from the repository root after setup. Existing team databases usually have these.

```bash
(set -a && . ./.env.cloud && set +a && cd backend && .venv/bin/threadeye seed-sample-data)
```

Start the app with `make demo`. Tables are in the `threadeye` schema. Keep both environment files private. `make cloud-run`
uses the configured provider and an existing backend environment. Use `make demo` for the
trained-model setup. For terminal login, use the launcher's actual API port if it differs below.

```bash
API=http://127.0.0.1:8099 ./scripts/login.sh inspector
API=http://127.0.0.1:8099 ./scripts/login.sh admin --permissions
```

The helper stores a session cookie in `/tmp/threadeye_cookies.txt`. Treat it as a credential.

## Quick start (edge box, works offline)

Use Docker with Compose v2 and Make. Build once online. A normal clone contains the five videos,
stable model and model cards, about 200 MB in total. No separate download, Git LFS or Supabase
account is needed. Run these commands from the repository root.

```bash
make assets-check
make env
# Review .env and change the demo passwords before first use.
THREADEYE_DETECTOR_PROVIDER=local_model make up
make verify-offline
```

Open [localhost:8080](http://localhost:8080). To retain the provider on later starts, set
`THREADEYE_DETECTOR_PROVIDER=local_model` in `.env`. `make env` preserves an existing file.
Docker runs migrations on API startup. The example settings also seed demo accounts and sample
records. `make down` keeps the database volume.

## Inspect a roll

Sign in with the demo username for each step using `THREADEYE_DEMO_PASSWORD` from the
corresponding environment file. Use a disposable offline installation for the walkthrough.

1. **Receive — `store`.** In **Deliveries & rolls**, register a challan with its mill, buyer,
   fabric, declared roll count and buyer rules. For a one-roll demo, use the sample buyer and
   enter `linescan_roll` as the exact mill roll number to reference the bundled video. Enter
   **13.123 yd** length and **59.06 in** width from the [roll metadata](data/linescan_roll/roll_meta.json).
   Save the roll and print the QR label. For your own recordings, use the upload option below.
2. **Load — `inspector`.** Open **Inspect a roll**, select the challan and roll or enter the
   roll code, choose a machine, then select **Load roll** and **Start inspection**. The app uses
   the recording assigned to the roll. A manually entered roll number alone does not attach a video
   to a regular delivery.
3. **Review.** Confirm each defect, reject a false alarm with a reason or correct the defect
   type. Pause and draw a box to add a missed defect and its evidence photo. Review false
   alarms before using **Confirm all pending**. Shortcuts include Space to pause or resume,
   J/K to navigate, C to confirm, X to open rejection reasons and T to change type.
4. **Score.** Choose **Finish roll**, resolve any flags that could change the verdict and
   compute the four-point result. A buyer profile may require a measured width. If the lowest
   and highest possible scores give the same verdict, remaining flags can stay unreviewed.
   The report shows the range, provider and applicable simulation labels.
5. **Decide — `supervisor`.** Review the roll map, photos and report. Record a reason and
   choose **Accept**, **Accept with a claim** or **Reject**. Repeat for each roll. The system's
   PASS / BORDERLINE / FAIL score and the supervisor's decision are separate records.

### Video registration and recovery

- Store staff can register multiple rolls, paste rows from a spreadsheet and upload original
  H.264 MP4 recordings locally. Check the source flag for each video before saving. The backend limit per file is 100 MiB, 30 minutes, 30,000 frames,
  120 fps and 4096 pixels per dimension. For uncalibrated video, enter the physical dimensions.
  Position estimates assume steady travel and fabric filling the frame. Roll positions are in
  yards and defect lengths in inches.
- A laptop running against Supabase saves registered uploads for shared retrieval. Vercel
  does not accept direct roll-video uploads. Use the laptop to register them.
- Resume interrupted work from the saved processing checkpoint. Processing can run ahead of
  the displayed frame. Aborting preserves the record and allows a new inspection. Prior decisions
  can be reused at matching locations on the same roll revision with identical video and track
  hashes. This review history does not retrain the detector.
- Inspected roll details require a reviewed correction. A revised roll needs reassessment.
  Historical reports retain the earlier details and signed delivery evidence.

### Delivery, cutting and claims

| Task | Who and when |
|---|---|
| Accept a challan | A supervisor must have a finalized inspection and a signed decision for **every declared roll**. Resolve pending corrections first. A rejected roll or one accepted with a claim rules out plain **Accept**. Use **Accept with rejects** or **Reject** as appropriate. Early rejection has its own minimum evidence rule. |
| Approve cutting | A supervisor selects the cutting policy and approves the current sheet for the latest eligible inspection. The roll must be accepted or accepted with a claim. A rejected delivery, a roll marked for return or a superseded inspection blocks approval. |
| Receive and complete | In **Cutting work**, `cutting` acknowledges the current approved instructions, then marks the work done after cutting. Approval, receipt and completion have separate actors and timestamps. Use **Work done** to find completed rolls. |
| Export a claim | A `merchandiser` or `admin` can generate a claim after the challan is signed **Accept with rejects** or **Reject** and at least one roll is rejected or accepted with a claim. The versioned ZIP preserves signed evidence, reports, photos, available clips and SHA-256 checksums. |
| Review operations | `management` can review dashboard totals, mill scorecards and the change ledger. `admin` manages users, machines, versioned buyer rules and provider defaults. |

Search and page through deliveries by challan, roll, mill, buyer, dates or status. Workflow
notifications cover receiving, inspection and cutting handoffs. The cutting map, strip and
bilingual PDF show conservative full-width skip zones and usable lengths. Garment nesting and
actual fabric yield are outside this calculation.

## Dashboard and mill scorecards

The dashboard shows the latest finalized inspection per roll in the selected date range, mill
and challan. Dates use Asia/Dhaka. Finalized totals are shared across dashboard roles. Inspectors
see only their own active work. The dashboard verdict chart uses the system score.

The mill scorecard uses the signed QC decision when available and the system verdict otherwise.
A roll accepted with a claim counts against the mill's quality while remaining usable by QC.

| Metric | Calculation | Three accepts and one accepted with a claim |
|---|---|---|
| Mill pass rate | Scorecard PASS rolls ÷ inspected rolls | 3/4 = **75%** |
| QC acceptance rate | Accepts including those with a claim ÷ signed QC decisions | 4/4 = **100%** |

An empty denominator shows a dash. See [KPI definitions](docs/KPIS.md) for historical selection,
combined mills, date filters and the legacy API field.

## Measurement and limits

The [recorded line-scan replay](docs/impact/REPORT.md) found **4 of 7** reference defects with
zero false alarms after filtering. It missed a crease mark and two broken yarn defects. On that
fixture, accepting the detector output without human correction yielded PASS where the answer
key yielded FAIL. The reported 43.461 seconds include model setup and headless processing.
The replay measures localization on one simulated roll. Class accuracy, production throughput
and factory savings require separate evidence. A class score is not a calibrated probability.

- In the app, open a finished roll to compare the marked defects, buyer score, signed QC decision
  and cutting status. The **Change ledger** records who performed consequential actions.
- For model evaluation evidence, use the [recorded replay](docs/impact/REPORT.md) and the
  [dataset test report](data/model/test_report.json).
- See the [pilot protocol](docs/impact/PILOT_PROTOCOL.md) for paired human and business measurements,
  the [validation record](docs/VALIDATION.md) for dated results and [milestones](docs/MILESTONES.md)
  for implementation history. The [original plan](docs/PLAN.md) records the initial scope.

## Architecture

```mermaid
flowchart LR
  UI["Browser · Next.js · bn/en"] --> PX["Caddy"]
  subgraph Edge["Offline Docker Compose"]
    PX -->|"/"| WEB["Next.js"]
    PX -->|"/api, /health"| API["FastAPI · auth · permissions"]
    API --> CORE["Frame sampling → detection → roll coordinates → deduplication → filtering → scoring"]
    WRK["Jobs worker"] --> CORE
    API --> DB[("PostgreSQL · inspection events and audit chain")]
    WRK --> DB
  end
```

The database, API, worker and web containers use an internal network. Video frames are sampled
by fabric travel within each independently inspected roll. The [detector interface](backend/threadeye/core/providers.py)
separates the trained provider from simulated detections. Import contracts restrict answer-key
access. The local worker runs scheduled jobs. PDFs are generated inline.

### Cloud demo on Vercel

[Web](https://threadeye-web.vercel.app) and [API](https://threadeye-api.vercel.app) are separate
projects configured for Tokyo (`hnd1`). Next.js forwards `/api` and `/health` to the API.
A daily GitHub Action calls the health endpoint. The [deploy script](scripts/deploy_vercel.sh)
packages the stable model, ONNX CPU runtime and tracked videos, enables large functions and sets a
300-second request limit. Inference advances in bounded requests. Vercel has no persistent worker.
Both deployments support roll inspection, PDF reports, claim ZIPs, cutting and scorecards.
Use the local app for direct MP4 registration, new defect MP4 exports and trained-model evaluation
through the API. The hosted app plays evidence from the source video. First requests to the
hosted environment may take longer while services start.

For maintainers with the Vercel CLI, uv, rsync and a configured `.env.cloud`, apply pending
migrations first. These commands have different deployment effects.

```bash
./scripts/deploy_vercel.sh build          # build the API bundle locally
STAGED=1 ./scripts/deploy_vercel.sh api   # deploy the API without moving the production alias
./scripts/deploy_vercel.sh                # deploy both production projects
```

The two Vercel projects are deployed separately through the CLI. The full deploy command checks
that the API domain and frontend proxy both serve the new API revision. Use `STAGED=1` with
`api` or `web` to build a candidate for review before promotion.

On the staged API an admin can call `POST /api/v1/model/runtime-check` to verify the
installed model hash and run a bundled frame before promotion. Check the active detector
separately. The optional `make cloud-upload-video` stores a dataset in Supabase for asset retrieval
(default `linescan_roll`). Bundled Vercel videos need no separate upload.

## Troubleshooting

| Symptom | What to check |
|---|---|
| Dashboard or Cutting work returns HTTP 500 after an update | Check the API log for missing columns. A successful `/health` confirms connectivity but cannot verify all tables. For a stale Supabase schema, run `make cloud-migrate` from the matching checkout, restart the demo if its code changed and refresh. Migration `0011_roll_integrity` adds `inspections.roll_revision`. Migration `0012_cutting_completion` adds `cutting_plans.completed_by` and `completed_at`. |
| Trained detector required | Run `make assets-check`, check the configured provider and enable `local_model` in **Admin → Detectors** for the relevant deployment. Existing sessions keep their original provider. |
| Roll video unassigned or unavailable | Verify the roll's original upload or sample dataset assignment. Confirm that the file is accessible on the selected installation. |
| Video upload fails | Use the local app and the original H.264 MP4. Check `ffprobe`, the upload limits and physical dimensions. |
| Cutting approval unavailable | Check the latest revision, QC acceptance, any delivery rejection and the current sheet. Work must be acknowledged before completion. |
| Permission denied | Sign in with a role authorized for that action. A cutting acknowledgement grants no QC decision authority. |

## Development and tests

Use uv, pnpm and Docker for local checks. Install frontend dependencies with
`(cd frontend && pnpm install --frozen-lockfile)`. Run tests only against disposable local data.

```bash
make assets-check     # verify videos, model and cards against data/demo-assets.json
make test             # disposable PostgreSQL backend tests and frontend static checks
make lint             # Ruff, strict mypy, import contracts, ESLint, TypeScript and locale parity
make openapi          # regenerate the API contract and frontend types after API changes
make spike-pdf        # render backend/out/spike_bangla.pdf
make impact           # regenerate the local replay evidence in docs/impact
make help
```

Browser tests require Google Chrome and a disposable running edge stack. Set `E2E_PASSWORD`
if the demo password differs from the example. The golden path creates an inspection through the
API with the simulated perfect preset. The opt-in model test uses the actual inspection UI and
known reviewer corrections. It switches the provider and resets it to `simulated` on exit.
Run these modes separately.

```bash
# With the simulated detector active
(cd frontend && E2E_BASE_URL=http://localhost:8080 E2E_DATASET=sample_roll pnpm e2e golden-path.spec.ts)

# With the bundled model and line-scan video available
(cd frontend && E2E_BASE_URL=http://localhost:8080 E2E_REAL_MODEL=1 pnpm e2e real-model.spec.ts)
```

To generate a separate synthetic fixture without a third-party source video, run the following
after `make env`. Generated footage is local demo data.

```bash
make build
docker run --rm --network none --user "$(id -u):$(id -g)" -v "$PWD:/work" -w /work threadeye-backend:latest \
  python tools/simulator/make_roll_video.py --source synthetic --roll-length-m 5 --seed 3 --out data/demo_roll
```

## Evidence Assistant

The [companion](threadeye-evidence-assistant/README.md) runs separately on approved fictional
evidence. It uses local BGE embeddings, PostgreSQL full-text search, pgvector and weighted
reciprocal-rank fusion. Answers are extractive, include validated citations and can abstain.
It has no access to factory records or inspection decisions.

Four read-only MCP tools are available over stdio and authenticated localhost Streamable HTTP.
The local judge UI uses this evidence path. The optional LangGraph CLI workflow can retry a vector
retrieval failure once with keyword search. Direct execution remains the default. Neither path
uses a generative LLM. The [technical evidence](threadeye-evidence-assistant/docs/cloudcamp/TECHNICAL_EVIDENCE.md)
records a historical 190-test run. The companion README records the later workflow checks separately.
See the [judge guide](threadeye-evidence-assistant/docs/cloudcamp/JUDGE_DEMO.md) and
[CloudCamp evidence pack](threadeye-evidence-assistant/docs/cloudcamp/README.md).

## Repository

| Path | Contents |
|---|---|
| `backend/` | FastAPI, worker, inspection core, migrations and tests |
| `frontend/` | Next.js 16, TypeScript, next-intl, TanStack Query, MSW and Playwright |
| `data/` | Four visible demo datasets, the hidden historical `sample_roll`, stable ONNX model and cards. See [asset details](data/README.md) |
| `ml/`, `tools/simulator/` | Model development and simulated camera footage |
| `infra/`, `scripts/` | Caddy, launchers, asset verification, evaluation and deployment |
| `docs/`, `specs/` | [API contract](docs/api/openapi.json), architecture, [presentation material](docs/congress/) and feature specifications |
| `threadeye-evidence-assistant/` | Isolated retrieval, MCP server and judge UI |

## Disclosure files

[Data, AI and source licence questions](PROVENANCE.md) · [Tooling](TOOLING.md) · [Prompt library](PROMPTS.md)

## Licence

[MIT](LICENSE). Third-party components and datasets retain their own licences.
