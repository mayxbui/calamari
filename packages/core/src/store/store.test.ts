import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { doctor } from "./doctor.js";
import { DataStore } from "./store.js";
import type { Application, DocumentRecord, Job, Score } from "./schemas.js";

let dir: string;
let store: DataStore;
const now = new Date("2026-03-01T12:00:00Z");

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "calamari-store-"));
  store = new DataStore(dir);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const iso = now.toISOString();

const job: Job = {
  id: "ashby-example-1",
  board: "ashby",
  url: "https://example.com/jobs/1",
  company: "Example Co",
  title: "Software Engineer",
  firstSeenAt: iso,
  lastSeenAt: iso,
  fields: [],
};

async function approvedFact() {
  const source = await store.addSource({ kind: "self-attested", label: "my notes" }, now);
  const fact = await store.addFact(
    { kind: "achievement", text: "Cut build time by 30%", sourceId: source.id },
    now,
  );
  return { source, fact: await store.approveFact(fact.id, now) };
}

function documentCiting(factIds: string[], verdict: "supported" | "flagged" = "supported"): DocumentRecord {
  return {
    id: "doc_1",
    jobId: job.id,
    kind: "resume",
    template: "default",
    version: 1,
    filePath: "documents/doc_1.tex",
    verifierStatus: "pending",
    claims: [{ id: "claim_1", text: "Cut build time by 30%", factIds, verdict }],
    createdAt: iso,
  };
}

describe("facts", () => {
  it("keeps new facts out of the approved set until approved", async () => {
    const source = await store.addSource({ kind: "resume", label: "resume" }, now);
    const fact = await store.addFact({ kind: "skill", text: "TypeScript", sourceId: source.id }, now);
    expect(fact.status).toBe("draft");
    expect(await store.approvedFacts()).toEqual([]);

    await store.approveFact(fact.id, now);
    expect((await store.approvedFacts()).map((f) => f.id)).toEqual([fact.id]);
  });

  it("rejects a fact whose source does not exist", async () => {
    await expect(store.addFact({ kind: "skill", text: "Go", sourceId: "src_missing" }, now)).rejects.toThrow(
      /unknown source/,
    );
  });

  it("edits a draft in place", async () => {
    const source = await store.addSource({ kind: "resume", label: "resume" }, now);
    const fact = await store.addFact({ kind: "skill", text: "TypeScript", sourceId: source.id }, now);
    const revised = await store.reviseFact(fact.id, { text: "TypeScript and Node.js" }, now);
    expect(revised.id).toBe(fact.id);
    expect(revised.text).toBe("TypeScript and Node.js");
    expect((await store.readFacts()).length).toBe(1);
  });

  it("replaces an approved fact with a superseding draft instead of editing it", async () => {
    const { fact } = await approvedFact();
    const next = await store.reviseFact(fact.id, { text: "Cut build time by 35%" }, now);

    expect(next.id).not.toBe(fact.id);
    expect(next.status).toBe("draft");
    expect(next.supersedes).toBe(fact.id);

    const facts = await store.readFacts();
    expect(facts.find((f) => f.id === fact.id)?.status).toBe("retired");
    expect(await store.approvedFacts()).toEqual([]);
  });

  it("drops a hand-edited approved fact out of the approved set and flags it", async () => {
    const { fact } = await approvedFact();
    expect((await store.approvedFacts()).length).toBe(1);

    const path = join(dir, "facts.yml");
    const yaml = await readFile(path, "utf8");
    await writeFile(path, yaml.replace("Cut build time by 30%", "Cut build time by 90%"));

    expect(await store.approvedFacts()).toEqual([]);
    const issues = await doctor(store);
    expect(issues.some((i) => i.message.includes("edited after approval") && i.message.includes(fact.id))).toBe(true);

    await store.approveFact(fact.id, now);
    expect((await store.approvedFacts()).length).toBe(1);
    expect(await doctor(store)).toEqual([]);
  });
});

describe("documents", () => {
  it("accepts claims that cite approved facts", async () => {
    const { fact } = await approvedFact();
    await store.putJob(job);
    await store.saveDocument(documentCiting([fact.id]));
    expect((await store.getDocument("doc_1"))?.claims[0]?.factIds).toEqual([fact.id]);
  });

  it("rejects claims that cite a draft fact", async () => {
    const source = await store.addSource({ kind: "resume", label: "resume" }, now);
    const draft = await store.addFact({ kind: "skill", text: "Rust", sourceId: source.id }, now);
    await expect(store.saveDocument(documentCiting([draft.id]))).rejects.toThrow(/not an approved fact/);
  });

  it("rejects claims that cite a missing fact", async () => {
    await expect(store.saveDocument(documentCiting(["fact_missing"]))).rejects.toThrow(/not an approved fact/);
  });

  it("rejects a supported claim with no cited facts", async () => {
    await expect(store.saveDocument(documentCiting([]))).rejects.toThrow();
  });

  it("allows a flagged claim with no cited facts", async () => {
    await store.putJob(job);
    await store.saveDocument(documentCiting([], "flagged"));
    expect((await store.getDocument("doc_1"))?.claims[0]?.verdict).toBe("flagged");
  });
});

