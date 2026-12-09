/**
 * Spreadsheet formulas for the "계산 표" block: `=SUM(A1:A3)`, `=IF(B2>10,"많음","적음")`, `=A1*2+B1`.
 *
 * Own tokenizer + recursive-descent parser + evaluator. No eval / Function / workers: a cell can only
 * produce a number, text, true/false or an error code. Cycles give #CYCLE!, division by zero #DIV/0!.
 */

export type ErrorCode = "#CYCLE!" | "#DIV/0!" | "#REF!" | "#NAME?" | "#VALUE!" | "#ERROR!" | "#N/A";
export class FormulaError {
  code: ErrorCode;
  constructor(code: ErrorCode) { this.code = code; }
  toString() { return this.code; }
}
export type Value = number | string | boolean | FormulaError | null; // null = empty cell
type Range = { range: Value[] };
type Arg = Value | Range;

export const FUNCTIONS: { name: string; usage: string; help: string }[] = [
  { name: "SUM", usage: "SUM(A1:A5)", help: "합계" },
  { name: "AVERAGE", usage: "AVERAGE(A1:A5)", help: "평균 (빈 칸 제외)" },
  { name: "MIN", usage: "MIN(A1:A5)", help: "가장 작은 값" },
  { name: "MAX", usage: "MAX(A1:A5)", help: "가장 큰 값" },
  { name: "COUNT", usage: "COUNT(A1:A5)", help: "숫자 칸 수" },
  { name: "COUNTA", usage: "COUNTA(A1:A5)", help: "비어 있지 않은 칸 수" },
  { name: "IF", usage: 'IF(A1>10,"많음","적음")', help: "조건에 따라 값 고르기" },
  { name: "IFERROR", usage: 'IFERROR(A1/B1,0)', help: "오류면 대신할 값" },
  { name: "AND", usage: "AND(A1>0,B1>0)", help: "모두 참이면 참" },
  { name: "OR", usage: "OR(A1>0,B1>0)", help: "하나라도 참이면 참" },
  { name: "NOT", usage: "NOT(A1>0)", help: "참·거짓 뒤집기" },
  { name: "ROUND", usage: "ROUND(A1,2)", help: "자릿수 반올림" },
  { name: "ABS", usage: "ABS(A1)", help: "절댓값" },
  { name: "CONCAT", usage: 'CONCAT(A1," ",B1)', help: "글자 잇기 (& 도 가능)" },
  { name: "LEN", usage: "LEN(A1)", help: "글자 수" },
  { name: "UPPER", usage: "UPPER(A1)", help: "대문자로" },
  { name: "LOWER", usage: "LOWER(A1)", help: "소문자로" },
  { name: "TODAY", usage: "TODAY()", help: "오늘 날짜 (YYYY-MM-DD)" },
];

// ---------- cell addresses ----------
export function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function parseAddr(a: string): { col: number; row: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,5})$/.exec(a);
  if (!m) return null;
  const row = Number(m[2]) - 1;
  if (row < 0) return null;
  return { col: colIndex(m[1]), row };
}
export const addr = (col: number, row: number) => `${colName(col)}${row + 1}`;

// ---------- tokenizer ----------
type Tok =
  | { t: "num"; v: number } | { t: "str"; v: string } | { t: "ref"; v: string } | { t: "name"; v: string }
  | { t: "op"; v: string } | { t: "(" } | { t: ")" } | { t: "," } | { t: ":" };

