import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker } from '../mods/pr-flow/tracker.js';
import { createGh, cleanRunLog, parsePrUrl, parseRemote, parseWorktrees, runIdFromUrl } from '../mods/pr-flow/gh.js';
import { sanitize } from '../mods/pr-flow/text.js';

const URL = 'https://github.com/o/r/pull/7';
function setup({ prs = {}, onBranch = { 'o/r:feat': URL }, mine = null, archived = [], stored = {} } = {}) {
  const calls = { discover: 0, fetch: 0, mine: 0 };
  let clock = 1_000_000;
  const gh = {
    discover: async (repo, branch) => { calls.discover += 1; return onBranch[`${repo}:${branch}`] ?? null; },
    fetchPr: async (url) => { calls.fetch += 1; return { url, title: 'T‮', body: '', state: 'OPEN', headRefOid: 'a', headRefName: 'feat', statusCheckRollup: [], updatedAt: '2026-01-01T00:00:00Z', ...prs[url] }; },
    fetchThreads: async (url) => ({ threads: [], headCommittedAt: null, archived: archived.includes(url) }),
    mine: async () => { calls.mine += 1; return mine ?? []; },
  };
  const saved = {};
  const tracker = createTracker({
    gh, settings: { pollMs: 30_000, ciWaitMs: 120_000, aiChecks: [], mine: mine !== null }, now: () => clock,
    remoteOf: async () => 'o/r',
    store: { load: () => structuredClone(stored), save: (d) => Object.assign(saved, { d }) },
  });
  return { tracker, calls, saved, advance: (ms) => { clock += ms; } };
}
const agent = (over = {}) => ({ address: 't1', status: 'working', cwd: '/w', branch: 'feat', ...over });

test('an agent on a branch with a PR makes it appear, with that agent attached', async () => {
  const { tracker, saved } = setup();
  await tracker.tick([agent()]);
  const [card] = tracker.cards();
  assert.equal(card.number, 7);
  assert.equal(card.agent.address, 't1');
  assert.ok(saved.d[URL]);
});

test('untrusted titles are cleaned', async () => {
  const { tracker } = setup();
  await tracker.tick([agent()]);
  assert.equal(tracker.cards()[0].pr.title, 'T');
  assert.equal(sanitize('\u001b[31mred\u001b[0m\u0007'), 'red');
});

test('an agent on a branch with no PR asks again only after the wait', async () => {
  const { tracker, calls, advance } = setup({ onBranch: {} });
  await tracker.tick([agent()]);
  await tracker.tick([agent()]);
  assert.equal(calls.discover, 1);
  advance(31_000);
  await tracker.tick([agent()]);
  assert.equal(calls.discover, 2);
});

test('idle agents are asked less often than working ones', async () => {
  const { tracker, calls, advance } = setup({ onBranch: {} });
  await tracker.tick([agent({ status: 'idle' })]);
  advance(31_000);
  await tracker.tick([agent({ status: 'idle' })]);
  assert.equal(calls.discover, 1);
});

test('an agent finishing looks for a new PR right away', async () => {
  const { tracker, calls } = setup({ onBranch: {} });
  await tracker.tick([agent()]);
  await tracker.tick([agent({ status: 'done' })]);
  assert.equal(calls.discover, 2);
});

test('two agents on one branch ask once, and the working one is shown', async () => {
  const { tracker, calls } = setup({ onBranch: {} });
  await tracker.tick([agent({ status: 'idle' }), agent({ address: 't2' })]);
  assert.equal(calls.discover, 1);
});

test('a PR stays after its agent exits, and refreshes less often', async () => {
  const { tracker, calls, advance } = setup();
  await tracker.tick([agent()]);
  const before = calls.fetch;
  advance(31_000);
  await tracker.tick([]);
  assert.equal(calls.fetch, before);
  assert.equal(tracker.cards()[0].agent, null);
  advance(90_000);
  await tracker.tick([]);
  assert.equal(calls.fetch, before + 1);
});

