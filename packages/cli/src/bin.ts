#!/usr/bin/env node
import { run } from "./cli.js";

console.log(run(process.argv.slice(2)));
