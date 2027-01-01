// Local, synthetic data only. This script runs before the site's modules.
(() => {
  const query = new URLSearchParams(location.search);
  const root = document.documentElement;
  root.dataset.layoutLab = "true";
  root.dataset.labMode = query.get("labMode") || "auto";
  root.dataset.labScroll = query.get("labScroll") || "auto";
  const party = {
    id: "101", street: "Сумеречный переулок", street_code: "ul3",
    started_at: "2026-07-14T13:58:00+03:00", can_have_boss: true, is_over: false,
  };
  const names = ["Алиса", "Борис", "Вера", "Глеб", "Даша", "Егор", "Жанна", "Зоя", "Илья", "Кира"];
  const players = names.map((nickname, index) => ({
    nickname, name: nickname, status: index === 8 ? "jailed" : "alive",
    hp: 18 - index, freeze: index === 2 ? "confirmed" : "clear",
  }));
  const phrases = [
    "Добрый день! Кто уже определился с голосом?",
    "Пока проверяю сообщения по порядку.",
    "Я бы предложил дождаться следующего хода.",
    "У кого есть версия по первому кругу?",
    "Согласен, посмотрим на результаты голосования.",
    "Обратите внимание на последние сообщения.",
  ];
  const messages = Array.from({ length: 42 }, (_, index) => ({
    clock: `14:${String(10 + Math.floor(index / 3)).padStart(2, "0")}`,
    kind: index % 12 === 0 ? "turn" : "chat",
    actor: names[index % names.length],
    text: index % 12 === 0 ? `День ${1 + index / 12}` : phrases[index % phrases.length],
    important: index % 12 !== 0 && index % 9 === 0,
  }));
  const freeze = {
    status: "acted", assessment: { role: "", absence_possible: false },
    confirmed: [{ name: "Вера" }], possible: [], previous: [], unique: true,
  };
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (!url.pathname.includes("/api/v1/")) return originalFetch(input, options);
    let data;
    if (url.pathname.endsWith("/overview")) {
      data = {
        poll_interval_ms: 5000, catalogue: { status: "ready", parties: [party] },
        auto: { calc: "101", freeze: "101" },
        calc: { status: "ready", party, data: { players, unmatched_damage: false } },
        freeze: { status: "ready", party, data: {
          current: freeze, turns: [{ id: "day:1", first: 1, last: 1, kind: "day", view: freeze }],
        } },
      };
    } else if (url.pathname.endsWith("/log")) {
      const after = Number(url.searchParams.get("after") || 0);
      data = {
        status: "ready", party, players, unmatched_damage: false, revision: "a".repeat(64),
        reset: false, count: messages.length, messages: messages.slice(after),
      };
    } else if (url.pathname.endsWith("/player-timeouts")) {
      data = {
        items: names.map((nickname, index) => ({
          party_id: String(400 - index), street: "Сумеречный переулок",
          parties_since_previous: index + 1, players: [{ nickname }],
        })),
        parties_since_latest: 2, next_cursor: null,
      };
    } else return Promise.resolve(new Response("{}", { status: 404 }));
    return Promise.resolve(new Response(JSON.stringify(data), {
      status: 200, headers: { "Content-Type": "application/json" },
    }));
  };
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== parent || !event.data) return;
    if (event.data.type === "lab-message") {
      messages.push({
        clock: "14:30", kind: "chat", actor: "Алиса",
        text: `Новое сообщение для проверки прокрутки № ${messages.length - 41}.`, important: true,
      });
    }
  });
})();