function tokenize(src: string): Tok[] | FormulaError {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n") { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) return new FormulaError("#ERROR!");
      out.push({ t: "num", v: Number(m[0]) }); i += m[0].length; continue;
    }
    if (c === '"') {
      let s = ""; i++;
      while (i < src.length) {
        if (src[i] === '"') { if (src[i + 1] === '"') { s += '"'; i += 2; continue; } break; }
        s += src[i++];
      }
      if (src[i] !== '"') return new FormulaError("#ERROR!");
      i++; out.push({ t: "str", v: s }); continue;
    }
    const w = /^\$?[A-Za-z]{1,3}\$?\d+(?![A-Za-z0-9_(])/.exec(src.slice(i));
    if (w) { out.push({ t: "ref", v: w[0].replace(/\$/g, "").toUpperCase() }); i += w[0].length; continue; }
    const n = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (n) { out.push({ t: "name", v: n[0].toUpperCase() }); i += n[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") { out.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/^&=<>%".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    if (c === "(" || c === ")" || c === "," || c === ":") { out.push({ t: c } as Tok); i++; continue; }
    if (c === ";") { out.push({ t: "," }); i++; continue; } // some locales separate arguments with ;
    return new FormulaError("#ERROR!");
  }
  return out;
}

// ---------- parser (AST) ----------
type Node =
  | { k: "num"; v: number } | { k: "str"; v: string } | { k: "bool"; v: boolean }
  | { k: "ref"; a: string } | { k: "range"; from: string; to: string }
  | { k: "un"; op: string; x: Node } | { k: "bin"; op: string; l: Node; r: Node } | { k: "pct"; x: Node }
  | { k: "call"; name: string; args: Node[] };

function parse(toks: Tok[]): Node | FormulaError {
  let p = 0;
  const peek = () => toks[p];
  const isOp = (...ops: string[]) => { const t = peek(); return t?.t === "op" && ops.includes(t.v); };
  const fail = () => { throw new FormulaError("#ERROR!"); };

  function compare(): Node {
    let l = concat();
    while (isOp("=", "<>", "<", ">", "<=", ">=")) { const op = (toks[p++] as { v: string }).v; l = { k: "bin", op, l, r: concat() }; }
    return l;
  }
  function concat(): Node {
    let l = additive();
    while (isOp("&")) { p++; l = { k: "bin", op: "&", l, r: additive() }; }
    return l;
  }
  function additive(): Node {
    let l = mult();
    while (isOp("+", "-")) { const op = (toks[p++] as { v: string }).v; l = { k: "bin", op, l, r: mult() }; }
    return l;
  }
  function mult(): Node {
    let l = power();
    while (isOp("*", "/")) { const op = (toks[p++] as { v: string }).v; l = { k: "bin", op, l, r: power() }; }
    return l;
  }
  function power(): Node {
    let l = unary();
    while (isOp("^")) { p++; l = { k: "bin", op: "^", l, r: unary() }; }
    return l;
  }
  function unary(): Node {
    if (isOp("-", "+")) { const op = (toks[p++] as { v: string }).v; return { k: "un", op, x: unary() }; }
    let x = primary();
    while (isOp("%")) { p++; x = { k: "pct", x }; }
    return x;
  }
  function primary(): Node {
    const t = toks[p++];
    if (!t) return fail();
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "ref") {
      if (peek()?.t === ":") {
        p++;
        const t2 = toks[p++];
        if (t2?.t !== "ref") return fail();
        return { k: "range", from: t.v, to: t2.v };
      }
      return { k: "ref", a: t.v };
    }
    if (t.t === "name") {
      if (peek()?.t === "(") {
        p++;
        const args: Node[] = [];
        if (peek()?.t !== ")") {
          for (;;) {
            args.push(compare());
            if (peek()?.t === ",") { p++; continue; }
            break;
          }
        }
        if (toks[p++]?.t !== ")") return fail();
        return { k: "call", name: t.v, args };
      }
      if (t.v === "TRUE") return { k: "bool", v: true };
      if (t.v === "FALSE") return { k: "bool", v: false };
      throw new FormulaError("#NAME?");
    }
    if (t.t === "(") {
      const x = compare();
      if (toks[p++]?.t !== ")") return fail();
      return x;
    }
    return fail();
  }

  try {
    const n = compare();
    if (p !== toks.length) return new FormulaError("#ERROR!");
    return n;
  } catch (e) {
    if (e instanceof FormulaError) return e;
    throw e;
  }
}

// ---------- evaluation ----------
const isErr = (v: unknown): v is FormulaError => v instanceof FormulaError;

function toNum(v: Value): number | FormulaError {
  if (isErr(v)) return v;
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = literalNumber(v);
  return n == null ? new FormulaError("#VALUE!") : n;
}
function toStr(v: Value): string {
  if (v == null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return formatNumber(v);
  return String(v);
}
function toBool(v: Value): boolean | FormulaError {
  if (isErr(v)) return v;
  if (typeof v === "boolean") return v;
  if (v == null || v === "") return false;
  if (typeof v === "number") return v !== 0;
  const u = v.toUpperCase();
  if (u === "TRUE") return true;
  if (u === "FALSE") return false;
  return new FormulaError("#VALUE!");
}

/** "1,234.5" / "12%" / "-3" → number; anything else → null. */
export function literalNumber(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const pct = t.endsWith("%");
  const body = (pct ? t.slice(0, -1) : t).replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(body)) return null;
  const n = Number(body);
  return pct ? n / 100 : n;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "#VALUE!";
  // hide binary noise (0.1 + 0.2 → 0.3)
  return String(Number(n.toPrecision(12)));
}

