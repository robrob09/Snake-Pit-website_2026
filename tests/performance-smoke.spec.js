const { expect, test } = require("./fixtures/party-api");

const collectPageErrors = (page) => {
  const errors = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console: ${message.text()}`);
    }
  });

  page.on("pageerror", (error) => {
    errors.push(`pageerror: ${error.message}`);
  });

  page.on("response", (response) => {
    if (response.url().startsWith("http://127.0.0.1") && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });

  return errors;
};

const installPerformanceObservers = async (page) => {
  await page.addInitScript(() => {
    window.__snakePerformance = {
      longTasks: [],
      layoutShifts: [],
    };

    try {
      new PerformanceObserver((list) => {
        list.getEntries().forEach((entry) => {
          window.__snakePerformance.longTasks.push({
            duration: entry.duration,
            startTime: entry.startTime,
          });
        });
      }).observe({ type: "longtask", buffered: true });
    } catch {
      // Older browsers may not expose Long Tasks.
    }

    try {
      new PerformanceObserver((list) => {
        list.getEntries().forEach((entry) => {
          if (!entry.hadRecentInput) {
            window.__snakePerformance.layoutShifts.push({
              value: entry.value,
              startTime: entry.startTime,
            });
          }
        });
      }).observe({ type: "layout-shift", buffered: true });
    } catch {
      // Older browsers may not expose Layout Instability.
    }
  });
};

const enableThrottling = async (page) => {
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: (750 * 1024) / 8,
    uploadThroughput: (330 * 1024) / 8,
    connectionType: "cellular3g",
  });
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  return session;
};

const touchSwipeUp = async (session) => {
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 195, y: 690 }],
  });

  for (let y = 640; y >= 190; y -= 50) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 195, y }],
    });
  }

  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
};

const clickMenuToggle = async (page) => {
  const toggle = page.locator(".menu-toggle");
  await expect(toggle).toBeVisible();
  const box = await toggle.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

const closeMenu = async (page) => {
  await clickMenuToggle(page);
};

test("manual scrolling wins over slow-load hash positioning", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.route("**/@vite/client", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: "",
    })
  );
  await installPerformanceObservers(page);
  const session = await enableThrottling(page);

  await page.goto("/index.html#rules", { waitUntil: "domcontentloaded" });
  await page.mouse.move(180, 300);
  await page.mouse.wheel(0, 620);
  await page.waitForTimeout(60);
  const manualScrollY = await page.evaluate(() => window.scrollY);

  await page.waitForLoadState("load");
  await page.waitForTimeout(350);
  const settledScrollY = await page.evaluate(() => window.scrollY);

  expect(manualScrollY).toBeGreaterThan(0);
  expect(Math.abs(settledScrollY - manualScrollY)).toBeLessThan(3);

  const scrollStart = await page.evaluate(() => performance.now());
  for (let index = 0; index < 8; index += 1) {
    await page.mouse.wheel(0, 440);
  }
  const afterRapidScroll = await page.evaluate(() => window.scrollY);
  expect(afterRapidScroll).toBeGreaterThan(settledScrollY);

  const scrollLongTasks = await page.evaluate(
    (startTime) =>
      window.__snakePerformance.longTasks.filter((entry) => entry.startTime >= startTime),
    scrollStart
  );
  expect(scrollLongTasks).toEqual([]);
  expect(errors).toEqual([]);

  await session.detach();
});

test("touch scroll, menu locking, theme, and back-to-top preserve position", async ({ page }) => {
  const errors = collectPageErrors(page);
  const session = await page.context().newCDPSession(page);
  await page.goto("/index.html", { waitUntil: "load" });

  await clickMenuToggle(page);
  await closeMenu(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await touchSwipeUp(session);
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  await page.reload({ waitUntil: "load" });
  await page.evaluate(() => window.scrollTo(0, 1900));
  const beforeMenuY = await page.evaluate(() => window.scrollY);
  await clickMenuToggle(page);
  const lockedMenuY = await page.evaluate(() => window.scrollY);
  expect(lockedMenuY).toBe(beforeMenuY);
  await page.mouse.wheel(0, 600);
  expect(await page.evaluate(() => window.scrollY)).toBe(lockedMenuY);
  await closeMenu(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(lockedMenuY);

  await clickMenuToggle(page);
  const lockedEscapeY = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => window.scrollY)).toBe(lockedEscapeY);

  const themeBefore = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    y: window.scrollY,
  }));
  await page.locator("[data-theme-toggle]").click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
    .not.toBe(themeBefore.theme);
  const themeAfter = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    y: window.scrollY,
  }));
  expect(themeAfter.y).toBe(themeBefore.y);

  const awayPage = await page.context().newPage();
  await awayPage.goto("about:blank");
  await awayPage.bringToFront();
  await page.bringToFront();
  await awayPage.close();
  expect(await page.evaluate(() => window.scrollY)).toBe(themeAfter.y);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.getByRole("button", { name: "Вернуться наверх", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect(errors).toEqual([]);

  await session.detach();
});

test("news scrolling and expansion remain responsive", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.goto("/news.html", { waitUntil: "load" });

  await page.mouse.move(180, 300);
  await page.mouse.wheel(0, 640);
  await page.waitForTimeout(60);
  const firstScrollY = await page.evaluate(() => window.scrollY);
  expect(firstScrollY).toBeGreaterThan(0);

  for (let index = 0; index < 6; index += 1) {
    await page.mouse.wheel(0, 360);
  }
  await page.waitForTimeout(60);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(firstScrollY);

  await page.evaluate(() => window.scrollTo(0, 0));
  const firstCard = page
    .locator("[data-news-card]")
    .filter({ hasText: "Сумерки. Сага: Рассвет" });
  const toggle = firstCard.locator(".news-card__toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const expandedBorders = await firstCard.evaluate((card) => {
    const meta = getComputedStyle(card.querySelector(".news-card__meta"));
    const body = getComputedStyle(card.querySelector(".news-card__body"));

    return {
      metaBottom: Number.parseFloat(meta.borderBottomWidth),
      bodyTop: Number.parseFloat(body.borderTopWidth),
    };
  });
  expect(expandedBorders.metaBottom).toBeGreaterThan(0);
  expect(expandedBorders.bodyTop).toBe(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(errors).toEqual([]);
});

test("the newest marathon card and birthday avatars work in both themes", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.addInitScript(() => localStorage.setItem("theme", "light"));
  await page.goto("/news.html", { waitUntil: "load" });

  const cards = page.locator("[data-news-card]");
  const marathon = cards.first();
  await expect(marathon.locator("h2")).toHaveText("Марафон ГГЗЛ");
  await expect(marathon.locator("time")).toHaveAttribute("datetime", "2026-12-18");
  await expect(cards.nth(1).locator("h2")).toHaveText("Змеиному логову — год!");

  const avatars = page.locator(".news-card__media--adaptive img");
  await expect(avatars).toHaveCount(2);
  const lightSources = [];
  for (const avatar of await avatars.all()) {
    await avatar.scrollIntoViewIfNeeded();
    await expect.poll(() => avatar.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    expect(await avatar.evaluate((img) => getComputedStyle(img).filter)).not.toContain("saturate(");
    lightSources.push(await avatar.evaluate((img) => img.currentSrc));
  }

  await expect(marathon.locator("[data-news-details]")).toHaveAttribute("aria-hidden", "false");
  await marathon.locator(".news-card__toggle").click();
  await expect(marathon.locator("[data-news-details]")).toHaveAttribute("aria-hidden", "true");
  await marathon.locator(".news-card__toggle").click();
  await expect(marathon.locator("[data-news-details]")).toHaveAttribute("aria-hidden", "false");
  await expect(marathon.locator(".news-card__body")).toContainText("марафон из 20 партий");
  await expect(marathon.getByRole("link", { name: "Марафон ГГЗЛ на форуме" })).toBeVisible();
  await marathon.locator(".news-card__toggle").click();

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator("[data-theme-toggle]").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  for (const [i, avatar] of (await avatars.all()).entries()) {
    await expect.poll(() => avatar.evaluate((img) => getComputedStyle(img).filter)).toContain("brightness(1.12)");
    expect(await avatar.evaluate((img) => img.currentSrc)).toBe(lightSources[i]);
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const avatar of await avatars.all()) {
    expect(await avatar.evaluate((img) => getComputedStyle(img).filter)).toContain("saturate(0.78)");
  }
  expect(errors).toEqual([]);
});

test("wrapped news cards leave space for the description at intermediate widths", async ({ page }) => {
  for (const width of [521, 561, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/news.html", { waitUntil: "load" });

    const cards = page.locator("[data-news-card]");
    const overlappingCards = await cards.evaluateAll((elements) =>
      elements.flatMap((card) => {
        const title = card.querySelector(".news-card__title");
        const headline = title.getBoundingClientRect();
        const meta = card.querySelector(".news-card__meta").getBoundingClientRect();
        const details = card.querySelector("[data-news-details]").getBoundingClientRect();
        return headline.bottom > meta.top + 1 || meta.bottom > details.top + 1
          ? [title.textContent.trim()]
          : [];
      })
    );
    expect(overlappingCards, `news card layout at ${width}px`).toEqual([]);

    const toggle = cards.first().locator(".news-card__toggle");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
});

test("same-page anchors, Back/Forward, and cross-page navigation stay predictable", async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await page.goto("/index.html#top", { waitUntil: "load" });

  await clickMenuToggle(page);
  await page.locator('.side-menu a[href="#rules"]').click();
  await expect(page).toHaveURL(/#rules$/);
  await expect.poll(async () => {
    const ruleOffset = await page.locator("#rules").evaluate((element) => {
      const header = document.querySelector(".site-header");
      return {
        headerHeight: header.getBoundingClientRect().height,
        targetTop: element.getBoundingClientRect().top,
      };
    });
    return Math.abs(ruleOffset.targetTop - ruleOffset.headerHeight);
  }).toBeLessThan(2);

  await page.goBack();
  await expect(page).toHaveURL(/#top$/);
  await page.goForward();
  await expect(page).toHaveURL(/#rules$/);

  await clickMenuToggle(page);
  await page.locator('.side-menu a[href="news.html"]').click();
  await expect(page).toHaveURL(/news\.html$/);
  await page.goBack();
  await expect(page).toHaveURL(/index\.html#rules$/);
  expect(errors).toEqual([]);
});

test("reduced motion disables expensive movement", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/index.html", { waitUntil: "load" });

  const styles = await page.evaluate(() => {
    const hero = getComputedStyle(document.querySelector(".hero-symbol img"));
    const header = getComputedStyle(document.querySelector(".site-header"));
    return {
      animationDuration: hero.animationDuration,
      backdropFilter: header.backdropFilter,
      webkitBackdropFilter: header.webkitBackdropFilter,
    };
  });

  expect(Number.parseFloat(styles.animationDuration)).toBeLessThan(0.001);
  expect([styles.backdropFilter, styles.webkitBackdropFilter]).not.toContain("blur(18px)");
  expect(errors).toEqual([]);
});

test("images keep their proportions across every page and breakpoint", async ({ page }) => {
  const errors = collectPageErrors(page);
  const pagePaths = ["/index.html", "/news.html", "/developments.html", "/party.html", "/calculator.html", "/freeze.html", "/timeouts.html", "/disclaimer.html"];

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);

    for (const pagePath of pagePaths) {
      await page.goto(pagePath, { waitUntil: "load" });
      await page.evaluate(() => {
        document.querySelectorAll('img[loading="lazy"]').forEach((image) => {
          image.loading = "eager";
        });
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
      await expect
        .poll(() =>
          page.evaluate(() =>
            Array.from(document.images).every((image) => {
              const styles = getComputedStyle(image);
              const rect = image.getBoundingClientRect();
              const visible =
                styles.display !== "none" &&
                styles.visibility !== "hidden" &&
                rect.width > 0 &&
                rect.height > 0;
              return !visible || (image.complete && image.naturalWidth > 0);
            })
          )
        )
        .toBe(true);

      const audit = await page.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        images: Array.from(document.images).map((image) => {
          const styles = getComputedStyle(image);
          const rect = image.getBoundingClientRect();
          const visible =
            styles.display !== "none" &&
            styles.visibility !== "hidden" &&
            rect.width > 0 &&
            rect.height > 0;

          return {
            loaded: !visible || (image.complete && image.naturalWidth > 0),
            ratioDelta:
              visible && image.naturalHeight > 0
                ? Math.abs(rect.width / rect.height - image.naturalWidth / image.naturalHeight)
                : 0,
          };
        }),
      }));

      expect(audit.overflowX).toBeLessThanOrEqual(0);
      expect(audit.images.every((image) => image.loaded)).toBe(true);
      expect(audit.images.every((image) => image.ratioDelta < 0.02)).toBe(true);
    }
  }

  expect(errors).toEqual([]);
});

test("mobile navigation is opaque and the hero symbol uses the available space", async ({
  page,
}) => {
  const errors = collectPageErrors(page);

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/index.html", { waitUntil: "load" });

  const tabletHero = await page.evaluate(() => {
    const image = document.querySelector(".hero-symbol img");
    image.style.animation = "none";

    const area = document.querySelector(".hero-symbol").getBoundingClientRect();
    const symbol = image.getBoundingClientRect();
    const actions = document.querySelector(".hero-actions").getBoundingClientRect();

    return {
      areaBottomDelta: Math.abs(area.bottom - actions.bottom),
      centerDelta: Math.abs(
        (symbol.top + symbol.bottom) / 2 - (area.top + area.bottom) / 2
      ),
      symbolRatio: symbol.width / symbol.height,
      symbolWidth: symbol.width,
    };
  });

  expect(tabletHero.areaBottomDelta).toBeLessThan(1);
  expect(tabletHero.centerDelta).toBeLessThan(1);
  expect(Math.abs(tabletHero.symbolRatio - 1)).toBeLessThan(0.01);
  expect(tabletHero.symbolWidth).toBeGreaterThan(280);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload({ waitUntil: "load" });

  const desktopHero = await page.evaluate(() => {
    const image = document.querySelector(".hero-symbol img");
    image.style.animation = "none";

    const area = document.querySelector(".hero-symbol").getBoundingClientRect();
    const symbol = image.getBoundingClientRect();
    const actions = document.querySelector(".hero-actions").getBoundingClientRect();

    return {
      areaBottomDelta: Math.abs(area.bottom - actions.bottom),
      symbolRatio: symbol.width / symbol.height,
      symbolWidth: symbol.width,
    };
  });

  expect(desktopHero.areaBottomDelta).toBeLessThan(1);
  expect(Math.abs(desktopHero.symbolRatio - 1)).toBeLessThan(0.01);
  expect(desktopHero.symbolWidth).toBeGreaterThan(300);

  await page.setViewportSize({ width: 390, height: 844 });

  for (const theme of ["dark", "light"]) {
    await page.goto("/index.html", { waitUntil: "load" });
    await page.evaluate((nextTheme) => localStorage.setItem("theme", nextTheme), theme);
    await page.reload({ waitUntil: "load" });

    const phoneHero = await page.evaluate(() => {
      const headerStyle = getComputedStyle(document.querySelector(".site-header"));
      const logo = document.querySelector(".hero-logo").getBoundingClientRect();
      const kicker = document.querySelector(".hero-kicker").getBoundingClientRect();
      const symbolStyle = getComputedStyle(document.querySelector(".hero-symbol"));

      return {
        headerBackground: headerStyle.backgroundColor,
        headerBackdrop: headerStyle.backdropFilter || headerStyle.webkitBackdropFilter,
        logoAboveKicker: logo.bottom <= kicker.top,
        symbolDisplay: symbolStyle.display,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });

    expect(phoneHero.headerBackground).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    expect(phoneHero.headerBackdrop).toBe("none");
    expect(phoneHero.logoAboveKicker).toBe(true);
    expect(phoneHero.symbolDisplay).toBe("none");
    expect(phoneHero.overflowX).toBeLessThanOrEqual(0);
  }

  expect(errors).toEqual([]);
});

test("menu state and navigation timing match the visible section", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.clock.install();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/index.html", { waitUntil: "load" });

  const initialVisuals = await page.evaluate(() => {
    const symbol = document.querySelector(".hero-symbol img").getBoundingClientRect();
    const logo = document.querySelector(".hero-logo").getBoundingClientRect();
    const kicker = document.querySelector(".hero-kicker").getBoundingClientRect();
    const sideMenu = getComputedStyle(document.querySelector(".side-menu"));

    return {
      grid: getComputedStyle(document.body, "::before").backgroundImage,
      heroTopDifference: Math.abs(logo.top - kicker.top),
      symbolRatio: symbol.width / symbol.height,
      symbolWidth: symbol.width,
      menuDuration: Number.parseFloat(sideMenu.transitionDuration),
    };
  });

  expect(initialVisuals.grid).toBe("none");
  expect(initialVisuals.heroTopDifference).toBeLessThan(1);
  expect(Math.abs(initialVisuals.symbolRatio - 1)).toBeLessThan(0.01);
  expect(initialVisuals.symbolWidth).toBeGreaterThan(240);
  expect(initialVisuals.menuDuration).toBeGreaterThanOrEqual(0.45);

  // Measure animation requests on a virtual clock. Native scroll events may be
  // coalesced or delivered late by the compositor under CI load.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  await page.locator('.site-header a[href="#team"]').evaluate((link) => {
    const scrollTo = window.scrollTo;
    const target = document.querySelector("#team").getBoundingClientRect().top + window.scrollY;
    const headerHeight = document.querySelector(".site-header").getBoundingClientRect().height;
    const calls = [];
    window.scrollTo = function (...args) {
      calls.push({ time: performance.now(), top: args[0]?.top });
      return scrollTo.apply(window, args);
    };
    window.__snakeScrollMeasurement = { scrollTo, calls, target: Math.round(target - headerHeight), start: performance.now() };
    link.click();
  });
  await page.clock.runFor(510);
  const measurement = await page.evaluate(() => {
    const { scrollTo, calls, target, start } = window.__snakeScrollMeasurement;
    window.scrollTo = scrollTo;
    return { updates: calls.length, remaining: Math.abs(calls.at(-1)?.top - target), duration: calls.at(-1)?.time - start };
  });
  await page.clock.resume();
  expect(measurement.updates).toBeGreaterThan(2);
  expect(measurement.remaining).toBeLessThan(2);
  expect(measurement.duration).toBeGreaterThanOrEqual(450);
  expect(measurement.duration).toBeLessThanOrEqual(510);

  await expect
    .poll(() =>
      page.evaluate(() => {
        const target = document.querySelector("#team");
        const header = document.querySelector(".site-header");
        return Math.abs(target.getBoundingClientRect().top - header.getBoundingClientRect().height);
      })
    )
    .toBeLessThan(2);

  await expect(page.locator('.side-menu__link[href="#team"]')).toHaveClass(/is-active/);
  const headerWidthBefore = await page.locator(".site-header").evaluate((header) => {
    return header.getBoundingClientRect().width;
  });

  await clickMenuToggle(page);
  await page.waitForTimeout(500);

  const menuState = await page.evaluate(() => ({
    active: Array.from(document.querySelectorAll(".side-menu__link.is-active")).map((link) =>
      link.textContent.trim()
    ),
    headerWidth: document.querySelector(".site-header").getBoundingClientRect().width,
  }));

  expect(menuState.active).toEqual(["О нас"]);
  expect(Math.abs(menuState.headerWidth - headerWidthBefore)).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test("inner pages expose their current menu item and use native page links", async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  const currentItems = [
    ["/news.html", "Новости"],
    ["/developments.html", "Наши разработки"],
    ["/party.html", "Наши разработки", "location"],
    ["/calculator.html", "Наши разработки", "location"],
    ["/freeze.html", "Наши разработки", "location"],
    ["/timeouts.html", "Наши разработки", "location"],
    ["/disclaimer.html", "Отказ от ответственности"],
  ];

  for (const [pagePath, itemText, current = "page"] of currentItems) {
    await page.goto(pagePath, { waitUntil: "load" });
    const activeLinks = page.locator(".side-menu__link.is-active");
    await expect(activeLinks).toHaveCount(1);
    await expect(activeLinks).toHaveText(itemText);
    await expect(activeLinks).toHaveAttribute("aria-current", current);
    await expect(page.getByRole("banner").getByRole("link", { name: "Наши разработки" })).toBeHidden();
    await clickMenuToggle(page);
    await expect(page.locator('.side-menu a[href="developments.html"]')).toBeVisible();
    await page.keyboard.press("Escape");
  }

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/news.html", { waitUntil: "load" });
  await page.evaluate(() => {
    window.addEventListener("click", (event) => {
      sessionStorage.setItem("snake-native-link", String(!event.defaultPrevented));
    }, { once: true });
  });
  await page.getByRole("banner").getByRole("link", { name: "Главная", exact: true }).click();
  await expect(page).toHaveURL(/index\.html#top$/);
  expect(await page.evaluate(() => sessionStorage.getItem("snake-native-link"))).toBe(
    "true"
  );

  const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.locator("[data-theme-toggle]").click();
  await expect(page.locator("html")).toHaveClass(/theme-transition|theme-transition-fallback/);
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.classList.contains("theme-transition") ||
        document.documentElement.classList.contains("theme-transition-fallback")
      )
    )
    .toBe(false);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(themeBefore);
  expect(errors).toEqual([]);
});

test("the first homepage load requests only the system theme's hero logo", async ({ page }) => {
  const logos = [];
  page.on("request", (request) => {
    if (/\/logo-transparent[^/]*\.webp$/.test(request.url())) logos.push(request.url());
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/index.html", { waitUntil: "load" });
  expect(logos).toHaveLength(1);
  expect(logos[0]).toContain("logo-transparent-dark");

  await page.locator("[data-theme-toggle]").click();
  await expect.poll(() => page.locator(".hero-logo").evaluate((image) => image.currentSrc))
    .toMatch(/\/logo-transparent(?!-dark)[^/]*\.webp$/);
  expect(logos).toHaveLength(2);
});

test("opening and closing the menu preserves scroll on every page", async ({ page }) => {
  const errors = collectPageErrors(page);
  const pagePaths = ["/index.html", "/news.html", "/developments.html", "/party.html", "/calculator.html", "/freeze.html", "/timeouts.html", "/disclaimer.html"];

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);

    for (const pagePath of pagePaths) {
      await page.goto(pagePath, { waitUntil: "load" });
      const positionBefore = await page.evaluate(() => {
        const maxScroll = Math.max(
          0,
          document.documentElement.scrollHeight - document.documentElement.clientHeight
        );
        window.scrollTo(0, Math.min(700, maxScroll));
        return window.scrollY;
      });

      await clickMenuToggle(page);
      const positionWhileOpen = await page.evaluate(() => window.scrollY);
      expect(Math.abs(positionWhileOpen - positionBefore)).toBeLessThan(1);

      await closeMenu(page);
      const positionAfter = await page.evaluate(() => window.scrollY);
      expect(Math.abs(positionAfter - positionBefore)).toBeLessThan(1);
    }
  }

  expect(errors).toEqual([]);
});
