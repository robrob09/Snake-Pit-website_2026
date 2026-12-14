import { enhancePartySelect } from "./party-picker.js";
import { createLiveLog } from "./live-log.js";
import { setupTimeoutFeed } from "./timeout-feed.js";
import { apiBase, moscowDate, node, partyLink, playerStatuses, renderPartyContext, showText } from "./tool-elements.js";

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

const panels = Object.fromEntries([...document.querySelectorAll("[data-party-tool]")].map((element) => {
  const find = (selector) => element.querySelector(selector);
  const select = find("[data-party-select]");
  const turnSelect = find("[data-turn-select]");
  return [element.dataset.partyTool, {
    element, id: "", turn: "", renderKey: "",
    select, updatePicker: enhancePartySelect(select), form: find("[data-party-form]"),
    input: find("input"), inputStatus: find("[data-id-status]"),
    context: find("[data-party-context]"), status: find("[data-tool-status]"),
    result: find("[data-tool-result]"), turnSelect,
    updateTurnPicker: turnSelect && enhancePartySelect(turnSelect),
    turnControl: find("[data-turn-control]"),
  }];
}));
const processing = document.querySelector("#party-processing");
const timeoutTool = document.querySelector("#player-timeouts");
const live = createLiveLog(panels.log);
const timeoutFeed = setupTimeoutFeed(timeoutTool);

const catalogueStatus = document.querySelector("[data-catalogue-status]");
const catalogueTable = document.querySelector("[data-catalogue-table]");
const catalogueBody = document.querySelector("[data-catalogue-body]");
const retryOverview = document.querySelector("[data-retry-overview]");
let overview = null;
let catalogueKey = "";
let failures = 0;
let slowInitialResponse = false;
let interval = 500;
let suspended = false;
let timer;
let request;

function connectionMessage() {
  if (failures) return "Связь с сервером прервалась.";
  if (slowInitialResponse) return "Сервер отвечает дольше обычного.";
  return "";
}

function renderCatalogue(catalogue) {
  const parties = catalogue?.parties || [];
  const status = catalogue?.status;
  const connection = connectionMessage();
  const message = connection || ({
    stale: "Показываем последний полученный список партий.",
    unavailable: "Список партий временно недоступен.",
    pending: "Загрузка списка партий…",
    ready: parties.length ? "" : "Сейчас открытых партий нет.",
  }[status] ?? "Загрузка списка партий…");
  showText(catalogueStatus, message);
  retryOverview.hidden = !connection;
  catalogueTable.hidden = !parties.length;

  const key = JSON.stringify(parties.map(({ id, street, started_at }) => [id, street, started_at]));
  if (catalogueKey !== key) {
    const rows = parties.map((party) => {
      const row = node("tr");
      row.insertCell().append(partyLink(party.id));
      row.insertCell().textContent = party.street;
      const time = node("time", moscowDate.format(new Date(party.started_at)));
      time.dateTime = party.started_at;
      row.insertCell().append(time);
      return row;
    });
    catalogueBody.replaceChildren(...rows);
    catalogueKey = key;
  }
}

function renderPanel(mode, panel, catalogue) {
  const parties = catalogue?.parties || [];
  if (mode === "log" && !panel.id && parties.length) {
    const advance = catalogue.status === "ready" && live.canAdvance() &&
      !parties.some(({ id }) => id === panel.autoId);
    if (!panel.autoId || advance) panel.autoId = parties[0].id;
  }
  const choices = [["", "Автовыбор"]];
  for (const party of parties) {
    if (mode === "calc" && party.street_code !== "ul3") continue;
    choices.push([party.id, `№ ${party.id}`, party.street]);
  }
  const pinned = panel.id || panel.autoId;
  if (pinned && !choices.some(([id]) => id === pinned)) choices.push([pinned, `№ ${pinned}`]);
  panel.updatePicker(choices, panel.id);
  if (mode === "log") {
    const partyId = panel.id || panel.autoId || "";
    live.select(partyId, catalogue?.status, connectionMessage());
    return;
  }

  let view = overview?.[mode];
  const expectedId = panel.id || overview?.auto?.[mode];
  if ((view?.party?.id || null) !== (expectedId || null)) {
    view = { party: expectedId ? { id: expectedId } : null, status: "pending" };
  }
  renderPartyContext(panel.context, view?.party);
  const message = connectionMessage() || ({
    pending: "Загрузка данных партии…",
    stale: "Показываем последние полученные данные партии.",
    not_found: "Публичный лог партии не найден.",
    unavailable: "Данные партии временно недоступны.",
    wrong_street: "Калькулятор доступен для партий на Сумеречном переулке.",
    empty: mode === "calc" ? "Сейчас на Сумраке нет открытых партий." : "Сейчас нет открытых партий, в которых возможен мороз.",
    ready: "",
  }[view?.status] ?? "Загрузка данных партии…");
  showText(panel.status, message);

  const data = view?.data;
  let freezeView = null;
  if (panel.turnSelect) {
    const turns = data ? [...data.turns] : [];
    if (data?.upcoming && !turns.some(({ id }) => id === data.upcoming.id)) turns.push(data.upcoming);
    const options = [["", "Текущий ход"], ...turns.map((turn) => [turn.id, turnLabel(turn, turn.id === data.upcoming?.id)])];
    const selected = turns.find(({ id }) => id === panel.turn);
    if (panel.turn && !selected) options.push([panel.turn, `Ход ${panel.turn.split(":").at(-1)}`]);
    panel.updateTurnPicker(options, panel.turn);
    panel.turnControl.hidden = !turns.length && !panel.turn;
    freezeView = panel.turn ? selected?.view : data?.current;
  }

  const key = JSON.stringify([view?.party?.id, view?.party?.updated_at, view?.status, panel.turn]);
  if (panel.renderKey === key) return;
  panel.renderKey = key;
  panel.result.replaceChildren();
  if (data && mode === "calc") renderCalc(panel.result, data);
  if (freezeView) renderFreeze(panel.result, freezeView);
  else if (data && panel.turn) panel.result.append(node("p", "Сводка выбранного хода пока недоступна."));
}

