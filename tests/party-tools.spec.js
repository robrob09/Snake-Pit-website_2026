const { expect, test } = require("@playwright/test");
const { AxeBuilder } = require("@axe-core/playwright");
const cors = { "Access-Control-Allow-Origin": "*" };

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/parties/*/log*", (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/").at(-2);
    const isOver = id === "4040";
    const messages = [{ clock: "14:20", kind: "start", text: `Лог ${id}` }];
    return route.fulfill({
      headers: cors,
      json: {
        status: "ready", party: { id, street: id === "102" ? waiting : twilight, is_over: isOver, complete: true },
        messages: messages.slice(Number(url.searchParams.get("after"))),
        count: messages.length, revision: "a".repeat(64), reset: false,
        players: [{ nickname: "Борис", status: "jailed", freeze: "clear" }],
      },
    });
  });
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
      status: calc === "102" ? "wrong_street" : "ready",
      party: { id: calc, street: calc === "102" ? waiting : twilight, updated_at: updatedAt, is_over: calc === "4040" },
      data: { players: [{ name: "Анна", role: "", hp, status: "alive" }], unmatched_damage: false },
    } : { status: "empty", party: null, data: null },
    freeze: freeze ? {
      status: "ready",
      party: { id: freeze, street: freeze === "102" ? waiting : twilight, updated_at: updatedAt, is_over: freeze === "4040" },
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

function mockOverview(page, state = {}) {
  return page.route("**/api/v1/overview*", (route) => route.fulfill({
    headers: cors, json: result(new URL(route.request().url()), state),
  }));
}

test("lists the tools without opening or polling a party and links back from a separate HTML page", async ({ page }) => {
  const calls = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/")) calls.push(request.url());
  });
  await mockOverview(page);
  await page.goto("/developments.html");
  await expect(page.getByRole("heading", { name: "Наши разработки" })).toBeVisible();
  await expect(page.locator("[data-party-tool], [data-party-form]")).toHaveCount(0);
  expect(calls).toEqual([]);

  const open = page.getByRole("link", { name: "Обработка партии" });
  await expect(open).toHaveAttribute("href", "party.html");
  await open.click();
  await expect(page).toHaveURL(/\/party\.html$/);
  await expect(page.getByRole("heading", { name: "Обработка партии" })).toBeVisible();
  await expect(page.getByText("Лог 102")).toBeVisible();
  expect(calls.every((url) => !url.includes("player-timeouts"))).toBe(true);
  await page.getByRole("main").getByRole("link", { name: "Наши разработки" }).click();
  await expect(page).toHaveURL(/\/developments\.html$/);
  await expect(page.getByRole("button", { name: /^Тайм-ауты/ })).toHaveAttribute("aria-expanded", "false");
  expect(errors).toEqual([]);
});

