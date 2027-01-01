import { enhancePartySelect } from "./party-picker.js";
import { createLiveLog } from "./live-log.js";
import { enablePartySplitter } from "./party-splitter.js";
import { nameKey } from "./nicknames.js";
import { playerFaction, reconcileChildren } from "./player-marks.js";
import {
  linkPartyTools, partyIdPattern, readPartyLocation, restoredLiveSelection, saveLiveSelection, savePartyLocation,
} from "./tool-location.js";
import {
  apiBase, isTwilight, moscowDate, node, playerRoles, playerStatuses, renderPartyContext, showText,
} from "./tool-elements.js";
const freezeStatuses = {
  waiting: "Ход босса ещё не появился в логе",
  no_boss: "В этой партии нет босса",
  idle: "На этом ходе мороза нет",
  no_freeze_by_votes: "Мороза не было. При морозе ход закрылся бы раньше.",
  boss_turn: "Идёт ход босса",
  acted: "Босс сделал ход",
  failed: "Босс не смог никого заморозить",
  uncertain: "Босс мог не сходить",
  new_freeze: "Подтверждён новый мороз",
  released: "Мороз снят",
  jailed: "Босса посадили",
  dead: "Босс погиб",
  timeout: "Босс выбыл по тайм-ауту",
  left: "Босс покинул партию",
  incomplete: "Лог партии неполный",
  unknown: "Исход хода босса пока неясен",
  unmatched_target: "Цель мороза отсутствует в списке игроков",
};
const departureActionStatuses = new Set(["uncertain", "idle", "no_freeze_by_votes", "failed", "unknown", "incomplete", "unmatched_target"]);
const departureReasons = {
  death: "погиб в морозе", jail: "посажен в морозе", automatic_jail: "посажен в морозе",
  timeout: "выбыл по тайм-ауту в морозе", exit: "покинул партию в морозе",
};

function turnLabel(turn, upcoming) {
  if (upcoming) return `Ход ${turn.first} (предстоящий)`;
  if (turn.kind === "night_result") return `Итог ночи хода ${turn.first}`;
  if (turn.kind === "auto_night") return `Ход ${turn.first} (автоматическая ночь)`;
  return turn.first === turn.last ? `Ход ${turn.first}` : `Ходы ${turn.first}–${turn.last}`;
}

const calcRowUpdates = new WeakMap();
const calcStatusMarks = { jailed: "#", dead: "🪦", timeout: "🕒", left: "—" };
const calcStatusLabels = { jailed: "Посажен", dead: "Убит", timeout: "Тайм-аут", left: "Вышел из партии" };
const calcRoleNames = { ...playerRoles, child: "ВДБ", citizen: "Честный" };

function measureCalcRoles(table) {
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return;
  let width = 0;
  for (const label of table.querySelectorAll(".party-calc-role__info:not([hidden])")) {
    const style = getComputedStyle(label);
    measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    width = Math.max(width, measure.measureText(label.textContent).width);
  }
  table.style.setProperty("--calc-role-width", `${Math.ceil(width) + 1}px`);
}

function calcRow() {
  const row = node("tr");
  const playerCell = row.insertCell();
  const name = node("span");
  name.className = "party-calc-player__name";
  const roleInfo = node("span");
  roleInfo.className = "party-calc-role__info";
  const content = node("span");
  content.className = "party-calc-player__content";
  content.append(name, roleInfo);
  playerCell.append(content);
  const hp = row.insertCell();
  hp.className = "party-hp";
  calcRowUpdates.set(row, (next) => {
    row.dataset.playerName = next.name;
    row.dataset.status = next.status;
    const departed = Object.hasOwn(calcStatusMarks, next.status);
    row.className = departed ? "party-player--departed" : next.hp === 0 || next.status === "pending_jail" ? "party-player--pending" : "";
    name.textContent = next.name;
    name.title = next.name;
    hp.textContent = departed ? calcStatusMarks[next.status] : next.hp ?? "—";
    const description = calcStatusLabels[next.status] || (next.status === "pending_jail" ? playerStatuses[next.status] : "");
    hp.title = [description, next.hp == null ? "" : `Дневные жизни: ${next.hp}`].filter(Boolean).join(" · ");
    if (description) hp.setAttribute("aria-label", departed ? description : `${hp.textContent} · ${description}`);
    else hp.removeAttribute("aria-label");
    showText(roleInfo, calcRoleNames[next.role] || (departed ? "Не раскрыта" : ""));
    roleInfo.title = roleInfo.textContent;
    row.dataset.faction = playerFaction(departed ? next.role : "", "");
  });
  return row;
}

