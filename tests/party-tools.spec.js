const { expect, test } = require("@playwright/test");
const { AxeBuilder } = require("@axe-core/playwright");
const cors = { "Access-Control-Allow-Origin": "*" };

test("freeze auto-follow resumes after selecting an older turn", async ({ page }) => {
  await page.clock.install();
  let latest = 2;
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()));
    data.freeze.data.turns = Array.from({ length: latest }, (_, index) => ({
      id: `day:${index + 1}`, first: index + 1, last: index + 1, kind: "day",
      view: freezeView(`Цель ${index + 1}`),
    }));
    data.freeze.data.current = freezeView(`Цель ${latest}`);
    return route.fulfill({ headers: cors, json: data });
  });
  await page.goto("/freeze.html");
  const follow = page.getByRole("checkbox", { name: "Автопереход" });
  const turn = page.getByRole("combobox", { name: "Ход", exact: true });
  await expect(follow).toBeChecked();
  await turn.click();
  await page.getByRole("option", { name: "Ход 1", exact: true }).click();
  await expect(follow).not.toBeChecked();
  latest = 3;
  await page.clock.fastForward(650);
  await expect(page.getByText("Цель 1", { exact: true })).toBeVisible();
  await follow.check();
  await expect(page.getByText("Цель 3", { exact: true })).toBeVisible();
  latest = 4;
  await page.clock.fastForward(650);
  await expect(page.getByText("Цель 4", { exact: true })).toBeVisible();
});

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

