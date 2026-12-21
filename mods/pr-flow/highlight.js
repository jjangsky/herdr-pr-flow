// Colors for a line of code in a diff: comments, strings, numbers, keywords, and a few more.
// It reads one line at a time and knows nothing of the lines around it, so the inside of a
// comment or a string that runs over several lines is read as code. That is the price of
// coloring a diff, where the lines before a hunk aren't there to read.
// Token kinds: com, str, num, kw, type, fn, key (a property or JSON key), tag, attr; '' is plain.

const MAX_LINE = 2000; // a longer line (minified code) stays plain

const words = (text) => new Set(text.split(' '));
const GO_KW = words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var');
const GO_TYPE = words('any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr');
const GO_CONST = words('true false nil iota');
const JS_KW = words('as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if implements import in instanceof interface let new of package private protected public readonly return set static super switch this throw try type typeof var void while with yield');
const JS_TYPE = words('any bigint boolean never number object string symbol unknown');
const JS_CONST = words('true false null undefined NaN Infinity');
const PY_KW = words('and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield');
const PY_TYPE = words('bool bytes complex dict float frozenset int list object set str tuple');
const PY_CONST = words('True False None self cls');

const NUMBER = '\\b0[xXbBoO][0-9a-fA-F_]+\\b|\\b\\d[\\d_]*(?:\\.[\\d_]+)?(?:[eE][+-]?\\d+)?\\w*';
// A quoted string has to close on its line: a lone quote is an apostrophe in text far more
// often than a string left open. Backticks and Python's triple quotes may run on.
const DQ = '"(?:[^"\\\\]|\\\\.)*"', SQ = "'(?:[^'\\\\]|\\\\.)*'";
// A line of a block comment that starts with its star, as in a JSDoc block.
const STAR = '^\\s*\\*(?:\\s.*|/|$)';

// Each language is one regular expression of named groups, tried at every position, and what
// to make of an identifier. A group's name is its token kind (`id` is looked up).
const CLIKE = (kw, type, constant) => ({
  re: new RegExp(`(?<com>//.*|/\\*.*?(?:\\*/|$)|${STAR})|(?<str>${DQ}|${SQ}|\`[^\`]*\`?)|(?<num>${NUMBER})|(?<id>[A-Za-z_$][\\w$]*)`, 'gm'),
  id: (word, rest) => (kw.has(word) ? 'kw' : constant.has(word) ? 'num' : type.has(word) ? 'type' : /^\s*\(/.test(rest) ? 'fn' : ''),
});
const LANGS = {
  go: CLIKE(GO_KW, GO_TYPE, GO_CONST),
  js: CLIKE(JS_KW, JS_TYPE, JS_CONST),
  py: {
    re: new RegExp(`(?<com>#.*)|(?<str>[rbfuRBFU]{0,2}(?:"""(?:(?!""").)*(?:""")?|'''(?:(?!''').)*(?:''')?|${DQ}|${SQ}))|(?<num>${NUMBER})|(?<fn>@[A-Za-z_][\\w.]*)|(?<id>[A-Za-z_]\\w*)`, 'g'),
    id: (word, rest) => (PY_KW.has(word) ? 'kw' : PY_CONST.has(word) ? 'num' : PY_TYPE.has(word) ? 'type' : /^\s*\(/.test(rest) ? 'fn' : ''),
  },
  json: {
    re: new RegExp(`(?<key>${DQ}(?=\\s*:))|(?<str>${DQ})|(?<num>-?(?:${NUMBER}))|(?<kw>\\b(?:true|false|null)\\b)`, 'g'),
  },
  html: {
    re: new RegExp(`(?<com><!--.*?(?:-->|$))|(?<tag></?[A-Za-z!][\\w:-]*|/?>)|(?<attr>[A-Za-z_:@][\\w:.-]*(?==))|(?<str>(?<==)(?:${DQ}|${SQ}))`, 'g'),
  },
  css: {
    re: new RegExp(`(?<com>/\\*.*?(?:\\*/|$)|${STAR})|(?<str>${DQ}|${SQ})|(?<kw>@[\\w-]+|!important\\b)|(?<key>(?<=(?:^|[{;])\\s*)[A-Za-z-]+(?=\\s*:(?!:)(?:[^{;]*;|[^{;]*[^{;,\\s]\\s*$|\\s*$)))|(?<num>#[0-9a-fA-F]{3,8}\\b|(?<![\\w-])-?(?:\\d+\\.?\\d*|\\.\\d+)(?:%|[a-z]+)?)`, 'gm'),
  },
};

const EXT = {
  go: 'go',
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', mts: 'js', cts: 'js', tsx: 'js',
  py: 'py', pyi: 'py',
  json: 'json', jsonc: 'json', webmanifest: 'json',
  html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html', tmpl: 'html', gohtml: 'html',
  css: 'css', scss: 'css', less: 'css',
};

// The language of a file, from its name; null when this doesn't color it.
export function languageOf(path) {
  const name = String(path ?? '').split('/').pop().toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot > 0 ? EXT[name.slice(dot + 1)] ?? null : null;
}

// One line as [{ text, kind }], the texts joining back to the line. Plain runs are kept whole.
export function tokens(text, lang) {
  const line = String(text ?? ''), spec = LANGS[lang];
  if (!spec || !line || line.length > MAX_LINE) return [{ text: line, kind: '' }];
  const out = [];
  const push = (piece, kind) => {
    if (!piece) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += piece; else out.push({ text: piece, kind });
  };
  let at = 0;
  spec.re.lastIndex = 0;
  for (let m; (m = spec.re.exec(line));) {
    if (m[0] === '') { spec.re.lastIndex += 1; continue; }
    push(line.slice(at, m.index), '');
    at = m.index + m[0].length;
    const g = m.groups;
    const kind = g.id !== undefined ? spec.id(m[0], line.slice(at)) : Object.keys(g).find((k) => g[k] !== undefined);
    push(m[0], kind);
  }
  push(line.slice(at), '');
  return out.length ? out : [{ text: line, kind: '' }];
}
