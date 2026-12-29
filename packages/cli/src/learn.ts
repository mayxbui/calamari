import { answerOf, fieldId, holds, type Field, type FillReport } from "@calamari/adapters";
import { newId, type AskedQuestion, type DataStore } from "@calamari/core";
import type { SetupIO } from "./setup.js";

const SENSITIVE =
  /sponsor|visa|authori[sz]|citizen|gender|sex\b|sexual|race|ethnic|hispanic|latin[oax]|veteran|disab|salary|compensation|pronoun|age\b|birth|criminal|convict/i;

export const isSensitive = (question: string) => SENSITIVE.test(question);

const short = (text: string) => (text.length > 80 ? `${text.slice(0, 77)}...` : text);

/**
 * Compares the finished form with what was filled, offers to remember what the user typed,
 * and returns every question with its answer for the application record.
 */
export async function learn(
  store: DataStore,
  report: FillReport,
  fields: Field[],
  io: SetupIO,
): Promise<AskedQuestion[]> {
  const filled = new Map(report.filled.map((f) => [f.id, f]));
  const skipped = new Map(report.skipped.map((s) => [s.id, s]));
  const questions: AskedQuestion[] = [];
  const seen = new Set<string>();

  for (const field of fields) {
    const id = fieldId(field);
    const question = field.label || field.key;
    seen.add(id);
    const ours = filled.get(id);
    if (field.type === "file") {
      questions.push({ question, ...(ours && { from: "resume" }) });
      continue;
    }
    const answer = answerOf(field);
    const unchanged = ours && (holds(field, ours.value) || answer === ours.value);
    if (unchanged) {
      questions.push({ question, ...(ours.source === "answers" ? { answer } : { from: ours.source }) });
      continue;
    }
    questions.push({ question, answer });
    // Profile details are never changed by what was typed into one form.
    if (answer === "" || (ours && ours.source !== "answers") || !field.label) continue;

    const missing = skipped.get(id)?.missing;
    if (missing) {
      const reply = await io.ask(`Save "${short(answer)}" to your profile as ${missing}? (y/n) `);
      if (/^y/i.test(reply.trim())) await store.updateProfile([{ path: missing.split("."), value: answer }]);
      continue;
    }

    io.say(`\n${question}\n  You answered: ${short(answer)}`);
    const sensitive = isSensitive(question);
    // A sensitive answer is only ever used automatically, so there is no "ask me" choice for it.
    const reply = (
      await io.ask(
        sensitive
          ? "  Sensitive. Fill this automatically next time? (y/n) "
          : "  Reuse it? a = fill automatically, c = fill but flag to check, n = this application only: ",
      )
    ).trim().toLowerCase();
    const reuse = sensitive ? (reply.startsWith("y") ? "auto" : undefined)
      : reply.startsWith("a") ? "auto" : reply.startsWith("c") ? "confirm" : undefined;
    if (reuse) {
      await store.saveAnswer({ question, answer, sensitive, reuse, learned: new Date().toISOString() });
    }
  }

  // Fields that no longer appear, such as an upload box replaced by the file's name.
  for (const f of report.filled) {
    if (!seen.has(f.id)) {
      questions.push({ question: f.label, ...(f.source === "answers" ? { answer: f.value } : { from: f.source }) });
    }
  }
  return questions;
}

export async function recordApplication(
  store: DataStore,
  url: string,
  questions: AskedQuestion[],
  submitted: boolean,
  now: Date = new Date(),
): Promise<void> {
  const at = now.toISOString();
  await store.saveApplication({
    id: newId("app"),
    url,
    questions,
    state: submitted ? "applied" : "preparing",
    ...(submitted && { appliedAt: at }),
    createdAt: at,
    updatedAt: at,
  });
}
