/**
 * Runs learner JavaScript against unit tests inside a dedicated Web Worker
 * (no DOM access, separate thread) with a hard timeout, so an infinite loop
 * cannot freeze the page. The worker is the static file
 * public/sandbox/code-runner.js: a same-origin script URL (not a blob) gets
 * its own policy, so the page's Content Security Policy can forbid eval while
 * the worker may still use `new Function`. Unit tests load the same file.
 */

export interface TestCase {
  name: string;
  call: string;
  expected: unknown;
}

export interface TestResult {
  name: string;
  passed: boolean;
  actual?: string;
  expected: string;
  error?: string;
}

export const TIMEOUT_MS = 3000;

/** Static worker file, served next to the site under the Pages base path. */
export const WORKER_URL = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/sandbox/code-runner.js`;

export function runInWorker(code: string, tests: TestCase[], timeoutMs = TIMEOUT_MS): Promise<TestResult[]> {
  return new Promise((resolve) => {
    const worker = new Worker(WORKER_URL);
    const finish = (r: TestResult[]) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(r);
    };
    const timer = setTimeout(
      () =>
        finish(
          tests.map((t) => ({
            name: t.name,
            passed: false,
            expected: JSON.stringify(t.expected),
            error: `Hết thời gian ${timeoutMs / 1000}s — có thể code bị vòng lặp vô hạn.`,
          })),
        ),
      timeoutMs,
    );
    worker.onmessage = (e: MessageEvent<TestResult[]>) => finish(e.data);
    worker.onerror = (e) => {
      e.preventDefault();
      finish(tests.map((t) => ({ name: t.name, passed: false, expected: JSON.stringify(t.expected), error: e.message || "Lỗi cú pháp" })));
    };
    worker.postMessage({ code, tests });
  });
}