test("live log splitter supports steps, keyboard, reset and collapse", async ({ page }) => {
  await mockOverview(page);
  await page.route("**/api/v1/parties/*/log*", (route) => {
    const url = new URL(route.request().url());
    const messages = Array.from({ length: 20 }, (_, i) => ({
      clock: "14:20", kind: "chat", actor: "Борис", text: `Сообщение ${i + 1}`,
    }));
    return route.fulfill({
      headers: cors, json: {
        status: "ready", party: { id: "101", street: twilight, street_code: "ul3", is_over: false },
        players: [{ nickname: "Борис", status: "alive", freeze: "clear", hp: 18 }],
        unmatched_damage: false, revision: "a".repeat(64), reset: false, count: messages.length,
        messages: messages.slice(Number(url.searchParams.get("after") || 0)),
      },
    });
  });
  await page.goto("/party.html?party=101");
  const handle = page.getByRole("separator", { name: "Размер области игроков" });
  await expect(handle).toBeVisible();
  const roster = page.locator("[data-live-roster]");
  const before = await roster.evaluate((el) => el.getBoundingClientRect().height);
  await page.getByRole("button", { name: "Увеличить область игроков" }).click();
  await expect.poll(() => roster.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(before);
  await handle.press("ArrowUp");
  await page.getByRole("button", { name: "Вернуть исходные размеры" }).click();
  await expect.poll(() => roster.evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(before, 0);
  await page.getByRole("button", { name: /^Игроки/ }).click();
  await expect(handle).toBeHidden();
});

function markControl(page, name) {
  return page.getByRole("button", { name: `Метка игрока ${name}` });
}

async function chooseMark(control, value) {
  const labels = {
    citizen: "Точный мир", mafia: "Точная мафия", maniac: "Точный маньяк",
    yakuza: "Точно якудза", "": "Снять метку",
  };
  await control.click();
  await control.locator("..").getByRole("menuitemradio", { name: labels[value] }).click();
}

async function openDevelopmentsMenuLink(page) {
  await page.locator(".menu-toggle").click();
  return page.locator('.side-menu a[href^="developments.html"]');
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

  for (const [label, href, content] of [
    ["Живой лог", "party.html", "Лог 102"],
    ["Калькулятор Сумрака", "calculator.html", "Анна"],
    ["Поиск мороза", "freeze.html", "Подтверждённый мороз"],
  ]) {
    const open = page.getByRole("link", { name: label });
    await expect(open).toHaveAttribute("href", href);
    await open.click();
    await expect(page).toHaveURL((url) => url.pathname === "/" + href);
    await expect(page.getByRole("heading", { name: label })).toBeVisible();
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    await expect(page.locator("[data-party-tool]")).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Инструменты партии" })).toHaveCount(0);
    await expect(await openDevelopmentsMenuLink(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("main").getByRole("link", { name: "Наши разработки" }).click();
    await expect(page).toHaveURL(/\/developments\.html(?:\?.*)?$/);
    // Visit the directory afresh to check that each tool has its own auto-selection.
    await page.goto("/developments.html");
  }
  await expect(page.getByRole("link", { name: "Тайм-ауты" })).toHaveAttribute("href", "timeouts.html");
  expect(calls.every((url) => !url.includes("player-timeouts"))).toBe(true);
  expect(errors).toEqual([]);
});

test("tool links, the developments page and browser navigation preserve the party and turn", async ({ page }) => {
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
  const turnPicker = page.getByRole("combobox", { name: "Ход", exact: true });
  await expect(page.locator("[data-party-select]")).toHaveCount(1);
  await expect(page.locator("[data-party-form]")).toHaveCount(1);
  await expect(page.getByText("Лог 102")).toBeVisible();

  await picker.tap();
  const choice = page.getByRole("option", { name: /^№ 101/ });
  await expect(choice).toContainText("МСК");
  await choice.tap();
  await expect(number).toHaveValue("101");
  await expect(page.getByText("Лог 101")).toBeVisible();
  await openTool(page, "Калькулятор Сумрака");
  await expect(page).toHaveURL(/\/calculator\.html\?party=101$/);
  await expect(page.getByRole("cell", { name: "17", exact: true })).toBeVisible();
  await openTool(page, "Поиск мороза");
  await expect(page.getByText("Борис", { exact: true })).toBeVisible();
  await turnPicker.press("Space");
  await expect(turnPicker).toHaveAttribute("aria-expanded", "true");
  await turnPicker.press("ArrowDown");
  await turnPicker.press("Enter");
  await expect(page.getByText("Вера", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/freeze\.html\?party=101&turn=day%3A1$/);
  await page.reload();
  await expect(turnPicker).toHaveText("Ход 1");

  state = { catalogue: [{ ...parties[1], id: "103" }, parties[1]], calcId: "103", freezeId: "103", hp: 12 };
  await (await openDevelopmentsMenuLink(page)).click();
  await expect(page).toHaveURL(/\/developments\.html\?party=101&turn=day%3A1$/);
  await page.getByRole("link", { name: "Калькулятор Сумрака" }).click();
  await expect(page.getByRole("cell", { name: "12", exact: true })).toBeVisible();
  await picker.tap();
  await expect(page.getByRole("option", { name: /^№ 103/ })).toBeVisible();
  await picker.press("Escape");
  await page.goBack();
  await page.getByRole("link", { name: "Поиск мороза" }).click();
  await expect(turnPicker).toHaveText("Ход 1");
  await expect(page.getByRole("link", { name: "№ 101" })).toBeVisible();
  await expect(number).toHaveValue("101");
  expect(requests.some((url) => url.searchParams.get("calc") === "101")).toBe(true);
  expect(requests.some((url) => url.searchParams.get("freeze") === "101")).toBe(true);
  expect(requests.every((url) => !(url.searchParams.has("calc") && url.searchParams.has("freeze")))).toBe(true);

  await picker.tap();
  await page.getByRole("option", { name: "Автовыбор", exact: true }).tap();
  await expect(page.getByRole("link", { name: "№ 103" })).toBeVisible();
  await expect(page).toHaveURL(/\/freeze\.html$/);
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
  await page.goto("/calculator.html");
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
  await expect(live.getByText("В тюрьме")).toBeVisible();
  await live.locator("[data-live-messages] li").first().evaluate((element) => { element.dataset.original = "yes"; });
  newMessage = true;
  await expect(live.getByText("Всем привет", { exact: false })).toBeVisible();
  await expect(live.locator("[data-live-messages] li").first()).toHaveAttribute("data-original", "yes");
  expect(cursors).toContain(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await openTool(page, "Поиск мороза");
  await expect(live).toHaveCount(0);
  await openTool(page, "Живой лог");
  await expect(live.getByText("Игра началась!")).toBeVisible();
});

test("the live roster syncs lives, departures and frost while keeping log controls independent", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockOverview(page);
  let departed = false;
  await page.route("**/api/v1/parties/101/log*", (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get("after"));
    const rows = [
      { clock: "14:20", kind: "day_hit", actor: "Анна", target: "Борис", value: -7,
        text: "Анна нанесла удар по репутации жителя города Борис −7" },
      { clock: "14:21", kind: "chat", actor: "Борис", text: "to[Анна] и phone[Вера] всё видно" },
    ];
    return route.fulfill({ headers: cors, json: {
      status: "ready", party: { ...parties[1], is_over: false, complete: true },
      players: [
        { nickname: "Анна", hp: 20, status: "alive", freeze: "unknown" },
        { nickname: "Борис", hp: departed ? null : 13, status: departed ? "jailed" : "alive",
          freeze: departed ? "confirmed" : "possible", role: departed ? "doctor" : "" },
      ],
      count: rows.length, revision: "c".repeat(64), reset: false, messages: rows.slice(after),
    } });
  });
  await page.goto("/party.html?party=101");
  const rows = page.locator("[data-live-messages] > li");
  await expect(rows.first().locator("strong")).toHaveText(["Анна", "Борис", "−7"]);
  await expect(rows.last().locator("strong")).toHaveText(["Борис", "Анна", "Вера"]);
  expect(await rows.first().evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  const boris = page.locator("[data-live-players] > li").filter({ hasText: "Борис" });
  await expect(boris.locator(".party-roster__lives b")).toHaveText("13");
  await expect(boris.getByText("Возможен мороз")).toBeVisible();
  await page.getByRole("checkbox", { name: "Жизни", exact: true }).uncheck();
  await expect(boris.locator(".party-roster__lives")).toBeHidden();
  await page.getByRole("checkbox", { name: "Показывать мороз" }).uncheck();
  await expect(boris.getByText("Возможен мороз")).toBeHidden();
  await expect(rows).toHaveCount(2);
  departed = true;
  await expect(boris.getByText("В тюрьме")).toBeVisible();
  await expect(boris.locator(".party-roster__role")).toHaveText("Врач");
  await page.getByRole("checkbox", { name: "Показывать мороз" }).check();
  await expect(boris.getByText("Был в морозе")).toBeVisible();
  await page.getByRole("button", { name: /^Игроки/ }).press("Space");
  await expect(page.getByRole("checkbox", { name: "Показывать мороз" })).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  await page.getByRole("button", { name: /^Игроки/ }).press("Space");
  await expect(boris.getByText("Был в морозе")).toBeVisible();
  await useNumber(page, "102");
  await expect(page.getByText("Лог 102")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Жизни", exact: true })).toHaveCount(0);
});

for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`compact roster and personal marks survive updates at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: viewport.width === 320 ? "reduce" : "no-preference" });
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      window.rosterMoves = [];
      Element.prototype.animate = function (frames, options) {
        if (this.matches("[data-live-players] > li")) window.rosterMoves.push({ name: this.dataset.playerName, duration: options.duration });
        return animate.call(this, frames, options);
      };
    });
    await mockOverview(page);
    let revealed = false;
    await page.route("**/api/v1/parties/101/log*", (route) => {
      const after = Number(new URL(route.request().url()).searchParams.get("after"));
      const players = Array.from({ length: 22 }, (_, index) => ({
        nickname: index === 12 ? "Сын незнакомой Ирэн женщи" : `Игрок ${index}`,
        status: index === 1 ? "timeout" : index === 2 || revealed && index === 0 ? "dead" : "alive",
        role: revealed && index === 0 ? "doctor" : "",
        hp: 25 - index,
        freeze: index === 3 ? "confirmed" : index === 4 ? "possible" : "unknown",
        unique_freeze: index === 3,
      }));
      const messages = [{ clock: "14:20", kind: "start", text: "Игра началась!" }];
      return route.fulfill({ headers: cors, json: {
        status: "ready", party: { ...parties[1], is_over: false, complete: true }, players,
        count: messages.length, revision: "e".repeat(64), reset: false, messages: messages.slice(after),
      } });
    });
    await page.goto("/party.html?party=101");
    const roster = page.locator("[data-live-players]");
    const cards = roster.locator(":scope > li");
    const cardFor = (index) => roster.locator(`[data-player-name="Игрок ${index}"]`);
    await expect(cards).toHaveCount(22);
    await settle(page);
    const geometry = await roster.evaluate((el) => ({
      overflow: getComputedStyle(el).overflowY, height: el.clientHeight, content: el.scrollHeight,
      first: el.children[0].getBoundingClientRect().top, second: el.children[1].getBoundingClientRect().top,
      feed: document.querySelector("[data-live-scroll]").getBoundingClientRect().top,
      bottom: el.getBoundingClientRect().bottom,
    }));
    expect(geometry.overflow).toBe("visible");
    expect(geometry.content).toBeLessThanOrEqual(geometry.height + 1);
    expect(geometry.first).toBe(geometry.second);
    expect(geometry.feed).toBeGreaterThan(geometry.bottom);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    if (viewport.width <= 500) {
      const longName = roster.locator('[data-player-name="Сын незнакомой Ирэн женщи"] .party-roster__details > strong');
      await expect(longName).toHaveText("Сын незнакомой Ирэн женщи");
      const textBox = await longName.evaluate((element) => ({
        wraps: getComputedStyle(element).whiteSpace === "normal",
        clipped: element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1,
      }));
      expect(textBox).toEqual({ wraps: true, clipped: false });
    }
    const livesCheckbox = page.getByRole("checkbox", { name: "Жизни", exact: true });
    await livesCheckbox.focus();
    const focus = await livesCheckbox.evaluate((input) => {
      const clip = input.closest(".party-roster__heading").getBoundingClientRect();
      const label = input.closest("label");
      const element = getComputedStyle(label).outlineStyle === "none" ? input : label;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const outset = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return { visible: style.outlineStyle !== "none", fits: rect.left - outset >= clip.left &&
        rect.right + outset <= clip.right && rect.top - outset >= clip.top && rect.bottom + outset <= clip.bottom };
    });
    expect(focus.visible).toBe(true);
    expect(focus.fits).toBe(true);
    await expect(cardFor(3)).toHaveAttribute("data-unique-freeze", "");
    const colors = await roster.evaluate((element) => [0, 1, 2, 3, 4].map((index) =>
      getComputedStyle(element.querySelector(`[data-player-name="Игрок ${index}"]`)).backgroundColor));
    expect(colors[0]).toBe(colors[3]);
    expect(colors[0]).toBe(colors[4]);
    expect(colors[1]).toBe(colors[2]);
    expect(colors[0]).not.toBe(colors[1]);
    await expect(cardFor(4).locator(".party-roster__freeze")).toHaveText("Возможен мороз");
    await expect(cards.nth(20)).toHaveAttribute("data-player-name", "Игрок 1");
    await expect(cards.last()).toHaveAttribute("data-player-name", "Игрок 2");

    const mark = markControl(page, "Игрок 0");
    const cardBox = await cards.first().boundingBox();
    const markBox = await mark.boundingBox();
    expect(markBox.x - cardBox.x).toBeLessThanOrEqual(2);
    expect(markBox.height).toBeGreaterThanOrEqual(cardBox.height - 2);
    await expect(mark).toHaveText("?");
    await mark.press("ArrowDown");
    const menu = mark.locator("..").getByRole("menu");
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
    await menu.getByRole("menuitemradio", { name: "Снять метку" }).press("Escape");
    await expect(mark).toBeFocused();
    await expect(menu).toBeHidden();
    await chooseMark(mark, "mafia");
    await expect(cardFor(0).locator(".party-roster__personal-mark")).toHaveText("Метка: Маф");
    await expect(cardFor(0)).toHaveAttribute("data-faction", "mafia");
    for (const [index, faction] of [[5, "citizen"], [6, "maniac"], [7, "yakuza"]]) {
      await chooseMark(markControl(page, `Игрок ${index}`), faction);
      await expect(cardFor(index)).toHaveAttribute("data-faction", faction);
    }
    await page.waitForTimeout(180);
    const factionColors = await roster.evaluate((element) => [0, 5, 6, 7].map((index) =>
      getComputedStyle(element.querySelector(`[data-player-name="Игрок ${index}"]`)).backgroundColor));
    expect(new Set(factionColors).size).toBe(4);
    expect(factionColors).not.toContain(colors[0]);
    await page.reload();
    await expect(mark).toHaveText("Маф");
    await mark.focus();
    await mark.evaluate((element) => { element.dataset.originalControl = "yes"; });
    revealed = true;
    await expect(cardFor(0)).toHaveAttribute("data-status", "dead");
    await expect(cards.last()).toHaveAttribute("data-player-name", "Игрок 0");
    const movements = await page.evaluate(() => window.rosterMoves);
    if (viewport.width === 320) expect(movements).toEqual([]);
    else expect(movements).toContainEqual({ name: "Игрок 0", duration: 180 });
    await expect(mark).toBeFocused();
    await expect(mark).toHaveAttribute("data-original-control", "yes");
    await expect(cardFor(0).locator(".party-roster__role")).toHaveText("Врач");
    await expect(cardFor(0).locator(".party-roster__personal-mark")).toHaveText("Метка: Маф");
    await expect(cardFor(0)).toHaveAttribute("data-faction", "citizen");
    await expect(mark).toHaveText("Врач");
    await chooseMark(mark, "");
    await expect(cardFor(0).locator(".party-roster__personal-mark")).toBeHidden();
    await expect(mark).toHaveText("Врач");
    await page.reload();
    await expect(cardFor(0).locator(".party-roster__personal-mark")).toBeHidden();
  });
}

test("the mark menu follows the public role composition in the live log", async ({ page }) => {
  let allowed = ["citizen", "mafia"];
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()));
    data.calc.party.mark_options = allowed;
    return route.fulfill({ json: data, headers: cors });
  });
  await page.route("**/api/v1/parties/101/log*", (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get("after"));
    return route.fulfill({ headers: cors, json: {
      status: "ready", party: { ...parties[1], is_over: false, complete: true, mark_options: allowed },
      players: [{ nickname: "Анна", hp: 17, status: "alive", freeze: "unknown" }],
      count: 1, revision: "f".repeat(64), reset: false,
      messages: [{ clock: "14:20", kind: "start", text: "Игра началась!" }].slice(after),
    } });
  });
  {
    await page.goto("/party.html?party=101");
    const control = markControl(page, "Анна");
    await control.click();
    const menu = control.locator("..").getByRole("menu");
    await expect(menu.getByRole("menuitemradio")).toHaveCount(3);
    await expect(menu.getByRole("menuitemradio", { name: "Точный маньяк" })).toHaveCount(0);
    allowed = ["citizen", "mafia", "yakuza"];
    await expect(menu.getByRole("menuitemradio", { name: "Точно якудза" })).toBeVisible();
    await menu.getByRole("menuitemradio", { name: "Точно якудза" }).click();
    allowed = ["citizen", "mafia"];
    await expect(control).toHaveAttribute("data-mark", "");
  }
});

test("marks stay in the live log and do not leak to the calculator", async ({ page }) => {
  await mockOverview(page);
  await page.route("**/api/v1/parties/*/log*", (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/").at(-2);
    const messages = [{ clock: "14:20", kind: "start", text: `Лог ${id}` }];
    return route.fulfill({ headers: cors, json: {
      status: "ready", party: { id, street: twilight, street_code: "ul3", is_over: false, complete: true },
      players: [{ nickname: "Анна", hp: 17, status: "alive", freeze: "unknown" }],
      count: 1, revision: "f".repeat(64), reset: false, messages: messages.slice(Number(url.searchParams.get("after"))),
    } });
  });
  await page.goto("/party.html?party=101");
  await chooseMark(markControl(page, "Анна"), "maniac");
  await page.goto("/calculator.html?party=101");
  await expect(page.getByRole("row", { name: /Анна/ })).toBeVisible();
  await expect(page.locator(".party-table button")).toHaveCount(0);
  await page.goto("/party.html?party=102");
  let mark = markControl(page, "Анна");
  await expect(mark).toHaveText("?");
  await chooseMark(mark, "mafia");
  await page.goto("/party.html?party=101");
  mark = markControl(page, "Анна");
  await expect(mark).toHaveText("Ман");
  await chooseMark(mark, "");
});

test("calculator updates lives without replacing rows or exposing mark controls", async ({ page }) => {
  const state = { hp: 17 };
  await mockOverview(page, state);
  await page.goto("/calculator.html?party=101");
  const row = page.getByRole("row", { name: /Анна/ });
  await expect(row).toBeVisible();
  await row.evaluate((el) => { el.dataset.original = "yes"; });
  state.hp = 11;
  await expect(row).toContainText("11");
  await expect(row).toHaveAttribute("data-original", "yes");
  await expect(row.locator("button")).toHaveCount(0);
});

// Read browser-computed sRGB channels even when CSS uses color-mix().
function darkDepartureContrast(elements) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const luminance = (color) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (value) => {
      const component = value / 255;
      return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return elements.map((row) => {
    const bg = luminance(getComputedStyle(row).backgroundColor);
    const text = row.querySelector(".party-calc-player__name, .party-roster__details strong");
    const ink = luminance(getComputedStyle(text).color);
    return { status: row.dataset.status, bg, contrast: (ink + 0.05) / (bg + 0.05) };
  });
}

test("calculator uses the desktop two-column table, departure symbols and full-row role colors", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  await page.setViewportSize({ width: 390, height: 844 });
  const players = [
    { name: "Живой игрок", role: "", hp: 17, status: "alive" },
    { name: "Длинный ник в ожидании посадки", role: "", hp: 0, status: "pending_jail" },
    { name: "Мафия", role: "mafia", hp: null, status: "jailed" },
    { name: "Врач", role: "doctor", hp: null, status: "dead" },
    { name: "Маньяк", role: "maniac", hp: null, status: "timeout" },
    { name: "Ниндзя", role: "ninja", hp: null, status: "left" },
    { name: "Неизвестный", role: "", hp: null, status: "timeout" },
  ];
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()));
    data.calc.data.players = [players[2], players[0], ...players.slice(3), players[1]];
    return route.fulfill({ json: data, headers: cors });
  });
  await page.goto("/calculator.html?party=101");
  const table = page.getByRole("table", { name: "Жизни игроков" });
  await expect(table.getByRole("columnheader")).toHaveText(["Игрок", "Жизни"]);
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(players.length);
  await expect(rows.locator(".party-hp")).toHaveText(["17", "0", "#", "🪦", "🕒", "—", "🕒"]);
  for (const [index, faction] of [[2, "mafia"], [3, "citizen"], [4, "maniac"], [5, "yakuza"]]) {
    await expect(rows.nth(index)).toHaveAttribute("data-faction", faction);
  }
  await expect(rows.nth(6)).toContainText("Не раскрыта");
  const styles = await rows.evaluateAll((elements) => elements.map((row) => ({
    font: getComputedStyle(row).fontStyle, background: getComputedStyle(row).backgroundColor, cells: row.cells.length,
  })));
  expect(styles.every(({ cells }) => cells === 2)).toBe(true);
  expect(styles[0].font).toBe("normal");
  expect(styles.slice(1).every(({ font }) => font === "italic")).toBe(true);
  expect(new Set(styles.slice(2, 6).map(({ background }) => background)).size).toBe(4);
  const [alive, , jailed] = await rows.evaluateAll(darkDepartureContrast);
  expect(jailed.bg).toBeGreaterThan(alive.bg);
  expect(jailed.contrast).toBeGreaterThanOrEqual(4.5);
  await rows.first().locator(".party-hp").click();
  await expect(table.locator("button, [role=menu]")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("marks from two open tabs merge and update the other tab", async ({ page, context }) => {
  const second = await context.newPage();
  for (const tab of [page, second]) {
    await mockOverview(tab);
    await tab.route("**/api/v1/parties/101/log*", (route) => {
      const after = Number(new URL(route.request().url()).searchParams.get("after"));
      const messages = [{ clock: "14:20", kind: "start", text: "Игра началась!" }];
      return route.fulfill({ headers: cors, json: {
        status: "ready", party: { ...parties[1], is_over: false, complete: true },
        players: ["Анна", "Борис"].map((nickname) => ({ nickname, hp: 17, status: "alive", freeze: "unknown" })),
        count: 1, revision: "a".repeat(64), reset: false, messages: messages.slice(after),
      } });
    });
    await tab.goto("/party.html?party=101");
    await expect(markControl(tab, "Борис")).toBeVisible();
  }
  await chooseMark(markControl(page, "Анна"), "mafia");
  await expect(markControl(second, "Анна")).toHaveText("Маф");
  await chooseMark(markControl(second, "Борис"), "maniac");
  await expect(markControl(page, "Борис")).toHaveText("Ман");
  await chooseMark(markControl(page, "Анна"), "");
  await expect(markControl(second, "Анна")).toHaveText("?");
  await second.reload();
  await expect(markControl(second, "Борис")).toHaveText("Ман");
  await second.close();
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

test("a completed party opened by number shows its final log and roster and stops polling that log", async ({ page }) => {
  await page.clock.install();
  await mockOverview(page);
  const number = page.getByLabel("Номер партии");
  const calls = [];
  page.on("request", (request) => {
    if (request.url().includes("/4040/log")) calls.push(request.url());
  });
  await page.goto("/party.html");
  await expect(page.getByText("Лог 102")).toBeVisible();
  await number.fill("4040");
  await number.press("Enter");
  await expect(page.getByText("Завершена")).toBeVisible();
  await expect(page.getByRole("region", { name: "Лог партии" })).toContainText("Лог 4040");
  await expect(page.getByRole("button", { name: /^Игроки/ })).toBeVisible();
  await expect(page.locator("[data-tool-result]")).toHaveCount(0);
  await page.clock.runFor(10500);
  await expect(page.getByText("Лог 4040")).toBeVisible();
  await expect(number).toHaveValue("4040");
  expect(calls).toHaveLength(1);

  await page.getByRole("combobox", { name: "Текущие партии" }).click();
  await page.getByRole("option", { name: "Автовыбор" }).click();
  await expect(page.getByText("Лог 102")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Инструменты партии" })).toHaveCount(0);
});

test("live updates respect a reader's position and an archive opens at its last message", async ({ page }) => {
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
  expect(await stream.evaluate((element) => element.scrollTop + element.clientHeight >= element.scrollHeight - 1)).toBe(true);
  await expect(page.locator("[data-live-jump]")).toBeHidden();
  await expect(page.getByLabel("Номер партии")).toHaveValue("4040");
  await page.reload();
  await expect(page.getByLabel("Номер партии")).toHaveValue("");
  await expect(stream.getByRole("listitem")).toHaveCount(count);
});

test("a party that ends keeps its selected calculator and links to the final log", async ({ page }) => {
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
  await page.goto("/calculator.html?party=101");
  await expect(page.getByRole("table", { name: "Жизни игроков" })).toBeVisible();
  finished = true;
  await expect(page.getByText("Завершена")).toBeVisible();
  await expect(page.getByRole("table", { name: "Жизни игроков" })).toBeVisible();
  await expect(page).toHaveURL(/\/calculator\.html\?party=101$/);
  await openTool(page, "Живой лог");
  await expect(page.getByLabel("Номер партии")).toHaveValue("");
  await useNumber(page, "101");
  await expect(page.getByText("Конец партии")).toBeVisible();
  await expect(page.locator("[data-live-roster]")).toBeVisible();
});

for (const [mode, path] of [["calc", "/calculator.html"], ["freeze", "/freeze.html"]]) {
  for (const status of ["stale", "unavailable"]) {
    for (const manual of [false, true]) {
      test(`${mode} handles a ${status} game leaving the current list with manual selection ${manual}`, async ({ page }) => {
        await page.clock.install();
        let departed = false;
        const next = { ...parties[1], id: "103" };
        await page.route("**/api/v1/overview*", (route) => {
          const current = departed ? next : parties[1];
          const data = result(new URL(route.request().url()), {
            catalogue: [current], calcId: current.id, freezeId: current.id,
          });
          if (departed && data[mode].party?.id === "101") data[mode].status = status;
          return route.fulfill({ json: data, headers: cors });
        });
        await page.goto(path + (manual ? "?party=101" : ""));
        await expect(page.getByRole("link", { name: "№ 101" })).toBeVisible();
        departed = true;
        await page.clock.runFor(1600);
        const expected = manual ? "101" : "103";
        await expect(page.getByRole("link", { name: `№ ${expected}` })).toBeVisible();
        await expect(page.getByLabel("Номер партии")).toHaveValue(manual ? "101" : "");
        if (!manual) await expect(page.getByRole("link", { name: "№ 101" })).toHaveCount(0);
      });
    }
  }
}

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
  await expect(page).toHaveURL(/\/party\.html$/);
  release();
  await expect(page.getByText("Старый лог")).toHaveCount(0);
  await openTool(page, "Калькулятор Сумрака");
  await expect(page.getByRole("cell", { name: "17", exact: true })).toBeVisible();
  await expect(number).toHaveValue("101");
});

function mockTimeouts(page) {
  return page.route("**/api/v1/player-timeouts?**", (route) => route.fulfill({
    headers: cors,
    json: {
      items: Array.from({ length: 10 }, (_, index) => ({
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

for (const viewport of [{ width: 320, height: 640 }, { width: 1280, height: 720 }]) {
  test(`tool links and party controls fit at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/v1/overview*", (route) => {
      const data = result(new URL(route.request().url()), { catalogue: [parties[1]] });
      data.calc.data.players = Array.from({ length: 28 }, (_, index) =>
        ({ name: `Игрок ${index}`, status: "alive", role: "", hp: index }));
      return route.fulfill({ json: data, headers: cors });
    });
    await page.goto("/calculator.html");
    await expect(page.getByRole("row")).toHaveCount(29);
    await settle(page);
    const navigation = page.getByRole("navigation", { name: "Инструменты партии" });
    for (const name of ["Поиск мороза", "Живой лог", "Калькулятор Сумрака"]) {
      await openTool(page, name);
      await settle(page);
      await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
      if (viewport.width <= 680) {
        await expect(await openDevelopmentsMenuLink(page)).toBeVisible();
        await page.keyboard.press("Escape");
      } else {
        await expect(page.getByRole("banner").getByRole("link", { name: "Наши разработки" })).toBeVisible();
      }
      await expect(navigation).toHaveCount(0);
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
  await check();
  const button = page.getByRole("link", { name: "Тайм-ауты" });
  await button.press("Enter");
  await expect(page.getByText("Игрок 0", { exact: true })).toBeVisible();
  expect(await page.locator("#player-timeouts").evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(0.01);
  await check();
  await page.locator("[data-theme-toggle]").click();
  await check();
  await page.goto("/party.html");
  await expect(page.getByText("Лог 101")).toBeVisible();
  await check();
  await page.getByRole("button", { name: /^Игроки/ }).press("Space");
  await check();
  await page.locator("[data-theme-toggle]").click();
  await openTool(page, "Калькулятор Сумрака");
  await check();
  await openTool(page, "Поиск мороза");
  await page.getByRole("combobox", { name: "Ход", exact: true }).press("ArrowDown");
  await check();
});

const byId = (page) => page.getByLabel("Номер партии");
const playerFilter = (page) => page.getByRole("searchbox", { name: "Поиск по никам и псевдонимам" });
async function openTool(page, name) {
  await page.getByRole("main").getByRole("link", { name: "Наши разработки" }).click();
  await page.getByRole("main").getByRole("link", { name, exact: true }).click();
}

async function useNumber(page, number) {
  await byId(page).fill(number);
  await byId(page).press("Enter");
}

for (const value of ["4040", " № 4040 ", "https://www.mafiaonline.ru/log/4040", "https://mafiaonline.ru/log/4040/"]) {
  test(`opening ${value} with an empty catalogue allows returning to auto`, async ({ page }) => {
    await mockOverview(page, { catalogue: [], calcId: null, freezeId: null });
    await page.goto("/party.html");
    await expect(page.getByText(/Сейчас открытых партий нет/)).toBeVisible();
    await useNumber(page, value);
    await expect(page.getByText("Лог 4040")).toBeVisible();
    await expect(byId(page)).toHaveValue("4040");
    const picker = page.getByRole("combobox", { name: "Текущие партии" });
    await expect(picker).toContainText("№ 4040");
    await picker.click();
    await page.getByRole("option", { name: "Автовыбор" }).click();
    await expect(byId(page)).toHaveValue("");
    await expect(page.locator("[data-party-view]")).toBeHidden();
    await expect(picker).toHaveText("Нет текущих партий");
    await expect(page.getByText(/Сейчас открытых партий нет/)).toBeVisible();
  });
}

test("rejects malformed, truncated or external IDs without changing the opened game", async ({ page }) => {
  await mockOverview(page);
  await page.goto("/party.html");
  await expect(page.getByText("Лог 102")).toBeVisible();
  for (const invalid of ["0", "000101", "-1", "1.5", "1e3", "12345678901234567890", "https://other.ru/log/101", "№", "１２３"]) {
    await useNumber(page, invalid);
    await expect(byId(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Лог 102")).toBeVisible();
  }
  await useNumber(page, "101");
  await expect(page.getByText("Лог 101")).toBeVisible();
  await expect(byId(page)).not.toHaveAttribute("aria-invalid", "true");
});

test("the tools offer relevant current games and explain an incompatible manual ID", async ({ page }) => {
  const baptism = { ...parties[0], id: "103", street_code: "ul1", can_have_boss: false };
  await mockOverview(page, { catalogue: [baptism, ...parties] });
  const options = page.getByRole("listbox").getByRole("option");
  const picker = page.getByRole("combobox", { name: "Текущие партии" });
  await page.goto("/calculator.html");
  await expect(page.getByRole("cell", { name: "17" })).toBeVisible();
  await picker.click();
  await expect(options).toHaveCount(2);
  await expect(options.last()).toContainText("№ 101");
  await picker.press("Escape");
  await useNumber(page, "102");
  await expect(page.getByText("Калькулятор доступен для партий на Сумеречном переулке.")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await openTool(page, "Поиск мороза");
  await expect(page.getByRole("link", { name: "№ 102" })).toBeVisible();
  await picker.click();
  await expect(options).toHaveCount(3);
  await expect(options.filter({ hasText: "№ 103" })).toHaveCount(0);
});

function installRoster(page) {
  const members = ["Лёд", "Тихий Лис", "Вера", "Пример очень длинного ника", "Соня", "Егор"];
  const state = { hp: 18 };
  return Promise.all([
    page.route("**/api/v1/overview*", (route) => {
      const data = result(new URL(route.request().url()), { catalogue: [parties[1]], freezeId: "101" });
      data.calc.data.players = members.map((name, i) => ({
        name, hp: i === 1 ? 0 : i === 2 ? null : state.hp,
        status: i === 1 ? "pending_jail" : i === 2 ? "timeout" : "alive",
        role: i === 2 ? "commissioner" : "",
      }));
      data.freeze.data.current = {
        ...freezeView("Вера"), unique: false, possible: [{ name: "Тихий Лис" }], previous: [{ name: "Лёд", reason: "death" }],
      };
      return route.fulfill({ json: data, headers: cors });
    }),
    page.route("**/api/v1/parties/101/log*", (route) => route.fulfill({
      headers: cors,
      json: {
        status: "ready", party: { ...parties[1], is_over: false },
        players: members.map((nickname) => ({ nickname, status: "alive", freeze: "unknown", hp: state.hp })),
        count: 1, revision: "b".repeat(64), reset: true, messages: [{ kind: "chat", actor: "Вера", text: "Всем привет" }],
      },
    })),
  ]).then(() => state);
}

for (const width of [320, 390, 1280]) {
  test(`live roster has no nickname field and chat stays complete at ${width}px`, async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width, height: 750 });
    const state = await installRoster(page);
    await page.goto("/party.html");
    const search = playerFilter(page);
    await expect(search).toHaveCount(0);
    await expect(page.locator("[data-live-players] li:visible")).toHaveCount(6);
    const rosterHeading = page.locator(".party-roster__heading");
    const positions = await rosterHeading.evaluate((el) => [...el.querySelectorAll("button, label:not([hidden])")]
      .map((item) => item.getBoundingClientRect().top + item.getBoundingClientRect().height / 2));
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(3);
    await page.getByRole("button", { name: /^Игроки/ }).click();
    await expect(rosterHeading.getByRole("checkbox")).toHaveCount(0);
    await page.getByRole("button", { name: /^Игроки/ }).click();
    await expect(rosterHeading.getByRole("checkbox")).toHaveCount(2);
    await expect(page.locator("[data-live-messages]")).toContainText("Всем привет");
    await openTool(page, "Калькулятор Сумрака");
    await expect(search).toHaveCount(0);
    await expect(page.getByRole("row")).toHaveCount(7);
    await expect(page.getByRole("row").last()).toContainText("Вера");
    state.hp = 11;
    await page.clock.fastForward(700);
    await expect(page.getByRole("row", { name: /Лёд/ })).toContainText("11");
    await openTool(page, "Поиск мороза");
    await expect(search).toHaveCount(0);
    await expect(page.locator(".party-freeze-group:visible")).toHaveCount(3);
    await expect(page.locator(".party-freeze-group li")).toHaveCount(3);
    await openTool(page, "Калькулятор Сумрака");
    const timeout = page.getByRole("row", { name: /Вера/ }).locator(".party-hp");
    await expect(timeout).toHaveText("🕒");
    await expect(timeout).toHaveAttribute("aria-label", "Тайм-аут");
    const heading = page.getByRole("columnheader", { name: "Жизни" });
    expect(await heading.evaluate((el) => el.offsetHeight < 2 * parseFloat(getComputedStyle(el).lineHeight) + 10)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await useNumber(page, "102");
    await expect(page.getByText("Калькулятор доступен для партий на Сумеречном переулке.")).toBeVisible();
    await openTool(page, "Живой лог");
    await expect(page.getByLabel("Номер партии")).toHaveValue("");
    await expect(page.locator("[data-live-messages]")).toContainText("Всем привет");
    await expect(search).toHaveCount(0);
  });
}

test("temporarily missing calculation keeps the known HP, but switching parties cannot show those HP", async ({ page }) => {
  await page.clock.install();
  let outage = false;
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()), { catalogue: [parties[1]], hp: 15 });
    if (outage) data.calc = { ...data.calc, status: "stale", data: null };
    return route.fulfill({ headers: cors, json: data });
  });
  await page.goto("/calculator.html");
  await expect(page.getByRole("cell", { name: "15" })).toBeVisible();
  outage = true;
  await page.clock.fastForward(650);
  await expect(page.getByText("Показываем последние полученные данные партии.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "15" })).toBeVisible();
  await useNumber(page, "150");
  await expect(page.getByRole("cell", { name: "15" })).toHaveCount(0);
});

test("a stale reset never erases a live transcript and a later final reset reveals all moves", async ({ page }) => {
  await page.clock.install();
  await mockOverview(page);
  let state = "live";
  await page.route("**/api/v1/parties/102/log*", (route) => {
    const rows = state === "live" ? ["Раз", "Два"] : state === "stale" ? ["Старое", "Сообщение"] : ["Раз", "Ход босса", "Два", "Финал"];
    return route.fulfill({ headers: cors, json: {
      status: state === "stale" ? "stale" : "ready",
      party: { ...parties[0], is_over: state === "done", complete: true },
      players: [], count: rows.length, revision: "d".repeat(64), reset: true, messages: rows.map((text) => ({ kind: "turn", text })),
    } });
  });
  await page.goto("/party.html");
  const messages = page.locator("[data-live-messages] li");
  await expect(messages).toHaveText(["Раз", "Два"]);
  state = "stale";
  await page.clock.fastForward(1200);
  await expect(page.getByText("Показываем последние полученные сообщения.")).toBeVisible();
  await expect(messages).toHaveText(["Раз", "Два"]);
  state = "done";
  await page.clock.fastForward(1200);
  await expect(messages).toHaveText(["Раз", "Ход босса", "Два", "Финал"]);
  await expect(page.locator("[data-live-roster]")).toBeHidden();
});

test("rebuilds the selected upcoming turn after it merges into a continuing day without a timestamp change", async ({ page }) => {
  await page.clock.install();
  let merged = false;
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()));
    data.freeze.data.night_status = merged ? "" : "new_freeze";
    if (merged) data.freeze.data.turns[0] = { ...data.freeze.data.turns[0], last: 2, view: freezeView("Итог") };
    else data.freeze.data.upcoming = { id: "day:2", first: 2, last: 2, kind: "day", view: freezeView("Прогноз") };
    return route.fulfill({ headers: cors, json: data });
  });
  await page.goto("/freeze.html");
  await expect(page.getByText("Прогноз", { exact: true })).toBeVisible();
  const turn = page.getByRole("combobox", { name: "Ход", exact: true });
  await turn.click();
  await page.getByRole("option", { name: "Ход 2 (предстоящий)" }).click();
  await expect(page.getByText("Прогноз", { exact: true })).toBeVisible();
  merged = true;
  await page.clock.fastForward(650);
  await expect(turn).toHaveText("Ходы 1–2");
  await expect(page.getByText("Итог", { exact: true })).toBeVisible();
});

