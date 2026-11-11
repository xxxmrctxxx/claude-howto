import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { addPolicy, inlineScriptHashes, policyFor } from "../../scripts/add-csp.mjs";

const hash = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
const PAGE = `<!DOCTYPE html><html><head><meta charSet="utf-8"/><script>var a=1</script><script src="/_next/x.js" async=""></script></head><body><script>self.__next_f.push([1,"x"])</script></body></html>`;

describe("Content Security Policy for the static export", () => {
  it("hashes inline scripts only, not scripts loaded by src", () => {
    expect(inlineScriptHashes(PAGE)).toEqual([hash("var a=1"), hash('self.__next_f.push([1,"x"])')]);
  });

  it("allows scripts by hash: no unsafe-inline or unsafe-eval", () => {
    const csp = policyFor(PAGE);
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(scriptSrc).toBe(`script-src 'self' ${hash("var a=1")} ${hash('self.__next_f.push([1,"x"])')}`);
    expect(csp).not.toMatch(/unsafe-eval/);
    expect(csp).toContain("object-src 'none'");
  });

  it("puts the policy right after <meta charset>, before any script, once", () => {
    const out = addPolicy(PAGE)!;
    expect(out.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(out.indexOf("<script"));
    expect(out.indexOf('<meta charSet="utf-8"/>')).toBeLessThan(out.indexOf('http-equiv="Content-Security-Policy"'));
    expect(addPolicy(out)).toBe(out);
  });

  it("reports a page it cannot protect", () => {
    expect(addPolicy("<html><head><script>x()</script></head></html>")).toBeNull();
  });
});
