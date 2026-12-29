#!/usr/bin/env node
import { DataStore } from "@calamari/core";
import { applyCommand } from "./apply.js";
import { run } from "./cli.js";
import { setupCommand } from "./setup.js";

const args = process.argv.slice(2);
try {
  if (args[0] === "setup") await setupCommand(DataStore.fromEnv());
  else if (args[0] === "apply") await applyCommand(DataStore.fromEnv(), args[1]);
  else console.log(run(args));
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
