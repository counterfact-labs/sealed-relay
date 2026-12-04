import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { readFile } from "node:fs/promises";
type Step = { name?: string; id?: string; if?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { permissions?: Record<string, string>; name?: string; strategy?: { "fail-fast"?: boolean; matrix: string | Record<string, (string | number)[]> }; needs?: string | string[]; if?: string; steps: Step[]; env?: Record<string, string>; outputs?: Record<string, string> };
type Workflow = { name: string; on: Record<string, unknown>; concurrency?: { group: string; "cancel-in-progress": string | boolean }; jobs: Record<string, Job> };

const workflowPath = new URL("./claude-code-review.yml", import.meta.url);
const workflow = readFileSync(workflowPath, "utf8");
const anchors = new Map<string, unknown>();
function fields<T extends object = Record<string, unknown>>(text: string, indent: number): T {
  const lines = text.split("\n"), result: Record<string, unknown> = {};
  const prefix = " ".repeat(indent);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith(prefix)) continue;
    const match = lines[i].slice(prefix.length).match(/^([A-Za-z0-9_-]+):(?: (.*))?$/);
    if (!match) continue;
    const [, key, raw = ""] = match;
    const body: string[] = [];
    while (i + 1 < lines.length && (lines[i + 1].startsWith(" ".repeat(indent + 2)) || !lines[i + 1].trim())) body.push(lines[++i]);
    const value = raw.replace(/^&[\w-]+ /, "").replace(/ +#.*$/, "");
    result[key] = value === "|" || value === ">-"
      ? body.map(line => line.slice(indent + 2)).join(value === ">-" ? " " : "\n").trimEnd() + (value === "|" ? "\n" : "")
      : !value ? fields(body.join("\n"), indent + 2)
      : value.startsWith("*") ? anchors.get(value.slice(1))
      : value.startsWith('"') ? JSON.parse(value)
      : value.startsWith("'") ? value.slice(1, -1).replaceAll("''", "'")
      : value === "true" ? true : value === "false" ? false : value;
    const anchor = raw.match(/^&([\w-]+) /)?.[1];
    if (anchor) anchors.set(anchor, result[key]);
  }
  return result as T;
}
const jobs = Object.fromEntries([...workflow.matchAll(/^ {2}([\w-]+):\n((?: {4}[^\n]*(?:\n|$)|[ \t]*\n)*)/gm)].map(([, name, body]) => {
  const job = fields<Job>(body.split("    steps:\n")[0], 4);
  job.steps = [...body.matchAll(/^ {6}- name: ([^\n]+)\n((?: {8}[^\n]*(?:\n|$)|[ \t]*\n)*)/gm)]
    .map(([, name, text]) => ({ name, ...fields<Step>(text, 8) }));
  return [name, job];
}));
const workflows = { "claude-code-review.yml": { jobs } as Workflow };
const missingTestRule = 'Override any plugin exclusion of missing test coverage, pass this rule to every review and validation agent, and report an Important finding named "No test for the changed behaviour" when a PR changes behaviour (beyond docs, comments, config values, or dependency bumps) and adds or changes no test covering that behaviour.';

test("Claude review handles pull requests marked ready for review", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const events = workflow.match(/^ {4}types: \[([^\]\r\n]+)\][ \t]*$/m)?.[1];
  assert.ok(events, "The pull_request trigger must specify event types");
  assert.ok(events.split(/,\s*/).includes("ready_for_review"),
    "Review a draft PR when it is marked ready without requiring another push");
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

for (const [label, guard, jobNames] of [
  ["fork pull requests", "github.event.pull_request.head.repo.full_name == github.repository", ["review"]],
  ["paid runs without repository opt-in", "vars.CLAUDE_REVIEW_ENABLED == 'true'", ["review"]],
  ["draft pull requests", "github.event.pull_request.draft == false", ["review"]],
] as const) {
  test(`Every Claude review job has a job-level guard against ${label}`, async () => {
    const workflow = await readFile(workflowPath, "utf8");
    const jobsSection = workflow.match(/^jobs:[ \t]*\r?\n([\s\S]*)$/m)?.[1];
    assert.ok(jobsSection, "The workflow must define jobs");
    const jobs = [...jobsSection.matchAll(/^ {2}([\w-]+):[ \t]*\r?\n((?: {4}[^\r\n]*(?:\r?\n|$)|[ \t]*\r?\n)*)/gm)];
    assert.ok(jobs.length > 0, "The workflow must define at least one job");
    for (const name of jobNames) {
      const job = jobs.find(([, jobName]) => jobName === name);
      assert.ok(job, `The workflow must define ${name}`);
      const body = job[2];
      const condition = body.match(/^ {4}if:[ \t]+(.+)$/m)?.[1]?.trim();
      assert.ok(condition, `${name} must have a job-level if condition`);
      // Require an unconditional conjunction; ORs could bypass a guard.
      assert.doesNotMatch(condition, /\|\||[()]/, `${name} must not bypass its guards`);
      assert.ok(condition.split(/\s*&&\s*/).includes(guard), `${name} must require ${guard}`);
    }
  });
}

