import { type Page } from "@playwright/test";
import { test, expect } from "./portal-mock";

const scroller = (page: Page) => page.locator(".chat-list").locator("..");
// A picture of one pixel, as PNG: what a message sent again takes with it has to be one it can send.
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const left = (page: Page) => scroller(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

test("scrolled up and back down to the end while an answer grows, it is not taken back to the answer's start", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => localStorage.setItem("pithagoras.anchorFollow", "1"));
  await page.goto("/tests/chat.html?phase=model&answers");
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill("Eine Frage");
  await box.press("Enter");
  await expect(page.getByText("Line 12 of the new answer")).toBeVisible();
  // Held first: the answer's start at the top edge, its end out of view below.
  const startFromTop = () => scroller(page).evaluate((el) => {
    const row = [...el.querySelectorAll<HTMLElement>("[data-key]")].find((r) => r.textContent?.includes("Line 1 of the new answer"));
    return row ? Math.abs(row.getBoundingClientRect().top - el.getBoundingClientRect().top) : Infinity;
  });
  await expect.poll(startFromTop).toBeLessThanOrEqual(2);
  expect(await left(page)).toBeGreaterThan(100);
  await page.mouse.move(450, 300);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(150);
  // Turned down until it is at the end: a line that arrives between the turn
  // and the box hearing it can leave it a line short of the end, as it can
  // in reading mode without the anchor (NEAR_END in use-follow-bottom).
  await expect.poll(async () => {
    await page.mouse.wheel(0, 8000);
    await page.waitForTimeout(100);
    return left(page);
  }).toBeLessThanOrEqual(2);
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

for (const [kind, start] of [["thinks", "reasoning and a tool call"], ["tools", "a message that only calls a tool"], ["both", "reasoning and words that arrive together"]]) test(`an answer that starts with ${start} is held at the start of its steps`, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => localStorage.setItem("pithagoras.anchorFollow", "1"));
  await page.goto(`/tests/chat.html?phase=model&answers=${kind}`);
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill("Eine Frage");
  await box.press("Enter");
  await expect(page.getByText("Line 12 of the new answer")).toBeVisible();
  const stepsFromTop = () => scroller(page).evaluate((el) => {
    const rows = [...el.querySelectorAll<HTMLElement>("[data-key]")];
    const prompt = rows.filter((r) => r.textContent?.includes("Eine Frage")).pop();
    const steps = prompt ? rows[rows.indexOf(prompt) + 1] : undefined;
    return steps?.dataset.key?.startsWith("steps:") ? Math.abs(steps.getBoundingClientRect().top - el.getBoundingClientRect().top) : Infinity;
  });
  await expect.poll(stepsFromTop).toBeLessThanOrEqual(2);
  expect(await left(page)).toBeGreaterThan(100);
});

test("a message held back as queued mid-run does not take the view to the answer before; once taken in, its answer is held", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => localStorage.setItem("pithagoras.anchorFollow", "1"));
  await page.goto("/tests/chat.html?phase=turns&answers=queued");
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill("Eine Frage");
  const before = await scroller(page).evaluate((el) => el.scrollTop);
  // Every frame while it waits as queued: the view does not go up.
  const lowest = scroller(page).evaluate((el) => new Promise<number>((done) => {
    let low = el.scrollTop;
    const t0 = performance.now();
    const tick = () => {
      low = Math.min(low, el.scrollTop);
      if (performance.now() - t0 > 700) done(low); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  await box.press("Enter");
  expect(await lowest).toBeGreaterThanOrEqual(before - 2);
  await expect(page.getByText("Line 12 of the new answer")).toBeVisible();
  const startFromTop = () => scroller(page).evaluate((el) => {
    const row = [...el.querySelectorAll<HTMLElement>("[data-key]")].find((r) => r.textContent?.includes("Line 1 of the new answer"));
    return row ? Math.abs(row.getBoundingClientRect().top - el.getBoundingClientRect().top) : Infinity;
  });
  await expect.poll(startFromTop).toBeLessThanOrEqual(2);
});

test("a message sent again from the conversation has its answer held at its start too", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => localStorage.setItem("pithagoras.anchorFollow", "1"));
  await page.goto("/tests/chat.html?phase=turns&answers");
  const again = page.getByRole("button", { name: "Send again as a new message" }).last();
  await again.locator("xpath=ancestor::*[@data-key][1]").hover();
  await again.click();
  await expect(page.getByText("Line 12 of the new answer")).toBeVisible();
  const startFromTop = () => scroller(page).evaluate((el) => {
    const row = [...el.querySelectorAll<HTMLElement>("[data-key]")].find((r) => r.textContent?.includes("Line 1 of the new answer"));
    return row ? Math.abs(row.getBoundingClientRect().top - el.getBoundingClientRect().top) : Infinity;
  });
  await expect.poll(startFromTop).toBeLessThanOrEqual(2);
});

