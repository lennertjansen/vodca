#!/usr/bin/env node
// Entry point. The hook path runs on every agent turn, so it loads only what it needs: everything
// else (daemon, protocol schemas, markdown parser) is imported lazily for the other commands.
const argv = process.argv.slice(2);

async function run(): Promise<number> {
  if (argv[0] === "hook") {
    const { hookMain } = await import("./hook-main.ts");
    return hookMain(argv.slice(1));
  }
  const { main } = await import("./commands.ts");
  return main(argv);
}

run().then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    process.stderr.write(`${String(e)}\n`);
    process.exitCode = 1;
  },
);
