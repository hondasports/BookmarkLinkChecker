/* ── Popup Script ── */

const $ = (sel) => document.querySelector(sel);

/* ── DOM refs ── */
const startSection    = $("#start-section");
const progressSection = $("#progress-section");
const resultsSection  = $("#results-section");
const btnStart        = $("#btn-start");
const btnRerun        = $("#btn-rerun");
const progressText    = $("#progress-text");
const progressFill    = $("#progress-fill");
const progressDetail  = $("#progress-detail");

const deadList        = $("#dead-list");
const deadCount       = $("#dead-count");
const deadAction      = $("#dead-action");
const btnDelete       = $("#btn-delete");
const deadSelectAll   = $("#dead-select-all");
const deadDeselectAll = $("#dead-deselect-all");

const reviewList       = $("#review-list");
const reviewCount      = $("#review-count");
const reviewSelectAll  = $("#review-select-all");
const reviewDeselectAll= $("#review-deselect-all");
const reviewAction     = $("#review-action");
const btnDeleteReview  = $("#btn-delete-review");

const summaryEl       = $("#summary");

const confirmOverlay  = $("#confirm-overlay");
const confirmCount    = $("#confirm-count");
const confirmCancel   = $("#confirm-cancel");
const confirmOk       = $("#confirm-ok");

/* ── State ── */
let pollTimer = null;
let deleteSource = null; // "dead" or "review"

/* ── Helpers ── */

function buildListItem(entry, checked) {
  const li = document.createElement("li");
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = checked;
  cb.dataset.id = entry.id;

  const info = document.createElement("div");
  info.className = "link-info";

  const title = document.createElement("a");
  title.className = "link-title";
  title.textContent = entry.title || "(無題)";
  title.title = entry.url;
  title.href = "#";
  title.addEventListener("click", (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: entry.url });
  });

  const url = document.createElement("a");
  url.className = "link-url";
  url.textContent = entry.url;
  url.title = entry.url;
  url.href = "#";
  url.addEventListener("click", (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: entry.url });
  });

  const path = document.createElement("div");
  path.className = "link-path";
  path.textContent = entry.path || "";

  info.appendChild(title);
  info.appendChild(url);
  info.appendChild(path);

  const status = document.createElement("div");
  status.className = "link-status" + (entry.category === "needs_review" ? " review" : "");
  status.textContent = entry.status === -1
    ? entry.statusText
    : `${entry.status} ${entry.statusText}`;

  li.appendChild(cb);
  li.appendChild(info);
  li.appendChild(status);
  return li;
}

function toggleAll(listEl, checked) {
  listEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.checked = checked;
  });
}

function getSelectedIds(listEl) {
  return Array.from(listEl.querySelectorAll('input[type="checkbox"]:checked'))
    .map((cb) => cb.dataset.id);
}

function showSection(section) {
  startSection.style.display    = section === "start"    ? "block" : "none";
  progressSection.style.display = section === "progress" ? "block" : "none";
  resultsSection.style.display  = section === "results"  ? "block" : "none";
}

/* ── Render results ── */

function renderResults(dead, needsReview, totalChecked) {
  deadList.innerHTML = "";
  reviewList.innerHTML = "";

  if (dead.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-msg";
    empty.textContent = "デッドリンクはありませんでした 🎉";
    deadList.appendChild(empty);
    deadAction.style.display = "none";
  } else {
    deadAction.style.display = "";
    dead.forEach((entry) => {
      deadList.appendChild(buildListItem(entry, true));
    });
  }

  if (needsReview.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-msg";
    empty.textContent = "要確認リンクはありませんでした 👍";
    reviewList.appendChild(empty);
    reviewAction.style.display = "none";
  } else {
    reviewAction.style.display = "";
    needsReview.forEach((entry) => {
      reviewList.appendChild(buildListItem(entry, false));
    });
  }

  deadCount.textContent = dead.length;
  reviewCount.textContent = needsReview.length;

  const okCount = totalChecked - dead.length - needsReview.length;
  summaryEl.textContent =
    `チェック完了: 全${totalChecked}件 ─ OK: ${okCount}件 / デッド: ${dead.length}件 / 要確認: ${needsReview.length}件`;

  showSection("results");
}

/* ── Progress polling ── */

