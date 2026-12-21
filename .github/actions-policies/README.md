# Proposal automation event policies

These JSON files are the repository-level Actions event policies for the two privileged metadata workflows. GitHub blocks `pull_request_target` in public repositories by default. Committing these files does **not** apply the settings: an administrator must install or update the matching policies in **Settings → Actions → Policies**, or through the [Actions policies API](https://docs.github.com/en/rest/actions/policies).

Each policy targets one exact workflow path and allows all of that workflow's existing events. Other workflows keep their own protections. Do not replace these with a repository-wide event exception or grant a fork access to write tokens. Both metadata workflows check out the trusted default branch, read proposal content as data, and never run contributor code.

## Apply or update

First list the repository's policies, including inherited policies:

```sh
gh api 'repos/MatrAIx-ai/Personal-Agents-Last-Exam/actions/policies?has_parents=true&per_page=100'
```

For a missing policy, create it with its versioned JSON:

```sh
gh api --method POST repos/MatrAIx-ai/Personal-Agents-Last-Exam/actions/policies \
  --input .github/actions-policies/proposal-lifecycle.json
gh api --method POST repos/MatrAIx-ai/Personal-Agents-Last-Exam/actions/policies \
  --input .github/actions-policies/assign-proposal-reviewers.json
```

If a named policy already exists, review its current scope and use `PUT /repos/{owner}/{repo}/actions/policies/{policy_id}` with the corresponding JSON instead of creating duplicates. Read the policy back and compare `name`, `enforcement`, `conditions` and `rules`. These settings require repository administration access; the automation workflows do not receive administration credentials or change their own policies.

## Verify and recover

1. Trigger a real PR event using a maintenance/test PR. Verify that **both** metadata workflows create jobs and complete successfully. A successful `workflow_dispatch` does not prove that `pull_request_target` is allowed.
2. Run **Proposal lifecycle → Run workflow** on `main` with missing PR numbers, at most 50 per batch. A fresh proposal should receive a pending/action-required gate until a reviewer approves its plan; recovery must not turn a proposal into an accepted contribution.
3. Run reviewer assignment only when review ownership is actually missing. Existing requests, submitted reviews, and the owner exception must be preserved.
4. Check **Proposal automation health** and the proposal index. Old startup failures remain in history; a subsequent successful run of the same workflow and event establishes recovery.

`tests/test_actions_policies.py` checks that policy events match the YAML triggers and privileged workflows retain trusted checkout boundaries. The independent health workflow detects platform-level startup failures, which ordinary Python unit tests cannot reproduce. See [lifecycle recovery and monitoring](../../docs/review/proposal-lifecycle.md#recovery-and-health-checks).
