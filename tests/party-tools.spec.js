const { expect, test } = require("@playwright/test");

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

  await expect(current.getByRole("link", { name: "№ 102" })).toBeVisible();
  await expect(calc.getByRole("link", { name: "№ 101" })).toBeVisible();
  await expect(calc.getByRole("cell", { name: "17", exact: true })).toBeVisible();
  await expect(freeze.getByRole("link", { name: "№ 102" })).toBeVisible();
  await expect(freeze.getByText("Борис", { exact: true })).toBeVisible();

  await calc.getByLabel("Номер партии").fill("4040");
  await calc.getByRole("button", { name: "Открыть" }).click();
  await expect(calc.getByText(/завершена/)).toBeVisible();
  await freeze.getByLabel("Ход", { exact: true }).selectOption("day:1");
  await expect(freeze.getByText("Вера", { exact: true })).toBeVisible();

  state = { catalogue: [...parties, { id: "103", street: twilight, street_code: "ul3", started_at: startedAt }],
    calcId: "103", freezeId: "103", hp: 12 };
  await expect(calc.getByRole("cell", { name: "12", exact: true })).toBeVisible();
  await expect(current.getByRole("link", { name: "№ 103" })).toBeVisible();
  await expect(calc.getByRole("link", { name: "№ 4040" })).toBeVisible();
  await expect(freeze.getByRole("link", { name: "№ 102" })).toBeVisible();
  await expect(freeze.getByLabel("Ход", { exact: true })).toHaveValue("day:1");
  expect(requests.some((url) => url.searchParams.get("calc") === "4040" && url.searchParams.get("freeze") === "102")).toBe(true);

  await calc.getByLabel("Партия на Сумраке").selectOption("");
  await freeze.getByLabel("Партия для поиска мороза").selectOption("");
  await expect(calc.getByRole("link", { name: "№ 103" })).toBeVisible();
  await expect(freeze.getByRole("link", { name: "№ 103" })).toBeVisible();
  await expect(freeze.getByLabel("Ход", { exact: true })).toHaveValue("");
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
