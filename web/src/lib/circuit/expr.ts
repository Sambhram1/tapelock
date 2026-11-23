// Policy expression language for release/refund conditions.
//   expr    := or
//   or      := xor  (('|' | 'or')  xor)*
//   xor     := and  (('^' | 'xor') and)*
//   and     := unary (('&' | 'and') unary)*
//   unary   := ('!' | 'not') unary | primary
//   primary := '0' | '1' | ident | 'atleast' '(' int ',' expr (',' expr)* ')' | '(' expr ')'
// Identifiers name escrow inputs, e.g. `client`, `arbiter`, `deadline`.

export type Expr =
  | { k: 'const'; v: boolean }
  | { k: 'var'; name: string }
  | { k: 'not'; x: Expr }
  | { k: 'and' | 'or' | 'xor'; a: Expr; b: Expr }
  | { k: 'atleast'; n: number; xs: Expr[] };

export class ExprError extends Error {
  readonly pos: number;
  constructor(message: string, pos: number) {
    super(`${message} (at ${pos})`);
    this.pos = pos;
  }
}

type Tok = { t: 'id' | 'num' | 'sym'; v: string; pos: number };

const KEYWORDS: Record<string, string> = { and: '&', or: '|', xor: '^', not: '!' };

function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) i++;
    else if (/[A-Za-z_]/.test(c)) {
      const start = i;
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++;
      const word = src.slice(start, i);
      const kw = KEYWORDS[word.toLowerCase()];
      toks.push(kw ? { t: 'sym', v: kw, pos: start } : { t: 'id', v: word, pos: start });
    } else if (/[0-9]/.test(c)) {
      const start = i;
      while (i < src.length && /[0-9]/.test(src[i])) i++;
      toks.push({ t: 'num', v: src.slice(start, i), pos: start });
    } else if ('&|^!(),'.includes(c)) {
      toks.push({ t: 'sym', v: c, pos: i });
      // Accept C-style `&&` / `||` as aliases of `&` / `|`.
      i += (c === '&' || c === '|') && src[i + 1] === c ? 2 : 1;
    } else throw new ExprError(`unexpected character '${c}'`, i);
  }
  return toks;
}

export function parseExpr(src: string): Expr {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const endPos = src.length;
  const isSym = (v: string) => peek()?.t === 'sym' && peek().v === v;
  const expect = (v: string) => {
    if (!isSym(v)) throw new ExprError(`expected '${v}'`, peek()?.pos ?? endPos);
    p++;
  };

  const binary = (op: string, k: 'and' | 'or' | 'xor', next: () => Expr) => (): Expr => {
    let left = next();
    while (isSym(op)) {
      p++;
      left = { k, a: left, b: next() };
    }
    return left;
  };

  const primary = (): Expr => {
    const t = peek();
    if (!t) throw new ExprError('unexpected end of expression', endPos);
    if (t.t === 'num') {
      p++;
      if (t.v === '0' || t.v === '1') return { k: 'const', v: t.v === '1' };
      throw new ExprError(`only 0 and 1 are constants, got ${t.v}`, t.pos);
    }
    if (t.t === 'id') {
      p++;
      if (t.v.toLowerCase() === 'atleast' && isSym('(')) {
        p++;
        const nTok = peek();
        if (nTok?.t !== 'num') throw new ExprError('atleast needs a count first', nTok?.pos ?? endPos);
        p++;
        const xs: Expr[] = [];
        while (isSym(',')) {
          p++;
          xs.push(or());
        }
        expect(')');
        const n = Number(nTok.v);
        if (xs.length === 0) throw new ExprError('atleast needs at least one operand', nTok.pos);
        if (n > xs.length) throw new ExprError(`atleast(${n}, …) has only ${xs.length} operands`, nTok.pos);
        return { k: 'atleast', n, xs };
      }
      return { k: 'var', name: t.v };
    }
    if (isSym('(')) {
      p++;
      const e = or();
      expect(')');
      return e;
    }
    throw new ExprError(`unexpected '${t.v}'`, t.pos);
  };
  const unary = (): Expr => {
    if (isSym('!')) {
      p++;
      return { k: 'not', x: unary() };
    }
    return primary();
  };
  const and = binary('&', 'and', unary);
  const xor = binary('^', 'xor', and);
  const or: () => Expr = binary('|', 'or', xor);

  const e = or();
  if (p < toks.length) throw new ExprError(`unexpected '${toks[p].v}'`, toks[p].pos);
  return e;
}

export function exprVars(e: Expr, into = new Set<string>()): Set<string> {
  switch (e.k) {
    case 'var':
      into.add(e.name);
      break;
    case 'not':
      exprVars(e.x, into);
      break;
    case 'and':
    case 'or':
    case 'xor':
      exprVars(e.a, into);
      exprVars(e.b, into);
      break;
    case 'atleast':
      e.xs.forEach((x) => exprVars(x, into));
      break;
  }
  return into;
}

export function evalExpr(e: Expr, env: Record<string, boolean>): boolean {
  switch (e.k) {
    case 'const':
      return e.v;
    case 'var':
      if (!(e.name in env)) throw new Error(`unbound ${e.name}`);
      return env[e.name];
    case 'not':
      return !evalExpr(e.x, env);
    case 'and':
      return evalExpr(e.a, env) && evalExpr(e.b, env);
    case 'or':
      return evalExpr(e.a, env) || evalExpr(e.b, env);
    case 'xor':
      return evalExpr(e.a, env) !== evalExpr(e.b, env);
    case 'atleast':
      return e.xs.filter((x) => evalExpr(x, env)).length >= e.n;
  }
}
