const { readFileSync } = require("node:fs");
const { basename, resolve } = require("node:path");

const partyTools = {
  "party.html": ["Живой лог", "Лог партии «Мафии онлайн», статусы игроков, дневные жизни и поиск мороза."],
  "calculator.html": ["Калькулятор Сумрака", "Дневные жизни и статус игроков в партиях Сумеречного переулка."],
  "freeze.html": ["Поиск мороза", "Возможные и подтверждённые цели мороза по ходам партии «Мафии онлайн»."],
};

const partyToolLayout = {
  name: "party-tool-layout",
  transformIndexHtml: {
    order: "pre",
    handler(panel, { filename }) {
      const page = basename(filename);
      if (!Object.hasOwn(partyTools, page)) return;
      const [title, description] = partyTools[page];
      const values = { page, title, description, panel };
      const layout = readFileSync(resolve(__dirname, "templates/party-tool.html"), "utf8");
      return layout.replace(/{{(page|title|description|panel)}}/g, (_, key) => values[key]);
    },
  },
};

// The layout experiment exists only on the local development server.
const layoutLab = {
  name: "layout-lab",
  apply: "serve",
  transformIndexHtml: {
    order: "post",
    handler(_html, context) {
      const url = new URL(context.originalUrl || "/", "http://localhost");
      if (url.searchParams.get("layoutLab") !== "1") return;
      return [
        { tag: "script", attrs: { src: "/design-lab/bootstrap.js" }, injectTo: "head-prepend" },
        { tag: "link", attrs: { rel: "stylesheet", href: "/design-lab/frame.css" }, injectTo: "head" },
        { tag: "script", attrs: { type: "module", src: "/design-lab/frame.js" }, injectTo: "head" },
      ];
    },
  },
};

const inlineIndexStylesheet = () => ({
  name: "inline-index-stylesheet",
  enforce: "post",
  generateBundle(_options, bundle) {
    const indexAsset = bundle["index.html"];

    if (!indexAsset || indexAsset.type !== "asset") {
      return;
    }

    const html = String(indexAsset.source);
    const stylesheetMatch = html.match(
      /<link rel="stylesheet" crossorigin href="\/(assets\/main-[^"]+\.css)">/
    );

    if (!stylesheetMatch) {
      this.error("Could not find the main stylesheet in the production index.html.");
    }

    const stylesheetAsset = bundle[stylesheetMatch[1]];

    if (!stylesheetAsset || stylesheetAsset.type !== "asset") {
      this.error(`Could not find ${stylesheetMatch[1]} in the production bundle.`);
    }

    const stylesheet = String(stylesheetAsset.source).replace(/<\/style/gi, "<\\/style");
    indexAsset.source = html.replace(
      stylesheetMatch[0],
      `<style data-inline-index-styles>${stylesheet}</style>`
    );
  },
});

module.exports = {
  appType: "mpa",
  plugins: [partyToolLayout, layoutLab, inlineIndexStylesheet()],

  build: {
    // Keep the small leadership WebP assets as standalone production files.
    // This preserves the theme-assets URL contract and avoids embedding either avatar in the main bundle.
    assetsInlineLimit: 2048,

    rollupOptions: {
      input: {
        index: resolve(__dirname, "index.html"),
        news: resolve(__dirname, "news.html"),
        developments: resolve(__dirname, "developments.html"),
        party: resolve(__dirname, "party.html"),
        calculator: resolve(__dirname, "calculator.html"),
        freeze: resolve(__dirname, "freeze.html"),
        timeouts: resolve(__dirname, "timeouts.html"),
        disclaimer: resolve(__dirname, "disclaimer.html"),
      },
    },
  },
};