describe("jobs, scores and the tracker", () => {
  it("stores and lists jobs and scores", async () => {
    await store.putJob(job);
    const score: Score = {
      jobId: job.id,
      rubricVersion: "1",
      total: 3.8,
      eligibility: "eligible",
      breakdown: { skills: 4 },
      reasons: [{ text: "Matches stack", jobFields: [], factIds: [] }],
      createdAt: iso,
    };
    await store.putScore(score);
    expect((await store.listJobs()).map((j) => j.id)).toEqual([job.id]);
    expect((await store.getScore(job.id))?.total).toBe(3.8);
    expect(await store.getJob("ashby-missing")).toBeUndefined();
  });

  it("rejects ids that could escape the data folder", async () => {
    await expect(store.putJob({ ...job, id: "../escape" })).rejects.toThrow();
    await expect(store.getJob("../escape")).rejects.toThrow();
  });

  it("logs a state change event when an application changes state", async () => {
    await store.putJob(job);
    const application: Application = {
      id: "app_1",
      jobId: job.id,
      state: "discovered",
      createdAt: iso,
      updatedAt: iso,
    };
    await store.saveApplication(application);
    await store.saveApplication({ ...application, state: "applied", updatedAt: "2026-03-02T00:00:00.000Z" });
    await store.saveApplication({ ...application, state: "applied", notes: "no change", updatedAt: "2026-03-03T00:00:00.000Z" });

    const events = await store.readEvents();
    expect(events.map((e) => [e.from, e.to])).toEqual([
      [undefined, "discovered"],
      ["discovered", "applied"],
    ]);
    expect((await store.readApplications()).length).toBe(1);
  });

  it("appends AI call records", async () => {
    await store.appendAiCall({ task: "triage", provider: "test", model: "m", inputTokens: 10, outputTokens: 2, at: iso });
    await store.appendAiCall({ task: "tailor", provider: "test", model: "m", inputTokens: 50, outputTokens: 20, at: iso });
    expect((await store.readAiCalls()).map((c) => c.task)).toEqual(["triage", "tailor"]);
  });

  it("reads the profile and preferences, with defaults when absent", async () => {
    expect(await store.readProfile()).toBeUndefined();
    expect((await store.readPreferences()).targetRoles).toEqual([]);
    await store.updateProfile([{ path: ["applicant", "firstName"], value: "Example" }]);
    await store.writePreferences({ targetRoles: ["Backend"], locations: [], dealBreakers: [], weights: {} });
    expect((await store.readProfile())?.applicant.firstName).toBe("Example");
    expect((await store.readPreferences()).targetRoles).toEqual(["Backend"]);
  });
});

describe("doctor", () => {
  it("passes on an empty data folder", async () => {
    expect(await doctor(store)).toEqual([]);
  });

  it("passes on consistent data", async () => {
    const { fact } = await approvedFact();
    await store.putJob(job);
    await store.saveDocument(documentCiting([fact.id]));
    await store.saveApplication({ id: "app_1", jobId: job.id, state: "ready", createdAt: iso, updatedAt: iso });
    expect(await doctor(store)).toEqual([]);
  });

  it("flags records that point at missing jobs and applications", async () => {
    await store.putScore({
      jobId: "ashby-gone",
      rubricVersion: "1",
      total: 1,
      eligibility: "unknown",
      breakdown: {},
      reasons: [],
      createdAt: iso,
    });
    await store.saveApplication({ id: "app_1", jobId: "ashby-gone", state: "discovered", createdAt: iso, updatedAt: iso });
    await store.saveFollowUp({ id: "fu_1", applicationId: "app_missing", dueAt: iso, kind: "nudge", status: "pending" });

    const messages = (await doctor(store)).map((i) => i.message).join("\n");
    expect(messages).toContain('refers to missing job "ashby-gone"');
    expect(messages).toContain('missing application "app_missing"');
  });

  it("reports an invalid file instead of throwing", async () => {
    await writeFile(join(dir, "facts.yml"), "facts: not-a-list\n");
    const issues = await doctor(store);
    expect(issues.some((i) => i.file === "facts.yml" && i.severity === "error")).toBe(true);
  });
});
