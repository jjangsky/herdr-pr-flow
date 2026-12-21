import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGh } from '../mods/pr-flow/gh.js';

// Records what would run, and answers like `gh` does.
function fake(answer = { code: 0, stdout: '{}', stderr: '' }) {
  const calls = [];
  const exec = async (command, args) => { calls.push([command, ...args]); return answer; };
  return { gh: createGh(exec), calls };
}
const URL = 'https://github.com/acme/app/pull/12';

test('a reply goes under the thread\'s first comment, with its text kept literal', async () => {
  const { gh, calls } = fake();
  await gh.reply(URL, 41, '@file -F x=1 `rm`');
  assert.deepEqual(calls, [['gh', 'api', '-X', 'POST', 'repos/acme/app/pulls/12/comments/41/replies', '-f', 'body=@file -F x=1 `rm`']]);
});

test('a reply without a comment id is refused before anything runs', async () => {
  const { gh, calls } = fake();
  for (const id of [null, undefined, '41', 4.5]) await assert.rejects(gh.reply(URL, id, 'x'), /cannot take a reply/);
  assert.equal(calls.length, 0);
});

test('resolving sends the thread id as a string to resolveReviewThread', async () => {
  const { gh, calls } = fake();
  await gh.resolve('PRRT_kwDOabc');
  assert.equal(calls.length, 1);
  const [command, ...args] = calls[0];
  assert.deepEqual([command, args[0], args[1]], ['gh', 'api', 'graphql']);
  assert.match(args[args.indexOf('-f') + 1], /^query=mutation\(\$id:ID!\)\{resolveReviewThread\(input:\{threadId:\$id\}\)/);
  assert.deepEqual(args.slice(-2), ['-f', 'id=PRRT_kwDOabc']);
  assert.ok(!args.includes('-F'), 'no typed fields: an id must not be read as a number or a file');
});

test('what gh says on failure is what the caller gets', async () => {
  const { gh } = fake({ code: 1, stdout: '', stderr: 'gh: Resource not accessible\n' });
  await assert.rejects(gh.resolve('PRRT_1'), /Resource not accessible/);
  await assert.rejects(gh.reply(URL, 41, 'x'), /Resource not accessible/);
});

test('the threads query asks for what a reply and a resolve need', async () => {
  const { gh, calls } = fake({ code: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] }, commits: { nodes: [] }, closingIssuesReferences: { nodes: [] } } } } }), stderr: '' });
  await gh.fetchThreads(URL);
  const query = calls[0].find((a) => a.startsWith('query='));
  for (const field of ['id', 'viewerCanReply', 'viewerCanResolve', 'databaseId']) assert.match(query, new RegExp(`\\b${field}\\b`));
});
