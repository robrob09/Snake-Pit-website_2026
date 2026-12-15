import { nameKey, nicknames } from "./nicknames.js";
import { apiBase, node, partyLink, showText } from "./tool-elements.js";

const dates = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow", dateStyle: "short" });
const time = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", timeStyle: "short" });
const fullDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "long" });
const plural = new Intl.PluralRules("ru-RU");
const words = { one: "партия", few: "партии", many: "партий", other: "партии" };

function dateLabel(date) {
  return fullDate.format(date).replace(/\s+г\.$/u, "");
}

function displayDate(value) {
  const date = new Date(value);
  const now = Date.now();
  const day = dates.format(date);
  const label = day === dates.format(now) ? "Сегодня" :
    day === dates.format(now - 86400000) ? "Вчера" : dateLabel(date);
  return `${label} · ${time.format(date)}`;
}

function gameCount(count, filtered) {
  return `${count.toLocaleString("ru-RU")} ${words[plural.select(count)]} ${filtered ? "без тайм-аутов по этим никам" : "без тайм-аутов"}`;
}

function timeoutRow(item, filtered) {
  const row = node("li");
  row.className = "timeout-row";
  row.dataset.event = item.party_id;
  const entry = node("div");
  entry.className = "timeout-row__entry";
  const location = node("span");
  location.append(partyLink(item.party_id));
  if (item.street) location.append(` · ${item.street}`);
  const stamp = node("time", displayDate(item.occurred_at));
  stamp.dateTime = item.occurred_at;
  entry.append(location, stamp);
  const players = node("ul");
  players.className = "timeout-row__players";
  const gap = node("div");
  gap.className = "timeout-row__gap";
  row.append(entry, players, gap);
  updateTimeoutRow(row, item, filtered);
  return row;
}

function updateTimeoutRow(row, group, filtered) {
  const players = row.querySelector(".timeout-row__players");
  const names = [...group.players.values()].map(({ nickname, occurred_at }) => {
    const item = node("li");
    item.append(node("strong", nickname));
    if (occurred_at !== group.occurred_at) {
      const stamp = node("time", displayDate(occurred_at));
      stamp.dateTime = occurred_at;
      item.append(stamp);
    }
    return item;
  });
  players.replaceChildren(...names);
  showText(row.querySelector(".timeout-row__gap"),
    Number.isInteger(group.parties_since_previous) ? gameCount(group.parties_since_previous, filtered) : "");
}

const panel = document.querySelector("#player-timeouts");
const find = (selector) => panel.querySelector(selector);
const form = find("[data-timeout-form]");
const input = form.elements.nickname;
const clear = find("[data-timeout-clear]");
const validation = find("[data-timeout-error]");
const status = find("[data-timeout-status]");
const coverage = find("[data-timeout-coverage]");
const streak = find("[data-timeout-streak]");
const list = find("[data-timeout-list]");
const more = find("[data-timeout-more]");
const latest = find("[data-timeout-latest]");
const retry = find("[data-timeout-retry]");
let names = [];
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
  const key = before ? "" : JSON.stringify([dates.format(Date.now()), data.items]);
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
    showText(streak, Number.isInteger(data.parties_since_latest)
      ? `После последнего выхода · ${gameCount(data.parties_since_latest, names.length > 0)}`
      : "");
  }
  const checked = data.archive_through && dateLabel(new Date(`${data.archive_through}T12:00:00+03:00`));
  const progress = data.sync_failed ? "Часть логов недоступна. Повторяем проверку." :
    data.syncing ? "Сверяем архив партий…" : checked ? `Архив сверён по ${checked} года.` : "";
  showText(coverage, `История за последний год. ${progress} Серии рассчитаны по обработанным логам.`);
  showText(status, list.children.length || data.syncing || data.sync_failed ? "" :
    names.length ? "По этим никам тайм-ауты не найдены." : "Тайм-ауты пока не найдены.");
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
      signal: active.controller.signal, cache: "no-store",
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

function restart() {
  cancel();
  cursor = retryBefore = interruptedBefore = null;
  viewingArchive = false;
  renderedKey = "";
  groups.clear();
  list.replaceChildren();
  streak.hidden = more.hidden = latest.hidden = retry.hidden = coverage.hidden = true;
  clear.hidden = !names.length;
  void load();
}

function clearError() {
  input.removeAttribute("aria-invalid");
  showText(validation, "");
}

input.addEventListener("input", clearError);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const submitted = nicknames(input.value);
  if (submitted.length > 20 || submitted.some((name) => [...name].length > 160)) {
    input.setAttribute("aria-invalid", "true");
    showText(validation, "Укажите до 20 ников длиной до 160 символов каждый.");
    input.focus({ preventScroll: true });
    return;
  }
  clearError();
  names = submitted;
  restart();
});
clear.addEventListener("click", () => {
  input.value = "";
  clearError();
  input.focus({ preventScroll: true });
  names = [];
  restart();
});
latest.addEventListener("click", () => {
  input.focus({ preventScroll: true });
  restart();
  window.scrollTo({ top: 0, behavior: "instant" });
});
more.addEventListener("click", () => {
  if (!cursor || more.getAttribute("aria-disabled") === "true") return;
  cancel();
  void load(cursor);
});
retry.addEventListener("click", () => void load(retryBefore));

function pause() {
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
