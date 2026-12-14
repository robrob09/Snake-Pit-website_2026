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
  row.dataset.event = JSON.stringify([item.party_id, item.nickname]);
  const entry = node("div");
  entry.className = "timeout-row__entry";
  const details = node("div");
  details.append(node("strong", item.nickname));
  const location = node("span");
  location.append(partyLink(item.party_id));
  if (item.street) location.append(` · ${item.street}`);
  details.append(location);
  const stamp = node("time", displayDate(item.occurred_at));
  stamp.dateTime = item.occurred_at;
  entry.append(details, stamp);
  row.append(entry);
  if (item.parties_since_previous !== null) {
    const gap = node("div", gameCount(item.parties_since_previous, filtered));
    gap.className = "timeout-row__gap";
    row.append(gap);
  }
  return row;
}

export function setupTimeoutFeed(panel) {
  const find = (selector) => panel.querySelector(selector);
  const form = find("[data-timeout-form]");
  const input = form.elements.nickname;
  const clear = find("[data-timeout-clear]");
  const status = find("[data-timeout-status]");
  const coverage = find("[data-timeout-coverage]");
  const streak = find("[data-timeout-streak]");
  const list = find("[data-timeout-list]");
  const more = find("[data-timeout-more]");
  const latest = find("[data-timeout-latest]");
  let names = [];
  let cursor = null;
  let viewingArchive = false;
  let visible = false;
  let timer;
  let request;
  let renderedKey = "";

  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    more.removeAttribute("aria-disabled");
    list.removeAttribute("aria-busy");
  }

  function schedule() {
    clearTimeout(timer);
    if (visible && !viewingArchive && !document.hidden) timer = setTimeout(load, 12000);
  }

  async function load(before = null) {
    if (request || !visible || document.hidden) return;
    const active = new AbortController();
    request = active;
    const watchdog = setTimeout(() => active.abort(), 5000);
    if (!renderedKey) {
      showText(status, "Загрузка тайм-аутов…");
      list.setAttribute("aria-busy", "true");
    }
    if (before) more.setAttribute("aria-disabled", "true");
    try {
      const query = new URLSearchParams();
      query.set("limit", "12");
      for (const name of names) query.append("nickname", name);
      if (before) query.set("before", before);
      const response = await fetch(`${apiBase}/api/v1/player-timeouts?${query}`, {
        signal: active.signal, cache: "no-store",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (request !== active) return;
      const makeRow = (item) => timeoutRow(item, names.length > 0);
      if (before) {
        const rows = data.items.map(makeRow);
        const previousEnd = list.scrollHeight;
        list.append(...rows);
        viewingArchive = true;
        if (rows.length) {
          if (document.activeElement === more) rows[0].querySelector("a").focus({ preventScroll: true });
          list.scrollTo({
            top: previousEnd,
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
          });
        }
      } else {
        const key = JSON.stringify(data.items);
        if (key !== renderedKey) {
          const focused = document.activeElement?.closest(".timeout-row")?.dataset.event;
          const rows = data.items.map(makeRow);
          list.replaceChildren(...rows);
          if (!renderedKey) list.scrollTop = 0;
          renderedKey = key;
          if (focused) rows.find((row) => row.dataset.event === focused)?.querySelector("a").focus({ preventScroll: true });
        }
        showText(streak, data.parties_since_latest !== null
          ? `После последнего выхода · ${gameCount(data.parties_since_latest, names.length > 0)}`
          : "");
      }
      showText(status, list.children.length ? "" : names.length ? "По этим никам тайм-ауты не найдены." : "Тайм-ауты пока не найдены.");
      const checked = data.archive_through && dateLabel(new Date(`${data.archive_through}T12:00:00+03:00`));
      showText(coverage, checked
        ? `История за последний год, время московское. Архив сверён по ${checked} года. Серии рассчитаны по обработанным логам.`
        : "История за последний год, время московское. Серии рассчитаны по обработанным логам.");
      cursor = data.next_cursor;
      more.hidden = !cursor;
      latest.hidden = !viewingArchive;
    } catch {
      if (request === active) {
        if (!renderedKey) list.replaceChildren();
        showText(status, "Тайм-ауты временно не загрузились. Попробуйте ещё раз.");
      }
    } finally {
      clearTimeout(watchdog);
      if (request === active) {
        request = null;
        list.removeAttribute("aria-busy");
        more.removeAttribute("aria-disabled");
        schedule();
      }
    }
  }

  function restart() {
    cancel();
    cursor = null;
    viewingArchive = false;
    renderedKey = "";
    streak.hidden = more.hidden = latest.hidden = true;
    clear.hidden = !names.length;
    void load();
  }

  input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const submitted = [...new Set(input.value.split(/[,;]+/).map((name) => name.trim()).filter(Boolean))];
    if (submitted.length > 20 || submitted.some((name) => name.length > 160)) {
      input.setAttribute("aria-invalid", "true");
      showText(status, "Укажите до 20 ников длиной до 160 символов каждый.");
      input.focus({ preventScroll: true });
      return;
    }
    names = submitted;
    restart();
  });
  clear.addEventListener("click", () => {
    input.value = "";
    input.removeAttribute("aria-invalid");
    input.focus({ preventScroll: true });
    names = [];
    restart();
  });
  latest.addEventListener("click", () => {
    input.focus({ preventScroll: true });
    restart();
  });
  more.addEventListener("click", () => {
    if (!cursor || more.getAttribute("aria-disabled") === "true") return;
    cancel();
    void load(cursor);
  });
  return {
    setVisible(value) {
      visible = value;
      if (!visible || document.hidden) cancel();
      else if (!viewingArchive) void load();
    },
    refresh() {
      if (!viewingArchive) void load();
    },
  };
}