test("Claude review includes Dependabot and preserves all existing guards", async () => {
  const workflow = await readFile(workflowPath, "utf8");
  const job = workflow.match(/^ {2}review:\r?\n((?: {4}[^\r\n]*(?:\r?\n|$)|[ \t]*\r?\n)*)/m)?.[1];
  const condition = job?.match(/^ {4}if: (.+)$/m)?.[1];
  assert.ok(condition, "review must have a job-level condition");
  for (const author of ["dependabot[bot]", "contributor", "renovate[bot]"]) {
    for (const actor of ["dependabot[bot]", "maintainer"]) {
      for (const triggering_actor of ["dependabot[bot]", "maintainer"]) {
        for (const enabled of ["true", "false", ""]) {
          for (const sameRepo of [true, false]) {
            for (const draft of [true, false]) {
              const github = { actor, triggering_actor, repository: "fictional/repo", event: { pull_request: {
                user: { login: author }, draft, head: { repo: { full_name: sameRepo ? "fictional/repo" : "contributor/fork" } },
              } } };
              const actual = runInNewContext(condition, { github, vars: { CLAUDE_REVIEW_ENABLED: enabled } });
              assert.equal(actual, enabled === "true" && sameRepo && !draft,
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



test("Workflow guards verify the published source checksums", async () => {
  const workflow = await readFile(new URL("./workflow-guards.yml", import.meta.url), "utf8");
  assert.match(workflow, /^ {8}run: sha256sum --strict -c SHA256SUMS[ \t]*$/m,
    "Fail CI when a published source checksum is stale");
});


test("Claude review includes Dependabot PRs regardless of who runs the workflow", () => {
  const condition = workflows["claude-code-review.yml"].jobs.review.if;
  assert.ok(condition, "review must have a job-level condition");
  for (const author of ["dependabot[bot]", "contributor", "renovate[bot]"]) {
    for (const actor of ["dependabot[bot]", "maintainer"]) {
      for (const triggering_actor of ["dependabot[bot]", "maintainer"]) {
        const github = { actor, triggering_actor, repository: "fictional/repo", event: { pull_request: { user: { login: author }, draft: false, head: { repo: { full_name: "fictional/repo" } } } } };
        assert.equal(evaluate(condition, { github, vars: { CLAUDE_REVIEW_ENABLED: "true" } }), true, `${author}: ${actor}, rerun by ${triggering_actor}`);
      }
    }
  }
});

function claudeContext(approval: string | null = "", folder = "/tmp/fictional-review", sha = "a".repeat(40), conclusion = "success", execution = "success") {
  const context = { always: () => true, vars: { CLAUDE_REVIEW_APPROVE: approval, CLAUDE_REVIEW_ENABLED: "true", CLAUDE_REVIEW_SKIP_DEPENDABOT: "" }, runner: { temp: folder },
    env: {} as Record<string, string>,
    secrets: { ANTHROPIC_API_KEY: "fictional-api-key" },
    format: (pattern: string, ...values: string[]) => pattern.replace(/\{(\d+)\}/g, (_, index: string) => values[Number(index)]),
    github: { token: "fictional-workflow-token", workspace: "/tmp/fictional-workspace", repository: "fictional/review-test", event: { pull_request: { number: 17, user: { login: "contributor" }, base: { sha: "d".repeat(40) }, head: { sha } } } },
    steps: { review_setup: { outputs: { "skip-reason": "" } }, prepare: { outputs: { "workflow-changed": "false" } }, review_start: { outputs: { inline_comment_ids: "[5,20]", review_ids: "[7,22]", issue_comment_ids: "[8,24]", prompt: "Prepared review prompt" } }, review: { conclusion, outputs: { conclusion: execution } } },
  };
  context.env = Object.fromEntries(Object.entries(workflows["claude-code-review.yml"].jobs.review.env ?? {})
    .map(([key, value]) => [key, renderClaudeInput(value, context)]));
  return context;
}

function renderClaudeInput(value: unknown, context = claudeContext()) {
  return String(value).replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expression: string) => String(evaluate(expression, context)));
}

test("workflow changes and renames skip checkout and Claude while keeping the trusted summary", async () => {
  const steps = workflows["claude-code-review.yml"].jobs.review.steps;
  const preflight = steps.find(step => step.name === "Check review workflow")!;
  const path = ".github/workflows/claude-code-review.yml";
  for (const [file, changed] of [
    [{ filename: path }, true],
    [{ filename: "renamed.yml", previous_filename: path }, true],
    [{ filename: ".github/workflows/other.yml" }, false],
    [{ filename: "source/relay.ts" }, false],
  ] as const) {
    const outputs: Record<string, string> = {};
    await runInNewContext(`(async () => { ${preflight.with!.script}\n })()`, {
      context: { repo: { owner: "fictional", repo: "relay" }, issue: { number: 17 } },
      github: { rest: { pulls: { listFiles: "files" } }, paginate: async (route: string, input: Record<string, unknown>) => {
        assert.equal(route, "files");
        assert.deepEqual({ ...input }, { owner: "fictional", repo: "relay", pull_number: 17, per_page: 100 });
        return [...Array.from({ length: 100 }, (_, id) => ({ filename: `source/${id}.ts` })), file];
      } },
      core: { setOutput: (key: string, value: unknown) => { outputs[key] = String(value); } },
    });
    assert.equal(outputs["workflow-changed"], String(changed));
    const context = claudeContext("1", undefined, undefined, changed ? "skipped" : "success", changed ? "skipped" : "success");
    context.steps.prepare.outputs["workflow-changed"] = outputs["workflow-changed"];
    for (const name of ["Checkout", "Checkout review plugin", "Prepare review verdict and context", "Claude code review", "Prepare approval script", "Claude approve"]) {
      const step = steps.find(step => step.name === name)!;
      assert.equal(evaluate(step.if ?? true, context), !changed, `${name}: ${file.filename}`);
    }
    assert.equal(evaluate(steps.find(step => step.name === "Update review summary")!.if!, context), true);
  }
});

test("every Claude review prepares a verdict and posts a trusted summary before approval", () => {
  const steps = workflows["claude-code-review.yml"].jobs.review.steps;
  const prepare = steps.find(step => step.id === "review_start")!;
  const summary = steps.find(step => step.name === "Update review summary");
  assert.ok(summary, "the workflow owns the summary comment");
  assert.equal(evaluate(prepare.if!, claudeContext("0")), true, "record a verdict even when approvals are disabled");
  assert.equal(summary.if, "always()");
  assert.equal(summary.with?.["github-token"], "${{ github.token }}");
  assert.ok(steps.indexOf(summary) > steps.findIndex(step => step.id === "review"));
  assert.ok(steps.indexOf(summary) < steps.findIndex(step => step.name === "Claude approve"));
  assert.doesNotMatch(String(summary.with?.script), /\$\{\{/);
  assert.match(prepare.run!, /Never post a top-level summary comment/);
});

test("Dependabot uses the normal review summary instead of a separate job", () => {
  assert.equal(workflows["claude-code-review.yml"].jobs["dependabot-summary"], undefined);
});

test("Dependabot setup skips paid actions only without a key or with the off switch", async t => {
  const steps = workflows["claude-code-review.yml"].jobs.review.steps;
  const setup = steps.find(step => step.id === "review_setup");
  assert.ok(setup?.run, "detect the Dependabot secret before checkout and paid actions");
  const folder = mkdtempSync(join(tmpdir(), "cf-dependabot-setup-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const output = join(folder, "outputs");
  for (const author of ["dependabot[bot]", "contributor", "renovate[bot]"]) {
    for (const key of ["", "fictional-key-$(touch must-not-run)"]) {
      for (const offSwitch of ["", "false", "true"]) await t.test(`${author}: key=${Boolean(key)}, off=${offSwitch || "unset"}`, async () => {
        const context = claudeContext("1");
        context.github.event.pull_request.user.login = author;
        context.secrets.ANTHROPIC_API_KEY = key;
        context.vars.CLAUDE_REVIEW_SKIP_DEPENDABOT = offSwitch;
        const env = Object.fromEntries(Object.entries(setup.env ?? {}).map(([name, value]) => [name, renderClaudeInput(value, context)]));
        writeFileSync(output, "");
        const result = spawnSync("/bin/bash", ["-e", "-c", setup.run!], {
          cwd: folder, encoding: "utf8", env: { PATH: process.env.PATH, ...env, GITHUB_OUTPUT: output },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(existsSync(join(folder, "must-not-run")), false, "never evaluate the secret as shell code");
        if (key) assert.equal(`${result.stdout}${result.stderr}${readFileSync(output, "utf8")}`.includes(key), false, "never print the secret");
        const skipped = author === "dependabot[bot]" && (!key || offSwitch === "true");
        const outputs = Object.fromEntries(readFileSync(output, "utf8").trim().split("\n").map(line => line.split("=")));
        assert.equal(outputs["skip-reason"], skipped ? "dependabot" : "");
        context.steps.review_setup.outputs["skip-reason"] = outputs["skip-reason"];
        context.steps.review.conclusion = skipped ? "skipped" : "success";
        context.steps.review.outputs.conclusion = skipped ? "" : "success";
        for (const name of ["Check review workflow", "Checkout", "Checkout review plugin", "Prepare review verdict and context", "Claude code review", "Prepare approval script", "Claude approve"]) {
          const step = steps.find(step => step.name === name)!;
          assert.ok(steps.indexOf(setup) < steps.indexOf(step), `check setup before ${name}`);
          assert.equal(evaluate(step.if ?? true, context), !skipped, name);
        }
        const summary = steps.find(step => step.name === "Update review summary")!;
        assert.equal(evaluate(summary.if!, context), true);
        const reason = renderClaudeInput(summary.env?.REVIEW_SKIP_REASON, context);
        assert.equal(reason, skipped ? "dependabot" : "");
        const fixture = reviewSummaryFixture({ skipReason: reason, conclusion: context.steps.review.conclusion });
        assert.equal(await fixture.run(), skipped
          ? "Claude review: skipped for aaaaaaa because the Dependabot secret ANTHROPIC_API_KEY is not set."
          : "Claude review: no issues found in aaaaaaa.");
        assert.equal(fixture.calls.length, 1, "publish exactly one summary");
        if (author === "dependabot[bot]" && !key) assert.match(result.stdout, /::warning::.*ANTHROPIC_API_KEY.*Dependabot secret/);
      });
    }
  }
});

type SummaryComment = { id: number; body?: string; user: { login: string }; commit_id?: string; in_reply_to_id?: number };
type SummaryOptions = {
  result?: string; verdict?: string; conclusion?: string; execution?: string; skipReason?: string;
  files?: { filename: string; previous_filename?: string }[]; inline?: SummaryComment[];
  heads?: string[]; failEndpoint?: string;
};

function reviewSummaryFixture(options: SummaryOptions = {}) {
  const summary = workflows["claude-code-review.yml"].jobs.review.steps.find(step => step.name === "Update review summary");
  assert.ok(summary, "a plain workflow step must publish the summary");
  const marker = "<!-- counterfact-review-summary -->", sha = "a".repeat(40);
  const store: SummaryComment[] = [{ id: 1, body: marker, user: { login: "contributor" } }];
  const calls: { method: string; body: string; comment_id?: number }[] = [];
  const env = { REVIEW_HEAD: sha, REVIEW_CONCLUSION: options.conclusion ?? "success", REVIEW_EXECUTION: options.execution ?? "success",
    REVIEW_INLINE_COMMENT_IDS: "[5]", REVIEW_VERDICT_PATH: "/fictional/verdict.json", REVIEW_SKIP_REASON: options.skipReason ?? "" };
  const verdict = options.verdict ?? JSON.stringify({ sha, result: options.result ?? "clean", reason: "Reviewed the full diff" });
  const heads = options.heads ?? [sha];
  let headReads = 0;
  const github = {
    rest: { pulls: { get: async () => ({ data: { head: { sha: heads[Math.min(headReads++, heads.length - 1)] } } }), listFiles: "files", listReviewComments: "inline" }, issues: {
      listComments: "comments",
      createComment: async (input: { body: string }) => { calls.push({ method: "create", ...input }); store.push({ id: 9, body: input.body, user: { login: "github-actions[bot]" } }); },
      updateComment: async (input: { comment_id: number; body: string }) => { calls.push({ method: "update", ...input }); store.find(comment => comment.id === input.comment_id)!.body = input.body; },
      deleteComment: async (input: { comment_id: number }) => { store.splice(store.findIndex(comment => comment.id === input.comment_id), 1); },
    } },
    paginate: async (method: string, input: { per_page: number }) => {
      assert.equal(input.per_page, 100);
      if (method === options.failEndpoint) throw new Error("API unavailable");
      return method === "files" ? options.files ?? [] : method === "inline" ? options.inline ?? [] : store;
    },
  };
  const run = async (step = summary) => {
    const priorCount = calls.length;
    const execute = runInNewContext(`(async () => { ${step!.with!.script}\n })`, {
      github, context: { repo: { owner: "fictional", repo: "review-test" }, issue: { number: 17 }, payload: { pull_request: { head: { sha } } } },
      process: { env }, require: () => ({ readFileSync: () => verdict }), core: { warning: () => {} },
    });
    await execute();
    return calls[priorCount]?.body.replace(`${marker}\n`, "");
  };
  return { run, store, calls, marker };
}

test("review summary reports explicit verdicts", async t => {
  const sha = "a".repeat(40), oldSha = "b".repeat(40);
  const finding = { id: 6, user: { login: "claude[bot]" }, commit_id: sha };
  const skipped = "Claude review: skipped for aaaaaaa because the review did not complete.";
  const workflowChanged = "Claude review: skipped for aaaaaaa because this pull request changes the review workflow, which the review cannot check.";
  const scenarios: (SummaryOptions & { name: string; expected?: string })[] = [
    { name: "clean verdict", expected: "Claude review: no issues found in aaaaaaa." },
    { name: "only new Claude findings on the reviewed head count", result: "issues",
      inline: [{ ...finding, id: 5 }, finding, { ...finding, id: 7, user: { login: "contributor" } }],
      expected: "Claude review: issues found in aaaaaaa. 1 inline finding posted. See the inline comments." },
    { name: "multiple new findings", result: "issues", inline: [finding, { ...finding, id: 7 }],
      expected: "Claude review: issues found in aaaaaaa. 2 inline findings posted. See the inline comments." },
    { name: "replies and superseded findings do not count", result: "issues",
      inline: [{ ...finding, commit_id: oldSha }, { ...finding, id: 9, in_reply_to_id: 5 }],
      expected: "Claude review: issues found in aaaaaaa. 0 inline findings posted. See the inline comments." },
    { name: "existing issues without new findings", result: "issues",
      expected: "Claude review: issues found in aaaaaaa. 0 inline findings posted. See the inline comments." },
    { name: "new findings override a clean verdict", inline: [finding],
      expected: "Claude review: issues found in aaaaaaa. 1 inline finding posted. See the inline comments." },
    ...["", "null", "{}", "[]", "not JSON", JSON.stringify({ sha: oldSha, result: "clean", reason: "Old head" })]
      .map(verdict => ({ name: `invalid verdict: ${verdict || "empty"}`, verdict, expected: skipped })),
    ...["failure", "cancelled", "skipped", ""].map(conclusion => ({ name: `review step: ${conclusion || "missing"}`, conclusion, expected: skipped })),
    { name: "skipped review execution", execution: "skipped", expected: skipped },
    { name: "changed review workflow", files: [{ filename: ".github/workflows/claude-code-review.yml" }], expected: workflowChanged },
    { name: "renamed review workflow", files: [{ filename: ".github/workflows/renamed.yml", previous_filename: ".github/workflows/claude-code-review.yml" }], expected: workflowChanged },
    ...["files", "inline"].map(failEndpoint => ({ name: `unavailable ${failEndpoint}`, failEndpoint, expected: skipped })),
    { name: "head already superseded", heads: [oldSha] },
    { name: "head superseded during comment lookup", heads: [sha, oldSha] },
    { name: "Dependabot with key", expected: "Claude review: no issues found in aaaaaaa." },
    { name: "Dependabot without key or disabled", skipReason: "dependabot", expected: "Claude review: skipped for aaaaaaa because the Dependabot secret ANTHROPIC_API_KEY is not set." },
  ];
  for (const scenario of scenarios) await t.test(scenario.name, async () => {
    const fixture = reviewSummaryFixture(scenario);
    assert.equal(await fixture.run(), scenario.expected);
    assert.equal(fixture.calls.length, scenario.expected ? 1 : 0);
  });
});

test("review summary updates the same marked bot comment and removes duplicates", async () => {
  const { run, store, calls, marker } = reviewSummaryFixture();
  await run();
  assert.equal(calls.at(-1)!.method, "create", "ignore markers copied by a human");
  await run();
  assert.equal(calls.at(-1)!.method, "update");
  assert.equal(calls.at(-1)!.comment_id, 9);
  store.push({ id: 10, body: marker, user: { login: "github-actions[bot]" } });
  await run();
  assert.equal(calls.at(-1)!.comment_id, 9);
  assert.equal(store.filter(comment => comment.user.login === "github-actions[bot]").length, 1, "repair any duplicate bot summaries");
  assert.deepEqual(store.find(comment => comment.id === 1), { id: 1, body: marker, user: { login: "contributor" } });
});

test("Claude reviews and approves in separate actions with the same pin and their own App tokens", () => {
  const steps = workflows["claude-code-review.yml"].jobs.review.steps;
  const actions = steps.filter(step => step.uses?.startsWith("anthropics/claude-code-action@"));
  assert.equal(actions.length, 2);
  const [review, approve] = actions;
  assert.equal(review.id, "review");
  assert.equal(review.uses, "anthropics/claude-code-action@4d75e5f390ee76b2e09c1980ecc99ff3a2e088c8");
  assert.equal(approve.uses, review.uses);
  const prompt = renderClaudeInput(review.with?.prompt, claudeContext("1"));
  assert.equal(prompt, `Prepared review prompt\n${missingTestRule}\n`);
  const reviewArgs = renderClaudeInput(review.with?.claude_args, claudeContext("1"));
  assert.equal(reviewArgs.match(/--allowedTools (.*)$/)?.[1],
    '"Bash(/tmp/fictional-review/claude-review-verdict.sh:*)" "Read" "Bash(gh pr view:*)" "Bash(gh pr diff:*)" "mcp__github_inline_comment__create_inline_comment"');
  assert.match(reviewArgs, /--max-turns 40(?:\s|$)/, "allow room for a re-review after the command stops early");
  for (const approval of ["", "0", "1"]) {
    assert.equal(renderClaudeInput(review.with?.show_full_output, claudeContext(approval)), "false", "full tool output must stay out of public Actions logs");
  }
  assert.equal(approve.with?.show_full_output, undefined);
  assert.equal(approve.with?.plugins, undefined);
  for (const action of actions) {
    assert.equal(action.with?.allowed_bots, "dependabot[bot]", "allow exactly Dependabot for review and approval");
    assert.equal(action.with?.anthropic_api_key, "${{ secrets.ANTHROPIC_API_KEY }}");
    assert.equal(action.with?.github_token, undefined, "each action must obtain its own Claude App token");
    assert.equal(action.env?.GH_TOKEN, undefined);
    assert.equal(action.env?.GITHUB_TOKEN, undefined);
  }
  const args = renderClaudeInput(approve.with?.claude_args);
  assert.match(args, /--tools "Bash"(?:\s|$)/, "only Bash should be available");
  assert.match(args, /--permission-mode dontAsk(?:\s|$)/, "commands outside the allowlist must be denied");
  assert.match(args, /--strict-mcp-config(?:\s|$)/, "do not load tools from the checkout's MCP configuration");
  assert.equal(args.match(/--allowedTools (.*?)(?= --|$)/)?.[1], '"Bash(/tmp/fictional-review/claude-approve.sh)"');
  assert.equal(renderClaudeInput(approve.with?.prompt), "Run /tmp/fictional-review/claude-approve.sh and do nothing else.");
  assert.equal(approve.env?.REVIEW_INLINE_COMMENT_IDS, "${{ steps.review_start.outputs.inline_comment_ids }}");
  assert.equal(approve.env?.REVIEW_REVIEW_IDS, "${{ steps.review_start.outputs.review_ids }}");
  assert.equal(approve.env?.REVIEW_ISSUE_COMMENT_IDS, "${{ steps.review_start.outputs.issue_comment_ids }}");
  assert.equal(approve.env?.REVIEW_CONCLUSION, "${{ steps.review.outputs.conclusion }}");
});

for (const actionName of ["Claude code review", "Claude approve"]) test(`${actionName} loads settings only from user scope`, () => {
  const action = workflows["claude-code-review.yml"].jobs.review.steps.find(step => step.name === actionName)!;
  for (const approval of ["1", "0", "", null, "true", "2"]) {
    const args = renderClaudeInput(action.with?.claude_args, claudeContext(approval));
    const sources = [...args.matchAll(/(?:^|\s)--setting-sources(?:=|\s+)(\S+)/g)].map(match => match[1]);
    assert.deepEqual(sources, ["user"], `${actionName} must ignore project and local settings (approval: ${approval})`);
  }
});

test("Claude review prompts require an Important finding for changed behaviour without a covering test", () => {
  const review = workflows["claude-code-review.yml"].jobs.review.steps.find(step => step.id === "review")!;
  for (const approval of ["1", "0", "", null, "true", "2"]) {
    const prompt = renderClaudeInput(review.with?.prompt, claudeContext(approval));
    assert.ok(prompt.includes(missingTestRule), `pass the exact missing-test rule to Claude (approval: ${approval})`);
  }
});

test("Claude cannot call the GitHub API or git diff through a command prefix permission", () => {
  const review = workflows["claude-code-review.yml"].jobs.review.steps.find(step => step.id === "review")!;
  const args = renderClaudeInput(review.with?.claude_args, claudeContext("1"));
  assert.doesNotMatch(args, /Bash\(gh api(?:[ :)]|$)/);
  assert.doesNotMatch(args, /Bash\(git (?:diff|merge-base)(?:[ :)]|$)/);
});

test("the approval script is written only after the review and under the approval condition", () => {
  const steps = workflows["claude-code-review.yml"].jobs.review.steps;
  const writers = steps.filter(step => step.run?.includes('cat > "$RUNNER_TEMP/claude-approve.sh"'));
  assert.equal(writers.length, 1, "one plain run step owns the approval script");
  const review = steps.find(step => step.id === "review")!;
  const approve = steps.find(step => step.name === "Claude approve")!;
  assert.ok(steps.indexOf(review) < steps.indexOf(writers[0]), "write trusted approval code after the review model exits");
  assert.ok(steps.indexOf(writers[0]) < steps.indexOf(approve), "write the script before running approval");
  assert.equal(writers[0].if, approve.if);
});

test("Claude approval requires an explicit opt-in and a successful review execution and step", () => {
  const steps = workflows["claude-code-review.yml"].jobs.review.steps;
  const prepare = steps.find(step => step.id === "review_start")!;
  const review = steps.find(step => step.id === "review")!;
  const approve = steps.find(step => step.name === "Claude approve")!;
  assert.ok(approve?.if, "approval must have an explicit success condition");
  assert.ok(steps.indexOf(review) < steps.indexOf(approve));
  assert.equal(evaluate(prepare.if ?? true, claudeContext("1")), true);
  assert.equal(evaluate(approve.if, claudeContext("1")), true);
  for (const result of ["failure", "cancelled", "skipped", ""]) {
    assert.equal(evaluate(approve.if, claudeContext("1", undefined, undefined, result)), false, `step: ${result}`);
    assert.equal(evaluate(approve.if, claudeContext("1", undefined, undefined, "success", result)), false, `execution: ${result}`);
  }
  for (const approval of ["0", "", null, "true", "2"]) {
    const disabled = claudeContext(approval);
    assert.equal(evaluate(prepare.if ?? true, disabled), true, `prepare: ${approval}`);
    assert.equal(evaluate(approve.if, disabled), false, `approve: ${approval}`);
    assert.equal(evaluate(review.if ?? true, disabled), true);
    assert.match(renderClaudeInput(review.with?.claude_args, disabled), /--max-turns 40.*--allowedTools/);
  }
});

for (const approval of ["0", "", null, "true", "2"]) test(`Claude runs only the review with the required policy without approval opt-in (${JSON.stringify(approval)})`, () => {
  const steps = workflows["claude-code-review.yml"].jobs.review.steps;
  const disabled = claudeContext(approval);
  const active = steps.filter(step => evaluate(step.if ?? true, disabled));
  assert.deepEqual(active.map(step => step.name), ["Check Dependabot review setup", "Check review workflow", "Checkout", "Checkout review plugin", "Prepare review verdict and context", "Claude code review", "Update review summary"]);
  const review = active.find(step => step.id === "review")!;
  const inputs = Object.fromEntries(Object.entries(review.with ?? {}).map(([key, value]) => [key, renderClaudeInput(value, disabled)]));
  assert.equal(inputs.show_full_output ?? "false", "false");
  delete inputs.show_full_output;
  assert.deepEqual(inputs, {
    anthropic_api_key: "fictional-api-key",
    allowed_bots: "dependabot[bot]",
    prompt: `Prepared review prompt\n${missingTestRule}\n`,
    claude_args: '--setting-sources user --plugin-dir ./.claude-review-plugin/plugins/code-review --max-turns 40 --allowedTools "Bash(/tmp/fictional-review/claude-review-verdict.sh:*)" "Read" "Bash(gh pr view:*)" "Bash(gh pr diff:*)" "mcp__github_inline_comment__create_inline_comment"',
  });
});

test("Claude's verdict writer and approval script use the current review result and all new feedback", async t => {
  const job = workflows["claude-code-review.yml"].jobs.review;
  const steps = job.steps;
  const prepare = steps.find(step => step.id === "review_start")!;
  const prepareApproval = steps.find(step => step.run?.includes('cat > "$RUNNER_TEMP/claude-approve.sh"'))!;
  const review = steps.find(step => step.id === "review")!;
  const approve = steps.find(step => step.name === "Claude approve")!;
  assert.ok(prepare?.run, "prepare the tools before reviewing");
  assert.ok(steps.indexOf(prepare) < steps.indexOf(review));

  const folder = mkdtempSync(join(tmpdir(), "cf-claude-approval-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sha = "a".repeat(40), oldSha = "b".repeat(40);
  const context = claudeContext("1", folder, sha);
  const output = join(folder, "outputs");
  const command = join(folder, "claude-approve.sh");
  const verdictPath = join(folder, "claude-review-verdict.json");
  const writer = join(folder, "claude-review-verdict.sh");
  writeFileSync(join(folder, "gh"), `#!${process.execPath}
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
const log = process.env.CF_TEST_GH_CALLS;
const previous = readFileSync(log, "utf8").trim().split("\\n").filter(Boolean).map(line => JSON.parse(line));
appendFileSync(log, JSON.stringify({ args, token: process.env.GH_TOKEN }) + "\\n");
if (args.includes("POST")) process.exit(Number(process.env.CF_TEST_POST_STATUS));
if (args[0] === "pr" && args[1] === "diff") {
  process.stdout.write("Full current PR diff\\n");
  process.exit(Number(process.env.CF_TEST_PR_DIFF_STATUS ?? 0));
}
const endpoint = args.find(arg => arg.startsWith("repos/"));
if (endpoint === process.env.CF_TEST_FAIL_ENDPOINT) process.exit(1);
if (endpoint === "repos/fictional/review-test/pulls/17") {
  const heads = JSON.parse(process.env.CF_TEST_HEADS);
  const index = previous.filter(call => call.args.includes(endpoint)).length;
  process.stdout.write((heads[Math.min(index, heads.length - 1)] ?? "") + "\\n");
} else {
  const pages = JSON.parse(process.env.CF_TEST_COMMENTS)[endpoint];
  if (!pages) throw new Error("Unexpected endpoint: " + endpoint);
  if (process.env.CF_TEST_BAD_JSON === "1") process.stdout.write("invalid JSON");
  else if (process.env.CF_TEST_RAW_FEEDBACK) process.stdout.write(process.env.CF_TEST_RAW_FEEDBACK);
  else if (args.includes("--slurp") && args.includes("--paginate")) process.stdout.write(JSON.stringify(pages));
  else process.stdout.write(pages.slice(0, args.includes("--paginate") ? undefined : 1).map(page => JSON.stringify(page)).join("\\n"));
}
`, { mode: 0o755 });
  writeFileSync(join(folder, "git"), `#!${process.execPath}
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.CF_TEST_GIT_CALLS, JSON.stringify(args) + "\\n");
if (args[0] === "merge-base") process.exit(Number(process.env.CF_TEST_ANCESTOR_STATUS ?? 0));
if (args[0] === "diff") {
  process.stdout.write(args.includes("${"d".repeat(40)}...${sha}") ? "Full current PR diff\\n" : "Changes since the earlier review\\n");
  process.exit(Number(process.env.CF_TEST_GIT_DIFF_STATUS ?? 0));
}
throw new Error("Unexpected git command: " + JSON.stringify(args));
`, { mode: 0o755 });

  const pull = "repos/fictional/review-test/pulls/17";
  const endpoints = [`${pull}/comments?per_page=100`, `${pull}/reviews?per_page=100`, "repos/fictional/review-test/issues/17/comments?per_page=100"];
  const preparationLog = join(folder, "preparation.jsonl");
  const preparationEnv = { ...Object.fromEntries(Object.entries({ ...job.env, ...prepare.env }).map(([key, value]) => [key, renderClaudeInput(value, context)])),
    PATH: `${folder}:/usr/bin:/bin`, RUNNER_TEMP: folder, GITHUB_OUTPUT: output, CF_TEST_GH_CALLS: preparationLog, CF_TEST_GIT_CALLS: join(folder, "git.jsonl"),
    CF_TEST_COMMENTS: JSON.stringify({ [endpoints[0]]: [[{ id: 5 }], [{ id: 20 }]],
      [endpoints[1]]: [[{ id: 7, state: "COMMENTED" }], [{ id: 22, state: "APPROVED" }, { id: 23, state: "PENDING" }]],
      [endpoints[2]]: [[{ id: 8 }], [{ id: 24 }]] }) };
  writeFileSync(preparationLog, "");
  writeFileSync(verdictPath, JSON.stringify({ sha, result: "clean", reason: "A stale verdict from another attempt" }));
  const prepared = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, context)], { encoding: "utf8", env: preparationEnv });
  assert.equal(prepared.status, 0, prepared.stderr);
  await t.test("preparation leaves approval code absent while the review model runs", () => {
    assert.equal(existsSync(command), false, "the review must not have access to the approval script");
  });
  await t.test("records all existing feedback IDs and defaults to skipped before the review", () => {
    const outputs = readFileSync(output, "utf8");
    assert.match(outputs, /^inline_comment_ids=\[5,20\]$/m);
    assert.match(outputs, /^review_ids=\[7,22\]$/m, "pending reviews must not hide a later submission");
    assert.match(outputs, /^issue_comment_ids=\[8,24\]$/m);
    assert.deepEqual(JSON.parse(readFileSync(verdictPath, "utf8")), {
      sha, result: "skipped", reason: "The review has not examined the current diff.",
    });
  });
  await t.test("passes the prepared prompt to the action with the reviewed head and literal apostrophes", () => {
    const prompt = readFileSync(output, "utf8").match(/^prompt<<([^\n]+)\n([\s\S]*?)\n\1$/m)?.[2];
    assert.ok(prompt, "prepare the long prompt as step output");
    const preparedContext = claudeContext("1", folder, sha);
    preparedContext.steps.review_start.outputs.prompt = prompt;
    assert.equal(renderClaudeInput(review.with?.prompt, preparedContext), `${prompt}\n${missingTestRule}\n`);
    assert.match(prompt, /\/code-review:code-review --comment fictional\/review-test\/pull\/17/);
    assert.ok(prompt.includes(sha), "bind the review to the event head");
    assert.ok(prompt.includes(`${folder}/claude-review-verdict.sh`));
    assert.match(prompt, /command's review and validation criteria/);
    assert.match(prompt, /An Important finding means issues; never record clean while an Important finding remains\./);
    for (const name of ["inline-comments.json", "reviews.json", "issue-comments.json", "range.txt", "range.diff"]) {
      assert.ok(prompt.includes(`${folder}/claude-review-${name}`), `read the prepared ${name}`);
    }
    assert.match(prompt, /Read tool/);
    assert.doesNotMatch(prompt, /gh api|git diff|git merge-base/);
    assert.doesNotMatch(prompt, /\$\{\{|\}\}/);
  });
  await t.test("saves every page of feedback once using the workflow token for Claude to read", () => {
    const feedback = JSON.parse(preparationEnv.CF_TEST_COMMENTS);
    for (const [index, name] of ["inline-comments", "reviews", "issue-comments"].entries()) {
      assert.deepEqual(JSON.parse(readFileSync(join(folder, `claude-review-${name}.json`), "utf8")), feedback[endpoints[index]]);
    }
    const calls = readFileSync(preparationLog, "utf8").trim().split("\n").map(line => JSON.parse(line));
    for (const endpoint of endpoints) {
      const matching = calls.filter(call => call.args.includes(endpoint));
      assert.equal(matching.length, 1, `fetch ${endpoint} once`);
      assert.ok(matching[0].args.includes("--paginate") && matching[0].args.includes("--slurp"));
    }
    assert.ok(calls.every(call => call.token === "fictional-workflow-token"));
    assert.equal(readFileSync(join(folder, "claude-review-range.txt"), "utf8"), "full PR diff\n");
    assert.equal(readFileSync(join(folder, "claude-review-range.diff"), "utf8"), "Full current PR diff\n");
  });
  await t.test("approval preparation replaces any script written by the review model", () => {
    const marker = join(folder, "tampered-script-ran");
    writeFileSync(command, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
    const created = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepareApproval.run, context)], { encoding: "utf8", env: preparationEnv });
    assert.equal(created.status, 0, created.stderr);
    const result = spawnSync(command, [], { encoding: "utf8", env: { ...preparationEnv, REVIEW_CONCLUSION: "failure" } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(marker), false, "model-written commands must never run with the approval token");
    assert.match(result.stdout, /Skipping approval because the review did not succeed/);
  });
  const priorReview = { id: 30, state: "COMMENTED", user: { login: "claude[bot]" }, commit_id: oldSha, submitted_at: "2026-12-01T12:00:00Z" };
  const rangeScenarios = [
    { name: "latest Claude review across unsorted pages", pages: [[{ ...priorReview, commit_id: "c".repeat(40), submitted_at: "2026-11-30T12:00:00Z" }],
      [priorReview, { ...priorReview, id: 31, user: { login: "fictional-reviewer" }, commit_id: sha, submitted_at: "2026-12-02T12:00:00Z" }]], range: true },
    { name: "pending Claude review is ignored", pages: [[priorReview, { ...priorReview, id: 31, state: "PENDING", commit_id: sha, submitted_at: null }]], range: true },
    { name: "latest review already examined the head", pages: [[{ ...priorReview, commit_id: sha }]] },
    { name: "review history was rewritten", pages: [[priorReview]], ancestorStatus: "1" },
    { name: "previous commit cannot be read", pages: [[priorReview]], ancestorStatus: "128" },
    { name: "previous commit is malformed", pages: [[{ ...priorReview, commit_id: "--output=/tmp/not-a-sha" }]] },
    { name: "previous review has no commit", pages: [[{ ...priorReview, commit_id: null }]] },
    { name: "top-level and inline comments alone do not establish a reviewed commit", pages: [[]] },
  ];
  for (const scenario of rangeScenarios) await t.test(`prepares a deterministic diff: ${scenario.name}`, () => {
    writeFileSync(preparationLog, "");
    writeFileSync(preparationEnv.CF_TEST_GIT_CALLS, "");
    const feedback = JSON.parse(preparationEnv.CF_TEST_COMMENTS);
    feedback[endpoints[0]] = [[{ ...priorReview, body: "An earlier inline finding" }]];
    feedback[endpoints[1]] = scenario.pages;
    const result = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, context)], { encoding: "utf8",
      env: { ...preparationEnv, CF_TEST_COMMENTS: JSON.stringify(feedback), CF_TEST_ANCESTOR_STATUS: scenario.ancestorStatus ?? "0" } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(folder, "claude-review-range.txt"), "utf8"), scenario.range ? `${oldSha}..${sha}\n` : "full PR diff\n");
    assert.equal(readFileSync(join(folder, "claude-review-range.diff"), "utf8"), scenario.range ? "Changes since the earlier review\n" : "Full current PR diff\n");
    const gitCalls = readFileSync(preparationEnv.CF_TEST_GIT_CALLS, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    const ghCalls = readFileSync(preparationLog, "utf8").trim().split("\n").map(line => JSON.parse(line));
    const ancestry = scenario.range || scenario.ancestorStatus ? [["merge-base", "--is-ancestor", oldSha, sha]] : [];
    assert.deepEqual(gitCalls, [...ancestry, ["diff", "--no-ext-diff", "--no-textconv",
      scenario.range ? `${oldSha}..${sha}` : `${"d".repeat(40)}...${sha}`, "--"]]);
    assert.equal(ghCalls.some(call => call.args[0] === "pr"), false, "prepare diffs locally without the GitHub diff endpoint");
    assert.equal(JSON.parse(readFileSync(verdictPath, "utf8")).result, "skipped");
  });
  await t.test("full diff preparation succeeds when GitHub refuses the remote PR diff", () => {
    writeFileSync(preparationLog, "");
    const result = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, context)], { encoding: "utf8",
      env: { ...preparationEnv, CF_TEST_PR_DIFF_STATUS: "1" } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(folder, "claude-review-range.diff"), "utf8"), "Full current PR diff\n");
    const calls = readFileSync(preparationLog, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.equal(calls.some(call => call.args[0] === "pr"), false);
  });
  for (const ranged of [false, true]) await t.test(`preparation fails safely when the ${ranged ? "re-review" : "full PR"} diff cannot be read`, () => {
    const feedback = JSON.parse(preparationEnv.CF_TEST_COMMENTS);
    feedback[endpoints[1]] = ranged ? [[priorReview]] : [[]];
    const result = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, context)], { encoding: "utf8",
      env: { ...preparationEnv, CF_TEST_COMMENTS: JSON.stringify(feedback), CF_TEST_GIT_DIFF_STATUS: "1" } });
    assert.notEqual(result.status, 0);
    assert.equal(JSON.parse(readFileSync(verdictPath, "utf8")).result, "skipped");
  });
  await t.test("an empty feedback history records empty baselines", () => {
    const emptyOutput = join(folder, "empty-output");
    const result = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, context)], { encoding: "utf8",
      env: { ...preparationEnv, GITHUB_OUTPUT: emptyOutput, CF_TEST_COMMENTS: JSON.stringify(Object.fromEntries(endpoints.map(endpoint => [endpoint, [[]]]))) } });
    assert.equal(result.status, 0, result.stderr);
    const outputs = readFileSync(emptyOutput, "utf8");
    assert.match(outputs, /^inline_comment_ids=\[\]$/m);
    assert.match(outputs, /^review_ids=\[\]$/m);
    assert.match(outputs, /^issue_comment_ids=\[\]$/m);
  });
  await t.test("preparation fails before exposing approval tools when the initial skipped write fails", () => {
    const failedFolder = mkdtempSync(join(tmpdir(), "cf-claude-writer-failure-"));
    t.after(() => rmSync(failedFolder, { recursive: true, force: true }));
    writeFileSync(join(failedFolder, "jq"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const failedOutput = join(failedFolder, "outputs");
    const result = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, claudeContext("1", failedFolder, sha))], {
      encoding: "utf8", env: { ...preparationEnv, PATH: `${failedFolder}:${preparationEnv.PATH}`, RUNNER_TEMP: failedFolder, GITHUB_OUTPUT: failedOutput },
    });
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(failedOutput), false);
    assert.equal(existsSync(join(failedFolder, "claude-approve.sh")), false);
  });
  for (const failEndpoint of endpoints) await t.test(`preparation refuses unreadable feedback: ${failEndpoint}`, () => {
    const result = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, context)], {
      encoding: "utf8", env: { ...preparationEnv, CF_TEST_FAIL_ENDPOINT: failEndpoint },
    });
    assert.notEqual(result.status, 0);
  });
  await t.test("preparation refuses malformed feedback", () => {
    const result = spawnSync("/bin/bash", ["-e", "-c", renderClaudeInput(prepare.run, context)], {
      encoding: "utf8", env: { ...preparationEnv, CF_TEST_BAD_JSON: "1" },
    });
    assert.notEqual(result.status, 0);
  });
  for (const verdict of ["clean", "issues", "skipped"]) await t.test(`writer records ${verdict} with the fixed head and a literal reason`, () => {
    const reason = 'Reviewed previous..head; "quoted" \n $(touch should-not-exist)';
    const result = spawnSync(writer, [verdict, reason], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(readFileSync(verdictPath, "utf8")), { sha, result: verdict, reason });
  });
  for (const args of [[], ["clean"], ["clean", ""], ["unknown", "reason"], ["clean", "reason", "extra"]]) {
    await t.test(`writer rejects invalid arguments: ${JSON.stringify(args)}`, () => {
      const before = readFileSync(verdictPath, "utf8");
      const result = spawnSync(writer, args, { encoding: "utf8" });
      assert.notEqual(result.status, 0);
      assert.equal(readFileSync(verdictPath, "utf8"), before);
    });
  }
  const botComment = { id: 21, user: { login: "claude[bot]" }, created_at: "2026-12-02T12:00:01Z", commit_id: sha, body: "A finding" };
  const botReview = { ...botComment, id: 23, state: "COMMENTED", submitted_at: "2026-12-02T12:00:01Z" };
  type Scenario = { name: string; verdict?: unknown; rawVerdict?: string; heads?: string[]; conclusion?: string;
    inlineIds?: string; reviewIds?: string; issueIds?: string; endpoint?: string; pages?: object[][]; failEndpoint?: string; badJson?: boolean; rawFeedback?: string;
    postStatus?: number; status?: number; approved?: boolean; reason?: RegExp };
  const scenarios: Scenario[] = [
    { name: "clean verdict on head", approved: true },
    { name: "issues verdict", verdict: { sha, result: "issues", reason: "Found a bug" }, reason: /verdict.*issues/i },
    { name: "a missing behaviour test blocks approval", verdict: { sha, result: "issues", reason: "Important: No test for the changed behaviour" }, reason: /verdict.*issues/i },
    { name: "skipped verdict", verdict: { sha, result: "skipped", reason: "Already commented; diff not examined" }, reason: /verdict.*skipped/i },
    { name: "missing verdict", verdict: null, reason: /verdict.*missing/i },
    { name: "verdict for an old SHA", verdict: { sha: oldSha, result: "clean", reason: "Old diff" }, reason: /verdict.*head|verdict.*sha/i },
    ...["invalid JSON", "null", "[]", "{}", JSON.stringify([{ sha, result: "clean", reason: "Wrong shape" }]),
      JSON.stringify({ sha, result: "unknown", reason: "Unknown" }), JSON.stringify({ sha, result: "clean" }),
      JSON.stringify({ sha, result: "clean", reason: "" }), JSON.stringify({ sha, result: "clean", reason: 7 }),
      JSON.stringify({ sha, result: "clean", reason: "one" }) + "\n" + JSON.stringify({ sha, result: "clean", reason: "two" }),
    ].map(rawVerdict => ({ name: `invalid verdict: ${rawVerdict}`, rawVerdict, reason: /verdict/i })),
    { name: "newer push", heads: [oldSha], reason: /head changed/i },
    { name: "missing head", heads: [""], reason: /head changed/i },
    { name: "head moves during feedback checks", heads: [sha, oldSha], reason: /head changed/i },
    ...["failure", "cancelled", "skipped", ""].map(conclusion => ({ name: `review result: ${conclusion || "missing"}`, conclusion, reason: /review.*success/i })),
    ...["", "invalid", "null", "{}", "[null]", '["21"]'].flatMap(ids => [
      { name: `invalid inline baseline: ${ids}`, inlineIds: ids, reason: /baseline/i },
      { name: `invalid review baseline: ${ids}`, reviewIds: ids, reason: /baseline/i },
      { name: `invalid issue comment baseline: ${ids}`, issueIds: ids, reason: /baseline/i },
    ]),
    { name: "new inline comment on head", endpoint: endpoints[0], pages: [[botComment]], reason: /claude\[bot\].*comment|comment.*claude\[bot\]/i },
    { name: "new review on head", endpoint: endpoints[1], pages: [[botReview]], reason: /claude\[bot\].*review|review.*claude\[bot\]/i },
    { name: "new inline on a later page", endpoint: endpoints[0], pages: [[], [botComment]], reason: /comment/i },
    { name: "new review on a later page", endpoint: endpoints[1], pages: [[], [botReview]], reason: /review/i },
    { name: "existing pending review submitted during this run", endpoint: endpoints[1], pages: [[{ ...botReview, id: 6 }]], reason: /review/i },
    { name: "new inline with an older server clock", endpoint: endpoints[0], pages: [[{ ...botComment, created_at: "2026-12-02T11:00:00Z" }]], reason: /comment/i },
    { name: "new inline comment on another commit still blocks approval", endpoint: endpoints[0], pages: [[{ ...botComment, commit_id: oldSha }]], reason: /comment/i },
    { name: "new review on another commit still blocks approval", endpoint: endpoints[1], pages: [[{ ...botReview, commit_id: oldSha }]], reason: /review/i },
    { name: "new inline comment without a commit still blocks approval", endpoint: endpoints[0], pages: [[{ ...botComment, commit_id: null }]], reason: /comment/i },
    { name: "old inline comments on an earlier commit", endpoint: endpoints[0], pages: [[{ ...botComment, id: 20, commit_id: oldSha }]], approved: true },
    { name: "old reviews on an earlier commit", endpoint: endpoints[1], pages: [[{ ...botReview, id: 22, commit_id: oldSha }]], approved: true },
    { name: "old inline on head", endpoint: endpoints[0], pages: [[{ ...botComment, id: 20 }]], approved: true },
    { name: "old review on head", endpoint: endpoints[1], pages: [[{ ...botReview, id: 22 }]], approved: true },
    { name: "new top-level finding", endpoint: endpoints[2], pages: [[{ id: 25, user: { login: "claude[bot]" }, body: "A finding" }]], reason: /comment/i },
    { name: "new top-level clean summary also blocks approval", endpoint: endpoints[2], pages: [[{ id: 25, user: { login: "claude[bot]" }, body: "No issues found" }]], reason: /comment/i },
    { name: "marked workflow bot top-level summary does not block approval", endpoint: endpoints[2], pages: [[{ ...botComment, user: { login: "github-actions[bot]" }, body: "<!-- counterfact-review-summary -->\nClaude review: no issues found." }]], approved: true },
    { name: "marked workflow bot review summary does not block approval", endpoint: endpoints[1], pages: [[{ ...botReview, user: { login: "github-actions[bot]" }, body: "<!-- counterfact-review-summary -->\nClaude review: no issues found." }]], approved: true },
    { name: "marked Claude top-level comment still blocks approval", endpoint: endpoints[2], pages: [[{ ...botComment, body: "A finding quoting <!-- counterfact-review-summary -->" }]], reason: /comment/i },
    { name: "marked Claude review still blocks approval", endpoint: endpoints[1], pages: [[{ ...botReview, body: "A finding quoting <!-- counterfact-review-summary -->" }]], reason: /review/i },
    { name: "inline finding still blocks even with the summary marker", endpoint: endpoints[0], pages: [[{ ...botComment, body: "<!-- counterfact-review-summary -->\nA finding" }]], reason: /comment/i },
    { name: "new top-level comment on a later page", endpoint: endpoints[2], pages: [[], [{ id: 25, user: { login: "claude[bot]" } }]], reason: /comment/i },
    { name: "existing top-level findings do not block a clean re-review", endpoint: endpoints[2], pages: [[{ id: 24, user: { login: "claude[bot]" }, body: "An earlier finding" }]], approved: true },
    ...endpoints.map(endpoint => ({ name: `new human feedback: ${endpoint}`, endpoint, approved: true,
      pages: [[{ ...(endpoint === endpoints[0] ? botComment : botReview), user: { login: "fictional-reviewer" } }]] })),
    ...[pull, ...endpoints].map(failEndpoint => ({ name: `API error: ${failEndpoint}`, failEndpoint, reason: /unable to read/i })),
    { name: "malformed API response", badJson: true, reason: /invalid.*feedback/i },
    ...["null", "{}", "[null]", "[[{}]]"].map(rawFeedback => ({ name: `invalid feedback shape: ${rawFeedback}`, rawFeedback, reason: /invalid.*feedback/i })),
    { name: "approval fails", postStatus: 1, status: 1, approved: true },
  ];
  for (const scenario of scenarios) await t.test(scenario.name, () => {
    const log = join(folder, "calls.jsonl");
    writeFileSync(log, "");
    rmSync(verdictPath, { force: true });
    if (scenario.verdict !== null) writeFileSync(verdictPath, scenario.rawVerdict ?? JSON.stringify(scenario.verdict ?? { sha, result: "clean", reason: "Reviewed base..head and verified earlier fixes" }));
    const comments = Object.fromEntries(endpoints.map(endpoint => [endpoint, endpoint === scenario.endpoint ? scenario.pages : [[]]]));
    const env = Object.fromEntries(Object.entries({ ...job.env, ...approve.env }).map(([key, value]) => [key, renderClaudeInput(value, context)]));
    const result = spawnSync(command, [], {
      encoding: "utf8", env: { ...env, PATH: `${folder}:/usr/bin:/bin`, GH_TOKEN: "fictional-claude-app-token", RUNNER_TEMP: folder,
        REVIEW_CONCLUSION: scenario.conclusion ?? env.REVIEW_CONCLUSION,
        REVIEW_INLINE_COMMENT_IDS: scenario.inlineIds ?? env.REVIEW_INLINE_COMMENT_IDS, REVIEW_REVIEW_IDS: scenario.reviewIds ?? env.REVIEW_REVIEW_IDS,
        REVIEW_ISSUE_COMMENT_IDS: scenario.issueIds ?? env.REVIEW_ISSUE_COMMENT_IDS,
        CF_TEST_GH_CALLS: log, CF_TEST_HEADS: JSON.stringify(scenario.heads ?? [sha]), CF_TEST_COMMENTS: JSON.stringify(comments),
        CF_TEST_FAIL_ENDPOINT: scenario.failEndpoint, CF_TEST_BAD_JSON: scenario.badJson ? "1" : "0", CF_TEST_RAW_FEEDBACK: scenario.rawFeedback, CF_TEST_POST_STATUS: String(scenario.postStatus ?? 0) },
    });
    assert.equal(result.status, scenario.status ?? 0, result.stderr);
    const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as { args: string[]; token: string });
    for (const call of calls) assert.equal(call.token, "fictional-claude-app-token");
    const posts = calls.filter(call => call.args.includes("POST"));
    assert.equal(posts.length, scenario.approved ? 1 : 0, result.stdout);
    if (scenario.reason) assert.match(result.stdout, scenario.reason);
    if (!scenario.approved) return;
    for (const endpoint of endpoints) assert.ok(calls.some(call => call.args.includes(endpoint) && call.args.includes("--paginate") && call.args.includes("--slurp")), endpoint);
    assert.deepEqual(calls.at(-2)?.args, ["api", pull, "--jq", ".head.sha"], "recheck the head immediately before approving");
    const args = posts[0].args;
    assert.deepEqual(args.slice(0, 4), ["api", "--method", "POST", `${pull}/reviews`]);
    const fields: Record<string, string> = {};
    for (let i = 4; i < args.length; i += 2) {
      assert.equal(args[i], "-f");
      const [key, ...value] = args[i + 1].split("=");
      fields[key] = value.join("=");
    }
    assert.deepEqual(fields, { event: "APPROVE", commit_id: sha,
      body: `Automated review by the Claude code-review workflow of commit ${sha}. The review found no issues.` });
  });
});

// Evaluate the subset of GitHub expressions used by these workflow checks.
function evaluate(expression: string | boolean, context: Record<string, unknown>) {
  if (typeof expression === "boolean") return expression;
  // GitHub expressions escape a quote by doubling it.
  const javascript = expression.replace(/^\$\{\{\s*|\s*\}\}$/g, "")
    .replace(/'((?:[^']|'')*)'/g, (_, value: string) => JSON.stringify(value.replace(/''/g, "'")))
    .replace(/\boutputs\.([\w-]+)/g, (_, key: string) => `outputs[${JSON.stringify(key)}]`)
    .replace(/\bneeds\.([\w-]+)/g, (_, key: string) => `needs[${JSON.stringify(key)}]`);
  return runInNewContext(javascript, context);
}
