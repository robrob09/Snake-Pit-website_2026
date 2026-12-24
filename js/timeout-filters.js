import { nicknames } from "./nicknames.js";
import { node, showText } from "./tool-elements.js";

function chipList(container, names, onRemove) {
  container.replaceChildren(...names.map((name, index) => {
    const button = node("button", name);
    button.type = "button";
    button.setAttribute("aria-label", `Удалить ник ${name}`);
    button.addEventListener("click", () => onRemove(index));
    return button;
  }));
}

function collect(input, existing, error) {
  const values = nicknames([...existing, input.value].join(","));
  if (values.length > 20 || values.some((name) => [...name].length > 160)) {
    input.setAttribute("aria-invalid", "true");
    showText(error, "Укажите до 20 ников длиной до 160 символов каждый.");
    return null;
  }
  input.removeAttribute("aria-invalid");
  showText(error, "");
  return values;
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("snakepit-timeouts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("settings");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
}

export function setupFilters(panel, onChange) {
  const find = (selector) => panel.querySelector(selector);
  const search = find("[data-timeout-form]");
  const input = search.elements.nickname;
  const clear = find("[data-timeout-clear]");
  const error = find("[data-timeout-error]");
  const mine = find("[data-mine]");
  const toggle = find("[data-toggle-filters]");
  const form = find("#my-names");
  const roster = find(".timeout-roster");
  const alias = form.elements.alias;
  const message = form.querySelector('[role="alert"]');
  let pinned = [];
  let saved = [];
  let database;
  let delay;
  let lastQuery = JSON.stringify([[], []]);

  function refresh(force = false) {
    clearTimeout(delay);
    clear.hidden = !mine.checked && !pinned.length && !input.value;
    const names = collect(input, pinned, error);
    const participants = mine.checked ? collect(alias, saved, message) : [];
    if (!names || !participants) return;
    toggle.classList.toggle("is-active", participants.length > 0);
    if (mine.checked && !participants.length) {
      showText(message, "Введите хотя бы один свой ник, чтобы отфильтровать ленту.");
    }
    const key = JSON.stringify([names, participants]);
    if (!force && key === lastQuery) return;
    lastQuery = key;
    onChange(names, participants);
  }

  function live(field, validation) {
    field.addEventListener("input", () => {
      field.removeAttribute("aria-invalid");
      showText(validation, "");
      clearTimeout(delay);
      delay = setTimeout(refresh, 400);
    });
  }

  function searchNames(adding = false, force = false) {
    const values = collect(input, pinned, error);
    if (!values) return input.focus({ preventScroll: true });
    pinned = adding || values.length > 1 ? values : [];
    input.value = pinned.length ? "" : values[0] || "";
    chipList(find("[data-search-chips]"), pinned, (index) => {
      pinned.splice(index, 1);
      searchNames(true);
    });
    input.focus({ preventScroll: true });
    refresh(force);
  }

  live(input, error);
  search.addEventListener("submit", (event) => {
    event.preventDefault();
    searchNames(false, true);
  });
  find("[data-search-add]").addEventListener("click", () => searchNames(true));

  function drawAliases() {
    chipList(find("[data-my-chips]"), saved, (index) => {
      saved.splice(index, 1);
      persist();
      refresh();
      alias.focus({ preventScroll: true });
    });
  }

  function storageError() {
    showText(message, "Не удалось сохранить ники. Изменения действуют до перезагрузки страницы.");
  }

  function persist() {
    drawAliases();
    try {
      const tx = database.transaction("settings", "readwrite");
      tx.onabort = storageError;
      const store = tx.objectStore("settings");
      if (saved.length) store.put(saved, "aliases");
      else store.delete("aliases");
    } catch {
      storageError();
    }
  }

  function addAlias() {
    if (!alias.value.trim()) return;
    const values = collect(alias, saved, message);
    if (!values?.length) return;
    saved = values;
    alias.value = "";
    persist();
    refresh();
  }

  live(alias, message);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    addAlias();
    alias.focus({ preventScroll: true });
  });
  alias.addEventListener("change", addAlias);
  window.addEventListener("pagehide", addAlias);
  toggle.addEventListener("click", () => {
    form.hidden = !form.hidden;
    toggle.setAttribute("aria-expanded", String(!form.hidden));
    if (form.hidden && mine.checked && !saved.length && !alias.value.trim()) {
      mine.checked = false;
      roster.hidden = true;
      refresh();
    }
  });
  mine.checked = false;
  mine.addEventListener("change", () => {
    roster.hidden = !mine.checked;
    if (mine.checked && !saved.length) alias.focus();
    refresh();
  });
  clear.addEventListener("click", () => {
    input.value = alias.value = "";
    pinned = [];
    mine.checked = false;
    roster.hidden = true;
    alias.removeAttribute("aria-invalid");
    showText(message, "");
    searchNames();
  });

  // Loading preferences never activates the filter or sends the saved list.
  mine.disabled = true;
  openDatabase().then((db) => {
    database = db;
    db.onversionchange = () => db.close();
    const read = db.transaction("settings").objectStore("settings").get("aliases");
    read.onsuccess = () => {
      saved = Array.isArray(read.result) ? read.result : [];
      drawAliases();
      mine.disabled = false;
    };
    read.onerror = storageError;
    read.transaction.onabort = () => { mine.disabled = false; };
  }).catch(() => {
    mine.disabled = false;
    storageError();
  });
  drawAliases();
}
