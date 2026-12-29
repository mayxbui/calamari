import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { fillForm, findFormFrame, launchBrowser, scanFields, type FillReport } from "@calamari/adapters";
import type { DataStore } from "@calamari/core";
import { learn, recordApplication } from "./learn.js";
import { terminal } from "./setup.js";

export function formatReport(report: FillReport): string {
  const lines = [`Filled ${report.filled.length}:`];
  for (const f of report.filled) lines.push(`  ${f.label}: ${f.value}${f.check ? `  <- ${f.check}` : ""}`);
  if (report.skipped.length > 0) {
    lines.push(`Left for you (${report.skipped.length}):`);
    for (const s of report.skipped) lines.push(`  ${s.required ? "*" : " "} ${s.label}: ${s.reason}`);
    lines.push("  (* required)");
  }
  return lines.join("\n");
}

export async function applyCommand(store: DataStore, url: string | undefined): Promise<void> {
  if (!url || !/^(https?|file):\/\//.test(url)) throw new Error("Usage: calamari apply <job application url>");
  const profile = await store.readProfile();
  if (!profile) throw new Error("No profile yet. Run `calamari setup` first.");

  let resume = profile.resume && resolve(store.dir, profile.resume);
  if (resume && !(await access(resume).then(() => true, () => false))) {
    console.log(`Resume not found at ${resume}; attach it yourself.`);
    resume = undefined;
  }

  const io = terminal();
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: null })).newPage();
    await page.goto(url, { waitUntil: "load", timeout: 60_000 });
    // Some boards draw the form after the page has loaded.
    await page.waitForSelector("input, textarea", { state: "attached", timeout: 15_000 }).catch(() => {});
    let form = await findFormFrame(page);
    if (!form) {
      await io.ask("No form found. Open the application form in the browser, then press Enter here. ");
      form = (await findFormFrame(page)) ?? page.mainFrame();
    }
    const report = await fillForm(form, profile, resume ? { resume } : {});
    io.say(formatReport(report));
    io.say("\nCheck the form and complete the rest in the browser.");
    await io.ask("Press Enter here BEFORE you click Submit, so your answers can be read. ");

    const fields = await scanFields(form).catch(() => []);
    if (fields.length === 0) io.say("The form is gone, so only what was filled automatically is recorded.");
    const questions = await learn(store, report, fields, io);

    const submitted = /^y/i.test((await io.ask("Now click Submit. Did you submit it? (y/n) ")).trim());
    await recordApplication(store, url, questions, submitted);
    io.say(`Recorded as ${submitted ? "applied" : "not submitted"}.`);
  } finally {
    io.close();
    await browser.close().catch(() => {});
  }
}
