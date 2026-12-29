import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchBrowser } from "./browser.js";
import { findFormFrame } from "./frames.js";

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser(true);
}, 60_000);
afterAll(() => browser?.close());

const form = (count: number) => `<form>${'<input type="text" aria-label="x">'.repeat(count)}</form>`;

describe("findFormFrame", () => {
  it("finds an embedded board form and ignores other embedded sites", async () => {
    const page = await browser.newPage();
    const pages: Record<string, string> = {
      "careers.example": `<input type="search" aria-label="Search">
        <iframe src="https://ads.example/"></iframe>
        <iframe src="https://job-boards.greenhouse.io/embed"></iframe>`,
      "ads.example": form(9),
      "job-boards.greenhouse.io": form(4),
    };
    // Every request is answered here; nothing goes to the network.
    await page.route("**/*", (route) =>
      route.fulfill({ contentType: "text/html", body: pages[new URL(route.request().url()).hostname] ?? "" }),
    );
    await page.goto("https://careers.example/");
    expect((await findFormFrame(page))?.url()).toBe("https://job-boards.greenhouse.io/embed");
  });
});
