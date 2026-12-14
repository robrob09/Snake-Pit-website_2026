import { createLogSource } from "./live-log-source.js";
import { disclosure, node, playerStatuses, showText } from "./tool-elements.js";

const statuses = {
  pending: "Открываем лог партии…",
  stale: "Показываем последние полученные сообщения.",
  not_found: "Публичный лог партии не найден.",
  unavailable: "Связь с логом прервалась. Продолжаем попытки.",
};

function messageRow(message) {
  const row = node("li");
  row.className = "party-live__message";
  if (message.kind === "turn") row.classList.add("party-live__message--turn");
  else if (message.actor && ["chat", "private_chat"].includes(message.kind)) {
    row.classList.add("party-live__message--chat");
  }
  const clock = node("span", message.clock);
  clock.className = "party-live__clock";
  const body = node("span");
  if (row.classList.contains("party-live__message--chat")) body.append(node("strong", message.actor), " ");
  body.append(message.text);
  row.append(clock, body);
  return row;
}

function rosterItem(player) {
  const item = node("li");
  item.dataset.playerName = player.nickname;
  item.dataset.status = player.status;
  item.dataset.freeze = player.freeze;
  const avatar = node("span", [...player.nickname.trim()][0]?.toLocaleUpperCase("ru") || "·");
  avatar.className = "party-roster__avatar";
  avatar.setAttribute("aria-hidden", "true");
  const label = node("span");
  const frost = { confirmed: "В морозе", possible: "Возможен мороз" }[player.freeze];
  label.append(node("strong", player.nickname), node("small", frost || playerStatuses[player.status] || "Статус уточняется"));
  item.append(avatar, label);
  return item;
}

export function createLiveLog(panel, onParty) {
  const load = createLogSource();
  const find = (selector) => panel.element.querySelector(selector);
  const stream = find("[data-live-scroll]");
  const messages = find("[data-live-messages]");
  const roster = find("[data-live-roster]");
  const players = find("[data-live-players]");
  const playerCount = find("[data-player-count]");
  const showRoster = disclosure(roster.querySelector("button"));
  const jump = find("[data-live-jump]");
  let partyId = "";
  let visible = false;
  let finished = false;
  let missing = false;
  let advanceAfter = 0;
  let displayed = [];
  let revision = "";
  let partyKey = "";
  let rosterKey = "";
  let unread = 0;
  let failures = 0;
  let timer;
  let request;

  function nearEnd() {
    return stream.scrollHeight - stream.scrollTop - stream.clientHeight < 28;
  }

  function syncJump() {
    if (!unread && jump.hidden) return;
    if (nearEnd()) unread = 0;
    jump.hidden = !unread;
    if (unread) jump.textContent = `К новым сообщениям (${unread})`;
  }

  function scrollToEnd() {
    stream.scrollTop = stream.scrollHeight;
    syncJump();
  }

  stream.addEventListener("scroll", syncJump, { passive: true });
  jump.addEventListener("click", () => {
    stream.focus({ preventScroll: true });
    stream.scrollTo({
      top: stream.scrollHeight,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  });

  function clearRequest() {
    clearTimeout(timer);
    request?.abort();
    request = null;
  }

  function render(data) {
    revision = data.revision;
    finished = data.party.is_over && data.party.complete && data.status === "ready";
    if (finished) advanceAfter = Date.now() + 3000;
    const info = JSON.stringify([data.party.id, data.party.street, data.party.state, data.party.is_over, data.party.can_have_boss]);
    if (info !== partyKey) {
      partyKey = info;
      onParty(data.party);
    }

    const key = data.party.is_over ? "" : JSON.stringify(data.players);
    if (rosterKey !== key) {
      roster.hidden = data.party.is_over || !data.players.length;
      players.replaceChildren(...(roster.hidden ? [] : data.players.map(rosterItem)));
      panel.filter.refresh();
      playerCount.textContent = `(${data.players.length})`;
      rosterKey = key;
    }

    if (!data.reset && !data.messages.length) return;
    const follow = stream.hidden ? !data.party.is_over : nearEnd();
    const previousCount = displayed.length;
    const previousPosition = previousCount && !follow ? stream.scrollTop : 0;
    if (data.reset) {
      messages.replaceChildren();
      displayed = [];
    }
    if (data.messages.length) {
      const batch = document.createDocumentFragment();
      for (const message of data.messages) batch.append(messageRow(message));
      messages.append(batch);
      displayed = displayed.concat(data.messages);
    }
    stream.hidden = !data.count;
    if (follow) scrollToEnd();
    else {
      if (data.reset || !previousCount) stream.scrollTop = previousPosition;
      if (previousCount) unread += data.reset ? Math.max(0, data.count - previousCount) : data.messages.length;
      syncJump();
    }
  }

  async function poll() {
    if (!partyId || !visible || document.hidden || request || finished) return;
    const active = new AbortController();
    request = active;
    const watchdog = setTimeout(() => active.abort(), 5000);
    try {
      const data = await load(partyId, displayed, revision, active.signal);
      if (request !== active) return;
      failures = data.status === "unavailable" ? failures + 1 : 0;
      missing = data.status === "not_found";
      const rollsBack = data.status === "stale" && displayed.length && (data.reset || data.count < displayed.length);
      if (data.party && !rollsBack) render(data);
      const status = data.status === "stale" && !displayed.length ? statuses.pending : statuses[data.status];
      const incomplete = data.party?.complete === false && data.party.is_over ? "Загружаем итоговый лог…" : "";
      showText(panel.status, incomplete || status || (displayed.length ? "" : "В логе пока нет сообщений."));
    } catch {
      if (request !== active) return;
      failures += 1;
      showText(panel.status, statuses.unavailable);
    } finally {
      clearTimeout(watchdog);
      if (request === active) {
        request = null;
        if (visible && !finished && !document.hidden) {
          timer = setTimeout(poll, missing ? 6000 : Math.min(12000, 1000 * 2 ** failures));
        }
      }
    }
  }

  function refresh() {
    clearTimeout(timer);
    if (!request) void poll();
  }

  function select(id) {
    if (partyId === id) return;
    clearRequest();
    partyId = id;
    unread = failures = advanceAfter = 0;
    displayed = [];
    revision = rosterKey = partyKey = "";
    missing = finished = false;
    stream.hidden = roster.hidden = jump.hidden = true;
    showRoster(false);
    messages.replaceChildren();
    players.replaceChildren();
    if (id) showText(panel.status, statuses.pending);
    refresh();
  }

  return {
    select,
    setVisible(value) {
      if (value === visible) return;
      visible = value;
      if (!visible || document.hidden) clearRequest();
      else refresh();
    },
    refresh,
    canAdvance: () => missing || failures >= 3 || (finished && Date.now() >= advanceAfter),
  };
}
