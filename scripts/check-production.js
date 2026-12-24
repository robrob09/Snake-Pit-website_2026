// Opt-in check against the published site and its real API. No mocked routes.
const { chromium, expect } = require("@playwright/test");

const origin = process.env.SNAKE_BASE_URL || "https://snakepit.ru";
const check = expect.configure({ timeout: 15000 });
const timeoutPath = "/api/v1/player-timeouts";

function normalizedName(name) {
  return name.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("ru");
}

async function run() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(new URL("/developments.html", origin).href);
    for (const [label, href] of [["Живой лог", "party.html"], ["Калькулятор Сумрака", "calculator.html"],
      ["Поиск мороза", "freeze.html"], ["Тайм-ауты", "timeouts.html"]]) {
      await check(page.getByRole("link", { name: label, exact: true })).toHaveAttribute("href", href);
    }
    const [response] = await Promise.all([
      page.waitForResponse((result) => new URL(result.url()).pathname === timeoutPath),
      page.getByRole("link", { name: "Тайм-ауты" }).click(),
    ]);
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.items).toHaveLength(10);
    expect(data.items.every(({ players }) => Array.isArray(players) && players.length)).toBe(true);
    await check(page).toHaveURL(/\/timeouts\.html$/);
    const rows = page.locator("[data-timeout-list] > li");
    await check(rows).toHaveCount(10);
    await page.getByRole("button", { name: "Показать ещё" }).click();
    await check(rows).toHaveCount(20);
    const ids = await rows.evaluateAll((items) => items.map((item) => item.dataset.event));
    expect(new Set(ids).size).toBe(20);
    await check(rows.locator(".timeout-row__gap:visible")).toHaveCount(19);
    const streak = page.locator("[data-timeout-streak]");
    await check(streak).toBeVisible();
    if (data.parties_since_latest === 0) await check(streak).toBeEmpty();
    else await check(streak.locator("b")).toHaveText(data.parties_since_latest.toLocaleString("ru-RU"));

    const names = [...new Map(data.items.flatMap(({ players }) =>
      players.map(({ nickname }) => [normalizedName(nickname), nickname]))).values()].slice(0, 2);
    expect(names).toHaveLength(2);
    const input = page.getByLabel("Кто вышел по тайм-ауту");
    await input.fill(names.join(", "));
    const [filtered] = await Promise.all([
      page.waitForResponse((result) => {
        const url = new URL(result.url());
        return url.pathname === timeoutPath && url.searchParams.getAll("nickname").length === 2;
      }),
      input.press("Enter"),
    ]);
    expect(filtered.status()).toBe(200);
    const hits = (await filtered.json()).items;
    expect(hits.length).toBeGreaterThan(0);
    await check(rows.locator("strong")).toHaveText(hits.flatMap(({ players }) => players.map(({ nickname }) => nickname)));
    const normalized = names.map(normalizedName);
    const matches = await rows.locator("strong").allTextContents();
    expect(matches.every((name) => normalized.includes(normalizedName(name)))).toBe(true);
    console.log("Timeout feed, pagination, gaps and aliases OK.");

    await page.locator(".tools-back").click();
    await page.getByRole("link", { name: "Живой лог" }).click();
    const id = data.items[0].party_id;
    const number = page.getByLabel("Номер партии");
    await number.fill(id);
    const log = page.waitForResponse((result) =>
      new URL(result.url()).pathname === `/api/v1/parties/${id}/log` && result.status() === 200);
    await number.press("Enter");
    expect((await (await log).json()).party.id).toBe(id);
    await check(page.locator("[data-party-context]")).toContainText(id);
    await check(page.locator("[data-live-messages]")).toContainText(data.items[0].players[0].nickname);
    console.log(`Public log for party ${id} OK.`);

    await page.goto(new URL("/freeze.html?party=4720586&turn=day%3A2", origin).href);
    await check(page.getByRole("combobox", { name: "Ход", exact: true })).toHaveText("Ход 2");
    await check(page.getByText("Мороза не было. При морозе ход закрылся бы раньше.")).toBeVisible();
    await check(page.getByRole("navigation", { name: "Инструменты партии" })).toHaveCount(0);
    await page.locator(".tools-back").click();
    await page.getByRole("link", { name: "Калькулятор Сумрака" }).click();
    const table = page.getByRole("table", { name: "Жизни игроков" });
    await check(table).toBeVisible();
    await check(table.getByRole("columnheader")).toHaveText(["Игрок", "Жизни"]);
    const player = table.getByRole("button", { name: /^Метка игрока/ }).first();
    await player.click();
    const markMenu = player.locator("..").getByRole("menu");
    await check(markMenu.getByRole("menuitemradio", { name: "Точный мир" })).toBeVisible();
    await markMenu.getByRole("menuitemradio", { name: "Точный мир" }).press("Escape");
    await check(markMenu).toBeHidden();
    await check(page.getByRole("link", { name: "№ 4720586" })).toBeVisible();
    expect(errors).toEqual([]);
    console.log("Published freeze correction and calculator for party 4720586 OK.");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
