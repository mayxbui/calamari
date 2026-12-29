import { fileURLToPath, pathToFileURL } from "node:url";
import { ProfileSchema } from "@calamari/core";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "./browser.js";
import { fillForm } from "./fill.js";

const fixture = (name: string) => new URL(`../fixtures/${name}.html`, import.meta.url).href;
const resume = fileURLToPath(new URL("../fixtures/README.md", import.meta.url));

const profile = ProfileSchema.parse({
  applicant: {
    firstName: "Ada",
    lastName: "Byron",
    email: "ada@example.com",
    phone: "555-0100",
    location: "London",
    links: { linkedin: "https://linkedin.example/ada", github: "https://github.example/ada" },
  },
  answers: [
    { question: "Which languages do you speak?", answer: "English, Spanish", reuse: "auto" },
    { question: "Are you authorized to work in this country?", answer: "Yes", sensitive: true, reuse: "auto" },
    { question: "How did you hear about us?", answer: "Referral" },
    { question: "Gender", answer: "Female", sensitive: true, reuse: "confirm" },
  ],
});

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser(true);
}, 60_000);
afterAll(() => browser?.close());

async function run(name: string): Promise<{ page: Page; report: Awaited<ReturnType<typeof fillForm>> }> {
  const page = await browser.newPage();
  await page.goto(fixture(name));
  const report = await fillForm(page, profile, { resume, settleMs: 0 });
  // The one thing autofill must never do.
  expect(await page.evaluate(() => (window as unknown as { __submitted: boolean }).__submitted)).toBe(false);
  return { page, report };
}

const labels = (items: { label: string }[]) => items.map((i) => i.label);
const fileCount = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => (el as HTMLInputElement).files!.length);

describe("fillForm", () => {
  it("fills a Lever-style form, including choices", async () => {
    const { page, report } = await run("lever");
    expect(await page.inputValue("[name=name]")).toBe("Ada Byron");
    expect(await page.inputValue("[name=email]")).toBe("ada@example.com");
    expect(await page.inputValue("[name='urls[GitHub]']")).toBe("https://github.example/ada");
    expect(await page.locator("[name='cards[a][field0]']:checked").count()).toBe(2);
    expect(await page.isChecked("[name='cards[b][field0]'][value=Yes]")).toBe(true);
    expect(await page.inputValue("select")).toBe("Referral");
    expect(await fileCount(page, "[name=resume]")).toBe(1);
    expect(labels(report.skipped)).toEqual(["Current company", "Why do you want to work here?"]);
    expect(report.filled.find((f) => f.label === "How did you hear about us?")?.check).toContain("confirm");
  });

  it("leaves dropdowns and unconfirmed sensitive answers to the user", async () => {
    const { page, report } = await run("greenhouse");
    expect(await page.inputValue("#first_name")).toBe("Ada");
    expect(await page.inputValue("#phone")).toBe("555-0100");
    expect(await page.inputValue("#gender")).toBe("");
    expect(await fileCount(page, "#resume")).toBe(1);
    expect(await fileCount(page, "#cover_letter")).toBe(0);
    expect(report.skipped.find((s) => s.label === "Gender")?.reason).toBe("sensitive question");
    expect(labels(report.skipped)).toContain("Will you now or in the future require visa sponsorship?");
  });

  it("reports Ashby-style answer buttons without clicking any button", async () => {
    const { page, report } = await run("ashby");
    expect(await page.inputValue("#_systemfield_name")).toBe("Ada Byron");
    expect(await fileCount(page, "#_systemfield_resume")).toBe(1);
    expect(labels(report.skipped)).toEqual(["Are you able to work from our office?"]);
    expect(await page.locator("[name='f-7a3']").getAttribute("data-value")).toBeNull();
  });
});
