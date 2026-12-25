const { test, expect } = require("@playwright/test");
const cors = { "Access-Control-Allow-Origin": "*" };
const path = "**/api/v1/player-timeouts?**";
const feed = (page) => page.getByRole("list", { name: "Тайм-ауты от новых к старым" });
const search = (page) => page.getByLabel("Кто вышел по тайм-ауту");
const more = (page) => page.getByRole("button", { name: "Показать ещё" });
const retry = (page) => page.getByRole("button", { name: "Повторить запрос" });

function entry(index, nickname = `Игрок ${index}`, gap = index) {
  return {
    party_id: String(400 - index), nickname, street: "Сумеречный переулок",
    occurred_at: new Date(Date.parse("2026-07-14T21:02:00Z") - index * 36e5).toISOString(),
    parties_since_previous: gap,
  };
}

function respond(route, items, next = null, extra = {}) {
  return route.fulfill({
    headers: cors,
    json: {
      items, next_cursor: next, archive_through: "2026-07-13",
      parties_since_latest: items.length ? 23 : null, ...extra,
    },
  });
}

function pages(page, calls, size = 23) {
  return page.route(path, (route) => {
    const query = new URL(route.request().url()).searchParams;
    calls.push(query);
    const start = Number(query.get("before"));
    const end = Math.min(size, start + Number(query.get("limit")));
    const rows = Array.from({ length: end - start }, (_, i) => entry(start + i));
    return respond(route, rows, end < size ? String(end) : null);
  });
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

for (const width of [320, 390, 768, 1280]) {
  test(`directory opens a new document and three consecutive pages scroll naturally at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 680 });
    const calls = [];
    const otherRequests = [];
    page.on("request", (request) => {
      if (/api\/v1\/(parties|overview)/.test(request.url())) otherRequests.push(request.url());
    });
    await pages(page, calls);
    await page.goto("/developments.html");
    await expect(page.locator("[data-timeout-list], [aria-controls='player-timeouts']")).toHaveCount(0);
    expect(calls).toHaveLength(0);
    const link = page.getByRole("link", { name: "Тайм-ауты" });
    await expect(link).toHaveAttribute("href", "timeouts.html");
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/timeouts\.html$/);
    await expect(page.getByRole("heading", { name: "Тайм-ауты" })).toBeVisible();
    const rows = feed(page).locator(":scope > li");
    await expect(rows).toHaveCount(10);
    await expect(rows.first()).toContainText("Игрок 0");
    await expect(rows.first().getByRole("link")).toHaveAttribute("href", "https://www.mafiaonline.ru/log/400");
    await expect(feed(page).locator(".timeout-row__gap:visible")).toHaveCount(9);
    await expect(feed(page).locator(".timeout-row__gap").first()).toBeEmpty();
    await expect(page.getByText("23 партии без тайм-аутов")).toBeVisible();
    expect(await feed(page).evaluate((list) => list.clientHeight === list.scrollHeight)).toBe(true);
    await expect(more(page)).not.toBeInViewport();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scroll = await page.evaluate(() => scrollY);
    expect(scroll).toBeGreaterThan(0);
    await more(page).press("Enter");
    await expect(rows).toHaveCount(20);
    await expect(rows.nth(10).getByRole("link")).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(scroll);
    await expect(rows.nth(9).getByText("9 партий без тайм-аутов")).toBeVisible();
    await more(page).click();
    await expect(rows).toHaveCount(23);
    await expect(rows.last()).toContainText("Игрок 22");
    await expect(more(page)).toBeHidden();
    expect(calls.map((q) => [q.get("limit"), q.get("before")])).toEqual([["10", null], ["10", "10"], ["10", "20"]]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole("button", { name: "К свежим" }).click();
    await expect(rows).toHaveCount(10);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.getByRole("main").getByRole("link", { name: "Наши разработки" }).click();
    await expect(page).toHaveURL(/\/developments\.html$/);
    expect(otherRequests).toEqual([]);
  });
}

test("Enter and plus pin a single name and keep focus for the next one", async ({ page }) => {
  const calls = [];
  await pages(page, calls);
  await page.goto("/timeouts.html");
  await expect(search(page)).toHaveAttribute("placeholder", "Никнейм выходившего по тайм-ауту");
  await search(page).fill("Анна");
  await search(page).press("Enter");
  await expect(search(page)).toHaveValue("");
  await expect(search(page)).toBeFocused();
  await expect(page.locator("[data-search-chips] button")).toHaveText(["Анна"]);
  await search(page).fill("Борис");
  await page.locator("[data-search-add]").click();
  await expect(page.locator("[data-search-chips] button")).toHaveText(["Анна", "Борис"]);
  await expect(search(page)).toHaveValue("");
});

test("scrolls through the archive before replacing it with recent results", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await pages(page, []);
  await page.goto("/timeouts.html");
  await more(page).click();
  const rows = feed(page).locator(":scope > li");
  await expect(rows).toHaveCount(20);
  await page.evaluate(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    const start = scrollY;
    document.addEventListener("scroll", () => {
      if (scrollY > 0 && scrollY < start && document.querySelectorAll(".timeout-row").length === 20) {
        window.sawIntermediatePosition = true;
      }
    });
  });
  await page.getByRole("button", { name: "К свежим" }).click();
  await expect(rows).toHaveCount(10);
  expect(await page.evaluate(() => [scrollY, window.sawIntermediatePosition])).toEqual([0, true]);
});

test("filters all archive pages by aliases, normalizes whitespace and case and resets to the latest", async ({ page }) => {
  const calls = [];
  await page.route(path, (route) => {
    const query = new URL(route.request().url()).searchParams;
    const names = query.getAll("nickname");
    calls.push([names, query.get("before")]);
    if (!names.length) return respond(route, [entry(0, "Другой")]);
    return query.has("before") ? respond(route, [entry(30, "Тихий Лис", null)]) :
      respond(route, [entry(12, "Лёд", 13)], "next+page=");
  });
  await page.goto("/timeouts.html");
  await expect(feed(page)).toContainText("Другой");
  await search(page).fill("   Лёд ; Тихий    Лис, ЛЁД,, тихий лис;");
  await search(page).press("Enter");
  await expect(feed(page)).not.toContainText("Другой");
  await expect(feed(page)).toContainText("Лёд");
  await more(page).click();
  await expect(feed(page)).toContainText("Тихий Лис");
  await expect(page.getByText("13 партий без тайм-аутов по этим никам")).toBeVisible();
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(feed(page)).toContainText("Другой");
  await expect(search(page)).toHaveValue("");
  await expect(search(page)).toBeFocused();
  expect(calls).toEqual([[[], null], [["Лёд", "Тихий Лис"], null], [["Лёд", "Тихий Лис"], "next+page="], [[], null]]);
});

for (const [label, invalid] of [["long nickname", "Я".repeat(161)], ["too many aliases", Array.from({ length: 21 }, (_, i) => i).join(",")]]) {
  test(`rejects ${label} without losing loaded history or making another request`, async ({ page }) => {
    const calls = [];
    await pages(page, calls);
    await page.goto("/timeouts.html");
    await expect(feed(page).locator(":scope > li")).toHaveCount(10);
    await search(page).fill(invalid);
    await search(page).press("Enter");
    await expect(search(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert")).toContainText("до 20 ников");
    await expect(feed(page).locator(":scope > li")).toHaveCount(10);
    expect(calls).toHaveLength(1);
    await search(page).fill("Анна");
    await expect(page.getByRole("alert")).toBeHidden();
  });
}

test("replaces a stale result during search and ignores the earlier response", async ({ page }) => {
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  await page.route(path, async (route) => {
    const name = new URL(route.request().url()).searchParams.get("nickname");
    if (name === "Поздний") await delayed;
    return respond(route, [entry(0, name || "Исходный")]);
  });
  await page.goto("/timeouts.html");
  await expect(feed(page)).toContainText("Исходный");
  await search(page).fill("Поздний");
  const started = page.waitForRequest((request) => new URL(request.url()).searchParams.get("nickname") === "Поздний");
  await search(page).press("Enter");
  await started;
  await expect(feed(page).locator(":scope > li")).toHaveCount(0);
  await page.getByRole("button", { name: "Удалить ник Поздний" }).click();
  await search(page).fill("Нужный");
  await search(page).press("Enter");
  await expect(feed(page)).toContainText("Нужный");
  release();
  await expect(feed(page)).not.toContainText("Поздний");
});

for (const [code, body] of [[404, '{"detail":"Not Found"}'], [503, "error"], [200, "{}"], [200, "<html>error</html>"]]) {
  test(`distinguishes a broken response (${code} ${body.slice(0, 3)}) from an empty search`, async ({ page }) => {
    let failed = true;
    await page.route(path, (route) => failed ?
      route.fulfill({ status: code, headers: cors, body }) : respond(route, [entry(1)]));
    await page.goto("/timeouts.html");
    await expect(page.getByRole("status")).toContainText("не загрузились");
    await expect(retry(page)).toBeVisible();
    failed = false;
    await retry(page).click();
    await expect(feed(page)).toContainText("Игрок 1");
    await expect(retry(page)).toBeHidden();
  });
}

test("keeps local aliases separate from searches, including refresh, reset and deletion", async ({ page }) => {
  const requests = [];
  await page.route(path, (route) => {
    const request = route.request();
    const participants = request.postDataJSON();
    const query = new URL(request.url()).searchParams;
    requests.push([participants, query.getAll("nickname")]);
    return respond(route, [entry(1, participants ? "Сосед" : "Общая лента")], null, { parties_since_latest: 0 });
  });
  await page.goto("/timeouts.html");
  await expect(feed(page)).toContainText("Общая лента");
  await expect(page.locator("[data-timeout-streak]")).toBeEmpty();
  await expect(page.locator("[data-timeout-streak]")).toBeVisible();
  const mine = page.locator("[data-mine]");
  const alias = page.locator("#my-nickname");
  const toggle = page.getByRole("button", { name: "Дополнительные фильтры" });
  await expect(mine).toBeHidden();
  await toggle.click();
  await mine.check();
  await alias.fill("Лёд");
  await expect(feed(page)).toContainText("Сосед");
  expect(requests.at(-1)).toEqual([["Лёд"], []]);
  await alias.press("Enter");
  for (const name of ["ЛЁД", "Тихий Лис"]) {
    await alias.fill(name);
    await alias.press("Enter");
  }
  await expect(page.locator("[data-my-chips] button")).toHaveCount(2);
  await expect.poll(() => requests.at(-1)).toEqual([["Лёд", "Тихий Лис"], []]);
  await toggle.click();
  await expect(mine).toBeHidden();
  await search(page).fill("Сосед");
  await search(page).press("Enter");
  await expect.poll(() => requests.at(-1)).toEqual([["Лёд", "Тихий Лис"], ["Сосед"]]);
  await toggle.click();
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(feed(page)).toContainText("Общая лента");
  await expect(mine).not.toBeChecked();
  await mine.check();
  await expect(feed(page)).toContainText("Сосед");
  await page.reload();
  await toggle.click();
  await expect(mine).not.toBeChecked();
  await expect(feed(page)).toContainText("Общая лента");
  expect(requests.at(-1)).toEqual([null, []]);
  await mine.check();
  await expect(feed(page)).toContainText("Сосед");
  await page.getByRole("button", { name: "Удалить ник Лёд" }).click();
  await expect.poll(() => requests.at(-1)).toEqual([["Тихий Лис"], []]);
});

test("updates live and always centers gaps on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const calls = [];
  await pages(page, calls);
  await page.goto("/timeouts.html");
  await search(page).fill("Лис");
  await page.locator("[data-search-add]").click();
  await search(page).fill("Сова");
  await search(page).press("Enter");
  await expect.poll(() => calls.at(-1).getAll("nickname")).toEqual(["Лис", "Сова"]);
  await page.getByRole("button", { name: "Удалить ник Сова" }).click();
  await expect.poll(() => calls.at(-1).getAll("nickname")).toEqual(["Лис"]);
  await expect(page.locator("[data-gap-style]")).toHaveCount(0);
  await page.locator("[data-toggle-filters]").click();
  await page.locator("[data-mine]").check();
  await expect(page.locator("#my-nickname")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect.poll(() => calls.at(-1).getAll("nickname")).toEqual([]);
  await search(page).fill("Сосед");
  await expect.poll(() => calls.at(-1).getAll("nickname")).toEqual(["Сосед"]);
  await search(page).fill("");
  await expect.poll(() => calls.at(-1).getAll("nickname")).toEqual([]);
});

test("shows the street on hover and focus and uses the same centered gap above the newest party", async ({ page }) => {
  await page.route(path, (route) => respond(route, [entry(3), entry(4)], null, { parties_since_latest: 3 }));
  await page.goto("/timeouts.html");
  const icon = page.locator(".timeout-street").first();
  const tip = icon.locator(".timeout-tooltip");
  await expect(tip).toBeHidden();
  await icon.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(entry(3).street);
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await page.mouse.move(0, 0);
  await icon.focus();
  await expect(tip).toBeVisible();
  await expect(page.locator(".timeout-row__gap:visible")).toHaveText(["3 партии без тайм-аутов", "3 партии без тайм-аутов"]);
});

test("omits dates and zero labels and uses Russian plural forms for positive gaps", async ({ page }) => {
  const counts = [0, 1, 2, 5, 11, 12, 21, 22, 111, 124];
  const rows = counts.map((gap, i) => entry(i, undefined, gap));
  rows[0].players = [{ nickname: rows[0].nickname, occurred_at: rows[0].occurred_at },
    { nickname: "Второй игрок", occurred_at: rows[0].occurred_at }];
  delete rows[0].nickname;
  rows.push(entry(40));
  await page.route(path, (route) => respond(route, rows));
  await page.goto("/timeouts.html");
  await expect(feed(page).locator("time")).toHaveCount(0);
  await expect(feed(page).getByRole("img").first()).toHaveAccessibleName(rows[0].street);
  await expect(feed(page).locator(":scope > li").first().locator("strong")).toHaveText(["Игрок 0", "Второй игрок"]);
  await expect(feed(page).locator(".timeout-row__gap:visible")).toHaveText([
    "",
    ...["1 партия", "2 партии", "5 партий", "11 партий", "12 партий",
      "21 партия", "22 партии", "111 партий", "124 партии"].map((text) => text + " без тайм-аутов"),
  ]);
});

test("retries a failed next page with the same cursor, preserves old rows and rejects duplicates", async ({ page }) => {
  const calls = [];
  await page.route(path, (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("before");
    calls.push(cursor);
    if (!cursor) return respond(route, [entry(1)], "again");
    if (calls.length === 2) return route.fulfill({ status: 503, headers: cors });
    return respond(route, [entry(1), entry(1, "Другой игрок"), entry(2)]);
  });
  await page.goto("/timeouts.html");
  await more(page).click();
  await expect(page.getByRole("status")).toContainText("следующую часть");
  await expect(feed(page)).toContainText("Игрок 1");
  await retry(page).click();
  await expect(feed(page).locator(":scope > li")).toHaveCount(2);
  await expect(feed(page).locator(":scope > li").first().locator("strong")).toHaveText(["Игрок 1", "Другой игрок"]);
  expect(calls).toEqual([null, "again", "again"]);
});

test("does not collapse loaded archive pages on automatic refresh, online or visibility changes", async ({ page }) => {
  await page.clock.install();
  const calls = [];
  await pages(page, calls);
  await page.goto("/timeouts.html");
  await expect(feed(page).locator(":scope > li")).toHaveCount(10);
  await page.clock.fastForward(12500);
  await expect.poll(() => calls.length).toBe(2);
  await more(page).click();
  await expect(feed(page).locator(":scope > li")).toHaveCount(20);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(70000);
  await expect(feed(page).locator(":scope > li")).toHaveCount(20);
  expect(calls).toHaveLength(3);
});

for (const [loaded, transition] of [[10, "visibility"], [20, "visibility"], [10, "history"], [20, "history"]]) {
  test(`resumes an interrupted archive request after ${transition} with ${loaded} existing rows`, async ({ page }) => {
    await page.addInitScript(() => {
      window.testHidden = false;
      Object.defineProperty(document, "hidden", { get: () => window.testHidden });
    });
    const calls = [];
    await page.route(path, (route) => {
      const start = Number(new URL(route.request().url()).searchParams.get("before"));
      calls.push(start);
      if (start === loaded && calls.filter((value) => value === loaded).length === 1) return;
      return respond(route, Array.from({ length: 10 }, (_, index) => entry(start + index)), String(start + 10));
    });
    await page.goto("/timeouts.html");
    const rows = feed(page).locator(":scope > li");
    await expect(rows).toHaveCount(10);
    if (loaded === 20) {
      await more(page).click();
      await expect(rows).toHaveCount(20);
    }
    await more(page).click();
    await expect.poll(() => calls.at(-1)).toBe(loaded);
    await page.evaluate((kind) => {
      if (kind === "history") {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      } else {
        window.testHidden = true;
        document.dispatchEvent(new Event("visibilitychange"));
        window.testHidden = false;
        document.dispatchEvent(new Event("visibilitychange"));
      }
    }, transition);
    await expect(rows).toHaveCount(loaded + 10);
    await expect(rows.first()).toContainText("Игрок 0");
    await expect(rows.last()).toContainText(`Игрок ${loaded + 9}`);
    expect(calls).toEqual(loaded === 20 ? [0, 10, 20, 20] : [0, 10, 10]);
  });
}

test("renders markup-like nicknames as text and wraps long names on small screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 690 });
  const malicious = '<img src=x onerror="window.forged=true">';
  await page.route(path, (route) => respond(route, [entry(1, malicious), entry(2, "ю".repeat(160))]));
  await page.goto("/timeouts.html");
  await expect(feed(page)).toContainText(malicious);
  await expect(feed(page).locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("shows archive progress or failure instead of claiming no matches during sync", async ({ page }) => {
  let state = { syncing: true };
  await page.route(path, (route) => respond(route, [], null, state));
  await page.goto("/timeouts.html");
  await expect(page.getByText(/Сверяем архив/)).toBeVisible();
  state = { sync_failed: true };
  await search(page).fill("Тихий Лис");
  await search(page).press("Enter");
  await expect(page.getByText(/Часть логов недоступна/)).toBeVisible();
  await expect(page.getByText(/не найдены/)).toBeHidden();
  state = {};
  await search(page).press("Enter");
  await expect(page.getByRole("status")).toContainText("По этим никам тайм-ауты не найдены");
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(page.getByText("Тайм-ауты пока не найдены.")).toBeVisible();
});

test("double clicking More sends one request and the first batch remains available during loading", async ({ page }) => {
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  let olderRequests = 0;
  await page.route(path, async (route) => {
    if (!new URL(route.request().url()).searchParams.has("before")) return respond(route, [entry(1)], "next");
    olderRequests++;
    await delayed;
    return respond(route, [entry(2)]);
  });
  await page.goto("/timeouts.html");
  await expect(more(page)).toBeVisible();
  await more(page).evaluate((el) => { el.click(); el.click(); });
  await expect.poll(() => olderRequests).toBe(1);
  await expect(feed(page)).toHaveAttribute("aria-busy", "true");
  await expect(feed(page)).toContainText("Игрок 1");
  release();
  await expect(feed(page).locator(":scope > li")).toHaveCount(2);
  expect(olderRequests).toBe(1);
});

test("retries after a hung response and preserves the latest known rows on a refresh error", async ({ page }) => {
  await page.clock.install();
  let calls = 0;
  await page.route(path, (route) => {
    calls++;
    if (calls === 1) return;
    if (calls === 3) return route.fulfill({ status: 503, headers: cors });
    return respond(route, [entry(calls)]);
  });
  await page.goto("/timeouts.html");
  await expect.poll(() => calls).toBe(1);
  await page.clock.fastForward(8200);
  await expect(retry(page)).toBeVisible();
  await retry(page).click();
  await expect(feed(page)).toContainText("Игрок 2");
  await page.clock.fastForward(12100);
  await expect(page.getByRole("status")).toContainText("предыдущие данные");
  await expect(feed(page)).toContainText("Игрок 2");
  await retry(page).click();
  await expect(feed(page)).toContainText("Игрок 4");
});

test("late older pages cannot leak into a new filter, even if the user resets again", async ({ page }) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await page.route(path, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has("before")) {
      await pending;
      return respond(route, [entry(3, "Старый")]);
    }
    if (query.has("nickname")) return respond(route, [entry(1, "Новый")]);
    return respond(route, [entry(0)], "history");
  });
  await page.goto("/timeouts.html");
  const older = page.waitForRequest((req) => new URL(req.url()).searchParams.has("before"));
  await more(page).click();
  await older;
  await search(page).fill("Новый");
  await search(page).press("Enter");
  await expect(feed(page)).toContainText("Новый");
  release();
  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(feed(page)).toContainText("Игрок 0");
  await expect(feed(page).locator(":scope > li")).toHaveCount(1);
  await expect(more(page)).toBeVisible();
});