test("one current party selection drives all three modes and preserves a chosen turn", async ({ page }) => {
  let state = {};
  const requests = [];
  await page.route("**/api/v1/overview*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    await route.fulfill({ json: result(url, state), headers: cors });
  });

  await page.goto("/party.html");
  const picker = page.getByRole("combobox", { name: "Текущие партии" });
  const number = page.getByLabel("Номер партии");
  const calc = page.getByRole("tab", { name: "Калькулятор Сумрака" });
  const freeze = page.getByRole("tab", { name: "Поиск мороза" });
  const turnPicker = page.getByRole("combobox", { name: "Ход", exact: true });
  await expect(page.locator("[data-party-select]")).toHaveCount(1);
  await expect(page.locator("[data-party-form]")).toHaveCount(1);
  await expect(page.getByText("Лог 102")).toBeVisible();
  await expect(calc).toBeHidden();
  expect((await picker.boundingBox()).y).toBeLessThan((await freeze.boundingBox()).y);

  await picker.tap();
  const choice = page.getByRole("option", { name: /^№ 101/ });
  await expect(choice).toContainText("МСК");
  await choice.tap();
  await expect(number).toHaveValue("101");
  await expect(page.getByText("Лог 101")).toBeVisible();
  await calc.click();
  await expect(page.getByRole("cell", { name: "17", exact: true })).toBeVisible();
  await expect(page.getByText("Лог 101")).toBeHidden();
  await calc.press("ArrowRight");
  await expect(freeze).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Поиск мороза" }).getByText("Борис", { exact: true })).toBeVisible();
  await turnPicker.press("Space");
  await expect(turnPicker).toHaveAttribute("aria-expanded", "true");
  await turnPicker.press("ArrowDown");
  await turnPicker.press("Enter");
  await expect(page.getByText("Вера", { exact: true })).toBeVisible();

  state = { catalogue: [{ ...parties[1], id: "103" }, parties[1]], calcId: "103", freezeId: "103", hp: 12 };
  await calc.click();
  await expect(page.getByRole("cell", { name: "12", exact: true })).toBeVisible();
  await picker.tap();
  await expect(page.getByRole("option", { name: /^№ 103/ })).toBeVisible();
  await picker.press("Escape");
  await freeze.click();
  await expect(turnPicker).toHaveText("Ход 1");
  await expect(page.getByRole("link", { name: "№ 101" })).toBeVisible();
  await expect(number).toHaveValue("101");
  expect(requests.some((url) => url.searchParams.get("calc") === "101" && url.searchParams.get("freeze") === "101")).toBe(true);
  expect(requests.every((url) => url.searchParams.get("calc") === url.searchParams.get("freeze"))).toBe(true);

  await picker.tap();
  await page.getByRole("option", { name: "Автовыбор", exact: true }).tap();
  await expect(page.getByText("Лог 103")).toBeVisible();
  await freeze.click();
  await expect(turnPicker).toHaveText("Текущий ход");
  await expect(number).toHaveValue("");
});

test("keeps the active option through catalogue updates and closes on Escape", async ({ page }) => {
  await page.clock.install();
  const state = {};
  await mockOverview(page, state);
  await page.goto("/party.html");
  const picker = page.getByRole("combobox", { name: "Текущие партии" });
  await expect(page.getByText("Лог 102")).toBeVisible();
  await picker.press("ArrowDown");
  await picker.press("End");
  const option = page.getByRole("option", { name: /^№ 101/ });
  await expect(picker).toHaveAttribute("aria-activedescendant", await option.getAttribute("id"));
  const list = page.getByRole("listbox");
  expect(Math.abs((await list.boundingBox()).y - (await picker.boundingBox()).y - (await picker.boundingBox()).height)).toBeLessThan(1);

  state.catalogue = [...parties].reverse();
  await page.clock.fastForward(5100);
  await expect(option).toHaveAttribute("id", /-1$/);
  await expect(picker).toHaveAttribute("aria-activedescendant", await option.getAttribute("id"));
  await picker.press("Escape");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toBeFocused();
  await expect(picker).toHaveText("Автовыбор");
});