test("finished freeze shows only actual turns and defaults to the final one", async ({ page }) => {
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()), { catalogue: [] });
    data.freeze.party.is_over = true;
    data.freeze.data.turns.push({ id: "day:2", first: 2, last: 2, kind: "day", view: freezeView("Итог") });
    return route.fulfill({ json: data, headers: cors });
  });
  await page.setViewportSize({ width: 375, height: 620 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/freeze.html?party=4040");
  await expect(page.locator("[data-turn-select] option")).toHaveText(["Ход 1", "Ход 2"]);
  await expect(page.locator("[data-turn-select]")).toHaveValue("day:2");
  await expect(page.locator(".party-freeze-group li")).toHaveText("Итог");
  await expect.poll(() => page.evaluate(() => {
    const top = document.querySelector("[data-turn-control]").getBoundingClientRect().top;
    const bottom = document.querySelector("[data-tool-result]").getBoundingClientRect().bottom;
    const header = document.querySelector(".site-header").getBoundingClientRect().bottom;
    return top >= header && bottom <= innerHeight;
  })).toBe(true);
});

test("the archived second turn can explain why there was no freeze", async ({ page }) => {
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()), { catalogue: [] });
    data.freeze.party.is_over = true;
    data.freeze.data.turns.push({ id: "day:2", first: 2, last: 2, kind: "day", view: {
      status: "no_freeze_by_votes", assessment: { no_freeze: true, absence_possible: true },
      confirmed: [], possible: [], previous: [], unique: false,
    } });
    return route.fulfill({ headers: cors, json: data });
  });
  await page.goto("/freeze.html?party=4720586&turn=day%3A2");
  await expect(page.getByRole("combobox", { name: "Ход", exact: true })).toHaveText("Ход 2");
  await expect(page.getByText("Мороза не было. При морозе ход закрылся бы раньше.")).toBeVisible();
  await expect(page.locator(".party-freeze-group")).toHaveCount(0);
});