function renderCalc(container, data) {
  if (!data.players.length) {
    container.replaceChildren(node("p", "В логе ещё нет состава партии."));
    return;
  }
  let table = container.querySelector("table.party-table");
  if (!table) {
    table = node("table");
    table.className = "party-table";
    table.setAttribute("aria-label", "Жизни игроков");
    const heading = table.createTHead().insertRow();
    for (const label of ["Игрок", "Жизни"]) {
      const header = node("th", label);
      header.scope = "col";
      heading.append(header);
    }
    table.createTBody();
    container.replaceChildren(table);
  }
  const body = table.tBodies[0];
  const current = new Map([...body.rows].map((row) => [nameKey(row.dataset.playerName), row]));
  const ordered = [...data.players].sort((a, b) =>
    Number(Object.hasOwn(calcStatusMarks, a.status)) - Number(Object.hasOwn(calcStatusMarks, b.status)));
  const next = ordered.map((player) => {
    const row = current.get(nameKey(player.name)) || calcRow();
    calcRowUpdates.get(row)(player);
    return row;
  });
  reconcileChildren(body, next);
  measureCalcRoles(table);
  let note = container.querySelector(":scope > .party-status");
  if (data.unmatched_damage) {
    if (!note) {
      note = node("p", "Некоторые удары в логе не удалось сопоставить с игроками.");
      note.className = "party-status";
      container.append(note);
    }
  } else note?.remove();
}

function freezeGroup(container, title, players, kind, previous = false) {
  if (!players.length) return;
  const group = node("div");
  group.className = `party-freeze-group party-freeze-group--${kind}`;
  const list = node("ul");
  for (const player of players) {
    let note = "";
    if (previous) note = departureReasons[player.reason] || "мороз снят";
    if (kind === "possible" && player.reason === "death") note = "мог погибнуть в морозе";
    const item = node("li");
    item.append(node("strong", player.name));
    if (note) item.append(node("small", ` (${note})`));
    item.dataset.playerName = player.name;
    list.append(item);
  }
  group.append(node("h3", title), list);
  container.append(group);
}

function freezeAddresses(container, view) {
  const names = new Map();
  for (const { name, reason } of [...view.confirmed, ...view.possible]) {
    if (name && !reason && !names.has(nameKey(name))) names.set(nameKey(name), name);
  }
  if (!names.size || view.departure_snapshot) return;
  const row = node("div");
  row.className = "party-addresses";
  const line = node("input");
  line.readOnly = true;
  line.setAttribute("aria-label", "Адресаты мороза");
  line.value = [...names.values()].map((name) => `to[${name}]`).join(" ");
  line.addEventListener("click", () => line.select());
  const copy = node("button", "Копировать");
  copy.type = "button";
  copy.className = "party-button";
  copy.setAttribute("aria-label", "Скопировать адресатов");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(line.value);
      copy.textContent = "Скопировано";
    } catch {
      line.focus();
      line.select();
      copy.textContent = "Ctrl+C";
    }
  });
  row.append(line, copy);
  container.append(row);
}