function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    const { linkCheckerProgress: p } = await chrome.storage.local.get("linkCheckerProgress");
    if (!p) return;

    if (p.state === "collecting") {
      showSection("progress");
      progressFill.style.width = "0%";
      progressText.textContent = "ブックマーク収集中…";
      progressDetail.textContent = "";
    }

    if (p.state === "running") {
      showSection("progress");
      const pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;
      progressFill.style.width = pct + "%";
      progressText.textContent = `${p.done} / ${p.total} チェック中… (${pct}%)`;
      progressDetail.textContent = p.currentTitle
        ? `📎 ${p.currentTitle}`
        : (p.currentUrl ? `🔗 ${p.currentUrl}` : "");
    }

    if (p.state === "done") {
      stopPolling();
      renderResults(p.dead || [], p.needsReview || [], p.totalChecked || 0);
    }

    if (p.state === "error") {
      stopPolling();
      showSection("progress");
      progressText.textContent = "エラー: " + (p.error || "不明なエラー");
      progressDetail.textContent = "";
    }

    if (p.state === "deleted") {
      stopPolling();
      const leftover = (p.deleteErrors || []).length;
      let text = `${p.deleted}件のブックマークを削除しました。`;
      if (leftover > 0) {
        text += ` ${leftover}件は削除できませんでした。`;
      }
      alert(text);
      startCheck();
    }
  }, 300);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

/* ── Start check ── */

function startCheck() {
  console.log("[popup] startCheck called");
  showSection("progress");
  progressFill.style.width = "0%";
  progressText.textContent = "ブックマーク収集中…";
  progressDetail.textContent = "";

  chrome.runtime.sendMessage({ type: "start_check" }, (res) => {
    console.log("[popup] sendMessage response:", res, "error:", chrome.runtime.lastError);
    if (chrome.runtime.lastError) {
      progressText.textContent = "エラー: " + chrome.runtime.lastError.message;
      return;
    }
    if (res && res.error === "already_running") {
      progressText.textContent = "チェック実行中です。しばらくお待ちください。";
    }
  });

  startPolling();
}

/* ── Event listeners ── */

btnStart.addEventListener("click", startCheck);
btnRerun.addEventListener("click", startCheck);

deadSelectAll.addEventListener("click",   () => toggleAll(deadList, true));
deadDeselectAll.addEventListener("click", () => toggleAll(deadList, false));

reviewSelectAll.addEventListener("click",   () => toggleAll(reviewList, true));
reviewDeselectAll.addEventListener("click", () => toggleAll(reviewList, false));

btnDelete.addEventListener("click", () => {
  const ids = getSelectedIds(deadList);
  if (ids.length === 0) {
    alert("削除するブックマークを選択してください。");
    return;
  }
  deleteSource = "dead";
  confirmCount.textContent = ids.length;
  confirmOverlay.classList.add("show");
});

btnDeleteReview.addEventListener("click", () => {
  const ids = getSelectedIds(reviewList);
  if (ids.length === 0) {
    alert("削除するブックマークを選択してください。");
    return;
  }
  deleteSource = "review";
  confirmCount.textContent = ids.length;
  confirmOverlay.classList.add("show");
});

confirmCancel.addEventListener("click", () => {
  confirmOverlay.classList.remove("show");
});

confirmOk.addEventListener("click", () => {
  confirmOverlay.classList.remove("show");
  const sourceList = deleteSource === "review" ? reviewList : deadList;
  const ids = getSelectedIds(sourceList);
  showSection("progress");
  progressText.textContent = "削除中…";
  progressDetail.textContent = "";
  progressFill.style.width = "100%";
  chrome.runtime.sendMessage({ type: "delete_bookmarks", ids });
  startPolling();
});

/* ── Init: show start section immediately, then check storage ── */
showSection("start");

(async () => {
  try {
    const { linkCheckerProgress: p } = await chrome.storage.local.get("linkCheckerProgress");
    if (p && (p.state === "running" || p.state === "collecting")) {
      startPolling();
      showSection("progress");
      progressText.textContent = "チェック実行中…";
      progressDetail.textContent = "";
    } else if (p && p.state === "done") {
      renderResults(p.dead || [], p.needsReview || [], p.totalChecked || 0);
    }
  } catch (e) {
    console.error("Init error:", e);
    showSection("start");
  }
})();
