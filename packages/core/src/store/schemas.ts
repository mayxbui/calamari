import { z } from "zod";

const isoDate = z.iso.datetime({ offset: true });

/** Ids are used in file names, so they are restricted to safe characters. */
export const SafeIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/, "id may only contain letters, digits, _ and -");

// ---------------------------------------------------------------- profile

export const ApplicantSchema = z.looseObject({
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  location: z.string().optional(),
  currentCompany: z.string().optional(),
  links: z.record(z.string(), z.string()).default({}),
  workAuthorization: z
    .looseObject({
      authorizedCountries: z.array(z.string()).default([]),
      needsSponsorship: z.boolean().optional(),
    })
    .prefault({}),
});
export type Applicant = z.infer<typeof ApplicantSchema>;

/** A saved answer to an application question. `reuse` controls whether autofill may use it unasked. */
export const AnswerSchema = z.looseObject({
  question: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  answer: z.string(),
  sensitive: z.boolean().default(false),
  reuse: z.enum(["auto", "confirm", "never"]).default("confirm"),
  learned: z.string().optional(),
});
export type Answer = z.infer<typeof AnswerSchema>;

/** config/profile.yml. Loose, so later features can add sections without losing them. */
export const ProfileSchema = z.looseObject({
  applicant: ApplicantSchema.prefault({}),
  /** Resume file to upload; relative paths are resolved against the data folder. */
  resume: z.string().optional(),
  answers: z.array(AnswerSchema).default([]),
});
export type Profile = z.infer<typeof ProfileSchema>;

/** A value to set in the profile, addressed by its path, e.g. ["applicant", "email"]. */
export interface ProfileChange {
  path: string[];
  value: unknown;
}

export const PreferencesSchema = z.object({
  targetRoles: z.array(z.string()).default([]),
  locations: z.array(z.string()).default([]),
  compFloor: z.number().optional(),
  dealBreakers: z.array(z.string()).default([]),
  weights: z.record(z.string(), z.number()).default({}),
  notes: z.string().optional(),
});
export type Preferences = z.infer<typeof PreferencesSchema>;

// --------------------------------------------------------------- evidence

export const SourceSchema = z.object({
  id: SafeIdSchema,
  kind: z.enum(["resume", "document", "self-attested", "import"]),
  label: z.string().min(1),
  ref: z.string().optional(),
  contentHash: z.string().optional(),
  createdAt: isoDate,
});
export type Source = z.infer<typeof SourceSchema>;

export const FactKindSchema = z.enum([
  "role",
  "education",
  "project",
  "skill",
  "achievement",
  "certification",
  "other",
]);
export type FactKind = z.infer<typeof FactKindSchema>;

export const FactStatusSchema = z.enum(["draft", "approved", "retired"]);
export type FactStatus = z.infer<typeof FactStatusSchema>;

export const FactSchema = z
  .object({
    id: SafeIdSchema,
    kind: FactKindSchema,
    text: z.string().min(1),
    structured: z.record(z.string(), z.unknown()).optional(),
    sourceId: SafeIdSchema,
    status: FactStatusSchema,
    approvedAt: isoDate.optional(),
    /** Hash of the fact's content at approval time; a mismatch means it was edited afterwards. */
    approvalHash: z.string().optional(),
    supersedes: SafeIdSchema.optional(),
    createdAt: isoDate,
    updatedAt: isoDate.optional(),
  })
  .refine((f) => f.status !== "approved" || (f.approvedAt !== undefined && f.approvalHash !== undefined), {
    message: "an approved fact needs approvedAt and approvalHash",
  });
export type Fact = z.infer<typeof FactSchema>;

// ------------------------------------------------------------------ jobs

export const JobFieldSchema = z.object({
  field: z.string().min(1),
  value: z.string(),
  /** Exact text from the posting that supports the value. */
  quote: z.string().optional(),
  sourceUrl: z.string().optional(),
  confidence: z.number().min(0).max(1),
  method: z.enum(["code", "model"]),
  extractedAt: isoDate,
});
export type JobField = z.infer<typeof JobFieldSchema>;

