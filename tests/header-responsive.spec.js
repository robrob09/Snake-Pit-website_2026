const { expect, test } = require("./fixtures/party-api");

const pages = [
  "/index.html", "/news.html", "/developments.html", "/party.html",
  "/calculator.html", "/freeze.html", "/timeouts.html", "/disclaimer.html",
];

// Read the rendered pixel as well as the computed style. This catches compositing
// or ancestor opacity that a background-color assertion alone would miss.
async function headerPixel(page) {
  const png = await page.screenshot({ clip: { x: 2, y: 2, width: 1, height: 1 } });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  }, png.toString("base64"));
}

for (const theme of ["light", "dark"]) {
  test(`header has two states and stays on one row on every page (${theme})`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    const rgb = theme === "light" ? [246, 248, 243] : [5, 12, 22];
    for (const path of pages) {
      await page.goto(path, { waitUntil: "load" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      for (const width of [320, 375, 592, 680, 681, 760, 761, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 844 });
        const layout = await page.locator(".site-header").evaluate((header) => {
          const inner = header.querySelector(".site-header__inner");
          const bounds = inner.getBoundingClientRect();
          const elements = [...inner.querySelectorAll(".site-logo, .nav-links, .nav-link, .nav-actions")]
            .filter((element) => element.getClientRects().length > 0);
          const boxes = elements.map((element) => {
            const rect = element.getBoundingClientRect();
            return { left: rect.left, right: rect.right, center: (rect.top + rect.bottom) / 2 };
          });
          const style = getComputedStyle(header);
          return {
            background: style.backgroundColor, image: style.backgroundImage,
            filter: style.backdropFilter || style.webkitBackdropFilter,
            opacity: [header, document.body, document.documentElement].map((el) => getComputedStyle(el).opacity),
            logo: !!inner.querySelector(".site-logo").getClientRects().length,
            links: !!inner.querySelector(".nav-links").getClientRects().length,
            developments: !!inner.querySelector(".nav-link--developments").getClientRects().length,
            fits: boxes.every((box) => box.left >= bounds.left - 1 && box.right <= bounds.right + 1),
            oneRow: boxes.every((box) => Math.abs(box.center - boxes[0].center) < 2),
          };
        });
        const label = `${path} at ${width}px`;
        const compact = width <= 680 || layout.links === false;
        expect(layout.background, label).toBe(compact ? "rgba(0, 0, 0, 0)" : `rgb(${rgb.join(", ")})`);
        expect(layout.image, label).toBe("none");
        expect(layout.filter, label).toBe("none");
        expect(layout.opacity, label).toEqual(["1", "1", "1"]);
        expect(layout.logo, label).toBe(true);
        expect(layout.developments, label).toBe(layout.links);
        if (width <= 680) expect(layout.links, label).toBe(false);
        if (width >= 1024) expect(layout.links, label).toBe(true);
        expect(layout.fits, label).toBe(true);
        expect(layout.oneRow, label).toBe(true);
      }
      await page.setViewportSize({ width: 592, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 900));
      await expect(page.locator(".site-header")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await page.setViewportSize({ width: 1440, height: 844 });
      expect(await headerPixel(page), `${path} full header after scrolling`).toEqual([...rgb, 255]);
      await page.locator(".menu-toggle").click();
      await expect(page.locator('.side-menu a[href$="#rules"]')).toBeVisible();
      await expect(page.locator('.side-menu a[href="developments.html"]')).toBeVisible();
    }
  });
}

test("open side menu meets the header at every viewport width", async ({ page }) => {
  await page.goto("/party.html");
  await page.locator(".menu-toggle").click();

  for (const width of [320, 375, 460, 461, 680, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(async () => page.evaluate(() => {
      const header = document.querySelector(".site-header").getBoundingClientRect();
      const menu = document.querySelector(".side-menu").getBoundingClientRect();
      return menu.top - header.bottom;
    })).toBeLessThanOrEqual(0);
    const bounds = await page.locator(".side-menu").boundingBox();
    expect(bounds.y + bounds.height).toBeCloseTo(844, 0);
  }
});
