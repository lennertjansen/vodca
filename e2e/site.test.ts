import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// The website in site/ is one static page. It must work from any path (relative URLs only) and
// make no request to anyone but its own host.

const site = join(import.meta.dirname, "..", "site");
const html = readFileSync(join(site, "index.html"), "utf8");
const textFiles = readdirSync(site).filter((f) => /\.(html|css|js|svg|txt|json)$/.test(f));

const attrs = (name: string) =>
  [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, "g"))].map((m) => m[1] as string);
const absolute = (text: string) =>
  text.match(/(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'<>)]*/gi) ?? [];

test("every local href and src resolves to a file in site/", () => {
  const local = [...attrs("href"), ...attrs("src")].filter(
    (u) => !u.startsWith("#") && !/^[a-z]+:/i.test(u),
  );
  assert.ok(local.length >= 4, "stylesheet, script, favicon and logo");
  for (const u of local) {
    assert.ok(!u.startsWith("/"), `${u} is root-relative: breaks under /vodca/`);
    const file = u.replace(/[?#].*$/, "");
    assert.ok(existsSync(join(site, file)), `${u} does not exist in site/`);
  }
});

test("in-page links point at ids that exist", () => {
  const ids = new Set(attrs("id"));
  for (const u of attrs("href").filter((h) => h.startsWith("#"))) {
    assert.ok(ids.has(u.slice(1)), `no element with id ${u}`);
  }
});

test("nothing is loaded from another host: the only absolute URLs are GitHub links in anchors", () => {
  const anchors = new Set(
    [...html.matchAll(/<a\s[^>]*?href="([^"]*)"/g)].map((m) => m[1] as string),
  );
  for (const u of absolute(html)) {
    assert.equal(new URL(u).protocol, "https:", u);
    assert.equal(new URL(u).hostname, "github.com", `${u} is not on github.com`);
    assert.ok(anchors.has(u), `${u} is not the href of a link`);
  }
  for (const f of textFiles.filter((f) => f !== "index.html")) {
    assert.deepEqual(absolute(readFileSync(join(site, f), "utf8")), [], `${f} has an absolute URL`);
  }
  assert.doesNotMatch(html, /<(iframe|object|embed|base)\b/i);
  assert.doesNotMatch(html, /@import|url\(/i);
  assert.doesNotMatch(readFileSync(join(site, "style.css"), "utf8"), /@import|url\(/i);
  assert.doesNotMatch(
    readFileSync(join(site, "main.js"), "utf8"),
    /fetch\(|XMLHttpRequest|sendBeacon|import\(/,
  );
});

test("the install command and both downloads are on the page", () => {
  assert.ok(html.includes("brew install --cask lennertjansen/vodca/vodca"));
  assert.ok(html.includes("vodca setup"));
  const hrefs = attrs("href");
  for (const arch of ["arm64", "x86_64"]) {
    const url = `https://github.com/lennertjansen/vodca/releases/latest/download/VoDCA-${arch}.zip`;
    assert.ok(hrefs.includes(url), `missing download link ${url}`);
  }
  // The copy button copies exactly the two commands.
  const copy = /data-copy="([^"]*)"/.exec(html)?.[1]?.replace(/&#10;/g, "\n");
  assert.equal(copy, "brew install --cask lennertjansen/vodca/vodca\nvodca setup");
});

// Built from its code point so this file does not contain one itself.
const emDash = String.fromCharCode(0x2014);

test("no em dash in any site file, and no CNAME until the domain's DNS is set", () => {
  assert.ok(textFiles.length >= 3);
  for (const f of textFiles) {
    assert.ok(!readFileSync(join(site, f), "utf8").includes(emDash), `${f} has an em dash`);
  }
  assert.ok(!existsSync(join(site, "CNAME")));
});