export const JobSchema = z.object({
  id: SafeIdSchema,
  board: z.enum(["greenhouse", "lever", "ashby", "manual"]),
  externalId: z.string().optional(),
  url: z.string().min(1),
  company: z.string().min(1),
  title: z.string().min(1),
  location: z.string().optional(),
  remote: z.boolean().optional(),
  postedAt: isoDate.optional(),
  firstSeenAt: isoDate,
  lastSeenAt: isoDate,
  closedAt: isoDate.optional(),
  rawText: z.string().optional(),
  fields: z.array(JobFieldSchema).default([]),
});
export type Job = z.infer<typeof JobSchema>;

export const ScoreSchema = z.object({
  jobId: SafeIdSchema,
  rubricVersion: z.string().min(1),
  total: z.number(),
  eligibility: z.enum(["eligible", "ineligible", "unknown"]),
  breakdown: z.record(z.string(), z.number()).default({}),
  reasons: z
    .array(
      z.object({
        text: z.string().min(1),
        jobFields: z.array(z.string()).default([]),
        factIds: z.array(SafeIdSchema).default([]),
      }),
    )
    .default([]),
  model: z.string().optional(),
  createdAt: isoDate,
});
export type Score = z.infer<typeof ScoreSchema>;

// ------------------------------------------------------------- documents

export const ClaimSchema = z
  .object({
    id: SafeIdSchema,
    text: z.string().min(1),
    factIds: z.array(SafeIdSchema).default([]),
    verdict: z.enum(["supported", "flagged", "unsupported"]),
  })
  .refine((c) => c.verdict !== "supported" || c.factIds.length > 0, {
    message: "a supported claim must cite at least one fact",
  });
export type Claim = z.infer<typeof ClaimSchema>;

export const DocumentRecordSchema = z.object({
  id: SafeIdSchema,
  jobId: SafeIdSchema,
  kind: z.enum(["resume", "cover_letter"]),
  template: z.string().min(1),
  version: z.number().int().min(1),
  filePath: z.string().min(1),
  verifierStatus: z.enum(["pending", "passed", "flagged", "failed"]),
  verifiedAt: isoDate.optional(),
  claims: z.array(ClaimSchema).default([]),
  createdAt: isoDate,
});
export type DocumentRecord = z.infer<typeof DocumentRecordSchema>;

// ---------------------------------------------------------- applications

export const ApplicationStateSchema = z.enum([
  "discovered",
  "shortlisted",
  "preparing",
  "ready",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "withdrawn",
  "skipped",
]);
export type ApplicationState = z.infer<typeof ApplicationStateSchema>;

/** One question on a submitted form. `from` names the profile value used instead of copying it. */
export const AskedQuestionSchema = z.object({
  question: z.string(),
  answer: z.string().optional(),
  from: z.string().optional(),
});
export type AskedQuestion = z.infer<typeof AskedQuestionSchema>;

export const ApplicationSchema = z.object({
  id: SafeIdSchema,
  /** Absent for applications started straight from a link. */
  jobId: SafeIdSchema.optional(),
  url: z.string().optional(),
  questions: z.array(AskedQuestionSchema).optional(),
  state: ApplicationStateSchema,
  appliedAt: isoDate.optional(),
  notes: z.string().optional(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type Application = z.infer<typeof ApplicationSchema>;

export const ApplicationEventSchema = z.object({
  applicationId: SafeIdSchema,
  type: z.enum(["state_change", "note"]),
  from: ApplicationStateSchema.optional(),
  to: ApplicationStateSchema.optional(),
  note: z.string().optional(),
  at: isoDate,
});
export type ApplicationEvent = z.infer<typeof ApplicationEventSchema>;

export const FollowUpSchema = z.object({
  id: SafeIdSchema,
  applicationId: SafeIdSchema,
  dueAt: isoDate,
  kind: z.string().min(1),
  status: z.enum(["pending", "done", "dismissed"]),
  note: z.string().optional(),
});
export type FollowUp = z.infer<typeof FollowUpSchema>;

// ---------------------------------------------------------------- ai log

export const AiCallSchema = z.object({
  task: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0).optional(),
  at: isoDate,
});
export type AiCall = z.infer<typeof AiCallSchema>;
