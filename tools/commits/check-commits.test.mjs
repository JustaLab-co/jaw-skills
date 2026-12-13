// from ci-checks@023fc5b tests/check-commits.test.mjs
// Tests check-commits.mjs: each rule on its own, the owner and merge
// scoping, and the CLI end to end against a stub gh that prints fixture
// commits as JSON lines.
// Usage: node --test tools/commits/check-commits.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RULES, evaluate } from './check-commits.mjs';

const SCRIPT = fileURLToPath(new URL('./check-commits.mjs', import.meta.url));
const OPTIONS = { owner: 'mariano-aguero', types: ['feat', 'fix', 'ci'], scopes: [], block: [] };
const commit = (message, overrides = {}) => ({ sha: 'abcdef1234', message, author: 'mariano-aguero', parents: 1, ...overrides });
const failing = (c, options = OPTIONS) => evaluate(c, options).filter((r) => r.message).map((r) => r.rule);

test('given a clean owner commit, when evaluated, then every rule runs and none flags it', () => {
  const results = evaluate(commit('feat(cli): add a flag\n'), OPTIONS);
  assert.deepEqual(results.map((r) => r.rule), ['header', 'subject-max-words', 'body-empty', 'ai-attribution']);
  assert.deepEqual(failing(commit('feat(cli): add a flag\n')), []);
});

test('given a subject that is not conventional, when checked, then header says so', () => {
  const expected = 'The subject is not "type(scope): description".';
  assert.equal(RULES.header('add a flag', OPTIONS), expected);
  assert.equal(RULES.header('feat(cli) add a flag', OPTIONS), expected);
  assert.equal(RULES.header('feat(cli):  add a flag', OPTIONS), expected);
  assert.equal(RULES.header('feat(cli):add a flag', OPTIONS), expected);
  assert.equal(RULES.header('please fix: add a flag', OPTIONS), expected);
  assert.equal(RULES.header('fix(a)(b): add a flag', OPTIONS), expected);
});

test('given a breaking marker, no scope, CRLF or a capital inside, when checked, then header passes', () => {
  assert.equal(RULES.header('fix: add a flag\r\n', OPTIONS), null);
  assert.equal(RULES.header('fix: add an API key', OPTIONS), null);
  assert.equal(RULES.header('fix(api): add a flag', {}), null, 'no scope list accepts any scope');
  assert.equal(RULES.header('feat(cli)!: drop the old flag', OPTIONS), null);
  assert.equal(RULES.header('ci: pin actions', OPTIONS), null);
});

test('given a one-letter acronym joined to a symbol, when checked, then header passes', () => {
  for (const subject of ['fix: I/O retries', 'feat: A/B test flag', 'feat: C++ bindings', 'fix: X.509 parsing', 'fix: C# client', 'test: E2E retries']) {
    assert.equal(RULES.header(subject, {}), null, subject);
  }
  const joined = ['fix: X-Forwarded-For parsing', 'fix: T-SQL dialect', 'fix: C-style casts', 'fix: X_API_KEY env', 'fix: R&D flag', 'fix: Q&A page', 'fix: U.S. dates'];
  for (const subject of joined) {
    assert.equal(RULES.header(subject, {}), null, subject);
  }
  for (const subject of ['fix: I', "fix: I'm adding retries", "fix: I'll drop it", 'fix: A, b and c', 'fix: I.']) {
    assert.equal(RULES.header(subject, {}), 'The description starts with a capital letter.', subject);
  }
});

test('given a type outside the list, when checked, then header names the type and the list', () => {
  assert.equal(RULES.header('wip(cli): add a flag', OPTIONS), 'The type "wip" is not one of feat, fix, ci.');
  assert.equal(RULES.header('chore: tidy', {}), null, 'the default list has chore');
  assert.match(RULES.header('wip: tidy', {}), /feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert\.$/);
});

test('given a scope list, when the scope is outside it, then header flags it, and no scope passes', () => {
  const options = { ...OPTIONS, scopes: ['cli', 'mcp'] };
  assert.equal(RULES.header('fix(api): add a flag', options), 'The scope "api" is not one of cli, mcp.');
  assert.equal(RULES.header('fix(mcp): add a flag', options), null);
  assert.equal(RULES.header('fix: add a flag', options), null);
  assert.equal(RULES.header('fix(api): add a flag', OPTIONS), null, 'an empty list accepts any scope');
});

