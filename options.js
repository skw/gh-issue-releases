// Options page logic — save/load the GitHub PAT and manage the cache.

(function () {
  "use strict";

  const form = document.getElementById("options-form");
  const patInput = document.getElementById("pat-input");
  const toggleBtn = document.getElementById("toggle-visibility");
  const statusMsg = document.getElementById("status-msg");
  const clearCacheBtn = document.getElementById("clear-cache-btn");
  const cacheStatusMsg = document.getElementById("cache-status-msg");

  // ---------------------------------------------------------------------------
  // Load saved PAT on page open
  // ---------------------------------------------------------------------------

  chrome.storage.local.get("githubPat", ({ githubPat }) => {
    if (githubPat) {
      patInput.value = githubPat;
    }
  });

  // ---------------------------------------------------------------------------
  // Save PAT
  // ---------------------------------------------------------------------------

  form.addEventListener("submit", (e) => {
    e.preventDefault();

    const pat = patInput.value.trim();

    chrome.storage.local.set({ githubPat: pat }, () => {
      if (chrome.runtime.lastError) {
        showStatus(statusMsg, "Error saving token.", "error");
      } else {
        showStatus(statusMsg, pat ? "Token saved!" : "Token cleared.", "success");
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Toggle PAT visibility
  // ---------------------------------------------------------------------------

  toggleBtn.addEventListener("click", () => {
    if (patInput.type === "password") {
      patInput.type = "text";
      toggleBtn.textContent = "Hide token";
    } else {
      patInput.type = "password";
      toggleBtn.textContent = "Show token";
    }
  });

  // ---------------------------------------------------------------------------
  // Clear release cache
  // ---------------------------------------------------------------------------

  clearCacheBtn.addEventListener("click", () => {
    chrome.storage.local.get(null, (items) => {
      const releaseKeys = Object.keys(items).filter((k) =>
        k.startsWith("releases:")
      );

      if (releaseKeys.length === 0) {
        showStatus(cacheStatusMsg, "Cache is already empty.", "success");
        return;
      }

      chrome.storage.local.remove(releaseKeys, () => {
        if (chrome.runtime.lastError) {
          showStatus(cacheStatusMsg, "Error clearing cache.", "error");
        } else {
          showStatus(
            cacheStatusMsg,
            `Cleared ${releaseKeys.length} cached repo(s).`,
            "success"
          );
        }
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const statusTimeouts = new WeakMap();

  function showStatus(el, message, type) {
    el.textContent = message;
    el.className = type; // "success" or "error"

    const prev = statusTimeouts.get(el);
    if (prev) clearTimeout(prev);

    statusTimeouts.set(
      el,
      setTimeout(() => {
        el.textContent = "";
        el.className = "";
        statusTimeouts.delete(el);
      }, 4000)
    );
  }
})();
