import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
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
  assert.equal([...workflow.matchAll(/^[ \t]*permissions:/gm)].length, 2,
    "Only the Dependabot summary job narrows the workflow permissions");
  assert.match(workflow, /^ {2}dependabot-summary:\n[\s\S]*?^ {4}permissions:\n {6}pull-requests: write$/m);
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
    for (const [, name, body] of jobs.filter(([, name]) => name === "review")) {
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
  const args = workflow.match(/^[ \t]+claude_args:[ \t]+(["'])([^\r\n]+)\1[ \t]*$/m)?.[2];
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
  assert.match(workflow, /--plugin-dir \.\/\.claude-review-plugin\/plugins\/code-review(?=\s|["'])/);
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


function jobBody(workflow: string, name: string): string {
  const jobs = workflow.matchAll(/^  ([\w-]+):\n((?:    [^\n]*(?:\n|$)|[ \t]*\n)*)/gm);
  const body = [...jobs].find(([, jobName]) => jobName === name)?.[2];
  assert.ok(body, `${name} job must exist`);
  return body;
}

function scriptFor(workflow: string, name: string): string {
  const step = workflow.split(`      - name: ${name}\n`)[1]?.split(/\n      - name: /)[0];
  assert.ok(step, `${name} step must exist`);
  assert.match(step, /uses: actions\/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd/);
  if (/^          script: \*review-summary$/m.test(step)) return scriptFor(workflow, "Publish review summary");
  const script = step.match(/^          script: (?:&review-summary )?\|\n((?:            [^\n]*(?:\n|$)|[ \t]*\n)*)/m)?.[1];
  assert.ok(script, `${name} must use a trusted inline script`);
  return script.replace(/^ {12}/gm, "");
}

const marker = "<!-- counterfact-review-summary -->";
const sha = "abc123456789012345678901234567890123456789";
const bot = { login: "github-actions[bot]", type: "Bot" };

async function executeSummary(options: {
  verdict?: unknown; outcome?: string; changed?: string; comments?: any[]; inline?: any[];
  previous?: number[]; dependabot?: boolean; failInline?: boolean; failPublish?: boolean; stale?: boolean;
  staleBeforeWrite?: boolean; rawVerdict?: string;
} = {}) {
  const workflow = await readFile(workflowPath, "utf8");
  const directory = await mkdtemp(join(tmpdir(), "claude-summary-"));
  const path = join(directory, "verdict.json");
  const changes: any[] = [];
  const pages: string[] = [];
  let headReads = 0;
  if (options.verdict !== undefined) await writeFile(path, JSON.stringify(options.verdict));
  if (options.rawVerdict !== undefined) await writeFile(path, options.rawVerdict);
  const issues = {
    listComments: "list-comments",
    async createComment(input: any) { if (options.failPublish) throw new Error("publish failed"); changes.push({ create: input }); },
    async updateComment(input: any) { changes.push({ update: input }); },
    async deleteComment(input: any) { changes.push({ delete: input }); },
  };
  const github = {
    rest: { issues, pulls: {
      listReviewComments: "list-inline",
      async get() { headReads++; return { data: { head: { sha: options.stale || (options.staleBeforeWrite && headReads > 1) ? "newer-sha" : sha } } }; },
    } },
    async paginate(route: string, input: any) {
      assert.equal(input.per_page, 100);
      assert.equal(input.issue_number ?? input.pull_number, 7);
      pages.push(route);
      if (route === "list-comments") return options.comments ?? [];
      if (route === "list-inline") {
        if (options.failInline) throw new Error("inline unavailable");
        return options.inline ?? [];
      }
      throw new Error(`unexpected route ${route}`);
    },
  };
  try {
    const script = scriptFor(workflow, options.dependabot ? "Summarize Dependabot skip" : "Publish review summary");
    await runInNewContext(`(async () => {${script}\n})()`, {
      github, context: { repo: { owner: "fictional", repo: "repo" }, issue: { number: 7 }, payload: { pull_request: { number: 7, head: { sha } } } },
      require: createRequire(import.meta.url),
      process: { env: {
        REVIEW_VERDICT_PATH: path, REVIEW_OUTCOME: options.outcome ?? "success",
        REVIEW_SKIP_REASON: options.dependabot ? "dependabot" : "",
        WORKFLOW_CHANGED: options.changed ?? "false", INLINE_COMMENT_IDS: JSON.stringify(options.previous ?? []),
      } },
      core: { warning() {} },
    });
    return { changes, pages };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("Review initializes skipped before running Claude and requires an explicit verdict after actual review", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const prepare = scriptFor(workflow, "Prepare review summary");
  assert.ok(workflow.indexOf("- name: Prepare review summary") < workflow.indexOf("- name: Claude code review"));
  const directory = await mkdtemp(join(tmpdir(), "claude-prepare-"));
  const path = join(directory, "verdict.json");
  const outputs: Record<string, string> = {};
  try {
    for (const [file, changed] of [
      [{ filename: ".github/workflows/claude-code-review.yml" }, true],
      [{ filename: "renamed.yml", previous_filename: ".github/workflows/claude-code-review.yml" }, true],
      [{ filename: ".github/workflows/other.yml" }, false],
      [{ filename: "source/relay.ts" }, false],
    ] as const) {
      await runInNewContext(`(async () => {${prepare}\n})()`, {
        require: createRequire(import.meta.url), process: { env: { REVIEW_VERDICT_PATH: path } },
        context: { repo: { owner: "fictional", repo: "repo" }, issue: { number: 7 }, payload: { pull_request: { number: 7, head: { sha } } } },
        core: { setOutput(name: string, value: string) { outputs[name] = value; } },
        github: { rest: { pulls: { listFiles: "files", listReviewComments: "inline" } },
          async paginate(route: string) { return route === "files" ? [file] : [{ id: 42 }]; } },
      });
      assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { verdict: "skipped", headSha: sha });
      assert.equal(String(outputs["workflow-changed"]), String(changed));
      assert.deepEqual(JSON.parse(outputs["inline-comment-ids"]), [42]);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
  assert.match(workflow, /earlier Claude comments/i);
  assert.match(workflow, /after actually reviewing/i);
  assert.match(workflow, /clean[\s\S]*issues[\s\S]*skipped/);
  assert.match(workflow, /Do not post a top-level (?:summary|comment)/);
  assert.match(workflow, /name: Publish review summary\n {8}if: always\(\)/);
  assert.match(workflow, /name: Claude code review\n {8}id: review\n {8}if: steps\.prepare\.outputs\.workflow-changed != 'true'/);
});

test("Dependabot summary has no model, checkout, or secrets and preserves opt-in and repository guards", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const job = jobBody(workflow, "dependabot-summary");
  const condition = job.match(/^    if: (.+)$/m)?.[1];
  assert.ok(condition);
  for (const author of ["dependabot[bot]", "contributor"]) {
    for (const enabled of ["true", "false"]) for (const sameRepo of [true, false]) for (const draft of [true, false]) {
      const github = { repository: "fictional/repo", event: { pull_request: { user: { login: author }, draft, head: { repo: { full_name: sameRepo ? "fictional/repo" : "fork/repo" } } } } };
      assert.equal(runInNewContext(condition, { github, vars: { CLAUDE_REVIEW_ENABLED: enabled } }),
        author === "dependabot[bot]" && enabled === "true" && sameRepo && !draft);
    }
  }
  assert.doesNotMatch(job, /secrets\.(?!GITHUB_TOKEN)|checkout@|claude-code-action@|run:/);
  assert.match(job, /^    permissions:\n      pull-requests: write$/m);
});

for (const [verdict, sentence] of [
  ["clean", "Claude review: no issues found in abc1234."],
  ["issues", "Claude review: issues found in abc1234. 0 inline findings posted. See the inline comments."],
  ["skipped", "Claude review: skipped for abc1234 because the review did not complete."],
] as const) {
  test(`Summary publishes the explicit ${verdict} verdict`, async () => {
    const { changes } = await executeSummary({ verdict: { verdict, headSha: sha } });
    assert.equal(changes.length, 1);
    assert.equal(changes[0].create.body, `${marker}\n${sentence}`);
  });
}

test("Summary counts only new bot inline findings for this commit", async () => {
  const inline = [
    { id: 1, user: bot, commit_id: sha },
    { id: 2, user: bot, commit_id: sha }, { id: 3, user: bot, commit_id: sha }, { id: 4, user: bot, commit_id: sha },
    { id: 5, user: bot, commit_id: "old-sha" }, { id: 6, user: { login: "person", type: "User" }, commit_id: sha },
  ];
  const { changes, pages } = await executeSummary({ verdict: { verdict: "issues", headSha: sha }, previous: [1], inline });
  assert.equal(changes[0].create.body, `${marker}\nClaude review: issues found in abc1234. 3 inline findings posted. See the inline comments.`);
  assert.ok(pages.includes("list-inline"));
});

test("Summary updates the paginated bot marker and removes duplicate bot summaries without touching other comments", async () => {
  const comments = [
    ...Array.from({ length: 100 }, (_, id) => ({ id, user: bot, body: "unrelated" })),
    { id: 101, user: { login: "person", type: "User" }, body: marker },
    { id: 102, user: { login: "other[bot]", type: "Bot" }, body: marker },
    { id: 103, user: bot, body: `${marker}\nold result` },
    { id: 104, user: bot, body: `${marker}\nduplicate` },
  ];
  const { changes, pages } = await executeSummary({ verdict: { verdict: "clean", headSha: sha }, comments });
  assert.deepEqual(changes.map(change => change.update?.comment_id ?? change.delete?.comment_id), [103, 104]);
  assert.equal(changes[0].update.body, `${marker}\nClaude review: no issues found in abc1234.`);
  assert.ok(pages.includes("list-comments"));
});

for (const options of [
  {}, { verdict: {} }, { rawVerdict: "not JSON" }, { verdict: { verdict: "clean", headSha: "old" } },
  { verdict: { verdict: "invalid", headSha: sha } },
  { verdict: { verdict: "clean", headSha: sha }, outcome: "failure" },
  { verdict: { verdict: "clean", headSha: sha }, outcome: "cancelled" },
  { verdict: { verdict: "issues", headSha: sha }, failInline: true },
  { verdict: { verdict: "clean", headSha: sha }, failInline: true },
]) {
  test(`Summary never infers clean from success or incomplete data: ${JSON.stringify(options)}`, async () => {
    const { changes } = await executeSummary(options);
    assert.equal(changes[0].create.body, `${marker}\nClaude review: skipped for abc1234 because the review did not complete.`);
  });
}

test("Workflow-changing pull requests get the exact skipped reason", async () => {
  const { changes } = await executeSummary({ changed: "true" });
  assert.equal(changes[0].create.body, `${marker}\nClaude review: skipped for abc1234 because this pull request changes the review workflow, which the review cannot check.`);
});

test("Dependabot publishes the exact skip and updates the existing bot summary", async () => {
  const { changes } = await executeSummary({ dependabot: true, comments: [{ id: 4, user: bot, body: marker }] });
  assert.equal(changes[0].update.comment_id, 4);
  assert.equal(changes[0].update.body, `${marker}\nClaude review: skipped for abc1234 because Dependabot pull requests are not reviewed.`);
});

test("Superseded runs do not overwrite a newer commit summary", async () => {
  const { changes } = await executeSummary({ stale: true });
  assert.deepEqual(changes, []);
});

test("Summary publication errors fail visibly", async () => {
  await assert.rejects(executeSummary({ failPublish: true }), /publish failed/);
});


test("Summary uses singular wording for one posted inline finding", async () => {
  const { changes } = await executeSummary({ verdict: { verdict: "issues", headSha: sha }, inline: [{ id: 1, user: bot, commit_id: sha }] });
  assert.equal(changes[0].create.body, `${marker}\nClaude review: issues found in abc1234. 1 inline finding posted. See the inline comments.`);
});

test("A posted finding prevents an inconsistent clean summary", async () => {
  const { changes } = await executeSummary({ verdict: { verdict: "clean", headSha: sha }, inline: [{ id: 1, user: bot, commit_id: sha }] });
  assert.equal(changes[0].create.body, `${marker}\nClaude review: issues found in abc1234. 1 inline finding posted. See the inline comments.`);
});

for (const dependabot of [false, true]) {
  test(`Summary rechecks live head just before writing (Dependabot: ${dependabot})`, async () => {
    const { changes } = await executeSummary({ dependabot, staleBeforeWrite: true });
    assert.deepEqual(changes, []);
  });
}


test("Both summary paths share one trusted implementation through a YAML alias", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const review = jobBody(workflow, "review");
  const dependabot = jobBody(workflow, "dependabot-summary");
  assert.match(review, /^          script: &review-summary \|$/m);
  assert.match(dependabot, /^          script: \*review-summary$/m);
  assert.match(dependabot, /^          REVIEW_SKIP_REASON: dependabot$/m);
  assert.equal(scriptFor(workflow, "Publish review summary"), scriptFor(workflow, "Summarize Dependabot skip"));
});


test("Claude explicitly enables the inline comment MCP server required by the pinned action", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const args = workflow.match(/^[ \t]+claude_args:[ \t]+(["'])([^\r\n]+)\1[ \t]*$/m)?.[2];
  assert.ok(args);
  assert.match(args, /(?:^|\s)--allowedTools "mcp__github_inline_comment__create_inline_comment"(?:\s|$)/);
  assert.equal([...args.matchAll(/(?:^|\s)--allowedTools(?:\s|=)/g)].length, 1);
});

test("Claude receives the event head SHA explicitly for its verdict rather than the checkout merge SHA", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const prompt = workflow.match(/^          prompt: \|\n((?:            [^\n]*(?:\n|$)|[ \t]*\n)*)/m)?.[1];
  assert.ok(prompt);
  assert.match(prompt, /head commit \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(prompt, /exact SHA for headSha/);
});

test("Replies to existing inline comments do not count as new findings", async () => {
  const { changes } = await executeSummary({ verdict: { verdict: "issues", headSha: sha }, inline: [
    { id: 1, user: bot, commit_id: sha, in_reply_to_id: 77 },
    { id: 2, user: bot, commit_id: sha },
  ] });
  assert.equal(changes[0].create.body, `${marker}\nClaude review: issues found in abc1234. 1 inline finding posted. See the inline comments.`);
});


test("The verdict path uses runner context only in step env and all review steps share its value", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const review = jobBody(workflow, "review");
  assert.doesNotMatch(review, /^    env:/m, "runner.temp is unavailable in job env");
  const prepare = workflow.split("      - name: Prepare review summary\n")[1]?.split(/\n      - name: /)[0];
  assert.ok(prepare);
  assert.match(prepare, /^          REVIEW_VERDICT_PATH: &review-verdict-path \$\{\{ runner\.temp \}\}\/claude-review-verdict\.json$/m);
  for (const name of ["Claude code review", "Publish review summary"]) {
    const step = workflow.split(`      - name: ${name}\n`)[1]?.split(/\n      - name: /)[0];
    assert.ok(step);
    assert.match(step, /^          REVIEW_VERDICT_PATH: \*review-verdict-path$/m, `${name} needs the same verdict path`);
  }
});
