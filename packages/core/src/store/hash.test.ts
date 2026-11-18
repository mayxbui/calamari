import { describe, expect, it } from "vitest";
import { canonicalize, hashContent, newId } from "./hash.js";

describe("hash", () => {
  it("canonicalizes objects independent of key order", () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalize({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it("ignores undefined values but not null", () => {
    expect(hashContent({ a: 1, b: undefined })).toBe(hashContent({ a: 1 }));
    expect(hashContent({ a: 1, b: null })).not.toBe(hashContent({ a: 1 }));
  });

  it("changes when content changes", () => {
    expect(hashContent({ text: "a" })).not.toBe(hashContent({ text: "b" }));
  });

  it("creates prefixed ids that are safe in file names", () => {
    const id = newId("fact");
    expect(id).toMatch(/^fact_[0-9a-f]{12}$/);
    expect(newId("fact")).not.toBe(id);
  });
});
