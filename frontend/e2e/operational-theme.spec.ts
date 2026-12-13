import { expect, test } from "@playwright/test";

const themes = {
  light: { surface: "rgb(255, 252, 245)", control: "rgb(255, 253, 248)" },
  dark: { surface: "rgb(24, 47, 63)", control: "rgb(18, 41, 55)" },
};

for (const [locale, theme, width] of [
  ["en", "light", 1440],
  ["en", "dark", 1440],
  ["bn", "light", 390],
  ["bn", "dark", 320],
] as const) {
  test(`operational surfaces and controls stay readable in ${locale} ${theme} at ${width}px`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width, height: 850 });
    await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    await page.addInitScript(value => localStorage.setItem("te-theme", value), theme);
    const login = await page.request.post("/api/v1/auth/login", {
      data: { username: "inspector", password: process.env.E2E_PASSWORD ?? "threadeye-demo-2026" },
    });
    expect(login.ok()).toBe(true);

    await page.goto("/inspect");
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const rollCode = page.getByTestId("roll-code");
    await expect(rollCode).toBeEditable();
    await expect(page.locator("main form")).toHaveCSS("background-color", themes[theme].surface);
    await expect(rollCode).toHaveCSS("background-color", themes[theme].control);
    await expect(page.getByTestId("inspection-challan")).toHaveCSS("background-color", themes[theme].control);
    const sections = page.locator("main section[aria-label]");
    await expect(sections).toHaveCount(2);
    for (const section of await sections.all()) {
      await expect(section).toHaveCSS("background-color", themes[theme].surface);
    }

    await expect(page.getByTestId("load-roll")).toBeDisabled();
    await rollCode.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(rollCode).toBeFocused();
    await expect(rollCode).toHaveCSS("outline-style", "solid");
    await expect(rollCode).toHaveCSS("outline-width", "2px");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.goto("/dashboard");
    await expect(page.getByTestId("kpi-tiles")).toBeVisible();
    await expect(page.getByTestId("kpi-tiles").locator(":scope > *").first())
      .toHaveCSS("background-color", themes[theme].surface);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

const muted = {
  light: { subtle: "rgb(244, 237, 224)", text: "rgb(70, 86, 106)" },
  dark: { subtle: "rgb(32, 59, 75)", text: "rgb(194, 208, 216)" },
};

for (const theme of ["light", "dark"] as const) {
  test(`disabled controls, destructive action and chart palette in ${theme}`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
    await page.addInitScript(value => localStorage.setItem("te-theme", value), theme);
    const password = process.env.E2E_PASSWORD ?? "threadeye-demo-2026";

    // Admin: the signed-in admin's own role select is disabled; primary buttons keep high-contrast ink inside .te-screen.
    expect((await page.request.post("/api/v1/auth/login", { data: { username: "admin", password } })).ok()).toBe(true);
    await page.goto("/admin");
    const ownRole = page.locator("main select:disabled").first();
    await expect(ownRole).toBeVisible();
    await expect(ownRole).toHaveCSS("background-color", muted[theme].subtle);
    await expect(ownRole).toHaveCSS("color", muted[theme].text);
    const create = page.getByRole("button", { name: "Create account" });
    await expect(create).toBeEnabled();
    await expect(create).toHaveCSS("color", theme === "dark" ? "rgb(16, 43, 53)" : "rgb(255, 253, 248)");
    await expect(page.locator("main input[type=password]")).toHaveCSS("background-color", themes[theme].control);

    // Inspect: the disabled Load roll primary button uses the muted unavailable treatment.
    await page.goto("/inspect");
    const loadRoll = page.getByTestId("load-roll");
    await expect(loadRoll).toBeDisabled();
    await expect(loadRoll).toHaveCSS("background-color", muted[theme].subtle);
    await expect(loadRoll).toHaveCSS("color", muted[theme].text);

    // The delete confirmation keeps a red action instead of the teal primary colour.
    await page.goto("/lots");
    const remove = page.getByRole("button", { name: "Delete", exact: true }).first();
    if (await remove.count()) {
      await remove.click();
      const confirm = page.getByRole("button", { name: "Delete challan" });
      await expect(confirm).toBeVisible();
      const background = await confirm.evaluate(el => getComputedStyle(el).backgroundColor);
      const [r, g, b] = background.match(/\d+/g)!.map(Number);
      expect(r).toBeGreaterThan(g + 40);
      expect(r).toBeGreaterThan(b + 40);
    }

    // Benchmark chart text follows the shell palette (no warm-brown literals).
    expect((await page.request.post("/api/v1/auth/login", { data: { username: "management", password } })).ok()).toBe(true);
    await page.goto("/benchmark");
    const legend = page.locator("[data-testid=benchmark-bars] .legendtext").first();
    await expect(legend).toBeVisible();
    const expected = theme === "dark" ? "rgb(241, 243, 233)" : "rgb(19, 45, 66)";
    expect(await legend.evaluate(el => getComputedStyle(el).fill)).toBe(expected);
  });
}
