import { apiBase, node, playerStatuses, renderPartyContext, showText } from "./tool-elements.js";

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

export function createLiveLog(panel) {
  const find = (selector) => panel.element.querySelector(selector);
  const stream = find("[data-live-scroll]");
  const messages = find("[data-live-messages]");
  const roster = find("[data-live-roster]");
  const players = find("[data-live-players]");
  const jump = find("[data-live-jump]");
  let partyId = "";
  let visible = false;
  let finished = false;
  let count = 0;
  let revision = "";
  let rosterKey = "";
  let unread = 0;
  let failures = 0;
  let timer;
  let request;

  function nearEnd() {
    return stream.scrollHeight - stream.scrollTop - stream.clientHeight < 28;
  }

  function syncJump() {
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
    scrollToEnd();
  });

  function clearRequest() {
    clearTimeout(timer);
    request?.abort();
    request = null;
  }

  function render(data) {
    renderPartyContext(panel.context, data.party);
    const key = JSON.stringify(data.players);
    if (rosterKey !== key) {
      players.replaceChildren(...data.players.map(rosterItem));
      roster.hidden = !data.players.length;
      rosterKey = key;
    }

    const follow = stream.hidden || nearEnd();
    const previousPosition = stream.scrollTop;
    if (data.reset) messages.replaceChildren();
    if (data.messages.length) {
      const batch = document.createDocumentFragment();
      for (const message of data.messages) batch.append(messageRow(message));
      messages.append(batch);
    }
    stream.hidden = !data.count;
    if (follow) scrollToEnd();
    else {
      if (data.reset) stream.scrollTop = previousPosition;
      unread += data.reset ? Math.max(0, data.count - count) : data.messages.length;
      syncJump();
    }
    count = data.count;
    revision = data.revision;
    finished = data.party.is_over && data.party.complete && data.status === "ready";
  }

  async function poll() {
    if (!partyId || !visible || document.hidden || request || finished) return;
    const active = new AbortController();
    request = active;
    const watchdog = setTimeout(() => active.abort(), 5000);
    try {
      const query = revision ? `?after=${count}&revision=${revision}` : "";
      const response = await fetch(`${apiBase}/api/v1/parties/${partyId}/log${query}`, {
        signal: active.signal, cache: "no-store",
      });
      if (!response.ok && ![404, 503].includes(response.status)) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (request !== active) return;
      failures = data.status === "unavailable" ? failures + 1 : 0;
      if (data.party) render(data);
      showText(panel.status, statuses[data.status] || (count ? "" : "В логе пока нет сообщений."));
      if (data.status === "not_found") finished = true;
    } catch {
      if (request !== active) return;
      failures += 1;
      showText(panel.status, statuses.unavailable);
    } finally {
      clearTimeout(watchdog);
      if (request === active) {
        request = null;
        if (visible && !finished && !document.hidden) timer = setTimeout(poll, Math.min(12000, 1000 * 2 ** failures));
      }
    }
  }

  function refresh() {
    clearTimeout(timer);
    if (!request) void poll();
  }

  function select(id, catalogueStatus, connection) {
    if (!id) {
      const message = catalogueStatus === "ready" ? "Сейчас открытых партий нет." : "Загрузка списка партий…";
      showText(panel.status, connection || message);
    }
    if (partyId === id) return;
    clearRequest();
    partyId = id;
    count = unread = failures = 0;
    revision = rosterKey = "";
    finished = false;
    stream.hidden = roster.hidden = jump.hidden = true;
    messages.replaceChildren();
    players.replaceChildren();
    renderPartyContext(panel.context, id ? { id } : null);
    if (id) showText(panel.status, statuses.pending);
    refresh();
  }

  return {
    select,
    setVisible(value) {
      visible = value;
      if (!visible || document.hidden) clearRequest();
      else refresh();
    },
    refresh() {
      if (finished && !count) finished = false;
      refresh();
    },
  };
}
