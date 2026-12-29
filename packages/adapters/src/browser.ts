import { chromium, type Browser } from "playwright-core";

/** Starts the Chrome or Edge already installed on this computer, so nothing is downloaded. */
export async function launchBrowser(headless = false): Promise<Browser> {
  const failures: string[] = [];
  for (const channel of ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ channel, headless });
    } catch (err) {
      failures.push((err as Error).message.split("\n")[0]!);
    }
  }
  throw new Error(`Could not start Chrome or Edge. Install one of them.\n${failures.join("\n")}`);
}