test("the boss timeout remains visible when turn two is sealed by his jail", async ({ page }) => {
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()), { catalogue: [] });
    data.freeze.data.revision = 4;
    const view = { status: "jailed", before_departure: "uncertain", departure_snapshot: true,
      assessment: { absence_possible: true }, confirmed: [], previous: [], unique: false,
      possible: [{ name: "Varis" }, { name: "БАДУ ЛАЙ" }, { name: "Лорик", reason: "death" }] };
    data.freeze.data.turns.push({ id: "day:2", first: 2, last: 2, kind: "day", view });
    return route.fulfill({ headers: cors, json: data });
  });
  await page.goto("/freeze.html?party=4721309&turn=day%3A2");
  await expect(page.locator(".party-freeze-status")).toHaveText("Босса посадили. Босс мог не сходить");
  await expect(page.locator(".party-freeze-group--possible")).toContainText("Лорик (мог погибнуть в морозе)");
  await expect(page.locator(".party-freeze-group--unique")).toHaveCount(0);
});

for (const revision of [1, 2, 3, 4]) {
  test(`a departed player who was the unique freeze stays highlighted with API revision ${revision}`, async ({ page }) => {
    await page.route("**/api/v1/overview*", (route) => {
      const data = result(new URL(route.request().url()), { catalogue: [] });
      const view = { ...freezeView("крейзи"), assessment: { role: "doctor", absence_possible: false },
        confirmed: [], previous: [{ name: "крейзи", reason: "death" }], unique: revision >= 2 };
      data.freeze.party.is_over = true;
      data.freeze.data.revision = revision;
      data.freeze.data.turns.push({ id: "day:2", first: 2, last: 2, kind: "day", view });
      return route.fulfill({ headers: cors, json: data });
    });
    await page.goto("/freeze.html?party=4720630&turn=day%3A2");
    await expect(page.locator(".party-freeze-group--unique")).toContainText("крейзи (погиб в морозе)");
  });
}

