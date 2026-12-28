const { test, expect } = require("@playwright/test");

const cors = { "Access-Control-Allow-Origin": "*" };
const party = {
  id: "101", street: "Сумеречный переулок", street_code: "ul3",
  is_over: false, complete: true, mark_options: ["citizen", "mafia", "maniac", "yakuza"],
};
const players = [
  { nickname: "Телохранитель", role: "guard", hp: 3, status: "alive", freeze: "confirmed" },
  { nickname: "Сын незнакомой Ирэн женщи", role: "sergeant", hp: 0, status: "pending_jail", freeze: "possible" },
  { nickname: "Север", role: "boss", hp: null, status: "dead", freeze: "unknown" },
  { nickname: "Искра", role: "maniac", hp: 2, status: "alive", freeze: "unknown" },
  { nickname: "Луна", role: "yakuza", hp: 1, status: "alive", freeze: "unknown" },
];

async function mockTools(page) {
  await page.route("**/api/v1/overview*", route => route.fulfill({ headers: cors, json: {
    poll_interval_ms: 500, catalogue: { status: "ready", parties: [party] },
    auto: { calc: "101", freeze: "101" },
    calc: { status: "ready", party, data: {
      players: players.map(p => ({ name: p.nickname, role: p.role, hp: p.hp, status: p.status })),
    } },
    freeze: { status: "ready", party, data: {
      current: { status: "new_freeze", assessment: { role: "guard", absence_possible: false },
        confirmed: [{ name: "Телохранитель" }], possible: [], previous: [], unique: true },
      turns: [], upcoming: null,
    } },
  } }));
  await page.route("**/api/v1/parties/101/log*", route => {
    const after = Number(new URL(route.request().url()).searchParams.get("after"));
    const messages = [{ clock: "14:20", kind: "chat", actor: "Север", text: "Проверка объявлена." }];
    return route.fulfill({ headers: cors, json: {
      status: "ready", party, players, messages: messages.slice(after), count: 1,
      revision: "a".repeat(64), reset: false,
    } });
  });
}

async function lowContrastText(page) {
  return page.evaluate(() => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    function rgba(color) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].map((v, i) => i === 3 ? v / 255 : v);
    }
    const over = (a, b) => a.slice(0, 3).map((v, i) => v * a[3] + b[i] * (1 - a[3]));
    function luminance(color) {
      const [r, g, b] = color.map(v => {
        v /= 255;
        return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    }
    const selectors = ".party-roster__details > strong, .party-roster__status, .party-roster__role, " +
      ".party-roster__mark span, .party-roster__freeze, .party-live__message, .party-live__clock, " +
      ".party-table th, .party-hp, .party-calc-role__info, .party-freeze-status, " +
      ".party-freeze-group li, .party-freeze-group h3, .party-button, .party-tools label";
    return [...document.querySelectorAll(selectors)].filter(el => el.getClientRects().length).flatMap(el => {
      const chain = [];
      for (let n = el; n; n = n.parentElement) chain.unshift(n);
      const bg = chain.reduce((color, n) => over(rgba(getComputedStyle(n).backgroundColor), color), [255, 255, 255]);
      const fg = over(rgba(getComputedStyle(el).color), bg);
      const a = luminance(fg), b = luminance(bg);
      const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      return ratio < 4.5 ? [{ text: el.textContent.trim().slice(0, 30), ratio }] : [];
    });
  });
}

for (const width of [320, 360, 390, 768, 1024, 1440, 1920]) {
  for (const theme of ["dark", "light"]) {
    test(`tool appearance fits ${width}px in ${theme} theme`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await mockTools(page);
      for (const path of ["party", "calculator", "freeze"]) {
        await page.goto(`/${path}.html?party=101`);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const result = page.locator(path === "party" ? "[data-live-players] > li" :
          path === "calculator" ? ".party-table tbody tr" : ".party-freeze-status");
        await expect(result.first()).toBeVisible();
        const geometry = await page.evaluate(() => ({
          pageFits: document.documentElement.scrollWidth <= innerWidth,
          elementsFit: [...document.querySelectorAll(
            ".party-roster__details > strong, .party-roster__mark span, .party-roster__status, .party-freeze-group li"
          )].filter(el => el.getClientRects().length).every(el =>
            el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1),
        }));
        expect(geometry).toEqual({ pageFits: true, elementsFit: true });
        if (width === 390) expect(await lowContrastText(page)).toEqual([]);
        if (path === "party") {
          const mark = page.getByRole("button", { name: "Метка игрока Телохранитель" });
          await expect(mark).toHaveText("Тело");
          await page.mouse.move(0, 0);
          const border = () => mark.evaluate(el => getComputedStyle(el).borderRightColor);
          const normal = await border();
          await mark.hover();
          expect(await border()).toBe(normal);
          await mark.click();
          expect(await border()).toBe(normal);
          const menu = mark.locator("..").getByRole("menu");
          await expect(menu).toBeVisible();
          await menu.getByRole("menuitemradio", { name: "Точный мир" }).press("Escape");
          await expect(mark).toBeFocused();
          const outline = await mark.evaluate(el => getComputedStyle(el).outlineStyle);
          expect(outline).not.toBe("none");
        }
      }
    });
  }
}
