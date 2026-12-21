import { node, playerRoles } from "./tool-elements.js";

export const marks = {
  citizen: ["Мир", "Точный мир"],
  mafia: ["Маф", "Точная мафия"],
  maniac: ["Ман", "Точный маньяк"],
  yakuza: ["Як", "Точно якудза"],
};
const roleFactions = {
  citizen: "citizen", child: "citizen", commissioner: "citizen", sergeant: "citizen",
  doctor: "citizen", sheriff: "citizen", guard: "citizen",
  mafia: "mafia", boss: "mafia", hooligan: "mafia", lawyer: "mafia",
  maniac: "maniac", ninja: "yakuza", samurai: "yakuza", yakuza: "yakuza",
};
export const playerFaction = (role, mark) => Object.hasOwn(roleFactions, role) ? roleFactions[role] :
  Object.hasOwn(marks, mark) ? mark : "";

export function availableMarks(party, players = []) {
  if (Array.isArray(party?.mark_options)) return party.mark_options.filter((key) => Object.hasOwn(marks, key));
  // Full snapshots from older APIs still describe the starting roles.
  if (typeof party?.constructor !== "boolean") return Object.keys(marks);
  const announced = Object.entries(party.announced_roles || {}).filter(([, count]) => count > 0);
  let allowed;
  if (announced.length) {
    allowed = new Set(announced.map(([role]) => roleFactions[role]).filter(Boolean));
    if (!party.complete || announced.reduce((sum, [, count]) => sum + count, 0) < players.length) allowed.add("citizen");
    if (announced.some(([role]) => !Object.hasOwn(roleFactions, role))) allowed = new Set(Object.keys(marks));
  } else if (party.constructor || !["ul1", "ul2", "ul3", "ul4", "ul5"].includes(party.street_code)) {
    allowed = new Set(Object.keys(marks));
  } else {
    allowed = new Set(["citizen", "mafia"]);
    if (party.street_code === "ul5") allowed.add("yakuza");
    if (["ul2", "ul3"].includes(party.street_code) &&
        (!party.complete || players.length >= (party.street_code === "ul2" ? 12 : 9))) allowed.add("maniac");
  }
  for (const player of players) if (roleFactions[player.role]) allowed.add(roleFactions[player.role]);
  return [...allowed];
}
const roleShort = {
  citizen: "Мир", child: "Дит", mafia: "Маф", boss: "Босс", commissioner: "Ком",
  sergeant: "Серж", doctor: "Врач", maniac: "Ман", hooligan: "Хул", lawyer: "Адв",
  sheriff: "Шер", guard: "Охр", ninja: "Нин", samurai: "Сам", yakuza: "Як",
};
export const markStorageKey = (id) => `snakepit-player-marks-v1:${id}`;

export function readMarks(id) {
  try {
    const saved = JSON.parse(localStorage.getItem(markStorageKey(id)) || "{}");
    return Object.assign(Object.create(null), Object.fromEntries(
      Object.entries(saved).filter(([, value]) => Object.hasOwn(marks, value))));
  } catch { return Object.create(null); }
}

export function saveMarks(id, values) {
  try { localStorage.setItem(markStorageKey(id), JSON.stringify(values)); return true; }
  catch { return false; }
}

export function changeMark(id, name, value, fallback) {
  const apply = (values) => {
    if (Object.hasOwn(marks, value)) values[name] = value;
    else delete values[name];
    return values;
  };
  const latest = apply(readMarks(id));
  return saveMarks(id, latest) ? latest : apply(Object.assign(Object.create(null), fallback));
}

let menuNumber = 0;
let fitOpenMenu = null;
window.addEventListener("resize", () => fitOpenMenu?.());
document.addEventListener("scroll", () => fitOpenMenu?.(), { capture: true, passive: true });
window.visualViewport?.addEventListener("resize", () => fitOpenMenu?.());

