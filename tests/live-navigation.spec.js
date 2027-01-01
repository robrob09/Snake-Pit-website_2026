const { expect, test } = require("./fixtures/party-api");

const cors = { "Access-Control-Allow-Origin": "*" };
const party = {
  id: "101", street: "Сумеречный переулок", street_code: "ul3",
  started_at: "2026-07-14T13:58:00+03:00", is_over: false,
};

test("short windows reveal compact controls on interaction and restore links above 560px", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 560 });
  await page.goto("/developments.html");
  const header = page.locator(".site-header");
  await expect(header.locator(".nav-links")).toBeHidden();
  await expect(header).toHaveCSS("height", "54px");
  await expect(header).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const logo = header.locator(".site-logo img");
  await expect(logo).toHaveCSS("filter", "opacity(0.32)");
  await header.locator(".site-logo").hover();
  await expect(logo).toHaveCSS("filter", "none");
  await header.locator(".menu-toggle").click();
  await expect(logo).toHaveCSS("filter", "none");
  await header.locator(".menu-toggle").click();
  await page.setViewportSize({ width: 1024, height: 561 });
  await expect(header.locator(".nav-links")).toBeVisible();
});

test("scrolling and wrapping live messages keep the same header", async ({ page }) => {
  await mockParty(page);
  await page.setViewportSize({ width: 1024, height: 561 });
  await page.goto("/party.html");
  const messages = page.locator(".party-live__message");
  await expect(messages.first()).toBeVisible();
  const header = page.locator(".site-header");
  for (const height of [561, 560]) {
    await page.setViewportSize({ width: 1024, height });
    const links = header.locator(".nav-links");
    await expect(links).toBeVisible({ visible: height > 560 });
    const initial = await header.boundingBox();
    await messages.evaluateAll((rows) => {
      for (const row of rows) row.append(" Длинное сообщение".repeat(50));
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await expect(links).toBeVisible({ visible: height > 560 });
    expect(await header.boundingBox()).toEqual(initial);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    expect(await header.boundingBox()).toEqual(initial);
  }
});

async function mockParty(page, gate = Promise.resolve()) {
  await page.route("**/api/v1/overview*", (route) => route.fulfill({
    headers: cors, json: {
      poll_interval_ms: 5000, catalogue: { status: "ready", parties: [party] },
      auto: { calc: null, freeze: null }, calc: {}, freeze: {},
    },
  }));
  await page.route("**/api/v1/parties/*/log*", async (route) => {
    await gate;
    const url = new URL(route.request().url());
    const messages = Array.from({ length: 20 }, (_, i) => ({
      clock: "14:20", kind: "chat", actor: "Алиса", text: `Сообщение ${i + 1}`,
    }));
    return route.fulfill({
      headers: cors, json: {
        status: "ready", party, players: [{ nickname: "Алиса", status: "alive", freeze: "clear", hp: 18 }],
        unmatched_damage: false, revision: "a".repeat(64), reset: false,
        count: messages.length, messages: messages.slice(Number(url.searchParams.get("after") || 0)),
      },
    });
  });
}

async function contextOffset(page) {
  return page.locator(".party-context").evaluate((el) =>
    el.getBoundingClientRect().top - parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-height")));
}

test("direct log and explicit Open reveal the players; automatic selection leaves the page alone", async ({ page }) => {
  await mockParty(page);
  await page.goto("/party.html");
  await expect(page.locator(".party-live__message").first()).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.locator("[data-party-form] input").fill("101");
  await page.locator("[data-party-form] button").click();
  await expect.poll(async () => Math.abs((await contextOffset(page)) - 12)).toBeLessThan(3);
  await page.locator("[data-party-select]").evaluate((el) => {
    el.value = "";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const position = await page.evaluate(() => scrollY);
  await expect(page.locator(".party-live__message").first()).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(position);
  await page.goto("/party.html?party=101");
  await expect.poll(async () => Math.abs((await contextOffset(page)) - 12)).toBeLessThan(3);
});

test("a manual scroll cancels a pending direct-link reveal", async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await mockParty(page, gate);
  await page.setViewportSize({ width: 390, height: 300 });
  await page.goto("/party.html?party=101");
  await page.evaluate(() => {
    window.__scrollDone = new Promise((resolve) => window.addEventListener("scrollend", resolve, { once: true }));
  });
  await page.mouse.move(180, 150);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await page.evaluate(() => window.__scrollDone);
  const position = await page.evaluate(() => scrollY);
  release();
  await expect(page.locator(".party-live__message").first()).toBeVisible();
  expect(Math.abs((await page.evaluate(() => scrollY)) - position)).toBeLessThan(4);
});

test("the splitter cannot enlarge the layout in a short viewport", async ({ page }) => {
  await mockParty(page);
  await page.setViewportSize({ width: 390, height: 300 });
  await page.goto("/party.html");
  await expect(page.locator(".party-live__message").first()).toBeVisible();
  await expect(page.locator("[data-party-splitter]")).toBeHidden();
  expect(await page.locator(".party-panel--sized").count()).toBe(0);
});
