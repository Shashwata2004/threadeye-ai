import { expect, test, type Locator, type Page } from "@playwright/test";
import { inspectionPhases, inspectionStage } from "../src/components/home/scene/timeline";

test("inspection timeline changes every two active seconds and wraps at twelve", () => {
  inspectionPhases.forEach((phase, index) => {
    expect(inspectionStage(index * 2)).toEqual({ phase, timeInPhase: 0 });
    expect(inspectionStage(index * 2 + 1.999).phase).toBe(phase);
  });
  expect(inspectionStage(12)).toEqual({ phase: "feed", timeInPhase: 0 });
  expect(inspectionStage(17.5)).toEqual({ phase: "defect", timeInPhase: 1.5 });
});

async function readFrame(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const gl = node.getContext("webgl2");
    if (!gl || gl.isContextLost()) throw new Error("Expected an active WebGL 2 context");
    const rgba = new Uint8Array(4);
    const samples: number[] = [];
    for (let y = 1; y < 16; y++) {
      for (let x = 1; x < 24; x++) {
        gl.readPixels(Math.floor(node.width * x / 24), Math.floor(node.height * y / 16),
          1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        samples.push(rgba[0] << 16 | rgba[1] << 8 | rgba[2]);
      }
    }
    return samples;
  });
}

test("a delayed 3D module shows the matching poster while homepage links work", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  let release = () => {};
  const loadGate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/_next\/static\/chunks\/.*\.js$/, async route => {
    const response = await route.fetch();
    if ((await response.text()).includes("threadeye:scene-renderer-ready")) await loadGate;
    await route.fulfill({ response });
  });
  await page.route("**/health", route => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: true } }));
  try {
    await page.goto("/", { waitUntil: "commit" });
    const poster = page.getByRole("img", { name: /overhead camera/i });
    await expect(poster).toHaveCSS("background-image", /home-inspection-light\..*webp/);
    const decoded = await poster.evaluate(async node => {
      const url = getComputedStyle(node).backgroundImage.match(/url\("(.*)"\)/)?.[1];
      if (!url) return 0;
      const image = new Image();
      image.src = url;
      await image.decode();
      return image.naturalWidth;
    });
    expect(decoded).toBeGreaterThan(0);
    await expect(page.locator("figure svg[role=img]")).toHaveCount(0);
    await expect(page.locator("[data-story-phase]")).toHaveAttribute("data-story-phase", "static");
    await expect(page.locator("[data-story-card]")).toHaveCount(0);
    await expect(page.locator('[data-scene-layer="loading"]')).toHaveCount(1);
    await expect(page.locator('[data-scene-layer="loading"]')).toBeHidden();
    await expect(page.locator('[data-scene-layer="ready"]')).toHaveCount(0);

    await page.getByRole("link", { name: "Explore Workflow" }).click();
    await expect(page).toHaveURL("/#workflow");
    await page.getByRole("link", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL("/login");
    release();
    await page.goto("/");
    await expect(page.locator('[data-scene-layer="ready"] canvas')).toBeVisible();
    const milestones = await page.evaluate(() => performance.getEntriesByType("mark").map(mark => mark.name));
    expect(milestones.indexOf("threadeye:scene-first-frame")).toBeGreaterThan(-1);
    expect(milestones.indexOf("threadeye:scene-revealed")).toBeGreaterThan(milestones.indexOf("threadeye:scene-first-frame"));
  } finally {
    release();
  }
});

type SceneClockWindow = Window & { sceneFrameTime: number };

async function setSceneFrameTime(page: Page, milliseconds: number) {
  await page.evaluate(async time => {
    (window as unknown as SceneClockWindow).sceneFrameTime = time;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }, milliseconds);
}

