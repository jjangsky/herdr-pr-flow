import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languageOf, tokens } from '../mods/pr-flow/highlight.js';

// "kind:text" for every colored token, in order; plain text is left out.
const colored = (line, lang) => tokens(line, lang).filter((t) => t.kind).map((t) => `${t.kind}:${t.text}`);
const whole = (line, lang) => tokens(line, lang).map((t) => t.text).join('');

test('the language comes from the file name', () => {
  assert.deepEqual(['cmd/server/main.go', 'a/b.test.ts', 'x.PY', 'data.golden.json', 'page.html', 'site.css', 'icon.svg'].map(languageOf), ['go', 'js', 'py', 'json', 'html', 'css', 'html']);
  assert.deepEqual(['Makefile', 'notes.md', '.gitignore', 'a/b', '', null].map(languageOf), [null, null, null, null, null, null]);
});

test('every line comes back whole, whatever is in it', () => {
  const lines = ['', '    ', '\tfunc main() { // hi', 'x := "unclosed', "it's `raw", '}}}', 'a /* open', 'é ü 한국어 := 1', '"a": [1, 2.5e3, true, null],'];
  for (const lang of ['go', 'js', 'py', 'json', 'html', 'css', 'nope', null]) for (const line of lines) assert.equal(whole(line, lang), line, `${lang}: ${line}`);
});

test('Go: keywords, types, strings, numbers, calls and comments', () => {
  assert.deepEqual(colored('func run(ctx context.Context, n int) error { // boot', 'go'), ['kw:func', 'fn:run', 'type:int', 'type:error', 'com:// boot']);
  assert.deepEqual(colored('\tif err := run(ctx, cfg); err != nil {', 'go'), ['kw:if', 'fn:run', 'num:nil']);
  assert.deepEqual(colored('x := fmt.Sprintf("a \\"b\\" %d", 0x1F, 12.5)', 'go'), ['fn:Sprintf', 'str:"a \\"b\\" %d"', 'num:0x1F', 'num:12.5']);
  assert.deepEqual(colored('s := `raw // not a comment`', 'go'), ['str:`raw // not a comment`']);
  assert.deepEqual(colored("r := 'x' /* note */ + 1", 'go'), ["str:'x'", 'com:/* note */', 'num:1']);
});

test('JavaScript and TypeScript', () => {
  assert.deepEqual(colored("export const f = async (a: string) => await g(`t ${a}`, 42); // x", 'js'), ['kw:export', 'kw:const', 'kw:async', 'type:string', 'kw:await', 'fn:g', 'str:`t ${a}`', 'num:42', 'com:// x']);
  assert.deepEqual(colored('if (x === null) return undefined;', 'js'), ['kw:if', 'num:null', 'kw:return', 'num:undefined']);
});

test('Python', () => {
  assert.deepEqual(colored('def load(path: str) -> dict:  # read it', 'py'), ['kw:def', 'fn:load', 'type:str', 'type:dict', 'com:# read it']);
  assert.deepEqual(colored('@app.route("/x")', 'py'), ['fn:@app.route', 'str:"/x"']);
  assert.deepEqual(colored("    return f'{n}' if n is not None else \"\"\"doc\"\"\"", 'py'), ['kw:return', "str:f'{n}'", 'kw:if', 'kw:is', 'kw:not', 'num:None', 'kw:else', 'str:"""doc"""']);
});

test('a quote left open on its line is an apostrophe, not a string', () => {
  assert.deepEqual(colored("<p>it's here, isn't it</p>", 'html'), ['tag:<p>', 'tag:</p>']);
  assert.deepEqual(colored("// don't", 'js'), ["com:// don't"]);
  assert.deepEqual(colored("x = don't + 1", 'js'), ['num:1']);
  assert.deepEqual(colored('q := `SELECT id', 'go'), ['str:`SELECT id'], 'a raw string may run on');
});

test('a block comment line that starts with its star', () => {
  assert.deepEqual(colored('   * @param {string} a the name', 'js'), ['com:   * @param {string} a the name']);
  assert.deepEqual(colored('   */', 'js'), ['com:   */']);
  assert.deepEqual(colored('  *p = 3', 'go'), ['num:3'], 'a pointer is not a comment');
});

test('JSON: keys apart from string values', () => {
  assert.deepEqual(colored('  "name": "a:b", "n": -1.5, "ok": true, "none": null', 'json'), ['key:"name"', 'str:"a:b"', 'key:"n"', 'num:-1.5', 'key:"ok"', 'kw:true', 'key:"none"', 'kw:null']);
});

test('HTML: tags, attributes, values and comments', () => {
  assert.deepEqual(colored('<a href="/x" class=\'y\'>go</a> <!-- note -->', 'html'), ['tag:<a', 'attr:href', 'str:"/x"', 'attr:class', "str:'y'", 'tag:>', 'tag:</a>', 'com:<!-- note -->']);
});

test('CSS: properties, numbers with units, colors and at-rules', () => {
  assert.deepEqual(colored('  margin: 0 auto 1.5rem; color: #ff0033 !important; /* x */', 'css'), ['key:margin', 'num:0', 'num:1.5rem', 'key:color', 'num:#ff0033', 'kw:!important', 'com:/* x */']);
  assert.deepEqual(colored('@media (max-width: 600px) {', 'css'), ['kw:@media', 'num:600px']);
  for (const selector of ['a:hover { }', 'a:hover,', 'li:nth-child(odd) a {', 'h1, .col-2 {']) assert.deepEqual(colored(selector, 'css'), [], `${selector} is a selector, with no property in it`);
  assert.deepEqual(colored('.a { color: red }', 'css'), ['key:color']);
});

test('a file it has no language for, and a very long line, stay plain', () => {
  assert.deepEqual(tokens('func main() {}', null), [{ text: 'func main() {}', kind: '' }]);
  const long = `"${'x'.repeat(2100)}"`;
  assert.deepEqual(tokens(long, 'json'), [{ text: long, kind: '' }]);
});
