import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataStore } from "@calamari/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { looksCloudSynced, runSetup } from "./setup.js";

let dir: string;
let store: DataStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "calamari-setup-"));
  store = new DataStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** Answers by question text and records what was asked. */
function io(answers: Record<string, string>) {
  const asked: string[] = [];
  const said: string[] = [];
  return {
    asked,
    said,
    ask: async (q: string) => {
      asked.push(q);
      return Object.entries(answers).find(([key]) => q.startsWith(key))?.[1] ?? "";
    },
    say: (line: string) => void said.push(line),
  };
}

describe("runSetup", () => {
  it("saves answers and reports what is still needed", async () => {
    await writeFile(join(dir, "resume.pdf"), "x");
    const run = io({
      "First name": "Ada",
      "Path to your resume": '"resume.pdf"',
      Countries: "Canada, France",
      "Do you need": "n",
    });
    await runSetup(store, run);
    const profile = await store.readProfile();
    expect(profile?.applicant.firstName).toBe("Ada");
    expect(profile?.resume).toBe("resume.pdf");
    expect(profile?.applicant.workAuthorization).toEqual({
      authorizedCountries: ["Canada", "France"],
      needsSponsorship: false,
    });
    expect(run.said.at(-1)).toContain("Last name, Email, Phone");
  });

  it("asks only for missing values and keeps comments", async () => {
    await store.updateProfile([{ path: ["applicant", "firstName"], value: "Ada" }]);
    const text = await readFile(store.profilePath, "utf8");
    await writeFile(store.profilePath, `# my note\n${text}custom: kept\n`);

    const run = io({ "First name": "Changed", "Last name": "Byron" });
    await runSetup(store, run);

    expect(run.asked.some((q) => q.startsWith("First name"))).toBe(false);
    const saved = await readFile(store.profilePath, "utf8");
    expect(saved).toContain("# my note");
    expect(saved).toContain("custom: kept");
    expect((await store.readProfile())?.applicant).toMatchObject({ firstName: "Ada", lastName: "Byron" });
  });

  it("does not save a resume path that does not exist", async () => {
    await runSetup(store, io({ "Path to your resume": "missing.pdf" }));
    expect((await store.readProfile())?.resume).toBeUndefined();
  });
});

describe("looksCloudSynced", () => {
  it("flags common sync folders only", () => {
    expect(looksCloudSynced("C:\\Users\\a\\OneDrive - Acme\\calamari")).toBe(true);
    expect(looksCloudSynced("/home/a/Dropbox/calamari")).toBe(true);
    expect(looksCloudSynced("/home/a/calamari")).toBe(false);
  });
});
