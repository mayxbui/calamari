import type { Frame, Page } from "playwright-core";
import { scanFields } from "./scan.js";

const BOARD_HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com)$/;

/**
 * The frame holding the application form. Company career pages often embed the board's form.
 * Only the page itself and frames served by a supported board are considered, so personal
 * details are never typed into some other embedded site.
 */
export async function findFormFrame(page: Page): Promise<Frame | undefined> {
  let best: { frame: Frame; count: number } | undefined;
  for (const frame of page.frames()) {
    if (frame !== page.mainFrame()) {
      const host = URL.canParse(frame.url()) ? new URL(frame.url()).hostname : "";
      if (!BOARD_HOSTS.test(host)) continue;
    }
    const fields = await scanFields(frame).catch(() => []);
    // A search box or newsletter field alone is not an application form.
    const count = fields.length;
    if (count >= 3 && count > (best?.count ?? 0)) best = { frame, count };
  }
  return best?.frame;
}
