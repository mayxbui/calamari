import { randomBytes } from "node:crypto";
import { appendFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { z } from "zod";

/** Raised for any problem reading, validating or writing the data files. */
export class StoreError extends Error {
  constructor(
    message: string,
    readonly file?: string,
  ) {
    super(file ? `${file}: ${message}` : message);
    this.name = "StoreError";
  }
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "ENOENT";
}

export async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if (isNotFound(err)) return undefined;
    throw err;
  }
}

/** Writes to a temporary file and renames it, so readers never see a half-written file. */
export async function atomicWrite(path: string, data: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, data, "utf8");
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export interface LockOptions {
  /** How long to wait for another process to release the lock. */
  timeoutMs?: number;
  /** A lock older than this is assumed to belong to a crashed process. */
  staleMs?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `fn` while holding an exclusive lock file in `dir`, so cron runs and the CLI cannot interleave writes. */
export async function withLock<T>(dir: string, fn: () => Promise<T> | T, options: LockOptions = {}): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const staleMs = options.staleMs ?? 30000;
  const lockPath = join(dir, ".lock");
  await mkdir(dir, { recursive: true });
  const start = Date.now();
  for (;;) {
    try {
      const handle = await open(lockPath, "wx");
      await handle.writeFile(String(process.pid));
      await handle.close();
      break;
    } catch (err) {
      // Windows reports EPERM while another process is still deleting the lock file.
      const code = (err as { code?: string }).code;
      const busy = code === "EEXIST" || (code === "EPERM" && process.platform === "win32");
      if (!busy || (code === "EPERM" && Date.now() - start > timeoutMs)) throw err;
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) {
          await rm(lockPath, { force: true });
          continue;
        }
      } catch {
        // The lock disappeared between the check and the stat; just retry.
      }
      if (Date.now() - start > timeoutMs) {
        throw new StoreError("timed out waiting for the data folder lock", lockPath);
      }
      await sleep(20 + Math.random() * 30);
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lockPath, { force: true });
  }
}

function describeIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

function validate<T>(schema: z.ZodType<T>, value: unknown, file: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new StoreError(describeIssues(result.error), file);
  return result.data;
}

export async function readYaml<T>(schema: z.ZodType<T>, path: string, fallback: unknown): Promise<T> {
  const text = await readText(path);
  if (text === undefined) return validate(schema, fallback, path);
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (err) {
    throw new StoreError(`invalid YAML (${(err as Error).message})`, path);
  }
  return validate(schema, raw ?? fallback, path);
}

export async function writeYaml<T>(schema: z.ZodType<T>, path: string, value: unknown): Promise<void> {
  const checked = validate(schema, value, path);
  await atomicWrite(path, stringifyYaml(checked));
}

export async function readJson<T>(schema: z.ZodType<T>, path: string): Promise<T | undefined> {
  const text = await readText(path);
  if (text === undefined) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new StoreError(`invalid JSON (${(err as Error).message})`, path);
  }
  return validate(schema, raw, path);
}

export async function writeJson<T>(schema: z.ZodType<T>, path: string, value: unknown): Promise<void> {
  const checked = validate(schema, value, path);
  await atomicWrite(path, `${JSON.stringify(checked, null, 2)}\n`);
}

export async function appendJsonl<T>(schema: z.ZodType<T>, path: string, value: unknown): Promise<void> {
  const checked = validate(schema, value, path);
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(checked)}\n`, "utf8");
}

export async function readJsonl<T>(schema: z.ZodType<T>, path: string): Promise<T[]> {
  const text = await readText(path);
  if (text === undefined) return [];
  const rows: T[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line === "") continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch (err) {
      throw new StoreError(`line ${i + 1} is not valid JSON (${(err as Error).message})`, path);
    }
    rows.push(validate(schema, raw, `${path} (line ${i + 1})`));
  }
  return rows;
}