test("fallback snapshot preserves first departure, pending jail and active frost when a night supersedes the day", async ({ page }) => {
  await mockOverview(page);
  await page.route("**/api/v1/parties/102/log*", (route) => route.fulfill({ headers: cors, status: 404, json: { detail: "Not Found" } }));
  await page.route("**/api/v1/parties/102", (route) => route.fulfill({ headers: cors, json: {
    status: "ready",
    party: {
      ...parties[0], is_over: false, complete: true, players: ["Анна", "Борис", "Даша"], picture_players: [],
      events: [{ kind: "death", target: "Анна", effective: true, text: "Погибла" },
        { kind: "exit", target: "Анна", effective: true, text: "Вышла" }],
      calc: { players: [{ name: "Борис", status: "pending_jail" }] },
      freeze: { current: { confirmed: [{ name: "Борис" }] }, assessment: { possible: [{ name: "Даша" }] } },
    },
  } }));
  await page.goto("/party.html");
  await expect(page.locator("[data-live-players] li small")).toHaveText(["Ожидает посадки", "В игре", "Погиб"]);
  await expect(page.getByText("Возможен мороз", { exact: true })).toBeVisible();
});

test("a malformed catalogue row or date does not stop loading valid logs", async ({ page }) => {
  await mockOverview(page, { catalogue: [null, { ...parties[0], started_at: "invalid date" }, { id: false }] });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/party.html");
  await expect(page.getByText("Лог 102")).toBeVisible();
  expect(errors).toEqual([]);
});