test("keeps the previous calculation through an API outage and updates after reconnecting", async ({ page }) => {
  let outage = false;
  const state = { catalogue: [parties[1]] };
  await page.route("**/api/v1/overview*", async (route) => {
    if (outage) return route.fulfill({ status: 503, headers: cors });
    await route.fulfill({ json: result(new URL(route.request().url()), state), headers: cors });
  });
  await page.goto("/party.html");
  await page.getByRole("tab", { name: "Калькулятор Сумрака" }).click();
  const hp = page.getByRole("cell", { name: "17", exact: true });
  await expect(hp).toBeVisible();
  await page.getByRole("button", { name: "Открыть", exact: true }).click();
  await expect(page.getByText("Введите номер партии цифрами.")).toBeVisible();
  outage = true;
  await expect(page.getByText("Связь с сервером прервалась.")).toBeVisible();
  await expect(hp).toBeVisible();

  state.hp = 10;
  outage = false;
  await expect(page.getByRole("cell", { name: "10", exact: true })).toBeVisible();
  await expect(hp).toHaveCount(0);
  await expect(page.getByText("Связь с сервером прервалась.")).toBeHidden();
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

  await page.goto("/party.html");
  await expect.poll(() => requests).toBe(1);
  const selection = page.getByRole("region", { name: "Выбор партии" });
  await selection.getByLabel("Номер партии").fill("101");
  await page.clock.runFor(1600);
  await expect(selection.getByText("Сервер отвечает дольше обычного.")).toBeVisible();
  await expect(selection.getByLabel("Номер партии")).toHaveValue("101");

  await page.clock.runFor(3700);
  await expect(selection.getByText("Связь с сервером прервалась.")).toBeVisible();
  expect(requests).toBe(1);

  await page.getByRole("button", { name: "Повторить запрос" }).click();
  await expect(page.getByText("Лог 102")).toBeVisible();
  await expect(selection.getByLabel("Номер партии")).toHaveValue("101");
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
  await page.goto("/party.html");
  const live = page.locator("[data-party-tool='log']");
  await expect(live.getByText("Игра началась!")).toBeVisible();
  await live.getByRole("button", { name: /^Игроки/ }).click();
  await expect(live.getByText("В тюрьме")).toBeVisible();
  await live.locator("[data-live-messages] li").first().evaluate((element) => { element.dataset.original = "yes"; });
  newMessage = true;
  await expect(live.getByText("Всем привет", { exact: false })).toBeVisible();
  await expect(live.locator("[data-live-messages] li").first()).toHaveAttribute("data-original", "yes");
  expect(cursors).toContain(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.getByRole("tab", { name: "Поиск мороза" }).click();
  await expect(live.getByRole("region", { name: "Сообщения лога" })).toBeHidden();
  await page.getByRole("tab", { name: "Живой лог" }).click();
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

  await page.goto("/party.html");
  const live = page.locator("[data-party-tool='log']");
  await expect(page.getByRole("link", { name: `№ ${partyId}` })).toBeVisible();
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
  await page.goto("/party.html");
  const live = page.locator("[data-party-tool='log']");
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
  current = [next, parties[0]];
  await expect(page.getByRole("combobox", { name: "Текущие партии" })).toHaveText("Автовыбор");
  await page.clock.runFor(1200);
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
  finished = true;
  current = [next];
  await page.clock.runFor(1200);
  await expect(live.getByText("Игра окончена.", { exact: true })).toBeVisible();
  await page.clock.runFor(3800);
  await expect(live.getByText("Лог 103", { exact: false })).toBeVisible();

  await page.getByLabel("Номер партии").fill("102");
  await page.getByRole("button", { name: "Открыть", exact: true }).click();
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
  await page.clock.runFor(4500);
  await expect(live.getByText("Лог 102", { exact: false })).toBeVisible();
});

test("opens and hides timeout history, filters aliases and loads older matching events", async ({ page }) => {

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
  await page.getByRole("button", { name: "Тайм-ауты Скрыть" }).click();
  await expect(tool).toBeHidden();
  await expect(page.getByRole("button", { name: /^Тайм-ауты/ })).toHaveAttribute("aria-expanded", "false");
});

test("a completed party opened by number shows just its log and stops polling that log", async ({ page }) => {
  await page.clock.install();
  await mockOverview(page);
  const number = page.getByLabel("Номер партии");
  const calls = [];
  page.on("request", (request) => {
    if (request.url().includes("/4040/log")) calls.push(request.url());
  });
  await page.goto("/party.html");
  await expect(page.getByText("Лог 102")).toBeVisible();
  await page.getByRole("tab", { name: "Поиск мороза" }).click();
  await number.fill("4040");
  await number.press("Enter");
  await expect(page.getByText("Завершена")).toBeVisible();
  await expect(page.getByRole("region", { name: "Лог партии" })).toContainText("Лог 4040");
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Игроки/ })).toHaveCount(0);
  await expect(page.locator("[data-tool-result]")).toHaveText(["", ""]);
  await page.clock.runFor(10500);
  await expect(page.getByText("Лог 4040")).toBeVisible();
  await expect(number).toHaveValue("4040");
  expect(calls).toHaveLength(1);

  await page.getByRole("combobox", { name: "Текущие партии" }).click();
  await page.getByRole("option", { name: "Автовыбор" }).click();
  await expect(page.getByText("Лог 102")).toBeVisible();
  await expect(page.getByRole("tablist")).toBeVisible();
});