test("a notice between the message and its answer is not what is held: the answer is", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => localStorage.setItem("pithagoras.anchorFollow", "1"));
  await page.goto("/tests/chat.html?phase=model&answers=notice");
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill("Eine Frage");
  await box.press("Enter");
  await expect(page.getByText("Line 12 of the new answer")).toBeVisible();
  const startFromTop = () => scroller(page).evaluate((el) => {
    const row = [...el.querySelectorAll<HTMLElement>("[data-key]")].find((r) => r.textContent?.includes("Line 1 of the new answer"));
    return row ? Math.abs(row.getBoundingClientRect().top - el.getBoundingClientRect().top) : Infinity;
  });
  await expect.poll(startFromTop).toBeLessThanOrEqual(2);
});

test("a message sent again while its picture is fetched, with another said meanwhile, has its own answer held", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => localStorage.setItem("pithagoras.anchorFollow", "1"));
  // The picture of the message sent again, as the portal serves it, comes only when the test lets it.
  let release = () => {};
  const fetched = new Promise<void>((resolve) => (release = resolve));
  let holding = false;
  await page.route("**/api/sessions/preview/images/**", async (route) => {
    if (holding) await fetched;
    await route.fulfill({ body: PIXEL, contentType: "image/png" }).catch(() => {});
  });
  await page.goto("/tests/chat.html?phase=pictures&answers");
  const box = page.getByRole("textbox").last();
  const say = async (text: string) => {
    await box.click();
    await box.fill(text);
    await box.press("Enter");
  };
  // Something said after the message with the picture, so that one is sent again rather than retried.
  await say("Erste Frage");
  await expect(page.getByText("Line 30 of the new answer")).toBeVisible();
  const row = page.locator("[data-key]", { hasText: "Paint a lighthouse, then make it blue." }).first();
  await row.hover();
  holding = true;
  await row.getByRole("button", { name: "Send again as a new message" }).click();
  // While its picture is on its way, another message is said, and its answer is written.
  await say("Zweite Frage");
  await expect(page.getByText("Line 25 of answer 2")).toBeVisible();
  // The picture comes, and the message sent again reaches the transcript only once that
  // answer is done: the last lines of it come in between.
  await page.evaluate(() => ((window as any).echoDelay = 1500));
  release();
  await expect.poll(() => page.evaluate(() => (window as any).sent)).toEqual(["Erste Frage", "Zweite Frage", "Paint a lighthouse, then make it blue."]);
  await expect(page.getByText("Line 12 of answer 3")).toBeVisible();
  const startFromTop = () => scroller(page).evaluate((el) => {
    const row = [...el.querySelectorAll<HTMLElement>("[data-key]")].find((r) => r.textContent?.includes("Line 1 of answer 3"));
    return row ? Math.abs(row.getBoundingClientRect().top - el.getBoundingClientRect().top) : Infinity;
  });
  await expect.poll(startFromTop).toBeLessThanOrEqual(2);
  expect(await left(page)).toBeGreaterThan(100);
});

