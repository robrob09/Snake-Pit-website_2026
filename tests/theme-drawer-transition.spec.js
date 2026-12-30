const { expect, test } = require("@playwright/test");

test("open navigation stays opaque while the page theme transitions", async ({ page }) => {
  await page.addInitScript(() => {
    if (!document.startViewTransition) return;

    const startTransition = document.startViewTransition.bind(document);
    document.startViewTransition = (...args) => {
      const transition = startTransition(...args);
      transition.ready.then(() => {
        const root = document.documentElement;
        const drawer = document.querySelector(".side-menu");
        window.drawerTransitionStyles = {
          name: getComputedStyle(drawer).viewTransitionName,
          oldDisplay: getComputedStyle(root, "::view-transition-old(open-side-menu)").display,
          newOpacity: getComputedStyle(root, "::view-transition-new(open-side-menu)").opacity,
          newAnimation: getComputedStyle(root, "::view-transition-new(open-side-menu)").animationName,
          groupAnimation: getComputedStyle(root, "::view-transition-group(open-side-menu)").animationName,
        };
      });
      return transition;
    };
  });

  await page.goto("/index.html");
  test.skip(
    !(await page.evaluate(() => typeof document.startViewTransition === "function")) ||
      (await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)),
    "View transitions are unavailable or reduced motion is enabled"
  );
  await page.locator(".menu-toggle").click();
  await expect(page.locator(".side-menu")).toHaveAttribute("aria-hidden", "false");
  await page.locator(".theme-toggle").click();
  await expect.poll(() => page.evaluate(() => window.drawerTransitionStyles)).toEqual({
    name: "open-side-menu",
    oldDisplay: "none",
    newOpacity: "1",
    newAnimation: "none",
    groupAnimation: "none",
  });
  await expect(page.locator(".side-menu")).toHaveAttribute("aria-hidden", "false");
});
