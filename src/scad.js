// Interpreter języka OpenSCAD (własna implementacja, bez kodu OpenSCAD) i parametry Customizera.
//
//   parseScad(source, L)            tekst -> drzewo składni (rzuca ScadError z numerem wiersza)
//   scadParams(source, L)           parametry do ustawienia w panelu, wg zasad OpenSCAD Customizera
//   applyScadValues(source, values) tekst z wpisanymi wartościami parametrów (zapis do pliku .scad)
//   runScad(source, values, env)    wykonanie programu -> { dim, obj, color, messages }
//
// env = { geo, L, timeLimit }: geo — operacje na bryłach (scad-geom.js), L(pl, en) — wybór języka komunikatu.
// Moduł nie korzysta z DOM ani Three.js, więc można go testować w Node.js (test/scad.mjs).

export class ScadError extends Error {
  constructor(msg, line) {
    super(msg);
    this.line = line;
  }
}
const PL = pl => pl;

// ================================================================ lekser
const KEYWORDS = new Set(['module', 'function', 'if', 'else', 'true', 'false', 'undef', 'use', 'include']);
const TWO = new Set(['<=', '>=', '==', '!=', '&&', '||', '<<', '>>']);
const ESC = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' };

function lex(src, L) {
  const toks = [],
    comments = [];
  let i = 0,
    line = 1;
  const n = src.length;
  const push = (t, v, pos) => toks.push({ t, v, pos, end: i, line });
  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(c) || c === '\ufeff') {
      i++;
      continue;
    }
    const pos = i;
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      comments.push({ kind: 'line', text: src.slice(pos + 2, i).trim(), line, pos });
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      if (e < 0) throw new ScadError(L('Niezamknięty komentarz /*', 'Unclosed comment /*'), line);
      const text = src.slice(i + 2, e);
      comments.push({ kind: 'block', text: text.trim(), line, pos });
      line += text.split('\n').length - 1;
      i = e + 2;
      continue;
    }
    if (c === '"') {
      let s = '';
      const l0 = line;
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\') {
          const e = src[i + 1];
          const hex = e === 'x' ? 2 : e === 'u' ? 4 : e === 'U' ? 6 : 0;
          if (hex && /^[0-9a-f]+$/i.test(src.substr(i + 2, hex))) {
            const cp = parseInt(src.substr(i + 2, hex), 16);
            s += cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
            i += 2 + hex;
          } else {
            s += ESC[e] ?? '\\' + (e ?? '');
            i += 2;
          }
          continue;
        }
        if (src[i] === '\n') line++;
        s += src[i++];
      }
      if (i >= n) throw new ScadError(L('Niezamknięty napis — brakuje znaku "', 'Unclosed string — missing "'), l0);
      i++;
      push('str', s, pos);
      continue;
    }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i, i + 64));
    if (num) {
      i += num[0].length;
      push('num', parseFloat(num[0]), pos);
      continue;
    }
    const id = /^[$A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 256));
    if (id) {
      i += id[0].length;
      const w = id[0];
      if (w === 'use' || w === 'include') {
        const f = /^\s*<([^>\n]*)>/.exec(src.slice(i, i + 1024));
        if (f) {
          i += f[0].length;
          push('file', { kind: w, file: f[1] }, pos);
          continue;
        }
      }
      push(KEYWORDS.has(w) ? w : 'id', w, pos);
      continue;
    }
    const two = src.substr(i, 2);
    if (TWO.has(two)) {
      i += 2;
      push(two, two, pos);
      continue;
    }
    if ('+-*/%^!<>=?:;,.()[]{}#|&~'.includes(c)) {
      i++;
      push(c, c, pos);
      continue;
    }
    throw new ScadError(L(`Nieznany znak „${c}”`, `Unknown character “${c}”`), line);
  }
  toks.push({ t: 'eof', v: '', pos: n, end: n, line });
  return { toks, comments };
}

// ================================================================ parser
const BIN = [
  ['||'],
  ['&&'],
  ['==', '!='],
  ['<', '<=', '>', '>='],
  ['|'],
  ['&'],
  ['<<', '>>'],
  ['+', '-'],
  ['*', '/', '%'],
];
const emptyBlock = () => ({ assigns: [], funcs: new Map(), mods: new Map(), insts: [] });

