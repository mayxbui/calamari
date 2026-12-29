import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fillForm, findFormFrame, launchBrowser, type FillReport } from "@calamari/adapters";
import type { DataStore } from "@calamari/core";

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

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const browser = await launchBrowser();
  try {
    const page = await (await browser.newContext({ viewport: null })).newPage();
    await page.goto(url, { waitUntil: "load", timeout: 60_000 });
    // Some boards draw the form after the page has loaded.
    await page.waitForSelector("input, textarea", { state: "attached", timeout: 15_000 }).catch(() => {});
    let form = await findFormFrame(page);
    if (!form) {
      await rl.question("No form found. Open the application form in the browser, then press Enter here. ");
      form = (await findFormFrame(page)) ?? page.mainFrame();
    }
    console.log(formatReport(await fillForm(form, profile, resume ? { resume } : {})));
    console.log("\nCheck the form, complete the rest and click Submit yourself.");
    await rl.question("Press Enter here when you are done, to close the browser. ");
  } finally {
    rl.close();
    await browser.close().catch(() => {});
  }
}
