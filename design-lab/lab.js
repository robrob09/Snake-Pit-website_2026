const $ = (id) => document.getElementById(id);
const pages = new Set([...$("page").options].map((option) => option.value));
const presets = {
  phone: [390, 844, false, 50],
  half: [390, 844, true, 50],
  low: [412, 915, true, 35],
  wide: [768, 1024, true, 50],
};
let scale = 1;
let currentPage = $("page").value;
let screen = null;
const send = (data) => $("site").contentWindow?.postMessage(data, location.origin);

function dimensions() {
  const width = Math.max(240, Number($("width").value) || 390);
  const height = Math.max(160, Number($("height").value) || 844);
  const split = $("split").checked;
  const share = Number($("share").value);
  const browser = split ? Math.max(114, Math.min(height - 46, Math.floor((height - 6) * share / 100))) : height;
  return { width, height, split, share, siteHeight: browser - 34, appHeight: split ? height - browser - 6 : 0 };
}

function renderDevice() {
  screen = dimensions();
  const { width, height, split, share, siteHeight, appHeight } = screen;
  const stage = $("stage");
  const style = getComputedStyle(stage);
  const available = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  scale = Math.min(1, available / width, 760 / height);
  const device = $("device");
  Object.assign(device.style, { width: `${width}px`, height: `${height}px`, transform: `scale(${scale})` });
  Object.assign($("scaled").style, { width: `${width * scale}px`, height: `${height * scale}px` });
  Object.assign($("site").style, { width: `${width}px`, height: `${siteHeight}px` });
  $("other-app").style.height = `${appHeight}px`;
  $("other-app").hidden = $("divider").hidden = !split;
  $("share").disabled = !split;
  $("share-label").value = `${share}%`;
  $("scale").textContent = `${Math.round(scale * 100)}% · ${width} × ${height} px`;
  $("viewport").textContent = `${width} × ${siteHeight} px`;
}

function navigate(path, hash = "") {
  if (!pages.has(path)) return;
  currentPage = path;
  $("page").value = path;
  const query = new URLSearchParams({
    layoutLab: "1", labMode: $("mode").value, labScroll: $("scroll").value,
  });
  if (["party.html", "calculator.html", "freeze.html"].includes(path)) query.set("party", "101");
  $("site").src = `/${path}?${query}${hash}`;
  $("show-log").disabled = $("new-message").disabled = path !== "party.html";
  for (const id of ["normal", "threshold", "decision", "flow"]) $(id).textContent = "—";
  $("reason").textContent = "Загрузка страницы.";
}

function settings() {
  send({ type: "lab-settings", mode: $("mode").value, scroll: $("scroll").value });
}

for (const id of ["width", "height", "split", "share"]) $(id).addEventListener("input", renderDevice);
$("page").addEventListener("change", () => navigate($("page").value));
for (const id of ["mode", "scroll"]) $(id).addEventListener("change", settings);
for (const button of document.querySelectorAll("[data-preset]")) {
  button.addEventListener("click", () => {
    const [width, height, split, share] = presets[button.dataset.preset];
    $("width").value = width;
    $("height").value = height;
    $("split").checked = split;
    $("share").value = share;
    renderDevice();
  });
}

const divider = $("divider");
let drag = null;
divider.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  drag = event.pointerId;
  divider.setPointerCapture(drag);
});
divider.addEventListener("pointermove", (event) => {
  if (drag !== event.pointerId) return;
  const y = (event.clientY - $("device").getBoundingClientRect().top) / scale;
  $("share").value = Math.round((y + 3) / (screen.height - 6) * 100);
  renderDevice();
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  divider.addEventListener(type, () => { drag = null; });
}

$("show-log").addEventListener("click", () => send({ type: "lab-show-log" }));
$("new-message").addEventListener("click", () => send({ type: "lab-message" }));
$("site").addEventListener("load", settings);
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== $("site").contentWindow) return;
  const data = event.data;
  if (data?.type === "lab-navigate") navigate(data.path, data.hash);
  if (data?.type !== "lab-report" || data.page !== currentPage) return;
  $("normal").textContent = `${data.normal} px`;
  $("threshold").textContent = data.required === null ? "—" : `< ${data.required} px`;
  $("decision").textContent = data.compact ? "Компактная" : "Обычная";
  $("flow").textContent = data.compact ? "0 px" : `${data.normal} px`;
  $("calculation").hidden = !data.budget;
  $("budget").replaceChildren();
  for (const [label, value] of Object.entries(data.budget || {})) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const size = document.createElement("dd");
    term.textContent = label;
    size.textContent = `${value} px`;
    row.append(term, size);
    $("budget").append(row);
  }
  const eligible = !["index.html", "news.html", "disclaimer.html"].includes(currentPage);
  $("reason").textContent = !eligible ? "Для этой страницы сохраняем обычную навигацию." :
    $("mode").value !== "auto" ? "Включён ручной режим сравнения." :
      data.required === null ? "Ожидаем содержимое для измерения." :
        data.compact ? `Окно ниже порога. Кнопки остаются поверх страницы. Зона защиты сверху ${data.clearance} px.` :
          "Высоты достаточно для выбранного содержимого. Шапка остаётся обычной.";
  if (currentPage === "party.html") $("reason").textContent +=
    data.scroll === "page" ? " Прокрутка всей страницы." : " Прокрутка внутри лога.";
});
new ResizeObserver(renderDevice).observe($("stage"));
renderDevice();
navigate(currentPage);
