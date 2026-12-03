# ThreadEye homepage release review

The public homepage gives judges and factory teams a bilingual walkthrough of fabric inspection, from receiving to reporting. It uses the selected concept's ivory textile surface, teal fabric, navy typography and industrial scanner composition. The rendered machine is a stylized illustration with procedural materials and a simplified factory backdrop.

## What shipped on the feature branch

| Stage | Change |
| --- | --- |
| H01 | Reviewed the frontend architecture, access rules and visual reference. |
| H02 | Added public `/` and moved the existing dashboard to protected `/dashboard`. The login form and `/docs` retain their existing pages. |
| H03 and H03R | Added a genuine Three.js WebGL 2 scene and matched its first frame with a preloaded WebP for each theme. |
| H04 | Added a localized, continuous 12-second loop and pause/resume. |
| H05 | Completed the eight-step workflow, four feature cards, impact statements and footer. |
| H06 | Refined the cloth, machine materials, lighting, textile background and desktop layout. |
| H07 | Verified the production build and made the browser phase test independent of wall-clock polling. |

The six phases run for two active seconds each: fabric feed, scan, defect flag, inspector review, four-point score and supervisor decision. The scene loads early when visible and waits for intersection on smaller screens when it starts below the fold. The canvas appears after its first successful draw. Reduced motion, unavailable WebGL, renderer failure and context loss leave a labeled static poster and the page content available. The rendering loop pauses offscreen or when the document is hidden, and frees the renderer and scene resources on navigation.

The homepage sends zero operational API requests. The animation illustrates how the detector assists inspection, an inspector reviews defects, buyer rules produce a score and a supervisor records the decision. The protected dashboard was moved byte-for-byte. The route updates keep the same permission checks and role destinations.

## Local verification

- Production Chrome covered 320, 390, 768, 1024, 1440 and 1536 CSS px in English and Bangla, in both themes. Checks covered headings, layout, keyboard focus, pause/resume, locale and theme persistence, and CTA behavior. Contrast sampling reached at least 5.30:1 in light and 7.14:1 in dark.
- The scene timeline and live framebuffer tests passed twice at both one and two workers. The lifecycle test exercises a real offscreen scroll and a simulated `visibilitychange`. Physical mobile performance and an actual background-tab transition remain unmeasured.
- All seven demo roles were verified against disposable PostgreSQL on the feature and a temporary tree combining the feature with the latest fetched `main`. Login, restricted access, recovery, logout and revoked-session denial passed. Both offline golden paths and the explicit CPU ONNX browser test passed.
- The final browser run with the sample roll passed 63 tests and skipped the opt-in ONNX test, which passed separately. The dedicated operations run with the line-scan roll had one pass and two failures.
- The existing operations suite needs a selectable held-out fixture and a supervisor acceptance before cutting approval. Both cutting scenarios fail on the original base with the same missing prerequisite. Benchmark history appears with `linescan_roll` on the base, feature and combined tree. A temporary fixture that records the supervisor decision passes all three scenarios.

| Production Chrome on the QA Mac | Median | Range |
| --- | ---: | ---: |
| Cold first WebGL frame, 5 runs | 355.1 ms | 349.9–410.3 ms |
| Warm first WebGL frame, 5 runs | 252.6 ms | 249.1–255.6 ms |
| Cold first contentful paint, 5 runs | 76 ms | 72–104 ms |
| Animation, desktop and emulated mobile, 3 samples each | 59.9 FPS | 59.9 FPS per sample |
| Layout shift, same timing samples | 0 | 0 |

The deferred scene chunk is 146,608 bytes gzip. The light and dark posters are 61,246 and 58,802 bytes. Sampled frames submit 144–150 WebGL draw calls and 17,076–17,605 triangles. These are local measurements.

## Reproduce

Use Node 22, pnpm 10.30.2 and installed Chrome. From `frontend/`:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm start --hostname 127.0.0.1 --port 35460
```

With the preview running, use a second terminal in `frontend/`:

```sh
E2E_BASE_URL=http://127.0.0.1:35460 pnpm exec playwright test homepage.spec.ts homepage-scene.spec.ts --workers=2
```

For the operational checks, follow the repository's [edge quick start](../../README.md#quick-start-edge-box-works-offline) on a disposable local stack. Set `E2E_BASE_URL` and provide its demo password via `E2E_PASSWORD` in your shell. Run `golden-path.spec.ts` in both languages, then run `operations.spec.ts` with `E2E_DATASET=linescan_roll` to reproduce the remaining fixture issue.

## Team review

- Check the desktop and mobile captures in both languages, the cold-start filmstrip and the three-cycle recording.
- Open the public homepage, use both CTAs and verify the existing login and role-based landing pages.
- Review the known cutting fixture failures and run remote CI on the actual pull request.
- Approve merge and deployment separately after reviewing the integration evidence.
