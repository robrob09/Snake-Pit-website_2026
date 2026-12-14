import { setupTimeoutFeed } from "./timeout-feed.js";
import { disclosure } from "./tool-elements.js";

const toggle = document.querySelector(".timeout-toggle");
const action = document.querySelector("#timeout-action");
const panel = document.querySelector("#player-timeouts");
const feed = setupTimeoutFeed(panel);

function syncFeed() {
  feed.setVisible(!panel.inert && !document.hidden);
}

// A shorter page would clamp the scroll position during collapse. Release
// the extra space as the reader scrolls back up, without scrolling for them.
function keepPosition() {
  if (!panel.inert) {
    document.body.style.minHeight = "";
    return;
  }
  const y = window.scrollY;
  document.body.style.minHeight = y > 0 ? `calc(100dvh + ${y}px)` : "";
  if (y > 0) window.addEventListener("scroll", keepPosition, { once: true, passive: true });
}

disclosure(toggle, (expanded) => {
  action.textContent = expanded ? "Скрыть" : "Показать";
  if (!expanded) keepPosition();
  syncFeed();
});

document.addEventListener("visibilitychange", syncFeed);
window.addEventListener("pagehide", () => feed.setVisible(false));
window.addEventListener("pageshow", syncFeed);
window.addEventListener("online", feed.refresh);
