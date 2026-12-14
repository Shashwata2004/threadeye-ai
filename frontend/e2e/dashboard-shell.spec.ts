import { expect, test, type Page } from "@playwright/test";

const password = process.env.E2E_PASSWORD ?? "threadeye-demo-2026";

async function signIn(page: Page, username = "inspector") {
  const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:8080";
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL }]);
  const login = await page.request.post("/api/v1/auth/login", { data: { username, password } });
  expect(login.ok()).toBe(true);
}

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && !/^Failed to load resource:/.test(message.text())) errors.push(message.text());
  });
  return errors;
}

test("desktop rail preserves filters, active navigation and the authenticated Home path", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await page.goto("/dashboard");
  await expect(page.getByLabel("Mill", { exact: true })).toBeEnabled();
  const current = page.getByRole("navigation", { name: "Application navigation" })
    .getByRole("link", { name: "Dashboard" });
  await expect(current).toHaveAttribute("aria-current", "page");
  const filtered = page.waitForResponse(response =>
    response.url().includes("/api/v1/dashboard?all_time=true") && response.ok());
  await page.getByRole("button", { name: "All time" }).click();
  await filtered;
  const requests: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/v1/dashboard")) requests.push(request.url());
  });
  const collapse = page.getByRole("button", { name: "Collapse navigation" });
  const width = await page.locator("main").evaluate(node => node.getBoundingClientRect().width);
  await collapse.click();
  const expand = page.getByRole("button", { name: "Expand navigation" });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expect(current).toHaveAttribute("title", "Dashboard");
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect.poll(() => page.locator("main").evaluate(node => node.getBoundingClientRect().width)).toBeGreaterThan(width + 100);
  await expand.press("Enter");
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "All time" })).toHaveAttribute("aria-pressed", "true");
  expect(requests).toEqual([]);

  await page.getByRole("navigation").getByRole("link", { name: "Deliveries & rolls" }).click();
  await expect(page).toHaveURL(/\/lots$/);
  await expect(page.getByRole("navigation").getByRole("link", { name: "Deliveries & rolls" })).toHaveAttribute("aria-current", "page");
  const brand = page.getByRole("link", { name: "ThreadEye AI · Home" });
  await expect(brand).toHaveAttribute("href", "/");
  await brand.click();
  await expect(page).toHaveURL(url => url.pathname === "/" && !url.hash);
  await page.getByRole("navigation").getByRole("link", { name: "Features" }).click();
  await expect(page).toHaveURL(/\/#features$/);
  await page.getByRole("link", { name: "ThreadEye AI · Home" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/" && !url.hash);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThanOrEqual(1);
  expect((await (await page.request.get("/api/v1/auth/me")).json()).username).toBe("inspector");
  await page.goto("/dashboard");
  await expect(page.getByTestId("current-user")).toBeVisible();
  expect(errors).toEqual([]);
});

test("mobile modal supports keyboard dismissal, focus return and reachable destinations", async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await signIn(page);
  await page.goto("/dashboard");
  await expect(page.getByLabel("Mill", { exact: true })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const open = page.getByRole("button", { name: "Open navigation" });
  await open.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Application navigation" });
  await expect(drawer.getByRole("button", { name: "Close navigation" })).toBeFocused();
  expect(await open.getAttribute("aria-expanded")).toBe("true");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  await drawer.getByRole("link", { name: "Admin" }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId("permission-notice")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(errors).toEqual([]);
});

test("dashboard renders loading placeholders, empty results and request failure", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const dashboard = /\/api\/v1\/dashboard(?:\?|$)/;
  await page.route(dashboard, async route => {
    if (new URL(route.request().url()).searchParams.has("day")) return route.fulfill({ status: 503 });
    await expect(page.getByLabel("Mill", { exact: true })).toBeDisabled();
    await expect(page.getByTestId("kpi-tiles")).toContainText("—");
    return route.continue();
  });
  await page.goto("/dashboard");
  await expect(page.getByLabel("Mill", { exact: true })).toBeEnabled();
  await page.locator("#inspection-date").fill("2020-01-01");
  await expect(page.locator("main").getByRole("alert")).toContainText("HTTP 503", { timeout: 30000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.unroute(dashboard);
  await page.reload();
  await expect(page.getByLabel("Mill", { exact: true })).toBeEnabled();
  await page.locator("#inspection-date").fill("2020-01-01");
  await expect(page.getByText("No finalized inspections match these filters.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("dashboard switches themes and languages and docs branding returns Home", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Dark mode" }).click();
  await expect(page.getByRole("button", { name: "Light mode" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "বাংলা" }).click();
  await expect(page.getByRole("heading", { name: "ড্যাশবোর্ড" })).toBeVisible();
  await expect(page.getByRole("button", { name: "লাইট মোড" })).toBeVisible();
  await page.goto("/docs");
  const brand = page.getByRole("link", { name: "ThreadEye AI · প্রচ্ছদ" });
  await expect(brand).toHaveAttribute("href", "/");
  await brand.click();
  await expect(page).toHaveURL(url => url.pathname === "/");
  expect(errors).toEqual([]);
});

test("the signed-out login Home link works with the keyboard", async ({ page, baseURL }) => {
  const errors = collectErrors(page);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/");
  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Username" })).toBeEditable();
  const brand = page.getByRole("link", { name: "ThreadEye AI · Home" });
  await expect(brand).toHaveAttribute("href", "/");
  await brand.press("Enter");
  await expect(page).toHaveURL("/");
  expect(errors).toEqual([]);
});

test("recent status capsules show cutting completion separately in both themes", async ({ page, context, baseURL }) => {
  const errors = collectErrors(page);
  await context.addCookies([
    {name: "te_session", value: "ui-test", url: baseURL!},
    {name: "NEXT_LOCALE", value: "en", url: baseURL!},
  ]);
  await page.route("**/api/v1/auth/me", route => route.fulfill({json: {
    id: "supervisor", username: "supervisor", role: "qc_supervisor", display_name: "Test Supervisor",
    locale: "en", digit_style: "latin", permissions: ["inspections.read", "inspections.run"],
  }}));
  await page.route("**/health", route => route.fulfill({json: {status: "ok", db: "ok", simulated_mode: false}}));
  await page.route(/\/api\/v1\/inspections\?/, route => {
    if (new URL(route.request().url()).searchParams.get("limit") !== "10") return route.fulfill({json: []});
    return route.fulfill({ json: [
      { id: "approved", roll_code: "TE-H10-001", status: "completed", final_verdict: "ACCEPT", cutting_status: "approved" },
      { id: "acknowledged", roll_code: "TE-H10-002", status: "completed", final_verdict: "ACCEPT_WITH_CLAIM", cutting_status: "acknowledged" },
      { id: "pending", roll_code: "TE-H10-003", status: "completed", final_verdict: null, cutting_status: "not_issued" },
      { id: "aborted", roll_code: "TE-H10-004", status: "aborted", final_verdict: null, cutting_status: "not_issued" },
      { id: "done", roll_code: "TE-H10-005", status: "completed", final_verdict: "ACCEPT", cutting_status: "completed" },
    ] });
  });
  await page.goto("/inspect");
  const recent = page.getByRole("region", { name: "Recent inspections" });
  const approved = recent.getByTestId("inspection-progress-approved");
  await expect(approved.getByText("QC decision: Accept", { exact: true })).toHaveCSS("border-radius", "999px");
  const cutting = approved.getByText("Cutting instructions: Approved");
  await expect(cutting).toHaveCSS("color", "rgb(8, 97, 73)");
  await expect(approved.getByText("Cutting master receipt: Awaiting receipt")).toHaveAttribute("data-tone", "caution");
  await expect(recent.getByTestId("inspection-progress-acknowledged")).toContainText("Acknowledged");
  await expect(recent.getByTestId("inspection-progress-acknowledged").getByText("Cutting work done")).toHaveCount(0);
  const done = recent.getByTestId("inspection-progress-done");
  await expect(done.getByText("Cutting instructions: Approved")).toBeVisible();
  await expect(done.getByText("Cutting master receipt: Acknowledged")).toBeVisible();
  const completion = done.getByText("Cutting work done", {exact: true});
  await expect(completion).toHaveCSS("color", "rgb(93, 50, 155)");
  await expect(recent.getByTestId("inspection-progress-pending")).toContainText("Instructions not yet approved");
  await expect(recent.getByText("TE-H10-004")).toBeVisible();
  await expect(recent.getByTestId("inspection-progress-aborted")).toHaveCount(0);
  await expect(recent.getByRole("listitem").filter({ hasText: "TE-H10-001" }).getByRole("link", { name: "View" }))
    .toHaveAttribute("href", "/inspections/approved");
  await page.getByRole("button", { name: "Dark mode" }).click();
  await expect(cutting).toHaveCSS("color", "rgb(164, 231, 205)");
  await expect(completion).toHaveCSS("color", "rgb(222, 195, 255)");
  expect(errors).toEqual([]);
});

for (const [username, path, link] of [
  ["supervisor", "/inspect", "Inspect a roll"],
  ["store", "/lots", "Deliveries & rolls"],
  ["cutting", "/cutting", "Cutting work"],
  ["admin", "/admin", "Admin"],
] as const) {
  test(`${username} sees authorized navigation in the icon rail`, async ({ page }) => {
    const errors = collectErrors(page);
    await signIn(page, username);
    await page.goto(path);
    await page.getByRole("button", { name: "Collapse navigation" }).click();
    const destination = page.getByRole("navigation").getByRole("link", { name: link, exact: true });
    await expect(destination).toHaveAttribute("aria-current", "page");
    await expect(destination).toHaveAttribute("title", link);
    await expect(page.getByTestId("permission-notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
