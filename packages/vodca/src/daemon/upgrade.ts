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
 * has been replaced it asks `retire`, which decides inside the playback queue; on yes it restarts
 * and launchd's KeepAlive starts the new build. A path briefly absent (mid-swap) is not a change.
 */
export class UpgradeWatch {
  private readonly original: string | null;
  private timer: NodeJS.Timeout | null = null;
  private checking = false;
  private readonly path: string;
  private readonly retire: () => Promise<boolean>;
  private readonly restart: () => void;

  constructor(path: string, retire: () => Promise<boolean>, restart: () => void) {
    this.path = path;
    this.retire = retire;
    this.restart = restart;
    this.original = fileIdentity(path);
  }

  start(everyMs: number): void {
    this.timer = setInterval(() => void this.check(), everyMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(): Promise<void> {
    if (this.checking) return;
    const now = fileIdentity(this.path);
    if (now === null || this.original === null || now === this.original) return;
    this.checking = true;
    try {
      if (!(await this.retire())) return;
      this.stop();
      this.restart();
    } finally {
      this.checking = false;
    }
  }
}
