import { expect, test, type Page } from "@playwright/test";
import en from "../messages/en.json";
import bn from "../messages/bn.json";

const id = "00000000-0000-4000-8000-000000000004";
const root = `/api/v1/inspections/${id}`;
const rollCode = "ENVOY-TEXTILES-LIMITED-EN-R02-20261211-000013";
async function mock(page: Page, {
  failDecision = false, acceptedChallan = false, receipt = false, admin = false, markedForReturn = false,
} = {}) {
  let selection = "buyer", approved = receipt;
  const state = {decisions: 0, selections: 0, cuttingCompleted: false};
  const snapshot = {id, roll_id: id, roll_code: rollCode, status: "completed", finalized_at: "2026-11-03T12:00:00Z",
    system_verdict: "BORDERLINE", final_verdict: (receipt ? "ACCEPT" : null) as string | null, decision_reason: null as string | null,
    decision_by: null as string | null, points_total: 8, points_per_100: 38.07, yards_inspected: 13,
    unreviewed: 0, provider: {display_name: "Test AI", is_simulated: false},
    roll: {roll_code: rollCode, challan_no: "DEMO", supplier: "Sample Mill", buyer: "Sample Buyer",
      rule_profile: "Default 4-point", lot_id: id, threshold_per_100: 40}};
  const cutting = () => ({inspection_id: id, source_hash: selection, status: receipt ? "acknowledged" : approved ? "approved" : "draft",
    simulated: true, policy_selection: selection, policy_locked: approved, fabric: null, defects: [],
    approval_block_reason: markedForReturn ? "lot_roll_rejected" : null,
    plan: {length_yd: 13, usable_yd: selection === "all" ? 12 : 13, skipped_yd: selection === "all" ? 1 : 0,
      segments: selection === "all" ? [{start_yd: 0, end_yd: 12, action: "keep"}, {start_yd: 12, end_yd: 13, action: "skip"}]
        : [{start_yd: 0, end_yd: 13, action: "keep"}],
      policy: {margin_in: 2, min_piece_yd: 1, min_points_to_cut: selection === "all" ? 1 : 2}}});
  await page.route("**/health", route => route.fulfill({json: {status: "ok", db: "ok", simulated_mode: false}}));
  await page.route("**/api/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (path === "/api/v1/auth/me") return route.fulfill({json: {
      id, username: admin ? "admin" : "supervisor", role: admin ? "admin" : "qc_supervisor",
      display_name: "Test user", locale: "en", digit_style: "latin",
      permissions: ["inspections.read", "lots.read", "rolls.read", "verdict.decide", "cutting.read", "cutting.approve",
        ...(admin ? ["claims.write"] : [])],
    }});
    if (path === "/api/v1/cutting-notifications") {
      const completion = state.cuttingCompleted ? [{
        id: 3, inspection_id: id, challan: snapshot.roll.challan_no, roll_code: snapshot.roll_code,
        event: "cutting.complete", completed_by: "Test Cutting Master", at: "2026-12-11T12:32:00Z",
      }] : [];
      return route.fulfill({json: receipt ? [...completion, {
      id: 1, inspection_id: id, challan: snapshot.roll.challan_no, roll_code: snapshot.roll_code,
      acknowledged_by: "Test Cutting Master", at: "2026-12-11T12:02:00Z",
      }] : completion});
    }
    if (path === "/api/v1/delivery-notifications") return route.fulfill({json: admin ? [{
      id: 2, lot_id: id, challan: snapshot.roll.challan_no, mill: snapshot.roll.supplier,
      roll_codes: [snapshot.roll_code], roll_count: 1, decision: "ACCEPT", at: "2026-12-11T11:59:00Z",
    }] : []});
    if (acceptedChallan) {
      const lot = `/api/v1/lots/${id}`;
      if (path === lot) return route.fulfill({json: {
        id, challan_no: "DEMO", supplier: {name: "Sample Mill"}, buyer: {name: "Sample Buyer"},
        fabric_type: "Twill", received_at: "2026-11-03", rolls_registered: 1, declared_rolls: 1,
      }});
      if (path === lot + "/verdict") return route.fulfill({json: {
        status: "ACCEPT", total_rolls: 1, inspected: 1, required_sample: 1, failed: 0, fail_pct: 0,
        rules: {hold_if_fail_pct_over: 20, reject_if_fail_pct_over: 50},
        rolls: [{roll_id: id, inspection_id: id, final_verdict: snapshot.final_verdict}],
        decision: {decision: "ACCEPT", reason: "Previously accepted", lot_verdict: "ACCEPT"},
      }});
      if (path === "/api/v1/rolls") return route.fulfill({json: [{
        id, roll_code: snapshot.roll_code, mill_roll_no: "EN-R03", declared_length_yd: 13, declared_width_in: 60,
        status: "inspected", supervisor_decision: snapshot.final_verdict,
      }]});
      if (path === "/api/v1/inspections") return route.fulfill({json: [snapshot]});
    }
    if (path === root) return route.fulfill({json: snapshot});
    if (path === root + "/defects") return route.fulfill({json: []});
    if (path === root + "/decision") {
      state.decisions++;
      if (failDecision) return route.abort("failed");
      snapshot.final_verdict = req.postDataJSON().final_verdict;
      snapshot.decision_reason = req.postDataJSON().reason;
      snapshot.decision_by = "Test supervisor";
      return route.fulfill({json: snapshot});
    }
    if (path === root + "/cutting/policy") {selection = req.postDataJSON().selection; state.selections++; return route.fulfill({json: cutting()});}
    if (path === root + "/cutting/approve") {approved = true; return route.fulfill({json: cutting()});}
    if (path === root + "/cutting") return route.fulfill({json: cutting()});
    return route.fulfill({status: 404, json: {detail: "mock endpoint unavailable"}});
  });
  return state;
}

