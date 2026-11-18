import { describe, expect, it } from "vitest";
import { VERSION } from "@calamari/core";
import { run } from "./cli.js";

describe("cli", () => {
  it("prints the version", () => {
    expect(run(["--version"])).toBe(VERSION);
  });

  it("prints usage by default", () => {
    expect(run([])).toContain("Usage: calamari");
  });
});