test('closed PRs leave, merged ones stay a day, and a merged PR stops polling', async () => {
  const closed = setup({ prs: { [URL]: { state: 'CLOSED' } } });
  await closed.tracker.tick([agent()]);
  assert.equal(closed.tracker.cards().length, 0);
  const merged = setup({ prs: { [URL]: { state: 'MERGED', mergedAt: new Date(1_000_000).toISOString() } } });
  await merged.tracker.tick([agent()]);
  const fetched = merged.calls.fetch;
  merged.advance(60_000);
  await merged.tracker.tick([agent({ status: 'idle' })]);
  assert.equal(merged.tracker.cards().length, 1);
  assert.equal(merged.calls.fetch, fetched);
});

test('without `mine`, PRs without an agent are not searched for', async () => {
  const { tracker, calls } = setup({ onBranch: {} });
  await tracker.tick([]);
  assert.equal(calls.mine, 0);
  assert.equal(tracker.cards().length, 0);
});

test('with `mine`, your open PRs are listed without an agent, and searched again only after a while', async () => {
  const other = 'https://github.com/o/s/pull/3';
  const { tracker, calls, advance } = setup({ onBranch: {}, mine: [other, `${URL}/files`] });
  await tracker.tick([]);
  assert.deepEqual(tracker.cards().map((c) => c.number).sort(), [3, 7]);
  assert.equal(tracker.cards()[0].agent, null);
  advance(60_000);
  await tracker.tick([]);
  assert.equal(calls.mine, 1);
  advance(5 * 60_000);
  await tracker.tick([]);
  assert.equal(calls.mine, 2);
  assert.equal(tracker.cards().length, 2);
});

test('with `mine`, a PR an agent also sits on is listed once, with the agent', async () => {
  const { tracker } = setup({ mine: [URL] });
  await tracker.tick([agent()]);
  assert.equal(tracker.cards().length, 1);
  assert.equal(tracker.cards()[0].agent.address, 't1');
});

test('with `mine`, a PR in an archived repo leaves the list and an open repo\'s PR stays', async () => {
  const old = 'https://github.com/o/gone/pull/3';
  const { tracker, saved } = setup({ onBranch: {}, mine: [URL, old], archived: [old] });
  await tracker.tick([]);
  assert.deepEqual(tracker.cards().map((c) => c.number), [7]);
  assert.ok(saved.d[URL]);
  assert.equal(saved.d[old], undefined);
});

test('an agent on a branch of an archived repo does not bring its PR back after it leaves', async () => {
  const { tracker, calls, advance } = setup({ archived: [URL] });
  await tracker.tick([agent()]);
  assert.equal(tracker.cards().length, 0);
  const seen = { discover: calls.discover, fetch: calls.fetch };
  advance(10 * 60_000);
  await tracker.tick([agent()]);
  assert.equal(tracker.cards().length, 0);
  assert.equal(calls.fetch, seen.fetch);
  assert.ok(calls.discover > seen.discover);
});

test('a repo seen archived is checked again after an hour, and its PR comes back once unarchived', async () => {
  const archived = [URL];
  const { tracker, advance } = setup({ archived });
  await tracker.tick([agent()]);
  assert.equal(tracker.cards().length, 0);
  archived.length = 0;
  advance(30 * 60_000);
  await tracker.tick([agent()]);
  assert.equal(tracker.cards().length, 0);
  advance(31 * 60_000);
  await tracker.tick([agent()]);
  assert.equal(tracker.cards().length, 1);
});

test('a saved PR whose repo was archived since leaves the list at its next refresh', async () => {
  const old = 'https://github.com/o/gone/pull/3';
  const entry = (url, repo, number) => ({ url, repo, number, branch: 'x', headSha: '', headSeenAt: 0 });
  const { tracker, saved } = setup({ onBranch: {}, archived: [old], stored: { [URL]: entry(URL, 'o/r', 7), [old]: entry(old, 'o/gone', 3) } });
  await tracker.tick([]);
  assert.deepEqual(tracker.cards().map((c) => c.number), [7]);
  assert.equal(saved.d[old], undefined);
});

