const { test, expect } = require("@playwright/test");

test("returning to the directory does not put the tool back in the browser's Back path", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/news.html");
  await page.goto("/developments.html?party=4722203");
  await page.getByRole("link", { name: "Живой лог" }).click();
  await expect(page).toHaveURL(/\/party\.html$/);
  await page.locator(".tools-back").click();
  await expect(page).toHaveURL(/\/developments\.html(?:\?.*)?$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/news\.html$/);
});

test("Back and Forward restore the selected live party without adding directory entries", async ({ page }) => {
  const headers = { "Access-Control-Allow-Origin": "*" };
  await page.route("**/api/v1/overview*", (route) => route.fulfill({
    headers, json: { catalogue: { status: "ready", parties: [] }, auto: {}, poll_interval_ms: 5000 },
  }));
  await page.route("**/api/v1/parties/*/log*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2);
    const messages = [{ clock: "14:20", kind: "start", text: `Лог ${id}` }];
    return route.fulfill({ headers, json: {
      status: "ready", party: { id, street: "Сумеречный переулок", is_over: false, complete: true },
      messages: messages.slice(Number(new URL(route.request().url()).searchParams.get("after"))),
      count: 1, revision: "a".repeat(64), reset: false, players: [],
    } });
  });
  await page.goto("/news.html");
  await page.goto("/developments.html?party=4722203");
  await page.getByRole("link", { name: "Живой лог" }).click();
  const input = page.getByLabel("Номер партии");
  await input.fill("4040");
  await input.press("Enter");
  await expect(page.getByText("Лог 4040")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/developments\.html\?party=4722203$/);
  await page.goForward();
  await expect(input).toHaveValue("4040");
  await expect(page.getByText("Лог 4040")).toBeVisible();
  await page.locator(".tools-back").click();
  await expect(page).toHaveURL(/\/developments\.html\?party=4722203$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/news\.html$/);
});

test("a direct tool visit can still open the directory", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/freeze.html?party=101&turn=day%3A1");
  await page.locator(".tools-back").click();
  await expect(page).toHaveURL(/\/developments\.html\?party=101&turn=day%3A1$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/freeze\.html\?party=101&turn=day%3A1$/);
});
