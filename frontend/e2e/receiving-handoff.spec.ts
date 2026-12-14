import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { Lot, RollCreate } from "../src/lib/api/client";
import type { components } from "../src/lib/api/schema";

const LOT: Lot = {
  id: "challan-1", challan_no: "CH-042",
  supplier: { id: "mill", name: "Mill", is_sample_data: false }, buyer: { id: "buyer", name: "Buyer", is_sample_data: false },
  order_ref: "PO-9", fabric_type: "Twill", colour: "Navy", received_at: "2026-10-04", declared_rolls: 2,
  status: "registered", lot_verdict: null, is_sample_data: false, rolls_registered: 0, rolls_inspected: 0, rolls_decided: 0, created_at: "2026-10-04T00:00:00Z",
  declared_total_yd: null, rule_profile: null, sampling_pct: 100,
};
type Roll = components["schemas"]["RollListItem"];
const video = (name: string) => ({ name, mimeType: "video/mp4", buffer: Buffer.from("1234ftyp") });

async function mockReceiving(page: Page, role: string, inspected = false) {
  const state = { deleteRequests: 0, deleted: false, uploads: 0, saves: 0 };
  const uploadTemplates = new Map<string, string>();
  const write = role === "store_incharge" || role === "admin";
  const canInspect = ["admin", "inspector", "qc_supervisor"].includes(role);
  const permissions = ["lots.read", "rolls.read", "inspections.read", "master_data.read"];
  if (write) permissions.push("lots.write", "lots.delete", "rolls.write");
  if (canInspect) permissions.push("inspections.run");
  if (canInspect) permissions.push("workflow.notifications.read");
  if (role === "qc_supervisor" || role === "admin") permissions.push("verdict.decide");
  const rolls: Roll[] = inspected ? [{
    id: "roll-1", revision: 1, edit_locked: true, lot_id: LOT.id, roll_code: "TE-000001", mill_roll_no: "M-77", declared_length_yd: 112,
    declared_width_in: 60, dye_lot: "D-8", supervisor_decision: "ACCEPT_WITH_CLAIM", status: "inspected",
    selected_for_inspection: false, is_sample_data: false, gsm: null, label_printed_at: null,
  }] : [];
  await page.route("**/health", (route) => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: true } }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path.endsWith("/auth/me")) return route.fulfill({ json: { id: "test", role, locale: "en", display_name: "Test user", permissions } });
    if (path === "/api/v1/workflow-notifications") {
      const common = { lot_id: LOT.id, challan: LOT.challan_no, at: "2026-10-04T00:00:00Z" };
      return route.fulfill({ json: [
        { ...common, id: 1, event: "lot.create" },
        { ...common, id: 2, event: "rolls.create", roll_count: 1, roll_codes: ["TE-000001"] },
        ...(role === "qc_supervisor" ? [{
          ...common, id: 3, event: "inspection.complete", inspection_id: "inspection-1",
          inspection_finalized: true, roll_codes: ["TE-000001"],
        }] : []),
      ] });
    }
    if (path === "/api/v1/receiving/suggestions") return route.fulfill({ json: {
      challan_no: ["CH-042"], order_ref: ["PO-9"], fabric_type: ["Twill"], colour: ["Navy"],
      mill_roll_no: ["M-77"], dye_lot: ["D-8"], declared_length_yd: [112], declared_width_in: [60],
    } });
    const currentLot = { ...LOT, rolls_registered: rolls.length };
    if (path === "/api/v1/lots") return route.fulfill({ json: state.deleted ? [] : [currentLot] });
    if (path === `/api/v1/lots/${LOT.id}`) {
      if (method === "DELETE") {
        state.deleteRequests++;
        if (inspected) return route.fulfill({ status: 409, json: { detail: "Challan has inspection history." } });
        state.deleted = true;
        return route.fulfill({ status: 204 });
      }
      return route.fulfill({ json: currentLot });
    }
    if (path.endsWith("/roll-video") && method === "POST") {
      state.uploads++;
      const upload_id = randomUUID();
      const roll_code_template = `SMBN-{roll_number}-20261004-${String(state.uploads).padStart(6, "0")}`;
      uploadTemplates.set(upload_id, roll_code_template);
      return route.fulfill({ json: {
        upload_id, roll_code_template, seconds: 12.1, width_px: 960, height_px: 540, simulated: false,
        mill_roll_no: null, declared_length_yd: null, declared_width_in: null, dye_lot: null,
      } });
    }
    if (path === `/api/v1/lots/${LOT.id}/roll-videos`) {
      state.saves++;
      const body = route.request().postDataJSON() as { rolls: (RollCreate & { upload_id: string })[] };
      expect(new Set(body.rolls.map((item) => item.upload_id)).size).toBe(body.rolls.length);
      rolls.push(...body.rolls.map((roll, index): Roll => ({
        ...roll, revision: 1, edit_locked: false, id: `roll-${index + 1}`, lot_id: LOT.id,
        roll_code: uploadTemplates.get(roll.upload_id)!.replace("{roll_number}", roll.mill_roll_no),
        supervisor_decision: null, status: "registered", selected_for_inspection: false, is_sample_data: false,
        dye_lot: roll.dye_lot ?? null, gsm: roll.gsm ?? null, label_printed_at: null,
      })));
      return route.fulfill({ status: 201, json: rolls });
    }
    if (path === "/api/v1/rolls") return route.fulfill({ json: rolls });
    if (path === "/api/v1/rolls/roll-1" && method === "PATCH") {
      Object.assign(rolls[0], route.request().postDataJSON());
      return route.fulfill({ json: rolls[0] });
    }
    if (path.endsWith("/verdict")) return route.fulfill({ json: {
      status: "PENDING_ROLLS", can_reject: inspected, inspected: inspected ? 1 : 0, total_rolls: 2,
      required_sample: 2, failed: inspected ? 1 : 0, fail_pct: inspected ? 100 : 0, decision: null,
      rules: { hold_if_fail_pct_over: 20, reject_if_fail_pct_over: 50 },
      rolls: rolls.map((roll) => ({ roll_id: roll.id, inspection_id: inspected ? "inspection-1" : null, system_verdict: inspected ? "FAIL" : null, final_verdict: roll.supervisor_decision })),
    } });
    if (path === "/api/v1/inspections") return route.fulfill({ json: inspected ? [
      { id: "inspection-1", roll_id: "roll-1", roll_code: "TE-000001", system_verdict: "FAIL", status: "completed",
        final_verdict: "ACCEPT_WITH_CLAIM", cutting_status: "not_issued", points_per_100: 46 },
    ] : [] });
    return route.fulfill({ json: [] });
  });
  return state;
}