test('given a scope list, when the scope joins parts with / \\ or a comma, then each part is checked as commitlint does', () => {
  const options = { ...OPTIONS, scopes: ['cli', 'mcp'] };
  for (const scope of ['cli,mcp', 'cli, mcp', 'cli/mcp', 'cli\\mcp']) {
    assert.equal(RULES.header(`fix(${scope}): add a flag`, options), null, scope);
  }
  assert.equal(RULES.header('fix(cli,api): add a flag', options), 'The scope "api" is not one of cli, mcp.');
  assert.equal(RULES.header('fix(cli/ mcp): add a flag', options), 'The scope " mcp" is not one of cli, mcp.');
  assert.equal(RULES.header('fix(cli,  mcp): add a flag', options), 'The scope " mcp" is not one of cli, mcp.');
  assert.equal(RULES.header('fix(cli,\tmcp): add a flag', options), 'The scope "\tmcp" is not one of cli, mcp.');
  assert.equal(RULES.header('fix(cli,): add a flag', options), 'The scope "" is not one of cli, mcp.');
  assert.equal(RULES.header('fix(api, web): add a flag', OPTIONS), null, 'an empty list accepts any scope');
  const whole = { ...OPTIONS, scopes: ['@org/pkg', 'ci/cd', 'cli'] };
  assert.equal(RULES.header('fix(@org/pkg): add a flag', whole), null, 'the whole scope may be listed');
  assert.equal(RULES.header('fix(ci/cd): add a flag', whole), null);
  assert.equal(RULES.header('fix(@org/pkg,cli): add a flag', whole), 'The scope "@org" is not one of @org/pkg, ci/cd, cli.');
});

test('given a capitalized description or a trailing period, when checked, then header flags each', () => {
  assert.equal(RULES.header('fix: Add a flag', OPTIONS), 'The description starts with a capital letter.');
  assert.equal(RULES.header('fix: add a flag.', OPTIONS), 'The description ends with a period.');
  assert.equal(RULES.header('fix: wait...', OPTIONS), 'The description ends with a period.');
  assert.equal(RULES.header('fix: Api change', OPTIONS), 'The description starts with a capital letter.');
  assert.equal(RULES.header('fix: A new flag', OPTIONS), 'The description starts with a capital letter.');
  assert.equal(RULES.header('fix: I think so', OPTIONS), 'The description starts with a capital letter.');
  assert.equal(RULES.header('fix: API change', OPTIONS), null, 'an acronym may open the description');
  assert.equal(RULES.header('fix: rename to Foo', OPTIONS), null);
  assert.equal(RULES.header('fix: bump to v1.2.3 now', OPTIONS), null);
});

test('given a subject over 10 words, when checked, then subject-max-words counts the prefix', () => {
  assert.equal(RULES['subject-max-words']('fix(mcp): one two three four five six seven eight nine'), null);
  assert.equal(
    RULES['subject-max-words']('fix(mcp): one two three four five six seven eight nine ten'),
    'The subject has 11 words; the limit is 10.',
  );
  assert.equal(RULES['subject-max-words']('fix(mcp):   one two  three\nfour five six seven eight nine ten eleven'), null);
});

test('given a scope with a space after its comma, when counting words, then type and scope are one word', () => {
  assert.equal(RULES['subject-max-words']('fix(cli, mcp): one two three four five six seven eight nine'), null);
  assert.equal(RULES['subject-max-words']('fix(cli, mcp)!: one two three four five six seven eight nine'), null);
  assert.equal(RULES['subject-max-words']('fix(cli, mcp, deps): one two three four five six seven eight nine'), null);
  assert.match(RULES['subject-max-words']('fix(cli, mcp): one two three four five six seven eight nine ten'), /11 words/);
  assert.match(RULES['subject-max-words']('fix: one two three four five six seven eight call(a, b)'), /11 words/, 'only the leading scope is one word');
  assert.equal(RULES['subject-max-words']('fix(cli, mcp): one two three four five six seven eight nine '), null, 'a trailing space is no word');
  assert.match(RULES['subject-max-words']('fix(a whole sentence in the scope): one two three four five'), /11 words/, 'other spaces split words');
});

