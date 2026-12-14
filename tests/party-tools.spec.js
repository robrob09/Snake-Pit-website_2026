const { expect, test } = require("@playwright/test");
const cors = { "Access-Control-Allow-Origin": "*" };

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/parties/*/log*", (route) => route.fulfill({
    status: 503, headers: cors, json: { status: "unavailable" },
  }));
});

const twilight = "Сумеречный переулок";
const waiting = "Улица ожидания";
const startedAt = "2026-07-14T13:58:00+03:00";
const parties = [
  { id: "102", street: waiting, street_code: "ul2", started_at: startedAt, can_have_boss: true },
  { id: "101", street: twilight, street_code: "ul3", started_at: startedAt, can_have_boss: true },
];

function freezeView(name) {
  return {
    status: "acted", assessment: { role: "", absence_possible: false },
    confirmed: [{ name }], possible: [], previous: [], unique: true,
  };
}

function result(url, { catalogue = parties, calcId = "101", freezeId = "102", hp = 17 } = {}) {
  const calc = url.searchParams.get("calc") || calcId;
  const freeze = url.searchParams.get("freeze") || freezeId;
  const updatedAt = `snapshot-${hp}`;
  const views = {
    calc: calc ? {
      status: "ready",
      party: { id: calc, street: twilight, updated_at: updatedAt, is_over: calc === "4040" },
      data: { players: [{ name: "Анна", role: "", hp, status: "alive" }], unmatched_damage: false },
    } : { status: "empty", party: null, data: null },
    freeze: freeze ? {
      status: "ready",
      party: { id: freeze, street: waiting, updated_at: updatedAt },
      data: {
        current: freezeView("Борис"),
        turns: [{ id: "day:1", first: 1, last: 1, kind: "day", view: freezeView("Вера") }],
        upcoming: null,
      },
    } : { status: "empty", party: null, data: null },
  };
  return { poll_interval_ms: 500, catalogue: { status: "ready", parties: catalogue },
    auto: { calc: calcId, freeze: freezeId }, ...views };
}

test("tracks current parties and keeps a manually opened party and turn pinned", async ({ page }) => {
  let state = {};
  const requests = [];
  await page.route("**/api/v1/overview*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    await route.fulfill({ json: result(url, state), headers: { "Access-Control-Allow-Origin": "*" } });
  });

  await page.goto("/developments.html");
  const calc = page.getByRole("region", { name: "Калькулятор Сумрака" });
  const freeze = page.getByRole("region", { name: "Поиск мороза" });
  const current = page.getByRole("region", { name: "Текущие партии" });
  const calcPicker = calc.getByRole("combobox", { name: "Партия на Сумраке" });
  const freezePicker = freeze.getByRole("combobox", { name: "Партия для поиска мороза" });
  const turnPicker = freeze.getByRole("combobox", { name: "Ход", exact: true });

  await expect(current.getByRole("link", { name: "№ 102" })).toBeVisible();
  await expect(calc.getByRole("link", { name: "№ 101" })).toBeVisible();
  await expect(calc.getByRole("cell", { name: "17", exact: true })).toBeVisible();
  await expect(freeze.getByRole("link", { name: "№ 102" })).toBeVisible();
  await expect(freeze.getByText("Борис", { exact: true })).toBeVisible();

  await calc.getByLabel("Номер партии").fill("4040");
  await calc.getByRole("button", { name: "Открыть" }).click();
  await expect(calc.getByText(/завершена/)).toBeVisible();
  await turnPicker.press("Space");
  await expect(turnPicker).toHaveAttribute("aria-expanded", "true");
  await turnPicker.press("ArrowDown");
  await turnPicker.press("Enter");
  await expect(freeze.getByText("Вера", { exact: true })).toBeVisible();

  state = { catalogue: [...parties, { id: "103", street: twilight, street_code: "ul3", started_at: startedAt }],
    calcId: "103", freezeId: "103", hp: 12 };
  await expect(calc.getByRole("cell", { name: "12", exact: true })).toBeVisible();
  await expect(current.getByRole("link", { name: "№ 103" })).toBeVisible();
  await expect(calc.getByRole("link", { name: "№ 4040" })).toBeVisible();
  await expect(freeze.getByRole("link", { name: "№ 102" })).toBeVisible();
  await expect(turnPicker).toHaveText("Ход 1");
  expect(requests.some((url) => url.searchParams.get("calc") === "4040" && url.searchParams.get("freeze") === "102")).toBe(true);

  await calcPicker.tap();
  await calc.getByRole("option", { name: "Автовыбор", exact: true }).tap();
  await freezePicker.tap();
  await freeze.getByRole("option", { name: "Автовыбор", exact: true }).tap();
  await expect(calc.getByRole("link", { name: "№ 103" })).toBeVisible();
  await expect(freeze.getByRole("link", { name: "№ 103" })).toBeVisible();
  await expect(turnPicker).toHaveText("Текущий ход");
});

