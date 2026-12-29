import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import type { DataStore, Profile, ProfileChange } from "@calamari/core";

export interface SetupIO {
  /** Asks one question and returns what the user typed; "" skips. */
  ask(question: string): Promise<string>;
  say(line: string): void;
}

interface Question {
  path: string[];
  label: string;
  required?: boolean;
  parse?: (input: string) => unknown;
}

const yesNo = (input: string): boolean | undefined =>
  /^y(es)?$/i.test(input) ? true : /^no?$/i.test(input) ? false : undefined;

const list = (input: string): string[] => input.split(",").map((s) => s.trim()).filter(Boolean);

const QUESTIONS: Question[] = [
  { path: ["applicant", "firstName"], label: "First name", required: true },
  { path: ["applicant", "lastName"], label: "Last name", required: true },
  { path: ["applicant", "email"], label: "Email", required: true },
  { path: ["applicant", "phone"], label: "Phone", required: true },
  { path: ["resume"], label: "Path to your resume file", required: true },
  { path: ["applicant", "location"], label: "Location (city, region, country)" },
  { path: ["applicant", "currentCompany"], label: "Current company" },
  { path: ["applicant", "links", "linkedin"], label: "LinkedIn URL" },
  { path: ["applicant", "links", "github"], label: "GitHub URL" },
  { path: ["applicant", "links", "portfolio"], label: "Portfolio URL" },
  {
    path: ["applicant", "workAuthorization", "authorizedCountries"],
    label: "Countries you may work in without sponsorship (comma separated)",
    parse: list,
  },
  {
    path: ["applicant", "workAuthorization", "needsSponsorship"],
    label: "Do you need visa sponsorship? (y/n)",
    parse: yesNo,
  },
];

function valueAt(profile: Profile | undefined, path: string[]): unknown {
  return path.reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], profile);
}

const isEmpty = (value: unknown) => value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

/** True for folders that a sync client is likely to copy to the cloud. */
export function looksCloudSynced(dir: string): boolean {
  return /[\\/](onedrive[^\\/]*|dropbox|google ?drive|my drive|icloud ?drive|com~apple~clouddocs)([\\/]|$)/i.test(dir);
}

/** Asks only for what is still missing, so existing values are never overwritten. */
export async function runSetup(store: DataStore, io: SetupIO): Promise<void> {
  if (looksCloudSynced(store.dir)) {
    io.say(`Warning: ${store.dir} looks cloud-synced. Your personal data would be uploaded.`);
    io.say("Set CALAMARI_DATA_DIR to a local folder to avoid that.");
  }
  const profile = await store.readProfile();
  const missing = QUESTIONS.filter((q) => isEmpty(valueAt(profile, q.path)));
  if (missing.length > 0) io.say("Press Enter to skip a question.");

  const unanswered: string[] = [];
  for (const question of missing) {
    let input = (await io.ask(`${question.label}: `)).trim();
    if (question.path[0] === "resume" && input !== "") {
      // Windows "Copy as path" wraps the path in quotes.
      input = input.replace(/^"(.*)"$/, "$1");
      const found = await access(resolve(store.dir, input)).then(() => true, () => false);
      if (!found) {
        io.say(`No file at ${input}; not saved.`);
        input = "";
      }
    }
    const value = input === "" ? undefined : question.parse ? question.parse(input) : input;
    if (isEmpty(value)) {
      if (question.required) unanswered.push(question.label);
      continue;
    }
    // Saved one at a time, so stopping halfway loses nothing.
    const change: ProfileChange = { path: question.path, value };
    await store.updateProfile([change]);
  }

  io.say(`Profile: ${store.profilePath}`);
  if (unanswered.length > 0) io.say(`Still needed before applying: ${unanswered.join(", ")}. Run setup again.`);
}

/** Questions and answers on the terminal. Reads line by line, so piped input works too. */
export function terminal(): SetupIO & { close(): void } {
  const rl = createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  return {
    ask: async (question) => {
      process.stdout.write(question);
      return (await lines.next()).value ?? "";
    },
    say: (line) => console.log(line),
    close: () => rl.close(),
  };
}

export async function setupCommand(store: DataStore): Promise<void> {
  const io = terminal();
  try {
    await runSetup(store, io);
  } finally {
    io.close();
  }
}
