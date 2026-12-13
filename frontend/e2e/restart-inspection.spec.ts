import { expect, test } from "@playwright/test";
import bn from "../messages/bn.json";
import en from "../messages/en.json";

const oldId = "00000000-0000-4000-8000-000000000004";
const newId = "00000000-0000-4000-8000-000000000005";
const inspections = "/api/v1/inspections";
const rollCode = "SMBN-R04-20261212-000030";

for (const [locale, messages, action] of [
  ["bn", bn, "restart"],
  ["en", en, "restart-at-end"],
  ["en", en, "resume"],
] as const) {
  test(`paused player has separate resume and restart controls (${locale}, ${action})`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "te_session", value: "ui-test", url: baseURL! },
      { name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    const atEnd = action === "restart-at-end";
    let aborted = false;
    let started = false;
    let resumed = false;
    let aborts = 0;
    let loads = 0;
    let firstAdvance: { start_key?: string; until_frame: number } | undefined;
    const positions = Array.from({ length: 20 }, (_, i) => i);
    const snapshot = (id: string) => ({
      id, roll_code: rollCode, machine_id: oldId, dataset_id: "upload-demo",
      status: id === oldId ? (aborted ? "aborted" : resumed ? "running" : "paused") : (started ? "running" : "created"),
      last_seq: 0, checkpoint_frame: id === oldId ? (atEnd || resumed ? 19 : 12) : (started ? 8 : -1),
      checkpoint_yd: id === oldId ? (atEnd || resumed ? 2 : 1.26) : (started ? 0.9 : 0),
      provider: { display_name: "Test detector", is_simulated: false },
      roll: { challan_no: "CH-01", supplier: "Test Mill", buyer: "Test Buyer", rule_profile: "Default 4-point" },
    });

    await page.route("**/health", route => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: false } }));
    await page.route("**/api/**", route => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      if (pathname === "/api/v1/auth/me") return route.fulfill({ json: {
        id: oldId, role: "inspector", display_name: "Test inspector", permissions: ["inspections.read", "inspections.run"],
      } });
      if (pathname === `${inspections}/${oldId}`) return route.fulfill({ json: snapshot(oldId) });
      if (pathname === `${inspections}/${newId}`) return route.fulfill({ json: snapshot(newId) });
      if (pathname.endsWith("/track")) return route.fulfill({ json: {
        frame_count: positions.length, fps: 1, video_url: "/api/v1/datasets/test/video", video_type: "video/mp4",
        view_region: [0, 0, 3840, 248], px_per_cm: 24, roll_length_yd: 2, fabric_width_cm: 150,
        roll_y_top_px: positions.map(i => i * 248), fabric_x0_px: positions.map(() => 142),
        top_yd: positions.map(i => i / 10), bottom_yd: positions.map(i => (i + 1) / 10),
        speed_m_min: positions.map(() => 20), state: positions.map(() => "running"),
      } });
      if (pathname.endsWith("/plan")) return route.fulfill({ json: { frames: [] } });
      if (pathname === `${inspections}/${oldId}/abort`) {
        aborts++;
        aborted = true;
        return route.fulfill({ json: snapshot(oldId) });
      }
      if (pathname === inspections && request.method() === "POST") {
        loads++;
        expect(aborted).toBe(true);
        expect(request.postDataJSON()).toMatchObject({
          roll_code: rollCode, machine_id: oldId, require_trained_detector: true,
        });
        if (atEnd && loads === 1) {
          return route.fulfill({ status: 503, json: { detail: "Could not load the roll. Try again." } });
        }
        return route.fulfill({ status: 201, json: snapshot(newId) });
      }
      if (pathname === `${inspections}/${newId}/advance`) {
        firstAdvance ??= request.postDataJSON();
        started = true;
        return route.fulfill({ json: { checkpoint_frame: 8, events: [] } });
      }
      if (pathname === `${inspections}/${oldId}/advance`) {
        firstAdvance ??= request.postDataJSON();
        resumed = true;
        return route.fulfill({ json: { checkpoint_frame: 19, events: [] } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto(`/inspect/${oldId}`);
    const controls = page.getByTestId("paused-playback-actions");
    const restart = controls.getByRole("button", { name: messages.live.restartFromStart, exact: true });
    const resume = controls.getByRole("button", {
      name: messages.live.resumeButton.replace("{yd}", atEnd ? "2.00" : "1.26"), exact: true,
    });
    await expect(controls.getByRole("button")).toHaveCount(2);
    await expect(restart).toBeEnabled();
    if (atEnd) await expect(resume).toBeDisabled();
    else await expect(resume).toBeEnabled();
    await expect(page.getByTestId("start")).toHaveCount(0);
    await expect(page.getByTestId("play-pause")).toHaveCount(0);
    await expect(page.getByTestId("abort")).toBeVisible();
    if (action === "resume") {
      const speed = page.getByRole("combobox", { name: messages.live.machineSpeed, exact: true });
      const indicator = page.getByTestId("machine-speed-indicator");
      const video = page.getByTestId("roll-video");
      await expect(speed).toHaveValue("");
      await expect(indicator).toContainText("20.0 m/min");
      await speed.selectOption("30");
      await expect(indicator).toContainText("30.0 m/min");
      await expect(video).toHaveJSProperty("playbackRate", 1.5);
      expect(firstAdvance).toBeUndefined();
      await resume.press("Space");
      await expect.poll(() => firstAdvance).toMatchObject({ start_key: expect.any(String), until_frame: 19 });
      await expect(page).toHaveURL(`/inspect/${oldId}`);
      await expect(controls).toHaveCount(0);
      await expect(video).toHaveJSProperty("playbackRate", 1.5);
      await speed.selectOption("");
      await expect(video).toHaveJSProperty("playbackRate", 1);
      await expect(indicator).toContainText("20.0 m/min");
      expect(aborts).toBe(0);
      expect(loads).toBe(0);
      return;
    }

    page.once("dialog", async dialog => {
      expect(dialog.message()).toBe(messages.live.restartFromStartConfirm);
      await dialog.dismiss();
    });
    await restart.click();
    expect(aborts).toBe(0);
    page.once("dialog", dialog => dialog.accept());
    await restart.click();

    if (atEnd) {
      await expect(page.getByText("Could not load the roll. Try again.")).toBeVisible();
      await page.getByTestId("restart-retry").click();
    }
    await expect(page).toHaveURL(`/inspect/${newId}`);
    await expect.poll(() => firstAdvance).toMatchObject({ start_key: expect.any(String), until_frame: 8 });
    expect(aborts).toBe(1);
    expect(loads).toBe(atEnd ? 2 : 1);
    await expect(restart).toHaveCount(0);
  });
}
