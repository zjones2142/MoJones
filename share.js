// "Share" buttons: opens the phone's share sheet (text, email, Facebook...)
// where supported; otherwise copies the link to the clipboard.
document.querySelectorAll("[data-share-url]").forEach((btn) => {
  const label = btn.textContent;
  btn.addEventListener("click", async () => {
    const url = btn.dataset.shareUrl;
    if (navigator.share) {
      try { await navigator.share({ title: "Dave Solo · MoJones", url }); } catch (e) {}
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = "Link copied!";
    } catch (e) {
      window.prompt("Copy this link:", url);
    }
    setTimeout(() => (btn.textContent = label), 2200);
  });
});