test('a gh failure keeps the row and reports the message', async () => {
  const { tracker } = setup();
  tracker.track(URL, 'feat');
  const failing = createTracker({
    gh: { discover: async () => null, fetchPr: async () => { throw new Error('auth required'); }, fetchThreads: async () => ({ threads: [] }) },
    settings: { pollMs: 1, ciWaitMs: 1, aiChecks: [] }, remoteOf: async () => 'o/r',
    store: { load: () => ({ [URL]: { url: URL, repo: 'o/r', number: 7, branch: 'feat', headSha: '', headSeenAt: 0 } }), save() {} },
  });
  await failing.tick([]);
  assert.equal(failing.cards()[0].loading, true);
  assert.equal(failing.lastError(), 'auth required');
});

test('createGh only ever calls read commands', async () => {
  const seen = [];
  const gh = createGh(async (cmd, args) => { seen.push([cmd, ...args].join(' ')); return { code: 0, stdout: (args[0] === 'pr' && args[1] === 'list') || args[0] === 'search' ? '[]' : '{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[]},"commits":{"nodes":[]}}}}}', stderr: '' }; });
  await gh.discover('o/r', 'feat'); await gh.mine(); await gh.fetchPr(URL); await gh.fetchThreads(URL); await gh.fetchDiff(URL); await gh.failedLog('o/r', '1'); await gh.authOk();
  for (const line of seen) assert.match(line, /^gh (pr (list|view|diff)|search prs|api graphql|run view|auth status)\b/);
  assert.ok(seen.some((l) => l.startsWith('gh search prs ') && l.includes(' --archived=false ')));
  assert.ok(!seen.some((l) => /mutation|--method|--web/.test(l)));
});

test('createGh reports whether the PR\'s repo is archived', async () => {
  const reply = (isArchived) => createGh(async () => ({ code: 0, stdout: JSON.stringify({ data: { repository: { isArchived, pullRequest: { reviewThreads: { nodes: [] }, commits: { nodes: [] } } } } }), stderr: '' }));
  assert.equal((await reply(true).fetchThreads(URL)).archived, true);
  assert.equal((await reply(false).fetchThreads(URL)).archived, false);
});

test('createGh merges only the shown commit, with a known method', async () => {
  const seen = [];
  const gh = createGh(async (cmd, args) => { seen.push([cmd, ...args].join(' ')); return { code: 0, stdout: '', stderr: '' }; });
  await gh.merge(URL, 'squash', 'abc');
  assert.deepEqual(seen, [`gh pr merge ${URL} --squash --match-head-commit abc`]);
  await assert.rejects(gh.merge(URL, 'admin', 'abc'), /unknown merge method/);
  assert.equal(seen.length, 1);
});

test('createGh posts a review comment on one line, keeping the text literal', async () => {
  const seen = [];
  const gh = createGh(async (cmd, args) => { seen.push([cmd, ...args]); return { code: 0, stdout: '', stderr: '' }; });
  await gh.comment(URL, { commitId: 'abc', path: 'src/a.js', line: 5, side: 'LEFT', body: '@file `$(x)`' });
  assert.deepEqual(seen, [['gh', 'api', '-X', 'POST', 'repos/o/r/pulls/7/comments', '-f', 'body=@file `$(x)`', '-f', 'commit_id=abc', '-f', 'path=src/a.js', '-F', 'line=5', '-f', 'side=LEFT']]);
});

test('createGh turns a failed command into an error with its message', async () => {
  const gh = createGh(async () => ({ code: 1, stdout: '', stderr: 'nope' }));
  await assert.rejects(gh.fetchDiff(URL), /nope/);
});

test('parsers', () => {
  assert.equal(parsePrUrl(`${URL}/files`).number, 7);
  assert.equal(parsePrUrl('https://evil.example/o/r/pull/7'), null);
  assert.equal(parseRemote('git@github.com:o/r.git'), 'o/r');
  assert.equal(parseRemote('https://gitlab.com/o/r'), null);
  assert.equal(runIdFromUrl('https://github.com/o/r/actions/runs/55/job/1'), '55');
  assert.equal(cleanRunLog('job\tstep\t2026-01-01T00:00:00.000Z boom\n##[group]x'), 'boom');
  // GitHub starts a log with a byte order mark, and marks errors with a prefix.
  assert.equal(cleanRunLog('unit\tRun\t\ufeff2026-11-03T15:32:58.7760071Z ##[group]Run\nunit\tRun\t2026-11-03T15:32:59.0Z ##[error]Process failed'), 'Process failed');
});

