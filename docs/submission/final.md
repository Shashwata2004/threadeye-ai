# ThreadEye AI — submission overview

**DU_Synapse** · International AI Builders Congress 2026 · IndustrySphere AI → Quality Vision

[Public repository](https://github.com/Shashwata2004/threadeye-ai) · [Hosted app](https://threadeye-web.vercel.app) ·
[Presentation video](https://youtu.be/dFBMcYwV3NI) · [Team and live documentation](https://threadeye-web.vercel.app/docs#team)

**Team.** Shashwata Nandi, Mohammad Mahmudul Kabir Fahmid, Arin Saha Turja, Abshary Jahin and Rupanty Saha.
Use the competition portal for the registration details and private credential handoff.

**Problem.** Fabric QC teams need to detect and document defects before cutting, and preserve enough evidence
to justify decisions and claims to mills.

**Solution.** Each roll in an incoming challan gets its own inspection. ThreadEye maps video detections to
fabric positions, then lets an inspector confirm, reject, correct or add defects before applying the buyer's
four-point rules. Supervisors record roll and challan decisions separately. Cutting masters acknowledge
approved directions and record completion. Claim ZIPs preserve the signed evidence, and mill scorecards
show mill pass rate separately from QC acceptance.

**Deployment and demo.** Next.js and FastAPI serve a bilingual UI and persist records in PostgreSQL.
The trained YOLOX-S model runs with ONNX Runtime on CPU. Docker Compose supports offline operation after
the images are available. Vercel and Supabase host the remote demo with simulated camera footage and
trained inference. The [judge walkthrough](judge-access-note.md) covers inspection through claim export.

**Evidence and limits.** On the recorded simulated roll, the model located four of seven known defects
with zero false alarms after filtering. It missed one crease and two broken yarns. The model-only replay
gave PASS and the reference gave FAIL, so inspector review remains essential. This roll is a reused
regression fixture. Factory time savings, quality gains and avoided losses still need a field pilot.
See the [impact report](../impact/REPORT.md), [pilot protocol](../impact/PILOT_PROTOCOL.md) and [dataset provenance](../../PROVENANCE.md).
Code is MIT licensed. The provenance record flags the outstanding AITEX redistribution question.

**Tooling and AI assistance.** See [tooling and MCP disclosures](../../TOOLING.md) and the
[selected prompt record](../../PROMPTS.md). The application vision pipeline runs the local ONNX model.
The separate evidence assistant uses retrieval and extractive answers.
