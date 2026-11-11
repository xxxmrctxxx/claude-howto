import { expect, test, type Page } from "@playwright/test";
import { DEBUG_CHALLENGES } from "../src/content/labs/debug-challenges";
import { open } from "./helpers";

const PAGES = [
  "/",
  "/hoc/",
  "/hoc/prompt-engineering/prompt-la-gi/",
  "/hoc/workflow-tu-dong-hoa/an-toan-phan-quyen/",
  "/thuc-hanh/prompt-builder/",
  "/thuc-hanh/terminal/",
  "/thuc-hanh/token/",
  "/tien-do/",
  "/kiem-tra-dau-vao/",
];

/** Records every Content Security Policy violation the page reports. */
function trackViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
  });
  page.on("pageerror", (e) => {
    if (/Content Security Policy/i.test(e.message)) violations.push(e.message);
  });
  return violations;
}

async function policy(page: Page): Promise<string> {
  return (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content")) ?? "";
}

test("every page ships a strict Content Security Policy before any script", async ({ page }) => {
  for (const url of PAGES) {
    await page.goto(url);
    const csp = await policy(page);
    const scriptSrc = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src")) ?? "";
    expect(scriptSrc, url).toMatch(/^script-src 'self'( 'sha256-[A-Za-z0-9+/=]+')+$/);
    expect(csp, url).toContain("object-src 'none'");
    expect(csp, url).not.toContain("unsafe-eval");
    expect(csp, url).toContain("base-uri 'self'");
    // The policy must come before the first script, or that script is not covered.
    const head = await page.evaluate(() => [...document.head.children].map((el) => el.tagName + (el.getAttribute("http-equiv") ?? "")));
    expect(head.indexOf("METAContent-Security-Policy"), url).toBeLessThan(head.indexOf("SCRIPT") === -1 ? Infinity : head.indexOf("SCRIPT"));
    expect(await page.locator('meta[name="referrer"]').getAttribute("content"), url).toBe("same-origin");
  }
});

test("pages, lessons, diagrams and quizzes run with no CSP violations", async ({ page }) => {
  const violations = trackViolations(page);
  for (const url of PAGES) {
    await open(page, url);
    await page.waitForLoadState("networkidle");
  }
  await open(page, "/hoc/prompt-engineering/prompt-la-gi/");
  await expect(page.getByTestId("mermaid").locator("svg")).toBeVisible();
  expect(violations).toEqual([]);
});

test("an inline script injected into a page does not run", async ({ page }) => {
  const violations = trackViolations(page);
  await open(page, "/");
  const ran = await page.evaluate(async () => {
    const s = document.createElement("script");
    s.textContent = "window.__injected = true";
    document.head.appendChild(s);
    await new Promise((r) => setTimeout(r, 100));
    return (window as unknown as { __injected?: boolean }).__injected === true;
  });
  expect(ran).toBe(false);
  await expect.poll(() => violations.length).toBeGreaterThan(0);
});

test("debug challenge still runs learner code in its worker under the policy", async ({ page }) => {
  const violations = trackViolations(page);
  const ch = DEBUG_CHALLENGES[0];
  await open(page, "/thuc-hanh/debug/");
  await page.getByTestId(`code-line-${ch.buggyLine}`).click();
  await page.getByRole("radio", { name: ch.fixOptions.find((f) => f.correct)!.text }).click();
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 20_000 });
  await page.evaluate((code) => {
    (window as unknown as { monaco: { editor: { getModels(): { setValue(v: string): void }[] } } }).monaco.editor.getModels()[0].setValue(code);
  }, ch.solution);
  await page.getByTestId("debug-run").click();
  await expect(page.getByTestId("debug-pass")).toBeVisible();
  expect(violations).toEqual([]);
});

test("project builder preview runs the learner's inline script in an isolated sandbox", async ({ page }) => {
  const violations = trackViolations(page);
  await open(page, "/thuc-hanh/project-builder/");
  await page.getByTestId("project-step-khung").click();
  await page.getByTestId("project-html").fill(
    `<!doctype html><html><body><p id="x">chua chay</p><script>document.getElementById("x").textContent = "script da chay, origin=" + self.origin;</script></body></html>`,
  );
  await page.getByRole("button", { name: /Xem bản xem trước/ }).click();
  const preview = page.frameLocator('[data-testid="project-preview"]');
  // Runs, but on an opaque origin: no access to the academy's storage or DOM.
  await expect(preview.locator("#x")).toHaveText("script da chay, origin=null");
  expect(violations).toEqual([]);
});

test("the preview page refuses to render when opened outside a sandbox", async ({ page }) => {
  await page.goto("/sandbox/preview.html");
  await expect(page.locator("body")).toContainText("chỉ dùng cho bản xem trước");
});
