# Contributing

Open a pull request against `main` and fill in the template.

## Merging

Merges to `main` need one approving review. The Claude review approves a pull
request when it finds no issues on the latest commit, and a new push dismisses
that approval. Repository admins can bypass the rule when needed, and GitHub
records each bypass in the ruleset's rule insights.

Dependabot pull requests use the same Claude review and optional approval flow.
Add `ANTHROPIC_API_KEY` as a Dependabot secret as well
(Settings -> Secrets and variables -> Dependabot).
If that secret is missing, the workflow succeeds with the existing skipped summary
and does not review or approve the pull request.
Set the repository variable `CLAUDE_REVIEW_SKIP_DEPENDABOT=true` to restore the
previous Dependabot skip and summary, even when the secret is present.
