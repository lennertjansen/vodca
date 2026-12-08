import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { writeAtomic } from "../platform/fs.ts";

/** A directory `vodca` may be linked into. */
export interface LinkDir {
  dir: string;
  /** Only used when it is on PATH already: a link there would otherwise help nobody. */
  onlyOnPath?: boolean;
}

/**
 * Where setup may link `vodca`, in order. VODCA_LINK_DIRS (colon separated) replaces the list, so
 * tests never touch a real bin directory.
 */
export function linkDirs(env: NodeJS.ProcessEnv = process.env, home = homedir()): LinkDir[] {
  const override = env["VODCA_LINK_DIRS"];
  if (override !== undefined)
    return override
      .split(":")
      .filter(Boolean)
      .map((dir) => ({ dir }));
  return [
    { dir: "/opt/homebrew/bin" },
    { dir: "/usr/local/bin" },
    { dir: join(home, ".local", "bin"), onlyOnPath: true },
  ];
}

interface LinkRecord {
  link: string;
  target: string;
}

const recordPath = (installs: string) => join(installs, "path-link.json");

function readRecord(installs: string): LinkRecord | null {
  try {
    const r = JSON.parse(readFileSync(recordPath(installs), "utf8")) as Partial<LinkRecord>;
    return typeof r.link === "string" && typeof r.target === "string"
      ? { link: r.link, target: r.target }
      : null;
  } catch {
    return null;
  }
}

/** The CLI inside some VoDCA.app, wherever that app is or was. */
const VODCA_CLI = /\/VoDCA\.app\/Contents\/MacOS\/vodca$/;

const lstatOrNull = (path: string) => {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
};

function resolvesTo(path: string, real: string): boolean {
  try {
    return realpathSync(path) === real;
  } catch {
    return false;
  }
}

function isWritableDir(dir: string): boolean {
  try {
    if (!statSync(dir).isDirectory()) return false;
    accessSync(dir, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Quoted for a POSIX shell, only when it has to be. */
export function shellQuote(s: string): string {
  return /^[A-Za-z0-9_/.@%+=:,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Puts `vodca` on PATH for an install without Homebrew: a symlink to this executable in the first
 * candidate directory that exists and is writable. Never sudo, and never over anything that is not
 * a link to a VoDCA.app CLI. Returns the lines to print; none of the outcomes is a failure.
 * A link it makes is recorded in `installs`, so uninstall removes that link and no other.
 */
export function putOnPath(
  self: string,
  installs: string,
  env: NodeJS.ProcessEnv = process.env,
  dirs: LinkDir[] = linkDirs(env),
): string[] {
  const real = realpathSync(self);
  const pathDirs = (env["PATH"] ?? "").split(":").filter(Boolean);
  const onPath = (dir: string) => pathDirs.includes(dir);
  // What typing `vodca` runs today.
  const first = pathDirs.map((d) => join(d, "vodca")).find((p) => existsSync(p));
  if (first && resolvesTo(first, real)) return [`vodca is on PATH (${first})`];
  const notes = (dir: string) => [
    ...(onPath(dir) ? [] : [`${dir} is not on your PATH: add it to run vodca by name`]),
    ...(first && onPath(dir) && pathDirs.indexOf(dir) > pathDirs.indexOf(dirname(first))
      ? [`another vodca comes first on PATH: ${first}`]
      : []),
  ];

  const usable = dirs.filter((c) => !c.onlyOnPath || onPath(c.dir));
  const blocked: string[] = [];
  /** Candidates a link could go into with more rights, and whether one is there to replace. */
  const free: { dir: string; stale: boolean }[] = [];
  for (const { dir } of usable) {
    const link = join(dir, "vodca");
    const st = lstatOrNull(link);
    if (st) {
      if (resolvesTo(link, real)) return [`already linked: ${link} -> ${real}`, ...notes(dir)];
      const stale = st.isSymbolicLink() && VODCA_CLI.test(resolve(dir, readlinkSync(link)));
      if (!stale) {
        blocked.push(link);
        continue;
      }
    }
    free.push({ dir, stale: st !== null });
    if (!isWritableDir(dir)) continue;
    // Link under a temporary name, then rename: a stale link is replaced in one step.
    const tmp = join(dir, `.vodca-${process.pid}.tmp`);
    try {
      rmSync(tmp, { force: true });
      symlinkSync(real, tmp);
      renameSync(tmp, link);
    } catch {
      rmSync(tmp, { force: true });
      continue;
    }
    writeAtomic(recordPath(installs), JSON.stringify({ link, target: real }, null, 2));
    return [`linked ${link} -> ${real}`, ...notes(dir)];
  }

  const lines = blocked.map((b) => `not linked: ${b} exists and is not a VoDCA link`);
  // The command to run by hand: a directory on PATH first, else one that exists.
  const rank = (dir: string) => (onPath(dir) ? 2 : 0) + (existsSync(dir) ? 1 : 0);
  const hint = free.filter((c) => rank(c.dir) > 0).sort((a, b) => rank(b.dir) - rank(a.dir))[0];
  if (!hint) return lines.length ? lines : ["not linked: no directory to link vodca into"];
  const mkdir = existsSync(hint.dir) ? "" : `sudo mkdir -p ${shellQuote(hint.dir)} && `;
  const ln = hint.stale ? "ln -sfn" : "ln -s";
  return [
    ...lines,
    "not linked: no directory is writable without sudo. To run vodca by name:",
    `${mkdir}sudo ${ln} ${shellQuote(real)} ${shellQuote(join(hint.dir, "vodca"))}`,
  ];
}

/**
 * Removes the link setup made, if it is still that link. Anything else at that path stays. Returns
 * the line to print, or null when there was nothing recorded. Throws when the link cannot be
 * removed; the record stays for a later try.
 */
export function removeFromPath(installs: string): string | null {
  const record = readRecord(installs);
  if (!record) return null;
  const st = lstatOrNull(record.link);
  const ours = st?.isSymbolicLink() === true && readlinkSync(record.link) === record.target;
  if (ours) unlinkSync(record.link);
  rmSync(recordPath(installs), { force: true });
  if (ours) return `removed ${record.link}`;
  return st ? `left ${record.link}: it is no longer the link setup made` : null;
}