for (const [locale, messages] of [["en", en], ["bn", bn]] as const) {
  test(`cutting sheet blocks a roll marked for return in the challan (${locale})`, async ({page, context, baseURL}) => {
    await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: locale, url: baseURL!}]);
    await mock(page, {markedForReturn: true});
    await page.goto(`/inspections/${id}/cutting`);
    const warning = locale === "bn" ? "এই রোল কাটবেন না" : "Do not cut this roll";
    await expect(page.getByRole("alert").filter({hasText: warning})).toBeVisible();
    await expect(page.getByRole("button", {name: locale === "bn" ? "কাটিং অনুমোদন" : "Approve cutting plan"})).toBeDisabled();
  });

  test(`cutting policy autosaves and a signed decision survives returning (${locale})`, async ({page, context, baseURL}) => {
    await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: locale, url: baseURL!}]);
    await page.addInitScript(theme => localStorage.setItem("te-theme", theme), locale === "bn" ? "dark" : "light");
    const state = await mock(page);
    await page.goto(`/inspections/${id}`);
    const decision = page.getByTestId("decision");
    const reason = decision.getByRole("textbox");
    await decision.getByRole("radio", {name: messages.verdicts.ACCEPT, exact: true}).check();
    await reason.fill("Accept with defect-aware cutting instructions");
    const toCutting = page.getByRole("link", {name: locale === "bn" ? "কাটিং নির্দেশনা" : "Cutting sheet", exact: true});
    await toCutting.click();
    const policy = page.getByRole("combobox", {name: locale === "bn" ? "কাটিং নীতি" : "Cutting policy", exact: true});
    await expect(policy).toHaveValue("buyer");
    await policy.selectOption("all");
    await expect(policy).toHaveValue("all");
    await expect(page.getByTestId("skip-overlay")).toHaveCount(1);
    expect(state.selections).toBe(1);
    const back = page.getByRole("link", {name: locale === "bn" ? "পরীক্ষায় ফিরুন" : "Back to inspection", exact: true});
    await back.click();
    await expect(reason).toHaveValue("Accept with defect-aware cutting instructions");
    await expect(decision.getByRole("radio", {name: messages.verdicts.ACCEPT, exact: true})).toBeChecked();
    await decision.getByRole("button", {name: messages.verdict.decide, exact: true}).click();
    await expect(reason).toBeDisabled();
    await expect(reason).toHaveValue("Accept with defect-aware cutting instructions");
    await expect(page.getByTestId("decision-locked")).toBeVisible();
    await toCutting.click();
    await expect(policy).toHaveValue("all");
    await page.getByRole("button", {name: locale === "bn" ? "কাটিং অনুমোদন" : "Approve cutting plan", exact: true}).click();
    await expect(policy).toBeDisabled();
    await back.click();
    await expect(page).toHaveURL(`/inspections/${id}`);
    await expect(reason).toBeVisible();
    await page.reload();
    await expect(reason).toHaveValue("Accept with defect-aware cutting instructions");
    await expect(reason).toBeDisabled();
    await expect(decision.getByRole("radio", {name: messages.verdicts.ACCEPT, exact: true})).toBeChecked();
    await expect(decision.getByRole("button")).toHaveCount(0);
    expect(state.decisions).toBe(1);
    await page.screenshot({path: `test-results/decision-locked-${locale}.png`, fullPage: true});
  });
}

