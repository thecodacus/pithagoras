import { type Page } from "@playwright/test";
import { test, expect } from "./portal-mock";

const scroller = (page: Page) => page.locator(".chat-list").locator("..");
const left = (page: Page) => scroller(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

test("scrolled up and back down to the end while an answer grows, it is not taken back to the answer's start", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/tests/chat.html?phase=model&answers");
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill("Eine Frage");
  await box.press("Enter");
  await expect(page.getByText("Line 12 of the new answer")).toBeVisible();
  await page.mouse.move(450, 300);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(150);
  await page.mouse.wheel(0, 8000);
  await expect.poll(() => left(page)).toBeLessThanOrEqual(2);
  const atEnd = await scroller(page).evaluate((el) => el.scrollTop);
  // Every frame until the answer is done: it never goes back up.
  const lowest = await scroller(page).evaluate((el) => new Promise<number>((done) => {
    let low = el.scrollTop;
    const t0 = performance.now();
    const tick = () => {
      low = Math.min(low, el.scrollTop);
      if (performance.now() - t0 > 3000) done(low); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  expect(lowest).toBeGreaterThanOrEqual(atEnd - 2);
});
