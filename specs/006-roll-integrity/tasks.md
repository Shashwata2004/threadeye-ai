# Tasks

- [x] Verify roll progress, corrections, historical claims, validation and status on disposable data.
- [x] Check generated contracts, bounded listing and bilingual UI.
- [x] Capture new UI states and document outstanding checks.

## Local verification

- PostgreSQL 16 on disposable storage, upgraded to 0011_roll_integrity. Backend pytest passed 330 tests with four warnings.
- `make openapi` and `make lint` succeeded, including locale parity, TypeScript, import contracts and Python checks.
- 63 distinct Playwright tests passed across two runs with 17 tests in common. Tested local API permissions across seven roles. Used synthetic responses for the session, denial and outage screenshots.
- On 1,000 synthetic deliveries, GET /lots made three SELECTs including authentication at both 25 and 200 results. This measures local query count and does not establish production latency.

## Rollout

Apply the migration before enabling the new API and UI. No shared database or deployment was changed. Cloud response limits for large ZIPs and real factory workloads remain untested. For pre-migration final decisions without pinned IDs the fallback selects inspections finalized by the decision time. Previously exported ZIP bytes cannot be reconstructed from a checksum alone.
