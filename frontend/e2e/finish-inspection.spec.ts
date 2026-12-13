import { expect, test, type Page } from "@playwright/test";
import en from "../messages/en.json";
import bn from "../messages/bn.json";

const id = "00000000-0000-4000-8000-000000000004";
const path = `/api/v1/inspections/${id}`;

async function mockInspection(page: Page, loseResponse: "before-save" | "after-save" | false, interrupted: boolean) {
  let status = interrupted ? "interrupted" : "created";
  let checkpoint = interrupted ? 0 : -1;
  let attempts = 0;
  const completion = Promise.withResolvers<void>();
  const requestStarted = Promise.withResolvers<void>();
  const snapshot = () => ({
    id, status, checkpoint_frame: checkpoint, checkpoint_yd: [0, 2.06, 4.12][checkpoint + 1], last_seq: 0,
    roll_code: "SMBN-R02", machine_id: id, provider: { display_name: "Test detector", is_simulated: false },
    roll: { challan_no: "CH-01", supplier: "Test Mill", buyer: "Test Buyer", rule_profile: "Default 4-point" },
  });

  await page.route("**/health", route => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: false } }));
  await page.route("**/api/**", async route => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/api/v1/auth/me") return route.fulfill({ json: {
      id, role: "inspector", display_name: "Test inspector", permissions: ["inspections.read", "inspections.run"],
    } });
    if (endpoint === path) return route.fulfill({ json: snapshot() });
    if (endpoint === path + "/track") return route.fulfill({ json: {
      frame_count: 2, fps: 1, video_url: null, view_region: [0, 0, 3840, 248],
      px_per_cm: 24, roll_length_yd: 4.12, fabric_width_cm: 150,
      roll_y_top_px: [0, 248], fabric_x0_px: [142, 142],
      top_yd: [0, 2.06], bottom_yd: [2.06, 4.12], speed_m_min: [20, 20], state: ["running", "running"],
    } });
    if (endpoint === path + "/plan") return route.fulfill({ json: { frames: [] } });
    if (endpoint === path + "/events") return route.fulfill({ json: { events: [] } });
    if (endpoint === path + "/advance") {
      status = "running";
      checkpoint = 1;
      return route.fulfill({ json: { checkpoint_frame: checkpoint, events: [] } });
    }
    if (endpoint === path + "/complete") {
      attempts++;
      if (attempts === 1) {
        requestStarted.resolve();
        await completion.promise;
        if (loseResponse) {
          if (loseResponse === "after-save") status = "completed";
          return route.abort("failed");
        }
      }
      status = "completed";
      return route.fulfill({ json: snapshot() });
    }
    return route.fulfill({ json: [] });
  });
  return { release: () => completion.resolve(), started: requestStarted.promise, attempts: () => attempts };
}

for (const [locale, messages, failure] of [
  ["bn", bn, false],
  ["en", en, "before-save"],
  ["en", en, "after-save"],
] as const) {
  test(`finishing a roll keeps the interruption notice hidden (${locale}, ${failure || "success"})`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! },
      { name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    const completion = await mockInspection(page, failure, locale === "bn");
    const interruption = page.getByText(messages.live.resumeBanner, { exact: true });
    const finish = page.getByTestId("finish");
    await page.goto(`/inspect/${id}`);
    if (locale === "bn") await expect(interruption).toBeVisible();
    await page.getByTestId("start").click();
    await expect(finish).toBeEnabled();
    await finish.click();
    try {
      await completion.started;
      await expect(interruption).toHaveCount(0);
      await expect(finish).toHaveText(messages.live.finishing);
      await expect(finish).toBeDisabled();
    } finally {
      completion.release();
    }

    if (failure === "before-save") {
      await expect(page.getByRole("alert").filter({ hasText: messages.inspect.abortNetworkError })).toBeVisible();
      await expect(finish).toHaveText(messages.live.finish);
      await expect(finish).toBeEnabled();
      await finish.click();
    }
    await expect(page.getByTestId("compute-verdict")).toBeEnabled();
    await expect(interruption).toHaveCount(0);
    await expect(page.getByText(messages.inspect.abortNetworkError)).toHaveCount(0);
    expect(completion.attempts()).toBe(failure === "before-save" ? 2 : 1);
  });
}