test("a short answer held at its start stays there when the chat is made smaller", async ({ page }) => {
  // Tall at first: the answer fits, so it is held at the end, which can be scrolled no further.
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.addInitScript(() => {
    localStorage.setItem("pithagoras.anchorFollow", "1");
    (window as any).answerLines = 6;
  });
  await page.goto("/tests/chat.html?phase=model&answers");
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill("Eine Frage");
  await box.press("Enter");
  await expect(page.getByText("Line 6 of the new answer")).toBeVisible();
  await page.waitForTimeout(500);
  const startFromTop = () => scroller(page).evaluate((el) => {
    const row = [...el.querySelectorAll<HTMLElement>("[data-key]")].find((r) => r.textContent?.includes("Line 1 of the new answer"));
    return row ? row.getBoundingClientRect().top - el.getBoundingClientRect().top : -Infinity;
  });
  expect(await startFromTop()).toBeGreaterThanOrEqual(0);
  // Smaller, as when the keyboard comes up: the answer is now taller than the chat, and its start is still at the top.
  await page.setViewportSize({ width: 900, height: 480 });
  await page.waitForTimeout(500);
  expect(Math.abs(await startFromTop())).toBeLessThanOrEqual(2);
  expect(await left(page)).toBeGreaterThan(50);
});

const startFromTop = (page: Page) => scroller(page).evaluate((el) => {
  const row = [...el.querySelectorAll<HTMLElement>("[data-key]")].find((r) => r.textContent?.includes("Line 1 of the new answer"));
  return row ? row.getBoundingClientRect().top - el.getBoundingClientRect().top : -Infinity;
});

test("a held answer stays held when the chat is made narrower or wider and the browser keeps it in place", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("pithagoras.anchorFollow", "1");
    (window as any).answerLines = 12;
  });
  await page.goto("/tests/chat.html?phase=model&answers");
  const box = page.getByRole("textbox").last();
  await box.click();
  // Long enough to wrap again when the chat changes width: what is above the answer gets taller or shorter.
  await box.fill("A question long enough to take more lines in a narrow chat than in a wide one. ".repeat(8));
  await box.press("Enter");
  await expect(page.getByText("Line 12 of the new answer")).toBeVisible();
  await page.waitForTimeout(500);
  expect(Math.abs(await startFromTop(page))).toBeLessThanOrEqual(2);
  // Wider: the question takes fewer lines, and the browser moves the box to keep the answer where it was.
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForTimeout(400);
  // Taller: the answer now fits, and is held at the end.
  await page.setViewportSize({ width: 1600, height: 1300 });
  await page.waitForTimeout(400);
  // Smaller again, as when the keyboard comes up: the answer still starts at the top.
  await page.setViewportSize({ width: 1600, height: 450 });
  await page.waitForTimeout(500);
  expect(Math.abs(await startFromTop(page))).toBeLessThanOrEqual(2);
  expect(await left(page)).toBeGreaterThan(50);
});

test("a short answer put back at its start when the chat is made smaller offers the way to the end", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.addInitScript(() => {
    localStorage.setItem("pithagoras.anchorFollow", "1");
    (window as any).answerLines = 4;
  });
  await page.goto("/tests/chat.html?phase=model&answers");
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill("Eine Frage");
  await box.press("Enter");
  await expect(page.getByText("Line 4 of the new answer")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: /^(Jump to the end|Latest output)$/ })).toHaveCount(0);
  await page.setViewportSize({ width: 900, height: 450 });
  await page.waitForTimeout(500);
  expect(Math.abs(await startFromTop(page))).toBeLessThanOrEqual(2);
  expect(await left(page)).toBeGreaterThan(50);
  await expect(page.getByRole("button", { name: /^(Jump to the end|Latest output)$/ })).toBeVisible();
});
