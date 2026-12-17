/**
 * Safe arithmetic formulas for data-driven amounts, e.g. "coins / 10 + 2" or "min(stacks * 2, 20)".
 * Hand-written parser: numbers, variables, + - * / %, parentheses, unary minus,
 * and the functions min, max, floor, ceil, round, abs, clamp. No eval, no property access.
 */
type Node =
  | { k: 'num'; v: number }
  | { k: 'var'; name: string }
  | { k: 'neg'; e: Node }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '%'; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

const FUNCS: Record<string, (...a: number[]) => number> = {
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  floor: (a = 0) => Math.floor(a),
  ceil: (a = 0) => Math.ceil(a),
  round: (a = 0) => Math.round(a),
  abs: (a = 0) => Math.abs(a),
  clamp: (v = 0, lo = 0, hi = 0) => Math.min(hi, Math.max(lo, v)),
};

export class FormulaError extends Error {
  override name = 'FormulaError';
}

function tokenize(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i; while (j < src.length && /[0-9.]/.test(src[j] as string)) j++;
      out.push(src.slice(i, j)); i = j; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i; while (j < src.length && /[A-Za-z0-9_]/.test(src[j] as string)) j++;
      out.push(src.slice(i, j)); i = j; continue;
    }
    if ('+-*/%(),'.includes(c)) { out.push(c); i++; continue; }
    throw new FormulaError(`Unexpected character '${c}' in formula "${src}"`);
  }
  return out;
}

function parse(src: string): Node {
  if (src.length > 500) throw new FormulaError('Formula too long (max 500 chars)');
  const t = tokenize(src);
  let p = 0;
  const peek = () => t[p];
  const take = (expect?: string) => {
    const tok = t[p++];
    if (tok === undefined || (expect !== undefined && tok !== expect)) {
      throw new FormulaError(`Expected ${expect ?? 'a value'} in formula "${src}"`);
    }
    return tok;
  };
  const expr = (): Node => {
    let a = term();
    while (peek() === '+' || peek() === '-') { const op = take() as '+' | '-'; a = { k: 'bin', op, a, b: term() }; }
    return a;
  };
  const term = (): Node => {
    let a = unary();
    while (peek() === '*' || peek() === '/' || peek() === '%') { const op = take() as '*' | '/' | '%'; a = { k: 'bin', op, a, b: unary() }; }
    return a;
  };
  const unary = (): Node => (peek() === '-' ? (take(), { k: 'neg', e: unary() }) : peek() === '+' ? (take(), unary()) : atom());
  const atom = (): Node => {
    const tok = take();
    if (tok === '(') { const e = expr(); take(')'); return e; }
    if (/^[0-9.]+$/.test(tok)) {
      const v = Number(tok);
      if (!Number.isFinite(v)) throw new FormulaError(`Bad number '${tok}'`);
      return { k: 'num', v };
    }
    if (/^[A-Za-z_]/.test(tok)) {
      if (peek() === '(') {
        if (!(tok in FUNCS)) throw new FormulaError(`Unknown function '${tok}'`);
        take('(');
        const args: Node[] = [];
        if (peek() !== ')') { args.push(expr()); while (peek() === ',') { take(','); args.push(expr()); } }
        take(')');
        return { k: 'call', fn: tok, args };
      }
      return { k: 'var', name: tok };
    }
    throw new FormulaError(`Unexpected '${tok}' in formula "${src}"`);
  };
  const root = expr();
  if (p !== t.length) throw new FormulaError(`Unexpected '${t[p]}' in formula "${src}"`);
  return root;
}

function evalNode(n: Node, vars: Readonly<Record<string, number>>): number {
  switch (n.k) {
    case 'num': return n.v;
    case 'var': return vars[n.name] ?? 0;
    case 'neg': return -evalNode(n.e, vars);
    case 'bin': {
      const a = evalNode(n.a, vars), b = evalNode(n.b, vars);
      switch (n.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? 0 : a / b;
        case '%': return b === 0 ? 0 : a % b;
      }
    }
    // eslint-disable-next-line no-fallthrough
    case 'call': return (FUNCS[n.fn] as (...a: number[]) => number)(...n.args.map((x) => evalNode(x, vars)));
  }
}

const cache = new Map<string, Node>();

export function compileFormula(src: string): (vars: Readonly<Record<string, number>>) => number {
  let node = cache.get(src);
  if (!node) { node = parse(src); if (cache.size < 2000) cache.set(src, node); }
  const n = node;
  return (vars) => { const v = evalNode(n, vars); return Number.isFinite(v) ? v : 0; };
}

/** Throws FormulaError if invalid. Returns the variable names used. */
export function validateFormula(src: string): string[] {
  const names = new Set<string>();
  const walk = (n: Node): void => {
    if (n.k === 'var') names.add(n.name);
    else if (n.k === 'neg') walk(n.e);
    else if (n.k === 'bin') { walk(n.a); walk(n.b); }
    else if (n.k === 'call') n.args.forEach(walk);
  };
  walk(parse(src));
  return [...names];
}

export function evaluateFormula(src: string, vars: Readonly<Record<string, number>> = {}): number {
  return compileFormula(src)(vars);
}
