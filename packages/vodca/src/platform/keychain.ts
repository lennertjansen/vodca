import { spawnSync } from "node:child_process";

export const KEYCHAIN_SERVICE = "vodca";
export const KEYCHAIN_ACCOUNT = "elevenlabs";

/** Spec 01: env var wins, then the login keychain via /usr/bin/security. */
export function elevenLabsKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env["ELEVENLABS_API_KEY"];
  if (fromEnv?.trim()) return fromEnv.trim();
  if (process.platform !== "darwin") return null;
  const r = spawnSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
    {
      encoding: "utf8",
      timeout: 5000,
    },
  );
  if (r.status !== 0) return null;
  const key = r.stdout.trim();
  return key ? key : null;
}

export function storeElevenLabsKey(key: string): boolean {
  const r = spawnSync(
    "/usr/bin/security",
    ["add-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w", key, "-U"],
    { encoding: "utf8", timeout: 5000 },
  );
  return r.status === 0;
}