test("live updates respect a reader's position and an archive starts at its first message", async ({ page }) => {
  await page.clock.install();
  await mockOverview(page);
  let count = 80;
  await page.route("**/api/v1/parties/*/log*", (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/").at(-2);
    const isOver = id === "4040";
    const messages = Array.from({ length: isOver ? 260 : count }, (_, index) =>
      ({ clock: "14:20", kind: "chat", actor: "Анна", text: `Строка ${index + 1}` }));
    return route.fulfill({
      headers: cors,
      json: {
        status: "ready", party: { id, street: waiting, is_over: isOver, complete: true },
        messages: messages.slice(Number(url.searchParams.get("after"))),
        count: messages.length, revision: "a".repeat(64), reset: false, players: [],
      },
    });
  });
  await page.goto("/party.html");
  const stream = page.getByRole("region", { name: "Сообщения лога" });
  await expect(stream.getByRole("listitem")).toHaveCount(count);
  expect(await stream.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
  await stream.evaluate((element) => { element.scrollTop = 90; });
  count++;
  await page.clock.fastForward(1100);
  await expect(stream.getByRole("listitem")).toHaveCount(count);
  expect(await stream.evaluate((element) => element.scrollTop)).toBe(90);
  await expect(page.getByRole("button", { name: "К новым сообщениям (1)" })).toBeVisible();
  await page.getByLabel("Номер партии").fill("4040");
  await page.getByLabel("Номер партии").press("Enter");
  await expect(stream.getByRole("listitem")).toHaveCount(260);
  expect(await stream.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(page.locator("[data-live-jump]")).toBeHidden();
});

test("a party that ends while the calculator is active returns to the final log", async ({ page }) => {
  let finished = false;
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()), { catalogue: finished ? [] : [parties[1]] });
    data.calc.party.is_over = finished;
    return route.fulfill({ json: data, headers: cors });
  });
  await page.route("**/api/v1/parties/101/log*", (route) => route.fulfill({
    headers: cors,
    json: {
      status: "ready", party: { id: "101", is_over: finished, complete: true, street: twilight },
      revision: "a".repeat(64), reset: true, count: 1,
      players: [{ nickname: "Анна", status: "alive", freeze: "clear" }],
      messages: [{ clock: "14:20", kind: "end", text: finished ? "Конец партии" : "Игра идёт" }],
    },
  }));
  await page.goto("/party.html");
  await expect(page.getByText("Игра идёт")).toBeVisible();
  await page.getByRole("tab", { name: "Калькулятор Сумрака" }).click();
  await expect(page.getByRole("table", { name: "Жизни игроков" })).toBeVisible();
  finished = true;
  await expect(page.getByText("Конец партии")).toBeVisible();
  await expect(page.getByRole("tablist")).toBeHidden();
  await expect(page.getByRole("table", { name: "Жизни игроков" })).toBeHidden();
  await expect(page.locator("[data-live-roster]")).toBeHidden();
});

test("a late log response cannot overwrite a newer selection, even with no current parties", async ({ page }) => {
  await mockOverview(page, { catalogue: [], calcId: null, freezeId: null });
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/v1/parties/333/log*", async (route) => {
    await delayed;
    await route.fulfill({
      headers: cors,
      json: {
        status: "ready", party: { id: "333", is_over: true, complete: true },
        count: 1, revision: "a".repeat(64), reset: true, players: [],
        messages: [{ clock: "14:20", kind: "turn", text: "Старый лог" }],
      },
    });
  });
  await page.goto("/party.html");
  await expect(page.getByText(/Сейчас открытых партий нет/)).toBeVisible();
  const number = page.getByLabel("Номер партии");
  await number.fill("333");
  const slow = page.waitForRequest("**/parties/333/log");
  await number.press("Enter");
  await slow;
  await number.fill("101");
  await number.press("Enter");
  await expect(page.getByText("Лог 101")).toBeVisible();
  release();
  await page.getByRole("tab", { name: "Калькулятор Сумрака" }).click();
  await expect(page.getByRole("cell", { name: "17", exact: true })).toBeVisible();
  await expect(page.getByText("Старый лог")).toHaveCount(0);
  await expect(number).toHaveValue("101");
});