function worktreeSetup({ open = [{ url: 'https://github.com/o/r/pull/9', branch: 'wt' }], trees = { '/w': ['main', 'wt'] } } = {}) {
  const calls = { openPrs: 0, discover: 0 };
  let clock = 1_000_000;
  const gh = {
    discover: async () => { calls.discover += 1; return null; },
    openPrs: async () => { calls.openPrs += 1; return open; },
    fetchPr: async (url) => ({ url, title: 'T', body: '', state: 'OPEN', headRefOid: 'a', headRefName: 'wt', statusCheckRollup: [], updatedAt: '2026-01-01T00:00:00Z' }),
    fetchThreads: async () => ({ threads: [], headCommittedAt: null }),
  };
  const tracker = createTracker({
    gh, settings: { pollMs: 30_000, ciWaitMs: 120_000, aiChecks: [] }, now: () => clock,
    remoteOf: async () => 'o/r', worktreesOf: async (cwd) => trees[cwd] ?? [],
    store: { load: () => ({}), save: () => {} },
  });
  return { tracker, calls, advance: (ms) => { clock += ms; } };
}

test('a PR from a worktree branch appears, with the agent of that repo attached', async () => {
  const { tracker } = worktreeSetup();
  await tracker.tick([agent({ branch: 'main' })]);
  const [card] = tracker.cards();
  assert.equal(card.number, 9);
  assert.equal(card.agent.address, 't1');
});

test('worktree PRs cost one call per repo, and wait like branch discovery', async () => {
  const { tracker, calls, advance } = worktreeSetup({ open: [] });
  await tracker.tick([agent({ branch: 'main' }), agent({ address: 't2', branch: 'main' })]);
  assert.equal(calls.openPrs, 1);
  await tracker.tick([agent({ branch: 'main' })]);
  assert.equal(calls.openPrs, 1);
  advance(31_000);
  await tracker.tick([agent({ branch: 'main' })]);
  assert.equal(calls.openPrs, 2);
});

test('no worktree besides the agent\'s own branch asks nothing', async () => {
  const { tracker, calls } = worktreeSetup({ trees: { '/w': ['main'] } });
  await tracker.tick([agent({ branch: 'main' })]);
  assert.equal(calls.openPrs, 0);
  assert.equal(tracker.cards().length, 0);
});

test('with two agents in the repo, a worktree PR has no agent attached', async () => {
  const { tracker } = worktreeSetup({ trees: { '/w': ['main', 'wt'], '/v': ['main', 'wt'] } });
  await tracker.tick([agent({ branch: 'main' }), agent({ address: 't2', cwd: '/v', branch: 'main' })]);
  const [card] = tracker.cards();
  assert.equal(card.number, 9);
  assert.equal(card.agent, null);
});

test('PRs on branches without a worktree are not listed', async () => {
  const { tracker } = worktreeSetup({ open: [{ url: 'https://github.com/o/r/pull/9', branch: 'someone-else' }] });
  await tracker.tick([agent({ branch: 'main' })]);
  assert.equal(tracker.cards().length, 0);
});

test('parseWorktrees lists checked-out branches once, skipping detached ones', () => {
  const text = 'worktree /r\nHEAD a\nbranch refs/heads/main\n\nworktree /r/.w/x\nHEAD b\nbranch refs/heads/feat/x\n\nworktree /r/.w/y\nHEAD c\ndetached\n\nworktree /r/.w/z\nHEAD d\nbranch refs/heads/feat/x\n';
  assert.deepEqual(parseWorktrees(text), ['main', 'feat/x']);
  assert.deepEqual(parseWorktrees(''), []);
});
