# Judge walkthrough

[Hosted app](https://threadeye-web.vercel.app) · [Public documentation](https://threadeye-web.vercel.app/docs) ·
[Presentation video](https://youtu.be/dFBMcYwV3NI)

Use the temporary judge credentials shared privately by the team. The six `judge-*` accounts
cover the walkthrough without administrator access. The first hosted request may take a little
longer. Use the header controls to switch between Bangla and English. After judging, the team can
deactivate the temporary accounts in **Admin → Users**.

| Role | What to do |
| --- | --- |
| `judge-store` | In **Deliveries & rolls**, create a unique challan with one declared roll, a fictional sample mill and **Sample Buyer (fictional brand)**. Enter `linescan_roll` as the exact **Mill roll number**, **13.123 yd** length and **59.06 in** width. Save the roll and note its generated roll code. The sample buyer and exact roll number link the bundled video. |
| `judge-inspector` | In **Inspect a roll**, select the challan, roll and an active machine. Load the roll and start. Review detector flags and add a missed defect if visible. Finish the roll, resolve any flags required to finalize it, and compute the verdict. The finished report shows evidence, the source, the detector and the four-point score. |
| `judge-supervisor` | For the claim walkthrough, sign the inspected roll **Accept with a claim** and give a reason. Sign the challan **Accept with rejects**. Open the roll's cutting sheet, review its skip zones and approve it. Use a sample record for this walkthrough. |
| `judge-cutting` | In **Cutting work**, open the approved instructions and acknowledge receipt. Then choose **Mark work done**. Use the **Work done** filter to confirm completion and its timestamp. |
| `judge-merchandiser` | Open the signed challan and generate the **Claim pack**. It needs a signed **Accept with rejects** or **Reject** challan and at least one **Accept with a claim** or **Reject** roll. Download the ZIP with the signed evidence and checksums. |
| `judge-management` | Open **Dashboard**, choose **All time** and filter by the demo challan if needed. Then open **Mill scorecards** to compare mill pass and QC acceptance. Use **Change ledger** to review who recorded the decisions and completed cutting. |

If time is short, use a finalized sample roll in **Recent inspections** to open its report and
cutting status. The trained YOLOX-S detector runs on simulated camera video. The
[recorded model replay](../impact/REPORT.md) includes misses and shows why inspector review matters.

For direct MP4 upload or new defect clip exports, use the local app. The hosted demo supports source
playback and works with the bundled sample roll above. The [README](../../README.md#quick-start-edge-box-works-offline)
covers a separate offline environment for a clean local walkthrough.
