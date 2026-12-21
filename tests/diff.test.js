import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff, commentTarget, threadTarget, withComments } from '../mods/pr-flow/diff.js';

const DIFF = `diff --git a/a.js b/a.js
--- a/a.js
+++ b/a.js
@@ -1,3 +1,3 @@ top
 keep
-old
+new
 end`;
const lines = parseDiff(DIFF)[0].lines;
const thread = (over) => ({ path: 'a.js', line: 2, diffSide: 'RIGHT', isResolved: false, isOutdated: false, comments: { nodes: [{ author: { login: 'dana' }, body: 'Fix\nthis' }] }, ...over });

test('commentTarget gives the line and side GitHub expects', () => {
  const [hunk, ctx, del, add] = lines;
  assert.equal(commentTarget(hunk), null);
  assert.deepEqual(commentTarget(ctx), { line: 1, side: 'RIGHT' });
  assert.deepEqual(commentTarget(del), { line: 2, side: 'LEFT' });
  assert.deepEqual(commentTarget(add), { line: 2, side: 'RIGHT' });
  assert.equal(commentTarget({ kind: 'comment', text: 'x' }), null);
});

test('withComments puts a thread under its line, on the right side', () => {
  const rows = withComments(lines, [thread()], 'a.js');
  const at = rows.findIndex((r) => r.kind === 'add');
  assert.deepEqual(rows.slice(at + 1, at + 4).map(({ kind, text }) => ({ kind, text })), [{ kind: 'comment-head', text: 'dana' }, { kind: 'comment', text: 'Fix' }, { kind: 'comment', text: 'this' }]);
  assert.equal(rows[rows.findIndex((r) => r.kind === 'del') + 1].kind, 'add');
});

test('withComments follows LEFT comments to the removed line', () => {
  const rows = withComments(lines, [thread({ diffSide: 'LEFT' })], 'a.js');
  assert.equal(rows[rows.findIndex((r) => r.kind === 'del') + 1].kind, 'comment-head');
});

test('withComments leaves out resolved, outdated and other files\' threads', () => {
  for (const over of [{ isResolved: true }, { isOutdated: true }, { path: 'b.js' }, { line: null }]) {
    assert.equal(withComments(lines, [thread(over)], 'a.js'), lines);
  }
});

test('withComments wraps long lines', () => {
  const rows = withComments(lines, [thread({ comments: { nodes: [{ author: { login: 'd' }, body: 'x'.repeat(25) }] } })], 'a.js', 10);
  assert.deepEqual(rows.filter((r) => r.kind === 'comment').map((r) => r.text.length), [10, 10, 5]);
});

test('a comment row leads back to its thread, for a reply or a resolve', () => {
  const t = thread({ id: 'PRRT_1', comments: { nodes: [{ databaseId: 41, author: { login: 'dana' }, body: 'Fix' }, { databaseId: 42, author: { login: 'sam' }, body: 'Done' }] } });
  const rows = withComments(lines, [t], 'a.js').filter((r) => r.kind.startsWith('comment'));
  assert.equal(rows.length, 4);
  for (const row of rows) {
    // GitHub takes a reply under the thread's first comment, whichever comment was clicked.
    assert.deepEqual(threadTarget(row), { id: 'PRRT_1', commentId: 41, who: 'dana', path: 'a.js', line: 2, canReply: true, canResolve: true });
  }
});

test('threadTarget is null off a comment, and says what the viewer may not do', () => {
  assert.equal(threadTarget(lines[1]), null);
  assert.equal(threadTarget(null), null);
  assert.equal(threadTarget({ kind: 'comment', text: 'x', thread: thread() }), null, 'a thread without an id');
  const locked = threadTarget({ thread: thread({ id: 'PRRT_2', viewerCanReply: false, viewerCanResolve: false, comments: { nodes: [{ databaseId: 7, author: { login: 'dana' }, body: 'x' }] } }) });
  assert.deepEqual([locked.canReply, locked.canResolve], [false, false]);
  const noId = threadTarget({ thread: thread({ id: 'PRRT_3' }) });
  assert.deepEqual([noId.commentId, noId.canReply, noId.canResolve], [null, false, true], 'no comment id: resolve only');
});
