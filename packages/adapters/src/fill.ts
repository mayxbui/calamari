import type { Profile } from "@calamari/core";
import type { Frame, Page } from "playwright-core";
import { chooseOption, matchOption } from "./combobox.js";
import { isResumeField, normalize, plan, type Planned } from "./match.js";
import { scanFields, type Field } from "./scan.js";

export interface Filled {
  /** Identifies the field, to match it up after the user has worked on the form. */
  id: string;
  label: string;
  value: string;
  source: string;
  check?: string;
}

export interface Skipped {
  id: string;
  /** The profile value that would have filled this, if it were set. */
  missing?: string;
  label: string;
  reason: string;
  required: boolean;
}

export interface FillReport {
  filled: Filled[];
  skipped: Skipped[];
}

export interface FillOptions {
  /** Absolute path of the resume to upload. */
  resume?: string;
  /** Time given to the board to parse the resume before the other fields are filled. */
  settleMs?: number;
}

/** Stays the same across scans of one form. */
export const fieldId = (field: Field) => `${field.key}|${field.label}`;

/** What the form holds, in the words a saved answer would use. */
export function answerOf(field: Field): string {
  if (field.type === "checkbox" && field.options.length === 1) return field.value ? "Yes" : "";
  return field.value;
}

/** Whether the form shows the value that was meant to be entered. */
export function holds(field: Field, wanted: string): boolean {
  if (field.inputType === "tel") {
    const digits = (s: string) => s.replace(/\D/g, "");
    return digits(field.value).endsWith(digits(wanted));
  }
  return field.type === "text" || field.type === "textarea" ? field.value === wanted : normalize(field.value) === normalize(wanted);
}

/**
 * Puts a value in one field. Only tagged form controls and dropdown options are touched:
 * no button is ever clicked and no key is pressed, so the form cannot be sent from here.
 * Returns why it could not, or for a dropdown, which option was picked.
 */
async function enter(page: Page | Frame, field: Field, value: string): Promise<string | undefined | { picked: string }> {
  const target = page.locator(`[data-calamari-id="${field.id}"]`);
  if (field.type === "buttons") return "this kind of control is not supported yet";
  if (field.type === "combobox") {
    const picked = await chooseOption(page, target, value);
    return picked === undefined ? `"${value}" is not one of the choices` : { picked };
  }
  if (field.type === "text" || field.type === "textarea") {
    await target.fill(value);
    return;
  }
  const single = field.type === "checkbox" && field.options.length === 1;
  if (single) {
    if (!/^(yes|no)$/i.test(value)) return `"${value}" is not yes or no`;
    await target.setChecked(/^yes$/i.test(value));
    return;
  }
  const wanted = field.type === "checkbox" ? value.split(",") : [value];
  const indexes = wanted.map((w) => field.options.findIndex((o) => normalize(o) === normalize(w)));
  if (indexes.includes(-1)) return `"${value}" is not one of the choices`;
  if (field.type === "select") await target.selectOption({ label: await optionText(page, field, indexes[0]!) });
  else for (const index of indexes) await target.nth(index).check();
  return;
}

/** The option's exact text, which the cleaned label may differ from. */
function optionText(page: Page | Frame, field: Field, index: number): Promise<string> {
  return page
    .locator(`[data-calamari-id="${field.id}"]`)
    .evaluate((el, i) => [...(el as HTMLSelectElement).options].filter((o) => o.value !== "")[i]!.text, index);
}

export async function fillForm(page: Page | Frame, profile: Profile, options: FillOptions = {}): Promise<FillReport> {
  const report: FillReport = { filled: [], skipped: [] };
  const skip = (field: Field, reason: string, missing?: string) =>
    report.skipped.push({ id: fieldId(field), label: field.label || field.key, reason, required: field.required, ...(missing && { missing }) });

  // The resume goes first, because some boards parse it and overwrite other fields.
  let fields = await scanFields(page);
  const resumeField = fields.find(isResumeField);
  if (resumeField && options.resume) {
    await page.locator(`[data-calamari-id="${resumeField.id}"]`).setInputFiles(options.resume);
    report.filled.push({ id: fieldId(resumeField), label: resumeField.label || "Resume", value: options.resume, source: "resume" });
    await page.waitForTimeout(options.settleMs ?? 3000);
    fields = await scanFields(page);
  }

  const entered: { field: Field; planned: Planned }[] = [];
  for (const field of fields) {
    if (field.type === "file") {
      if (!isResumeField(field)) skip(field, "attach this file yourself");
      else if (!options.resume) skip(field, "no resume in your profile");
      continue;
    }
    const planned = plan(field, profile);
    if ("skip" in planned) {
      // Anything already in the field (a board default, or parsed from the resume) is left alone.
      if (!field.value) skip(field, planned.skip, planned.missing);
      continue;
    }
    const result = await enter(page, field, planned.value).catch((err: Error) => err.message.split("\n")[0]);
    if (typeof result === "string") skip(field, result);
    else if (result) {
      // A longer option than the saved answer is worth a look.
      const check = matchOption([result.picked], planned.value) === 0 && normalize(result.picked) !== normalize(planned.value)
        ? "closest option, confirm it" : planned.check;
      entered.push({ field, planned: { ...planned, value: result.picked, ...(check && { check }) } });
    } else entered.push({ field, planned });
  }

  // Read everything back, so only values that stuck are reported as filled.
  const after = new Map((await scanFields(page)).map((f) => [f.key, f]));
  for (const { field, planned } of entered) {
    const now = after.get(field.key);
    const single = field.type === "checkbox" && field.options.length === 1;
    const stuck = now && (single ? (now.value !== "") === /^yes$/i.test(planned.value) : holds(now, planned.value));
    if (stuck) report.filled.push({ id: fieldId(field), label: field.label || field.key, ...planned });
    else skip(field, "the form did not keep the value");
  }
  return report;
}
