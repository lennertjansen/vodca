import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";

export interface Paths {
  config: string;
  socket: string;
  lock: string;
  spool: string;
  quarantine: string;
  inbox: string;
  usage: string;
  cache: string;
  logs: string;
  /** Install records for agent hooks (spec 02), so uninstall can restore configs exactly. */
  installs: string;
}

/** Max sun_path on macOS is 104 bytes including the terminator. */
export const MAX_SOCKET_PATH = 103;

export function resolvePaths(env: NodeJS.ProcessEnv = process.env): Paths {
  const home = env["VODCA_HOME"];
  if (home) {
    return {
      config: join(home, "config.toml"),
      socket: socketPath(join(home, "vodcad.sock")),
      lock: join(home, "vodcad.lock"),
      spool: join(home, "spool"),
      quarantine: join(home, "spool", "quarantine"),
      inbox: join(home, "inbox"),
      usage: join(home, "usage.jsonl"),
      cache: join(home, "cache", "segments"),
      logs: join(home, "logs"),
      installs: join(home, "installs"),
    };
  }
  const h = homedir();
  const support = join(h, "Library", "Application Support", "vodca");
  return {
    config: join(h, ".config", "vodca", "config.toml"),
    socket: socketPath(join(support, "vodcad.sock")),
    lock: join(support, "vodcad.lock"),
    spool: join(support, "spool"),
    quarantine: join(support, "spool", "quarantine"),
    inbox: join(support, "inbox"),
    usage: join(support, "usage.jsonl"),
    cache: join(h, "Library", "Caches", "vodca", "segments"),
    logs: join(h, "Library", "Logs", "vodca"),
    installs: join(support, "installs"),
  };
}

function socketPath(preferred: string): string {
  if (Buffer.byteLength(preferred) <= MAX_SOCKET_PATH) return preferred;
  return join(tmpdir(), `vodca-${userInfo().uid}.sock`);
}
