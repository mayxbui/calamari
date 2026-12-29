import type { Answer, Profile } from "@calamari/core";
import type { Field } from "./scan.js";

export interface Planned {
  value: string;
  /** Where the value came from, e.g. "applicant.email" or "answers". */
  source: string;
  /** Set when the user should look at the field before submitting. */
  check?: string;
}

interface Rule {
  path: string;
  key?: RegExp;
  label: RegExp;
  value: (profile: Profile) => string | undefined;
  check?: string;
}

// Labels are anchored, so "Preferred name" or "Reference email" do not match.
const RULES: Rule[] = [
  { path: "applicant.firstName", key: /^first_?name$/i, label: /^(legal )?first name$/i, value: (p) => p.applicant.firstName },
  { path: "applicant.lastName", key: /^last_?name$/i, label: /^(legal )?last name$/i, value: (p) => p.applicant.lastName },
  {
    path: "applicant.firstName + lastName",
    key: /^(name|_systemfield_name)$/,
    label: /^(full|legal|full legal)? ?name$/i,
    value: (p) => {
      const { firstName, lastName } = p.applicant;
      return firstName && lastName ? `${firstName} ${lastName}` : undefined;
    },
  },
  { path: "applicant.email", key: /^(_systemfield_)?email$/i, label: /^e-?mail( address)?$/i, value: (p) => p.applicant.email },
  { path: "applicant.phone", key: /^phone$/i, label: /^(phone|mobile)( number)?$/i, value: (p) => p.applicant.phone },
  {
    path: "applicant.location",
    key: /^location$/i,
    label: /^(current )?location( \(city\))?$/i,
    value: (p) => p.applicant.location,
    check: "pick from the suggestions if the form shows any",
  },
  { path: "applicant.currentCompany", key: /^org$/, label: /^current (company|employer)$/i, value: (p) => p.applicant.currentCompany },
  { path: "applicant.links.linkedin", label: /^linkedin( profile)?( url)?$/i, value: (p) => p.applicant.links.linkedin },
  { path: "applicant.links.github", label: /^github( profile)?( url)?$/i, value: (p) => p.applicant.links.github },
  { path: "applicant.links.portfolio", label: /^(portfolio|website|personal website)( url)?$/i, value: (p) => p.applicant.links.portfolio },
];

export const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function isResumeField(field: Field): boolean {
  const text = `${field.key} ${field.label}`;
  return field.type === "file" && /resume|\bcv\b/i.test(text) && !/cover/i.test(text);
}

function findAnswer(field: Field, answers: Answer[]): Answer | undefined {
  const label = normalize(field.label);
  if (!label) return undefined;
  return answers.find((a) => [a.question, ...a.aliases].some((q) => normalize(q) === label));
}

/**
 * Decides what to put in a field, or why to leave it for the user. Saved answers win over
 * profile rules. A sensitive answer is used only when it is marked for automatic reuse.
 */
export function plan(field: Field, profile: Profile): Planned | { skip: string; missing?: string } {
  const answer = findAnswer(field, profile.answers);
  if (answer) {
    if (answer.reuse === "never") return { skip: "saved answer is marked never reuse" };
    if (answer.sensitive && answer.reuse !== "auto") return { skip: "sensitive question" };
    return {
      value: answer.answer,
      source: "answers",
      ...(answer.reuse === "confirm" && { check: "saved answer, confirm it" }),
    };
  }
  for (const rule of RULES) {
    if (!(rule.key?.test(field.key) || rule.label.test(field.label))) continue;
    const value = rule.value(profile);
    if (!value) {
      // A combined value such as the full name has no single place to be saved.
      const missing = rule.path.includes(" ") ? undefined : rule.path;
      return { skip: `${rule.path} is not in your profile`, ...(missing && { missing }) };
    }
    return { value, source: rule.path, ...(rule.check && { check: rule.check }) };
  }
  return { skip: "no saved answer" };
}