test("mark all read clears the badge until a new cutting update is received", async ({page, context, baseURL}) => {
  await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: "en", url: baseURL!}]);
  const state = await mock(page, {receipt: true});
  await page.goto(`/inspections/${id}/cutting`);
  const summary = page.locator("summary").filter({hasText: /^Notifications/});
  await expect(summary).toHaveText("Notifications (1)");
  await summary.click();
  await page.getByRole("button", {name: "Mark all read"}).click();
  await expect(summary).toHaveText("Notifications");
  await expect(page.getByText("Test Cutting Master acknowledged the cutting instructions.")).toBeVisible();
  await page.reload();
  await expect(summary).toHaveText("Notifications");
  await summary.click();
  await expect(page.getByText("Test Cutting Master acknowledged the cutting instructions.")).toBeVisible();
  await expect(page.getByRole("button", {name: "Mark all read"})).toHaveCount(0);
  await summary.click();
  state.cuttingCompleted = true;
  await summary.click();
  await expect(summary).toHaveText("Notifications (1)");
  await expect(page.getByText("Test Cutting Master marked cutting work done.")).toBeVisible();
});

test("a failed decision request keeps an editable draft after reload", async ({page, context, baseURL}) => {
  await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: "en", url: baseURL!}]);
  await mock(page, { failDecision: true });
  await page.goto(`/inspections/${id}`);
  const decision = page.getByTestId("decision"), reason = decision.getByRole("textbox");
  await reason.fill("Preserve this unsaved reason");
  await decision.getByRole("button", {name: en.verdict.decide, exact: true}).click();
  await expect(decision).toContainText(en.verdict.saveError);
  await expect(reason).toBeEnabled();
  await page.reload();
  await expect(reason).toHaveValue("Preserve this unsaved reason");
  await expect(reason).toBeEnabled();
});

test("records a missing roll decision from a previously accepted challan", async ({page, context, baseURL}) => {
  await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: "en", url: baseURL!}]);
  const state = await mock(page, { acceptedChallan: true });
  await page.goto(`/lots/${id}`);

  const row = page.getByTestId("rolls-table").getByRole("row").filter({ hasText: rollCode });
  await expect(page.getByTestId("lot-decision")).toContainText("Previously accepted");
  await expect(page.getByText(en.lotVerdict.acceptedWithPendingRolls)).toBeVisible();
  await expect(row).toContainText(en.verdict.pendingDecision);
  await row.getByRole("link", { name: en.verdict.decide }).click();
  await expect(page).toHaveURL(`/inspections/${id}#roll-decision`);

  const decision = page.getByTestId("decision");
  await expect(decision).toContainText(en.verdict.pendingDecision);
  await expect(decision).toBeInViewport();
  await decision.getByRole("radio", { name: en.verdicts.ACCEPT, exact: true }).check();
  expect(state.decisions).toBe(0);
  await decision.getByRole("textbox").fill("Reviewed this roll's inspection");
  await decision.getByRole("button", { name: en.verdict.decide }).click();
  await expect(page.getByTestId("decision-locked")).toBeVisible();
  expect(state.decisions).toBe(1);

  await page.getByRole("link", { name: en.lots.back }).click();
  await expect(row.getByRole("cell", { name: en.verdicts.ACCEPT, exact: true })).toBeVisible();
  await expect(page.getByText(en.lotVerdict.acceptedWithPendingRolls)).toHaveCount(0);
  await expect(page.getByTestId("lot-decision")).toContainText("Previously accepted");
  await expect(page.getByTestId("lot-decision-choice")).toHaveCount(0);
});

test("cutting receipt links by the full roll code shown in the challan table", async ({page, context, baseURL}) => {
  await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: "en", url: baseURL!}]);
  await mock(page, { acceptedChallan: true, receipt: true });
  await page.goto(`/lots/${id}`);
  const codeCell = page.getByTestId("rolls-table").getByRole("cell", { name: rollCode, exact: true });
  await expect(codeCell).toBeVisible();

  await page.getByText(/^Notifications/).click();
  const receiptLink = page.getByRole("link", { name: rollCode, exact: true });
  await expect(receiptLink).toBeVisible();
  expect(await receiptLink.innerText()).toBe(await codeCell.innerText());
  expect(await receiptLink.evaluate(link => link.getClientRects().length)).toBe(1);
  await expect(page.getByText("Test Cutting Master acknowledged the cutting instructions.")).toBeVisible();
  await receiptLink.click();
  await expect(page).toHaveURL(`/inspections/${id}/cutting`);
  await expect(page.getByText("Acknowledged", { exact: true })).toBeVisible();
});

test("admin sees current roll codes in delivery decisions and cutting receipts in one menu", async ({page, context, baseURL}) => {
  await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: "en", url: baseURL!}]);
  await mock(page, { acceptedChallan: true, receipt: true, admin: true });
  await page.goto(`/lots/${id}`);
  await page.getByText("Notifications (2)", { exact: true }).click();
  await expect(page.getByRole("list", { name: "Roll codes" })).toHaveText(rollCode);
  await expect(page.getByRole("link", { name: rollCode, exact: true })).toHaveAttribute("href", `/inspections/${id}/cutting`);
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByText("Notifications", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Notifications", { exact: true })).toBeVisible();
  await expect(page.getByText("Notifications (2)", { exact: true })).toHaveCount(0);
});
