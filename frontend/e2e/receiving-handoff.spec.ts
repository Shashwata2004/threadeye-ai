import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { Lot, RollCreate } from "../src/lib/api/client";
import type { components } from "../src/lib/api/schema";

const LOT: Lot = {
  id: "challan-1", challan_no: "CH-042",
  supplier: { id: "mill", name: "Mill", is_sample_data: false }, buyer: { id: "buyer", name: "Buyer", is_sample_data: false },
  order_ref: "PO-9", fabric_type: "Twill", colour: "Navy", received_at: "2026-10-04", declared_rolls: 2,
  status: "registered", lot_verdict: null, is_sample_data: false, rolls_registered: 0, created_at: "2026-10-04T00:00:00Z",
  declared_total_yd: null, rule_profile: null, sampling_pct: 10,
};
type Roll = components["schemas"]["RollListItem"];
const video = (name: string) => ({ name, mimeType: "video/mp4", buffer: Buffer.from("1234ftyp") });

async function mockReceiving(page: Page, role: string, inspected = false) {
  const state = { deleteRequests: 0, deleted: false, uploads: 0, saves: 0 };
  const write = role === "store_incharge" || role === "admin";
  const canInspect = ["admin", "inspector", "qc_supervisor"].includes(role);
  const permissions = ["lots.read", "rolls.read", "inspections.read", "master_data.read"];
  if (write) permissions.push("lots.write", "lots.delete", "rolls.write");
  if (canInspect) permissions.push("inspections.run");
  if (role === "qc_supervisor" || role === "admin") permissions.push("verdict.decide");
  const rolls: Roll[] = inspected ? [{
    id: "roll-1", lot_id: LOT.id, roll_code: "TE-000001", mill_roll_no: "M-77", declared_length_yd: 112,
    declared_width_in: 60, dye_lot: "D-8", supervisor_decision: "ACCEPT_WITH_CLAIM", status: "inspected",
    selected_for_inspection: false, is_sample_data: false, gsm: null, label_printed_at: null,
  }] : [];
  await page.route("**/health", (route) => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: true } }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path.endsWith("/auth/me")) return route.fulfill({ json: { id: "test", role, locale: "en", display_name: "Test user", permissions } });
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
      return route.fulfill({ json: {
        upload_id: randomUUID(), seconds: 12.1, width_px: 960, height_px: 540, simulated: false,
        mill_roll_no: null, declared_length_yd: null, declared_width_in: null, dye_lot: null,
      } });
    }
    if (path === `/api/v1/lots/${LOT.id}/roll-videos`) {
      state.saves++;
      const body = route.request().postDataJSON() as { rolls: (RollCreate & { upload_id: string })[] };
      expect(new Set(body.rolls.map((item) => item.upload_id)).size).toBe(body.rolls.length);
      rolls.push(...body.rolls.map((roll, index): Roll => ({
        ...roll, id: `roll-${index + 1}`, lot_id: LOT.id, roll_code: `TE-00000${index + 1}`,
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
      status: inspected ? "HOLD_INSPECT_ALL" : "PENDING_SAMPLE", inspected: inspected ? 1 : 0, total_rolls: 2,
      required_sample: 1, failed: inspected ? 1 : 0, fail_pct: inspected ? 100 : 0, decision: null,
      rules: { hold_if_fail_pct_over: 20, reject_if_fail_pct_over: 50 },
      rolls: rolls.map((roll) => ({ final_verdict: roll.supervisor_decision })),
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
    await input.setInputFiles([video("one.mp4"), video("two.mp4")]);
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("two.mp4");
    await form.getByRole("button", { name: "Save rolls" }).click();
    await expect(form.getByRole("alert")).toContainText("Enter a roll number, length, and width");
    await expect(rows.first().getByLabel("Mill roll no.")).toHaveAttribute("aria-invalid", "true");
    expect(state.saves).toBe(0);

    for (const [label, value] of [["Mill roll no.", "M-77"], ["Length (yd)", "112"], ["Width (in)", "60"], ["Dye lot", "D-8"]]) {
      const list = await rows.first().getByLabel(label, { exact: true }).getAttribute("list");
      await expect(page.locator(`datalist[id="${list}"] option`)).toHaveAttribute("value", value);
    }
    for (let index = 0; index < 2; index++) {
      const row = rows.nth(index);
      await row.getByLabel("Mill roll no.").fill(`STORE-${index + 1}`);
      await row.getByLabel("Length (yd)").fill("112");
      await row.getByLabel("Width (in)").fill("60");
      await row.getByLabel("Dye lot").fill("D-8");
    }
    await form.getByRole("button", { name: "Save rolls" }).click();
    const table = page.getByTestId("rolls-table");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    expect(state.uploads).toBe(3);
    expect(state.saves).toBe(1);
    await table.getByRole("row").filter({ hasText: "TE-000001" }).getByRole("button", { name: "Edit" }).click();
    const editForm = table.getByRole("form", { name: "Edit roll TE-000001" });
    await editForm.getByLabel("Mill roll no.").fill("STORE-101");
    await editForm.getByRole("button", { name: "Save changes" }).click();
    await expect(table).toContainText("STORE-101");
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
    const rolls = page.getByTestId("rolls-table");
    await expect(rolls.getByRole("columnheader", { name: "Supervisor Decision" })).toBeVisible();
    await expect(rolls.getByRole("link", { name: /FAIL/i })).toBeVisible();
    await expect(rolls.getByRole("cell", { name: "Accept with a claim" })).toBeVisible();
    await expect(page.getByTestId("lot-decision-choice").locator('option[value="ACCEPT"]')).toBeDisabled();
    await expect(page.getByTestId("lot-decision-choice").locator('option[value="ACCEPT_WITH_REJECTS"]')).toBeDisabled();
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
