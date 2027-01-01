import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");
const root = new URL("./", import.meta.url);
const output = new URL("./outputs/", root);
await mkdir(output, { recursive: true });
const server = await createServer({ server: { host: "127.0.0.1", port: 4185, strictPort: true } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 343 } });
  await context.addInitScript(() => localStorage.setItem("theme", "dark"));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const base = "http://127.0.0.1:4185";
  const tools = ["party", "calculator", "freeze", "timeouts", "developments"];
  const reading = ["index", "news", "disclaimer"];
  const measurements = [];
  async function settleFonts(target) {
    await target.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
  }
  async function visit(name, mode = "auto", scroll = "auto") {
    const query = new URLSearchParams({ layoutLab: "1", labMode: mode, labScroll: scroll, party: "101" });
    await page.goto(`${base}/${name}.html?${query}`);
    await page.waitForFunction(() => window.__layoutLabReport);
  }
  async function report() {
    await page.waitForFunction(() => window.__layoutLabReport?.width === innerWidth &&
      window.__layoutLabReport?.viewport === innerHeight);
    return page.evaluate(() => window.__layoutLabReport);
  }
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 700 });
    for (const name of tools) {
      await visit(name);
      await page.waitForFunction(() => Number.isFinite(window.__layoutLabReport?.required));
      await settleFonts(page);
      const initial = await report();
      assert.equal(initial.compact, false, `${name} at 700 px`);
      const threshold = initial.required;
      measurements.push({ pointer: "fine", page: name, width, header: initial.normal, threshold });
      await page.setViewportSize({ width, height: threshold });
      await page.waitForFunction((h) => window.__layoutLabReport?.viewport === h, threshold);
      const at = await report();
      assert.equal(at.compact, false, `${name} at threshold ${threshold}`);
      await page.setViewportSize({ width, height: threshold - 1 });
      await page.waitForFunction((h) => window.__layoutLabReport?.viewport === h, threshold - 1);
      const below = await report();
      assert.equal(below.required, threshold, `${name} threshold must be stable`);
      assert.equal(below.compact, true, `${name} below threshold`);
      await page.setViewportSize({ width, height: 700 });
    }
    for (const name of reading) {
      await visit(name, "compact");
      const result = await report();
      assert.equal(result.compact, false, `${name} retains navigation`);
    }
  }
  await writeFile(new URL("measurements.json", output), JSON.stringify(measurements, null, 2) + "\n");

  await page.setViewportSize({ width: 390, height: 343 });
  for (const [mode, scroll, file] of [
    ["normal", "pane", "normal.png"],
    ["compact", "pane", "compact.png"],
    ["compact", "page", "page-scroll.png"],
  ]) {
    await visit("party", mode, scroll);
    await page.waitForSelector(".party-live__message");
    assert.equal(await page.locator(".party-live__message--turn.party-live__message--important").count(), 0);
    await page.evaluate((scrollMode) => {
      const stream = document.querySelector("[data-live-scroll]");
      stream.scrollTop = 0;
      if (scrollMode === "page") {
        window.scrollTo(0, stream.getBoundingClientRect().top + scrollY + 100);
      } else window.scrollTo(0, 0);
    }, scroll);
    await page.waitForTimeout(300);
    await page.screenshot({ path: fileURLToPath(new URL(file, output)) });
  }

  // The document scrolls from the middle of the log, and incoming messages
  // preserve a reader's position until they choose the jump action.
  await page.evaluate(() => {
    const stream = document.querySelector("[data-live-scroll]");
    window.scrollTo(0, stream.getBoundingClientRect().top + scrollY + 100);
  });
  const before = await page.evaluate(() => scrollY);
  await page.mouse.move(180, 180);
  await page.mouse.wheel(0, 160);
  await page.waitForFunction((y) => scrollY > y, before);
  const readingPosition = await page.evaluate(() => scrollY);
  await page.evaluate(() => window.postMessage({ type: "lab-message" }, location.origin));
  await page.locator("[data-live-jump]").waitFor({ state: "visible" });
  assert.ok(Math.abs((await page.evaluate(() => scrollY)) - readingPosition) < 3);
  await page.locator("[data-live-jump]").click();
  await page.waitForFunction(() => {
    const bottom = document.querySelector("[data-live-scroll]").getBoundingClientRect().bottom;
    return Math.abs(innerHeight - bottom) < 48;
  });
  await page.evaluate(() => window.postMessage({ type: "lab-message" }, location.origin));
  await page.waitForFunction(() => document.querySelectorAll(".party-live__message").length === 44);
  assert.ok(await page.evaluate(() => {
    const bottom = document.querySelector("[data-live-scroll]").getBoundingClientRect().bottom;
    return Math.abs(innerHeight - bottom) < 48;
  }));
  await page.mouse.move(180, 160);
  await page.locator(".menu-toggle img").evaluate((el) => {
    if (getComputedStyle(el).filter === "none") throw new Error("Resting icon should be translucent");
  });
  await page.locator(".menu-toggle").hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".menu-toggle img")).filter === "none");
  await page.locator(".menu-toggle").click();
  await page.locator(".side-menu").waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await page.locator("[data-theme-toggle]").click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  assert.deepEqual(errors, []);

  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto(`${base}/design-lab/`);
  await page.waitForFunction(() => document.querySelector("#decision").textContent === "Компактная");
  await page.screenshot({ path: fileURLToPath(new URL("lab.png", output)), fullPage: true });
  await page.locator("[data-preset=phone]").click();
  await page.waitForFunction(() => document.querySelector("#decision").textContent === "Обычная");
  await page.locator("[data-preset=half]").click();
  await page.waitForFunction(() => document.querySelector("#decision").textContent === "Компактная");
  await page.setViewportSize({ width: 1300, height: 700 });
  await page.goto(`${base}/design-lab/comparison.html`);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  await page.screenshot({ path: fileURLToPath(new URL("comparison.png", output)), fullPage: true });

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 343 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
  });
  const touch = await mobile.newPage();
  for (const width of [320, 390, 412, 768]) {
    await touch.setViewportSize({ width, height: 1200 });
    for (const name of tools) {
      await touch.goto(`${base}/${name}.html?layoutLab=1&party=101`);
      await touch.waitForFunction(() => Number.isFinite(window.__layoutLabReport?.required));
      await settleFonts(touch);
      const result = await touch.evaluate(() => window.__layoutLabReport);
      measurements.push({ pointer: "coarse", page: name, width, header: result.normal, threshold: result.required });
      if (width === 390) {
        await touch.setViewportSize({ width, height: result.required });
        await touch.waitForFunction((h) => window.__layoutLabReport?.viewport === h, result.required);
        assert.equal(await touch.evaluate(() => window.__layoutLabReport.compact), false);
        await touch.setViewportSize({ width, height: result.required - 1 });
        await touch.waitForFunction((h) => window.__layoutLabReport?.viewport === h, result.required - 1);
        assert.equal(await touch.evaluate(() => window.__layoutLabReport.compact), true);
        await touch.setViewportSize({ width, height: 1200 });
      }
    }
  }
  await touch.setViewportSize({ width: 390, height: 343 });
  await touch.goto(`${base}/party.html?layoutLab=1&party=101`);
  await touch.waitForFunction(() => document.documentElement.dataset.logScroll === "page");
  await touch.locator(".party-live__filter").evaluate((el) => el.scrollIntoView({ block: "start" }));
  const beforeTouch = await touch.evaluate(() => scrollY);
  const cdp = await mobile.newCDPSession(touch);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 190, y: 270 }] });
  for (const y of [250, 225, 200, 175, 150, 125]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 190, y }] });
    await touch.waitForTimeout(20);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await touch.waitForFunction((y) => scrollY > y, beforeTouch);
  assert.equal(await touch.locator("[data-live-scroll]").evaluate((el) => el.scrollTop), 0);
  await mobile.close();
  await writeFile(new URL("measurements.json", output), JSON.stringify(measurements, null, 2) + "\n");
  console.log("Проверены пороги, страницы, прокрутка, меню и стенд.");
  console.log(measurements);
  await context.close();
} finally {
  await browser?.close();
  await server.close();
}
