# KPI definitions

## Dashboard

The default is today in Asia/Dhaka. Select a day or all dates, optionally filtering by mill and
challan. A mill or challan filter with no explicit date includes all dates. For each roll the
dashboard selects the latest finalized inspection within the filters. Archived deliveries are
excluded. Simulated footage is counted separately and provides no evidence of factory impact.

Dashboard roles share finalized totals. The open-inspection list is independent of the report
filters. Inspectors see their own open work. Users with `dashboard.read` can see all open work.

| Metric | Definition |
|---|---|
| Rolls inspected | Distinct rolls with a selected finalized inspection |
| Verdict distribution | System PASS / BORDERLINE / FAIL before a supervisor decision |
| Average points / 100 sq yd | Arithmetic mean of available normalized four-point scores |
| Coverage | Mean of the latest available pipeline coverage percentages |
| Rejected share of reviewed AI flags | Inspector-rejected detector flags divided by reviewed detector flags. Manual additions are excluded. This measures reviewer decisions, not independent test-set accuracy. |
| Top defect types | Confirmed scored defects on the selected inspections |
| By machine or mill | Counts of the selected rolls grouped by machine or supplier |
| Verification | Latest check per machine on the selected day, or today for an all-dates view. A completed check is GREEN or RED according to its tolerances. No run is AMBER. |

## Mill scorecards

For an open challan, use the latest finalized inspection of each current roll revision. For a
signed challan, use the inspections recorded at sign-off. Legacy signed deliveries without a
snapshot use the latest finalization at or before the decision time. Exclude archived deliveries.

| Supervisor decision | Mill pass count | QC accepted count | QC decision count |
|---|---:|---:|---:|
| No decision | 1 only for a system PASS | 0 | 0 |
| Accept | 1 | 1 | 1 |
| Accept with a claim | 0 | 1 | 1 |
| Reject | 0 | 0 | 1 |

- **Mill pass rate** (`pass_rate`) divides the pass count by all inspected rolls, including
  those still awaiting a supervisor decision. The deprecated API field `acceptance` returns this rate.
- **QC acceptance rate** (`qc_acceptance_rate`) divides `qc_accepted` by `qc_decided`.
  Three accepts and one accept with a claim give 75% mill pass and 100% QC acceptance.
- For combined mills, sum the counts before dividing. A zero denominator returns `null`
  and appears as a dash.
- **Claims** counts rolls signed Reject or Accept with a claim. A claim ZIP also requires a
  qualifying final challan decision. A generated archive can have multiple versions.
- **Shortage** sums positive differences between declared and inspected yards, divided by
  declared yards for rolls with measured inspection length. Extra fabric on one roll cannot
  cancel a shortage on another.

## Verification and impact

Reference checks record recall, false alarms and absolute normalized-score difference against the
known answer key. Each run stores its tolerances. A RED result warns the inspector on the matching
machine. These checks verify software behavior on known footage. Physical camera health requires
separate checks.

Benchmarks require a held-out test manifest. Preserve source-group exclusion evidence alongside
that manifest. Repeated demo runs are regression checks. Report simulated and trained-model results
separately. Headless processing time excludes network, browser and human review.

Use the [pilot protocol](impact/PILOT_PROTOCOL.md) to measure factory outcomes. Model recall and a
cutting-sheet preview alone cannot establish savings or yield gains.
