"use client";

import { useEffect, useRef } from "react";

const PREVIEW_URL = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/sandbox/preview.html`;

/**
 * Shows learner HTML in a sandboxed iframe (opaque origin: no access to this
 * site's storage or DOM). The HTML is sent by postMessage to a static page
 * instead of `srcdoc`, because a srcdoc frame inherits the site's Content
 * Security Policy and the learner's inline scripts would be blocked.
 */
export function SandboxPreview({ html, title }: { html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const win = frame.current?.contentWindow;
      if (!win || e.source !== win || e.data?.type !== "cha-preview-ready") return;
      // The frame's origin is opaque ("null"), so "*" is the only target that works; the HTML is the learner's own.
      win.postMessage({ type: "cha-preview", html }, "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [html]);

  // A new key reloads the frame, which asks for the current HTML again.
  return (
    <iframe
      key={html}
      ref={frame}
      title={title}
      sandbox="allow-scripts allow-forms"
      src={PREVIEW_URL}
      className="h-96 w-full rounded-xl border border-border bg-white"
      data-testid="project-preview"
    />
  );
}
