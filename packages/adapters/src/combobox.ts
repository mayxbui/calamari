import type { Frame, Locator, Page } from "playwright-core";
import { normalize } from "./match.js";

/** The index of the option that means `wanted`: the same text, or the only one that starts with it. */
export function matchOption(options: string[], wanted: string): number {
  const target = normalize(wanted);
  if (!target) return -1;
  const names = options.map(normalize);
  const exact = names.indexOf(target);
  if (exact >= 0) return exact;
  const starting = names.flatMap((name, i) => (name.startsWith(`${target} `) ? [i] : []));
  return starting.length === 1 ? starting[0]! : -1;
}

/**
 * Picks an option in a type-to-filter dropdown, such as those on Greenhouse. The only things
 * clicked are the field itself and an option in the list that the field says it controls.
 * Enter is never pressed. Returns the text of the chosen option, or undefined if none matched.
 */
export async function chooseOption(page: Page | Frame, input: Locator, wanted: string): Promise<string | undefined> {
  await input.click();
  await input.fill(wanted);
  const listId = await input.getAttribute("aria-controls");
  const options = listId
    ? page.locator(`[id="${listId}"] [role=option]`)
    : input.locator("xpath=following::*[@role='listbox'][1]").locator("[role=option]");
  // Some lists are fetched as you type.
  await options.first().waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
  const texts = (await options.allInnerTexts()).map((t) => t.trim());
  const index = matchOption(texts, wanted);
  if (index < 0) {
    await input.fill("");
    await input.blur();
    return undefined;
  }
  await options.nth(index).click();
  await input.blur();
  return texts[index];
}