test("live inspection follows the six phases, loops and resumes from the paused phase", async ({ page, context, baseURL }) => {
  // Keep real browser draws and control their timestamps so polling cannot miss a phase under load.
  await page.addInitScript(() => {
    const sceneClock = window as unknown as SceneClockWindow;
    sceneClock.sceneFrameTime = 0;
    const requestFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => requestFrame(() => callback(sceneClock.sceneFrameTime));
  });
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.goto("/");
  const story = page.locator("[data-story-phase]");
  const canvas = page.locator('[data-scene-layer="ready"] canvas');
  const visibleStage = story.locator('[data-visible="true"]');
  await expect(canvas).toBeVisible();
  const firstCanvas = await canvas.elementHandle();
  const clockStarts = await page.evaluate(() =>
    performance.getEntriesByName("threadeye:scene-clock-start").map(mark => mark.startTime),
  );
  expect(clockStarts).toEqual([0]);
  for (const [index, phase] of [...inspectionPhases, "feed" as const].entries()) {
    await setSceneFrameTime(page, index * 2000 + 100);
    await expect(story).toHaveAttribute("data-story-phase", phase);
    await expect(visibleStage).toContainText(`Stage ${index % 6 + 1} of 6`);
    if (phase === "decision") {
      await expect(visibleStage).toContainText("Possible quality outcomes");
      await expect(visibleStage.locator("[data-outcome]")).toHaveText(["✓Pass", "!Borderline", "×Fail"]);
    }
  }

  await setSceneFrameTime(page, 14100);
  await expect(story).toHaveAttribute("data-story-phase", "scan");
  await page.getByRole("button", { name: "Pause animation" }).click();
  await setSceneFrameTime(page, 24100);
  await expect(story).toHaveAttribute("data-story-phase", "scan");
  await page.getByRole("button", { name: "Resume animation" }).click();
  await setSceneFrameTime(page, 24100);
  await expect(story).toHaveAttribute("data-story-phase", "scan");
  await setSceneFrameTime(page, 26100);
  await expect(story).toHaveAttribute("data-story-phase", "defect");
  expect(await firstCanvas?.evaluate(node => node === document.querySelector("figure canvas"))).toBe(true);
  expect(await page.evaluate(() => performance.getEntriesByName("threadeye:scene-first-frame").length)).toBe(1);
});

for (const locale of ["en", "bn"] as const) {
  test(`inspection story fits all supported widths and follows the theme (${locale})`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    await page.goto("/");
    const story = page.locator("[data-story-phase]");
    await expect(story.locator('[data-visible="true"]')).toContainText(
      locale === "en" ? "Fabric feeding" : "কাপড় পরীক্ষার জন্য এগিয়ে যাচ্ছে",
    );
    await page.getByRole("button", { name: locale === "en" ? "Dark mode" : "ডার্ক মোড" }).click();
    await expect(page.locator("[data-theme]")).toHaveAttribute("data-theme", "dark");
    for (const width of [320, 390, 768, 1024, 1440, 1536]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const card = page.locator('[data-story-card="scan"]');
      if (width >= 1440) await expect(card).toBeVisible();
      else await expect(card).toBeHidden();
    }
  });
}