export function parseScad(src, L = PL) {
  const { toks, comments } = lex(src, L);
  let p = 0,
    depth = 0;
  const files = [];
  const peek = (k = 0) => toks[Math.min(p + k, toks.length - 1)];
  const is = t => toks[p].t === t;
  const isId = v => toks[p].t === 'id' && toks[p].v === v;
  const fail = what => {
    const t = toks[p];
    const got = t.t === 'eof' ? L('koniec pliku', 'end of file') : `„${t.t === 'str' ? '"' + t.v + '"' : t.v}”`;
    // brak średnika zauważamy dopiero przy następnym słowie — wskazujemy wiersz, w którym go zabrakło
    const line = what === ';' && p ? toks[p - 1].line : t.line;
    throw new ScadError(
      what
        ? L(`Brakuje „${what}” przed: ${got}`, `Missing “${what}” before: ${got}`)
        : L(`Nieoczekiwane: ${got}`, `Unexpected: ${got}`),
      line,
    );
  };
  const eat = t => (is(t) ? toks[p++] : null);
  const need = t => eat(t) || fail(t);
  const guard = fn => {
    if (++depth > 400)
      throw new ScadError(L('Zbyt głęboko zagnieżdżony kod', 'The code is nested too deeply'), toks[p].line);
    try {
      return fn();
    } finally {
      depth--;
    }
  };

  // lista argumentów w nawiasach: [{ name?, e }]
  function args() {
    need('(');
    const out = [];
    while (!is(')')) {
      if (eat(',')) continue;
      if (is('id') && peek(1).t === '=') {
        const name = toks[p].v;
        p += 2;
        out.push({ name, e: expr() });
      } else out.push({ name: null, e: expr() });
      if (!is(')') && !is(',')) fail(')');
    }
    p++;
    return out;
  }
  function params() {
    need('(');
    const out = [];
    while (!is(')')) {
      if (eat(',')) continue;
      const name = need('id').v;
      out.push({ name, def: eat('=') ? expr() : null });
      if (!is(')') && !is(',')) fail(')');
    }
    p++;
    return out;
  }

  const expr = () => guard(ternary);
  function ternary() {
    const line = toks[p].line;
    if (is('function')) {
      p++;
      const ps = params();
      return { t: 'fn', params: ps, body: expr(), line };
    }
    for (const w of ['let', 'assert', 'echo'])
      if (isId(w) && peek(1).t === '(') {
        p++;
        const a = args();
        // assert()/echo() mogą stać bez wyrażenia
        const none = [')', ']', ',', ';', ':', 'eof'].includes(toks[p].t);
        return { t: w, args: a, body: none ? { t: 'lit', v: undefined } : expr(), line };
      }
    const c = binary(0);
    if (!eat('?')) return c;
    const a = expr();
    need(':');
    return { t: 'cond', c, a, b: expr(), line };
  }
  function binary(level) {
    if (level === BIN.length) return unary();
    let a = binary(level + 1);
    while (BIN[level].includes(toks[p].t)) {
      const { t: op, line } = toks[p++];
      a = { t: 'bin', op, a, b: binary(level + 1), line };
    }
    return a;
  }
  function unary() {
    const { t: op, line } = toks[p];
    if (op === '-' || op === '+' || op === '!' || op === '~') {
      p++;
      return { t: 'un', op, a: guard(unary), line };
    }
    return power();
  }
  function power() {
    const a = postfix();
    if (!is('^')) return a;
    const line = toks[p++].line;
    return { t: 'bin', op: '^', a, b: guard(unary), line }; // prawostronnie łączne, 2^-1 dozwolone
  }
  function postfix() {
    let a = primary();
    for (;;) {
      const line = toks[p].line;
      if (is('(')) a = { t: 'call', f: a, args: args(), line };
      else if (eat('[')) {
        const i = expr();
        need(']');
        a = { t: 'idx', a, i, line };
      } else if (is('.') && peek(1).t === 'id') {
        p++;
        a = { t: 'dot', a, k: toks[p++].v, line };
      } else return a;
    }
  }
  function primary() {
    const tk = toks[p];
    switch (tk.t) {
      case 'num':
      case 'str':
        p++;
        return { t: 'lit', v: tk.v };
      case 'true':
      case 'false':
        p++;
        return { t: 'lit', v: tk.t === 'true' };
      case 'undef':
        p++;
        return { t: 'lit', v: undefined };
      case 'id':
        p++;
        return { t: 'var', name: tk.v, line: tk.line };
      case '(': {
        p++;
        const e = expr();
        need(')');
        return e;
      }
      case '[':
        p++;
        return vector(tk.line);
      default:
        return fail();
    }
  }
  function vector(line) {
    const items = [];
    if (eat(']')) return { t: 'vec', items, line };
    const first = element();
    if (is(':')) {
      p++;
      const b = expr();
      let c = null;
      if (eat(':')) c = expr();
      need(']');
      return { t: 'range', from: first, step: c ? b : null, to: c || b, line };
    }
    items.push(first);
    while (eat(',')) {
      if (is(']')) break;
      items.push(element());
    }
    need(']');
    return { t: 'vec', items, line };
  }
  // element wektora: wyrażenie albo generator (for / if / let / each)
  const element = () => guard(element1);
  function element1() {
    const line = toks[p].line;
    if (is('(')) {
      const q = peek(1);
      if (q.t === 'if' || (q.t === 'id' && (q.v === 'for' || q.v === 'each'))) {
        p++;
        const e = element();
        need(')');
        return e;
      }
    }
    if (isId('for') && peek(1).t === '(') {
      p++;
      const save = p;
      // for (init; warunek; krok) albo for (i = lista, …)
      let d = 0,
        cstyle = false;
      for (let q = p; q < toks.length; q++) {
        if ('([{'.includes(toks[q].t)) d++;
        else if (')]}'.includes(toks[q].t) && --d === 0) break;
        else if (toks[q].t === ';' && d === 1) cstyle = true;
      }
      p = save;
      if (!cstyle) return { t: 'lfor', args: args(), body: element(), line };
      const list = end => {
        const out = [];
        while (!is(end)) {
          if (eat(',')) continue;
          const name = need('id').v;
          need('=');
          out.push({ name, e: expr() });
        }
        p++;
        return out;
      };
      need('(');
      const init = list(';');
      const cond = expr();
      need(';');
      return { t: 'lforc', init, cond, next: list(')'), body: element(), line };
    }
    if (is('if')) {
      p++;
      need('(');
      const c = expr();
      need(')');
      const a = element();
      return { t: 'lif', c, a, b: eat('else') ? element() : null, line };
    }
    if (isId('each')) {
      p++;
      return { t: 'each', a: element(), line };
    }
    if (isId('let') && peek(1).t === '(') {
      p++;
      return { t: 'llet', args: args(), body: element(), line };
    }
    return expr();
  }

  // instrukcja dopisywana do bloku
  function statement(block) {
    const tk = toks[p];
    if (eat(';')) return;
    if (tk.t === 'file') {
      p++;
      eat(';');
      files.push({ ...tk.v, line: tk.line });
      return;
    }
    if (tk.t === 'module') {
      p++;
      const name = need('id').v;
      block.mods.set(name, { name, params: params(), body: body(), line: tk.line });
      return;
    }
    if (tk.t === 'function' && peek(1).t === 'id') {
      p++;
      const name = need('id').v;
      const ps = params();
      need('=');
      block.funcs.set(name, { name, params: ps, body: expr(), line: tk.line });
      need(';');
      return;
    }
    if (tk.t === 'id' && peek(1).t === '=') {
      p += 2;
      const start = toks[p].pos;
      const e = expr();
      const end = toks[p - 1].end;
      const semi = need(';');
      block.assigns.push({ name: tk.v, e, line: tk.line, pos: tk.pos, start, end, semi: semi.end, endLine: semi.line });
      return;
    }
    block.insts.push(instance());
  }
  // treść modułu lub dzieci: { … }, pojedyncza instrukcja albo średnik
  function body() {
    const block = emptyBlock();
    if (eat(';')) return block;
    if (eat('{')) {
      while (!is('}')) {
        if (is('eof')) fail('}');
        guard(() => statement(block));
      }
      p++;
    } else guard(() => statement(block));
    return block;
  }
  function instance() {
    const mods = new Set();
    while (['!', '#', '%', '*'].includes(toks[p].t)) mods.add(toks[p++].t);
    const tk = toks[p];
    if (is('{')) return { t: 'inst', name: 'group', args: [], body: body(), mods, line: tk.line };
    if (eat('if')) {
      need('(');
      const c = expr();
      need(')');
      const a = body();
      return { t: 'if', c, a, b: eat('else') ? body() : null, mods, line: tk.line };
    }
    if (!is('id')) fail();
    p++;
    if (!is('(')) fail('(');
    return { t: 'inst', name: tk.v, args: args(), body: body(), mods, line: tk.line };
  }

  const root = emptyBlock();
  while (!is('eof')) statement(root);
  const brace = toks.find(t => t.t === '{');
  return { root, files, comments, firstBrace: brace ? brace.pos : Infinity };
}

// ================================================================ parametry (Customizer)
// stała wartość z kodu; NOT_CONST, gdy to wyrażenie (takich zmiennych Customizer nie pokazuje)
const NOT_CONST = Symbol('nie-stała');
function constant(e) {
  if (e.t === 'lit') return e.v === undefined ? NOT_CONST : e.v;
  if (e.t === 'un' && (e.op === '-' || e.op === '+')) {
    const v = constant(e.a);
    return typeof v === 'number' ? (e.op === '-' ? -v : v) : NOT_CONST;
  }
  if (e.t === 'vec') {
    const v = e.items.map(constant);
    return v.length >= 1 && v.length <= 4 && v.every(x => typeof x === 'number') ? v : NOT_CONST;
  }
  return NOT_CONST;
}
const unquote = s => s.trim().replace(/^"([\s\S]*)"$/, '$1');
const isNumText = s => s.trim() !== '' && isFinite(Number(s));