export type EvalOptions = { today?: string };

/** Compute every cell. `cells` maps "A1" → raw input ("=..." for formulas). */
export function computeSheet(cells: Record<string, string>, opts: EvalOptions = {}): Record<string, Value> {
  const out: Record<string, Value> = {};
  const visiting = new Set<string>();
  const parsed = new Map<string, Node | FormulaError>();

  function cellValue(a: string): Value {
    if (a in out) return out[a];
    const raw = cells[a];
    if (raw == null || raw === "") return null;
    if (!raw.startsWith("=")) {
      const n = literalNumber(raw);
      const v: Value = n != null ? n : /^(true|false)$/i.test(raw.trim()) ? raw.trim().toUpperCase() === "TRUE" : raw;
      out[a] = v;
      return v;
    }
    if (visiting.has(a)) return new FormulaError("#CYCLE!");
    visiting.add(a);
    let node = parsed.get(a);
    if (!node) {
      const toks = tokenize(raw.slice(1));
      node = isErr(toks) ? toks : parse(toks);
      parsed.set(a, node);
    }
    let v: Value = isErr(node) ? node : evalNode(node);
    if (v == null) v = 0;
    visiting.delete(a);
    // a cell that is part of a cycle reports the cycle, not a downstream error
    out[a] = v;
    return v;
  }

  function rangeValues(from: string, to: string): Value[] | FormulaError {
    const f = parseAddr(from), t = parseAddr(to);
    if (!f || !t) return new FormulaError("#REF!");
    const [c0, c1] = [Math.min(f.col, t.col), Math.max(f.col, t.col)];
    const [r0, r1] = [Math.min(f.row, t.row), Math.max(f.row, t.row)];
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > 20000) return new FormulaError("#REF!");
    const vals: Value[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) vals.push(cellValue(addr(c, r)));
    return vals;
  }

  function evalArg(n: Node): Arg {
    if (n.k === "range") {
      const vals = rangeValues(n.from, n.to);
      return isErr(vals) ? vals : { range: vals };
    }
    return evalNode(n);
  }

  function evalNode(n: Node): Value {
    switch (n.k) {
      case "num": return n.v;
      case "str": return n.v;
      case "bool": return n.v;
      case "ref": return parseAddr(n.a) ? cellValue(n.a) : new FormulaError("#REF!");
      case "range": return new FormulaError("#VALUE!"); // a bare range outside a function
      case "pct": { const x = toNum(evalNode(n.x)); return isErr(x) ? x : x / 100; }
      case "un": {
        const x = toNum(evalNode(n.x));
        return isErr(x) ? x : n.op === "-" ? -x : x;
      }
      case "bin": {
        const l = evalNode(n.l), r = evalNode(n.r);
        if (isErr(l)) return l;
        if (isErr(r)) return r;
        if (n.op === "&") return toStr(l) + toStr(r);
        if (["=", "<>", "<", ">", "<=", ">="].includes(n.op)) return compareValues(n.op, l, r);
        const a = toNum(l), b = toNum(r);
        if (isErr(a)) return a;
        if (isErr(b)) return b;
        switch (n.op) {
          case "+": return a + b;
          case "-": return a - b;
          case "*": return a * b;
          case "/": return b === 0 ? new FormulaError("#DIV/0!") : a / b;
          case "^": { const x = Math.pow(a, b); return Number.isFinite(x) ? x : new FormulaError("#VALUE!"); }
        }
        return new FormulaError("#ERROR!");
      }
      case "call": return callFn(n.name, n.args);
    }
  }

  function flat(args: Node[]): Value[] | FormulaError {
    const vals: Value[] = [];
    for (const a of args) {
      const v = evalArg(a);
      if (isErr(v)) return v;
      if (v && typeof v === "object" && "range" in v) vals.push(...v.range);
      else vals.push(v as Value);
    }
    return vals;
  }
  // numbers from ranges: only numeric cells count; direct arguments are converted
  function numbers(args: Node[]): number[] | FormulaError {
    const nums: number[] = [];
    for (const a of args) {
      const v = evalArg(a);
      if (isErr(v)) return v;
      if (v && typeof v === "object" && "range" in v) {
        for (const x of v.range) {
          if (isErr(x)) return x;
          if (typeof x === "number") nums.push(x);
        }
      } else {
        const x = toNum(v as Value);
        if (isErr(x)) return x;
        nums.push(x);
      }
    }
    return nums;
  }

  function callFn(name: string, args: Node[]): Value {
    const need = (min: number, max = min) => args.length < min || args.length > max ? new FormulaError("#VALUE!") : null;
    switch (name) {
      case "SUM": { const ns = numbers(args); return isErr(ns) ? ns : ns.reduce((s, x) => s + x, 0); }
      case "AVERAGE": {
        const ns = numbers(args);
        if (isErr(ns)) return ns;
        return ns.length ? ns.reduce((s, x) => s + x, 0) / ns.length : new FormulaError("#DIV/0!");
      }
      case "MIN": { const ns = numbers(args); return isErr(ns) ? ns : ns.length ? Math.min(...ns) : 0; }
      case "MAX": { const ns = numbers(args); return isErr(ns) ? ns : ns.length ? Math.max(...ns) : 0; }
      case "COUNT": {
        const vs = flat(args);
        return isErr(vs) ? vs : vs.filter((x) => typeof x === "number").length;
      }
      case "COUNTA": {
        const vs = flat(args);
        return isErr(vs) ? vs : vs.filter((x) => x != null && x !== "").length;
      }
      case "IF": {
        const bad = need(2, 3); if (bad) return bad;
        const c = toBool(evalNode(args[0]));
        if (isErr(c)) return c;
        return c ? evalNode(args[1]) : args[2] ? evalNode(args[2]) : false;
      }
      case "IFERROR": {
        const bad = need(2); if (bad) return bad;
        const v = evalNode(args[0]);
        return isErr(v) ? evalNode(args[1]) : v;
      }
      case "AND": case "OR": {
        if (!args.length) return new FormulaError("#VALUE!");
        const vs = flat(args);
        if (isErr(vs)) return vs;
        const bs: boolean[] = [];
        for (const v of vs) { if (v == null) continue; const b = toBool(v); if (isErr(b)) return b; bs.push(b); }
        return name === "AND" ? bs.every(Boolean) : bs.some(Boolean);
      }
      case "NOT": { const bad = need(1); if (bad) return bad; const b = toBool(evalNode(args[0])); return isErr(b) ? b : !b; }
      case "ROUND": {
        const bad = need(1, 2); if (bad) return bad;
        const x = toNum(evalNode(args[0])); if (isErr(x)) return x;
        const d = args[1] ? toNum(evalNode(args[1])) : 0; if (isErr(d)) return d;
        const f = Math.pow(10, Math.trunc(d));
        return Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9) / f;
      }
      case "ABS": { const bad = need(1); if (bad) return bad; const x = toNum(evalNode(args[0])); return isErr(x) ? x : Math.abs(x); }
      case "CONCAT": case "CONCATENATE": {
        const vs = flat(args);
        if (isErr(vs)) return vs;
        const e = vs.find(isErr); if (e) return e;
        return vs.map(toStr).join("");
      }
      case "LEN": { const bad = need(1); if (bad) return bad; const v = evalNode(args[0]); return isErr(v) ? v : [...toStr(v)].length; }
      case "UPPER": case "LOWER": {
        const bad = need(1); if (bad) return bad;
        const v = evalNode(args[0]); if (isErr(v)) return v;
        return name === "UPPER" ? toStr(v).toUpperCase() : toStr(v).toLowerCase();
      }
      case "TODAY": {
        const bad = need(0); if (bad) return bad;
        return opts.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
      }
    }
    return new FormulaError("#NAME?");
  }

  for (const a of Object.keys(cells)) if (parseAddr(a)) cellValue(a);
  return out;
}

function compareValues(op: string, l: Value, r: Value): boolean {
  let a: number | string | boolean, b: number | string | boolean;
  const ln = typeof l === "number" || l == null, rn = typeof r === "number" || r == null;
  if (ln && rn) { a = (l as number | null) ?? 0; b = (r as number | null) ?? 0; }
  else if (typeof l === "boolean" && typeof r === "boolean") { a = l; b = r; }
  else { a = toStr(l).toLowerCase(); b = toStr(r).toLowerCase(); }
  switch (op) {
    case "=": return a === b;
    case "<>": return a !== b;
    case "<": return a < b;
    case ">": return a > b;
    case "<=": return a <= b;
    default: return a >= b;
  }
}

/** What a cell shows. */
export function display(v: Value | undefined): string {
  if (v == null) return "";
  if (v instanceof FormulaError) return v.code;
  if (typeof v === "number") return formatNumber(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return v;
}
