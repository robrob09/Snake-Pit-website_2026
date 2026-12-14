const apiBase = (import.meta.env.VITE_API_BASE_URL || (
  import.meta.env.DEV ? "http://127.0.0.1:8000" : "https://api.snakepit.ru"
)).replace(/\/$/, "");

const moscowDate = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

const roles = {
  citizen: "Честный", child: "Дитя босса", mafia: "Мафия", boss: "Босс",
  commissioner: "Комиссар", sergeant: "Сержант", doctor: "Врач", maniac: "Маньяк",
  hooligan: "Хулиган", lawyer: "Адвокат", sheriff: "Шериф", guard: "Телохранитель",
  ninja: "Ниндзя", samurai: "Самурай", yakuza: "Якудза",
};
const playerStatuses = {
  alive: "В игре", pending_jail: "Ожидает посадки", jailed: "В тюрьме",
  dead: "Погиб", timeout: "Тайм-аут", left: "Покинул партию",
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

function node(tag, value) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  return element;
}

function showText(element, value) {
  if (element.textContent !== value) element.textContent = value;
  element.hidden = !value;
}

function partyLink(id) {
  const link = node("a", `№ ${id}`);
  link.href = `https://www.mafiaonline.ru/log/${encodeURIComponent(id)}`;
  return link;
}

function setOptions(select, options, value) {
  const key = JSON.stringify(options);
  if (select.dataset.options !== key) {
    select.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
    select.dataset.options = key;
  }
  if (select.value !== value) select.value = value;
}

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
  return [element.dataset.partyTool, {
    id: "", turn: "", renderKey: "",
    select: find("[data-party-select]"), form: find("[data-party-form]"),
    input: find("input"), inputStatus: find("[data-id-status]"),
    context: find("[data-party-context]"), status: find("[data-tool-status]"),
    result: find("[data-tool-result]"), turnSelect: find("[data-turn-select]"),
    turnControl: find("[data-turn-control]"),
  }];
}));

const catalogueStatus = document.querySelector("[data-catalogue-status]");
const catalogueTable = document.querySelector("[data-catalogue-table]");
const catalogueBody = document.querySelector("[data-catalogue-body]");
let overview = null;
let catalogueKey = "";
let connectionLost = false;
let interval = 500;
let suspended = false;
let timer;
let request;

function renderCatalogue(catalogue) {
  const parties = catalogue?.parties || [];
  const status = catalogue?.status;
  const message = connectionLost ? "Связь с сервером прервалась." : {
    stale: "Показываем последний полученный список партий.",
    unavailable: "Список партий временно недоступен.",
    pending: "Загрузка списка партий…",
    ready: parties.length ? "" : "Сейчас открытых партий нет.",
  }[status] ?? "Загрузка списка партий…";
  showText(catalogueStatus, message);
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

function renderContext(panel, party) {
  const label = party ? [party.street, party.is_over && (party.state === "stopped" ? "остановлена" : "завершена")]
    .filter(Boolean).join(" · ") : "";
  const key = JSON.stringify([party?.id, label]);
  if (panel.context.dataset.context !== key) {
    panel.context.replaceChildren();
    if (party) {
      panel.context.append(partyLink(party.id));
      if (label) panel.context.append(` · ${label}`);
    }
    panel.context.hidden = !party;
    panel.context.dataset.context = key;
  }
}

function renderPanel(mode, panel, catalogue) {
  const choices = [["", "Автовыбор"]];
  for (const party of catalogue?.parties || []) {
    if (mode === "calc" && party.street_code !== "ul3") continue;
    choices.push([party.id, `№ ${party.id} · ${party.street}`]);
  }
  if (panel.id && !choices.some(([id]) => id === panel.id)) choices.push([panel.id, `№ ${panel.id}`]);
  setOptions(panel.select, choices, panel.id);

  let view = overview?.[mode];
  const expectedId = panel.id || overview?.auto?.[mode];
  if ((view?.party?.id || null) !== (expectedId || null)) {
    view = { party: expectedId ? { id: expectedId } : null, status: "pending" };
  }
  renderContext(panel, view?.party);
  const message = connectionLost ? "Связь с сервером прервалась." : {
    pending: "Загрузка данных партии…",
    stale: "Показываем последние полученные данные партии.",
    not_found: "Публичный лог партии не найден.",
    unavailable: "Данные партии временно недоступны.",
    wrong_street: "Калькулятор доступен для партий на Сумеречном переулке.",
    empty: mode === "calc" ? "Сейчас на Сумраке нет открытых партий." : "Сейчас нет открытых партий, в которых возможен мороз.",
    ready: "",
  }[view?.status] ?? "Загрузка данных партии…";
  showText(panel.status, message);

  const data = view?.data;
  let freezeView = null;
  if (panel.turnSelect) {
    const turns = data ? [...data.turns] : [];
    if (data?.upcoming && !turns.some(({ id }) => id === data.upcoming.id)) turns.push(data.upcoming);
    const options = [["", "Текущий ход"], ...turns.map((turn) => [turn.id, turnLabel(turn, turn.id === data.upcoming?.id)])];
    const selected = turns.find(({ id }) => id === panel.turn);
    if (panel.turn && !selected) options.push([panel.turn, `Ход ${panel.turn.split(":").at(-1)}`]);
    setOptions(panel.turnSelect, options, panel.turn);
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
  if (suspended || document.hidden) return;
  const active = new AbortController();
  request = active;
  const started = performance.now();
  let timedOut = false;
  const watchdog = setTimeout(() => {
    timedOut = true;
    active.abort();
  }, 5000);
  try {
    const query = new URLSearchParams();
    for (const [mode, panel] of Object.entries(panels)) {
      if (panel.id) query.set(mode, panel.id);
    }
    const suffix = query.size ? `?${query}` : "";
    const response = await fetch(`${apiBase}/api/v1/overview${suffix}`, { signal: active.signal, cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (active.signal.aborted) return;
    overview = data;
    if (Number.isFinite(data.poll_interval_ms) && data.poll_interval_ms > 0) interval = data.poll_interval_ms;
    connectionLost = false;
    render();
  } catch (error) {
    if (!active.signal.aborted || timedOut) {
      connectionLost = true;
      render();
    }
  } finally {
    clearTimeout(watchdog);
    request = null;
    if (!suspended && !document.hidden) {
      const delay = active.signal.aborted && !timedOut ? 0 : Math.max(0, interval - (performance.now() - started));
      timer = setTimeout(poll, delay);
    }
  }
}

function refreshNow() {
  clearTimeout(timer);
  if (request) request.abort();
  else if (!suspended && !document.hidden) void poll();
}

for (const panel of Object.values(panels)) {
  function choose(id) {
    panel.id = id;
    panel.turn = "";
    panel.input.value = id;
    showText(panel.inputStatus, "");
    render();
    refreshNow();
  }

  panel.select.addEventListener("change", () => choose(panel.select.value));
  panel.input.addEventListener("input", () => showText(panel.inputStatus, ""));
  panel.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = panel.input.value.trim();
    if (!/^[1-9][0-9]{0,18}$/.test(id)) {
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

document.addEventListener("visibilitychange", refreshNow);
window.addEventListener("pagehide", () => {
  suspended = true;
  clearTimeout(timer);
  request?.abort();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    suspended = false;
    refreshNow();
  }
});
refreshNow();
