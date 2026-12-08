#!/usr/bin/env node
// Generates THIRD_PARTY_NOTICES.md: every third-party component VoDCA.app ships, with its license
// text. Three sources: the code vendored into the helper, the production npm dependencies bundled
// into the compiled CLI (walked from the installed node_modules, transitive ones included), and the
// Bun runtime the compiled CLI embeds.
// usage: node packaging/notices.mjs [--out <path>] [--check]
//   --out <path>  write there instead of THIRD_PARTY_NOTICES.md
//   --check       write nothing, exit 1 if THIRD_PARTY_NOTICES.md is stale
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const target = join(root, "THIRD_PARTY_NOTICES.md");

const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));

// Vendored into the helper. No package metadata there, so the versions are stated here and, with
// how I established them, in helper/Sources/CStretch/vendor/README.md.
const vendor = "helper/Sources/CStretch/vendor";
const vendored = [
  {
    name: "Signalsmith Linear",
    version: "0.6.5",
    license: "MIT",
    url: "https://github.com/Signalsmith-Audio/linear",
    text: read(join(root, vendor, "LICENSE-signalsmith-linear.txt")),
  },
  {
    name: "Signalsmith Stretch",
    version: "1.4.0",
    license: "MIT",
    url: "https://github.com/Signalsmith-Audio/signalsmith-stretch",
    text: read(join(root, vendor, "LICENSE-signalsmith-stretch.txt")),
  },
];

// The package directory a dependency resolves to from a dependent, the way Node resolves it.
function resolve(from, name) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    if (dirname(dir) === dir) return undefined;
  }
}

function repository(pkg) {
  const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  if (!repo) return pkg.homepage;
  const short = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(repo);
  if (short) return `https://github.com/${short[1]}`;
  return repo
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/\.git$/, "");
}

function licenseText(dir) {
  const files = readdirSync(dir)
    .filter((f) => /^(licen[sc]e|copying|notice)/i.test(f))
    .sort();
  if (!files.some((f) => !/^notice/i.test(f))) throw new Error(`no license file in ${dir}`);
  return files.map((f) => read(join(dir, f)).trim()).join("\n\n");
}

const packages = new Map();
function walk(dir, own) {
  const pkg = json(join(dir, "package.json"));
  if (!own) {
    const key = `${pkg.name}@${pkg.version}`;
    if (packages.has(key)) return;
    if (!pkg.license) throw new Error(`${key} declares no license`);
    packages.set(key, {
      name: pkg.name,
      version: pkg.version,
      license: pkg.license,
      url: repository(pkg),
      text: licenseText(dir),
    });
  }
  const required = Object.keys(pkg.dependencies ?? {});
  const optional = Object.keys(pkg.optionalDependencies ?? {});
  for (const name of [...required, ...optional]) {
    const found = resolve(dir, name);
    if (!found) {
      if (required.includes(name)) throw new Error(`${name} is not installed, run pnpm install`);
      continue;
    }
    walk(found, found.startsWith(join(realpathSync(root), "packages")));
  }
}
walk(join(root, "packages", "vodca"), true);
walk(join(root, "packages", "client"), true);
const npm = [...packages.keys()].sort().map((key) => packages.get(key));

// Not walked above: Bun is a dev dependency, but the binary it compiles carries its runtime.
const bun = json(join(resolve(root, "bun"), "package.json")).version;