test("keeps the active option through catalogue updates and closes on Escape", async ({ page }) => {
  let state = {};
  await page.route("**/api/v1/overview*", (route) => route.fulfill({
    json: result(new URL(route.request().url()), state),
    headers: { "Access-Control-Allow-Origin": "*" },
  }));
  await page.goto("/developments.html");

  const freeze = page.getByRole("region", { name: "Поиск мороза" });
  const picker = freeze.getByRole("combobox", { name: "Партия для поиска мороза" });
  await expect(freeze.getByText("Борис", { exact: true })).toBeVisible();
  await picker.press("ArrowDown");
  await picker.press("End");
  const option = freeze.getByRole("option", { name: /^№ 101/ });
  await expect(picker).toHaveAttribute("aria-activedescendant", await option.getAttribute("id"));

  state = { catalogue: [...parties].reverse() };
  await expect(option).toHaveAttribute("id", /-1$/);
  await expect(picker).toHaveAttribute("aria-activedescendant", await option.getAttribute("id"));
  await picker.press("Escape");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toBeFocused();
  await expect(picker).toHaveText("Автовыбор");
});

test("keeps the previous calculation through an API outage and updates after reconnecting", async ({ page }) => {
  let outage = false;
  let state = {};
  await page.route("**/api/v1/overview*", async (route) => {
    if (outage) {
      await route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } });
      return;
    }
    const url = new URL(route.request().url());
    await route.fulfill({ json: result(url, state), headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.goto("/developments.html");
  const calc = page.getByRole("region", { name: "Калькулятор Сумрака" });
  await expect(calc.getByRole("cell", { name: "17", exact: true })).toBeVisible();

  await calc.getByRole("button", { name: "Открыть" }).click();
  await expect(calc.getByText("Введите номер партии цифрами.")).toBeVisible();
  outage = true;
  await expect(calc.getByText("Связь с сервером прервалась.")).toBeVisible();
  await expect(calc.getByRole("cell", { name: "17", exact: true })).toBeVisible();

  state = { catalogue: [], calcId: null, freezeId: null };
  outage = false;
  await expect(page.getByText("Сейчас открытых партий нет.")).toBeVisible();
  await expect(calc.getByText("Сейчас на Сумраке нет открытых партий.")).toBeVisible();
  await expect(calc.getByRole("cell", { name: "17", exact: true })).toHaveCount(0);
});

test("keeps the tools usable during a slow first request and lets the user retry", async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  await page.route("**/api/v1/overview*", (route) => {
    requests += 1;
    if (requests === 1) return;
    return route.fulfill({
      json: result(new URL(route.request().url())),
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });

  await page.goto("/developments.html");
  await expect.poll(() => requests).toBe(1);
  const calc = page.getByRole("region", { name: "Калькулятор Сумрака" });
  await calc.getByLabel("Номер партии").fill("101");
  await page.clock.runFor(1600);
  await expect(calc.getByText("Сервер отвечает дольше обычного.")).toBeVisible();
  await expect(calc.getByLabel("Номер партии")).toHaveValue("101");

  await page.clock.runFor(3700);
  await expect(calc.getByText("Связь с сервером прервалась.")).toBeVisible();
  expect(requests).toBe(1);

  await page.getByRole("button", { name: "Повторить запрос" }).click();
  await expect(calc.getByRole("cell", { name: "17", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить запрос" })).toBeHidden();
});

test("appends live log messages in place and shows player states", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  let newMessage = false;
  const cursors = [];
  await page.route("**/api/v1/overview*", (route) => route.fulfill({
    headers: cors, json: result(new URL(route.request().url())),
  }));
  await page.route("**/api/v1/parties/102/log*", (route) => {
    const url = new URL(route.request().url());
    const after = Number(url.searchParams.get("after"));
    cursors.push(after);
    const messages = [{ clock: "58:00", kind: "start", actor: "", text: "Игра началась!" }];
    if (newMessage) messages.push({ clock: "58:02", kind: "chat", actor: "Анна", text: "Всем привет" });
    return route.fulfill({
      headers: cors,
      json: {
        status: "ready", party: { id: "102", street: waiting, is_over: false },
        messages: messages.slice(after), count: messages.length, revision: "a".repeat(64), reset: false,
        players: [{ nickname: "Борис", status: "jailed", freeze: "clear" }],
      },
    });
  });
  await page.goto("/developments.html");
  const live = page.getByRole("region", { name: "Живой лог" });
  await expect(live.getByText("Игра началась!")).toBeVisible();
  await live.getByText("Игроки", { exact: true }).click();
  await expect(live.getByText("В тюрьме")).toBeVisible();
  await live.locator("[data-live-messages] li").first().evaluate((element) => { element.dataset.original = "yes"; });
  newMessage = true;
  await expect(live.getByText("Всем привет", { exact: false })).toBeVisible();
  await expect(live.locator("[data-live-messages] li").first()).toHaveAttribute("data-original", "yes");
  expect(cursors).toContain(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await live.getByRole("button", { name: "Скрыть живой лог" }).click();
  await expect(live.getByRole("region", { name: "Сообщения лога" })).toBeHidden();
  await live.getByRole("button", { name: "Показать живой лог" }).click();
  await expect(live.getByText("Игра началась!")).toBeVisible();
});

test("uses the public snapshot when the production server lacks the live-log route", async ({ page }) => {
  const partyId = "4720558";
  const current = [{ ...parties[0], id: partyId }];
  const initialRow = { clock: "14:20", kind: "chat", actor: "Анна", text: "Первое сообщение" };
  const secondRow = { clock: "14:21", kind: "chat", actor: "Борис", text: "Новое сообщение" };
  let state = "pending";
  let deltaRequests = 0;
  await page.route("**/api/v1/overview*", (route) => route.fulfill({
    headers: cors,
    json: result(new URL(route.request().url()), { catalogue: current, calcId: null, freezeId: null }),
  }));
  await page.route(`**/api/v1/parties/${partyId}/log*`, (route) => {
    deltaRequests += 1;
    return route.fulfill({ status: 404, headers: cors, json: { detail: "Not Found" } });
  });
  await page.route(`**/api/v1/parties/${partyId}`, (route) => {
    if (state === "pending") {
      return route.fulfill({ status: 202, headers: cors, json: { status: "pending", party: null } });
    }
    if (state === "unavailable") {
      return route.fulfill({ status: 503, headers: cors, json: { status: "unavailable", party: null } });
    }
    return route.fulfill({
      headers: cors,
      json: {
        status: "ready",
        party: {
          ...current[0], is_over: false, complete: true, players: ["Анна", "Борис"],
          events: state === "updated" ? [initialRow, secondRow] : [initialRow],
        },
      },
    });
  });

  await page.goto("/developments.html");
  const live = page.getByRole("region", { name: "Живой лог" });
  await expect(live.getByRole("link", { name: `№ ${partyId}` })).toBeVisible();
  await expect(live.getByRole("status").filter({ hasText: "Открываем лог партии…" })).toBeVisible();
  await expect(live.getByText("В логе пока нет сообщений.")).toHaveCount(0);
  state = "initial";
  await expect(live.getByText("Первое сообщение", { exact: false })).toBeVisible();
  const firstItem = live.locator("[data-live-messages] li").first();
  await firstItem.evaluate((element) => { element.dataset.original = "yes"; });

  state = "unavailable";
  await expect(live.getByText("Связь с логом прервалась. Продолжаем попытки.")).toBeVisible();
  await expect(firstItem).toHaveAttribute("data-original", "yes");
  state = "updated";
  await expect(live.getByText("Новое сообщение", { exact: false })).toBeVisible();
  await expect(firstItem).toHaveAttribute("data-original", "yes");
  await expect(live.locator("[data-live-messages] li")).toHaveCount(2);
  expect(deltaRequests).toBe(1);
});

test("advances automatic selection after the finished log and preserves a manual choice", async ({ page }) => {
  await page.clock.install();
  let current = [parties[0]];
  let finished = false;
  const next = { ...parties[0], id: "103" };
  await page.route("**/api/v1/overview*", (route) => route.fulfill({
    headers: cors,
    json: result(new URL(route.request().url()), { catalogue: current, calcId: null, freezeId: null }),
  }));
  await page.route("**/api/v1/parties/*/log*", (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/").at(-2);
    const isOver = id === "102" && finished;
    const messages = [{ clock: "58:00", kind: "chat", actor: "Анна", text: `Лог ${id}` }];
    if (isOver) messages.push({ clock: "58:01", kind: "end", actor: "", text: "Игра окончена." });
    const after = Number(url.searchParams.get("after"));
    return route.fulfill({
      headers: cors,
      json: {
        status: "ready", party: { id, street: waiting, is_over: isOver, complete: true },
        messages: messages.slice(after), count: messages.length, revision: "a".repeat(64), reset: false,
        players: [],
      },
    });
  });
  await page.goto("/developments.html");
  const live = page.getByRole("region", { name: "Живой лог" });
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
  current = [next, parties[0]];
  await expect(live.getByRole("combobox", { name: "Партия для просмотра" })).toHaveText("Автовыбор");
  await page.clock.runFor(1200);
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
  finished = true;
  current = [next];
  await page.clock.runFor(1200);
  await expect(live.getByText("Игра окончена.", { exact: true })).toBeVisible();
  await page.clock.runFor(3800);
  await expect(live.getByText("Лог 103", { exact: false })).toBeVisible();

  await live.getByLabel("Номер партии").fill("102");
  await live.getByRole("button", { name: "Открыть" }).click();
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
  await page.clock.runFor(4500);
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
});

test("opens and hides timeout history, filters aliases and loads older matching events", async ({ page }) => {
  await page.route("**/api/v1/overview*", (route) => route.fulfill({
    headers: cors, json: result(new URL(route.request().url()), { catalogue: [], calcId: null, freezeId: null }),
  }));
  const event = (id, nickname, gap) => ({
    party_id: id, nickname, parties_since_previous: gap, street: waiting, occurred_at: startedAt,
  });
  await page.route("**/api/v1/player-timeouts?**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const names = query.getAll("nickname");
    const older = query.get("before");
    if (names.length) expect(names).toEqual(["Анна", "Тихий Лис"]);
    return route.fulfill({
      headers: cors,
      json: {
        items: older ? [event("98", "Тихий Лис", null)] : names.length
          ? [event("101", "Анна", 13)] : [event("101", "Анна", 6), event("99", "Другой", null)],
        next_cursor: names.length && !older ? "older" : null,
        parties_since_latest: older ? null : 16,
        archive_through: "2026-07-13",
      },
    });
  });
  await page.goto("/developments.html");
  const tool = page.getByRole("region", { name: "Тайм-ауты", exact: true });
  await expect(tool).toBeHidden();
  await page.getByRole("button", { name: /^Тайм-ауты/ }).click();
  await expect(tool.getByText("Другой", { exact: true })).toBeVisible();
  await tool.getByLabel("Поиск по никам и псевдонимам").fill("Анна, Тихий Лис");
  await tool.getByRole("button", { name: "Найти" }).click();
  await expect(tool.getByText("13 партий без тайм-аутов по этим никам")).toBeVisible();
  await expect(tool.getByText("Другой", { exact: true })).toBeHidden();
  await tool.getByRole("button", { name: "Показать более старые" }).click();
  await expect(tool.getByText("Тихий Лис", { exact: true })).toBeVisible();
  await expect(tool.getByRole("link", { name: "№ 98" })).toHaveAttribute("href", "https://www.mafiaonline.ru/log/98");
  await tool.getByRole("button", { name: "Скрыть тайм-ауты" }).click();
  await expect(tool).toBeHidden();
  await expect(page.getByRole("button", { name: /^Тайм-ауты/ })).toHaveAttribute("aria-expanded", "false");
});