test("important-only counts a whisper highlighted by a later phase while reading history", async ({ page }) => {
  await page.clock.install();
  await mockOverview(page);
  const rows = Array.from({ length: 80 }, (_, i) =>
    ({ clock: "14:20", kind: "chat", actor: "Анна", text: `Проверка ${i}`, important: true }));
  rows.push({ clock: "14:21", kind: "whisper", actor: "Вера", text: "Шёпот" });
  let reset = false;
  await page.route("**/api/v1/parties/102/log*", (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get("after"));
    return route.fulfill({ headers: cors, json: {
      status: "ready", party: { id: "102", street: waiting, is_over: false },
      messages: reset ? rows : rows.slice(after), count: rows.length, players: [],
      revision: (reset ? "b" : "a").repeat(64), reset,
    } });
  });
  await page.goto("/party.html");
  const stream = page.locator("[data-live-scroll]");
  await expect(stream.getByRole("listitem")).toHaveCount(rows.length);
  await page.getByRole("checkbox", { name: "Только важные" }).check();
  await stream.evaluate((element) => { element.scrollTop = 90; });
  rows.at(-1).important = true;
  rows.push({ clock: "14:22", kind: "phase", text: "Наступил день." });
  reset = true;
  await page.clock.fastForward(1100);
  await expect(stream.getByRole("listitem")).toHaveCount(81);
  await expect(page.getByRole("button", { name: "К новым сообщениям (1)" })).toBeVisible();
  expect(await stream.evaluate((element) => element.scrollTop)).toBe(90);
});

