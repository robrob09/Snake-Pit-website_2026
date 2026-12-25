import { nameKey, nicknames } from "./nicknames.js";
import { node, showText } from "./tool-elements.js";

export function setupPlayerFilter(panel) {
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
    showText(note, players.length && !found ? "Совпадений нет." : "");
  }

  function update() {
    terms = nicknames(input.value).map(nameKey);
    refresh();
  }

  function setParty() {
    input.value = "";
    update();
  }

  input.addEventListener("input", update);
  return { refresh, setParty };
}
