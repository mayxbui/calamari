import { VERSION } from "@calamari/core";

/** Runs the CLI for the given arguments and returns the text to print. */
export function run(args: string[]): string {
  if (args.includes("--version") || args.includes("-v")) {
    return VERSION;
  }
  return [
    `calamari ${VERSION}`,
    "",
    "Usage: calamari <command>",
    "",
    "Commands:",
    "  setup         Enter the details used to fill in applications",
    "  apply <url>   Fill an application form; you check it and submit",
  ].join("\n");
}