// What Bun's LICENSE.md lists as statically linked, minus the two entries it marks as Windows only
// (libuv, Tigerbeetle's IO code). I keep this list by hand and check it against that file when I
// bump Bun.
const bunLinked = [
  ["JavaScriptCore and WebKit (WebCore)", "LGPL-2"],
  ["boringssl", "several licenses"],
  ["brotli", "MIT"],
  ["c-ares", "MIT"],
  ["highway", "Apache-2.0"],
  ["libarchive", "several licenses"],
  ["libbase64", "BSD-2-Clause"],
  ["libdeflate", "MIT"],
  ["libicu", "Unicode License"],
  ["libjpeg-turbo", "BSD-3-Clause, IJG, zlib"],
  ["libspng", "BSD-2-Clause"],
  ["libwebp", "BSD-3-Clause"],
  ["LLVM libc++abi (`__cxa_thread_atexit` fallback)", "Apache-2.0 with LLVM exception"],
  ["lol-html", "BSD-3-Clause"],
  ["ls-hpack", "MIT"],
  ["ls-qpack", "MIT"],
  ["lsquic", "MIT, portions BSD-3-Clause"],
  ["mimalloc", "MIT"],
  ["picohttpparser", "Perl License or MIT"],
  ["simdutf", "Apache-2.0"],
  ["tinycc", "LGPL-2.1"],
  ["uSockets", "Apache-2.0"],
  ["uucode", "MIT"],
  ["uWebSockets (fork)", "Apache-2.0"],
  ["zlib-ng", "zlib"],
  ["zstd", "BSD or GPL-2.0"],
];

function fence(text) {
  const ticks = "`".repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((t) => t.length + 1)));
  return `${ticks}text\n${text.trim()}\n${ticks}`;
}

function section(c) {
  return [
    `### ${c.name} ${c.version}`,
    "",
    `- License: ${c.license}`,
    `- Source: ${c.url}`,
    "",
    fence(c.text),
    "",
  ];
}

const bunLicense = `https://github.com/oven-sh/bun/blob/bun-v${bun}/LICENSE.md`;
const lines = [
  "# Third-party notices",
  "",
  "VoDCA is licensed under Apache-2.0 (see LICENSE). VoDCA.app also ships the third-party",
  "components below, each under its own license.",
  "",
  "Generated by `node packaging/notices.mjs`. Do not edit by hand.",
  "",
  "## Bun runtime",
  "",
  `### Bun ${bun}`,
  "",
  "- License: MIT",
  "- Source: https://github.com/oven-sh/bun",
  `- Full license and component list: ${bunLicense}`,
  "",
  `The \`vodca\` command line tool inside VoDCA.app is compiled with Bun ${bun}. The compiled`,
  "binary embeds the Bun runtime, and with it the third-party components that Bun statically",
  "links. Bun itself is MIT licensed. Among the components it links:",
  "",
  "| Component | License |",
  "| --- | --- |",
  ...bunLinked.map(([name, license]) => `| ${name} | ${license} |`),
  "",
  "JavaScriptCore and WebKit are LGPL-2 licensed. Bun publishes the patched WebKit source it",
  "builds from at https://github.com/oven-sh/WebKit, and its LICENSE.md describes how to relink",
  "Bun against a modified copy. That file is the authoritative and complete list, including the",
  "Node.js polyfill packages embedded in the runtime, and links the source of each component.",
  "",
  "## Vendored in the helper",
  "",
  "Compiled into `vodca-helper`, the app's main executable.",
  "",
  ...vendored.flatMap(section),
  "## npm packages in the command line tool",
  "",
  "The production dependencies of the `vodca` command line tool, direct and transitive. Bun",
  "bundles the code it reaches from them into the compiled binary. Packages under `@types/` hold",
  "type declarations only and contribute no code to it.",
  "",
  ...npm.flatMap(section),
];
const output = `${lines.join("\n").trimEnd()}\n`;

const args = process.argv.slice(2);
if (args[0] === "--check") {
  if (!existsSync(target) || read(target) !== output) {
    console.error("THIRD_PARTY_NOTICES.md is stale, run node packaging/notices.mjs");
    process.exit(1);
  }
} else if (args[0] === "--out" && args[1]) {
  writeFileSync(args[1], output);
} else if (args.length === 0) {
  writeFileSync(target, output);
} else {
  console.error("usage: node packaging/notices.mjs [--out <path>] [--check]");
  process.exit(2);
}
