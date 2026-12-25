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
