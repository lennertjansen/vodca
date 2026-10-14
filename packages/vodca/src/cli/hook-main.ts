import { resolvePaths } from "../platform/paths.ts";
import { runHook } from "./hook.ts";

/** `vodca hook <agent>`: spec 02. Always 0, never stdout. */
export async function hookMain(args: string[]): Promise<number> {
  const agent = args[0];
  if (!agent) {
    process.stderr.write("vodca hook: missing agent\n");
    return 0;
  }
  try {
    await runHook(agent, args.slice(1), resolvePaths(), process.stdin);
  } catch (e) {
    process.stderr.write(`vodca hook: ${String(e)}\n`);
  }
  return 0;
}
