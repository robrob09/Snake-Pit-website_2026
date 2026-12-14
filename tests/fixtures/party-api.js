const { expect, test: base } = require("@playwright/test");

const test = base.extend({
  page: async ({ page }, use) => {
    await page.route("**/api/v1/player-timeouts?**", (route) => route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { items: [], next_cursor: null, parties_since_latest: null, archive_through: null },
    }));
    await page.route("**/api/v1/overview*", (route) => route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        poll_interval_ms: 500,
        catalogue: { status: "ready", parties: [] },
        auto: { calc: null, freeze: null },
        calc: { status: "empty", party: null, data: null },
        freeze: { status: "empty", party: null, data: null },
      },
    }));
    await use(page);
  },
});

module.exports = { expect, test };