function mockTimeouts(page) {
  return page.route("**/api/v1/player-timeouts?**", (route) => route.fulfill({
    headers: cors,
    json: {
      items: Array.from({ length: 12 }, (_, index) => ({
        party_id: String(100 - index), nickname: `Игрок ${index}`, parties_since_previous: 2,
        street: twilight, occurred_at: startedAt,
      })),
      parties_since_latest: 10, archive_through: "2026-07-14", next_cursor: "more",
    },
  }));
}

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
  });
}

async function position(element) {
  return element.evaluate((el) => ({ scroll: window.scrollY, top: el.getBoundingClientRect().top }));
}

for (const viewport of [{ width: 320, height: 640 }, { width: 1280, height: 720 }]) {
  test(`timeouts expand below a stationary toggle and resume cleanly on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockTimeouts(page);
    const calls = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1/")) calls.push(request.url());
    });
    await page.goto("/developments.html");
    await settle(page);
    const toggle = page.getByRole("button", { name: /^Тайм-ауты/ });
    const panel = page.getByRole("region", { name: "Тайм-ауты" });
    const before = await position(toggle);
    await toggle.click();
    await expect(panel.getByText("Игрок 0", { exact: true })).toBeVisible();
    await settle(page);
    expect(await position(toggle)).toEqual(before);
    await toggle.click();
    await settle(page);
    expect(await position(toggle)).toEqual(before);
    await expect(panel).toBeHidden();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("player-timeouts");

    await toggle.evaluate((button) => {
      button.click();
      button.click();
      button.click();
    });
    await settle(page);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await position(toggle)).toEqual(before);
    await page.evaluate(() => window.scrollTo(0, 100));
    const scrolled = await position(toggle);
    expect(scrolled.scroll).toBeGreaterThan(0);
    await toggle.click();
    await settle(page);
    expect(await position(toggle)).toEqual(scrolled);
    await toggle.click();
    await settle(page);
    expect(await position(toggle)).toEqual(scrolled);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByLabel("Поиск по никам и псевдонимам").press("Escape");
    await expect(toggle).toBeFocused();
    await expect(panel).toBeHidden();
  });

  test(`switching modes on a scrolled page keeps the controls in place on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/v1/overview*", (route) => {
      const data = result(new URL(route.request().url()), { catalogue: [parties[1]] });
      data.calc.data.players = Array.from({ length: 28 }, (_, index) =>
        ({ name: `Игрок ${index}`, status: "alive", role: "", hp: index }));
      return route.fulfill({ json: data, headers: cors });
    });
    await page.goto("/party.html");
    await page.getByRole("tab", { name: "Калькулятор Сумрака" }).click();
    await expect(page.getByRole("row")).toHaveCount(29);
    const tabs = page.getByRole("tablist");
    await settle(page);
    await tabs.evaluate((element) => {
      const header = document.querySelector(".site-header").getBoundingClientRect();
      window.scrollBy(0, element.getBoundingClientRect().top - header.bottom - 12);
    });
    const before = await position(tabs);
    expect(before.scroll).toBeGreaterThan(0);
    for (const name of ["Поиск мороза", "Живой лог", "Калькулятор Сумрака"]) {
      await page.getByRole("tab", { name }).click();
      await settle(page);
      expect(await position(tabs), name).toEqual(before);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    }
  });
}

test("reduced motion, keyboard navigation and accessible tool panels in both themes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockTimeouts(page);
  await mockOverview(page, { catalogue: [parties[1]] });
  const check = async () => {
    await settle(page);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)])).toEqual([]);
  };
  await page.goto("/developments.html");
  const button = page.getByRole("button", { name: /^Тайм-ауты/ });
  await button.press("Enter");
  await expect(page.getByText("Игрок 0", { exact: true })).toBeVisible();
  expect(await page.locator("#player-timeouts").evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(0.01);
  await check();
  await page.goto("/party.html");
  await expect(page.getByText("Лог 101")).toBeVisible();
  await page.getByRole("button", { name: /^Игроки/ }).press("Space");
  await check();
  await page.locator("[data-theme-toggle]").click();
  await page.getByRole("tab", { name: "Калькулятор Сумрака" }).click();
  await check();
  await page.getByRole("tab", { name: "Поиск мороза" }).click();
  await page.getByRole("combobox", { name: "Ход", exact: true }).press("ArrowDown");
  await check();
});
