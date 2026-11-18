import { hashContent } from "./hash.js";
import type { Fact } from "./schemas.js";

/**
 * The state a generator should treat a fact as being in.
 * `tampered` means the fact says it is approved but its content changed after approval,
 * so it cannot be used until it is approved again.
 */
export type FactState = "draft" | "approved" | "retired" | "tampered";

/** Hash of the parts of a fact that approval vouches for. */
export function factContentHash(fact: Pick<Fact, "kind" | "text" | "structured" | "sourceId">): string {
  return hashContent({
    kind: fact.kind,
    text: fact.text,
    structured: fact.structured ?? null,
    sourceId: fact.sourceId,
  });
}

export function factState(fact: Fact): FactState {
  if (fact.status === "retired") return "retired";
  if (fact.status === "draft") return "draft";
  return fact.approvalHash === factContentHash(fact) ? "approved" : "tampered";
}

/** Returns the fact marked approved, with its current content sealed by a hash. */
export function sealFact(fact: Fact, now: Date): Fact {
  const timestamp = now.toISOString();
  return {
    ...fact,
    status: "approved",
    approvedAt: timestamp,
    approvalHash: factContentHash(fact),
    updatedAt: timestamp,
  };
}

export function isUsableFact(fact: Fact): boolean {
  return factState(fact) === "approved";
}
