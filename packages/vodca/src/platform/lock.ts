import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { ensureDir } from "./fs.ts";

export type LockResult = { ok: true; release: () => void } | { ok: false; pid: number | null };

/**
 * Exclusive pid lock via O_EXCL. A lock whose pid is no longer alive is stale and taken over.
 * Release removes the file only while it still names this process.
 */
export function acquireLock(path: string): LockResult {
  ensureDir(dirname(path));
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      writeSync(fd, `${process.pid}\n`);
      closeSync(fd);
      return {
        ok: true,
        release: () => {
          if (readPid(path) === process.pid) {
            try {
              unlinkSync(path);
            } catch {}
          }
        },
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const pid = readPid(path);
      if (pid !== null && alive(pid)) return { ok: false, pid };
      try {
        unlinkSync(path);
      } catch {}
    }
  }
  return { ok: false, pid: readPid(path) };
}

function readPid(path: string): number | null {
  try {
    const n = Number.parseInt(readFileSync(path, "utf8").trim(), 10);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
