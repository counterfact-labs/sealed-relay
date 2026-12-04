import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const workflowPath = new URL("./claude-code-review.yml", import.meta.url);

test("Claude review handles pull requests marked ready for review", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const events = workflow.match(/^ {4}types: \[([^\]\r\n]+)\][ \t]*$/m)?.[1];
  assert.ok(events, "The pull_request trigger must specify event types");
  assert.ok(events.split(/,\s*/).includes("ready_for_review"),
    "Review a draft PR when it is marked ready without requiring another push");
});

test("Claude review grants only contents read and pull requests write", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const permissions = workflow.match(/^permissions:[ \t]*\r?\n((?: {2}[^\r\n]*(?:\r?\n|$))*)/m)?.[1];
  assert.equal(permissions, "  contents: read\n  pull-requests: write\n",
    "Restrict the workflow token to the exact required permissions");
  assert.equal([...workflow.matchAll(/^[ \t]*permissions:/gm)].length, 1,
    "Jobs must not override the workflow permissions");
});

test("Claude review uses the workflow GitHub token instead of an app token", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const inputs = workflow.match(/^ {8}uses: anthropics\/claude-code-action@[^\r\n]+\r?\n {8}with:\r?\n((?: {10}[^\r\n]*(?:\r?\n|$))*)/m)?.[1];
  assert.ok(inputs, "The Claude action must have inputs");
  assert.match(inputs, /^ {10}github_token: \$\{\{ secrets\.GITHUB_TOKEN \}\}[ \t]*$/m,
    "Use the permission-scoped GITHUB_TOKEN and skip the OIDC app-token exchange");
});

test("Every Claude review checkout disables persisted credentials", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const checkouts = [...workflow.matchAll(/^ {8}uses: actions\/checkout@[^\r\n]+\r?\n {8}with:\r?\n((?: {10}[^\r\n]*(?:\r?\n|$))*)/gm)];
  assert.equal(checkouts.length, 2, "Check both the PR and plugin checkouts");
  for (const [, inputs] of checkouts) {
    assert.match(inputs, /^ {10}persist-credentials: false[ \t]*$/m,
      "Each checkout must disable persisted credentials");
  }
});

for (const [label, guard] of [
  ["fork pull requests", "github.event.pull_request.head.repo.full_name == github.repository"],
  ["paid runs without repository opt-in", "vars.CLAUDE_REVIEW_ENABLED == 'true'"],
  ["draft pull requests", "github.event.pull_request.draft == false"],
  ["Dependabot pull requests", "github.event.pull_request.user.login != 'dependabot[bot]'"],
]) {
  test(`Every Claude review job has a job-level guard against ${label}`, async () => {
    const workflow = await readFile(workflowPath, "utf8");
    const jobsSection = workflow.match(/^jobs:[ \t]*\r?\n([\s\S]*)$/m)?.[1];
    assert.ok(jobsSection, "The workflow must define jobs");
    const jobs = [...jobsSection.matchAll(/^ {2}([\w-]+):[ \t]*\r?\n((?: {4}[^\r\n]*(?:\r?\n|$)|[ \t]*\r?\n)*)/gm)];
    assert.ok(jobs.length > 0, "The workflow must define at least one job");
    for (const [, name, body] of jobs) {
      const condition = body.match(/^ {4}if:[ \t]+(.+)$/m)?.[1]?.trim();
      assert.ok(condition, `${name} must have a job-level if condition`);
      // Require an unconditional conjunction; ORs could bypass a guard.
      assert.doesNotMatch(condition, /\|\||[()]/, `${name} must not bypass its guards`);
      assert.ok(condition.split(/\s*&&\s*/).includes(guard), `${name} must require ${guard}`);
    }
  });
}

test("Claude review skips Dependabot by author and preserves all existing guards", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const job = workflow.match(/^ {2}review:\r?\n((?: {4}[^\r\n]*(?:\r?\n|$)|[ \t]*\r?\n)*)/m)?.[1];
  const condition = job?.match(/^ {4}if: (.+)$/m)?.[1];
  assert.ok(condition, "review must have a job-level condition");
  for (const [author, allowed] of [["dependabot[bot]", false], ["contributor", true], ["renovate[bot]", true]] as const) {
    for (const actor of ["dependabot[bot]", "maintainer"]) {
      for (const triggering_actor of ["dependabot[bot]", "maintainer"]) {
        for (const enabled of ["true", "false", ""]) {
          for (const sameRepo of [true, false]) {
            for (const draft of [true, false]) {
              const github = { actor, triggering_actor, repository: "fictional/repo", event: { pull_request: {
                user: { login: author }, draft, head: { repo: { full_name: sameRepo ? "fictional/repo" : "contributor/fork" } },
              } } };
              const actual = runInNewContext(condition, { github, vars: { CLAUDE_REVIEW_ENABLED: enabled } });
              assert.equal(actual, allowed && enabled === "true" && sameRepo && !draft,
                JSON.stringify({ author, actor, triggering_actor, enabled, sameRepo, draft }));
            }
          }
        }
      }
    }
  }
});

