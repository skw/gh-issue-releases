// Content script — injected on GitHub issue pages.
// Adds a "Releases" section to the issue sidebar.

(function () {
  "use strict";

  const SECTION_ID = "gh-issue-releases-section";

  // ---------------------------------------------------------------------------
  // Entry point
  // ---------------------------------------------------------------------------

  function init() {
    // Only run on issue pages (not PRs, not comment anchors, etc.)
    if (!isIssuePage()) return;

    injectSection();
  }

  function isIssuePage() {
    // Matches /:owner/:repo/issues/:number
    // Allow trailing slash, query params, and hash fragments.
    return /^\/[^/]+\/[^/]+\/issues\/\d+\/?(\?.*|#.*)?$/.test(
      location.pathname + location.search + location.hash
    );
  }

  // ---------------------------------------------------------------------------
  // SPA / Turbo navigation support
  // ---------------------------------------------------------------------------

  // GitHub uses Turbo (formerly pjax) for navigation.
  // Listen for the custom event that fires on each Turbo page load.
  document.addEventListener("turbo:load", () => {
    cleanup();
    // Clear cache on navigation so we fetch fresh data for new issues.
    cachedReleases = null;
    cachedIssueKey = null;
    init();
  });

  // Also observe DOM mutations in case the sidebar is rendered asynchronously
  // after the initial page load. Debounce to avoid rapid re-injection when
  // GitHub's React app re-renders the sidebar.
  let injecting = false;
  let observerTimer = null;
  // Cache the last fetched release data so re-injection after React
  // re-renders is instant (no "Loading…" flash).
  let cachedReleases = null;
  let cachedIssueKey = null;

  const observer = new MutationObserver(() => {
    if (injecting) return;
    if (!isIssuePage()) return;
    if (document.getElementById(SECTION_ID)) return;

    // Debounce: wait for DOM to settle before re-injecting.
    clearTimeout(observerTimer);
    observerTimer = setTimeout(() => {
      if (!document.getElementById(SECTION_ID)) {
        injectSection();
      }
    }, 300);
  });

  observer.observe(document.body, { childList: true, subtree: true });

  // Run immediately for the initial page load.
  init();

  // ---------------------------------------------------------------------------
  // Sidebar injection
  // ---------------------------------------------------------------------------

  function cleanup() {
    const existing = document.getElementById(SECTION_ID);
    if (existing) existing.remove();
  }

  function currentIssueKey() {
    return location.pathname.split("/").slice(1, 5).join("/");
  }

  function injectSection() {
    if (injecting) return;

    const sidebar = getSidebar();
    if (!sidebar) return;

    injecting = true;

    // Pause observer while we modify the DOM to prevent feedback loops.
    observer.disconnect();

    const issueKey = currentIssueKey();

    // If we already have cached data for this issue, render immediately
    // — no loading state, no flicker.
    if (cachedReleases !== null && cachedIssueKey === issueKey) {
      const section = buildReleasesSection(cachedReleases);
      insertIntoSidebar(sidebar, section);
      injecting = false;
      observer.observe(document.body, { childList: true, subtree: true });
      return;
    }

    const section = buildLoadingSection();
    insertIntoSidebar(sidebar, section);

    fetchReleaseInfo()
      .then((releases) => {
        cachedReleases = releases;
        cachedIssueKey = issueKey;
        // The loading section may have been removed by React already;
        // check if it's still in the DOM before replacing.
        if (section.isConnected) {
          section.replaceWith(buildReleasesSection(releases));
        } else if (!document.getElementById(SECTION_ID)) {
          // Re-inject with the cached data.
          const sb = getSidebar();
          if (sb) insertIntoSidebar(sb, buildReleasesSection(releases));
        }
      })
      .catch((err) => {
        if (section.isConnected) {
          section.replaceWith(buildErrorSection(err.message));
        }
      })
      .finally(() => {
        injecting = false;
        observer.observe(document.body, { childList: true, subtree: true });
      });
  }

  function getSidebar() {
    // GitHub's new issue view uses data-testid attributes on sidebar sections.
    // Find the sidebar container by locating a known section and going to its parent.
    const knownSection =
      document.querySelector("[data-testid='sidebar-development-section']") ||
      document.querySelector("[data-testid='sidebar-labels-section']") ||
      document.querySelector("[data-testid='sidebar-assignees-section']") ||
      document.querySelector("[data-testid^='sidebar-']");
    if (knownSection) return knownSection.parentElement;

    // Legacy selectors as fallback.
    return (
      document.querySelector(".Layout-sidebar") ||
      document.querySelector(".discussion-sidebar")
    );
  }

  function insertIntoSidebar(sidebar, section) {
    // Insert AFTER the React-managed sidebar content container so that
    // React re-renders of the container's children don't destroy our section.
    sidebar.after(section);
  }

  // findDevelopmentSection kept for potential future use (e.g. legacy pages).
  function findDevelopmentSection(sidebar) {
    // New GitHub UI uses data-testid for sidebar sections.
    const byTestId = sidebar.querySelector(
      "[data-testid='sidebar-development-section']"
    );
    if (byTestId) return byTestId;

    // Legacy fallback: search for a heading containing "Development".
    const headings = sidebar.querySelectorAll("h3");
    for (const el of headings) {
      if (/development/i.test(el.textContent)) {
        return (
          el.closest("[data-testid^='sidebar-']") ||
          el.closest(".discussion-sidebar-item") ||
          el
        );
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Section builders
  // ---------------------------------------------------------------------------

  function buildLoadingSection() {
    const section = document.createElement("div");
    section.id = SECTION_ID;
    section.className = "discussion-sidebar-item";
    section.innerHTML = `
      <div class="discussion-sidebar-heading text-bold">
        <svg class="octicon mr-1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2.5 7.775V2.75a.25.25 0 0 1 .25-.25h5.025a.25.25 0 0 1 .177.073l6.25 6.25a.25.25 0 0 1 0 .354l-5.025 5.025a.25.25 0 0 1-.354 0l-6.25-6.25a.25.25 0 0 1-.073-.177zm-1.5 0V2.75C1 1.784 1.784 1 2.75 1h5.025c.464 0 .91.184 1.238.513l6.25 6.25a1.75 1.75 0 0 1 0 2.474l-5.025 5.025a1.75 1.75 0 0 1-2.474 0l-6.25-6.25A1.75 1.75 0 0 1 1 7.775zM6 5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>
        </svg>
        Releases
      </div>
      <div class="gh-issue-releases-loading">
        <span class="color-fg-muted">Loading…</span>
      </div>
    `;
    return section;
  }

  function buildReleasesSection(releases) {
    const section = document.createElement("div");
    section.id = SECTION_ID;
    section.className = "discussion-sidebar-item";

    const header = `
      <div class="discussion-sidebar-heading text-bold">
        <svg class="octicon mr-1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2.5 7.775V2.75a.25.25 0 0 1 .25-.25h5.025a.25.25 0 0 1 .177.073l6.25 6.25a.25.25 0 0 1 0 .354l-5.025 5.025a.25.25 0 0 1-.354 0l-6.25-6.25a.25.25 0 0 1-.073-.177zm-1.5 0V2.75C1 1.784 1.784 1 2.75 1h5.025c.464 0 .91.184 1.238.513l6.25 6.25a1.75 1.75 0 0 1 0 2.474l-5.025 5.025a1.75 1.75 0 0 1-2.474 0l-6.25-6.25A1.75 1.75 0 0 1 1 7.775zM6 5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>
        </svg>
        Releases
      </div>
    `;

    if (releases.length === 0) {
      section.innerHTML = `
        ${header}
        <span class="color-fg-muted">No releases found</span>
      `;
    } else {
      const items = releases
        .map(
          (r) => `
          <div class="gh-issue-releases-item">
            <a href="${escapeAttr(r.url)}" class="Link--primary text-bold" target="_blank" rel="noopener noreferrer">
              ${escapeHtml(r.tagName)}
            </a>
            <span class="color-fg-muted gh-issue-releases-date">
              released ${relativeDate(r.publishedAt)}
            </span>
          </div>
        `
        )
        .join("");

      section.innerHTML = `${header}<div class="gh-issue-releases-list">${items}</div>`;
    }

    return section;
  }

  function buildErrorSection(message) {
    const section = document.createElement("div");
    section.id = SECTION_ID;
    section.className = "discussion-sidebar-item";
    section.innerHTML = `
      <div class="discussion-sidebar-heading text-bold">
        <svg class="octicon mr-1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2.5 7.775V2.75a.25.25 0 0 1 .25-.25h5.025a.25.25 0 0 1 .177.073l6.25 6.25a.25.25 0 0 1 0 .354l-5.025 5.025a.25.25 0 0 1-.354 0l-6.25-6.25a.25.25 0 0 1-.073-.177zm-1.5 0V2.75C1 1.784 1.784 1 2.75 1h5.025c.464 0 .91.184 1.238.513l6.25 6.25a1.75 1.75 0 0 1 0 2.474l-5.025 5.025a1.75 1.75 0 0 1-2.474 0l-6.25-6.25A1.75 1.75 0 0 1 1 7.775zM6 5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>
        </svg>
        Releases
      </div>
      <span class="color-fg-muted" title="${escapeAttr(message)}">Could not load releases</span>
    `;
    return section;
  }

  // ---------------------------------------------------------------------------
  // API call via background service worker
  // ---------------------------------------------------------------------------

  function fetchReleaseInfo() {
    const [, owner, repo, , issueNumber] = location.pathname.split("/");
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: "GET_RELEASE_INFO",
            payload: { owner, repo, issueNumber: parseInt(issueNumber, 10) },
          },
          (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else if (response && response.ok) {
              resolve(response.data);
            } else {
              reject(new Error((response && response.error) || "Unknown error"));
            }
          }
        );
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Utility helpers
  // ---------------------------------------------------------------------------

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeAttr(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function relativeDate(isoString) {
    const date = new Date(isoString);
    const diffMs = Date.now() - date.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays < 1) return "today";
    if (diffDays === 1) return "1 day ago";
    if (diffDays < 7) return `${diffDays} days ago`;
    if (diffDays < 14) return "1 week ago";
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;

    // For months and years, use calendar-aware differences instead of fixed day counts.
    const now = new Date();
    let years = now.getFullYear() - date.getFullYear();
    let months = now.getMonth() - date.getMonth();
    let days = now.getDate() - date.getDate();

    // If the current day-of-month is before the original day-of-month,
    // we haven't completed this month yet.
    if (days < 0) {
      months -= 1;
    }

    // Normalize negative months by borrowing from years.
    if (months < 0) {
      years -= 1;
      months += 12;
    }

    const totalMonths = years * 12 + months;

    if (totalMonths < 1) {
      // Fallback for dates between 30 days and just under 1 calendar month.
      return "1 month ago";
    }

    if (totalMonths < 12) {
      if (totalMonths === 1) return "1 month ago";
      return `${totalMonths} months ago`;
    }

    if (years <= 1) return "1 year ago";
    return `${years} years ago`;
  }
})();
