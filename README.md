# Mule Flow Viewer

Open a Mule 4 project's page on **Azure DevOps**, **GitHub**, **GitLab**, or **Bitbucket** (a file, a branch, or a pull request) and view its flows as Anypoint Studio draws them — directly in your browser.

Mule Flow Viewer runs locally in Chrome using the sign-in your browser already has (GitHub asks once for a read-only personal access token). No backend servers, no accounts, and no telemetry.

## Highlights

- **Visual Mule 4 Canvas:** Flows, sub-flows, scopes, routers, error handlers, resolved properties, and DataWeave scripts rendered with Studio icons.
- **Diff, Merge & History:** Visual commit, branch, and pull-request diffs (including fork PRs), element-level history & blame, side-by-side branch comparison, and interactive 3-way conflict resolution.
- **PR Impact & Checks:** Instant PR impact summary (affected endpoints, changed transforms, missing environment properties, MUnit coverage, dependency updates) plus static checks and RAML / OpenAPI vs. APIkit contract drift detection.
- **Trace & DataWeave Playground:** Step-by-step variable lifetime tracing across flows and shared libraries, plus local DataWeave execution with MUnit sample inputs via the optional local helper.
- **Safe Feature-Branch Authoring:** XML autocomplete, drag-and-drop connector scaffolding, MUnit test generation, and org-wide chores — pushed only to feature branches, never directly to `main`, `develop`, `qa`, `prod`, or `release` branches.

## Optional Local Helper

The browser extension works on its own for reading, diffing, checking, and pushing to supported cloud Git hosts. Installing the optional local helper (Python 3.8+, no admin rights required) enables:

- Running DataWeave scripts locally with the DataWeave CLI (`dw`)
- Opening and pushing from local clones on your machine (including self-hosted Git servers)
- Asking locally installed Gemini CLI, Antigravity, Claude Code, Codex, Copilot, or OpenCode assistants about the project

### Install or Update the Helper

**macOS / Linux:**

```sh
curl -fsSL https://github.com/mak140430/mule-flow-viewer/releases/download/v0.2.6/install-helper.py | python3 -
```

**Windows (PowerShell):**

```powershell
irm https://github.com/mak140430/mule-flow-viewer/releases/download/v0.2.6/install-helper.py | py -
```

The installer downloads the version-matched helper archive from [Releases](https://github.com/mak140430/mule-flow-viewer/releases), verifies its SHA-256 checksum, and registers the native messaging host for your user account only.

To uninstall:

```sh
python3 ~/.mule-flow-viewer/helper/install.py --uninstall
```

## Privacy & Support

- **Privacy Policy:** [store/privacy-policy.md](store/privacy-policy.md)
- **Bug Reports & Questions:** [GitHub Issues](https://github.com/mak140430/mule-flow-viewer/issues)

## License

Copyright (c) 2026 Mago Karaev. All rights reserved. See [LICENSE](LICENSE).