// Zwraca [{ name, label, group, kind, def, min?, max?, step?, options?, maxLength? }]
// kind: 'num' | 'range' | 'bool' | 'text' | 'select' | 'vec'
export function scadParams(source, L = PL) {
  const { root, comments, firstBrace } = parseScad(source, L);
  const out = new Map();
  for (const a of root.assigns) {
    if (a.pos > firstBrace) break; // Customizer czyta zmienne tylko do pierwszego nawiasu {
    const def = constant(a.e);
    if (def === NOT_CONST) continue;
    let group = '';
    for (const c of comments) {
      if (c.pos > a.pos) break;
      const g = c.kind === 'block' && /^\[([^\]]+)\]$/.exec(c.text);
      if (g) group = g[1].trim();
    }
    if (/^hidden$/i.test(group)) continue;
    const above = comments.find(c => c.kind === 'line' && c.line === a.line - 1);
    // komentarz na końcu poprzedniej instrukcji to jej zakres, a nie opis tej zmiennej
    const ownLine = above && /^\s*$/.test(source.slice(source.lastIndexOf('\n', above.pos - 1) + 1, above.pos));
    const after = comments.find(c => c.kind === 'line' && c.line === a.endLine && c.pos >= a.semi);
    const prm = { name: a.name, label: ownLine ? above.text : '', group, def, kind: 'num' };
    if (typeof def === 'boolean') prm.kind = 'bool';
    else if (typeof def === 'string') prm.kind = 'text';
    else if (Array.isArray(def)) prm.kind = 'vec';
    annotate(prm, after ? after.text : '');
    out.set(a.name, prm);
  }
  return [...out.values()];
}
function annotate(prm, text) {
  const m = /^\[(.*)\]/.exec(text);
  if (!m) {
    if (isNumText(text)) {
      if (prm.kind === 'text') prm.maxLength = Math.max(1, Math.round(+text));
      else if (+text > 0) prm.step = +text;
    }
    return;
  }
  const body = m[1];
  if (!body.trim() || prm.kind === 'bool') return;
  const parts = body.split(',');
  const rng = body.split(':');
  const isNum = prm.kind === 'num' || prm.kind === 'vec';
  if (isNum && parts.length === 1 && rng.length <= 3 && rng.every(isNumText)) {
    const v = rng.map(Number);
    if (v.length === 1) [prm.min, prm.max] = [0, v[0]];
    else if (v.length === 2) [prm.min, prm.max] = v;
    else [prm.min, prm.step, prm.max] = v;
    if (prm.max < prm.min) [prm.min, prm.max] = [prm.max, prm.min];
    if (!(prm.step > 0)) delete prm.step;
    if (prm.kind === 'num' && prm.max > prm.min) prm.kind = 'range';
    return;
  }
  if (prm.kind === 'vec') return;
  const num = prm.kind === 'num';
  prm.options = parts
    .map(s => {
      const k = s.indexOf(':');
      const raw = unquote(k < 0 ? s : s.slice(0, k));
      const label = unquote(k < 0 ? s : s.slice(k + 1));
      return { value: num ? Number(raw) : raw, label };
    })
    .filter(o => !num || isFinite(o.value));
  if (!prm.options.length) {
    delete prm.options;
    return;
  }
  if (!prm.options.some(o => o.value === prm.def)) prm.options.unshift({ value: prm.def, label: String(prm.def) });
  prm.kind = 'select';
}

// krok suwaka / pola: podany w komentarzu, a gdy go brak — z liczby miejsc po przecinku (jak w OpenSCAD)
export function scadStep(prm) {
  if (prm.step) return prm.step;
  const all = [prm.def, prm.min, prm.max].flat().filter(v => typeof v === 'number');
  const dec = Math.max(0, ...all.map(v => (String(v).split('.')[1] || '').length));
  return dec ? Number((10 ** -Math.min(dec, 6)).toFixed(6)) : 1;
}
// Sprawdza zapamiętaną wartość: zły typ lub spoza listy -> wartość domyślna, liczby -> w zakresie
export function scadValue(prm, v) {
  const clampN = x => Math.min(prm.max ?? Infinity, Math.max(prm.min ?? -Infinity, x));
  const num = x => typeof x === 'number' && isFinite(x);
  switch (prm.kind) {
    case 'bool':
      return typeof v === 'boolean' ? v : prm.def;
    case 'text':
      return typeof v === 'string' ? v.slice(0, prm.maxLength ?? 2000) : prm.def;
    case 'select':
      return prm.options.some(o => o.value === v) ? v : prm.def;
    case 'vec':
      return Array.isArray(v) && v.length === prm.def.length && v.every(num) ? v.map(clampN) : prm.def;
    default:
      return num(v) ? clampN(v) : prm.def;
  }
}
const literal = v =>
  Array.isArray(v)
    ? '[' + v.map(literal).join(', ') + ']'
    : typeof v === 'string'
      ? '"' + v.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r') + '"'
      : String(v);

export function applyScadValues(source, values, L = PL) {
  const names = new Set(scadParams(source, L).map(q => q.name));
  const { root, firstBrace } = parseScad(source, L);
  const last = new Map();
  for (const a of root.assigns) if (a.pos < firstBrace && names.has(a.name) && a.name in values) last.set(a.name, a);
  let out = source;
  for (const a of [...last.values()].sort((x, y) => y.start - x.start))
    out = out.slice(0, a.start) + literal(values[a.name]) + out.slice(a.end);
  return out;
}

