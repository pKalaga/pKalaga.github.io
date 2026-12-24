# Rewriting a Legacy Bash CI Step in Go with Entra ID OAuth and PR Gates

## A status-reporting script became release infrastructure

CI helpers often begin as small pieces of glue. They print a version, call an API, and exit. Over time, however, branch policies and release workflows begin to depend on them. At that point, a script that cannot distinguish configuration errors from transient failures becomes part of the release system's failure surface.

That was the central problem in [bitrise-azure-devops-status](https://github.com/pKalaga/bitrise-azure-devops-status). The original Bash step used `curl` to post a build result to Azure DevOps API v5.1. It worked for the common path, but four failure modes made it unsuitable as a status gate:

- A Personal Access Token (PAT) in a request URL could leak into logs or diagnostics.
- A user-owned PAT could expire or become invalid when the owner changed teams or left.
- A single HTTP 429 or 5xx response failed the status update.
- Pull-request builds did not produce PR-level checks that branch policies could use.

The rewrite moved the step to Go. That change introduced typed inputs, explicit authentication modes, tested HTTP behavior, and predictable errors without forcing every existing consumer to migrate authentication immediately.

## Define the contract before choosing an implementation

The step has one external responsibility: report the current Bitrise workflow state to the correct Azure DevOps commit and pull request.

```text
Bitrise inputs
  -> validate configuration
  -> resolve commit state
  -> detect authentication mode
  -> acquire Entra ID token or use PAT
  -> post commit status
  -> post PR status when BITRISE_PULL_REQUEST exists
```

The reliability contract is explicit:

- Reject invalid configuration before making a network call.
- Keep secrets out of request URLs and CI output.
- Retry transient 429 and 5xx responses.
- Return actionable errors for permanent failures.
- Preserve PAT compatibility while preferring service-principal authentication.
- Resolve `auto` and explicit configured states through one path.

## Use typed configuration as the trust boundary

The original script relied on environment values and shell behavior. A missing input could survive until `curl` failed several layers away from the actual problem.

The Go implementation uses Bitrise's official `stepconf` toolkit to:

- Validate required inputs before execution.
- Parse values into typed configuration.
- Mark credentials as secrets for automatic CI log masking.
- Fail at startup with a configuration-focused message instead of an HTTP side effect.

This makes configuration errors locally diagnosable. A build reports which input is invalid before the step attempts to contact Azure DevOps.

## Support service-principal OAuth without breaking PAT users

Changing authentication is a migration, not only a code change. The step therefore supports both modes and selects one deterministically.

If all of these inputs are present, it uses Microsoft Entra ID OAuth:

- `devops_client_id`
- `devops_client_secret`
- `devops_tenant_id`

It acquires a short-lived bearer token through the `client_credentials` flow. Unless all three inputs are present, the step falls back to PAT authentication through the `Authorization` header.

| Property | Legacy PAT | Entra ID service principal |
|---|---|---|
| Identity | User-owned | Application-owned |
| Token lifetime | 90-365 days, with manual rotation | Short-lived and acquired as needed |
| Azure DevOps access | User-scoped PAT permissions | Azure DevOps project roles assigned to the service principal |
| Offboarding impact | Tied to the owner account and token lifecycle | Independent of an individual engineer |

The selection rule is intentionally backward compatible: if all three OAuth inputs are absent, the step uses PAT authentication. A partial OAuth configuration does not activate OAuth, so operators should validate the complete secret set before migrating a workflow.

## Send statuses to the commit and the pull request

Commit status alone is insufficient for workflows whose merge policy reads checks associated with the pull request. When `BITRISE_PULL_REQUEST` is present, the step posts through Azure DevOps REST API v7.1 to:

1. The commit status endpoint.
2. The pull-request status endpoint.

The Bitrise workflow should publish `pending` near the start. A final `auto` step, marked `is_always_run: true`, reports success or failure after the build and test work:

```yaml
# Make the gate visible while the workflow is running.
- git::https://github.com/pKalaga/bitrise-azure-devops-status.git@master:
    inputs:
      - devops_commit_state: pending

# ... build and test steps ...

# Report the final result even when an earlier step failed.
- git::https://github.com/pKalaga/bitrise-azure-devops-status.git@master:
    is_always_run: true
    inputs:
      - devops_commit_state: auto
```

This pairing prevents a branch gate from depending only on the last moment of a workflow. Reviewers see the check in progress, and the final step is still eligible to publish a failure.

## Retry only failures that may be transient

A release-status client should not retry a bad credential. It should retry a temporarily saturated service.

The HTTP client retries **up to three times with exponential backoff** for:

- HTTP 429 rate-limit responses.
- HTTP 5xx server responses.

Permanent responses fail without repeated network traffic. The step maps common responses to operator-focused hints:

| Response | Likely cause | Next investigation |
|---|---|---|
| `401` | Invalid or expired credentials | Verify the PAT or service-principal configuration |
| `404` | Incorrect organization, project, or repository values | Verify Azure DevOps resource identifiers |
| `429` after retries | Service throttling or repeated contention | Inspect rate limits and retry timing |
| `5xx` after retries | Azure DevOps service failure | Check service health and workflow logs |

The distinction matters because retries can turn a transient failure into a successful status update, while actionable errors prevent permanent failures from consuming three identical network attempts.

## Test the authentication and failure boundaries

The rewrite includes **24 unit tests** covering:

- Authentication-mode detection.
- Commit-state resolution.
- HTTP response mocking.
- Retry paths for 429 and 5xx responses.

The tests replace live network dependencies with HTTP mocks, so the suite can verify request shape and retry policy without publishing real build statuses.

## Migration and rollback

Existing consumers can retain PAT authentication while service principals are introduced. A migration has three stages:

1. Create and authorize an Entra ID service principal in the target Azure DevOps project.
2. Add `devops_client_id`, `devops_client_secret`, and `devops_tenant_id` as Bitrise secrets.
3. Confirm the step reports both commit and pull-request statuses before configuring the new check as required.

Rollback is narrow: remove the OAuth inputs to return to PAT authentication, assuming the existing PAT remains valid. Keep branch-policy enforcement unchanged until the service-principal path is confirmed in a non-production or pilot workflow.

## The engineering result

The step is still a small CI integration, but its failure model is now explicit:

- Configuration is validated before network access.
- Credentials use masked inputs and `Authorization` headers.
- Workloads can move from user-owned PATs to service-principal OAuth.
- Transient network failures receive bounded retries.
- Permanent failures identify likely causes.
- Pull-request status updates can participate in branch merge gates.

The main lesson is not specific to Go. Once a CI script becomes a release gate, treat its inputs, authentication, retries, and tests as a production interface.
