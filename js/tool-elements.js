export const apiBase = (import.meta.env.VITE_API_BASE_URL || (
  import.meta.env.DEV ? "http://127.0.0.1:8000" : "https://api.snakepit.ru"
)).replace(/\/$/, "");

export const moscowDate = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

export const playerStatuses = {
  alive: "В игре", pending_jail: "Ожидает посадки", jailed: "В тюрьме",
  dead: "Погиб", timeout: "Тайм-аут", left: "Покинул партию",
};

export const playerRoles = {
  citizen: "Честный", child: "Дитя босса", mafia: "Мафия", boss: "Босс",
  commissioner: "Комиссар", sergeant: "Сержант", doctor: "Врач", maniac: "Маньяк",
  hooligan: "Хулиган", lawyer: "Адвокат", sheriff: "Шериф", guard: "Телохранитель",
  ninja: "Ниндзя", samurai: "Самурай", yakuza: "Якудза",
};

export function isTwilight(party) {
  return party.street_code === "ul3" || (!party.street_code && party.street === "Сумеречный переулок");
}

export function node(tag, value) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  return element;
}

export function showText(element, value) {
  if (element.textContent !== value) element.textContent = value;
  if (element.hidden !== !value) element.hidden = !value;
}

export function disclosure(button, onChange) {
  const content = document.getElementById(button.getAttribute("aria-controls"));
  function setExpanded(expanded) {
    button.setAttribute("aria-expanded", String(expanded));
    content.inert = !expanded;
    content.setAttribute("aria-hidden", String(!expanded));
    onChange?.(expanded);
  }
  button.addEventListener("click", () => setExpanded(content.inert));
  content.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    button.focus({ preventScroll: true });
    setExpanded(false);
  });
  return setExpanded;
}

export function partyLink(id) {
  const link = node("a", `№ ${id}`);
  link.href = `https://www.mafiaonline.ru/log/${encodeURIComponent(id)}`;
  return link;
}

export function renderPartyContext(element, party) {
  const label = party.is_over ? (party.state === "stopped" ? "Остановлена" : "Завершена") :
    party.is_over === false ? "В игре" : "";
  const key = JSON.stringify([party.id, party.street, label]);
  if (element.dataset.context === key) return;
  element.dataset.context = key;
  const title = node("span");
  title.append(partyLink(party.id));
  if (party.street) title.append(` · ${party.street}`);
  const state = node("span", label);
  state.className = "party-state";
  if (party.is_over === false) state.classList.add("party-state--live");
  element.replaceChildren(title, state);
}