function renderFreeze(container, view, revision) {
  // During a rolling update, older API snapshots place a proven departure in
  // previous without setting unique. The verdict itself is already confirmed.
  const unique = view.unique || ((revision ?? 0) < 2 && view.previous.length === 1 && !(
    view.confirmed.length || view.possible.length || view.assessment.absence_possible !== false
  ));
  const statusText = freezeStatuses[view.status] || "Сводка мороза пока недоступна.";
  const departureAction = departureActionStatuses.has(view.before_departure) ? freezeStatuses[view.before_departure] : "";
  const status = node("p", departureAction ? `${statusText}. ${departureAction}` : statusText);
  status.className = "party-freeze-status";
  container.append(status);
  if (playerRoles[view.assessment.role]) {
    container.append(node("p", `Роль цели мороза — ${playerRoles[view.assessment.role]}.`));
  }
  if (view.released_on_departure) container.append(node("p", "Мороз снят после выбытия босса."));
  freezeGroup(container, "Подтверждённый мороз", view.confirmed, unique ? "unique" : "confirmed");
  freezeGroup(container, "Возможный мороз", view.possible, "possible");
  freezeGroup(container, unique ? "Подтверждённый мороз" : "Предыдущий мороз",
    view.previous, unique ? "unique" : "previous", true);
  if (view.possible.length && view.assessment.absence_possible && !view.departure_snapshot && view.status !== "uncertain") {
    container.append(node("p", "Мороз пока не подтверждён."));
  }
  freezeAddresses(container, view);
}

const select = document.querySelector("[data-party-select]");
const updatePicker = enhancePartySelect(select);
const form = document.querySelector("[data-party-form]");
const input = form.elements.party;
const inputStatus = document.querySelector("[data-id-status]");
const catalogueStatus = document.querySelector("[data-catalogue-status]");
const retryOverview = document.querySelector("[data-retry-overview]");
const workspace = document.querySelector("[data-party-view]");
const context = document.querySelector("[data-party-context]");
const element = document.querySelector("[data-party-tool]");
const mode = element.dataset.partyTool;
const turnControl = element.querySelector("[data-turn-control]");
const turnSelect = element.querySelector("[data-turn-select]");
const autoFollow = element.querySelector("[data-auto-follow]");
const updateTurns = turnSelect && enhancePartySelect(turnSelect);
const panel = {
  element,
  status: element.querySelector("[data-tool-status]"),
  result: element.querySelector("[data-tool-result]"),
  renderKey: "",
};

const selection = readPartyLocation();
const emptyCatalogue = {
  log: "Сейчас открытых партий нет. Можно открыть лог по номеру.",
  calc: "Сейчас нет открытых партий Сумрака. Можно указать номер партии.",
  freeze: "Сейчас нет открытых партий с боссом. Можно указать номер партии.",
};

let overview = null;
let party = null;
let manualId = selection.id || (mode === "log" ? restoredLiveSelection() : "");
let following = !manualId && !selection.turn;
if (autoFollow) autoFollow.checked = following;
// Explicit links reveal the selected party. Automatic selection never scrolls.
const navigationType = performance.getEntriesByType("navigation")[0]?.type;
let revealPending = Boolean(selection.id && navigationType !== "back_forward");
let revealVersion = 0;
let lastPageScroll = window.scrollY;
const cancelReveal = () => {
  revealPending = false;
  revealVersion++;
};
for (const type of ["wheel", "touchstart", "pointerdown"]) {
  window.addEventListener(type, cancelReveal, { passive: true, capture: true });
}
window.addEventListener("scroll", () => {
  if (revealPending && Math.abs(window.scrollY - lastPageScroll) > 1) cancelReveal();
  lastPageScroll = window.scrollY;
}, { passive: true });
window.addEventListener("keydown", (event) => {
  if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) cancelReveal();
}, true);

