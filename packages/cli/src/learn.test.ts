import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fillForm, launchBrowser, scanFields } from "@calamari/adapters";
import { DataStore } from "@calamari/core";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { learn, recordApplication } from "./learn.js";

const fixture = new URL("../../adapters/fixtures/lever.html", import.meta.url).href;

let browser: Browser;
let dir: string;
beforeAll(async () => {
  browser = await launchBrowser(true);
  dir = await mkdtemp(join(tmpdir(), "calamari-learn-"));
}, 60_000);
afterAll(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("learning", () => {
  it("saves what the user typed, fills it next time, and records every question", async () => {
    const store = new DataStore(dir);
    await store.updateProfile([
      { path: ["applicant", "firstName"], value: "Ada" },
      { path: ["applicant", "lastName"], value: "Byron" },
      { path: ["applicant", "email"], value: "ada@example.com" },
    ]);
    const text = await readFile(store.profilePath, "utf8");
    await writeFile(store.profilePath, `# keep me\n${text}`);

    const page = await browser.newPage();
    await page.goto(fixture);
    const report = await fillForm(page, (await store.readProfile())!, { settleMs: 0 });

    // The user finishes the form.
    await page.fill("[name=org]", "Analytical Engines");
    await page.check("[name='cards[b][field0]'][value=Yes]");
    await page.selectOption("select", "Referral");
    await page.fill("textarea", "Because of the engines.");

    const replies: [RegExp, string][] = [
      [/current[Cc]ompany/, "y"],
      [/Sensitive/, "y"],
    ];
    let asked = "";
    const questions = await learn(store, report, await scanFields(page), {
      say: (line) => void (asked = line),
      ask: async (prompt) => {
        const direct = replies.find(([pattern]) => pattern.test(prompt))?.[1];
        return direct ?? (asked.includes("How did you hear") ? "a" : "n");
      },
    });
    await recordApplication(store, fixture, questions, true);

    const profile = (await store.readProfile())!;
    expect(profile.applicant.currentCompany).toBe("Analytical Engines");
    expect(profile.answers.map((a) => [a.question, a.answer, a.reuse, a.sensitive])).toEqual([
      ["Are you authorized to work in this country?", "Yes", "auto", true],
      ["How did you hear about us?", "Referral", "auto", false],
    ]);
    expect(await readFile(store.profilePath, "utf8")).toContain("# keep me");

    const [application] = await store.readApplications();
    expect(application?.state).toBe("applied");
    expect(application?.questions).toContainEqual({ question: "Email", from: "applicant.email" });
    expect(application?.questions).toContainEqual({
      question: "Why do you want to work here?",
      answer: "Because of the engines.",
    });

    const again = await browser.newPage();
    await again.goto(fixture);
    const second = await fillForm(again, profile, { settleMs: 0 });
    expect(await again.isChecked("[name='cards[b][field0]'][value=Yes]")).toBe(true);
    expect(second.skipped.map((s) => s.label)).not.toContain("How did you hear about us?");
  });
});