test('given a squash suffix, when counting words, then " (#N)" at the end does not count', () => {
  assert.equal(RULES['subject-max-words']('fix(mcp): one two three four five six seven eight nine (#22)'), null);
  assert.match(RULES['subject-max-words']('fix(mcp): one two three four five six seven eight nine (#22) x'), /12 words/);
  assert.equal(RULES['subject-max-words']('fix(mcp): one two three four five six seven eight nine  (#22)'), null);
});

test('given a body or a trailer, when checked, then body-empty flags it, and blank lines pass', () => {
  assert.equal(RULES['body-empty']('fix: a\n\nmore detail'), 'The message has a body.');
  assert.equal(RULES['body-empty']('fix: a\n\nCo-authored-by: Ghadi <g@example.com>'), 'The message has a body.');
  assert.equal(RULES['body-empty']('fix: a\r\n\r\n  \n'), null);
  assert.equal(RULES['body-empty']('fix: a'), null);
  assert.equal(RULES['body-empty']('fix: a\nno blank line'), 'The message has a body.');
});

test('given AI trailers, footers or session links, when checked, then ai-attribution quotes the line', () => {
  const flag = RULES['ai-attribution'];
  assert.equal(
    flag('fix: a\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>'),
    'AI attribution or a session link: "Co-Authored-By: Claude Opus <noreply@anthropic.com>".',
  );
  assert.match(flag('fix: a\n\nClaude-Session: abc'), /Claude-Session: abc/);
  assert.match(flag('fix: a\n\nClaude-Session:abc'), /Claude-Session:abc/);
  assert.match(flag('fix: a\n\nClaude-Session : abc'), /Claude-Session : abc/);
  assert.match(flag('fix: a\n\nCo-Authored-By : Claude <x@y>'), /Co-Authored-By : Claude/);
  assert.match(flag('fix: a\n\nCo-authored-by:Claude <noreply@anthropic.com>'), /Co-authored-by:Claude/);
  assert.equal(flag('fix: a\n\n  co-authored-by: GitHub Copilot <x@y>'), 'AI attribution or a session link: "co-authored-by: GitHub Copilot <x@y>".');
  assert.match(flag('fix: a\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)'), /Generated with/);
  assert.match(flag('fix: a\n\nsee https://claude.ai/code/session_01AbC'), /session_01AbC/);
  assert.match(flag('fix: see claude.ai/code/session_x'), /session_x/, 'the subject is read too');
  assert.match(flag('fix: a\n\nGenerated-by: Claude'), /Generated-by: Claude/);
  assert.match(flag('fix: a\n\nAssisted-by: Claude Opus'), /Assisted-by: Claude Opus/);
  assert.match(flag('fix: a\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>'), /Cursor Agent/);
  assert.match(flag('fix: a\n\nCo-authored-by: cursoragent <cursoragent@cursor.com>'), /cursoragent/);
});

test('given human trailers or AI words outside a trailer, when checked, then ai-attribution passes', () => {
  const flag = RULES['ai-attribution'];
  assert.equal(flag('fix: a\n\nCo-authored-by: Ghadi Mhawej <ghadi@justalab.co>'), null);
  assert.equal(flag('fix(mcp): handle the cursor at the end'), null);
  assert.equal(flag('fix: a\n\nthe cursor moved, generated by hand'), null);
  assert.equal(flag('fix: a\n\nGenerated with care'), null);
  assert.equal(flag('fix: a\n\nwe asked about claude: it is fine'), null, 'only a line that starts as a trailer');
  assert.equal(flag('feat: add gemini provider'), null, 'the subject may name a tool');
  assert.equal(flag('ci: bump codex action\n\nRefs: openai/openai-node#12'), null);
  assert.equal(flag('fix: a\n\nCo-authored-by: Devin Smith <d@example.com>\nCo-authored-by: Ana Cursor <a@example.com>'), null);
  assert.equal(flag('fix: drop the session_ cookie'), null);
  assert.equal(flag('fix: a\n\nUser-Session handling: claude'), null);
  assert.equal(flag('fix: a\n\nsee the x-session: header'), null);
  assert.equal(flag('fix: a\n\nnot co-authored-by: Claude'), null);
  assert.equal(flag('fix: a\n\nSigned-off-by: Jane Doe <jane@anthropic.com>'), null);
  assert.equal(flag('fix: a\n\nReviewed-by: Sam <sam@openai.com>'), null);
});

