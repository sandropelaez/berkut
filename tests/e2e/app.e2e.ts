import { expect, test, type Page } from "@playwright/test";
import course from "./fixtures/course.json" with { type: "json" };
import lesson from "./fixtures/lesson-u1-b1.json" with { type: "json" };

// Answers the app's API calls from fixtures, and fails the test on any API
// call the fixtures don't cover.
async function mockApi(page: Page) {
  const unexpected: string[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const action = url.searchParams.get("action");
    if (url.pathname === "/api/content" && action === "course") return route.fulfill({ json: course });
    if (url.pathname === "/api/content" && action === "lesson" && url.searchParams.get("id") === "u1-b1") {
      return route.fulfill({ json: lesson });
    }
    unexpected.push(`${route.request().method()} ${url.pathname}${url.search}`);
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  return unexpected;
}

test("home shows the learning path from the API", async ({ page }) => {
  const unexpected = await mockApi(page);
  await page.goto("/");
  await expect(page.getByText("The Alphabet")).toBeVisible();
  await expect(page.getByText("Greetings & Small Talk")).toBeVisible();
  await expect(page.getByText("Saying hello")).toBeVisible();
  expect(unexpected).toEqual([]);
});

test("a lesson opens, teaches, then asks a question", async ({ page }) => {
  const unexpected = await mockApi(page);
  await page.goto("/lesson/u1-b1");
  await expect(page.getByText("Hello in Kazakh")).toBeVisible();
  await expect(page.getByText("0/10")).toBeVisible();
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByText("Hello in Kazakh")).toBeHidden();
  expect(unexpected).toEqual([]);
});

test("tapping an example plays its recorded clip", async ({ page }) => {
  await mockApi(page);
  await page.goto("/lesson/u1-b1");
  const clip = page.waitForResponse((r) => /\/audio\/[0-9a-f]{12}\.mp3$/.test(r.url()));
  await page.getByRole("button", { name: /casual/ }).click();
  const res = await clip;
  expect(res.ok()).toBe(true);
  expect(res.headers()["content-type"]).toContain("audio/");
});

test("welcome page links to sign-up and sign-in", async ({ page }) => {
  await mockApi(page);
  await page.goto("/welcome");
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/auth/register");
  await expect(page.getByRole("link", { name: "I already have an account" })).toHaveAttribute("href", "/auth/login");
});

test("an unknown address goes back home", async ({ page }) => {
  await mockApi(page);
  await page.goto("/no-such-page");
  await expect(page).toHaveURL(/\/$/);
});

test("the page shows no uncaught errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByText("The Alphabet")).toBeVisible();
  expect(errors).toEqual([]);
});
