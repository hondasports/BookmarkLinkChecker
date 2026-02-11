/* ── Service Worker (Manifest V3) ── */

const CONCURRENCY = 6;
const TIMEOUT_MS  = 12000;

/* ---------- bookmark collection ---------- */

async function collectBookmarks() {
  const tree = await chrome.bookmarks.getTree();
  const results = [];
  function walk(nodes, path) {
    for (const node of nodes) {
      if (node.url) {
        results.push({ id: node.id, title: node.title, url: node.url, path });
      }
      if (node.children) {
        walk(node.children, path + (node.title ? node.title + "/" : ""));
      }
    }
  }
  walk(tree, "");
  return results;
}

/* ---------- single URL check ---------- */

async function checkUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    let res = await fetch(url, {
      method: "HEAD",
      mode: "no-cors",
      signal: controller.signal,
      redirect: "follow",
    });

    if (res.type === "opaque") {
      return { status: 0, statusText: "opaque (no-cors)", category: "ok" };
    }

    if (res.status === 405 || res.status === 0) {
      res = await fetch(url, {
        method: "GET",
        mode: "no-cors",
        signal: controller.signal,
        redirect: "follow",
        headers: { Range: "bytes=0-0" },
      });
      if (res.type === "opaque") {
        return { status: 0, statusText: "opaque (no-cors)", category: "ok" };
      }
    }

    const s = res.status;
    let category;
    if (s >= 200 && s < 300) category = "ok";
    else if (s >= 300 && s < 400) category = "redirect";
    else if (s === 401 || s === 403) category = "needs_review";
    else if (s === 429) category = "needs_review";
    else category = "dead";

    return { status: s, statusText: res.statusText, category };
  } catch (err) {
    if (err.name === "AbortError") {
      return { status: -1, statusText: "Timeout", category: "dead" };
    }
    return { status: -1, statusText: err.message, category: "dead" };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- parallel runner ---------- */

async function runChecks(bookmarks, onProgress) {
  const results = [];
  let idx = 0;

  async function next() {
    while (idx < bookmarks.length) {
      const i = idx++;
      const bm = bookmarks[i];
      const check = await checkUrl(bm.url);
      const entry = { ...bm, ...check };
      results.push(entry);
      onProgress(results.length, bookmarks.length, entry);
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, bookmarks.length) }, () => next());
  await Promise.all(workers);
  return results;
}

/* ---------- progress via storage ---------- */

async function setProgress(data) {
  await chrome.storage.local.set({ linkCheckerProgress: data });
}

/* ---------- message handler ---------- */

let running = false;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  console.log("[sw] received message:", msg.type);
  if (msg.type === "start_check") {
    if (running) {
      sendResponse({ error: "already_running" });
      return false;
    }
    running = true;
    console.log("[sw] starting check...");

    (async () => {
      try {
        await setProgress({ state: "collecting", done: 0, total: 0, currentUrl: "", currentTitle: "" });

        const bookmarks = await collectBookmarks();
        const httpBookmarks = bookmarks.filter(
          (b) => b.url.startsWith("http://") || b.url.startsWith("https://")
        );

        await setProgress({ state: "running", done: 0, total: httpBookmarks.length, currentUrl: "", currentTitle: "" });

        const results = await runChecks(httpBookmarks, (done, total, entry) => {
          setProgress({
            state: "running",
            done,
            total,
            currentUrl: entry.url,
            currentTitle: entry.title || "",
          });
        });

        const dead = results.filter((r) => r.category === "dead");
        const needsReview = results.filter((r) => r.category === "needs_review");

        await setProgress({
          state: "done",
          done: httpBookmarks.length,
          total: httpBookmarks.length,
          currentUrl: "",
          currentTitle: "",
          dead,
          needsReview,
          totalChecked: httpBookmarks.length,
        });
      } catch (err) {
        await setProgress({ state: "error", error: err.message });
      } finally {
        running = false;
      }
    })();

    sendResponse({ started: true });
    return false;
  }

  if (msg.type === "delete_bookmarks") {
    (async () => {
      const ids = msg.ids || [];
      const errors = [];
      for (const id of ids) {
        try {
          await chrome.bookmarks.remove(id);
        } catch (e) {
          errors.push({ id, error: e.message });
        }
      }
      await setProgress({
        state: "deleted",
        deleted: ids.length - errors.length,
        deleteErrors: errors,
      });
    })();
    sendResponse({ accepted: true });
    return false;
  }

  return false;
});
