import { expect, test, type Page } from "@playwright/test";

// The new-delivery (challan) form: autocomplete on the text fields, and the international
// buyer directory. API calls are mocked, so no shared records change.

const BUYERS = [
  { id: "b-hm", name: "H&M", is_sample_data: false },
  { id: "b-zara", name: "Zara (Inditex)", is_sample_data: false },
  { id: "b-gap", name: "Gap Inc.", is_sample_data: false },
  { id: "b-sample", name: "Sample Buyer (fictional brand)", is_sample_data: true },
];

const SUPPLIERS = [
  { id: "s-dbl", name: "DBL Textiles Limited", country: "Bangladesh", is_sample_data: false },
  { id: "s-sample", name: "Sample Mill A, Shaoxing (fictional)", country: "China", is_sample_data: true },
];

const LOTS = [
  {
    id: "l-1",
    challan_no: "CH-2026-1004",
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
  },
];

const SUGGESTIONS = {
  challan_no: ["CH-2026-1004", "CH-2026-1104-01"],
  order_ref: ["ORD-4471", "ORD-8890"],
  fabric_type: ["Cotton twill 3/1", "Cotton poplin"],
  colour: ["Navy", "Off White"],
};

async function mockApi(page: Page, state?: { suggestions: typeof SUGGESTIONS; suggestionRequests: number }) {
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
    if (path === "/api/v1/lots" && route.request().method() === "POST") {
      if (state) {
        const body = route.request().postDataJSON() as { challan_no: string; order_ref: string | null; fabric_type: string; colour: string | null };
        state.suggestions = {
          ...state.suggestions,
          challan_no: [body.challan_no, ...state.suggestions.challan_no],
          order_ref: body.order_ref ? [body.order_ref, ...state.suggestions.order_ref] : state.suggestions.order_ref,
          fabric_type: [body.fabric_type, ...state.suggestions.fabric_type],
          colour: body.colour ? [body.colour, ...state.suggestions.colour] : state.suggestions.colour,
        };
      }
      return route.fulfill({ json: { id: "l-new" } });
    }
    if (path === "/api/v1/lots") return route.fulfill({ json: LOTS });
    if (path === "/api/v1/suppliers") return route.fulfill({ json: SUPPLIERS });
    if (path === "/api/v1/buyers") return route.fulfill({ json: BUYERS });
    if (path === "/api/v1/rule-profiles") {
      return route.fulfill({
        json: [{ id: "p-1", buyer_id: null, name: "Default 4-point", version: 1, status: "active", threshold_per_100: 40 }],
      });
    }
    if (path === "/api/v1/suggestions") {
      if (state) state.suggestionRequests += 1;
      return route.fulfill({ json: state?.suggestions ?? SUGGESTIONS, headers: { "Cache-Control": "no-store" } });
    }
    return route.fulfill({ json: [] });
  });
}

async function openForm(page: Page) {
  await mockApi(page);
  await page.goto("/lots");
  await page.getByRole("button", { name: "New delivery" }).click();
}

test("the delivery form suggests previous values without blocking new typing", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! }, { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await openForm(page);

  const challan = page.getByLabel("Challan no.");
  await challan.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect(page.getByRole("option", { name: "CH-2026-1004" })).toBeVisible();
  await expect(page.getByRole("option", { name: "CH-2026-1104-01" })).toBeVisible();

  // Typing filters the suggestions but keeps the typed text in the box.
  await challan.fill("CH-2026-11");
  await expect(page.getByRole("option", { name: "CH-2026-1104-01" })).toBeVisible();
  await expect(page.getByRole("option", { name: "CH-2026-1004" })).toHaveCount(0);
  await expect(challan).toHaveValue("CH-2026-11");

  // A value nobody used before is still accepted: typing is never blocked.
  await challan.fill("BRAND-NEW-CHALLAN");
  await expect(challan).toHaveValue("BRAND-NEW-CHALLAN");

  // Picking a suggestion writes it into the field.
  await challan.fill("");
  await challan.click();
  await page.getByRole("option", { name: "CH-2026-1004" }).click();
  await expect(challan).toHaveValue("CH-2026-1004");
});

test("registering a delivery refreshes suggestions for the next delivery", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! }, { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  const state = { suggestions: { ...SUGGESTIONS }, suggestionRequests: 0 };
  await mockApi(page, state);
  await page.goto("/lots");
  await page.getByRole("button", { name: "New delivery" }).click();
  await expect.poll(() => state.suggestionRequests).toBe(1);

  await page.getByLabel("Challan no.").fill("CH-NEWLY-REGISTERED");
  await page.getByLabel("Mill").selectOption("s-dbl");
  await page.getByRole("combobox", { name: "Buyer" }).fill("H&M");
  await page.getByLabel("Fabric type").fill("Cotton twill 3/1");
  await page.getByLabel("Rolls declared").fill("3");
  await page.getByRole("button", { name: "Register delivery" }).click();

  await expect.poll(() => state.suggestionRequests).toBeGreaterThan(1);
  expect(state.suggestions.challan_no).toContain("CH-NEWLY-REGISTERED");

  await page.goto("/lots");
  await page.getByRole("button", { name: "New delivery" }).click();
  const challan = page.getByLabel("Challan no.");
  await challan.click();
  await expect(page.getByRole("option", { name: "CH-NEWLY-REGISTERED" })).toBeVisible();
});

test("the buyer field lists international buyers and accepts a new name", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! }, { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await openForm(page);

  const buyer = page.getByRole("combobox", { name: "Buyer" });
  await buyer.click();
  await expect(page.getByRole("option", { name: "H&M" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Zara (Inditex)" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Gap Inc." })).toBeVisible();
  await expect(page.getByRole("option", { name: "Sample Buyer (fictional brand)" })).toBeVisible();

  // Filtering by a prefix finds the international buyer.
  await buyer.fill("Za");
  await expect(page.getByRole("option", { name: "Zara (Inditex)" })).toBeVisible();
  await expect(page.getByRole("option", { name: "H&M" })).toHaveCount(0);

  // An unknown buyer is kept as typed; the server creates it on save.
  await buyer.fill("Brand New Buyer Ltd");
  await expect(buyer).toHaveValue("Brand New Buyer Ltd");
});

test("the colour and fabric fields suggest what was used before", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! }, { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await openForm(page);

  const colour = page.getByLabel("Colour");
  await colour.click();
  await expect(page.getByRole("option", { name: "Navy" })).toBeVisible();
  await colour.fill("Nav");
  await expect(page.getByRole("option", { name: "Navy" })).toBeVisible();

  const fabric = page.getByLabel("Fabric type");
  await fabric.click();
  await expect(page.getByRole("option", { name: "Cotton twill 3/1" })).toBeVisible();
});

test("the suggestion list is valid HTML and hydrates without warnings", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! }, { name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  const problems: string[] = [];
  page.on("console", m => {
    if (/cannot be a descendant|hydrat/i.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", e => problems.push(e.message));

  await openForm(page);
  // Open each dropdown so every grouped listbox is rendered.
  for (const name of ["Challan no.", "Fabric type", "Colour"]) {
    await page.getByRole("combobox", { name }).click();
    await page.waitForTimeout(150);
  }
  await page.getByRole("combobox", { name: "Buyer" }).click();
  await page.waitForTimeout(300);

  // An <li> may never contain another <li>; grouping must not nest them.
  const nested = await page.evaluate(() => [...document.querySelectorAll("li li")].map(el => el.outerHTML.slice(0, 120)));
  expect(nested).toEqual([]);
  expect(problems).toEqual([]);
});
