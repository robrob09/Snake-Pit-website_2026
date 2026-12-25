import { setupFilters } from "./timeout-filters.js";
import { nameKey } from "./nicknames.js";
import { apiBase, node, partyLink, showText } from "./tool-elements.js";

const plural = new Intl.PluralRules("ru-RU");
const words = { one: "партия", few: "партии", many: "партий", other: "партии" };

// Monochrome street marks stay legible in both themes and on emoji keyboards.
const streets = new Map([
  ["улица крещения", "M10 2h4v5h6v4h-6v11h-4V11H4V7h6z"],
  ["улица ожидания", "M6 2a4 4 0 0 0-5 5l5-5m12 0a4 4 0 0 1 5 5l-5-5M12 4a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 2a7 7 0 1 1 0 14 7 7 0 0 1 0-14m-1 1v7l5 3 1-2-4-2V7z"],
  ["сумеречный переулок", "M2 4h19l2 1v5H12l-1 4H8l-2 6H1l3-10H1V6h1zm6 6-.6 2.5H10l.5-2.5z"],
  ["улица правосудия", "M11 2h2v2h8v2h-1l4 9a5 5 0 0 1-10 0l4-9h-5v14h5v2H6v-2h5V6H6l4 9a5 5 0 0 1-10 0l4-9H3V4h8zm-6 6-3 7h6zm14 0-3 7h6z"],
  ["улица восходящего солнца", "M12 0l3 4 5-1v5l4 4-4 3v6l-5-1-3 4-3-4-5 1v-6l-4-3 4-4V3l5 1zm0 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12m0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8"],
  ["vip-клуб", "M1 6l6 5 5-8 5 8 6-5-3 12H4zm3 14h16v2H4z"],
]);

function streetIcon(street) {
  const shape = streets.get(street?.toLocaleLowerCase("ru"));
  const icon = node("span");
  if (shape) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", shape);
    path.setAttribute("fill-rule", "evenodd");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.append(path);
    icon.append(svg);
  } else {
    icon.textContent = "•";
  }
  icon.className = "timeout-street";
  icon.setAttribute("role", "img");
  icon.setAttribute("aria-label", street);
  icon.tabIndex = 0;
  const tooltip = node("span", street);
  tooltip.className = "timeout-tooltip";
  tooltip.setAttribute("aria-hidden", "true");
  icon.append(tooltip);
  icon.addEventListener("pointerleave", () => icon.classList.remove("dismissed"));
  icon.addEventListener("blur", () => icon.classList.remove("dismissed"));
  return icon;
}

function setGap(element, count, filtered) {
  element.hidden = !Number.isInteger(count);
  element.replaceChildren();
  if (count > 0) {
    const caption = node("span");
    const description = filtered ? "без тайм-аутов по этим никам" : "без тайм-аутов";
    caption.append(node("b", count.toLocaleString("ru-RU")), ` ${words[plural.select(count)]} ${description}`);
    element.append(caption);
  }
}

function timeoutRow(item, filtered) {
  const row = node("li");
  row.className = "timeout-row";
  row.dataset.event = item.party_id;
  const entry = node("div");
  entry.className = "timeout-row__entry";
  if (item.street) entry.append(streetIcon(item.street));
  entry.append(partyLink(item.party_id));
  const players = node("ul");
  players.className = "timeout-row__players";
  const gap = node("div");
  gap.className = "timeout-row__gap";
  entry.append(players);
  row.append(entry, gap);
  updateTimeoutRow(row, item, filtered);
  return row;
}

function updateTimeoutRow(row, group, filtered) {
  const players = row.querySelector(".timeout-row__players");
  const names = [...group.players.values()].map(({ nickname }) => {
    const item = node("li");
    item.append(node("strong", nickname));
    return item;
  });
  players.replaceChildren(...names);
  setGap(row.querySelector(".timeout-row__gap"), group.parties_since_previous, filtered);
}

const panel = document.querySelector("#player-timeouts");
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    panel.querySelectorAll(".timeout-street:is(:hover, :focus)").forEach((icon) => icon.classList.add("dismissed"));
  }
});
const find = (selector) => panel.querySelector(selector);
const input = find("#timeout-nicknames");
const status = find("[data-timeout-status]");
const coverage = find("[data-timeout-coverage]");
const streak = find("[data-timeout-streak]");
const list = find("[data-timeout-list]");
const more = find("[data-timeout-more]");
const latest = find("[data-timeout-latest]");
const retry = find("[data-timeout-retry]");
let names = [];
let aliases = [];
let cursor = null;
let viewingArchive = false;
let timer;
let request;
let renderedKey = "";
let retryBefore = null;
let interruptedBefore = null;
const groups = new Map();

function cancel() {
  clearTimeout(timer);
  request?.controller.abort();
  request = null;
  list.removeAttribute("aria-busy");
  more.removeAttribute("aria-disabled");
  retry.removeAttribute("aria-disabled");
}

