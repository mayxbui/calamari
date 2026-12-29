#!/usr/bin/env node
import { DataStore } from "@calamari/core";
import { run } from "./cli.js";
import { setupCommand } from "./setup.js";

const args = process.argv.slice(2);
if (args[0] === "setup") {
  await setupCommand(DataStore.fromEnv());
} else {
  console.log(run(args));
}
