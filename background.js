// Service worker — handles GitHub API calls from the content script.
// Running API requests here avoids CORS issues and keeps the PAT out of
// page context.

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "GET_RELEASE_INFO") {
    handleGetReleaseInfo(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // keep channel open for async response
  }
});

// ---------------------------------------------------------------------------
// Core logic
// ---------------------------------------------------------------------------

/**
 * Main entry point called from the content script.
 * @param {{ owner: string, repo: string, issueNumber: number }} payload
 * @returns {Promise<Array<{ tagName: string, name: string, url: string, publishedAt: string }>>}
 */
async function handleGetReleaseInfo({ owner, repo, issueNumber }) {
  const pat = await getStoredPat();

  // 1. Find PRs that closed this issue.
  const closingPRs = await getClosingPRs(owner, repo, issueNumber, pat);
  if (closingPRs.length === 0) {
    return [];
  }

  // 2. Get releases (with caching).
  const releases = await getCachedReleases(owner, repo, pat);
  if (releases.length === 0) {
    return [];
  }

  // 3. Match: find releases that reference any of the closing PRs.
  const prNumbers = new Set(closingPRs.map((pr) => pr.number));
  const mergeSHAs = new Set(
    closingPRs.map((pr) => pr.merge_commit_sha).filter(Boolean)
  );

  const matched = [];
  for (const release of releases) {
    if (releaseReferencesPR(release, prNumbers, mergeSHAs)) {
      matched.push({
        tagName: release.tag_name,
        name: release.name || release.tag_name,
        url: release.html_url,
        publishedAt: release.published_at,
      });
    }
  }

  // Return in chronological order (oldest first).
  matched.sort((a, b) => new Date(a.publishedAt) - new Date(b.publishedAt));
  return matched;
}

// ---------------------------------------------------------------------------
// GitHub API helpers
// ---------------------------------------------------------------------------

async function getStoredPat() {
  return new Promise((resolve) => {
    chrome.storage.sync.get("githubPat", ({ githubPat }) => {
      resolve(githubPat || "");
    });
  });
}

function buildHeaders(pat) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (pat) {
    headers["Authorization"] = `Bearer ${pat}`;
  }
  return headers;
}

/**
 * Fetch all pages of a GitHub API endpoint (up to 10 pages).
 */
async function fetchAllPages(url, pat) {
  const results = [];
  let nextUrl = url;
  let page = 0;

  while (nextUrl && page < 10) {
    const res = await fetch(nextUrl, { headers: buildHeaders(pat) });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API error ${res.status}: ${text}`);
    }
    const data = await res.json();
    if (Array.isArray(data)) {
      results.push(...data);
    }
    nextUrl = getNextPageUrl(res.headers.get("Link"));
    page++;
  }

  return results;
}

function getNextPageUrl(linkHeader) {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
  return match ? match[1] : null;
}

/**
 * Find all PRs that closed the given issue.
 * Uses the issue timeline endpoint and looks for:
 *   - `closed` events where source is a PR
 *   - `cross-referenced` events from PRs with `will_close_issue: true`
 */
async function getClosingPRs(owner, repo, issueNumber, pat) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}/timeline?per_page=100`;
  let events;
  try {
    events = await fetchAllPages(url, pat);
  } catch (err) {
    console.warn("[gh-issue-releases] Failed to fetch timeline:", err.message);
    return [];
  }

  const prs = new Map(); // keyed by PR number to deduplicate

  for (const event of events) {
    if (
      event.event === "closed" &&
      event.source?.type === "pull_request" &&
      event.source.issue
    ) {
      const pr = event.source.issue;
      if (!prs.has(pr.number)) {
        prs.set(pr.number, {
          number: pr.number,
          merge_commit_sha: pr.pull_request?.merged_at
            ? await getMergeCommitSHA(owner, repo, pr.number, pat)
            : null,
        });
      }
    } else if (event.event === "cross-referenced" && event.source?.issue) {
      const src = event.source.issue;
      if (
        src.pull_request &&
        event.source.repository?.full_name === `${owner}/${repo}`
      ) {
        if (!prs.has(src.number)) {
          prs.set(src.number, {
            number: src.number,
            merge_commit_sha: src.pull_request?.merged_at
              ? await getMergeCommitSHA(owner, repo, src.number, pat)
              : null,
          });
        }
      }
    }
  }

  return Array.from(prs.values());
}

async function getMergeCommitSHA(owner, repo, prNumber, pat) {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}`,
      { headers: buildHeaders(pat) }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data.merge_commit_sha || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Release caching
// ---------------------------------------------------------------------------

async function getCachedReleases(owner, repo, pat) {
  const cacheKey = `releases:${owner}/${repo}`;
  const cached = await new Promise((resolve) => {
    chrome.storage.local.get(cacheKey, (items) => resolve(items[cacheKey]));
  });

  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.releases;
  }

  let releases;
  try {
    releases = await fetchAllPages(
      `https://api.github.com/repos/${owner}/${repo}/releases?per_page=100`,
      pat
    );
  } catch (err) {
    console.warn("[gh-issue-releases] Failed to fetch releases:", err.message);
    // Return stale cache if available rather than nothing.
    return cached ? cached.releases : [];
  }

  await new Promise((resolve) => {
    chrome.storage.local.set(
      { [cacheKey]: { releases, fetchedAt: Date.now() } },
      resolve
    );
  });

  return releases;
}

// ---------------------------------------------------------------------------
// PR ↔ Release matching
// ---------------------------------------------------------------------------

/**
 * Returns true if the release body mentions any of the PR numbers,
 * or if the release's target commit SHA is one of the merge SHAs.
 */
function releaseReferencesPR(release, prNumbers, mergeSHAs) {
  // Check target commitish / SHA match.
  if (release.target_commitish && mergeSHAs.has(release.target_commitish)) {
    return true;
  }

  // Parse the release body for "#<number>" references.
  const body = release.body || "";
  const prRefs = body.match(/#(\d+)/g);
  if (prRefs) {
    for (const ref of prRefs) {
      const num = parseInt(ref.slice(1), 10);
      if (prNumbers.has(num)) {
        return true;
      }
    }
  }

  return false;
}
