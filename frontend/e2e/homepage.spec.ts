import { expect, test, type Page } from "@playwright/test";

const session = "homepage-fixture";
const users = {
  inspector: { role: "inspector", permissions: ["dashboard.own_shift", "lots.read", "inspections.read"] },
  cutting: { role: "cutting_master", permissions: ["cutting.read", "lots.read"] },
  store: { role: "store_incharge", permissions: ["lots.read"] },
} as const;
type User = keyof typeof users;

async function mockSession(page: Page, user: User) {
  const account = {
    ...users[user], id: user, username: user, display_name: user, locale: "en", digit_style: "latin",
  };
  const calls: string[] = [];
  await page.route("**/health", route => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: true } }));
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    calls.push(path);
    if (path === "/api/v1/auth/login") {
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toEqual({ username: user, password: "fixture-password" });
      return route.fulfill({
        headers: { "Set-Cookie": `te_session=${session}; Path=/; HttpOnly; SameSite=Lax` },
        json: account,
      });
    }
    if (path === "/api/v1/auth/logout") {
      expect(request.method()).toBe("POST");
      return route.fulfill({
        status: 204,
        headers: { "Set-Cookie": "te_session=; Path=/; Max-Age=0; HttpOnly" },
      });
    }
    const cookies = await page.context().cookies();
    if (!cookies.some(cookie => cookie.name === "te_session" && cookie.value === session)) {
      return route.fulfill({ status: 401, json: { detail: "Invalid session" } });
    }
    if (path === "/api/v1/auth/me") return route.fulfill({ json: account });
    if (path === "/api/v1/system/status") return route.fulfill({ json: { db: "ok", worker: { alive: false } } });
    if (path === "/api/v1/dashboard") {
      return route.fulfill({ json: { rolls: 0, verdicts: {}, defect_mix: {}, verification: {}, active: [] } });
    }
    return route.fulfill({ json: [] });
  });
  return calls;
}