test("Claude review never uses pull_request_target", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  assert.doesNotMatch(workflow, /\bpull_request_target\b/);
});

for (const action of ["actions/checkout", "anthropics/claude-code-action"]) {
  test(`Claude review pins ${action} to a full commit SHA`, async () => {
    const workflow = await readFile(workflowPath, "utf8");
    const references = [...workflow.matchAll(/^[ \t]*(?:-[ \t]+)?uses:[ \t]+([^\s#]+)[ \t]*(?:#[^\r\n]*)?$/gm)]
      .map(match => match[1]).filter(reference => reference.startsWith(`${action}@`));
    assert.ok(references.length > 0, `The workflow must use ${action}`);
    for (const reference of references) {
      const sha = reference.slice(action.length + 1);
      assert.match(sha, /^[a-f0-9]{40}$/i, `${action} must use a full 40-character SHA`);
      if (action === "anthropics/claude-code-action") {
        // Bumping the Claude action needs a deliberate review; update this SHA together with the workflow.
        assert.equal(sha, "4d75e5f390ee76b2e09c1980ecc99ff3a2e088c8");
      }
    }
  });
}

test("Claude review passes --max-turns 20", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const args = workflow.match(/^[ \t]+claude_args:[ \t]+"([^"\r\n]+)"[ \t]*$/m)?.[1];
  assert.ok(args, "The action must pass Claude CLI arguments");
  const caps = [...args.matchAll(/(?:^|\s)--max-turns(?:\s+|=)(\S+)/g)].map(match => match[1]);
  assert.deepEqual(caps, ["20"], "Pass the 20-turn cap exactly once so a later flag cannot override it");
});

test("Claude review loads only the plugin checkout pinned to the reviewed commit", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const checkoutSteps = [...workflow.matchAll(/^ {8}uses: actions\/checkout@[^\r\n]+\r?\n {8}with:\r?\n((?: {10}[^\r\n]*(?:\r?\n|$))*)/gm)];
  const pluginCheckouts = checkoutSteps.filter(([, inputs]) => /^ {10}repository: anthropics\/claude-code[ \t]*$/m.test(inputs));
  assert.equal(pluginCheckouts.length, 1, "Check out the upstream plugin exactly once");
  const inputs = pluginCheckouts[0][1];
  // Bumping the plugin needs a deliberate review; update this SHA together with the workflow.
  const ref = inputs.match(/^ {10}ref: ([a-f0-9]{40})[ \t]*$/m)?.[1];
  assert.equal(ref, "db8834ba1d72e9a26fba30ac85f3bc4316bb0689",
    "Pin plugin source to the reviewed commit");
  assert.match(inputs, /^ {10}path: \.claude-review-plugin[ \t]*$/m);
  assert.match(inputs, /^ {10}sparse-checkout: plugins\/code-review[ \t]*$/m);
  assert.match(inputs, /^ {10}persist-credentials: false[ \t]*$/m);
  assert.doesNotMatch(workflow, /^[ \t]+(?:plugin_marketplaces|plugins):/m,
    "Do not install a second plugin from a mutable marketplace");
  assert.match(workflow, /--plugin-dir \.\/\.claude-review-plugin\/plugins\/code-review"/);
});

test("Claude review uses PR concurrency and cancels superseded runs", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  assert.match(workflow, /^ {2}group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event\.pull_request\.number \}\}[ \t]*$/m);
  assert.match(workflow, /^ {2}cancel-in-progress: true[ \t]*$/m);
});

test("Claude review requests comments explicitly from the pinned plugin", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  assert.match(workflow, /^ {10}prompt: \|\n {12}\/code-review:code-review \$\{\{ github\.repository \}\}\/pull\/\$\{\{ github\.event\.pull_request\.number \}\} --comment[ \t]*$/m);
});

test("Workflow guards verify the published source checksums", async () => {
  const workflow = await readFile(new URL("./workflow-guards.yml", import.meta.url), "utf8");
  assert.match(workflow, /^ {8}run: sha256sum --strict -c SHA256SUMS[ \t]*$/m,
    "Fail CI when a published source checksum is stale");
});