function revealResult() {
  if (!revealPending || !party || workspace.hidden) return;
  if (!live && !panel.result.childElementCount) return;
  const stream = live && element.querySelector("[data-live-scroll]");
  const target = live ? context : workspace;
  if (target.hidden || (live && stream.hidden)) return;
  revealPending = false;
  const gameId = party.id;
  const version = revealVersion;
  requestAnimationFrame(() => {
    if (version !== revealVersion || gameId !== party?.id || target.hidden || workspace.hidden) return;
    if (live) {
      target.scrollIntoView({ block: "start", behavior: "instant" });
      return;
    }
    const rect = target.getBoundingClientRect();
    const header = document.querySelector(".site-header")?.getBoundingClientRect().bottom || 0;
    if (rect.top >= header && rect.bottom <= innerHeight) return;
    target.scrollIntoView({
      block: live && rect.height > innerHeight - header ? "end" : "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  });
}

let turn = "";
let failures = 0;
let slowInitialResponse = false;
let suspended = false;
let timer;
let request;

if (mode === "log") enablePartySplitter(element);

const live = mode === "log" ? createLiveLog(panel, (info) => {
  if (info.id !== party?.id) return;
  updateParty(info);
  renderWorkspace();
}, revealResult) : null;

function setHidden(element, value) {
  if (element.hidden !== value) element.hidden = value;
}

function updateParty(info) {
  // A late catalogue or log snapshot must never reopen a finished game.
  if (!info || info.id !== party.id || (party.is_over && info.is_over !== true)) return;
  party = { ...party, ...info };
}

function selectParty(id, initialTurn = "") {
  if (id === (party?.id || "")) return;
  party = id ? { id } : null;
  turn = initialTurn;
  panel.renderKey = "";
  panel.result?.replaceChildren();
  live?.select(id);
  if (!id) linkPartyTools("", "");
}

function catalogueParties() {
  const parties = overview?.catalogue.parties || [];
  if (mode === "calc") return parties.filter(isTwilight);
  if (mode === "freeze") return parties.filter(({ can_have_boss }) => can_have_boss !== false);
  return parties;
}

function firstParty(parties) {
  return parties.find(({ id }) => id === overview?.auto?.[mode]) || parties[0];
}

function toolResponse() {
  const response = overview?.[mode];
  return party && response?.party?.id === party.id ? response : null;
}

function renderCatalogue() {
  const catalogue = overview?.catalogue;
  const parties = catalogueParties();
  const connection = failures ? "Связь с сервером прервалась." :
    slowInitialResponse ? "Сервер отвечает дольше обычного." : "";
  const message = connection || ({
    stale: "Показываем последний полученный список партий.",
    unavailable: "Список партий временно недоступен.",
    ready: !parties.length && !party ? emptyCatalogue[mode] : "",
  }[catalogue?.status] || "");
  showText(catalogueStatus, message);
  setHidden(retryOverview, !connection && catalogue?.status !== "unavailable");

  // Automatic selection follows a single game. A manual selection stays pinned,
  // even when the game disappears from the current catalogue.
  let current = parties.find(({ id }) => id === party?.id);
  const toolUnavailable = ["not_found", "unavailable", "stale"].includes(toolResponse()?.status);
  const advance = !current && catalogue?.status === "ready" && (
    live ? live.canAdvance() : party?.is_over || toolUnavailable
  );
  if (following && !manualId && parties.length && (!party || advance)) {
    current = firstParty(parties);
    selectParty(current.id);
  }
  const automatic = parties.length || manualId ? "Автовыбор" :
    catalogue?.status === "ready" ? "Нет текущих партий" : message ? "Список недоступен" : "Загрузка списка…";
  const choices = [["", automatic]];
  for (const item of parties) {
    const start = Number.isFinite(Date.parse(item.started_at)) && moscowDate.format(new Date(item.started_at));
    choices.push([item.id, `№ ${item.id}`, item.street, start && `${start} МСК`]);
  }
  // Keep the manual pin selectable even if the party left the catalogue,
  // or if the catalogue is empty and the user wants to return to auto.
  if (manualId && !current) choices.push([manualId, `№ ${manualId}`, party?.street]);
  updatePicker(choices, manualId);

  if (party) {
    if (current) updateParty({ ...current, is_over: false });
    updateParty(toolResponse()?.party);
  }
}

function renderResult() {
  const view = toolResponse();
  const message = {
    pending: "Загрузка данных партии…",
    stale: "Показываем последние полученные данные партии.",
    not_found: "Публичный лог партии не найден.",
    unavailable: "Данные партии временно недоступны.",
    wrong_street: "Калькулятор доступен для партий на Сумеречном переулке.",
    ready: "",
  }[view?.status] ?? "Загрузка данных партии…";
  showText(panel.status, message);

  const data = view?.status === "wrong_street" ? null : view?.data;
  if (!data && ["unavailable", "stale", "pending"].includes(view?.status) && panel.result.childElementCount) return;
  // Chat-only updates change the snapshot timestamp but not the players' HP.
  const finished = Boolean(party.is_over);
  const key = JSON.stringify([data, turn, finished]);
  if (panel.renderKey === key) return;
  panel.renderKey = key;
  if (mode === "calc") {
    if (data) renderCalc(panel.result, data);
    else panel.result.replaceChildren();
    return;
  }
  panel.result.replaceChildren();

  const turns = [...(data?.turns || [])];
  if (!finished && data?.upcoming && !turns.some(({ id }) => id === data.upcoming.id)) turns.push(data.upcoming);
  const options = turns.map((item) => [item.id, turnLabel(item, item === data.upcoming)]);
  if (!finished) options.unshift(["", "Текущий ход"]);
  let selected = turns.find(({ id }) => id === turn);
  if (!selected && turn.startsWith("day:")) {
    const number = Number(turn.slice(4));
    selected = turns.find((item) => item.kind === "day" && item.first <= number && item.last >= number);
    if (selected) {
      turn = selected.id;
      savePartyLocation(manualId, turn);
    }
  }
  if (finished && turn && !selected && view?.status === "ready") {
    turn = "";
    savePartyLocation(manualId, turn);
  }
  if (turn && !selected) options.push([turn, `Ход ${turn.split(":").at(-1)}`]);
  updateTurns(options, finished && !turn ? turns.at(-1)?.id || "" : turn);
  setHidden(turnControl, !turns.length && !turn);
  const automatic = finished ? turns.at(-1)?.view ?? data?.current : data?.upcoming?.view ?? data?.current;
  const freezeView = turn ? selected?.view : automatic;
  if (!finished && !turn && data?.night_status === "boss_turn") {
    const night = node("p", freezeStatuses.boss_turn);
    night.className = "party-status";
    panel.result.append(night);
  } else if (freezeView) renderFreeze(panel.result, freezeView, data.revision);
  else if (data && turn) panel.result.append(node("p", "Сводка выбранного хода пока недоступна."));
}

function renderWorkspace() {
  setHidden(workspace, !party);
  if (!party) return;
  renderPartyContext(context, party);
  if (!live) {
    renderResult();
    revealResult();
  }
  linkPartyTools(party.id, turn);
}

function render() {
  renderCatalogue();
  renderWorkspace();
}

async function poll() {
  if (suspended || document.hidden || request) return;
  const active = new AbortController();
  request = active;
  const started = performance.now();
  const slowNotice = !overview && !failures && setTimeout(() => {
    slowInitialResponse = true;
    render();
  }, 1500);
  const watchdog = setTimeout(() => active.abort(), 5000);
  try {
    const query = new URLSearchParams();
    if (party && !live) query.set(mode, party.id);
    const suffix = query.size ? `?${query}` : "";
    const response = await fetch(`${apiBase}/api/v1/overview${suffix}`, { signal: active.signal, cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (request !== active) return;
    if (!Array.isArray(data?.catalogue?.parties)) throw new Error("Missing catalogue");
    const valid = data.catalogue.parties.filter((item) => typeof item?.id === "string" && partyIdPattern.test(item.id));
    if (data.catalogue.parties.length && !valid.length) throw new Error("Invalid catalogue");
    data.catalogue.parties = valid;
    overview = data;
    failures = 0;
    slowInitialResponse = false;
    render();
  } catch {
    if (request !== active) return;
    failures += 1;
    slowInitialResponse = false;
    render();
  } finally {
    clearTimeout(slowNotice);
    clearTimeout(watchdog);
    if (request === active) {
      request = null;
      // The live log has its own incremental feed. Only active calculations
      // need the server's full update rate.
      const interval = Math.max(500, overview?.poll_interval_ms || 0);
      const cadence = mode === "log" ? Math.max(interval, 5000) : interval;
      const delay = failures ? Math.min(15000, 1500 * 2 ** (failures - 1)) :
        Math.max(0, cadence - (performance.now() - started));
      timer = setTimeout(poll, delay);
    }
  }
}

function refreshNow() {
  clearTimeout(timer);
  request?.abort();
  request = null;
  void poll();
}

function choose(id, reveal = Boolean(id)) {
  revealVersion++;
  revealPending = Boolean(id && reveal);
  lastPageScroll = window.scrollY;
  if (id !== manualId || !id) turn = "";
  manualId = id;
  following = !id;
  if (autoFollow) autoFollow.checked = following;
  input.value = id;
  input.removeAttribute("aria-invalid");
  showText(inputStatus, "");
  const next = id || firstParty(catalogueParties())?.id;
  if (!id) turn = "";
  selectParty(next || "");
  savePartyLocation(live ? "" : manualId, turn);
  if (live) saveLiveSelection(manualId);
  render();
  if (live) revealResult();
  refreshNow();
}

select.addEventListener("change", () => choose(select.value));
input.addEventListener("input", () => {
  input.removeAttribute("aria-invalid");
  showText(inputStatus, "");
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const match = input.value.trim().match(/^(?:№\s*|https:\/\/(?:www\.)?mafiaonline\.ru\/log\/)?([1-9][0-9]{0,18})\/?$/i);
  if (!match) {
    input.setAttribute("aria-invalid", "true");
    showText(inputStatus, "Введите номер партии цифрами.");
    input.focus({ preventScroll: true });
    return;
  }
  choose(match[1]);
});

turnSelect?.addEventListener("change", () => {
  revealPending = false;
  turn = turnSelect.value;
  if (autoFollow) {
    if (!turn && following === false && !party?.is_over) {
      autoFollow.checked = true;
      choose("", false);
      return;
    }
    following = false;
    autoFollow.checked = false;
  }
  if (!manualId && party) {
    manualId = party.id;
    input.value = manualId;
  }
  savePartyLocation(manualId, turn);
  render();
});

autoFollow?.addEventListener("change", () => {
  revealPending = false;
  if (autoFollow.checked) {
    turn = "";
    choose("", false);
  } else {
    following = false;
    if (party) {
      manualId = party.id;
      input.value = manualId;
      const data = toolResponse()?.data;
      turn = data?.upcoming?.id || data?.turns?.at(-1)?.id || turn;
      savePartyLocation(manualId, turn);
    }
    render();
  }
});

function syncVisibility() {
  live?.setVisible(!suspended && !document.hidden);
  refreshNow();
}

retryOverview.addEventListener("click", refreshNow);
document.addEventListener("visibilitychange", syncVisibility);
window.addEventListener("online", () => {
  live?.refresh();
  refreshNow();
});
window.addEventListener("pagehide", () => {
  suspended = true;
  syncVisibility();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    suspended = false;
    syncVisibility();
  }
});
if (live) saveLiveSelection(manualId);
selectParty(manualId, selection.turn);
input.value = manualId;
render();
syncVisibility();
