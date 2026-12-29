import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isSeq, parseDocument } from "yaml";
import { z } from "zod";
import { factState, isUsableFact, sealFact } from "./facts.js";
import {
  StoreError,
  appendJsonl,
  atomicWrite,
  readJson,
  readJsonl,
  readText,
  readYaml,
  withLock,
  writeJson,
  writeYaml,
} from "./files.js";
import { newId } from "./hash.js";
import {
  AiCallSchema,
  AnswerSchema,
  ApplicationEventSchema,
  ApplicationSchema,
  DocumentRecordSchema,
  FactSchema,
  FollowUpSchema,
  JobSchema,
  PreferencesSchema,
  ProfileSchema,
  SafeIdSchema,
  ScoreSchema,
  SourceSchema,
  type AiCall,
  type Answer,
  type Application,
  type ApplicationEvent,
  type DocumentRecord,
  type Fact,
  type FollowUp,
  type Job,
  type Preferences,
  type Profile,
  type ProfileChange,
  type Score,
  type Source,
} from "./schemas.js";

const SourcesFile = z.object({ sources: z.array(SourceSchema).default([]) });
const FactsFile = z.object({ facts: z.array(FactSchema).default([]) });
const ApplicationsFile = z.object({ applications: z.array(ApplicationSchema).default([]) });
const FollowUpsFile = z.object({ followUps: z.array(FollowUpSchema).default([]) });

export interface NewSource {
  kind: Source["kind"];
  label: string;
  ref?: string;
  contentHash?: string;
}

export interface NewFact {
  kind: Fact["kind"];
  text: string;
  structured?: Record<string, unknown>;
  sourceId: string;
}

export type FactChanges = Partial<Pick<Fact, "kind" | "text" | "structured" | "sourceId">>;

/** One JSON file per record in a folder, for data that is machine-written and one-per-job. */
class JsonFolder<T> {
  constructor(
    private readonly dir: string,
    private readonly schema: z.ZodType<T>,
  ) {}

  private path(id: string): string {
    return join(this.dir, `${SafeIdSchema.parse(id)}.json`);
  }

  async put(id: string, value: unknown): Promise<void> {
    await writeJson(this.schema, this.path(id), value);
  }

  async get(id: string): Promise<T | undefined> {
    return readJson(this.schema, this.path(id));
  }

  async list(): Promise<T[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (err) {
      if ((err as { code?: string }).code === "ENOENT") return [];
      throw err;
    }
    const records: T[] = [];
    for (const name of names.filter((n) => n.endsWith(".json")).sort()) {
      const record = await readJson(this.schema, join(this.dir, name));
      if (record !== undefined) records.push(record);
    }
    return records;
  }
}

/**
 * Reads and writes the user's data folder. Everything is plain text:
 * YAML for hand-edited data, JSON for one-record files, JSON lines for append-only logs.
 */
export class DataStore {
  private readonly jobFolder: JsonFolder<Job>;
  private readonly scoreFolder: JsonFolder<Score>;
  private readonly documentFolder: JsonFolder<DocumentRecord>;

  constructor(readonly dir: string) {
    this.jobFolder = new JsonFolder(join(dir, "jobs"), JobSchema);
    this.scoreFolder = new JsonFolder(join(dir, "scores"), ScoreSchema);
    this.documentFolder = new JsonFolder(join(dir, "documents"), DocumentRecordSchema);
  }

