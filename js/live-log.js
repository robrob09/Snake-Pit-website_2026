import { createLogSource } from "./live-log-source.js";
import { disclosure, isTwilight, node, playerRoles, playerStatuses, showText } from "./tool-elements.js";
import { nameKey } from "./nicknames.js";
import { availableMarks, changeMark, createMarkControl, marks, markStorageKey, playerFaction, readMarks, reconcileChildren } from "./player-marks.js";

const statuses = {
  pending: "Открываем лог партии…",
  stale: "Показываем последние полученные сообщения.",
  not_found: "Публичный лог партии не найден.",
  unavailable: "Связь с логом прервалась. Продолжаем попытки.",
};

const chatKinds = new Set(["chat", "private_chat"]);
const activeStatuses = new Set(["alive", "pending_jail"]);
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
  if (message.important) row.classList.add("party-live__message--important");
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

const rosterUpdates = new WeakMap();
const rosterMovements = new WeakMap();

function reorderRoster(container, next, previousPositions) {
  const focused = container.contains(document.activeElement) ? document.activeElement : null;
  for (const card of container.children) rosterMovements.get(card)?.cancel();
  reconcileChildren(container, next);
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  if (!previousPositions || matchMedia("(prefers-reduced-motion: reduce)").matches || container.querySelector(":popover-open")) return;
  for (const card of next) {
    const before = previousPositions.get(card);
    if (!before || !card.getClientRects().length) continue;
    const after = card.getBoundingClientRect();
    const x = before.left - after.left;
    const y = before.top - after.top;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    const animation = card.animate([
      { transform: `translate(${x}px, ${y}px)` }, { transform: "none" },
    ], { duration: 180, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
    rosterMovements.set(card, animation);
  }
}

function rosterItem(player, setMark) {
  const item = node("li");
  let currentPlayer = player;
  const label = node("div");
  label.className = "party-roster__details";
  const name = node("strong");
  label.append(name);
  const meta = node("div");
  meta.className = "party-roster__meta";
  const lives = node("div");
  lives.className = "party-roster__lives";
  lives.title = "Жизни";
  const hp = node("b");
  lives.append(node("span", "♥"), hp);
  const state = node("small");
  state.className = "party-roster__status";
  meta.append(lives, state);
  label.append(meta);
  const revealed = node("span");
  revealed.className = "party-roster__role";
  const markLabel = node("span");
  markLabel.className = "party-roster__personal-mark";
  const badge = node("span");
  badge.className = "party-roster__freeze";
  const tags = node("div");
  tags.className = "party-roster__tags";
  tags.append(revealed, markLabel, badge);
  label.append(tags);
  const role = createMarkControl(player.nickname, player.role, "",
    (value) => setMark(currentPlayer.nickname, value), (value) => {
    item.dataset.faction = playerFaction(currentPlayer.role, value);
    markLabel.textContent = value ? `Метка: ${marks[value][0]}` : "";
    markLabel.hidden = !value;
  });
  item.append(role.element, label);
  rosterUpdates.set(item, (next, twilight, finished, mark, allowed) => {
    currentPlayer = next;
    item.dataset.playerName = next.nickname;
    item.dataset.status = next.status;
    item.dataset.freeze = next.freeze;
    const active = activeStatuses.has(next.status);
    item.toggleAttribute("data-unique-freeze", next.unique_freeze === true && next.freeze === "confirmed" && !finished && active);
    name.textContent = next.nickname;
    name.title = next.nickname;
    lives.hidden = !twilight || !active;
    lives.setAttribute("aria-label", `Жизни: ${next.hp ?? "неизвестно"}`);
    hp.textContent = next.hp ?? "—";
    state.textContent = playerStatuses[next.status] || "Статус уточняется";
    showText(revealed, playerRoles[next.role] || "");
    showText(badge, {
      confirmed: active && !finished ? "В морозе" : "Был в морозе",
      possible: active ? "Возможен мороз" : "Мог быть в морозе",
    }[next.freeze] || "");
    role.update(next.nickname, next.role, mark, allowed);
  });
  return item;
}

export function createLiveLog(panel, onParty, onFirstMessages) {
  const load = createLogSource();
  const find = (selector) => panel.element.querySelector(selector);
  const stream = find("[data-live-scroll]");
  const importantOnly = find("[data-important-only]");
  const emptyFilter = find("[data-no-important]");
  const messages = find("[data-live-messages]");
  const roster = find("[data-live-roster]");
  const players = find("[data-live-players]");
  const playerCount = find("[data-player-count]");
  const livesOption = find("[data-lives-option]");
  const freezeOption = find("[data-freeze-option]");
  const showLives = find("[data-show-lives]");
  const showFreeze = find("[data-show-freeze]");
  const livesStatus = find("[data-live-lives-status]");
  const rosterOptions = find("[data-roster-options]");
  disclosure(roster.querySelector(".party-roster__toggle"), (expanded) => {
    rosterOptions.hidden = !expanded;
  });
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
  let importantCount = 0;
  let failures = 0;
  let timer;
  let request;
  let filterAnimation;
  let pageHeightReserve = false;

  function releasePageReserve() {
    if (!pageHeightReserve || filterAnimation) return;
    if (!importantOnly.checked || !window.scrollY) {
      document.body.style.removeProperty("min-height");
      pageHeightReserve = false;
    }
  }

  window.addEventListener("scroll", releasePageReserve, { passive: true });
  window.addEventListener("resize", releasePageReserve);
  let unmatchedDamage = false;
  let lastRoster = null;
  let playerMarks = Object.create(null);
  const markCache = new Map();

  function setMark(nickname, value) {
    playerMarks = changeMark(partyId, nameKey(nickname), value, playerMarks);
    markCache.set(partyId, playerMarks);
  }

  window.addEventListener("storage", (event) => {
    for (const id of markCache.keys()) {
      if (event.key === markStorageKey(id)) markCache.delete(id);
    }
    if (!partyId || event.key !== markStorageKey(partyId)) return;
    playerMarks = readMarks(partyId);
    markCache.set(partyId, playerMarks);
    rosterKey = "";
    if (lastRoster) renderRoster(lastRoster);
  });

  function applyRosterOptions() {
    const livesVisible = !livesOption.hidden && showLives.checked;
    roster.toggleAttribute("data-hide-lives", !livesVisible);
    roster.toggleAttribute("data-hide-freeze", freezeOption.hidden || !showFreeze.checked);
    showText(livesStatus, livesVisible && unmatchedDamage ? "В логе есть удары, которые не удалось сопоставить с игроками." : "");
  }

  showLives.addEventListener("change", applyRosterOptions);
  showFreeze.addEventListener("change", applyRosterOptions);

  // The layout lab can opt into document scrolling. The regular site keeps
  // the existing bounded stream and its scroll position.
  const pageScroll = () => document.documentElement.dataset.logScroll === "page";

  function nearEnd() {
    if (pageScroll()) {
      const bottom = stream.getBoundingClientRect().bottom;
      return bottom > 0 && (Math.abs(innerHeight - bottom) < 48 ||
        (window.scrollY === 0 && bottom <= innerHeight));
    }
    return stream.scrollHeight - stream.scrollTop - stream.clientHeight < 28;
  }

  function syncJump() {
    if (!unread && jump.hidden) return;
    if (nearEnd()) unread = 0;
    jump.hidden = !unread;
    if (unread) jump.textContent = `К новым сообщениям (${unread})`;
  }

  function scrollToEnd() {
    if (pageScroll()) {
      const bounds = stream.getBoundingClientRect();
      if (bounds.top < 0 || bounds.bottom > innerHeight) {
        stream.scrollIntoView({ block: "end", behavior: "instant" });
      }
    } else stream.scrollTop = stream.scrollHeight;
    syncJump();
  }

  function syncFilter() {
    messages.toggleAttribute("data-filtered", importantOnly.checked);
    emptyFilter.hidden = !importantOnly.checked || !displayed.length || importantCount > 0;
  }

  importantOnly.addEventListener("change", () => {
    const previousPagePosition = pageScroll() ? window.scrollY : null;
    // A shorter page can clamp scrollY to zero and move the checkbox on screen.
    // Keep just enough space below the footer until normal scrolling fits again.
    if (window.scrollY) {
      document.body.style.minHeight = `${window.scrollY + window.innerHeight}px`;
      pageHeightReserve = true;
    }
    // Measure the current visual height before cancelling a previous toggle.
    const from = stream.getBoundingClientRect().height;
    filterAnimation?.cancel();
    filterAnimation = null;
    syncFilter();
    const to = stream.getBoundingClientRect().height;
    if (!pageScroll() && from && to && Math.abs(from - to) > 1 &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const animation = stream.animate(
        [{ height: `${from}px` }, { height: `${to}px` }],
        { duration: 260, easing: "cubic-bezier(0.35, 0.05, 0.32, 1)" }
      );
      filterAnimation = animation;
      animation.onfinish = animation.oncancel = () => {
        if (filterAnimation === animation) {
          filterAnimation = null;
          releasePageReserve();
        }
      };
    }
    releasePageReserve();
    if (previousPagePosition === null) scrollToEnd();
    else window.scrollTo({ top: previousPagePosition, behavior: "instant" });
  });

  stream.addEventListener("scroll", syncJump, { passive: true });
  window.addEventListener("scroll", () => { if (pageScroll()) syncJump(); }, { passive: true });
  window.addEventListener("log-scroll-mode-change", syncJump);
  jump.addEventListener("click", () => {
    stream.focus({ preventScroll: true });
    if (pageScroll()) {
      stream.scrollIntoView({
        block: "end",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
      return;
    }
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

  function renderRoster(data) {
    lastRoster = data;
    const twilight = isTwilight(data.party);
    const hasBoss = data.party.can_have_boss ?? data.players.some(({ freeze }) => ["confirmed", "possible"].includes(freeze));
    const allowed = availableMarks(data.party, data.players);
    const key = JSON.stringify([twilight, hasBoss, data.party.is_over, data.unmatched_damage, data.players, allowed]);
    if (rosterKey !== key) {
      roster.hidden = !data.players.length;
      livesOption.hidden = !twilight;
      freezeOption.hidden = !hasBoss;
      unmatchedDamage = data.unmatched_damage;
      const current = new Map([...players.children].map((item) => [nameKey(item.dataset.playerName), item]));
      const incoming = new Map(data.players.map((player) => [nameKey(player.nickname), player]));
      const active = data.players.filter((player) => activeStatuses.has(player.status));
      const departed = [...current].filter(([key, card]) => !activeStatuses.has(card.dataset.status) &&
        incoming.has(key) && !activeStatuses.has(incoming.get(key).status)).map(([key]) => incoming.get(key));
      const previouslyDeparted = new Set(departed.map((player) => nameKey(player.nickname)));
      departed.push(...data.players.filter((player) => !activeStatuses.has(player.status) && !previouslyDeparted.has(nameKey(player.nickname))));
      const ordered = [...active, ...departed];
      const reordered = ordered.some((player, index) => players.children[index] !== current.get(nameKey(player.nickname)));
      const previousPositions = reordered && current.size ? new Map([...current.values()].filter((card) => card.getClientRects().length)
        .map((card) => [card, card.getBoundingClientRect()])) : null;
      const next = ordered.map((player) => {
        const item = current.get(nameKey(player.nickname)) || rosterItem(player, setMark);
        rosterUpdates.get(item)(player, twilight, data.party.is_over, playerMarks[nameKey(player.nickname)], allowed);
        return item;
      });
      if (reordered || players.children.length !== next.length) reorderRoster(players, next, previousPositions);
      playerCount.textContent = `(${data.players.length})`;
      applyRosterOptions();
      rosterKey = key;
    }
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
    renderRoster(data);

    if (!data.reset && !data.messages.length) return;
    const follow = stream.hidden || nearEnd();
    const previousCount = displayed.length;
    const previousVisible = importantOnly.checked ? importantCount : previousCount;
    const previousPosition = previousCount && !follow ? (pageScroll() ? window.scrollY : stream.scrollTop) : 0;
    if (data.reset) {
      messages.replaceChildren();
      displayed = [];
      importantCount = 0;
    }
    if (data.messages.length) {
      const batch = document.createDocumentFragment();
      for (const message of data.messages) {
        batch.append(messageRow(message));
        if (message.important) importantCount++;
        displayed.push(message);
      }
      messages.append(batch);
    }
    syncFilter();
    stream.hidden = !data.count;
    if (!previousCount && data.count) onFirstMessages();
    if (follow) {
      if (!(pageScroll() && !previousCount)) scrollToEnd();
    } else {
      if (data.reset && previousCount) {
        if (pageScroll()) window.scrollTo({ top: previousPosition, behavior: "instant" });
        else stream.scrollTop = previousPosition;
      }
      // The next phase can promote an earlier whisper while adding no new
      // important rows at the tail. Compare the visible counts across resets.
      const visibleCount = importantOnly.checked ? importantCount : displayed.length;
      unread = Math.max(0, unread + visibleCount - previousVisible);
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
    lastRoster = null;
    if (id && !markCache.has(id)) markCache.set(id, readMarks(id));
    playerMarks = id ? markCache.get(id) : Object.create(null);
    unread = importantCount = failures = advanceAfter = 0;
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
