# gh-issue-releases 2

A Chrome extension that adds a **Releases** section to GitHub issue pages, showing which release(s) shipped the work in that issue.

## How it works

1. **Detects GitHub issue pages** — activates on URLs matching `github.com/:owner/:repo/issues/:number`.
2. **Finds linked PRs** — queries the GitHub API issue timeline for `closed` events and `cross-referenced` events, including any pull request that mentioned the issue (not just PRs that closed it).
3. **Finds releases** — fetches the repository's releases and checks whether each release's body mentions the PR number (`#123`).
4. **Renders a sidebar section** — injects a "Releases" section in the issue sidebar, styled to match GitHub's native Primer UI.

## Setup

### 1. Install the extension

1. Clone or download this repository.
2. Open **chrome://extensions** in Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the repository folder.

### 2. Create a GitHub Personal Access Token

You need a PAT so the extension can call the GitHub API without hitting the unauthenticated rate limit (60 req/hr).

1. Go to [GitHub → Settings → Personal access tokens → Tokens (classic)](https://github.com/settings/tokens/new).
2. Give it a name (e.g. `gh-issue-releases`).
3. Select the **`repo`** scope (or **`public_repo`** if you only need public repos).
4. Click **Generate token** and copy it.

### 3. Configure the extension

1. Click the extension icon in the Chrome toolbar (or go to **chrome://extensions** → the extension's **Details** → **Extension options**).
2. Paste your Personal Access Token and click **Save**.

## Usage

Navigate to any GitHub issue page, e.g. `https://github.com/owner/repo/issues/42`. The extension automatically adds a **Releases** section to the right sidebar showing all releases that contain the linked PR.

## File structure

```
gh-issue-releases/
├── manifest.json       # Manifest V3 extension manifest
├── content.js          # Content script — injects the sidebar section
├── background.js       # Service worker — handles GitHub API calls
├── options.html        # PAT configuration page
├── options.js          # Options page logic
├── styles.css          # Sidebar section styles
└── README.md
```

## Caching

Release data is cached in `chrome.storage.local` for 5 minutes per repo to minimise API calls. You can clear the cache from the extension options page.

## Limitations

- Requires a GitHub Personal Access Token (OAuth flow is out of scope).
- Issues closed without a linked PR will show "No releases found".
- GitHub Enterprise Server is not supported.
- Firefox is not supported (out of scope for this prototype).
