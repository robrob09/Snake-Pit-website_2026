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

export function node(tag, value) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  return element;
}

export function showText(element, value) {
  if (element.textContent !== value) element.textContent = value;
  element.hidden = !value;
}

export function partyLink(id) {
  const link = node("a", `№ ${id}`);
  link.href = `https://www.mafiaonline.ru/log/${encodeURIComponent(id)}`;
  return link;
}

export function renderPartyContext(element, party) {
  const label = party ? [party.street, party.is_over && (party.state === "stopped" ? "остановлена" : "завершена")]
    .filter(Boolean).join(" · ") : "";
  const key = JSON.stringify([party?.id, label]);
  if (element.dataset.context !== key) {
    element.replaceChildren();
    if (party) {
      element.append(partyLink(party.id));
      if (label) element.append(` · ${label}`);
    }
    element.hidden = !party;
    element.dataset.context = key;
  }
}
