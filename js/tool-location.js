export const partyIdPattern = /^[1-9][0-9]{0,18}$/;
const turnPattern = /^(?:day|auto_night|night_result):[1-9][0-9]{0,8}$/;
const links = [...document.querySelectorAll("[data-party-link]")].map((link) => [link, link.getAttribute("href")]);

export function readPartyLocation() {
  const search = new URLSearchParams(location.search);
  const id = search.get("party") || "";
  const turn = search.get("turn") || "";
  return partyIdPattern.test(id) ? { id, turn: turnPattern.test(turn) ? turn : "" } : { id: "", turn: "" };
}

function setPartyParams(search, id, turn) {
  if (id) search.set("party", id);
  else search.delete("party");
  if (id && turn) search.set("turn", turn);
  else search.delete("turn");
}

export function savePartyLocation(id, turn) {
  const url = new URL(location.href);
  setPartyParams(url.searchParams, id, turn);
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}

// The live log starts in automatic mode on a fresh visit or reload. Preserve
// a manual choice when the browser restores this particular history entry.
export function saveLiveSelection(id) {
  history.replaceState({ ...history.state, snakeLiveParty: id }, "");
}

export function restoredLiveSelection() {
  const navigation = performance.getEntriesByType("navigation")[0];
  const id = navigation?.type === "back_forward" ? history.state?.snakeLiveParty : "";
  return typeof id === "string" && partyIdPattern.test(id) ? id : "";
}

const directoryBack = document.querySelector(".tools-back");
directoryBack?.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || history.length < 2 || !document.referrer) return;
  const referrer = new URL(document.referrer);
  const destination = new URL(directoryBack.href);
  if (referrer.origin !== location.origin || referrer.pathname !== destination.pathname ||
      destination.origin !== location.origin) return;

  // Where available, verify the preceding entry before traversing history.
  const navigation = window.navigation;
  if (navigation?.currentEntry && navigation.entries) {
    const previous = navigation.entries().find((entry) => entry.index === navigation.currentEntry.index - 1);
    if (!previous?.url || previous.url !== referrer.href) return;
  } else if (performance.getEntriesByType("navigation")[0]?.type !== "navigate") return;

  event.preventDefault();
  history.back();
});

export function linkPartyTools(id, turn) {
  const search = new URLSearchParams();
  setPartyParams(search, id, turn);
  const suffix = search.size ? `?${search}` : "";
  for (const [link, href] of links) {
    // Re-entering the log from the directory always resumes automatic selection.
    if (href === "party.html") continue;
    const target = href + suffix;
    if (link.getAttribute("href") !== target) link.setAttribute("href", target);
  }
}

const selection = readPartyLocation();
linkPartyTools(selection.id, selection.turn);