// ================================================================ wartości
class Range {
  constructor(from, step, to) {
    this.from = from;
    this.step = step;
    this.to = to;
  }
  get count() {
    const n = Math.floor((this.to - this.from) / this.step + 1e-9) + 1;
    return n > 0 && isFinite(n) ? n : n === Infinity ? Infinity : 0;
  }
}
class Fn {
  constructor(def, ctx) {
    this.def = def;
    this.ctx = ctx;
  }
}
const isNum = v => typeof v === 'number';
const isArr = Array.isArray;
const truthy = v => !(v === undefined || v === false || v === 0 || v === '' || (isArr(v) && !v.length));
function fmtNum(v) {
  if (v === Infinity) return 'inf';
  if (v === -Infinity) return '-inf';
  if (v !== v) return 'nan';
  return String(Number(v.toPrecision(6)) || 0);
}
export function toStr(v, nested = false) {
  if (v === undefined) return 'undef';
  if (isNum(v)) return fmtNum(v);
  if (typeof v === 'string') return nested ? `"${v}"` : v;
  if (isArr(v)) return '[' + v.map(x => toStr(x, true)).join(', ') + ']';
  if (v instanceof Range) return `[${fmtNum(v.from)} : ${fmtNum(v.step)} : ${fmtNum(v.to)}]`;
  if (v instanceof Fn) return 'function(' + v.def.params.map(q => q.name).join(', ') + ')';
  return String(v);
}
function equal(a, b) {
  if (isArr(a) && isArr(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (a instanceof Range && b instanceof Range) return a.from === b.from && a.step === b.step && a.to === b.to;
  return a === b;
}

// funkcje trygonometryczne w stopniach, dokładne dla wielokrotności 30° i 45°
const SIN = { 0: 0, 30: 0.5, 90: 1, 150: 0.5, 180: 0, 210: -0.5, 270: -1, 330: -0.5 };
export function sind(a) {
  const m = ((a % 360) + 360) % 360;
  return SIN[m] ?? Math.sin((m * Math.PI) / 180);
}
export const cosd = a => sind(a + 90);
const deg = r => (r * 180) / Math.PI;
const near = v => (Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v);

const numVec = v => isArr(v) && v.length > 0 && v.every(isNum);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function multiply(a, b) {
  if (isNum(a) && isNum(b)) return a * b;
  if (isNum(a) && isArr(b)) return b.map(x => multiply(a, x));
  if (isArr(a) && isNum(b)) return a.map(x => multiply(x, b));
  if (!isArr(a) || !isArr(b) || !a.length || !b.length) return undefined;
  const ma = a.every(numVec),
    mb = b.every(numVec);
  if (numVec(a) && numVec(b)) return a.length === b.length ? dot(a, b) : undefined;
  if (ma && numVec(b)) return a.every(r => r.length === b.length) ? a.map(r => dot(r, b)) : undefined;
  const cols = mb ? b[0].map((_, j) => b.map(r => r[j])) : null;
  if (numVec(a) && mb) return a.length === b.length ? cols.map(c => dot(a, c)) : undefined;
  if (ma && mb) return a.every(r => r.length === b.length) ? a.map(r => cols.map(c => dot(r, c))) : undefined;
  return undefined;
}
function addSub(a, b, k) {
  if (isNum(a) && isNum(b)) return a + k * b;
  if (isArr(a) && isArr(b)) {
    const out = [];
    for (let i = 0; i < Math.min(a.length, b.length); i++) out.push(addSub(a[i], b[i], k));
    return out;
  }
  return undefined;
}
function divide(a, b) {
  if (isNum(a) && isNum(b)) return a / b;
  if (isArr(a) && isNum(b)) return a.map(x => divide(x, b));
  if (isNum(a) && isArr(b)) return b.map(x => divide(a, x));
  return undefined;
}
function binop(op, a, b) {
  switch (op) {
    case '+':
      return addSub(a, b, 1);
    case '-':
      return addSub(a, b, -1);
    case '*':
      return multiply(a, b);
    case '/':
      return divide(a, b);
    case '==':
      return equal(a, b);
    case '!=':
      return !equal(a, b);
  }
  if ('<=>='.includes(op)) {
    if (typeof a !== typeof b || !['number', 'string', 'boolean'].includes(typeof a)) return undefined;
    return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
  }
  if (!isNum(a) || !isNum(b)) return undefined;
  switch (op) {
    case '%':
      return a % b;
    case '^':
      return a ** b;
    case '|':
      return Number(BigInt.asIntN(64, BigInt(Math.trunc(a)) | BigInt(Math.trunc(b))));
    case '&':
      return Number(BigInt.asIntN(64, BigInt(Math.trunc(a)) & BigInt(Math.trunc(b))));
    case '<<':
      return Math.trunc(a) * 2 ** Math.trunc(b);
    case '>>':
      return Math.floor(Math.trunc(a) / 2 ** Math.trunc(b));
  }
}

// ================================================================ funkcje wbudowane
function lookup(key, table) {
  if (!isNum(key) || !isArr(table)) return undefined;
  const t = table.filter(r => numVec(r) && r.length >= 2).sort((a, b) => a[0] - b[0]);
  if (!t.length) return undefined;
  if (key <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++)
    if (key <= t[i][0]) {
      const [x0, y0] = t[i - 1],
        [x1, y1] = t[i];
      return x1 === x0 ? y1 : y0 + ((key - x0) / (x1 - x0)) * (y1 - y0);
    }
  return t[t.length - 1][1];
}
function search(what, where, count = 1, col = 0) {
  const list = typeof where === 'string' ? [...where] : isArr(where) ? where : [];
  const cell = x => (isArr(x) ? x[col] : x);
  const find = w => {
    const hits = [];
    list.forEach((x, i) => {
      if (equal(cell(x), w) && (count === 0 || hits.length < count)) hits.push(i);
    });
    return hits;
  };
  if (isNum(what)) return find(what);
  const keys = typeof what === 'string' ? [...what] : isArr(what) ? what : [];
  const res = keys.map(find);
  if (count !== 1) return res;
  return typeof what === 'string' ? res.filter(h => h.length).map(h => h[0]) : res.map(h => (h.length ? h[0] : []));
}
function rng(seed) {
  let s = Math.floor(seed * 1000) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const n1 = f => a => (isNum(a) ? f(a) : undefined);
const minmax =
  f =>
  (...a) => {
    const v = a.length === 1 && isArr(a[0]) ? a[0] : a;
    return v.length && v.every(isNum) ? v.reduce((x, y) => f(x, y)) : undefined;
  };
const FUNCS = {
  abs: n1(Math.abs),
  sign: n1(Math.sign),
  sin: n1(sind),
  cos: n1(cosd),
  tan: n1(a => (cosd(a) === 0 ? Infinity * sind(a) : sind(a) / cosd(a))),
  asin: n1(a => near(deg(Math.asin(a)))),
  acos: n1(a => near(deg(Math.acos(a)))),
  atan: n1(a => near(deg(Math.atan(a)))),
  atan2: (y, x) => (isNum(y) && isNum(x) ? near(deg(Math.atan2(y, x))) : undefined),
  floor: n1(Math.floor),
  ceil: n1(Math.ceil),
  round: n1(a => Math.sign(a) * Math.round(Math.abs(a))),
  ln: n1(Math.log),
  log: n1(Math.log10),
  exp: n1(Math.exp),
  sqrt: n1(Math.sqrt),
  pow: (a, b) => (isNum(a) && isNum(b) ? a ** b : undefined),
  min: minmax(Math.min),
  max: minmax(Math.max),
  norm: v => (numVec(v) ? Math.hypot(...v) : undefined),
  cross: (a, b) => {
    if (!numVec(a) || !numVec(b) || a.length !== b.length) return undefined;
    if (a.length === 2) return a[0] * b[1] - a[1] * b[0];
    if (a.length !== 3) return undefined;
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  },
  len: v => (isArr(v) ? v.length : typeof v === 'string' ? [...v].length : undefined),
  concat: (...a) => a.flatMap(x => (isArr(x) ? x : [x])),
  str: (...a) => a.map(x => toStr(x)).join(''),
  chr: (...a) => {
    const codes = a.flatMap(x => (x instanceof Range ? rangeList(x) : x));
    return codes.map(c => (isNum(c) && c >= 1 && c <= 0x10ffff ? String.fromCodePoint(Math.floor(c)) : '')).join('');
  },
  ord: s => (typeof s === 'string' && s ? s.codePointAt(0) : undefined),
  lookup,
  search,
  is_undef: v => v === undefined,
  is_bool: v => typeof v === 'boolean',
  is_num: v => isNum(v) && v === v,
  is_string: v => typeof v === 'string',
  is_list: isArr,
  is_function: v => v instanceof Fn,
  version: () => [2021, 1, 0],
  version_num: () => 20210100,
};
const MAX_LIST = 1e6;
function rangeList(r) {
  const n = Math.min(r.count, MAX_LIST),
    out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = r.from + i * r.step;
  return out;
}

// ================================================================ wykonanie
// Kontekst: parent — zasięg w kodzie (zwykłe zmienne), dyn — łańcuch wywołań (zmienne specjalne $…)
class Ctx {
  constructor(parent, dyn, block) {
    this.parent = parent;
    this.dyn = dyn;
    this.block = block || null;
    this.vars = new Map();
    this.special = false;
    this.kids = null;
  }
  set(name, v) {
    this.vars.set(name, v);
    if (name[0] === '$') this.special = true;
  }
}
// najbliższy kontekst z własnymi zmiennymi $… — łańcuch nie rośnie przy rekurencji ogonowej
function dynOf(c) {
  while (c && !c.special && c.dyn) c = c.dyn;
  return c;
}

export function runScad(source, values, env) {
  const L = env.L || PL,
    geo = env.geo;
  const messages = [];
  const seen = new Set();
  const say = (level, text, line) => {
    const key = level + text + line;
    if (level === 'warn' && seen.has(key)) return;
    seen.add(key);
    if (messages.length < 200) messages.push({ level, text, line });
  };
  const warn = (text, line) => say('warn', text, line);

  const prog = parseScad(source, L);
  for (const f of prog.files)
    warn(
      L(
        `Pominięto „${f.kind} <${f.file}>” — biblioteki z osobnych plików nie są obsługiwane, wklej ich kod do modelu`,
        `Skipped “${f.kind} <${f.file}>” — libraries in separate files are not supported, paste their code into the model`,
      ),
      f.line,
    );

  const t0 = Date.now(),
    limit = env.timeLimit ?? 20000;
  let ticks = 0;
  function tick(line, force) {
    if (!force && (++ticks & 255) !== 0) return;
    if (Date.now() - t0 > limit)
      throw new ScadError(
        L(
          `Obliczenia trwały ponad ${Math.round(limit / 1000)} s i zostały przerwane — uprość model lub zmniejsz $fn`,
          `The calculation took over ${Math.round(limit / 1000)} s and was stopped — simplify the model or lower $fn`,
        ),
        line,
      );
  }

  // --- zmienne
  function getVar(name, ctx, line) {
    const dynamic = name[0] === '$' && name !== '$children';
    for (let c = ctx; c; c = dynamic ? c.dyn : c.parent) if (c.vars.has(name)) return c.vars.get(name);
    warn(L(`Nieznana zmienna „${name}”`, `Unknown variable “${name}”`), line);
    return undefined;
  }
  const special = (name, ctx, d) => {
    for (let c = ctx; c; c = c.dyn) if (c.vars.has(name)) return c.vars.get(name);
    return d;
  };
  function findFn(name, ctx) {
    for (let c = ctx; c; c = c.parent) {
      const v = c.vars.get(name);
      if (v instanceof Fn) return v;
      const d = c.block?.funcs.get(name);
      if (d) return new Fn(d, c);
    }
    return null;
  }
  // przypisania w bloku: liczone przed resztą, ostatnia wartość wygrywa (jak w OpenSCAD)
  function runAssigns(block, ctx, over) {
    const last = new Map();
    for (const a of block.assigns) last.set(a.name, a);
    for (const [name, a] of last) {
      const v = over && name in over ? over[name] : ev(a.e, ctx);
      ctx.set(name, v);
    }
  }
  // wiąże argumenty wywołania z parametrami funkcji lub modułu
  function bind(def, args, defCtx, caller, block) {
    const ctx = new Ctx(defCtx, dynOf(caller), block);
    let pos = 0;
    for (const a of args) {
      const v = ev(a.e, caller);
      if (a.name === null) {
        if (pos < def.params.length) ctx.set(def.params[pos++].name, v);
      } else if (a.name[0] === '$' || def.params.some(q => q.name === a.name)) ctx.set(a.name, v);
      else
        warn(
          L(
            `„${def.name || 'function'}” nie ma parametru „${a.name}”`,
            `“${def.name || 'function'}” has no parameter “${a.name}”`,
          ),
          a.e.line,
        );
    }
    for (const q of def.params) if (!ctx.vars.has(q.name)) ctx.set(q.name, q.def ? ev(q.def, defCtx) : undefined);
    return ctx;
  }
  function letCtx(args, ctx) {
    for (const a of args) {
      const c = new Ctx(ctx, ctx);
      if (a.name) c.set(a.name, ev(a.e, ctx));
      ctx = c;
    }
    return ctx;
  }
  function doAssert(args, ctx, line) {
    const byName = n => args.find(a => a.name === n);
    const pos = args.filter(a => !a.name);
    const c = byName('condition') || pos[0],
      m = byName('message') || pos[c === pos[0] ? 1 : 0];
    if (c && truthy(ev(c.e, ctx))) return;
    const text = m ? toStr(ev(m.e, ctx)) : '';
    throw new ScadError(L('Warunek assert nie jest spełniony', 'Assertion failed') + (text ? ': ' + text : ''), line);
  }
  const doEcho = (args, ctx, line) =>
    say('echo', args.map(a => (a.name ? a.name + ' = ' : '') + toStr(ev(a.e, ctx), true)).join(', '), line);

  // --- wyrażenia
  function callFn(e, ctx) {
    // rekurencja ogonowa wykonywana w pętli — bez przepełnienia stosu
    for (;;) {
      tick(e.line);
      let fn = null;
      if (e.f.t === 'var') {
        fn = findFn(e.f.name, ctx);
        if (!fn) return builtin(e, ctx);
      } else fn = ev(e.f, ctx);
      if (!(fn instanceof Fn)) {
        warn(L('Wywołanie czegoś, co nie jest funkcją', 'Calling something that is not a function'), e.line);
        return undefined;
      }
      let c = bind(fn.def, e.args, fn.ctx, ctx),
        b = fn.def.body;
      for (;;) {
        if (b.t === 'cond') b = truthy(ev(b.c, c)) ? b.a : b.b;
        else if (b.t === 'let') {
          c = letCtx(b.args, c);
          b = b.body;
        } else if (b.t === 'assert') {
          doAssert(b.args, c, b.line);
          b = b.body;
        } else break;
      }
      if (b.t !== 'call') return ev(b, c);
      e = b;
      ctx = c;
    }
  }
  let randCalls = 0;
  function builtin(e, ctx) {
    const name = e.f.name,
      a = e.args.map(x => ev(x.e, ctx));
    if (name === 'rands') {
      const [lo, hi, n, seed] = a;
      if (![lo, hi, n].every(isNum)) return undefined;
      const r = rng(isNum(seed) ? seed : 1 + randCalls++); // bez ziarna też powtarzalnie — model po otwarciu jest ten sam
      return Array.from({ length: Math.max(0, Math.min(MAX_LIST, Math.floor(n))) }, () => lo + r() * (hi - lo));
    }
    if (name === 'parent_module') return undefined;
    if (!Object.hasOwn(FUNCS, name)) {
      warn(L(`Nieznana funkcja „${name}”`, `Unknown function “${name}”`), e.line);
      return undefined;
    }
    return FUNCS[name](...a);
  }
  function iterate(v, line, fn) {
    if (v instanceof Range) {
      const n = v.count;
      if (n > MAX_LIST)
        throw new ScadError(L('Zbyt wiele powtórzeń pętli for', 'Too many iterations of a for loop'), line);
      for (let i = 0; i < n; i++) {
        tick(line);
        fn(v.from + i * v.step);
      }
    } else if (isArr(v) || typeof v === 'string')
      for (const x of v) {
        tick(line);
        fn(x);
      }
    else if (v !== undefined) fn(v);
  }
  function loop(args, k, ctx, line, fn) {
    if (k === args.length) return fn(ctx);
    iterate(ev(args[k].e, ctx), line, x => {
      const c = new Ctx(ctx, ctx);
      if (args[k].name) c.set(args[k].name, x);
      loop(args, k + 1, c, line, fn);
    });
  }
  function collect(e, ctx, out) {
    switch (e.t) {
      case 'lfor':
        loop(e.args, 0, ctx, e.line, c => collect(e.body, c, out));
        break;
      case 'lforc': {
        let c = letCtx(e.init, ctx);
        while (truthy(ev(e.cond, c))) {
          tick(e.line);
          collect(e.body, c, out);
          const nx = new Ctx(ctx, ctx);
          // nowe wartości liczone ze starych, po kolei
          for (const [k, v] of c.vars) nx.set(k, v);
          for (const i of e.init) nx.set(i.name, getVar(i.name, c, e.line));
          for (const s of e.next) nx.set(s.name, ev(s.e, nx));
          c = nx;
        }
        break;
      }
      case 'lif':
        if (truthy(ev(e.c, ctx))) collect(e.a, ctx, out);
        else if (e.b) collect(e.b, ctx, out);
        break;
      case 'llet':
        collect(e.body, letCtx(e.args, ctx), out);
        break;
      case 'each': {
        const tmp = [];
        collect(e.a, ctx, tmp);
        for (const v of tmp)
          if (isArr(v) || v instanceof Range || typeof v === 'string') iterate(v, e.line, x => out.push(x));
          else out.push(v);
        break;
      }
      default:
        out.push(ev(e, ctx));
    }
    if (out.length > MAX_LIST) throw new ScadError(L('Zbyt długa lista', 'The list is too long'), e.line);
  }
  function ev(e, ctx) {
    switch (e.t) {
      case 'lit':
        return e.v;
      case 'var':
        if (!ctx.vars.has(e.name) && e.name[0] !== '$') {
          for (let c = ctx; c; c = c.parent) if (c.vars.has(e.name)) return c.vars.get(e.name);
          return getVar(e.name, ctx, e.line);
        }
        return getVar(e.name, ctx, e.line);
      case 'un': {
        const v = ev(e.a, ctx);
        if (e.op === '!') return !truthy(v);
        if (e.op === '-') return isNum(v) ? -v : isArr(v) ? multiply(-1, v) : undefined;
        if (e.op === '~') return isNum(v) ? -Math.trunc(v) - 1 : undefined;
        return v;
      }
      case 'bin': {
        const a = ev(e.a, ctx);
        if (e.op === '&&') return truthy(a) && truthy(ev(e.b, ctx));
        if (e.op === '||') return truthy(a) || truthy(ev(e.b, ctx));
        const b = ev(e.b, ctx);
        const r = binop(e.op, a, b);
        if (r === undefined)
          warn(
            L(
              `Działania „${e.op}” nie da się wykonać na tych wartościach`,
              `The operation “${e.op}” does not work on these values`,
            ) + `: ${toStr(a, true).slice(0, 40)} ${e.op} ${toStr(b, true).slice(0, 40)}`,
            e.line,
          );
        return r;
      }
      case 'cond':
        return ev(truthy(ev(e.c, ctx)) ? e.a : e.b, ctx);
      case 'vec': {
        const out = [];
        for (const it of e.items) collect(it, ctx, out);
        return out;
      }
      case 'range': {
        const a = ev(e.from, ctx),
          s = e.step ? ev(e.step, ctx) : 1,
          b = ev(e.to, ctx);
        if (!isNum(a) || !isNum(b) || !isNum(s) || s === 0) {
          warn(L('Niepoprawny zakres [od : krok : do]', 'Invalid range [from : step : to]'), e.line);
          return undefined;
        }
        // [od : do] z od > do OpenSCAD odwraca; z podanym krokiem taki zakres jest pusty
        return !e.step && a > b ? new Range(b, 1, a) : new Range(a, s, b);
      }
      case 'idx': {
        const a = ev(e.a, ctx),
          i = ev(e.i, ctx);
        if (!isNum(i) || i < 0) return undefined;
        if (a instanceof Range) return [a.from, a.step, a.to][Math.floor(i)];
        return typeof a === 'string' ? [...a][Math.floor(i)] : isArr(a) ? a[Math.floor(i)] : undefined;
      }
      case 'dot': {
        const a = ev(e.a, ctx),
          i = 'xyz'.indexOf(e.k);
        return isArr(a) && e.k.length === 1 && i >= 0 ? a[i] : undefined;
      }
      case 'call':
        return callFn(e, ctx);
      case 'fn':
        return new Fn(e, ctx);
      case 'let':
        return ev(e.body, letCtx(e.args, ctx));
      case 'assert':
        doAssert(e.args, ctx, e.line);
        return ev(e.body, ctx);
      case 'echo':
        doEcho(e.args, ctx, e.line);
        return ev(e.body, ctx);
      default: {
        const out = [];
        collect(e, ctx, out);
        return out[0];
      }
    }
  }

  // --- moduły: każda instrukcja daje { dim: 2|3, obj } albo null (pusto)
  const roots = []; // elementy z modyfikatorem „!”
  let hasRoot = false,
    color = null,
    depth = 0;
  const union = items =>
    geo.union(items.filter(Boolean), () =>
      warn(
        L(
          'Połączono kształty płaskie (2D) z bryłami (3D) — użyto tylko rodzaju, który był pierwszy',
          'Flat (2D) shapes were mixed with solids (3D) — only the kind that came first was used',
        ),
      ),
    );

  // wyniki instrukcji bloku; pick — tylko instrukcja o tym numerze
  function runBlock(block, parent, dyn, pick) {
    const ctx = new Ctx(parent, dyn, block);
    runAssigns(block, ctx);
    const list = active(block);
    const todo = pick === undefined ? list : list.slice(pick, pick + 1);
    // undefined = instrukcja bez geometrii (echo, niespełniony if); null = pusty kształt, który się liczy
    return todo.map(s => exec(s, ctx)).filter(r => r !== undefined);
  }
  function exec(s, ctx) {
    tick(s.line, true);
    if (++depth > 600) throw new ScadError(L('Zbyt głęboka rekurencja modułu', 'Module recursion is too deep'), s.line);
    try {
      const r = s.t === 'if' ? execIf(s, ctx) : execInst(s, ctx);
      if (s.mods.has('!')) {
        hasRoot = true;
        roots.push(r);
      }
      return r;
    } catch (err) {
      if (err instanceof ScadError && !err.line) err.line = s.line;
      throw err;
    } finally {
      depth--;
    }
  }
  function execIf(s, ctx) {
    const b = truthy(ev(s.c, ctx)) ? s.a : s.b;
    return b ? union(runBlock(b, ctx, ctx)) : undefined; // undefined = brak elementu (difference go pomija)
  }
  function findMod(name, ctx) {
    for (let c = ctx; c; c = c.parent) {
      const d = c.block?.mods.get(name);
      if (d) return { def: d, ctx: c };
    }
    return null;
  }
  function execInst(s, ctx) {
    const m = findMod(s.name, ctx);
    if (m) {
      const c = bind(m.def, s.args, m.ctx, ctx, m.def.body);
      const count = active(s.body).length;
      c.kids = { block: s.body, ctx, count };
      c.vars.set('$children', count);
      runAssigns(m.def.body, c);
      return union(active(m.def.body).map(k => exec(k, c)));
    }
    if (!Object.hasOwn(MODULES, s.name)) {
      warn(L(`Nieznany moduł „${s.name}”`, `Unknown module “${s.name}”`), s.line);
      return null;
    }
    if (PRIMITIVES.has(s.name) && s.body.insts.length)
      warn(
        L(
          `Po „${s.name}(…)” brakuje średnika — następny element pominięto`,
          `A semicolon is missing after “${s.name}(…)” — the next element was skipped`,
        ),
        s.line,
      );
    return MODULES[s.name](s, ctx);
  }
  // argumenty modułu wbudowanego: names — kolejność parametrów pozycyjnych
  function argsOf(s, ctx, names) {
    const a = Object.create(null);
    let pos = 0;
    const own = new Ctx(ctx, ctx);
    for (const x of s.args) {
      const v = ev(x.e, ctx);
      if (x.name === null) {
        if (pos < names.length) a[names[pos++]] = v;
      } else if (x.name[0] === '$') own.set(x.name, v);
      else a[x.name] = v;
    }
    a.frag = r => geo.fragments(r, +special('$fn', own, 0) || 0, +special('$fs', own, 2), +special('$fa', own, 12));
    a.autoSlices = (r, h, twist) => {
      // liczba warstw skręconego wyciągnięcia, jak w OpenSCAD
      const t = Math.abs(twist),
        fn = +special('$fn', own, 0) || 0,
        len = Math.hypot((r * t * Math.PI) / 180, h);
      const n =
        fn > 0
          ? (t / 360) * fn
          : Math.min(t / Math.max(0.01, +special('$fa', own, 12)), len / Math.max(0.01, +special('$fs', own, 2)));
      return Math.max(1, Math.ceil(t / 120), Math.ceil(n));
    };
    a.kids = () => runBlock(s.body, ctx, dynOf(own)); // $fn itp. z argumentów działa też na dzieci
    return a;
  }
  const kids = (s, ctx) => runBlock(s.body, ctx, ctx);
  const num = (v, d) => (isNum(v) && isFinite(v) ? v : d);
  const vec3 = (v, d) => (isNum(v) ? [v, v, v] : isArr(v) ? [0, 1, 2].map(i => num(v[i], d)) : null);
  const moved = (s, a, mat) => {
    const u = union(a.kids());
    if (!u) return null;
    if (!mat || mat.flat().some(v => !isFinite(v))) {
      warn(L(`Niepoprawne argumenty „${s.name}”`, `Invalid arguments of “${s.name}”`), s.line);
      return u;
    }
    const r = geo.transform(u, mat);
    if (!r) warn(L('Skalowanie do zera — obiekt pominięto', 'Scaled to zero — the object was skipped'), s.line);
    return r;
  };
  const radius = (r, d, both, dflt) => (num(d, null) !== null ? d / 2 : (num(r, null) ?? num(both, dflt)));
  const unsupported = s => {
    warn(
      L(
        `„${s.name}” nie jest obsługiwane — element pominięto`,
        `“${s.name}” is not supported — the element was skipped`,
      ),
      s.line,
    );
    return null;
  };

  const MODULES = {
    cube(s, ctx) {
      const a = argsOf(s, ctx, ['size', 'center']);
      return geo.cube(vec3(a.size ?? 1, 0) || [1, 1, 1], a.center === true);
    },
    sphere(s, ctx) {
      const a = argsOf(s, ctx, ['r']);
      const r = radius(a.r, a.d, undefined, 1);
      return r > 0 ? geo.sphere(r, a.frag(r)) : null;
    },
    cylinder(s, ctx) {
      const a = argsOf(s, ctx, ['h', 'r1', 'r2', 'center']);
      const both = num(a.d, null) !== null ? a.d / 2 : a.r;
      const r1 = radius(a.r1, a.d1, both, 1),
        r2 = radius(a.r2, a.d2, both, 1),
        h = num(a.h, 1);
      if (h <= 0 || r1 < 0 || r2 < 0 || r1 + r2 <= 0) return null;
      return geo.cylinder(h, r1, r2, a.frag(Math.max(r1, r2)), a.center === true);
    },
    polyhedron(s, ctx) {
      const a = argsOf(s, ctx, ['points', 'faces', 'convexity']);
      const faces = a.faces ?? a.triangles;
      if (!isArr(a.points) || !isArr(faces)) return null;
      const pts = a.points.map(q => vec3(q, 0) || [0, 0, 0]);
      const fs = faces.filter(numVec);
      if (fs.some(f => f.some(i => !pts[i])))
        throw new ScadError(
          L('polyhedron: ściana wskazuje punkt, którego nie ma', 'polyhedron: a face uses a missing point'),
          s.line,
        );
      const r = geo.polyhedron(pts, fs);
      if (!r)
        throw new ScadError(
          L('polyhedron: ściany nie tworzą zamkniętej bryły', 'polyhedron: the faces do not form a closed solid'),
          s.line,
        );
      return r;
    },
    square(s, ctx) {
      const a = argsOf(s, ctx, ['size', 'center']);
      const v = isNum(a.size) ? [a.size, a.size] : isArr(a.size) ? [num(a.size[0], 0), num(a.size[1], 0)] : [1, 1];
      return geo.square(v, a.center === true);
    },
    circle(s, ctx) {
      const a = argsOf(s, ctx, ['r']);
      const r = radius(a.r, a.d, undefined, 1);
      return r > 0 ? geo.circle(r, a.frag(r)) : null;
    },
    polygon(s, ctx) {
      const a = argsOf(s, ctx, ['points', 'paths', 'convexity']);
      if (!isArr(a.points)) return null;
      const pts = a.points.filter(numVec).map(q => [q[0], q[1] ?? 0]);
      let paths = a.paths;
      if (numVec(paths)) paths = [paths];
      if (!isArr(paths) || !paths.length) paths = [pts.map((_, i) => i)];
      return geo.polygon(paths.filter(isArr).map(q => q.map(i => pts[i]).filter(Boolean)));
    },
    text(s, ctx) {
      const a = argsOf(s, ctx, ['text', 'size', 'font', 'halign', 'valign', 'spacing', 'direction']);
      const size = num(a.size, 10);
      const r = geo.text(a.text === undefined ? '' : toStr(a.text), {
        size,
        halign: a.halign || 'left',
        valign: a.valign || 'baseline',
        spacing: num(a.spacing, 1),
        segments: Math.max(2, Math.ceil(a.frag(size) / 8)),
      });
      if (r?.missing)
        warn(L(`Czcionka nie ma znaków: ${r.missing}`, `The font has no characters: ${r.missing}`), s.line);
      return r?.item || null;
    },
    translate(s, ctx) {
      const a = argsOf(s, ctx, ['v']);
      const t = isArr(a.v) ? vec3(a.v, 0) : null;
      return moved(s, a, t && geo.translation(t));
    },
    rotate(s, ctx) {
      const a = argsOf(s, ctx, ['a', 'v']);
      let m = null;
      if (isArr(a.a)) m = geo.rotation(vec3(a.a, 0));
      else if (isNum(a.a)) m = geo.axisRotation(a.a, (isArr(a.v) && vec3(a.v, 0)) || [0, 0, 1]);
      return moved(s, a, m);
    },
    scale(s, ctx) {
      const a = argsOf(s, ctx, ['v']),
        v = vec3(a.v, 1);
      return moved(s, a, v && geo.scaling(v));
    },
    mirror(s, ctx) {
      const a = argsOf(s, ctx, ['v']);
      return moved(s, a, geo.mirroring(vec3(a.v ?? [1, 0, 0], 0) || [1, 0, 0]));
    },
    multmatrix(s, ctx) {
      const a = argsOf(s, ctx, ['m']),
        m = a.m;
      const I = (i, j) => (i === j ? 1 : 0);
      return moved(s, a, isArr(m) ? [0, 1, 2].map(i => [0, 1, 2, 3].map(j => num(m[i]?.[j], I(i, j)))) : null);
    },
    resize(s, ctx) {
      const a = argsOf(s, ctx, ['newsize', 'auto']);
      const u = union(a.kids());
      const auto = isArr(a.auto) ? a.auto : [a.auto, a.auto, a.auto];
      return (
        u &&
        geo.resize(
          u,
          vec3(a.newsize, 0) || [0, 0, 0],
          auto.map(x => x === true),
        )
      );
    },
    color(s, ctx) {
      const a = argsOf(s, ctx, ['c', 'alpha']);
      const hex = cssColor(a.c);
      if (hex && !color) color = hex;
      return union(a.kids());
    },
    union: (s, ctx) => union(kids(s, ctx)),
    group: (s, ctx) => union(kids(s, ctx)),
    render: (s, ctx) => union(kids(s, ctx)),
    difference(s, ctx) {
      const [first, ...rest] = kids(s, ctx);
      return first ? geo.difference(first, rest.filter(Boolean)) : null;
    },
    intersection: (s, ctx) => geo.intersection(kids(s, ctx)),
    hull: (s, ctx) => geo.hull(kids(s, ctx).filter(Boolean)),
    minkowski(s, ctx) {
      const list = kids(s, ctx).filter(Boolean);
      try {
        return geo.minkowski(list);
      } catch (err) {
        if (err.message !== 'minkowski') throw err;
        throw new ScadError(
          L('minkowski: kształty są zbyt złożone — zmniejsz $fn', 'minkowski: the shapes are too complex — lower $fn'),
          s.line,
        );
      }
    },
    linear_extrude(s, ctx) {
      const a = argsOf(s, ctx, ['height', 'center', 'convexity', 'twist', 'slices', 'scale']);
      const u = union(a.kids());
      const v = isArr(a.v) ? vec3(a.v, 0) : null;
      const h = num(a.height ?? a.h, v ? Math.hypot(...v) : 100);
      if (!u || u.dim !== 2 || h <= 0) {
        if (u && u.dim !== 2)
          warn(L('linear_extrude wymaga kształtu płaskiego (2D)', 'linear_extrude needs a flat (2D) shape'), s.line);
        return null;
      }
      const sc = isArr(a.scale) ? [num(a.scale[0], 1), num(a.scale[1], 1)] : [num(a.scale, 1), num(a.scale, 1)];
      return geo.linearExtrude(u, {
        h,
        v,
        center: a.center === true,
        twist: num(a.twist, 0),
        slices: num(a.slices, 0),
        scale: sc.map(x => Math.max(0, x)),
        frag: a.frag,
        autoSlices: a.autoSlices,
      });
    },
    rotate_extrude(s, ctx) {
      const a = argsOf(s, ctx, ['angle', 'start', 'convexity']);
      const u = union(a.kids());
      if (!u || u.dim !== 2) {
        if (u)
          warn(L('rotate_extrude wymaga kształtu płaskiego (2D)', 'rotate_extrude needs a flat (2D) shape'), s.line);
        return null;
      }
      const r = geo.rotateExtrude(u, num(a.angle, 360), num(a.start, isNum(a.angle) ? 0 : 180), a.frag);
      if (r === false)
        throw new ScadError(
          L(
            'rotate_extrude: kształt musi leżeć w całości po jednej stronie osi Y',
            'rotate_extrude: the shape must lie entirely on one side of the Y axis',
          ),
          s.line,
        );
      return r;
    },
    offset(s, ctx) {
      const a = argsOf(s, ctx, ['r', 'delta', 'chamfer']);
      const u = union(a.kids());
      if (!u || u.dim !== 2) return u;
      const round = isNum(a.r) || !isNum(a.delta);
      const d = round ? num(a.r, 1) : a.delta;
      return geo.offset(u, d, round ? 'round' : a.chamfer === true ? 'chamfer' : 'delta', a.frag(Math.abs(d)));
    },
    projection(s, ctx) {
      const a = argsOf(s, ctx, ['cut']);
      const u = union(a.kids());
      return u && u.dim === 3 ? geo.projection(u, a.cut === true) : null;
    },
    for(s, ctx) {
      const out = [];
      loop(s.args, 0, ctx, s.line, c => out.push(...runBlock(s.body, c, c)));
      return union(out);
    },
    intersection_for(s, ctx) {
      const out = [];
      loop(s.args, 0, ctx, s.line, c => out.push(union(runBlock(s.body, c, c))));
      return geo.intersection(out);
    },
    let(s, ctx) {
      const c = letCtx(s.args, ctx);
      return union(runBlock(s.body, c, c));
    },
    assign: (s, ctx) => MODULES.let(s, ctx),
    echo(s, ctx) {
      doEcho(s.args, ctx, s.line);
      return s.body.insts.length ? union(kids(s, ctx)) : undefined;
    },
    assert(s, ctx) {
      doAssert(s.args, ctx, s.line);
      return s.body.insts.length ? union(kids(s, ctx)) : undefined;
    },
    children(s, ctx) {
      let c = ctx;
      while (c && !c.kids) c = c.parent;
      if (!c) return null;
      const { block, ctx: from, count } = c.kids;
      const which = s.args.length ? ev(s.args[0].e, ctx) : undefined;
      // dzieci widzą zmienne miejsca wywołania, a zmienne $… — bieżące
      if (!s.args.length) return union(runBlock(block, from, dynOf(ctx)));
      const out = [];
      iterate(which, s.line, i => {
        if (isNum(i) && i >= 0 && i < count) out.push(...runBlock(block, from, dynOf(ctx), Math.floor(i)));
      });
      return union(out);
    },
    import: unsupported,
    surface: unsupported,
    roof: unsupported,
  };

  // --- start
  const top = new Ctx(null, null, prog.root);
  const builtins = { $fn: 0, $fa: 12, $fs: 2, $t: 0, $preview: false, $children: 0, PI: Math.PI };
  Object.assign(builtins, { $vpr: [55, 0, 25], $vpt: [0, 0, 0], $vpd: 140, $vpf: 22.5 });
  for (const [k, v] of Object.entries(builtins)) top.set(k, v);

  const over = {};
  for (const q of scadParams(source, L)) if (values && q.name in values) over[q.name] = scadValue(q, values[q.name]);
  let result;
  try {
    runAssigns(prog.root, top, over);
    const out = active(prog.root).map(s => exec(s, top));
    result = union(hasRoot ? roots : out);
    tick(0, true);
  } catch (err) {
    if (err instanceof RangeError)
      err = new ScadError(
        L('Zbyt głęboka rekurencja — sprawdź warunek zakończenia', 'Recursion is too deep — check the stop condition'),
      );
    err.messages = messages;
    throw err;
  }
  return { ...(result || { dim: 0, obj: null }), color, messages };
}
const PRIMITIVES = new Set(['cube', 'sphere', 'cylinder', 'polyhedron', 'square', 'circle', 'polygon', 'text']);
// instrukcje bloku bez wyłączonych modyfikatorem: * (pomiń) i % (tylko podgląd)
const active = block => block.insts.filter(s => !s.mods.has('*') && !s.mods.has('%'));

// kolor OpenSCAD: nazwa CSS, #rgb / #rrggbb albo [r, g, b] w zakresie 0–1
const CSS = {
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  pink: '#ffc0cb',
  brown: '#a52a2a',
  black: '#000000',
  white: '#ffffff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9',
  dimgray: '#696969',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  lime: '#00ff00',
  limegreen: '#32cd32',
  lightgreen: '#90ee90',
  darkgreen: '#006400',
  forestgreen: '#228b22',
  olive: '#808000',
  teal: '#008080',
  turquoise: '#40e0d0',
  navy: '#000080',
  royalblue: '#4169e1',
  steelblue: '#4682b4',
  skyblue: '#87ceeb',
  lightblue: '#add8e6',
  dodgerblue: '#1e90ff',
  deepskyblue: '#00bfff',
  darkblue: '#00008b',
  maroon: '#800000',
  darkred: '#8b0000',
  crimson: '#dc143c',
  firebrick: '#b22222',
  tomato: '#ff6347',
  coral: '#ff7f50',
  salmon: '#fa8072',
  gold: '#ffd700',
  khaki: '#f0e68c',
  beige: '#f5f5dc',
  ivory: '#fffff0',
  tan: '#d2b48c',
  wheat: '#f5deb3',
  chocolate: '#d2691e',
  sienna: '#a0522d',
  burlywood: '#deb887',
  peru: '#cd853f',
  violet: '#ee82ee',
  indigo: '#4b0082',
  orchid: '#da70d6',
  plum: '#dda0dd',
  lavender: '#e6e6fa',
  hotpink: '#ff69b4',
  slategray: '#708090',
};
function cssColor(c) {
  if (typeof c === 'string') {
    const s = c.trim().toLowerCase();
    const h = /^#([0-9a-f]{3,8})$/.exec(s);
    if (h) return '#' + (h[1].length < 6 ? [...h[1].slice(0, 3)].map(x => x + x).join('') : h[1].slice(0, 6));
    return Object.hasOwn(CSS, s) ? CSS[s] : null;
  }
  if (!numVec(c) || c.length < 3) return null;
  const hx = v =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return '#' + hx(c[0]) + hx(c[1]) + hx(c[2]);
}
