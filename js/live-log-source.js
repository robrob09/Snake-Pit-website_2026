import { apiBase } from "./tool-elements.js";
import { nameKey } from "./nicknames.js";

const waitingStates = new Set(["pending", "not_found", "unavailable"]);
const snapshotStates = new Set(["ready", "stale"]);
const departures = {
  death: "dead", jail: "jailed", automatic_jail: "jailed", timeout: "timeout", exit: "left",
};

function rosterFromSnapshot(party) {
  const roster = new Map((party.players || []).map((name) => [nameKey(name), { nickname: name, status: "alive" }]));
  for (const { name, status } of party.picture_players || []) {
    const key = nameKey(name);
    const nickname = roster.get(key)?.nickname || name;
    roster.set(key, { nickname, status: status || "alive" });
  }
  const departed = new Set();
  for (const { kind, target, effective } of party.events) {
    if (effective && target && Object.hasOwn(departures, kind)) {
      const player = roster.get(nameKey(target));
      if (player && !departed.has(player)) {
        player.status = departures[kind];
        departed.add(player);
      }
    }
  }
  for (const { name, status } of party.calc?.players || []) {
    const player = roster.get(nameKey(name));
    if (player && status === "pending_jail" && !departed.has(player)) player.status = status;
  }
  const assessment = party.freeze?.assessment ?? party.freeze?.current;
  const frost = new Map();
  for (const certainty of ["possible", "confirmed"]) {
    for (const { name } of assessment?.[certainty] || []) frost.set(nameKey(name), certainty);
  }
  return [...roster].map(([key, player]) => ({
    ...player,
    freeze: party.is_over || player.status !== "alive" ? "clear" : frost.get(key) || "unknown",
  }));
}

function appendFromSnapshot(messages, displayed) {
  const keepsPrefix = messages.length >= displayed.length && displayed.every((row, index) => {
    const next = messages[index];
    return row.clock === next.clock && row.kind === next.kind && row.actor === next.actor && row.text === next.text;
  });
  return {
    count: messages.length,
    reset: !keepsPrefix,
    messages: keepsPrefix ? messages.slice(displayed.length) : messages,
  };
}

async function get(path, signal) {
  const response = await fetch(`${apiBase}${path}`, { signal, cache: "no-store" });
  const data = await response.json().catch(() => null);
  signal.throwIfAborted();
  return { response, data };
}

function isWaiting(response, data) {
  return !data?.party && waitingStates.has(data?.status) && (
    response.ok || (response.status === 404 && data.status === "not_found") ||
    (response.status === 503 && data.status === "unavailable")
  );
}

export function createLogSource() {
  let nextDeltaAttempt = 0;

  return async function load(partyId, displayed, revision, signal) {
    const path = `/api/v1/parties/${encodeURIComponent(partyId)}`;
    if (Date.now() >= nextDeltaAttempt) {
      const after = revision ? displayed.length : 0;
      const query = revision ? `?after=${after}&revision=${revision}` : "";
      const { response, data } = await get(`${path}/log${query}`, signal);
      if (isWaiting(response, data)) return data;
      if (response.ok && data?.party?.id === partyId && snapshotStates.has(data.status) &&
          /^[a-f0-9]{64}$/.test(data.revision) && typeof data.reset === "boolean" &&
          Array.isArray(data.messages) && Array.isArray(data.players) &&
          data.count === (data.reset ? 0 : after) + data.messages.length) {
        return revision ? data : { ...data, ...appendFromSnapshot(data.messages, displayed) };
      }
      if (!response.ok && ![404, 405, 501].includes(response.status)) {
        throw new Error(`Party log HTTP ${response.status}`);
      }
      // Older API deployments expose the same public messages in the party snapshot.
      nextDeltaAttempt = Date.now() + 60000;
    }

    const { response, data } = await get(path, signal);
    if (isWaiting(response, data)) return data;
    if (!response.ok || data?.party?.id !== partyId || !snapshotStates.has(data.status) ||
        !Array.isArray(data.party.events)) {
      throw new Error(`Party snapshot HTTP ${response.status}`);
    }
    const messages = data.party.events.map(({ clock = "", kind, actor = "", text }) => ({ clock, kind, actor, text }));
    return {
      status: data.status,
      party: data.party,
      players: rosterFromSnapshot(data.party),
      revision: "",
      ...appendFromSnapshot(messages, displayed),
    };
  };
}