test('given a teammate, a merge, or an unlinked author, when evaluated, then no rule runs', () => {
  const bad = 'Bad subject.\n\nCo-Authored-By: Claude <noreply@anthropic.com>';
  assert.deepEqual(evaluate(commit(bad, { author: 'nikhilkumar1612' }), OPTIONS), []);
  assert.deepEqual(evaluate(commit(bad, { parents: 2 }), OPTIONS), []);
  assert.deepEqual(evaluate(commit(bad, { author: null }), OPTIONS), []);
  assert.equal(failing(commit(bad, { author: 'Mariano-Aguero' })).length, 3, 'logins compare case-insensitively');
});

test('given a rule in block, when evaluated, then only that rule blocks', () => {
  const results = evaluate(commit('fix: a\n\nbody'), { ...OPTIONS, block: ['body-empty'] });
  assert.deepEqual(results.map((r) => r.mode), ['warn', 'warn', 'block', 'warn']);
});

// The CLI, against a stub gh that prints the fixture commits and records its
// arguments.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-commits-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(commits, args, { event = { pull_request: { number: 9 } }, ghExit = 0 } = {}) {
  const bin = fs.mkdtempSync(path.join(dir, 'bin-'));
  fs.writeFileSync(path.join(bin, 'commits.jsonl'), commits.map((c) => JSON.stringify(c)).join('\n') + '\n');
  fs.writeFileSync(
    path.join(bin, 'gh'),
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${bin}/args"\n[ ${ghExit} -eq 0 ] || { echo 'HTTP 500' >&2; exit 1; }\ncat "${bin}/commits.jsonl"\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(bin, 'event.json'), JSON.stringify(event));
  const summary = path.join(bin, 'summary.md');
  const result = spawnSync('node', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_REPOSITORY: 'acme/app',
      GITHUB_EVENT_PATH: path.join(bin, 'event.json'),
      GITHUB_STEP_SUMMARY: summary,
    },
  });
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  return { ...result, args: read(path.join(bin, 'args')).trim().split('\n'), summary: read(summary) };
}

const CLEAN = commit('feat(cli): add a flag');
const TEAMMATE = commit('WIP', { sha: '2222222aaa', author: 'ghadi8' });
const BODY = commit('fix: a 100% fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>', { sha: '1111111aaa' });