test.describe("Receiving handoff", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! },
      { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  });

  test("a failed list distinguishes denial from temporary failure and preserves the delivery draft", async ({ page }) => {
    await mockReceiving(page, "store_incharge");
    let status = 403;
    let requests = 0;
    await page.route(/\/api\/v1\/lots\?/, route => {
      requests++;
      return status ? route.fulfill({ status, json: { detail: "unavailable" } }) : route.fallback();
    });
    await page.goto("/lots");
    const notice = page.getByTestId("request-error");
    await expect(notice).toContainText("permission");
    expect(requests).toBe(1);
    await page.getByRole("button", { name: "New delivery" }).click();
    const draft = page.locator("input[list=lot-challan-suggestions]");
    await draft.fill("CH-DRAFT");
    status = 503;
    await page.getByRole("searchbox").fill("CH-042");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(notice).toContainText("HTTP 503");
    expect(requests).toBe(3);
    status = 0;
    await notice.getByRole("button").click();
    await expect(page.getByRole("link", { name: "CH-042" })).toBeVisible();
    await expect(draft).toHaveValue("CH-DRAFT");
  });

  test("new deliveries use the Dhaka date at the UTC day boundary", async ({ page }) => {
    await mockReceiving(page, "store_incharge");
    await page.clock.setFixedTime(new Date("2026-12-13T18:05:00Z"));
    await page.goto("/lots");
    await page.getByRole("button", { name: "New delivery" }).click();
    await expect(page.getByLabel("Received on")).toHaveValue("2026-12-14");
  });

  test("a failed session query can be retried", async ({ page }) => {
    await mockReceiving(page, "store_incharge");
    await page.route("**/api/v1/auth/me", route => route.fulfill({ status: 503 }), { times: 1 });
    await page.goto("/lots");
    await page.getByTestId("request-error").getByRole("button").click();
    await expect(page.getByRole("link", { name: "CH-042" })).toBeVisible();
  });

  test("saved suggestions, video limit, required roll details, and edits", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
    const state = await mockReceiving(page, "store_incharge");
    await page.goto("/lots");
    await page.getByRole("button", { name: "New delivery" }).click();
    for (const [label, value] of [["Challan no.", "CH-042"], ["Fabric type", "Twill"], ["Colour", "Navy"], ["Order ref.", "PO-9"]]) {
      const list = await page.getByLabel(label, { exact: true }).getAttribute("list");
      await expect(page.locator(`datalist[id="${list}"] option`)).toHaveAttribute("value", value);
    }
    await page.getByRole("link", { name: "CH-042" }).click();
    const input = page.getByLabel("Upload roll videos");
    const form = page.getByRole("form", { name: "Roll information" });
    const rows = page.getByTestId("roll-information-row");
    await input.setInputFiles([video("one.mp4"), video("two.mp4"), video("three.mp4")]);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("3 videos selected");
    await expect(form).toHaveCount(0);
    expect(state.uploads).toBe(0);

    await input.setInputFiles([video("one.mp4")]);
    await expect(rows).toHaveCount(1);
    await input.setInputFiles([video("R01-Gray.mp4"), video("R02-Off-White.mp4")]);
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("R02-Off-White.mp4");
    await expect(rows.first().getByLabel("Roll code", { exact: true })).toHaveValue("SMBN-R01-20261004-000002");
    await expect(rows.nth(1).getByLabel("Roll code", { exact: true })).toHaveValue("SMBN-R02-20261004-000003");
    await rows.first().getByLabel("Roll code", { exact: true }).clear();
    await form.getByRole("button", { name: "Save rolls" }).click();
    await expect(form.getByRole("alert")).toContainText("Enter a roll number, length, and width");
    await expect(rows.first().getByLabel("Roll code", { exact: true })).toHaveAttribute("aria-invalid", "true");
    expect(state.saves).toBe(0);

    for (const [label, value] of [["Roll code", "M-77"], ["Length (yd)", "112"], ["Width (in)", "60"], ["Dye lot", "D-8"]]) {
      const list = await rows.first().getByLabel(label, { exact: true }).getAttribute("list");
      await expect(page.locator(`datalist[id="${list}"] option`)).toHaveAttribute("value", value);
    }
    for (let index = 0; index < 2; index++) {
      const row = rows.nth(index);
      const code = index === 0 ? "SMBN-STORE-1-20261004-000002" : "STORE-2";
      await row.getByLabel("Roll code", { exact: true }).fill(code);
      await row.getByLabel("Length (yd)").fill("112");
      await row.getByLabel("Width (in)").fill("60");
      await row.getByLabel("Dye lot").fill("D-8");
    }
    const firstCode = "SMBN-STORE-1-20261004-000002";
    const secondCode = "SMBN-STORE-2-20261004-000003";
    await expect(rows.first().getByLabel("Roll code", { exact: true })).toHaveValue(firstCode);
    await expect(rows.nth(1).getByLabel("Roll code", { exact: true })).toHaveValue(secondCode);
    await expect(rows.getByTestId("roll-code-preview")).toHaveCount(0);
    await form.getByRole("button", { name: "Save rolls" }).click();
    const table = page.getByTestId("rolls-table");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    expect(state.uploads).toBe(3);
    expect(state.saves).toBe(1);
    await expect(table.getByRole("columnheader", { name: "Mill roll no." })).toHaveCount(0);
    await expect(table.getByRole("cell", { name: firstCode, exact: true })).toBeVisible();
    await expect(table.getByRole("cell", { name: secondCode, exact: true })).toBeVisible();
    const firstRow = table.getByRole("row").filter({ hasText: firstCode });
    await firstRow.getByRole("button", { name: "Edit", exact: true }).click();
    const editForm = table.getByRole("form", { name: `Edit roll ${firstCode}` });
    await editForm.getByLabel("Mill roll no.").fill("STORE-101");
    await editForm.getByRole("button", { name: "Save changes" }).click();
    await expect(editForm).toHaveCount(0);
    await firstRow.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(editForm.getByLabel("Mill roll no.")).toHaveValue("STORE-101");
  });

  for (const role of ["store_incharge", "admin"]) {
    test(`${role} can delete only after confirming`, async ({ page }) => {
      const state = await mockReceiving(page, role);
      await page.goto("/lots");
      await expect(page.getByRole("columnheader", { name: "Actions" })).toBeVisible();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Are you sure?" });
      await expect(dialog).toBeVisible();
      expect(state.deleteRequests).toBe(0);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      expect(state.deleteRequests).toBe(0);
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await dialog.getByRole("button", { name: "Delete challan" }).click();
      await expect(page.getByText("No deliveries yet.")).toBeVisible();
      expect(state.deleteRequests).toBe(1);
    });
  }

  test("inspection history blocks deletion and leaves the confirmation open", async ({ page }) => {
    await mockReceiving(page, "store_incharge", true);
    await page.goto("/lots");
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Are you sure?" });
    await dialog.getByRole("button", { name: "Delete challan" }).click();
    await expect(dialog.getByRole("alert")).toContainText("inspection history");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("link", { name: "CH-042" })).toBeVisible();
  });

  test("QC Supervisor sees separate roll decisions, with acceptance and actions restricted", async ({ page }) => {
    await mockReceiving(page, "qc_supervisor", true);
    await page.goto("/lots");
    await expect(page.getByRole("link", { name: "CH-042" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Actions" })).toHaveCount(0);
    await page.getByRole("link", { name: "CH-042" }).click();
    await expect(page.getByTestId("roll-progress")).toContainText("50%");
    await expect(page.getByTestId("sampling")).toHaveCount(0);
    await expect(page.getByTestId("lot-system-recommendation")).toHaveCount(0);
    const rolls = page.getByTestId("rolls-table");
    await expect(rolls.getByRole("columnheader", { name: "Supervisor Decision" })).toBeVisible();
    await expect(rolls.getByRole("link", { name: /FAIL/i })).toBeVisible();
    await expect(rolls.getByRole("cell", { name: "Accept with a claim" })).toBeVisible();
    await expect(page.getByTestId("lot-decision-choice").locator('option[value="ACCEPT"]')).toBeDisabled();
    await expect(page.getByTestId("lot-decision-choice").locator('option[value="ACCEPT_WITH_REJECTS"]')).toBeDisabled();
  });

  test("the challan badge waits for a recorded decision even when the system recommends acceptance", async ({ page }) => {
    await mockReceiving(page, "qc_supervisor", true);
    const verdict = {
      status: "ACCEPT_WITH_REJECTS", inspected: 4, total_rolls: 4, required_sample: 1, failed: 2, fail_pct: 50,
      rules: { hold_if_fail_pct_over: 20, reject_if_fail_pct_over: 50 }, rolls: [],
    };
    const lot = `/api/v1/lots/${LOT.id}`;
    await page.route(`**${lot}/verdict`, route => route.fulfill({ json: { ...verdict, decision: null } }));
    await page.route(`**${lot}/decision`, route => route.fulfill({ json: { ...verdict, decision: {
      ...route.request().postDataJSON(), decided_by: "Test supervisor", lot_verdict: verdict.status,
    } } }));
    await page.goto(`/lots/${LOT.id}`);
    const badge = page.getByTestId("lot-verdict-status");
    await expect(badge).toHaveText("Awaiting supervisor decision");
    await expect(page.getByTestId("lot-system-recommendation")).toHaveText("System recommendation · Accept, return the failed rolls");
    await page.getByTestId("lot-decision-choice").selectOption("REJECT");
    await page.getByTestId("lot-decision-reason").fill("Rejected after review");
    await page.getByRole("button", { name: "Record decision" }).click();
    await expect(badge).toHaveText("Recorded decision · Reject");
    await expect(page.getByTestId("lot-decision")).toContainText("Rejected after review");
  });

  for (const role of ["inspector", "qc_supervisor", "admin"]) {
    test(`${role} sees the system roll code and recorded verdict in the inspection choices`, async ({ page }) => {
      await mockReceiving(page, role, true);
      await page.goto("/inspect");
      await page.getByTestId("inspection-challan").selectOption(LOT.id);
      const option = page.getByTestId("inspection-roll").locator('option[value="TE-000001"]');
      await expect(option).toHaveText("TE-000001 · Accept with a claim");
      await page.getByTestId("inspection-roll").selectOption("TE-000001");
    });
  }

  for (const [locale, labels] of [
    ["en", ["Accept", "Accept with rejects", "Reject", "Inspect all rolls", "No decision yet"]],
    ["bn", ["গ্রহণ", "ফেল রোল বাদে গ্রহণ", "বাতিল", "সব রোল পরিদর্শন", "এখনো সিদ্ধান্ত হয়নি"]],
  ] as const) {
    test(`a challan with a rejected roll disables plain acceptance in ${locale}`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
      await mockReceiving(page, "qc_supervisor", true);
      await page.route(`**/api/v1/lots/${LOT.id}/verdict`, route => route.fulfill({ json: {
        status: "ACCEPT_WITH_REJECTS", inspected: 2, total_rolls: 2, required_sample: 2, failed: 1,
        fail_pct: 50, can_reject: true, decision: null,
        rules: { hold_if_fail_pct_over: 20, reject_if_fail_pct_over: 50 },
        rolls: [
          { roll_id: "roll-1", inspection_id: "inspection-1", system_verdict: "FAIL", final_verdict: "REJECT" },
          { roll_id: "roll-2", inspection_id: "inspection-2", system_verdict: "PASS", final_verdict: "ACCEPT" },
        ],
      } }));
      await page.goto(`/lots/${LOT.id}`);
      const choices = page.getByTestId("lot-decision-choice");
      await expect(choices.locator('option[value="ACCEPT"]')).toBeDisabled();
      await expect(choices.locator('option[value="ACCEPT_WITH_REJECTS"]')).toBeEnabled();
      await expect(choices.locator('option[value="REJECT"]')).toBeEnabled();
      await expect(page.getByTestId("lot-full-acceptance-reason")).toBeVisible();
      await choices.selectOption("ACCEPT_WITH_REJECTS");
      await page.getByTestId("lot-decision-reason").fill("Return rejected roll");
      await expect(page.getByRole("button", { name: locale === "bn" ? "সিদ্ধান্ত লিখুন" : "Record decision" })).toBeEnabled();
    });

    test(`the deliveries table shows the saved challan decision in ${locale}`, async ({ page, context, baseURL }) => {
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
      await mockReceiving(page, "store_incharge");
      const decisions = ["ACCEPT", "ACCEPT_WITH_REJECTS", "REJECT", "INSPECT_ALL", null] as const;
      await page.route(/\/api\/v1\/lots\?/, route => route.fulfill({ json: decisions.map((decision, index) => ({
        ...LOT, id: `lot-${index}`, challan_no: `CH-${index}`, decision,
        lot_verdict: "ACCEPT", rolls_registered: 2, rolls_inspected: 2, rolls_decided: 2,
      })) }));
      await page.goto("/lots");
      await expect(page.getByRole("columnheader", { name: locale === "en" ? "Challan decision" : "চালানের সিদ্ধান্ত" })).toBeVisible();
      for (const [index, label] of labels.entries()) {
        const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: `CH-${index}`, exact: true }) });
        await expect(row.getByRole("cell", { name: label, exact: true })).toBeVisible();
        await expect(row.getByRole("cell", { name: locale === "en" ? "Registered" : "নিবন্ধিত", exact: true })).toBeVisible();
      }
    });

    test(`the Inspect challan dropdown shows recorded decisions in ${locale}`, async ({ page, context, baseURL }) => {
      const renderingErrors: string[] = [];
      page.on("console", message => {
        if (message.type() === "error" && /hydrat|child of/i.test(message.text())) renderingErrors.push(message.text());
      });
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
      await mockReceiving(page, "inspector");
      const decisions = ["ACCEPT", "ACCEPT_WITH_REJECTS", "REJECT", "INSPECT_ALL", null] as const;
      await page.route("**/api/v1/lots", route => route.fulfill({ json: decisions.map((decision, index) => ({
        ...LOT, id: `lot-${index}`, challan_no: `CH-${index}`, decision,
        // The calculated verdict may differ from the recorded decision.
        lot_verdict: "ACCEPT",
      })) }));
      await page.goto("/inspect");
      const dropdown = page.getByTestId("inspection-challan");
      await expect(dropdown.locator("option:not([value=''])")).toHaveText(
        labels.map((label, index) => `CH-${index} · Mill · ${label}`),
      );
      await dropdown.selectOption("lot-2");
      await expect(dropdown.locator("option:checked")).toHaveText(`CH-2 · Mill · ${labels[2]}`);
      if (await page.evaluate(() => CSS.supports("appearance", "base-select"))) {
        const decision = dropdown.locator("selectedcontent span");
        await expect(decision).toHaveText(labels[2]);
        await expect(decision).toHaveCSS("color", "rgb(185, 28, 28)");
      }
      expect(renderingErrors).toEqual([]);
    });
  }

  for (const role of ["inspector", "qc_supervisor"]) {
    test(`${role} sees the right workflow notifications and links`, async ({ page }) => {
      await mockReceiving(page, role);
      await page.goto("/lots");
      const menu = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: "Notifications" }) });
      await menu.locator("summary").click();
      await expect(menu.getByText("The Store Manager registered a new challan.")).toBeVisible();
      await expect(menu.getByText("The Store Manager registered 1 roll.")).toBeVisible();
      await expect(menu.getByRole("link", { name: LOT.challan_no, exact: true }).first()).toHaveAttribute("href", `/lots/${LOT.id}`);
      const finished = menu.getByText("The Inspector finished this roll’s inspection.");
      if (role === "qc_supervisor") {
        await expect(finished).toBeVisible();
        await expect(menu.getByRole("link", { name: "TE-000001", exact: true })).toHaveAttribute("href", "/inspections/inspection-1#roll-decision");
      } else {
        await expect(finished).toHaveCount(0);
      }
    });
  }
});

test("password visibility toggles without changing the entered password", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.goto("/login");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("visibility-test-123");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("visibility-test-123");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
});
