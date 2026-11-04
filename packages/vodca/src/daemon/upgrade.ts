import { statSync } from "node:fs";

/** Identity of a file: changes when an upgrade puts a different file at the path. Null while absent. */
export function fileIdentity(path: string): string | null {
  try {
    const st = statSync(path);
    return `${st.ino}:${st.size}:${st.mtimeMs}`;
  } catch {
    return null;
  }
}

/**
 * Spec 00: daemon upgrades restart when idle. `brew upgrade` replaces the app, and Homebrew's
 * sandboxed install steps cannot reach launchd, so the daemon notices by itself. Once its executable
 * has been replaced and nothing is busy, it asks to restart; launchd's KeepAlive starts the new
 * build. A path that is briefly absent (mid-swap) is not a change.
 */
export class UpgradeWatch {
  private readonly original: string | null;
  private timer: NodeJS.Timeout | null = null;
  private readonly path: string;
  private readonly busy: () => boolean;
  private readonly restart: () => void;

  constructor(path: string, busy: () => boolean, restart: () => void) {
    this.path = path;
    this.busy = busy;
    this.restart = restart;
    this.original = fileIdentity(path);
  }

  start(everyMs: number): void {
    this.timer = setInterval(() => this.check(), everyMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  check(): void {
    const now = fileIdentity(this.path);
    if (now === null || this.original === null || now === this.original) return;
    if (this.busy()) return;
    this.stop();
    this.restart();
  }
}
