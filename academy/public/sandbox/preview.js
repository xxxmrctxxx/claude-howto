// Project Builder preview: renders the learner's own HTML.
// It runs only inside a sandboxed iframe (opaque origin "null") whose parent
// sent the HTML. Opened directly or framed without a sandbox, it would run
// on the site's origin, so it refuses: no other page can use it to run code
// as this site. The academy page's Content Security Policy does not apply
// here, which lets the learner's inline scripts run in the preview.
(function () {
  if (self.origin !== "null" || window.parent === window) {
    document.body.textContent = "Trang này chỉ dùng cho bản xem trước trong Project Builder.";
    return;
  }
  window.addEventListener("message", function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d || d.type !== "cha-preview" || typeof d.html !== "string") return;
    document.open();
    document.write(d.html);
    document.close();
  });
  window.parent.postMessage({ type: "cha-preview-ready" }, "*");
})();
