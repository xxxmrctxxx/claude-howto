// Adds a Content Security Policy to every page of the static export.
//
// GitHub Pages cannot send HTTP security headers, so the policy goes in a
// <meta http-equiv="Content-Security-Policy"> tag right after <meta charset>,
// before any script. Inline scripts (Next.js bootstrap data, the theme script)
// are allowed by their SHA-256 hash, so script-src needs neither
// 'unsafe-inline' nor 'unsafe-eval': a script injected into a page does not run.
//
// Runs after `next build` (npm "postbuild"). Fails the build if a page has no
// place to put the tag, so no page ships without a policy.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(process.cwd(), "out");
// Copied assets, not app pages: the sandboxed Project Builder preview must not
// inherit the site policy (the learner's inline scripts have to run there),
// and Monaco ships its own files.
const SKIP_DIRS = new Set(["sandbox", "monaco"]);
const CHARSET = /<meta charSet="utf-8"\s*\/?>/i;
const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

export function inlineScriptHashes(html) {
  const hashes = new Set();
  for (const [, attrs, body] of html.matchAll(INLINE_SCRIPT)) {
    if (/\bsrc\s*=/i.test(attrs)) continue;
    hashes.add(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return [...hashes];
}

export function policyFor(html) {
  return [
    "default-src 'self'",
    ["script-src 'self'", ...inlineScriptHashes(html)].join(" "),
    // React style props, Mermaid's SVG <style> and Monaco set inline styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    // Monaco wraps its editor workers in blob: URLs; they inherit this policy.
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
  ].join("; ");
}

export function addPolicy(html) {
  if (html.includes('http-equiv="Content-Security-Policy"')) return html;
  const match = html.match(CHARSET);
  if (!match) return null;
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policyFor(html)}"/>`;
  return html.replace(match[0], `${match[0]}${tag}`);
}

function* htmlFiles(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(relative(OUT, path).split(sep)[0])) yield* htmlFiles(path);
    } else if (name.endsWith(".html")) {
      yield path;
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let count = 0;
  const missing = [];
  for (const file of htmlFiles(OUT)) {
    const updated = addPolicy(readFileSync(file, "utf8"));
    if (updated === null) missing.push(relative(OUT, file));
    else {
      writeFileSync(file, updated);
      count++;
    }
  }
  if (missing.length) {
    console.error(`add-csp: no <meta charset> in ${missing.length} page(s): ${missing.join(", ")}`);
    process.exit(1);
  }
  console.log(`add-csp: Content Security Policy added to ${count} pages`);
}
