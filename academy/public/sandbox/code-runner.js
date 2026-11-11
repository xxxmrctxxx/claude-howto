// Debug Challenge worker: runs the learner’s JavaScript against unit tests.
// Loaded as a same-origin file (not a blob) so the page’s Content Security
// Policy can forbid eval while this isolated worker (no DOM) may still use
// new Function. Unit-tested in tests/unit/labs.test.ts.
function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  var ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (var i = 0; i < ka.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(b, ka[i]) || !deepEqual(a[ka[i]], b[ka[i]])) return false;
  }
  return true;
}
function show(v) {
  if (v === undefined) return "undefined";
  if (typeof v === "number" && isNaN(v)) return "NaN";
  try { return JSON.stringify(v, function (k, x) { return typeof x === "number" && isNaN(x) ? "NaN" : x; }); } catch (e) { return String(v); }
}
function runAll(code, tests) {
  return tests.map(function (t) {
    try {
      var actual = new Function(code + "\n;return (" + t.call + ");")();
      return { name: t.name, passed: deepEqual(actual, t.expected), actual: show(actual), expected: show(t.expected) };
    } catch (e) {
      return { name: t.name, passed: false, expected: show(t.expected), error: (e && e.name ? e.name + ": " : "") + (e && e.message ? e.message : String(e)) };
    }
  });
}
self.onmessage = function (e) { self.postMessage(runAll(e.data.code, e.data.tests)); };
