import type { Host } from "vodca-client";

export function hostFromEnv(env: NodeJS.ProcessEnv = process.env): Host {
  return {
    bundle_id: env["__CFBundleIdentifier"] ?? null,
    entrypoint: env["CLAUDE_CODE_ENTRYPOINT"] ?? null,
    term_program: env["TERM_PROGRAM"] ?? null,
  };
}