test('given a PR run, when commits break rules, then it warns per finding and exits 0', () => {
  const { status, stdout, summary, args } = run([CLEAN, TEAMMATE, BODY], ['--owner', 'mariano-aguero']);
  assert.equal(status, 0);
  assert.deepEqual(args, ['api', '--paginate', 'repos/acme/app/pulls/9/commits', '--jq', args[4]]);
  assert.match(stdout, /^::warning title=Commits: body-empty::1111111 fix: a 100%25 fix: The message has a body\.$/m);
  assert.match(stdout, /^::warning title=Commits: ai-attribution::1111111 /m);
  assert.doesNotMatch(stdout, /2222222/);
  assert.match(stdout, /Checked 2 of 3 commits in #9: 2 findings\./);
  assert.match(summary, /^\| 1111111 \| body-empty \| warn \| The message has a body\. \|$/m);
  assert.ok(summary.startsWith('### Commits\n\n| Commit | Rule | Mode | Result |\n|---|---|---|---|\n| 1111111 |'));
});

test('given a block rule before a warn rule, when both flag, then the job still fails', () => {
  assert.equal(run([BODY], ['--owner', 'mariano-aguero', '--block', 'body-empty']).status, 1);
});

test('given rules in --block, when a commit breaks them, then they are errors and exit 1', () => {
  const { status, stdout } = run([BODY], ['--owner', 'mariano-aguero', '--block', 'ai-attribution, header']);
  assert.equal(status, 1);
  assert.match(stdout, /^::error title=Commits: ai-attribution::/m);
  assert.match(stdout, /^::warning title=Commits: body-empty::/m);
  assert.equal(run([CLEAN], ['--owner', 'mariano-aguero', '--block', 'ai-attribution']).status, 0);
});

test('given clean commits, when run, then it writes no summary and says what it checked', () => {
  const { status, stdout, summary } = run([CLEAN, commit('Merge branch main', { parents: 2 })], ['--owner', 'mariano-aguero']);
  assert.equal(status, 0);
  assert.equal(summary, '');
  assert.match(stdout, /Checked 1 of 2 commits in #9: 0 findings\./);
});

test('given a commit with no linked user, when run, then it says it was not checked', () => {
  const { stdout } = run([commit('x', { author: null, sha: '3333333aaa' })], ['--owner', 'mariano-aguero']);
  assert.match(stdout, /3333333 has no linked GitHub user, so it is not checked\./);
  assert.match(stdout, /^::notice title=Commits::No commit in #9 is by mariano-aguero, so none was checked\.$/m);
  assert.doesNotMatch(run([CLEAN], ['--owner', 'mariano-aguero']).stdout, /::notice/);
  assert.doesNotMatch(run([], ['--owner', 'mariano-aguero']).stdout, /::notice/);
});

test('given a summary row with a pipe, when written, then the pipe is escaped', () => {
  const { summary } = run([commit('fix: a|b\n\nCo-Authored-By: Claude | x')], ['--owner', 'mariano-aguero', '--types', 'feat']);
  assert.match(summary, /^\| abcdef1 \| ai-attribution \| warn \| AI attribution or a session link: "Co-Authored-By: Claude \\\| x"\. \|$/m);
  assert.match(summary, /The type "fix" is not one of feat\. \|$/m);
  assert.match(summary, /\| abcdef1 \| header \| warn \|/);
  const scoped = run([commit('fix(a|b): x')], ['--owner', 'mariano-aguero', '--scopes', 'cli']).summary;
  assert.match(scoped, /The scope "a\\\|b" is not one of cli\. \|$/m);
});

test('given a carriage return in a subject, when annotated, then it cannot start a command', () => {
  const { stdout } = run([commit('Bad\r::error::x')], ['--owner', 'mariano-aguero']);
  assert.match(stdout, /^::warning title=Commits: header::abcdef1 Bad%0D::error::x: /m);
});

test('given replay, when run, then it reads the branch commits and prints counts per rule', () => {
  const { status, stdout, args } = run(
    [CLEAN, BODY, TEAMMATE],
    ['--replay', 'acme/app', '--since', '2026-10-27', '--ref', 'main', '--owner', 'mariano-aguero'],
  );
  assert.equal(status, 0);
  assert.equal(args[2], 'repos/acme/app/commits?author=mariano-aguero&since=2026-10-27T00%3A00%3A00Z&per_page=100&sha=main');
  assert.match(stdout, /^### Commits replay: acme\/app main, 2 commits by mariano-aguero since 2026-10-27$/m);
  assert.match(stdout, /^\| body-empty \| 1 \| 1111111 \|$/m);
  assert.match(stdout, /^\| header \| 0 \| {2}\|$/m);
  assert.match(stdout, /^\| Rule \| Flagged \| Commits \|\n\|---\|---\|---\|$/m);
});

test('given replay without --ref, when run, then it reads the default branch', () => {
  const { stdout, args } = run([], ['--replay', 'acme/app', '--since', '2026-10-27', '--owner', 'x']);
  assert.doesNotMatch(args[2], /sha=/);
  assert.match(stdout, /acme\/app default branch, 0 commits/);
});

test('given bad input, when run, then it exits 2 with the reason', () => {
  const owner = ['--owner', 'mariano-aguero'];
  const cases = [
    [[], {}, /--owner is required/],
    [[...owner, '--block', 'nope,body-empty,nada'], {}, /Unknown rule in --block: nope, nada\./],
    [[...owner, '--replay', 'acme/app'], {}, /--replay needs --since YYYY-MM-DD\./],
    [[...owner, '--replay', 'acme/app', '--since', '27-10-2026'], {}, /--replay needs --since/],
    [[...owner, '--replay', 'acme/app', '--since', '2026-10-271'], {}, /--replay needs --since/],
    [[...owner, '--replay', 'acme/app', '--since', 'x2026-10-27'], {}, /--replay needs --since/],
    [owner, { event: { push: {} } }, /no pull_request/],
    [owner, { ghExit: 1 }, /HTTP 500/],
  ];
  for (const [args, opts, reason] of cases) {
    const { status, stderr } = run([CLEAN], args, opts);
    assert.equal(status, 2, `${args.join(' ')}`);
    assert.match(stderr, reason);
  }
});
