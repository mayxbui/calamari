import { factState } from "./facts.js";
import type { DataStore } from "./store.js";

export interface DoctorIssue {
  severity: "error" | "warning";
  file: string;
  message: string;
}

/** Runs a loader and records a failure as an issue instead of throwing. */
async function load<T>(issues: DoctorIssue[], file: string, fallback: T, loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (err) {
    issues.push({ severity: "error", file, message: (err as Error).message });
    return fallback;
  }
}

function findDuplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return [...duplicates];
}

/** Validates every data file and the references between them. An empty result means all is well. */
export async function doctor(store: DataStore): Promise<DoctorIssue[]> {
  const issues: DoctorIssue[] = [];
  const add = (severity: DoctorIssue["severity"], file: string, message: string) =>
    issues.push({ severity, file, message });

  await load(issues, "config/profile.yml", undefined, () => store.readProfile());
  await load(issues, "preferences.yml", undefined, () => store.readPreferences());
  const sources = await load(issues, "sources.yml", [], () => store.readSources());
  const facts = await load(issues, "facts.yml", [], () => store.readFacts());
  const jobs = await load(issues, "jobs/", [], () => store.listJobs());
  const scores = await load(issues, "scores/", [], () => store.listScores());
  const documents = await load(issues, "documents/", [], () => store.listDocuments());
  const applications = await load(issues, "pipeline/applications.yml", [], () => store.readApplications());
  const events = await load(issues, "events.jsonl", [], () => store.readEvents());
  const followUps = await load(issues, "follow-ups.yml", [], () => store.readFollowUps());
  await load(issues, "ai-calls.jsonl", [], () => store.readAiCalls());

  const sourceIds = new Set(sources.map((s) => s.id));
  const factById = new Map(facts.map((f) => [f.id, f]));
  const jobIds = new Set(jobs.map((j) => j.id));
  const applicationIds = new Set(applications.map((a) => a.id));

  for (const id of findDuplicates(facts.map((f) => f.id))) add("error", "facts.yml", `duplicate fact id "${id}"`);
  for (const id of findDuplicates(sources.map((s) => s.id))) add("error", "sources.yml", `duplicate source id "${id}"`);
  for (const id of findDuplicates(applications.map((a) => a.id))) {
    add("error", "pipeline/applications.yml", `duplicate application id "${id}"`);
  }

  for (const fact of facts) {
    if (!sourceIds.has(fact.sourceId)) {
      add("error", "facts.yml", `fact "${fact.id}" cites unknown source "${fact.sourceId}"`);
    }
    if (fact.supersedes && !factById.has(fact.supersedes)) {
      add("error", "facts.yml", `fact "${fact.id}" supersedes missing fact "${fact.supersedes}"`);
    }
    if (factState(fact) === "tampered") {
      add("error", "facts.yml", `fact "${fact.id}" was edited after approval; review it and approve it again`);
    }
  }

  for (const document of documents) {
    const file = `documents/${document.id}.json`;
    if (!jobIds.has(document.jobId)) add("error", file, `refers to missing job "${document.jobId}"`);
    for (const claim of document.claims) {
      for (const factId of claim.factIds) {
        const fact = factById.get(factId);
        if (!fact) add("error", file, `claim "${claim.id}" cites missing fact "${factId}"`);
        else if (factState(fact) !== "approved") {
          add("error", file, `claim "${claim.id}" cites fact "${factId}", which is not an approved fact`);
        }
      }
    }
  }

  for (const score of scores) {
    if (!jobIds.has(score.jobId)) add("error", `scores/${score.jobId}.json`, `refers to missing job "${score.jobId}"`);
    for (const reason of score.reasons) {
      for (const factId of reason.factIds) {
        if (!factById.has(factId)) {
          add("error", `scores/${score.jobId}.json`, `a reason cites missing fact "${factId}"`);
        }
      }
    }
  }

  for (const application of applications) {
    if (application.jobId && !jobIds.has(application.jobId)) {
      add("error", "pipeline/applications.yml", `application "${application.id}" refers to missing job "${application.jobId}"`);
    }
  }
  for (const event of events) {
    if (!applicationIds.has(event.applicationId)) {
      add("error", "events.jsonl", `event refers to missing application "${event.applicationId}"`);
    }
  }
  for (const followUp of followUps) {
    if (!applicationIds.has(followUp.applicationId)) {
      add("error", "follow-ups.yml", `follow-up "${followUp.id}" refers to missing application "${followUp.applicationId}"`);
    }
  }

  return issues;
}
