import { node, playerRoles } from "./tool-elements.js";

export const marks = {
  citizen: ["Мир", "Точный мир"],
  mafia: ["Маф", "Точная мафия"],
  maniac: ["Ман", "Точный маньяк"],
};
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

export function createMarkControl(nickname, revealedRole, mark, onChange, onDisplay) {
  const control = node("select");
  control.className = "party-roster__mark";
  control.setAttribute("aria-label", `Метка игрока ${nickname}`);
  const summary = node("option");
  summary.value = "__current__";
  summary.disabled = true;
  summary.hidden = true;
  control.append(summary);
  for (const [value, text] of [["", "Снять метку"], ...Object.entries(marks).map(([key, [, label]]) => [key, label])]) {
    const option = node("option", text);
    option.value = value;
    control.append(option);
  }
  function display(value, forceSelection = false) {
    const text = `${roleShort[revealedRole] || marks[value]?.[0] || "?"} ▾`;
    if (summary.textContent !== text) summary.textContent = text;
    if (forceSelection || document.activeElement !== control) control.value = "__current__";
    control.dataset.mark = value || "";
    control.title = [playerRoles[revealedRole] ? `Роль: ${playerRoles[revealedRole]}` : "Роль неизвестна",
      value ? `Ваша метка: ${marks[value][1]}` : "Без метки", "Нажмите, чтобы изменить метку"].join(" · ");
    onDisplay(value);
  }
  control.addEventListener("change", () => {
    const value = control.value;
    onChange(value);
    display(value, true);
  });
  display(mark, true);
  return {
    element: control,
    update(name, role, value) {
      nickname = name;
      revealedRole = role;
      control.setAttribute("aria-label", `Метка игрока ${nickname}`);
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
