import { expect, test } from "@playwright/test";

for (const locale of ["bn", "en"]) {
  test(`cutting master can acknowledge and complete cutting work (${locale})`, async ({page, context, baseURL}) => {
    const missingMessages: string[] = [];
    let acknowledged = false;
    let completed = false;
    let queueFetchedAfterAcknowledgement = false;
    let releaseQueue!: () => void;
    const queueResponse = new Promise<void>(resolve => { releaseQueue = resolve; });
    let releaseCompletion!: () => void;
    const completionResponse = new Promise<void>(resolve => { releaseCompletion = resolve; });
    page.on("console", message => {
      if (/MISSING_MESSAGE|Could not resolve/.test(message.text())) missingMessages.push(message.text());
    });
    await context.addCookies([{name: "te_session", value: "ui-test", url: baseURL!}, {name: "NEXT_LOCALE", value: locale, url: baseURL!}]);
    await page.route("**/health", route => route.fulfill({json: {status: "ok", db: "ok", simulated_mode: true}}));
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/auth/me")) return route.fulfill({json: {id: "cutting-user", username: "cutting", role: "cutting_master",
        display_name: "Cutting", locale, digit_style: "latin", permissions: ["cutting.read", "cutting.acknowledge", "lots.read", "inspections.read", "verification.read"]}});
      const receiptTime = acknowledged ? "2026-11-04T02:00:00Z" : null;
      const status = completed ? "completed" : acknowledged ? "acknowledged" : "approved";
      if (path === "/api/v1/cutting") {
        queueFetchedAfterAcknowledgement = acknowledged;
        if (acknowledged) await queueResponse;
        return route.fulfill({json: [
        {inspection_id: "approved-1", roll_code: "TE-000001", challan: "CH-1", status,
          approved_at: "2026-11-04T01:00:00Z", acknowledged_at: receiptTime, usable_yd: 12, skipped_yd: 1},
        {inspection_id: "approved-2", roll_code: "TE-000002", challan: "CH-2", status: "approved",
          approved_at: "2026-11-04T01:00:00Z", acknowledged_at: null, usable_yd: 10, skipped_yd: 3},
        {inspection_id: "received-1", roll_code: "TE-000003", challan: "CH-3", status: "acknowledged",
          approved_at: "2026-11-03T01:00:00Z", acknowledged_at: "2026-11-04T01:00:00Z", usable_yd: 9, skipped_yd: 4},
        ]});
      }
      if (path.startsWith("/api/v1/inspections/approved-1/cutting")) {
        if (path.endsWith("/acknowledge")) acknowledged = true;
        if (path.endsWith("/complete")) {
          await completionResponse;
          completed = true;
        }
        return route.fulfill({json: {
          inspection_id: "approved-1", source_hash: "test-plan",
          status: completed ? "completed" : acknowledged ? "acknowledged" : "approved",
          plan: {length_yd: 13, usable_yd: 12, skipped_yd: 1, segments: [],
            policy: {margin_in: 5, min_piece_yd: 3, min_points_to_cut: 1}},
        }});
      }
      return route.fulfill({status: 404, json: {detail: "mock endpoint unavailable"}});
    });
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/cutting$/);
    await expect(page.locator('nav[aria-label="main"] a[href="/cutting"]')).toHaveText(locale === "bn" ? "কাটিং কাজ" : "Cutting work");
    const table = page.getByTestId("cutting-work-list");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(table).toContainText("TE-000001");
    await expect(table).toContainText("TE-000002");
    await expect(table.getByRole("link").first()).toHaveAttribute("href", "/inspections/approved-1/cutting");
    await page.locator("main select").selectOption("acknowledged");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table).toContainText("TE-000003");
    await page.locator("main select").selectOption("all");
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await table.getByRole("row").filter({hasText: "TE-000001"}).getByRole("link").click();
    const completeLabel = locale === "bn" ? "কাজ শেষ করুন" : "Mark work done";
    try {
      await page.getByRole("button", {name: locale === "bn" ? "নির্দেশনা গ্রহণ নিশ্চিত" : "Acknowledge instructions"}).click();
      await expect.poll(() => queueFetchedAfterAcknowledgement).toBe(true);
      await expect(page.getByRole("button", {name: completeLabel})).toBeEnabled();
    } finally {
      releaseQueue();
    }
    await page.getByRole("link", {name: locale === "bn" ? "কাটিং কাজের তালিকায় ফিরুন" : "Back to cutting work"}).click();
    await expect(table).not.toContainText("TE-000001");
    await page.locator("main select").selectOption("acknowledged");
    await expect(table).toContainText("TE-000001");
    const work = table.getByRole("row").filter({hasText: "TE-000001"});
    const otherRoll = table.getByRole("row").filter({hasText: "TE-000003"});
    try {
      await work.getByRole("button", {name: completeLabel}).click();
      await expect(work.getByRole("button", {name: locale === "bn" ? "সেভ হচ্ছে…" : "Saving…"})).toBeDisabled();
      await expect(otherRoll.getByRole("button", {name: completeLabel})).toBeEnabled();
    } finally {
      releaseCompletion();
    }
    await expect(table).not.toContainText("TE-000001");
    await page.locator("main select").selectOption("completed");
    await expect(work).toContainText(locale === "bn" ? "কাজ শেষ" : "Work done");
    await expect(work.getByRole("button")).toHaveCount(0);
    expect(missingMessages).toEqual([]);
  });
}