test("filter keeps the checkbox in place and centers the empty state", async ({ page }) => {
  await mockOverview(page);
  const rows = Array.from({ length: 60 }, (_, i) => ({
    clock: "14:20", kind: "chat", actor: "Анна", text: `Сообщение ${i}`,
  }));
  await page.route("**/api/v1/parties/102/log*", (route) => route.fulfill({ headers: cors, json: {
    status: "ready", party: { id: "102", street: waiting, is_over: false },
    messages: rows, count: rows.length, players: [], revision: "a".repeat(64), reset: true,
  } }));
  await page.goto("/party.html");
  const option = page.getByRole("checkbox", { name: "Только важные" });
  await expect(page.locator("[data-live-messages] li")).toHaveCount(rows.length);
  await option.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 180));
  const positions = await option.evaluate(async (el) => {
    const tops = [el.getBoundingClientRect().top];
    const scrolls = [window.scrollY, document.documentElement.scrollHeight];
    el.click();
    do {
      await new Promise(requestAnimationFrame);
      tops.push(el.getBoundingClientRect().top);
    } while (el.closest(".party-live").querySelector("[data-live-scroll]").getAnimations().length);
    return { tops, scrolls, endScroll: window.scrollY, endHeight: document.documentElement.scrollHeight };
  });
  expect(Math.max(...positions.tops) - Math.min(...positions.tops), JSON.stringify(positions)).toBeLessThanOrEqual(1);
  const empty = page.locator("[data-no-important]");
  await expect(empty).toBeVisible();
  const centered = await empty.evaluate((el) => {
    const a = el.getBoundingClientRect();
    const b = el.parentElement.getBoundingClientRect();
    return Math.abs(a.top + a.height / 2 - b.top - b.height / 2);
  });
  expect(centered).toBeLessThanOrEqual(2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await option.uncheck();
  expect(await page.locator("[data-live-scroll]").evaluate((el) => el.getAnimations().length)).toBe(0);
});

