import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/health", route => route.fulfill({
    json: { status: "ok", db: "ok", simulated_mode: true },
  }));
});

const colors = { dark: "rgb(16, 34, 48)", light: "rgb(238, 234, 224)" };
const bootstrap = "#threadeye-login-theme-bootstrap";

function listenForErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" || (message.type() === "warning" && /hydrat/i.test(message.text()))) {
      errors.push(message.text());
    }
  });
  return errors;
}

for (const theme of ["dark", "light"] as const) {
  test(`login keeps the ${theme} theme across navigation without React errors`, async ({ page, context, baseURL }) => {
    const errors = listenForErrors(page);
    await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
    await page.addInitScript(saved => {
      if (localStorage.getItem("te-theme") === null) localStorage.setItem("te-theme", saved);
    }, theme);
    let documentLoads = 0;
    page.on("domcontentloaded", () => { documentLoads++; });

    await page.goto("/");
    const login = page.locator(".te-linen");
    for (let visit = 0; visit < 2; visit++) {
      await page.getByRole("link", { name: "Log in", exact: true }).click();
      await expect(page).toHaveURL("/login");
      await expect(login).toHaveCSS("background-color", colors[theme]);
      expect(errors).toEqual([]);
      await page.goBack();
      await expect(page).toHaveURL("/");
    }
    await page.goForward();
    await expect(page).toHaveURL("/login");
    await expect(login).toHaveCSS("background-color", colors[theme]);
    expect(documentLoads).toBe(1);
    await expect(page.locator(bootstrap)).toHaveCount(0);

    await page.goto("/login");
    await expect(login).toHaveCSS("background-color", colors[theme]);
    await expect(page.locator(bootstrap)).toHaveCount(1);
    await expect(login.locator(":scope > script")).toHaveCount(0);
    await page.reload();
    await expect(login).toHaveCSS("background-color", colors[theme]);
    await expect(page.locator(bootstrap)).toHaveCount(1);

    await page.getByRole("button", { name: "বাংলা", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
    await expect(login).toHaveCSS("background-color", colors[theme]);
    await page.getByRole("button", { name: "English", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    const next = theme === "dark" ? "light" : "dark";
    await page.getByRole("button", { name: next === "dark" ? "Dark mode" : "Light mode" }).click();
    await expect(login).toHaveCSS("background-color", colors[next]);
    await page.reload();
    await expect(login).toHaveCSS("background-color", colors[next]);

    const username = page.getByRole("textbox", { name: "Username" });
    const password = page.locator("input[name=password]");
    const submit = page.getByRole("button", { name: "Log in", exact: true });
    await submit.click();
    await expect(username).toBeFocused();
    await password.fill("password-visibility-fixture");
    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password", exact: true }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("password-visibility-fixture");
    expect(errors).toEqual([]);
  });

  test(`logging out returns to the ${theme} login without React errors`, async ({ page, context, baseURL }) => {
    const errors = listenForErrors(page);
    await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
    await page.addInitScript(saved => localStorage.setItem("te-theme", saved), theme);
    const response = await page.request.post("/api/v1/auth/login", {
      data: { username: "inspector", password: process.env.E2E_PASSWORD ?? "threadeye-demo-2026" },
    });
    expect(response.ok()).toBe(true);
    await page.goto("/dashboard");
    await expect(page).toHaveURL("/dashboard");
    const logout = page.waitForResponse(response => response.url().endsWith("/api/v1/auth/logout"));
    await page.getByRole("button", { name: /Log out|লগআউট/i }).click();
    expect((await logout).status()).toBe(204);
    await expect(page).toHaveURL("/login");
    await expect(page.locator(".te-linen")).toHaveCSS("background-color", colors[theme]);
    await expect(page.locator('input[name="password"]')).toBeEditable();
    expect((await context.cookies()).some(cookie => cookie.name === "te_session")).toBe(false);
    expect(errors).toEqual([]);
  });
}

test("a saved dark login palette renders with hydration chunks blocked", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("te-theme", "dark"));
  await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, route => route.abort());
  await page.goto("/login");
  await expect(page.locator(".te-linen")).toHaveCSS("background-color", colors.dark);
  await expect(page.locator('input[name="password"]')).toBeVisible();
});

test("the login remains usable when theme storage is blocked", async ({ page, context, baseURL }) => {
  const errors = listenForErrors(page);
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage blocked for this test", "SecurityError"); },
    });
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Log in", exact: true }).click();
  const login = page.locator(".te-linen");
  await expect(login).toHaveCSS("background-color", colors.light);
  await page.getByRole("button", { name: "Dark mode" }).click();
  await expect(login).toHaveCSS("background-color", colors.dark);
  await page.reload();
  await expect(login).toHaveCSS("background-color", colors.light);
  await expect(page.getByRole("textbox", { name: "Username" })).toBeEditable();
  expect(errors).toEqual([]);
});
