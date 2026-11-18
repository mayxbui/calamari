import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { StoreError, appendJsonl, atomicWrite, readJsonl, readYaml, withLock } from "./files.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "calamari-files-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("atomicWrite", () => {
  it("creates folders, writes and overwrites without leaving temp files", async () => {
    const path = join(dir, "nested", "a.txt");
    await atomicWrite(path, "one");
    await atomicWrite(path, "two");
    expect(await readFile(path, "utf8")).toBe("two");
    expect(await readdir(join(dir, "nested"))).toEqual(["a.txt"]);
  });
});

describe("withLock", () => {
  it("serializes concurrent read-modify-write cycles", async () => {
    const counter = join(dir, "counter.txt");
    await atomicWrite(counter, "0");
    await Promise.all(
      Array.from({ length: 15 }, () =>
        withLock(
          dir,
          async () => {
            const current = Number(await readFile(counter, "utf8"));
            await new Promise((resolve) => setTimeout(resolve, 2));
            await atomicWrite(counter, String(current + 1));
          },
          { timeoutMs: 20000 },
        ),
      ),
    );
    expect(await readFile(counter, "utf8")).toBe("15");
  });

  it("releases the lock when the callback throws", async () => {
    await expect(
      withLock(dir, () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(withLock(dir, () => "ok")).resolves.toBe("ok");
  });

  it("clears a stale lock left by a crashed process", async () => {
    const lock = join(dir, ".lock");
    await writeFile(lock, "99999");
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    await expect(withLock(dir, () => "ok", { staleMs: 1000 })).resolves.toBe("ok");
  });

  it("times out when a fresh lock is held", async () => {
    await writeFile(join(dir, ".lock"), "1");
    await expect(withLock(dir, () => "never", { timeoutMs: 100 })).rejects.toBeInstanceOf(StoreError);
  });
});

describe("readers", () => {
  const Schema = z.object({ name: z.string() });

  it("returns the fallback when a YAML file is missing", async () => {
    await expect(readYaml(Schema, join(dir, "missing.yml"), { name: "default" })).resolves.toEqual({ name: "default" });
  });

  it("names the file and field when validation fails", async () => {
    const path = join(dir, "bad.yml");
    await writeFile(path, "name: 5\n");
    await expect(readYaml(Schema, path, {})).rejects.toThrow(/bad\.yml: name/);
  });

  it("reports malformed YAML with the file name", async () => {
    const path = join(dir, "broken.yml");
    await writeFile(path, "name: [unclosed\n");
    await expect(readYaml(Schema, path, {})).rejects.toThrow(/broken\.yml: invalid YAML/);
  });

  it("round-trips JSON lines and reports the line of a bad row", async () => {
    const path = join(dir, "log.jsonl");
    await appendJsonl(Schema, path, { name: "a" });
    await appendJsonl(Schema, path, { name: "b" });
    await expect(readJsonl(Schema, path)).resolves.toEqual([{ name: "a" }, { name: "b" }]);

    await writeFile(path, '{"name":"a"}\n{"name":7}\n');
    await expect(readJsonl(Schema, path)).rejects.toThrow(/line 2/);
  });
});
