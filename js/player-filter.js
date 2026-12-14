import { nameKey, nicknames } from "./nicknames.js";
import { node, showText } from "./tool-elements.js";

const storageKey = "snakepit-player-filter";

export function setupPlayerFilter(panel) {
  let partyId = "";
  let terms = [];
  const field = panel.element.querySelector("[data-player-filter]");
  const input = node("input");
  input.type = "search";
  input.autocomplete = "off";
  input.setAttribute("aria-label", "Поиск по никам и псевдонимам");
  input.placeholder = "Ники и псевдонимы через запятую";
  const note = node("p");
  note.className = "party-status";
  note.setAttribute("role", "status");
  field.append(input, note);

  function refresh() {
    const players = panel.element.querySelectorAll("[data-player-name]");
    field.hidden = !players.length;
    let found = 0;
    for (const item of players) {
      const key = nameKey(item.dataset.playerName);
      item.hidden = terms.length > 0 && !terms.some((term) => key.includes(term));
      if (!item.hidden) found++;
    }
    for (const group of panel.element.querySelectorAll(".party-freeze-group, .party-table")) {
      group.hidden = !group.querySelector("[data-player-name]:not([hidden])");
    }
    showText(note, players.length && !found ? "Совпадений нет." : "");
  }

  function update() {
    terms = nicknames(input.value).map(nameKey);
    refresh();
  }

  function setParty(id) {
    partyId = id;
    input.value = "";
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey));
      if (id && saved?.id === id && typeof saved.query === "string") input.value = saved.query;
      else sessionStorage.removeItem(storageKey);
    } catch { /* The filter still works when storage is disabled. */ }
    update();
  }

  input.addEventListener("input", () => {
    update();
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ id: partyId, query: input.value }));
    } catch { /* The filter still works when storage is disabled. */ }
  });
  return { refresh, setParty };
}
