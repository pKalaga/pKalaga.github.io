# Rewriting a Legacy Bash CI Step in Go with Entra ID OAuth & PR Gates

CI glue scripts often start as 30 lines of Bash and quietly become critical release infrastructure. While working on [bitrise-azure-devops-status](https://github.com/pKalaga/bitrise-azure-devops-status), replacing a legacy Bash step with a Go implementation surfaced several high-leverage reliability and security improvements.

## Why Bash Stopped Scaling Here

The original script posted build results to Azure DevOps using `curl` and an older API version (v5.1). In practice, that created four real operational risks:

- **Credential exposure:** embedding a Personal Access Token (PAT) in request URLs makes accidental log leakage easy.
- **Person-tied secrets:** PATs expire every 90–365 days and break silently if an engineer changes teams or leaves.
- **No transient failure handling:** a single HTTP 429 or 5xx response failed status reporting with opaque output.
- **Commit-only visibility:** pull-request builds didn't post PR-level status checks suitable for branch merge gates.

## Key Engineering Decisions

### 1. Move to Typed Config & Secret Masking (`stepconf`)
Using Go with the official Bitrise `stepconf` toolkit gave strict input validation upfront and automatic credential masking in CI logs—eliminating an entire class of misconfiguration and secret-leak bugs.

### 2. Support Entra ID OAuth Service Principals Alongside Legacy PATs
Instead of forcing a breaking migration, the step auto-detects credentials: if `devops_client_id`, `devops_client_secret`, and `devops_tenant_id` are provided, it acquires a short-lived Bearer token from Microsoft Entra ID via the `client_credentials` flow; otherwise it falls back to PAT auth over `Authorization` headers.

| Dimension | Legacy PAT | Entra ID Service Principal (OAuth) |
|---|---|---|
| Tied to an individual | Yes | No |
| Token lifetime | 90–365 days (manual rotation) | Short-lived, auto-refreshed |
| Role scoping | Coarse user-scoped PAT | Fine-grained Azure DevOps project roles |

### 3. First-Class Pull Request Status Gates
When `BITRISE_PULL_REQUEST` is present, the step posts status to **both** the commit and the pull request using Azure DevOps REST API v7.1. Pairing a `pending` step at workflow start with an `is_always_run: true` final `auto` step ensures reviewers immediately see an in-progress PR gate before merge.

```yaml
# Set pending immediately so PR reviewers see the check running
- git::https://github.com/pKalaga/bitrise-azure-devops-status.git@master:
    inputs:
      - devops_commit_state: pending

# ... build and test steps ...

# Always report final pass/fail status to enforce the branch policy gate
- git::https://github.com/pKalaga/bitrise-azure-devops-status.git@master:
    is_always_run: true
    inputs:
      - devops_commit_state: auto
```

### 4. Retries, Actionable Errors & Unit Tests
Network calls wrap a retryable HTTP client (up to 3 retries with exponential backoff on `429` and `5xx`), return error hints pointing to likely root causes (`401` → credentials, `404` → org/project/repo config), and are verified by **24 unit tests** covering auth detection, state resolution, HTTP mocking, and retry paths.

> Takeaway: Treating CI/CD steps with the same engineering bar as production services—types, short-lived OAuth, retries, and unit tests—pays back every time a build hits an edge case.
