import { enhancePartySelect } from "./party-picker.js";
import { createLiveLog } from "./live-log.js";
import { apiBase, moscowDate, node, playerStatuses, renderPartyContext, showText } from "./tool-elements.js";

const roles = {
  citizen: "Честный", child: "Дитя босса", mafia: "Мафия", boss: "Босс",
  commissioner: "Комиссар", sergeant: "Сержант", doctor: "Врач", maniac: "Маньяк",
  hooligan: "Хулиган", lawyer: "Адвокат", sheriff: "Шериф", guard: "Телохранитель",
  ninja: "Ниндзя", samurai: "Самурай", yakuza: "Якудза",
};
const freezeStatuses = {
  waiting: "Ход босса ещё не появился в логе",
  no_boss: "В этой партии нет босса",
  idle: "На этом ходе мороза нет",
  boss_turn: "Идёт ход босса",
  acted: "Босс сделал ход",
  failed: "Босс не смог никого заморозить",
  uncertain: "Босс мог пропустить ход",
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

function renderCalc(container, data) {
  if (!data.players.length) {
    container.append(node("p", "В логе ещё нет состава партии."));
    return;
  }
  const table = node("table");
  table.className = "party-table";
  table.setAttribute("aria-label", "Жизни игроков");
  const heading = table.createTHead().insertRow();
  for (const label of ["Игрок", "Роль", "HP", "Статус"]) {
    const header = node("th", label);
    header.scope = "col";
    heading.append(header);
  }
  const body = table.createTBody();
  for (const player of data.players) {
    const row = body.insertRow();
    if (player.status !== "alive") row.className = "party-player--departed";
    row.insertCell().textContent = player.name;
    row.insertCell().textContent = roles[player.role] || "—";
    const hp = row.insertCell();
    hp.className = "party-hp";
    hp.textContent = player.hp ?? "—";
    row.insertCell().textContent = playerStatuses[player.status] || "—";
  }
  container.append(table);
  if (data.unmatched_damage) {
    const note = node("p", "Некоторые удары в логе не удалось сопоставить с игроками.");
    note.className = "party-status";
    container.append(note);
  }
}

function freezeGroup(container, title, players, kind) {
  if (!players.length) return;
  const group = node("div");
  group.className = `party-freeze-group party-freeze-group--${kind}`;
  const list = node("ul");
  for (const player of players) {
    let note = "";
    if (kind === "previous") note = departureReasons[player.reason] || "мороз снят";
    if (kind === "possible" && player.reason === "death") note = "мог погибнуть в морозе";
    list.append(node("li", note ? `${player.name} (${note})` : player.name));
  }
  group.append(node("h3", title), list);
  container.append(group);
}

function renderFreeze(container, view) {
  const status = node("p", freezeStatuses[view.status] || "Сводка мороза пока недоступна.");
  status.className = "party-freeze-status";
  container.append(status);
  if (roles[view.assessment.role]) {
    container.append(node("p", `Роль цели мороза — ${roles[view.assessment.role]}.`));
  }
  if (view.released_on_departure) container.append(node("p", "Мороз снят после выбытия босса."));
  freezeGroup(container, "Подтверждённый мороз", view.confirmed, view.unique ? "unique" : "confirmed");
  freezeGroup(container, "Возможный мороз", view.possible, "possible");
  freezeGroup(container, "Предыдущий мороз", view.previous, "previous");
  if (view.possible.length && view.assessment.absence_possible && !view.departure_snapshot) {
    container.append(node("p", "Мороз пока не подтверждён."));
  }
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
const tabList = document.querySelector(".party-modes");
const tabs = [...tabList.querySelectorAll("[role=tab]")];
const turnControl = document.querySelector("[data-turn-control]");
const turnSelect = document.querySelector("[data-turn-select]");
const updateTurns = enhancePartySelect(turnSelect);
const panels = Object.fromEntries(tabs.map(({ dataset: { mode } }) => {
  const element = document.querySelector(`[data-party-tool="${mode}"]`);
  return [mode, {
    element,
    status: element.querySelector("[data-tool-status]"),
    result: element.querySelector("[data-tool-result]"),
    renderKey: "",
  }];
}));

let overview = null;
let party = null;
let manualId = "";
let mode = "log";
let turn = "";
let failures = 0;
let slowInitialResponse = false;
let suspended = false;
let timer;
let request;

const live = createLiveLog(panels.log, (info) => {
  if (info.id !== party?.id) return;
  updateParty(info);
  renderWorkspace();
});

function setHidden(element, value) {
  if (element.hidden !== value) element.hidden = value;
}

function updateParty(info) {
  // A late catalogue or log snapshot must never reopen a finished game.
  if (!info || info.id !== party.id || party.is_over) return;
  party = { ...party, ...info };
}

function selectParty(id) {
  if (id === party?.id) return;
  party = { id };
  turn = "";
  mode = "log";
  for (const panel of Object.values(panels)) {
    panel.renderKey = "";
    panel.result?.replaceChildren();
  }
  live.select(id);
}

function renderCatalogue() {
  const catalogue = overview?.catalogue;
  const parties = catalogue?.parties || [];
  const connection = failures ? "Связь с сервером прервалась." :
    slowInitialResponse ? "Сервер отвечает дольше обычного." : "";
  const message = connection || ({
    stale: "Показываем последний полученный список партий.",
    unavailable: "Список партий временно недоступен.",
    ready: !parties.length && !party ? "Сейчас открытых партий нет. Можно открыть лог по номеру." : "",
  }[catalogue?.status] || "");
  showText(catalogueStatus, message);
  setHidden(retryOverview, !connection && catalogue?.status !== "unavailable");

  // Automatic selection follows a single game. A manual selection stays pinned,
  // even when the game disappears from the current catalogue.
  let current = parties.find(({ id }) => id === party?.id);
  const advance = !current && catalogue?.status === "ready" && live.canAdvance();
  if (!manualId && parties.length && (!party || advance)) {
    current = parties[0];
    selectParty(current.id);
  }
  const automatic = parties.length ? "Автовыбор" :
    catalogue?.status === "ready" ? "Нет текущих партий" : message ? "Список недоступен" : "Загрузка списка…";
  const choices = [["", automatic]];
  for (const item of parties) {
    const start = item.started_at && moscowDate.format(new Date(item.started_at));
    choices.push([item.id, `№ ${item.id}`, item.street, start && `${start} МСК`]);
  }
  updatePicker(choices, manualId);

  if (party) {
    if (current) updateParty({ ...current, is_over: false });
    updateParty(overview?.calc?.party);
    updateParty(overview?.freeze?.party);
  }
}

function renderResult() {
  const panel = panels[mode];
  const response = overview?.[mode];
  const view = response?.party?.id === party.id ? response : null;
  const message = {
    pending: "Загрузка данных партии…",
    stale: "Показываем последние полученные данные партии.",
    not_found: "Публичный лог партии не найден.",
    unavailable: "Данные партии временно недоступны.",
    wrong_street: "Калькулятор доступен для партий на Сумеречном переулке.",
    ready: "",
  }[view?.status] ?? "Загрузка данных партии…";
  showText(panel.status, message);

  const data = view?.data;
  // Chat-only updates change the snapshot timestamp but not the players' HP.
  const key = mode === "calc" ? JSON.stringify(data) :
    JSON.stringify([party.id, view?.party.updated_at, view?.status, turn]);
  if (panel.renderKey === key) return;
  panel.renderKey = key;
  panel.result.replaceChildren();
  if (mode === "calc") {
    if (data) renderCalc(panel.result, data);
    return;
  }

  const turns = [...(data?.turns || [])];
  if (data?.upcoming && !turns.some(({ id }) => id === data.upcoming.id)) turns.push(data.upcoming);
  const options = [["", "Текущий ход"], ...turns.map((item) => [item.id, turnLabel(item, item.id === data.upcoming?.id)])];
  const selected = turns.find(({ id }) => id === turn);
  if (turn && !selected) options.push([turn, `Ход ${turn.split(":").at(-1)}`]);
  updateTurns(options, turn);
  setHidden(turnControl, !turns.length && !turn);
  const freezeView = turn ? selected?.view : data?.current;
  if (freezeView) renderFreeze(panel.result, freezeView);
  else if (data && turn) panel.result.append(node("p", "Сводка выбранного хода пока недоступна."));
}

function renderWorkspace() {
  if (!party) return;
  setHidden(workspace, false);
  renderPartyContext(context, party);

  const active = party.is_over === false;
  const calcAvailable = party.street_code === "ul3" || (!party.street_code && party.street === "Сумеречный переулок");
  const available = { log: true, calc: active && calcAvailable, freeze: active && party.can_have_boss !== false };
  const showModes = available.calc || available.freeze;
  const restoreFocus = tabList.contains(document.activeElement) && !available[mode];
  if (!available[mode]) mode = "log";
  // Changing tabindex on a focused tab can flush layout. Reveal its panel
  // first so the browser never measures a page with every panel hidden.
  setHidden(panels[mode].element, false);
  setHidden(tabList, !showModes);
  for (const tab of tabs) {
    const name = tab.dataset.mode;
    const selected = mode === name;
    setHidden(tab, !available[name]);
    if (tab.getAttribute("aria-selected") !== String(selected)) {
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    if (!selected) setHidden(panels[name].element, true);
  }
  const log = panels.log.element;
  const role = showModes ? "tabpanel" : "region";
  if (log.getAttribute("role") !== role) {
    log.setAttribute("role", role);
    if (showModes) {
      log.setAttribute("aria-labelledby", "log-tab");
      log.removeAttribute("aria-label");
    } else {
      log.removeAttribute("aria-labelledby");
      log.setAttribute("aria-label", "Лог партии");
    }
  }
  if (restoreFocus) context.querySelector("a").focus({ preventScroll: true });
  live.setVisible(mode === "log" && !suspended && !document.hidden);
  if (mode !== "log") renderResult();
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
    if (party && !party.is_over && (manualId || mode !== "log")) {
      query.set("calc", party.id);
      query.set("freeze", party.id);
    }
    const suffix = query.size ? `?${query}` : "";
    const response = await fetch(`${apiBase}/api/v1/overview${suffix}`, { signal: active.signal, cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (request !== active) return;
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

function choose(id) {
  manualId = id;
  input.value = id;
  input.removeAttribute("aria-invalid");
  showText(inputStatus, "");
  const next = id || overview?.catalogue.parties[0]?.id;
  if (next) selectParty(next);
  render();
  refreshNow();
}

select.addEventListener("change", () => choose(select.value));
input.addEventListener("input", () => {
  input.removeAttribute("aria-invalid");
  showText(inputStatus, "");
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const id = input.value.trim();
  if (!/^[1-9][0-9]{0,18}$/.test(id)) {
    input.setAttribute("aria-invalid", "true");
    showText(inputStatus, "Введите номер партии цифрами.");
    input.focus({ preventScroll: true });
    return;
  }
  choose(id);
});

turnSelect.addEventListener("change", () => {
  turn = turnSelect.value;
  renderResult();
});

function switchMode(tab) {
  if (tab.hidden || tab.dataset.mode === mode) return;
  mode = tab.dataset.mode;
  renderWorkspace();
  if (mode !== "log") refreshNow();
}

for (const tab of tabs) {
  tab.addEventListener("click", () => switchMode(tab));
  tab.addEventListener("keydown", (event) => {
    const visible = tabs.filter((item) => !item.hidden);
    const index = visible.indexOf(tab);
    const next = {
      ArrowLeft: (index + visible.length - 1) % visible.length,
      ArrowRight: (index + 1) % visible.length,
      Home: 0,
      End: visible.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    visible[next].focus({ preventScroll: true });
    switchMode(visible[next]);
  });
}

function syncVisibility() {
  live.setVisible(mode === "log" && !suspended && !document.hidden);
  refreshNow();
}

retryOverview.addEventListener("click", refreshNow);
document.addEventListener("visibilitychange", syncVisibility);
window.addEventListener("online", () => {
  live.refresh();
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
syncVisibility();
