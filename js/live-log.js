import { createLogSource } from "./live-log-source.js";
import { disclosure, isTwilight, node, playerRoles, playerStatuses, showText } from "./tool-elements.js";

const statuses = {
  pending: "Открываем лог партии…",
  stale: "Показываем последние полученные сообщения.",
  not_found: "Публичный лог партии не найден.",
  unavailable: "Связь с логом прервалась. Продолжаем попытки.",
};

const chatKinds = new Set(["chat", "private_chat"]);
const moveKinds = new Set([
  "vote", "day_hit", "freeze", "freeze_failed", "thaw", "night_hit", "attack",
  "check", "heal", "guard", "lawyer", "hooligan", "whisper", "death", "jail", "automatic_jail", "timeout", "exit",
]);
const amountKinds = new Set(["day_hit", "night_hit", "heal"]);

function appendHighlighted(body, text, ranges) {
  let cursor = 0;
  for (const [start, length] of ranges) {
    body.append(text.slice(cursor, start), node("strong", text.slice(start, start + length)));
    cursor = start + length;
  }
  body.append(text.slice(cursor));
}

function chatHighlights(text) {
  return [...text.matchAll(/\b(?:to|private|phone|whisper)\s*\[([^\]\n]+)\]/giu)]
    .map((match) => [match.index + match[0].indexOf("[") + 1, match[1].length]);
}

function moveHighlights({ text, kind, actor, target }) {
  const ranges = [];
  let cursor = 0;
  for (const name of [actor, target]) {
    if (!name) continue;
    const position = text.toLowerCase().indexOf(name.toLowerCase(), cursor);
    if (position < 0) continue;
    ranges.push([position, name.length]);
    cursor = position + name.length;
  }
  if (amountKinds.has(kind)) {
    const amount = /\s([−–+-]?\d+)\.?$/u.exec(text);
    if (amount && amount.index + 1 >= cursor) ranges.push([amount.index + 1, amount[1].length]);
  }
  return ranges;
}

function messageRow(message) {
  const row = node("li");
  row.className = "party-live__message";
  if (message.kind === "turn") row.classList.add("party-live__message--turn");
  else if (message.actor && chatKinds.has(message.kind)) {
    row.classList.add("party-live__message--chat");
  }
  const clock = node("span", message.clock);
  clock.className = "party-live__clock";
  const body = node("span");
  if (row.classList.contains("party-live__message--chat")) {
    body.append(node("strong", message.actor), " ");
    appendHighlighted(body, message.text, chatHighlights(message.text));
  } else if (moveKinds.has(message.kind)) {
    appendHighlighted(body, message.text, moveHighlights(message));
  } else {
    body.textContent = message.text;
  }
  row.append(clock, body);
  return row;
}

function rosterItem(player, twilight, finished) {
  const item = node("li");
  item.dataset.playerName = player.nickname;
  item.dataset.status = player.status;
  item.dataset.freeze = player.freeze;
  const avatar = node("span", [...player.nickname.trim()][0]?.toLocaleUpperCase("ru") || "·");
  avatar.className = "party-roster__avatar";
  avatar.setAttribute("aria-hidden", "true");
  const label = node("div");
  label.className = "party-roster__details";
  label.append(node("strong", player.nickname));
  const active = ["alive", "pending_jail"].includes(player.status);
  if (twilight && active) {
    const lives = node("div");
    lives.className = "party-roster__lives";
    lives.append(node("b", player.hp ?? "—"), node("span", "Дневные жизни"));
    label.append(lives);
  }
  const state = node("small", playerStatuses[player.status] || "Статус уточняется");
  state.className = "party-roster__status";
  label.append(state);
  if (playerRoles[player.role]) {
    const role = node("span", playerRoles[player.role]);
    role.className = "party-roster__role";
    label.append(role);
  }
  const frost = {
    confirmed: active && !finished ? "В морозе" : "Был в морозе",
    possible: active ? "Возможен мороз" : "Мог быть в морозе",
  }[player.freeze];
  if (frost) {
    const badge = node("span", frost);
    badge.className = "party-roster__freeze";
    label.append(badge);
  }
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
  const livesOption = find("[data-lives-option]");
  const freezeOption = find("[data-freeze-option]");
  const showLives = find("[data-show-lives]");
  const showFreeze = find("[data-show-freeze]");
  const livesStatus = find("[data-live-lives-status]");
  disclosure(roster.querySelector(".party-roster__toggle"));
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
  let unmatchedDamage = false;

  function applyRosterOptions() {
    const livesVisible = !livesOption.hidden && showLives.checked;
    roster.toggleAttribute("data-hide-lives", !livesVisible);
    roster.toggleAttribute("data-hide-freeze", freezeOption.hidden || !showFreeze.checked);
    showText(livesStatus, livesVisible && unmatchedDamage ? "В логе есть удары, которые не удалось сопоставить с игроками." : "");
  }

  showLives.addEventListener("change", applyRosterOptions);
  showFreeze.addEventListener("change", applyRosterOptions);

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

    const twilight = isTwilight(data.party);
    const hasBoss = data.party.can_have_boss ?? data.players.some(({ freeze }) => ["confirmed", "possible"].includes(freeze));
    const key = JSON.stringify([twilight, hasBoss, data.party.is_over, data.unmatched_damage, data.players]);
    if (rosterKey !== key) {
      roster.hidden = !data.players.length;
      livesOption.hidden = !twilight;
      freezeOption.hidden = !hasBoss;
      unmatchedDamage = data.unmatched_damage;
      players.replaceChildren(...data.players.map((player) => rosterItem(player, twilight, data.party.is_over)));
      panel.filter.refresh();
      playerCount.textContent = `(${data.players.length})`;
      applyRosterOptions();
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
