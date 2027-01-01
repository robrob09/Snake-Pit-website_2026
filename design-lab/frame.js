const root = document.documentElement;
const header = document.querySelector(".site-header");
const main = document.querySelector("main");
const page = location.pathname.split("/").pop() || "index.html";
const eligible = new Set(["developments.html", "party.html", "calculator.html", "freeze.html", "timeouts.html"]);
const height = (element) => element?.getBoundingClientRect().height || 0;
const bottom = (element) => element?.getBoundingClientRect().bottom;
let mode = root.dataset.labMode;
let scrollMode = root.dataset.labScroll;
let scheduled = 0;
let lastReport = "";
let budget = null;

function normalHeaderHeight() {
  const copy = header.cloneNode(true);
  copy.classList.remove("is-lab-compact");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    position: "fixed", left: "-10000px", top: "0", width: "100%", visibility: "hidden",
  });
  document.body.append(copy);
  const result = height(copy);
  copy.remove();
  return result;
}

function regularLogRowsHeight(stream) {
  const copy = stream.cloneNode(false);
  const list = stream.querySelector(".party-live__messages").cloneNode(false);
  list.removeAttribute("data-filtered");
  const rows = [...stream.querySelectorAll(".party-live__message")].slice(0, 6);
  list.append(...rows.map((row) => row.cloneNode(true)));
  copy.removeAttribute("hidden");
  copy.removeAttribute("tabindex");
  copy.append(list);
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    position: "fixed", left: "-10000px", top: "0", visibility: "hidden",
    width: `${stream.getBoundingClientRect().width}px`, height: "auto",
    maxHeight: "none", overflow: "scroll", scrollbarGutter: "stable",
  });
  copy.style.setProperty("overflow", "scroll", "important");
  document.body.append(copy);
  const result = [...list.children].slice(0, 5).reduce((sum, row) => sum + height(row), 0);
  copy.remove();
  return result;
}

function requiredHeight(normalHeader) {
  budget = null;
  if (!eligible.has(page)) return null;
  if (page === "party.html") {
    const roster = document.querySelector("[data-live-roster]:not([hidden])");
    const stream = document.querySelector("[data-live-scroll]:not([hidden])");
    const rows = [...(stream?.querySelectorAll(".party-live__message") || [])].slice(0, 5);
    if (!roster || !stream || !rows.length) return null;
    const heading = height(roster.querySelector(".party-roster__heading"));
    const expanded = roster.querySelector(".party-roster__toggle").getAttribute("aria-expanded") === "true";
    const firstCard = expanded ? height(roster.querySelector("[data-live-players] > li")) : 0;
    const splitter = expanded ? (matchMedia("(pointer: coarse)").matches ? 44 : 32) : 0;
    const filter = height(document.querySelector(".party-live__filter"));
    const borders = parseFloat(getComputedStyle(stream).borderTopWidth) +
      parseFloat(getComputedStyle(stream).borderBottomWidth);
    budget = {
      "Шапка": normalHeader, "Заголовок игроков": heading, "Ряд игроков": firstCard,
      "Разделитель": splitter, "Фильтр": filter, "Границы": borders,
      "Первые пять строк": regularLogRowsHeight(stream), "Промежутки": expanded ? 24 : 12,
      "Запас снизу": 12,
    };
    return Math.ceil(Object.values(budget).reduce((sum, value) => sum + value, 0));
  }
  const start = main.getBoundingClientRect().top;
  let target;
  if (page === "developments.html") target = document.querySelectorAll(".tool-choice")[2];
  if (page === "timeouts.html") target = document.querySelectorAll(".timeout-row")[1];
  if (page === "calculator.html") target = document.querySelectorAll(".party-table tbody tr")[2];
  if (page === "freeze.html") target = [...document.querySelectorAll(".party-freeze-group")].at(-1);
  if (!target || !target.getClientRects().length) return null;
  // Compact mode can add top clearance. Normalize it to the regular layout.
  const padding = parseFloat(getComputedStyle(main).paddingTop) || 0;
  const regularPadding = Math.min(56, Math.max(24, innerWidth * .04));
  budget = {
    "Шапка": normalHeader,
    "Содержимое до контрольной строки": bottom(target) - start - padding + regularPadding,
    "Запас снизу": 12,
  };
  return Math.ceil(Object.values(budget).reduce((sum, value) => sum + value, 0));
}

function update() {
  scheduled = 0;
  if (!header || !main) return;
  const normal = normalHeaderHeight();
  const required = requiredHeight(normal);
  const compact = eligible.has(page) && (mode === "compact" ||
    (mode === "auto" && required !== null && innerHeight < required));
  const previous = header.classList.contains("is-lab-compact");
  const nextScroll = page === "party.html" &&
    (scrollMode === "page" || (scrollMode === "auto" && compact)) ? "page" : "pane";
  const changed = previous !== compact || (root.dataset.logScroll || "pane") !== nextScroll;
  const anchor = changed && scrollY > 0 ? document.elementFromPoint(innerWidth / 2, Math.min(70, innerHeight / 3)) : null;
  const anchorTop = anchor?.getBoundingClientRect().top;
  header.classList.toggle("is-lab-compact", compact);
  root.style.setProperty("--nav-height", `${normal}px`);
  root.dataset.logScroll = nextScroll;
  if (changed) {
    if (anchor?.isConnected) window.scrollBy(0, anchor.getBoundingClientRect().top - anchorTop);
    window.dispatchEvent(new Event("log-scroll-mode-change"));
    window.dispatchEvent(new Event("resize-layout-lab"));
  }
  const report = {
    type: "lab-report", page, normal, required, compact, scroll: nextScroll,
    viewport: innerHeight, width: innerWidth, clearance: compact ? 54 : normal, mode, scrollMode,
    budget: budget && Object.fromEntries(Object.entries(budget).map(([key, value]) => [key, Math.round(value * 10) / 10])),
  };
  window.__layoutLabReport = report;
  const key = JSON.stringify(report);
  if (key !== lastReport) {
    lastReport = key;
    parent.postMessage(report, location.origin);
  }
}

function schedule() {
  if (!scheduled) scheduled = requestAnimationFrame(update);
}

window.addEventListener("resize", schedule);
window.addEventListener("load", schedule);
new MutationObserver(schedule).observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
document.fonts?.ready.then(schedule);
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== parent || !event.data) return;
  if (event.data.type === "lab-settings") {
    mode = event.data.mode;
    scrollMode = event.data.scroll;
    schedule();
  }
  if (event.data.type === "lab-show-log") {
    const splitter = document.querySelector(".party-splitter");
    const target = splitter?.getClientRects().length ? splitter : document.querySelector(".party-live__filter");
    target?.scrollIntoView({ block: "start" });
  }
});

document.addEventListener("click", (event) => {
  const link = event.target.closest("a[href]");
  if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
      event.shiftKey || event.altKey) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin) {
    event.preventDefault();
    return;
  }
  if (url.pathname === location.pathname) return;
  event.preventDefault();
  parent.postMessage({ type: "lab-navigate", path: url.pathname.split("/").pop(), hash: url.hash }, location.origin);
}, true);
schedule();
