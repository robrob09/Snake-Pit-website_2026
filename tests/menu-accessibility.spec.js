const { expect, test } = require("./fixtures/party-api");
const { AxeBuilder } = require("@axe-core/playwright");

const openMenu = async (page) => {
  const toggle = page.locator(".menu-toggle");
  await expect(toggle).toHaveAccessibleName("Открыть боковое меню");
  const toggleBox = await toggle.boundingBox();
  await toggle.click();
  await expect(page.locator(".side-menu")).toHaveAttribute("aria-hidden", "false");
  await expect(page.getByRole("button", { name: "Закрыть боковое меню", exact: true })).toHaveCount(1);
  await expect(page.locator(".side-menu button")).toHaveCount(0);
  return { toggle, toggleBox };
};

const closeMenu = async (page) => {
  await page.locator(".menu-toggle").click();
  await expect(page.locator(".side-menu")).toHaveAttribute("aria-hidden", "true");
};

const expectBackgroundAvailable = async (page) => {
  await expect(page.locator(".site-header")).not.toHaveAttribute("inert", "");
  await expect
    .poll(() =>
      page
        .locator(".site-header a, .site-header button")
        .evaluateAll((elements) => elements.every((element) => !element.hasAttribute("inert")))
    )
    .toBe(true);
  await expect(page.locator("main")).not.toHaveAttribute("inert", "");
  await expect(page.locator(".site-footer")).not.toHaveAttribute("inert", "");
  const backToTop = page.locator(".back-to-top");
  if (await backToTop.count()) {
    await expect(backToTop).not.toHaveAttribute("inert", "");
  }
};