test("important-only follows live updates without changing the log cursor or roster", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  await mockOverview(page);
  let rows = [{ clock: "14:20", kind: "chat", actor: "Анна", text: "Добрый день!" }];
  const cursors = [];
  await page.route("**/api/v1/parties/102/log*", (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get("after"));
    cursors.push(after);
    return route.fulfill({ headers: cors, json: {
      status: "ready", party: { id: "102", street: waiting, is_over: false },
      messages: rows.slice(after), count: rows.length, revision: "a".repeat(64), reset: false,
      players: [{ nickname: "Борис", status: "jailed", freeze: "clear" },
        { nickname: "Вера", status: "alive", freeze: "unknown" }],
    } });
  });
  await page.goto("/party.html");
  const option = page.getByRole("checkbox", { name: "Только важные" });
  await expect(option).not.toBeChecked();
  const ordinary = page.getByText("Добрый день!", { exact: false });
  await expect(ordinary).toBeVisible();
  await option.check();
  await expect(ordinary).toBeHidden();
  await expect(page.locator("[data-no-important]")).toBeVisible();
  rows.push({ clock: "14:21", kind: "chat", actor: "Вера", text: "я ком", important: true });
  const result = page.locator(".party-live__message--important");
  await expect(result).toHaveText(/я ком/);
  await expect(result).toBeVisible();
  await expect(page.locator("[data-no-important]")).toBeHidden();
  await expect(page.locator('[data-status="jailed"]')).toContainText("В тюрьме");
  await option.uncheck();
  await expect(ordinary).toBeVisible();
  expect(cursors).toContain(1);
  const [ink, plain] = await page.locator("[data-live-messages] li").evaluateAll((items) =>
    items.map((item) => getComputedStyle(item).color));
  expect(ink).not.toBe(plain);
  const roster = page.locator("[data-live-players] li");
  const colors = await roster.evaluateAll(darkDepartureContrast);
  const jailed = colors.find((row) => row.status === "jailed");
  const alive = colors.find((row) => row.status === "alive");
  expect(jailed.bg).toBeGreaterThan(alive.bg);
  expect(jailed.contrast).toBeGreaterThanOrEqual(4.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(420);
});

test("copies only active freeze recipients and preserves nickname spaces on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value) => { window.copied = value; } } });
  });
  await page.route("**/api/v1/overview*", (route) => {
    const data = result(new URL(route.request().url()));
    data.freeze.data.current = {
      ...freezeView("Gagarin65"), unique: false, possible: [{ name: "flop" }, { name: "Два слова" },
        { name: "gagarin65" }, { name: "Мог погибнуть", reason: "death" }],
      previous: [{ name: "Ушёл", reason: "jail" }],
    };
    return route.fulfill({ headers: cors, json: data });
  });
  await page.goto("/freeze.html");
  const line = page.getByRole("textbox", { name: "Адресаты мороза" });
  await expect(line).toHaveValue("to[Gagarin65] to[flop] to[Два слова]");
  await page.getByRole("button", { name: "Скопировать адресатов" }).click();
  expect(await page.evaluate(() => window.copied)).toBe("to[Gagarin65] to[flop] to[Два слова]");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(page.locator(".party-freeze-group li")).toHaveCount(6);
  await page.getByRole("combobox", { name: "Ход", exact: true }).click();
  await page.getByRole("option", { name: "Ход 1", exact: true }).click();
  await expect(line).toHaveValue("to[Вера]");
});