test("3D renders visible pixels, animates, pauses, resumes and cleans up on remount", async ({ page, context, baseURL }) => {
  // Keep the GPU framebuffer readable between rAF callbacks for pixel assertions.
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value(this: HTMLCanvasElement, kind: string, options?: WebGLContextAttributes) {
        return getContext.call(this, kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options);
      },
    });
  });
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  const errors: string[] = [];
  const apiRequests: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route(/\/(?:api\/|health(?:[?#]|$))/, route => {
    apiRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto("/");
  const ready = page.locator('[data-scene-layer="ready"]');
  const canvas = ready.locator("canvas");
  await expect(canvas).toBeVisible();
  const firstFrame = await readFrame(canvas);
  expect(new Set(firstFrame).size).toBeGreaterThan(40);
  await expect.poll(() => readFrame(canvas)).not.toEqual(firstFrame);

  await page.getByRole("button", { name: "Pause animation" }).click();
  await expect(page.getByRole("button", { name: "Resume animation" })).toBeFocused();
  const pausedFrame = await readFrame(canvas);
  await page.waitForTimeout(220);
  expect(await readFrame(canvas)).toEqual(pausedFrame);
  await page.getByRole("button", { name: "Dark mode" }).click();
  await expect.poll(() => readFrame(canvas)).not.toEqual(pausedFrame);
  const darkFrame = await readFrame(canvas);
  await page.getByRole("button", { name: "Resume animation" }).click();
  await expect.poll(() => readFrame(canvas)).not.toEqual(darkFrame);
  expect(apiRequests).toEqual([]);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const hiddenFrame = await readFrame(canvas);
  await page.waitForTimeout(220);
  expect(await readFrame(canvas)).toEqual(hiddenFrame);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => readFrame(canvas)).not.toEqual(hiddenFrame);

  await page.setViewportSize({ width: 1440, height: 420 });
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await expect.poll(() => canvas.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThan(0);
  await page.waitForTimeout(150);
  const offscreenFrame = await readFrame(canvas);
  await page.waitForTimeout(220);
  expect(await readFrame(canvas)).toEqual(offscreenFrame);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await expect.poll(() => readFrame(canvas)).not.toEqual(offscreenFrame);

  const original = await canvas.elementHandle();
  await page.unroute(/\/(?:api\/|health(?:[?#]|$))/);
  await page.route("**/health", route => route.fulfill({ json: { status: "ok", db: "ok", simulated_mode: true } }));
  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL("/login");
  await expect(canvas).toHaveCount(0);
  await expect.poll(() => original?.evaluate((node: HTMLCanvasElement) =>
    !node.isConnected && node.getContext("webgl2")?.isContextLost())).toBe(true);

  await page.goBack();
  await expect(canvas).toHaveCount(1);
  expect(new Set(await readFrame(canvas)).size).toBeGreaterThan(40);
  expect(errors).toEqual([]);
});

test("reduced motion keeps the localized illustration and responds to preference changes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("figcaption")).toHaveText("কাপড় পরীক্ষার নমুনা কার্যপ্রবাহ");
  await expect(page.locator("[data-scene-poster]")).toBeVisible();
  await expect(page.locator("figure canvas")).toHaveCount(0);
  await expect(page.locator("[data-story-phase]")).toHaveAttribute("data-story-phase", "static");
  await expect(page.locator("[data-story-card]")).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const canvas = page.locator('[data-scene-layer="ready"] canvas');
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("button", { name: "অ্যানিমেশন থামান" })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(canvas).toHaveCount(0);
});

test("unavailable WebGL preserves the scene's size and usable homepage links", async ({ page, context, baseURL }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value(this: HTMLCanvasElement, kind: string, options?: WebGLContextAttributes) {
        return kind.startsWith("webgl") ? null : getContext.call(this, kind, options);
      },
    });
  });
  await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL! }]);
  await page.goto("/");
  await expect(page.locator('[data-scene-layer="unavailable"]')).toHaveCount(1);
  await expect(page.locator("[data-story-phase]")).toHaveAttribute("data-story-phase", "static");
  const illustration = page.getByRole("img", { name: /overhead camera/i });
  await expect(illustration).toBeVisible();
  const bounds = await illustration.boundingBox();
  expect(bounds!.width / bounds!.height).toBeCloseTo(7 / 4, 1);
  await page.getByRole("link", { name: "Explore Workflow" }).click();
  await expect(page).toHaveURL("/#workflow");
  await expect(page.getByRole("link", { name: "Log in", exact: true })).toHaveAttribute("href", "/login");
});

test("losing the WebGL context returns to the illustration", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator('[data-scene-layer="ready"] canvas');
  await expect(canvas).toBeVisible();
  const causedLoss = await canvas.evaluate((node: HTMLCanvasElement) => {
    const loseContext = node.getContext("webgl2")?.getExtension("WEBGL_lose_context");
    loseContext?.loseContext();
    return Boolean(loseContext);
  });
  expect(causedLoss).toBe(true);
  await expect(page.locator('[data-scene-layer="context-lost"]')).toHaveCount(1);
  await expect(page.locator("[data-story-phase]")).toHaveAttribute("data-story-phase", "static");
  await expect(page.locator("figure canvas")).toHaveCount(0);
  await expect(page.locator("[data-scene-poster]")).toBeVisible();
});
