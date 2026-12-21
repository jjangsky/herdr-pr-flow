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

test('a large PR\'s files come page by page, one object per line', async () => {
  const stdout = '{"filename":"a.go","additions":2,"deletions":0,"patch":"@@ -0,0 +1,2 @@\\n+a\\n+b"}\n{"filename":"b.png","additions":0,"deletions":0,"patch":null}\n';
  const { gh, calls } = fake({ code: 0, stdout, stderr: '' });
  const files = await gh.fetchFiles(URL);
  assert.deepEqual(calls, [['gh', 'api', 'repos/acme/app/pulls/12/files?per_page=100', '--paginate', '--jq', '.[] | {filename, additions, deletions, patch}']]);
  assert.deepEqual(files.map((f) => [f.filename, f.additions, f.patch === null]), [['a.go', 2, false], ['b.png', 0, true]]);
  assert.equal(files[0].patch, '@@ -0,0 +1,2 @@\n+a\n+b');
});