test("anonymous and signed-in visitors get the same public homepage without API requests", async ({ page, context, baseURL }) => {
  const requests: string[] = [];
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.route(/\/(?:api\/|health(?:[?#]|$))/, route => {
    requests.push(route.request().url());
    return route.abort();
  });

  for (const signedIn of [false, true]) {
    if (signedIn) await context.addCookies([{ name: "te_session", value: session, url: baseURL! }]);
    expect((await page.goto("/"))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("ThreadEye AI");
    await expect(page.getByRole("img", { name: /overhead camera/i })).toBeVisible();
    await expect(page.getByTestId("current-user")).toHaveCount(0);
    await page.getByRole("button", { name: "বাংলা" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  }
  expect(requests).toEqual([]);
});

test("the Bangla homepage theme toggle is ready before it accepts clicks", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "bn", url: baseURL! }]);
  let release!: () => void;
  const scriptsReady = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, async route => {
    await scriptsReady;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const toggle = page.getByRole("button", { name: "ডার্ক মোড", exact: true });
  try {
    await expect(toggle).toBeDisabled();
  } finally {
    release();
  }
  await expect(toggle).toBeEnabled();
  await toggle.click();
  const home = page.locator("[data-theme]");
  await expect(home).toHaveAttribute("data-theme", "dark");
  await expect(home).toHaveCSS("background-color", "rgb(16, 34, 48)");
  await page.reload();
  await expect(home).toHaveAttribute("data-theme", "dark");
});

test("homepage navigation, keyboard focus, theme persistence and responsive layout", async ({ page, context, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.reload();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Explore Workflow" }).click();
  await expect(page).toHaveURL("/#workflow");
  await expect(page.getByRole("heading", { name: "How It Works: End-to-End Inspection Workflow" })).toBeInViewport();
  const nav = page.getByRole("navigation", { name: "Homepage navigation" });
  for (const [name, hash] of [["Features", "features"], ["Impact", "impact"], ["Home", "home"]]) {
    await nav.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(`/#${hash}`);
  }

  await page.getByRole("button", { name: "Dark mode" }).click();
  await expect(page.locator("[data-theme]")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.getByRole("button", { name: "Light mode" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "বাংলা" }).click();
  await expect(page.getByRole("link", { name: "কাজের ধাপ দেখুন" })).toBeVisible();
  for (const locale of ["en", "bn"]) {
    for (const width of [320, 390, 768, 1024, 1440, 1536]) {
      await page.setViewportSize({ width, height: 1000 });
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth);
      expect(noOverflow, `${locale} at ${width}px`).toBe(true);
    }
  }
  expect(errors).toEqual([]);
});

test("workflow arrows follow the reading order and the complete homepage is localized", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.goto("/");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ThreadEye AI");
  const workflow = page.locator("#workflow");
  const steps = workflow.getByRole("listitem");
  await expect(steps).toHaveCount(8);
  for (const [index, name] of ["Receiving", "Roll registration", "QR traceability", "AI-assisted inspection", "Human defect correction", "Four-point scoring", "Supervisor decision", "Reporting and evidence"].entries()) {
    await expect(steps.nth(index)).toHaveText(`${index + 1}. ${name}`);
    await expect(steps.nth(index).locator("svg").first()).toHaveAttribute("aria-hidden", "true");
  }

  for (const [width, columns] of [[320, 2], [390, 2], [768, 4], [1024, 4], [1440, 8], [1536, 8]]) {
    await page.setViewportSize({ width, height: 1000 });
    const layout = await steps.evaluateAll(items => items.map(item => ({
      top: item.getBoundingClientRect().top,
      arrow: item.querySelectorAll("svg").length === 2 && item.querySelectorAll("svg")[1].getClientRects().length > 0,
    })));
    expect(layout.filter(item => item.top === layout[0].top)).toHaveLength(columns);
    expect(layout.map(item => item.arrow)).toEqual(Array.from({ length: 8 }, (_, index) => columns > 2 && (index + 1) % columns !== 0));
  }

  const features = page.locator("#features");
  const impact = page.locator("#impact");
  const footer = page.getByRole("contentinfo");
  await expect(features.getByRole("heading", { level: 3 })).toHaveCount(4);
  await expect(impact.getByRole("listitem")).toHaveCount(3);
  await expect(footer.getByRole("listitem")).toHaveText(["AI assistance", "Human in the loop", "Traceability", "Quality decisions"]);
  await expect(footer).toContainText("Smart fabric inspection and quality decision support");
  await expect(page.locator("#workflow li, #features li, #impact li").locator("a, button, [tabindex]")).toHaveCount(0);
  await footer.getByRole("link", { name: "ThreadEye AI" }).click();
  await expect(page).toHaveURL("/#home");

  await page.getByRole("button", { name: "বাংলা" }).click();
  await expect(workflow.getByRole("heading")).toHaveText("কীভাবে কাজ করে: চালান গ্রহণ থেকে প্রতিবেদন পর্যন্ত");
  await expect(steps.first()).toHaveText("১. চালান গ্রহণ");
  await expect(steps.last()).toHaveText("৮. প্রতিবেদন ও প্রমাণ");
  await expect(features.getByRole("heading", { level: 2 })).toHaveText("প্রধান সুবিধা");
  await expect(impact.getByRole("heading")).toHaveText("কেন ThreadEye AI?");
  await expect(footer.getByRole("listitem")).toHaveText(["এআই সহায়তা", "পরিদর্শকের যাচাই", "রোলের তথ্যের যোগসূত্র", "মানসংক্রান্ত সিদ্ধান্ত"]);
});

test("anonymous requests stay gated and public docs remain open", async ({ request }) => {
  for (const path of ["/dashboard", "/inspect", "/lots", "/cutting", "/admin"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(new URL(response.headers().location, response.url()).pathname).toBe("/login");
  }
  expect((await request.get("/docs", { maxRedirects: 0 })).status()).toBe(200);
});

for (const [user, destination] of [["inspector", "/dashboard"], ["cutting", "/cutting"], ["store", "/lots"]] as const) {
  test(`login from the homepage lands ${user} at ${destination}`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
    const calls = await mockSession(page, user);
    await page.goto("/");
    await page.getByRole("link", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL("/login");
    await page.locator('[name="username"]').fill(user);
    await page.locator('[name="password"]').fill("fixture-password");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(destination);
    await expect(page.getByTestId("current-user")).toContainText(user);

    if (user === "inspector") {
      await expect(page.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
      await expect.poll(() => calls).toContain("/api/v1/dashboard");
    } else {
      expect(calls).not.toContain("/api/v1/dashboard");
    }

    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL("/login");
    expect(calls).toContain("/api/v1/auth/logout");
    expect((await context.cookies()).some(cookie => cookie.name === "te_session")).toBe(false);
    await page.goto("/dashboard");
    await expect(page).toHaveURL("/login");
  });
}

test("stale cookies cannot reveal dashboard content", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "te_session", value: "stale-fixture", url: baseURL! }]);
  const calls = await mockSession(page, "inspector");
  await page.goto("/dashboard");
  await expect(page).toHaveURL("/login");
  await expect(page.getByTestId("current-user")).toHaveCount(0);
  expect(calls).toContain("/api/v1/auth/me");
  expect(calls).not.toContain("/api/v1/dashboard");
});

test("restricted users get a usable permission notice without querying denied data", async ({ page, context, baseURL }) => {
  await context.addCookies([
    { name: "te_session", value: session, url: baseURL! },
    { name: "NEXT_LOCALE", value: "en", url: baseURL! },
  ]);
  const calls = await mockSession(page, "inspector");
  await page.goto("/audit");
  const notice = page.getByTestId("permission-notice");
  await expect(notice).toContainText("does not have permission");
  expect(calls).not.toContain("/api/v1/audit");
  await notice.getByRole("link").click();
  await expect(page).toHaveURL("/dashboard");
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
});