export function createMarkControl(nickname, revealedRole, mark, onChange, onDisplay, { triggerContent } = {}) {
  const control = node("button");
  control.type = "button";
  control.className = triggerContent ? "party-calc-player" : "party-roster__mark";
  control.setAttribute("aria-haspopup", "menu");
  control.setAttribute("aria-expanded", "false");
  const summary = triggerContent || node("span");
  control.append(summary);

  const menu = node("div");
  menu.id = `player-mark-menu-${++menuNumber}`;
  menu.className = "party-mark-menu";
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "menu");
  control.setAttribute("popovertarget", menu.id);
  control.setAttribute("aria-controls", menu.id);
  const wrapper = node("div");
  wrapper.className = "party-mark-control";
  wrapper.append(control, menu);

  const options = new Map();
  let available = new Set(Object.keys(marks));
  for (const [value, label] of [...Object.entries(marks).map(([key, [, text]]) => [key, text]), ["", "Снять метку"]]) {
    const option = node("button", label);
    option.type = "button";
    option.dataset.mark = value;
    option.setAttribute("role", "menuitemradio");
    option.tabIndex = -1;
    option.addEventListener("click", () => {
      if (value && !available.has(value)) return;
      menu.hidePopover();
      control.focus({ preventScroll: true });
      onChange(value);
      display(value);
    });
    menu.append(option);
    options.set(value, option);
  }
  function display(value) {
    mark = available.has(value) ? value : "";
    if (!triggerContent) summary.textContent = roleShort[revealedRole] || marks[mark]?.[0] || "?";
    control.dataset.mark = mark;
    control.dataset.faction = playerFaction(revealedRole, mark);
    control.title = [playerRoles[revealedRole] ? `Роль: ${playerRoles[revealedRole]}` : "Роль неизвестна",
      mark ? `Ваша метка: ${marks[mark][1]}` : "Без метки", "Изменить метку"].join(" · ");
    for (const [key, option] of options) {
      option.hidden = Boolean(key && !available.has(key));
      option.setAttribute("aria-checked", String(mark === key));
    }
    if (menu.matches(":popover-open") && document.activeElement?.hidden) options.get(mark).focus();
    onDisplay(mark);
  }

  function fit() {
    if (!menu.matches(":popover-open")) return;
    const bounds = control.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? window.innerWidth);
    const bottom = top + (viewport?.height ?? window.innerHeight);
    if (!control.isConnected || bounds.bottom < top || bounds.top > bottom || !bounds.width) {
      menu.hidePopover();
      return;
    }
    menu.style.width = `${Math.min(220, right - left - 16)}px`;
    const above = Math.max(0, bounds.top - top - 8);
    const below = Math.max(0, bottom - bounds.bottom - 8);
    const height = menu.scrollHeight + 2;
    const openAbove = below < height && above > below;
    const visibleHeight = Math.min(height, openAbove ? above : below);
    menu.style.maxHeight = `${visibleHeight}px`;
    const preferredLeft = triggerContent ? bounds.left : bounds.right - menu.offsetWidth;
    menu.style.left = `${Math.max(left + 8, Math.min(preferredLeft, right - menu.offsetWidth - 8))}px`;
    menu.style.top = `${openAbove ? bounds.top - 6 - visibleHeight : bounds.bottom + 6}px`;
  }

  control.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    menu.showPopover();
  });
  menu.addEventListener("toggle", (event) => {
    const open = event.newState === "open";
    control.setAttribute("aria-expanded", String(open));
    if (open) {
      fitOpenMenu = fit;
      fit();
      options.get(mark).focus({ preventScroll: true });
    } else if (fitOpenMenu === fit) {
      fitOpenMenu = null;
    }
  });
  menu.addEventListener("keydown", (event) => {
    const buttons = [...options.values()].filter((option) => !option.hidden);
    const index = buttons.indexOf(document.activeElement);
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      event.stopPropagation();
      menu.hidePopover();
      control.focus({ preventScroll: true });
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 :
        (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
    }
  });

  function setName(name) {
    control.setAttribute("aria-label", `Метка игрока ${name}`);
    menu.setAttribute("aria-label", `Метка игрока ${name}`);
  }
  setName(nickname);
  display(mark);
  return {
    element: wrapper,
    trigger: control,
    update(name, role, value, allowed = Object.keys(marks)) {
      available = new Set(allowed);
      revealedRole = role;
      setName(name);
      display(value);
    },
  };
}

export function reconcileChildren(parent, desired) {
  const keep = new Set(desired);
  for (const child of [...parent.children]) if (!keep.has(child)) child.remove();
  desired.forEach((child, index) => {
    const current = parent.children[index];
    if (current !== child) parent.insertBefore(child, current || null);
  });
}
