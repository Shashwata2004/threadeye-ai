import { expect, test, type Page } from "@playwright/test";

// Hiding a delivery: the button on each row calls the hide endpoint, the row leaves the list,
// and the record itself is untouched (the server keeps it; only the list changes).
// API calls are mocked, so no shared records change.

const SUPPLIERS = [
  { id: "s-dbl", name: "DBL Textiles Limited", country: "Bangladesh", is_sample_data: false },
];

const BUYERS = [{ id: "b-hm", name: "H&M", is_sample_data: false }];

function lot(id: string, challan: string) {
  return {
    id,
    challan_no: challan,
    supplier: SUPPLIERS[0],
    buyer: BUYERS[0],
    order_ref: "ORD-4471",
    fabric_type: "Cotton twill 3/1",
    colour: "Navy",
    received_at: "2026-10-04",
    declared_rolls: 5,
    declared_total_yd: 500,
    rule_profile: null,
    sampling_pct: 10,
    status: "registered",
    decision: null,
    lot_verdict: null,
    rolls_registered: 5,
    is_sample_data: false,
    created_at: "2026-10-04T00:00:00Z",
  };
}

/** The list shrinks as deliveries are hidden; the hide endpoint archives, it never deletes. */
async function mockApi(page: Page, state: { lots: ReturnType<typeof lot>[]; hidden: string[] }) {
  await page.route("**/health", route => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: true } }));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") {
      return route.fulfill({
        json: {
          id: "store-user",
          username: "store",
          role: "store_incharge",
          display_name: "Demo Store In-charge",
          locale: "en",
          digit_style: "latin",
          permissions: ["lots.read", "lots.write", "master_data.read", "master_data.write", "inspections.read", "verification.read"],
        },
      });
    }
    const hide = path.match(/^\/api\/v1\/lots\/([^/]+)\/hide$/);
    if (hide) {
      const id = decodeURIComponent(hide[1]);
      state.hidden.push(id);
      const row = state.lots.find(l => l.id === id);
      // The server keeps the record and marks it archived.
      state.lots = state.lots.filter(l => l.id !== id);
      return route.fulfill({ json: { ...row, status: "archived" } });
    }
    if (path === "/api/v1/lots") return route.fulfill({ json: state.lots });
    if (path === "/api/v1/suppliers") return route.fulfill({ json: SUPPLIERS });
    if (path === "/api/v1/buyers") return route.fulfill({ json: BUYERS });
    if (path === "/api/v1/rule-profiles") {
      return route.fulfill({
        json: [{ id: "p-1", buyer_id: null, name: "Default 4-point", version: 1, status: "active", threshold_per_100: 40 }],
      });
    }
    if (path === "/api/v1/suggestions") return route.fulfill({ json: { challan_no: [], order_ref: [], fabric_type: [], colour: [] } });
    return route.fulfill({ json: [] });
  });
}

test("hiding a delivery removes it from the list but keeps it on the server", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! }, { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);

  const state = { lots: [lot("l-1", "CH-2026-1004"), lot("l-2", "CH-2026-1104-01")], hidden: [] as string[] };
  await mockApi(page, state);
  await page.goto("/lots");

  await expect(page.getByRole("link", { name: "CH-2026-1004" })).toBeVisible();
  await expect(page.getByRole("link", { name: "CH-2026-1104-01" })).toBeVisible();

  // Every row carries a hide button.
  await expect(page.getByRole("button", { name: "Hide" })).toHaveCount(2);

  await page.getByRole("row", { name: /CH-2026-1004/ }).getByRole("button", { name: "Hide" }).click();

  // The hide endpoint was called for that delivery...
  await expect.poll(() => state.hidden).toEqual(["l-1"]);
  // ...the row is gone from the list...
  await expect(page.getByRole("link", { name: "CH-2026-1004" })).toHaveCount(0);
  // ...and the other delivery is untouched.
  await expect(page.getByRole("link", { name: "CH-2026-1104-01" })).toBeVisible();
});

test("a reader without lots.write sees no hide button", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! }, { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);

  await page.route("**/health", route => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: true } }));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") {
      return route.fulfill({
        json: {
          id: "inspector-user",
          username: "inspector",
          role: "inspector",
          display_name: "Demo Inspector",
          locale: "en",
          digit_style: "latin",
          permissions: ["lots.read", "inspections.read", "verification.read"],
        },
      });
    }
    if (path === "/api/v1/lots") return route.fulfill({ json: [lot("l-1", "CH-2026-1004")] });
    return route.fulfill({ json: [] });
  });

  await page.goto("/lots");
  await expect(page.getByRole("link", { name: "CH-2026-1004" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide" })).toHaveCount(0);
});