function renderPage(data, before) {
  if (!Array.isArray(data.items) || (before && data.next_cursor === before)) {
    throw new Error("Invalid timeout page");
  }
  const rows = [];
  const key = before ? "" : JSON.stringify(data.items);
  if (before || key !== renderedKey) {
    if (!before) groups.clear();
    const updated = new Set();
    for (const item of data.items) {
      let group = groups.get(item.party_id);
      if (!group) {
        group = { ...item, players: new Map(), row: null };
        groups.set(item.party_id, group);
      }
      // Older API deployments paginate individual players. Merge their rows
      // into the same group even when a party straddles the page boundary.
      for (const player of item.players || [item]) {
        const key = nameKey(player.nickname);
        if (group.players.has(key)) continue;
        group.players.set(key, player);
        if (!item.players) group.parties_since_previous = item.parties_since_previous;
        updated.add(group);
      }
    }
    for (const group of updated) {
      if (group.row) updateTimeoutRow(group.row, group, names.length > 0);
      else {
        group.row = timeoutRow(group, names.length > 0);
        rows.push(group.row);
      }
    }
  }
  if (before) {
    viewingArchive = true;
    const moveFocus = [more, retry].includes(document.activeElement);
    list.append(...rows);
    if (moveFocus) (rows[0]?.querySelector("a") || latest).focus({ preventScroll: true });
  } else {
    if (key !== renderedKey) {
      const focused = document.activeElement?.closest(".timeout-row")?.dataset.event;
      list.replaceChildren(...rows);
      renderedKey = key;
      if (focused) rows.find((row) => row.dataset.event === focused)?.querySelector("a").focus({ preventScroll: true });
    }
    setGap(streak, data.items.length ? data.parties_since_latest : null, names.length > 0);
  }
  const progress = data.sync_failed ? "Часть логов недоступна. Повторяем проверку." :
    data.syncing ? "Сверяем архив партий…" : "";
  showText(coverage, ["Счётчик учитывает завершённые партии на всех улицах за последний год.", progress].filter(Boolean).join(" "));
  showText(status, list.children.length || data.syncing || data.sync_failed ? "" :
    aliases.length ? "В партиях с вашим участием подходящих тайм-аутов не найдено." : names.length ? "По этим никам тайм-ауты не найдены." : "Тайм-ауты пока не найдены.");
  cursor = data.next_cursor;
  more.hidden = !cursor;
  latest.hidden = !viewingArchive;
  retry.hidden = true;
  retryBefore = null;
}

async function load(before = null) {
  if (request || document.hidden) return;
  clearTimeout(timer);
  const active = { controller: new AbortController(), before };
  request = active;
  const watchdog = setTimeout(() => active.controller.abort(), 8000);
  list.setAttribute("aria-busy", "true");
  if (!renderedKey) showText(status, "Загрузка тайм-аутов…");
  if (before) more.setAttribute("aria-disabled", "true");
  retry.setAttribute("aria-disabled", "true");
  try {
    const query = new URLSearchParams({ limit: "10", group: "party" });
    for (const name of names) query.append("nickname", name);
    if (before) query.set("before", before);
    const response = await fetch(`${apiBase}/api/v1/player-timeouts?${query}`, {
      signal: active.controller.signal, cache: "no-store", credentials: "omit",
      ...(aliases.length > 0 && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(aliases),
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (request === active) renderPage(data, before);
  } catch {
    if (request !== active) return;
    showText(status, before ? "Не удалось загрузить следующую часть истории." :
      renderedKey ? "Не удалось обновить историю. Показываем предыдущие данные." :
        "Тайм-ауты временно не загрузились.");
    retryBefore = before;
    retry.hidden = false;
    more.hidden = true;
  } finally {
    clearTimeout(watchdog);
    if (request === active) {
      cancel();
      // Leave already loaded history in place while the reader is paging back.
      if (!viewingArchive && !before && !document.hidden) timer = setTimeout(load, 12000);
    }
  }
}

let releaseScroll;

function restart() {
  releaseScroll?.();
  cancel();
  cursor = retryBefore = interruptedBefore = null;
  viewingArchive = false;
  renderedKey = "";
  groups.clear();
  list.replaceChildren();
  streak.hidden = more.hidden = latest.hidden = retry.hidden = coverage.hidden = true;
  void load();
}

setupFilters(panel, (submitted, participants) => {
  names = submitted;
  aliases = participants;
  restart();
});
latest.addEventListener("click", () => {
  input.focus({ preventScroll: true });
  if (!window.scrollY || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    window.scrollTo({ top: 0, behavior: "instant" });
    restart();
    return;
  }
  // Keep the list at full height until the browser has finished scrolling.
  releaseScroll?.();
  let idle;
  function release() {
    clearTimeout(idle);
    document.removeEventListener("scroll", watchScroll);
    document.removeEventListener("scrollend", finish);
    releaseScroll = null;
  }
  function finish() {
    release();
    if (window.scrollY <= 1) restart();
  }
  function watchScroll() {
    clearTimeout(idle);
    idle = setTimeout(finish, 200);
  }
  releaseScroll = release;
  document.addEventListener("scroll", watchScroll);
  document.addEventListener("scrollend", finish);
  watchScroll();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
more.addEventListener("click", () => {
  if (!cursor || more.getAttribute("aria-disabled") === "true") return;
  cancel();
  void load(cursor);
});
retry.addEventListener("click", () => void load(retryBefore));

function pause() {
  releaseScroll?.();
  if (request?.before) interruptedBefore = request.before;
  cancel();
}

function resume() {
  if (document.hidden || request) return;
  if (interruptedBefore) {
    const before = interruptedBefore;
    interruptedBefore = null;
    void load(before);
  } else if (!viewingArchive && !retryBefore) {
    void load();
  }
}

document.addEventListener("visibilitychange", () => document.hidden ? pause() : resume());
window.addEventListener("pagehide", pause);
window.addEventListener("pageshow", (event) => { if (event.persisted) resume(); });
window.addEventListener("online", resume);
resume();