  /** The data folder named by CALAMARI_DATA_DIR, or `calamari` in the home directory. */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): DataStore {
    return new DataStore(resolve(env.CALAMARI_DATA_DIR ?? join(homedir(), "calamari")));
  }

  private file(name: string): string {
    return join(this.dir, name);
  }

  // --------------------------------------------------------------- profile

  get profilePath(): string {
    return join(this.dir, "config", "profile.yml");
  }

  readProfile(): Promise<Profile | undefined> {
    return readYaml(ProfileSchema.optional(), this.profilePath, undefined);
  }

  /** Sets values in the profile, keeping the user's comments and everything not named. */
  updateProfile(changes: ProfileChange[]): Promise<Profile> {
    return withLock(this.dir, async () => {
      const path = this.profilePath;
      const document = parseDocument((await readText(path)) ?? "");
      if (document.errors.length > 0) throw new StoreError(`invalid YAML (${document.errors[0]!.message})`, path);
      for (const change of changes) document.setIn(change.path, document.createNode(change.value));
      const checked = ProfileSchema.safeParse(document.toJS() ?? {});
      if (!checked.success) throw new StoreError(z.prettifyError(checked.error), path);
      await atomicWrite(path, document.toString());
      return checked.data;
    });
  }

  /** Adds a saved answer, replacing one for the same question. Comments in the file are kept. */
  saveAnswer(input: Partial<Answer> & Pick<Answer, "question" | "answer">): Promise<void> {
    return withLock(this.dir, async () => {
      const path = this.profilePath;
      const answer = AnswerSchema.parse(input);
      const existing = (await this.readProfile())?.answers ?? [];
      const document = parseDocument((await readText(path)) ?? "");
      const same = (text: string) => text.trim().toLowerCase() === answer.question.trim().toLowerCase();
      const index = existing.findIndex((a) => same(a.question));
      const node = document.createNode(answer);
      if (index >= 0) document.setIn(["answers", index], node);
      else if (existing.length > 0 && isSeq(document.get("answers"))) document.addIn(["answers"], node);
      else document.set("answers", document.createNode([answer]));
      await atomicWrite(path, document.toString());
    });
  }

  readPreferences(): Promise<Preferences> {
    return readYaml(PreferencesSchema, this.file("preferences.yml"), {});
  }

  writePreferences(preferences: Preferences): Promise<void> {
    return withLock(this.dir, () => writeYaml(PreferencesSchema, this.file("preferences.yml"), preferences));
  }

  // -------------------------------------------------------------- evidence

  async readSources(): Promise<Source[]> {
    return (await readYaml(SourcesFile, this.file("sources.yml"), {})).sources;
  }

  addSource(input: NewSource, now: Date = new Date()): Promise<Source> {
    return withLock(this.dir, async () => {
      const sources = await this.readSources();
      const source = SourceSchema.parse({ ...input, id: newId("src"), createdAt: now.toISOString() });
      await writeYaml(SourcesFile, this.file("sources.yml"), { sources: [...sources, source] });
      return source;
    });
  }

  async readFacts(): Promise<Fact[]> {
    return (await readYaml(FactsFile, this.file("facts.yml"), {})).facts;
  }

  private writeFacts(facts: Fact[]): Promise<void> {
    return writeYaml(FactsFile, this.file("facts.yml"), { facts });
  }

  /** The only facts generators may use: approved, and unchanged since approval. */
  async approvedFacts(): Promise<Fact[]> {
    return (await this.readFacts()).filter(isUsableFact);
  }

  /** Adds a new fact as a draft; it cannot be used until it is approved. */
  addFact(input: NewFact, now: Date = new Date()): Promise<Fact> {
    return withLock(this.dir, async () => {
      const sources = await this.readSources();
      if (!sources.some((s) => s.id === input.sourceId)) {
        throw new StoreError(`unknown source "${input.sourceId}"`, this.file("sources.yml"));
      }
      const facts = await this.readFacts();
      const fact = FactSchema.parse({
        ...input,
        id: newId("fact"),
        status: "draft",
        createdAt: now.toISOString(),
      });
      await this.writeFacts([...facts, fact]);
      return fact;
    });
  }

  /** Approves a fact and seals its current content. Re-approving an edited fact makes it usable again. */
  approveFact(id: string, now: Date = new Date()): Promise<Fact> {
    return withLock(this.dir, async () => {
      const facts = await this.readFacts();
      const index = facts.findIndex((f) => f.id === id);
      const fact = facts[index];
      if (!fact) throw new StoreError(`no fact with id "${id}"`, this.file("facts.yml"));
      if (fact.status === "retired") throw new StoreError(`fact "${id}" is retired`, this.file("facts.yml"));
      if (factState(fact) === "approved") return fact;
      const sealed = sealFact(fact, now);
      facts[index] = sealed;
      await this.writeFacts(facts);
      return sealed;
    });
  }

  /**
   * Changes a fact. A draft is edited in place. An approved fact is retired and replaced by a
   * new draft that supersedes it, so the approved version is never silently altered.
   */
  reviseFact(id: string, changes: FactChanges, now: Date = new Date()): Promise<Fact> {
    return withLock(this.dir, async () => {
      const facts = await this.readFacts();
      const index = facts.findIndex((f) => f.id === id);
      const old = facts[index];
      if (!old) throw new StoreError(`no fact with id "${id}"`, this.file("facts.yml"));
      if (old.status === "retired") throw new StoreError(`fact "${id}" is retired`, this.file("facts.yml"));

      const timestamp = now.toISOString();
      const content = {
        kind: changes.kind ?? old.kind,
        text: changes.text ?? old.text,
        structured: changes.structured ?? old.structured,
        sourceId: changes.sourceId ?? old.sourceId,
      };

      if (factState(old) === "approved") {
        const next = FactSchema.parse({
          ...content,
          id: newId("fact"),
          status: "draft",
          supersedes: old.id,
          createdAt: timestamp,
        });
        facts[index] = { ...old, status: "retired", updatedAt: timestamp };
        await this.writeFacts([...facts, next]);
        return next;
      }

      const { approvedAt: _approvedAt, approvalHash: _approvalHash, ...rest } = old;
      const updated = FactSchema.parse({ ...rest, ...content, status: "draft", updatedAt: timestamp });
      facts[index] = updated;
      await this.writeFacts(facts);
      return updated;
    });
  }

  // ------------------------------------------------------------------ jobs

  putJob(job: Job): Promise<void> {
    return withLock(this.dir, () => this.jobFolder.put(job.id, job));
  }

  getJob(id: string): Promise<Job | undefined> {
    return this.jobFolder.get(id);
  }

  listJobs(): Promise<Job[]> {
    return this.jobFolder.list();
  }

  putScore(score: Score): Promise<void> {
    return withLock(this.dir, () => this.scoreFolder.put(score.jobId, score));
  }

  getScore(jobId: string): Promise<Score | undefined> {
    return this.scoreFolder.get(jobId);
  }

  listScores(): Promise<Score[]> {
    return this.scoreFolder.list();
  }

  // ------------------------------------------------------------- documents

  /**
   * Saves a document record. Every fact a claim cites must be approved and unchanged since approval;
   * this is what keeps unsupported content out of generated resumes and letters.
   */
  saveDocument(document: DocumentRecord): Promise<void> {
    return withLock(this.dir, async () => {
      const checked = DocumentRecordSchema.parse(document);
      const usable = new Set((await this.approvedFacts()).map((f) => f.id));
      for (const claim of checked.claims) {
        for (const factId of claim.factIds) {
          if (!usable.has(factId)) {
            throw new StoreError(
              `claim "${claim.id}" cites fact "${factId}", which is not an approved fact`,
              join(this.dir, "documents", `${checked.id}.json`),
            );
          }
        }
      }
      await this.documentFolder.put(checked.id, checked);
    });
  }

  getDocument(id: string): Promise<DocumentRecord | undefined> {
    return this.documentFolder.get(id);
  }

  listDocuments(): Promise<DocumentRecord[]> {
    return this.documentFolder.list();
  }

  // ---------------------------------------------------------- applications

  async readApplications(): Promise<Application[]> {
    return (await readYaml(ApplicationsFile, this.file("pipeline/applications.yml"), {})).applications;
  }

  /** Adds or replaces an application, and logs a state change event when the state differs. */
  saveApplication(application: Application): Promise<void> {
    return withLock(this.dir, async () => {
      const checked = ApplicationSchema.parse(application);
      const applications = await this.readApplications();
      const index = applications.findIndex((a) => a.id === checked.id);
      const previous = applications[index];
      if (index >= 0) applications[index] = checked;
      else applications.push(checked);
      await writeYaml(ApplicationsFile, this.file("pipeline/applications.yml"), { applications });
      if (previous?.state !== checked.state) {
        await appendJsonl(ApplicationEventSchema, this.file("events.jsonl"), {
          applicationId: checked.id,
          type: "state_change",
          from: previous?.state,
          to: checked.state,
          at: checked.updatedAt,
        });
      }
    });
  }

  appendEvent(event: ApplicationEvent): Promise<void> {
    return withLock(this.dir, () => appendJsonl(ApplicationEventSchema, this.file("events.jsonl"), event));
  }

  readEvents(): Promise<ApplicationEvent[]> {
    return readJsonl(ApplicationEventSchema, this.file("events.jsonl"));
  }

  async readFollowUps(): Promise<FollowUp[]> {
    return (await readYaml(FollowUpsFile, this.file("follow-ups.yml"), {})).followUps;
  }

  saveFollowUp(followUp: FollowUp): Promise<void> {
    return withLock(this.dir, async () => {
      const checked = FollowUpSchema.parse(followUp);
      const followUps = await this.readFollowUps();
      const index = followUps.findIndex((f) => f.id === checked.id);
      if (index >= 0) followUps[index] = checked;
      else followUps.push(checked);
      await writeYaml(FollowUpsFile, this.file("follow-ups.yml"), { followUps });
    });
  }

  // ---------------------------------------------------------------- ai log

  appendAiCall(call: AiCall): Promise<void> {
    return withLock(this.dir, () => appendJsonl(AiCallSchema, this.file("ai-calls.jsonl"), call));
  }

  readAiCalls(): Promise<AiCall[]> {
    return readJsonl(AiCallSchema, this.file("ai-calls.jsonl"));
  }
}
