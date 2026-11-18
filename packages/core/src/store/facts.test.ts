import { describe, expect, it } from "vitest";
import { factState, isUsableFact, sealFact } from "./facts.js";
import type { Fact } from "./schemas.js";

const draft: Fact = {
  id: "fact_1",
  kind: "role",
  text: "Built an internal tool used by 40 engineers",
  structured: { employer: "Example Co", year: 2025 },
  sourceId: "src_1",
  status: "draft",
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("fact seal", () => {
  it("treats a draft as not usable", () => {
    expect(factState(draft)).toBe("draft");
    expect(isUsableFact(draft)).toBe(false);
  });

  it("makes a sealed fact usable", () => {
    const sealed = sealFact(draft, new Date("2026-02-01T00:00:00Z"));
    expect(sealed.status).toBe("approved");
    expect(sealed.approvedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(factState(sealed)).toBe("approved");
    expect(isUsableFact(sealed)).toBe(true);
  });

  it("detects an edit made after approval", () => {
    const sealed = sealFact(draft, new Date());
    const edited: Fact = { ...sealed, text: "Built an internal tool used by 400 engineers" };
    expect(factState(edited)).toBe("tampered");
    expect(isUsableFact(edited)).toBe(false);
  });

  it("detects a change to structured data", () => {
    const sealed = sealFact(draft, new Date());
    const edited: Fact = { ...sealed, structured: { employer: "Example Co", year: 2024 } };
    expect(factState(edited)).toBe("tampered");
  });

  it("ignores changes that approval does not cover", () => {
    const sealed = sealFact(draft, new Date());
    expect(factState({ ...sealed, updatedAt: "2030-01-01T00:00:00.000Z" })).toBe("approved");
  });

  it("keeps retired facts unusable", () => {
    const sealed = sealFact(draft, new Date());
    expect(isUsableFact({ ...sealed, status: "retired" })).toBe(false);
  });
});