test("drawer keeps one stationary toggle and keeps focus in the header and menu on every page", async ({ page }) => {
  const pages = [
    { path: "/index.html", link: '#team', url: /index\.html#team$/ },
    { path: "/news.html", link: "index.html#team", url: /index\.html#team$/ },
    { path: "/developments.html", link: "index.html#team", url: /index\.html#team$/ },
    { path: "/party.html", link: "index.html#team", url: /index\.html#team$/ },
    { path: "/calculator.html", link: "index.html#team", url: /index\.html#team$/ },
    { path: "/freeze.html", link: "index.html#team", url: /index\.html#team$/ },
    { path: "/timeouts.html", link: "index.html#team", url: /index\.html#team$/ },
    { path: "/disclaimer.html", link: "index.html#team", url: /index\.html#team$/ },
  ];

  for (const currentPage of pages) {
    await page.goto(currentPage.path, { waitUntil: "load" });
    const { toggle, toggleBox: initialToggleBox } = await openMenu(page);
    const drawer = page.locator(".side-menu");
    const close = page.locator(".menu-toggle");
    const themeToggle = page.locator(".theme-toggle");
    const focusableElements = drawer.locator(
      "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
    );

    await expect(close).toBeFocused();
    expect(await toggle.boundingBox()).toEqual(initialToggleBox);
    await expect(page.locator(".site-header")).not.toHaveAttribute("inert", "");
    await expect(themeToggle).not.toHaveAttribute("inert", "");
    await expect
      .poll(() =>
        page
          .locator(".site-header a")
          .evaluateAll((elements) => elements.every((element) => !element.hasAttribute("inert")))
      )
      .toBe(true);
    await expect(page.locator("main")).toHaveAttribute("inert", "");
    await expect(page.locator(".site-footer")).toHaveAttribute("inert", "");
    const backToTop = page.locator(".back-to-top");
    if (await backToTop.count()) {
      await expect(backToTop).toHaveAttribute("inert", "");
    }
    await expect(drawer).not.toHaveAttribute("inert", "");
    await expect(drawer).toHaveCSS(
      "background-color",
      (await page.locator("html").getAttribute("data-theme")) === "light"
        ? "rgb(255, 255, 255)"
        : "rgb(5, 12, 22)"
    );

    const themeBefore = await page.locator("html").getAttribute("data-theme");
    await themeToggle.click();
    await expect
      .poll(() => page.locator("html").getAttribute("data-theme"))
      .not.toBe(themeBefore);
    await expect(page.locator("html")).not.toHaveClass(
      /theme-transition|theme-transition-fallback/
    );
    await expect(drawer).toHaveCSS(
      "background-color",
      themeBefore === "light" ? "rgb(5, 12, 22)" : "rgb(255, 255, 255)"
    );
    await expect(drawer).toHaveAttribute("aria-hidden", "false");
    await expect(
      page.getByRole("button", { name: "Закрыть боковое меню", exact: true })
    ).toHaveCount(1);
    await expect(drawer.locator("button")).toHaveCount(0);

    const firstHeaderLink = page.locator(".site-header a:visible").first();
    await close.focus();
    await page.keyboard.press("Tab");
    await expect(focusableElements.first()).toBeFocused();

    await focusableElements.last().focus();
    await page.keyboard.press("Tab");
    await expect(firstHeaderLink).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(focusableElements.last()).toBeFocused();

    const axeResults = await new AxeBuilder({ page }).include(".side-menu").include(".site-header").analyze();
    expect(axeResults.violations).toEqual([]);

    await close.focus();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expectBackgroundAvailable(page);

    await openMenu(page);
    await closeMenu(page);
    await expect(toggle).toBeFocused();
    await expectBackgroundAvailable(page);

    await openMenu(page);
    await page.locator("[data-menu-overlay]").click({ position: { x: 12, y: 12 } });
    await expect(toggle).toBeFocused();
    await expectBackgroundAvailable(page);

    await openMenu(page);
    await drawer.locator(`.side-menu__link[href="${currentPage.link}"]`).click();
    await expect(page).toHaveURL(currentPage.url);
    await expect(drawer).toHaveAttribute("inert", "");
  }
});

test("header links navigate while the drawer is open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/index.html", { waitUntil: "load" });
  const drawer = page.locator(".side-menu");
  const teamLink = page.locator('.site-header a[href="#team"]');

  await openMenu(page);
  await teamLink.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/index\.html#team$/);
  await expect(drawer).toHaveAttribute("inert", "");
  await expect(teamLink).toBeFocused();

  await openMenu(page);
  await page.locator('.site-header a[href="developments.html"]').click();
  await expect(page).toHaveURL(/developments\.html$/);
  await expect(drawer).toHaveAttribute("inert", "");
});

test("drawer locks background scroll only while open and restores its position", async ({ page }) => {
  await page.goto("/index.html", { waitUntil: "load" });
  await page.evaluate(() => window.scrollTo(0, 900));
  const beforeOpen = await page.evaluate(() => window.scrollY);

  await openMenu(page);
  await page.mouse.wheel(0, 640);
  expect(await page.evaluate(() => window.scrollY)).toBe(beforeOpen);

  await closeMenu(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(beforeOpen);
  await page.mouse.wheel(0, 640);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(beforeOpen);
});

test("drawer footer scrolls with the links on short viewports", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 360 });
  await page.goto("/index.html", { waitUntil: "load" });
  await openMenu(page);
  const drawer = page.locator(".side-menu");
  const footer = drawer.locator(".side-menu__footer");
  const measure = () => drawer.evaluate((element) => {
    const footerElement = element.querySelector(".side-menu__footer");
    return {
      scrollTop: element.scrollTop,
      bottom: element.getBoundingClientRect().bottom,
      footerTop: footerElement.getBoundingClientRect().top,
      footerBottom: footerElement.getBoundingClientRect().bottom,
    };
  });

  await expect.poll(async () => (await measure()).scrollTop).toBe(0);
  const initial = await measure();
  expect(initial.footerTop).toBeGreaterThanOrEqual(initial.bottom);
  await drawer.hover();
  await page.mouse.wheel(0, 1000);
  await expect.poll(async () => (await measure()).footerBottom).toBeLessThanOrEqual(initial.bottom);
  await expect(footer).toBeInViewport();

  await closeMenu(page);
  await openMenu(page);
  await expect.poll(async () => (await measure()).scrollTop).toBe(0);

  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(footer).toBeInViewport();
  const tall = await measure();
  expect(tall.footerBottom).toBeLessThan(tall.bottom);
  expect(tall.footerBottom).toBeGreaterThan(tall.bottom - 30);
});
