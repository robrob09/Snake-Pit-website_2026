const { test, expect } = require("@playwright/test");

for (const theme of ["light", "dark"]) {
  test(`news controls and layout at different widths (${theme})`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    await page.goto("/news.html");
    const cards = page.locator("[data-news-card]");
    await expect(cards).toHaveCount(8);
    for (const width of [320, 375, 520, 521, 680, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const failures = await cards.evaluateAll((items) => items.flatMap((card) => {
        const title = card.querySelector(".news-card__title");
        const button = card.querySelector(".news-card__toggle");
        const subtitle = card.querySelector(".news-card__subtitle");
        const bounds = card.getBoundingClientRect();
        const t = title.getBoundingClientRect();
        const b = button.getBoundingClientRect();
        const s = subtitle.getBoundingClientRect();
        const errors = [];
        if (b.left < t.right - 1 || b.right > bounds.right + 1) errors.push("title/button overlap");
        if (s.top < b.bottom - 1) errors.push("subtitle overlaps button");
        if (card.scrollWidth > card.clientWidth + 1) errors.push("card overflows");
        return errors.map((error) => title.textContent + ": " + error);
      }));
      expect(failures, `width ${width}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `width ${width}`)
        .toBeLessThanOrEqual(width);
    }
    const button = cards.first().locator(".news-card__toggle");
    const panel = cards.first().locator("[data-news-details]");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toHaveAttribute("aria-hidden", "false");
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toHaveAttribute("inert", "");
    await page.keyboard.press("Space");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(panel).not.toHaveAttribute("inert", "");
    await expect(panel).toBeVisible();
    await expect(cards.nth(1).locator(".news-card__toggle")).toHaveAttribute("aria-expanded", "true");
  });
}
