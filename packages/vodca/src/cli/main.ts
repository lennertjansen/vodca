#!/usr/bin/env node
import { VERSION } from "../version.ts";

const [command] = process.argv.slice(2);

switch (command) {
  case "version":
  case "--version":
    process.stdout.write(`vodca ${VERSION}\n`);
    break;
  default:
    process.stderr.write("usage: vodca version\n");
    process.exitCode = 2;
}
