import { spawnSync } from "node:child_process";

export const KEYCHAIN_SERVICE = "vodca";
export const KEYCHAIN_ACCOUNT = "elevenlabs";

/**
 * `VODCA_KEYCHAIN=off` keeps every Keychain read, write and delete away from the login Keychain.
 * Tests run with it: a temporary HOME does not isolate the Keychain.
 */
export function keychainEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["VODCA_KEYCHAIN"] !== "off";
}

/**
 * The `security` binary. `VODCA_SECURITY_BIN` points tests at a stub backed by a file, so key
 * storage can be exercised end to end without the login Keychain (review 12).
 */
export function securityBin(env: NodeJS.ProcessEnv = process.env): string {
  return env["VODCA_SECURITY_BIN"] || "/usr/bin/security";
}

/** Spec 01: env var wins, then the login keychain via /usr/bin/security. */
export function elevenLabsKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env["ELEVENLABS_API_KEY"];
  if (fromEnv?.trim()) return fromEnv.trim();
  return keychainKey(env);
}

/**
 * The key in the Keychain only: what the launchd daemon, which never sees a shell's environment,
 * will find (review 12).
 */
export function keychainKey(env: NodeJS.ProcessEnv = process.env): string | null {
  if (process.platform !== "darwin" || !keychainEnabled(env)) return null;
  const r = spawnSync(
    securityBin(env),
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

type Run = typeof spawnSync;

/**
 * Stores the key in the login Keychain. The key goes to `security -i` on stdin, never on a command
 * line where other processes could read it. Replaces an existing item.
 */
export function storeElevenLabsKey(
  key: string,
  run: Run = spawnSync,
): { ok: boolean; message: string } {
  if (!keychainEnabled())
    return { ok: false, message: "Keychain access is off (VODCA_KEYCHAIN=off)" };
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return { ok: false, message: "unexpected characters in key" };
  const r = run(securityBin(), ["-i"], {
    input: `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -l "VoDCA ElevenLabs key" -w ${key}\n`,
    encoding: "utf8",
    timeout: 10_000,
  });
  return r.status === 0
    ? { ok: true, message: "stored" }
    : { ok: false, message: String(r.stderr ?? "").trim() };
}

export function deleteElevenLabsKey(run: Run = spawnSync): { ok: boolean } {
  if (!keychainEnabled()) return { ok: false };
  const r = run(
    securityBin(),
    ["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT],
    {
      encoding: "utf8",
      timeout: 5000,
    },
  );
  return { ok: r.status === 0 };
}
