import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BIN } from "./harness.ts";

/**
 * A temp HOME where `launchctl` and `security` are stubs: no real launch agent and no real Keychain
 * item is ever touched. The fake Keychain is one file holding the key. Setup links `vodca` into
 * `links` inside the sandbox, never into a real bin directory.
 */
export function sandbox(opts: { bootoutFails?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), "vodca-sbx-"));
  const stubs = join(home, "stubs");
  mkdirSync(stubs);
  const log = join(home, "launchctl.log");
  const loaded = join(home, "loaded");
  mkdirSync(loaded);
  const keyFile = join(home, "fake-keychain");
  writeFileSync(
    join(stubs, "launchctl"),
    `#!/bin/sh
echo "$*" >> "${log}"
label=$(basename "$(echo "$@" | awk '{print $NF}')" .plist)
case "$1" in
  print) [ -e "${loaded}/$label" ] && exit 0 || exit 1 ;;
  bootstrap) touch "${loaded}/$label" ;;
  bootout) ${opts.bootoutFails ? 'echo "Boot-out failed: 5: Input/output error" >&2; exit 5' : `rm -f "${loaded}/$label"`} ;;
esac
exit 0
`,
  );
  writeFileSync(
    join(stubs, "security"),
    `#!/bin/sh
case "$1" in
  find-generic-password) [ -s "${keyFile}" ] && cat "${keyFile}" && exit 0; exit 44 ;;
  delete-generic-password) [ -e "${keyFile}" ] && rm -f "${keyFile}" && exit 0; exit 44 ;;
  -i) read line; key=$(echo "$line" | sed -n 's/.* -w \\([^ ]*\\).*/\\1/p'); printf '%s\\n' "$key" > "${keyFile}"; exit 0 ;;
esac
exit 1
`,
  );
  chmodSync(join(stubs, "launchctl"), 0o755);
  chmodSync(join(stubs, "security"), 0o755);
  const helper = join(home, "VoDCA.app", "Contents", "MacOS", "vodca-helper");
  mkdirSync(join(home, "VoDCA.app", "Contents", "MacOS"), { recursive: true });
  writeFileSync(helper, "#!/bin/sh\nexit 0\n");
  chmodSync(helper, 0o755);
  const links = join(home, "links");
  mkdirSync(links);
  const base: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    VODCA_HOME: join(home, "vodca"),
    PATH: `${stubs}:/usr/bin:/bin`,
    VODCA_SECURITY_BIN: join(stubs, "security"),
    VODCA_LINK_DIRS: links,
  };
  delete base["ELEVENLABS_API_KEY"];
  delete base["VODCA_KEYCHAIN"];
  const run = (
    args: string[],
    o: { env?: NodeJS.ProcessEnv; input?: string; cwd?: string } = {},
  ) => {
    const r = spawnSync(BIN, args, {
      env: { ...base, ...o.env },
      input: o.input ?? "",
      encoding: "utf8",
      timeout: 60_000,
      ...(o.cwd ? { cwd: o.cwd } : {}),
    });
    return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
  };
  return { home, log, loaded, keyFile, helper, stubs, links, env: base, run };
}