function render() {
  renderCatalogue(overview?.catalogue);
  for (const [mode, panel] of Object.entries(panels)) renderPanel(mode, panel, overview?.catalogue);
}

async function poll() {
  if (suspended || processing.hidden || document.hidden) return;
  const active = new AbortController();
  request = active;
  const started = performance.now();
  const slowNotice = !overview && !failures && setTimeout(() => {
    slowInitialResponse = true;
    render();
  }, 1500);
  let timedOut = false;
  const watchdog = setTimeout(() => {
    timedOut = true;
    active.abort();
  }, 5000);
  try {
    const query = new URLSearchParams();
    for (const [mode, panel] of Object.entries(panels)) {
      if (mode !== "log" && panel.id) query.set(mode, panel.id);
    }
    const suffix = query.size ? `?${query}` : "";
    const response = await fetch(`${apiBase}/api/v1/overview${suffix}`, { signal: active.signal, cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (active.signal.aborted) return;
    overview = data;
    if (Number.isFinite(data.poll_interval_ms) && data.poll_interval_ms > 0) interval = data.poll_interval_ms;
    failures = 0;
    slowInitialResponse = false;
    render();
  } catch {
    if (!active.signal.aborted || timedOut) {
      failures += 1;
      slowInitialResponse = false;
      render();
    }
  } finally {
    clearTimeout(slowNotice);
    clearTimeout(watchdog);
    request = null;
    if (!suspended && !processing.hidden && !document.hidden) {
      let delay = Math.max(0, interval - (performance.now() - started));
      if (failures) delay = Math.min(15000, 1500 * 2 ** (failures - 1));
      if (active.signal.aborted && !timedOut) delay = 0;
      timer = setTimeout(poll, delay);
    }
  }
}

function refreshNow() {
  clearTimeout(timer);
  if (request) request.abort();
  else if (!suspended && !processing.hidden && !document.hidden) void poll();
}

for (const [mode, panel] of Object.entries(panels)) {
  function choose(id) {
    panel.id = id;
    if (mode === "log") panel.autoId = "";
    panel.turn = "";
    panel.input.value = id;
    panel.input.removeAttribute("aria-invalid");
    showText(panel.inputStatus, "");
    render();
    if (mode === "log") live.refresh();
    else refreshNow();
  }

  panel.select.addEventListener("change", () => choose(panel.select.value));
  panel.input.addEventListener("input", () => {
    panel.input.removeAttribute("aria-invalid");
    showText(panel.inputStatus, "");
  });
  panel.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = panel.input.value.trim();
    if (!/^[1-9][0-9]{0,18}$/.test(id)) {
      panel.input.setAttribute("aria-invalid", "true");
      showText(panel.inputStatus, "Введите номер партии цифрами.");
      panel.input.focus();
      return;
    }
    choose(id);
  });
  panel.turnSelect?.addEventListener("change", () => {
    panel.turn = panel.turnSelect.value;
    if (panel.turn && !panel.id) panel.id = overview?.freeze.party?.id || "";
    render();
    refreshNow();
  });
}

retryOverview.addEventListener("click", refreshNow);

function syncTools() {
  live.setVisible(!processing.hidden && !document.querySelector("#live-body").hidden && !suspended);
  timeoutFeed.setVisible(!timeoutTool.hidden && !suspended);
  refreshNow();
}

for (const open of document.querySelectorAll("[data-tool-open]")) {
  const section = document.getElementById(open.getAttribute("aria-controls"));
  function setOpen(expanded) {
    section.hidden = !expanded;
    open.setAttribute("aria-expanded", String(expanded));
    open.querySelector(".tool-choice__action").textContent = expanded ? "Перейти" : "Показать";
    syncTools();
  }
  open.addEventListener("click", () => {
    if (section.hidden) setOpen(true);
    section.querySelector("h2").focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
  });
  section.querySelector("[data-tool-hide]").addEventListener("click", () => {
    setOpen(false);
    open.focus();
  });
}

for (const toggle of document.querySelectorAll("[data-collapse]")) {
  const content = document.getElementById(toggle.getAttribute("aria-controls"));
  function syncLabel() {
    toggle.setAttribute("aria-expanded", String(!content.hidden));
    toggle.textContent = content.hidden ? "Показать" : "Скрыть";
    toggle.setAttribute("aria-label", `${toggle.textContent} ${toggle.dataset.collapse}`);
  }
  syncLabel();
  toggle.addEventListener("click", () => {
    content.hidden = !content.hidden;
    syncLabel();
    if (content.id === "live-body") syncTools();
  });
}

document.addEventListener("visibilitychange", syncTools);
window.addEventListener("online", () => {
  live.refresh();
  timeoutFeed.refresh();
  refreshNow();
});
window.addEventListener("pagehide", () => {
  suspended = true;
  syncTools();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    suspended = false;
    syncTools();
  }
});
syncTools();
