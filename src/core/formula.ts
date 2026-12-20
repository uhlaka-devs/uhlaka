/**
 * A form's formula (ADR 0153 d4): the total the owner writes with the form's
 * numbers and choices by name. Numbers, `+ - * /`, brackets, comparisons
 * (`< <= > >= == !=`, worth 1 or 0), `min`, `max`, `round` and
 * `if(condition, then, else)`; nothing else: no other function, no loop, no
 * text. Read by this small parser (no `eval`, no dependency) into a tree of
 * plain arrays, which the server counts with {@link evaluate} and the page's
 * script counts with the same rules (`site-script.ts`, `ev`), as the visitor
 * types: the tree is given to the page, never the words to read again.
 *
 * A name is a field's id with `_` for each `-` (`nights_count` for
 * `nights-count`), or `sum`, what the form's prices add up to. A field the
 * formula reads gives a number (see `formulaValues` in `form.ts`).
 */

/** The most a formula may be, in characters, and how deep its brackets and calls may go. */
export const FORMULA_MAX = 500;
const DEPTH_MAX = 40;

/**
 * A formula read: `['n', 5]` a number, `['v', 'rooms']` a name, `['-', a]` a
 * minus before, `['+', a, b]` and the other operators, `['if', c, a, b]`,
 * `['min', a, b, …]`, `['max', …]`, `['round', a]` or `['round', a, digits]`.
 */
export type Formula = ['n', number] | ['v', string] | ['-', Formula] | [Operator, Formula, Formula] | ['if', Formula, Formula, Formula] | ['min' | 'max', ...Formula[]] | ['round', Formula] | ['round', Formula, Formula];
export type Operator = '+' | '-' | '*' | '/' | '<' | '<=' | '>' | '>=' | '==' | '!=';

/** Why a formula cannot be read: said to the owner when the form is saved. */
export class FormulaError extends Error {
  constructor(
    message: string,
    /** Where in the formula, counted from 0. */
    readonly at: number,
  ) {
    super(message);
  }
}

type Token = { kind: 'number'; value: number; at: number } | { kind: 'name'; value: string; at: number } | { kind: 'sign'; value: string; at: number } | { kind: 'end'; at: number };

const SIGNS = ['<=', '>=', '==', '!=', '<', '>', '+', '-', '*', '/', '(', ')', ','];
const FUNCTIONS = new Set(['min', 'max', 'round', 'if']);

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const number = /^(\d+(\.\d+)?|\.\d+)/.exec(text.slice(i));
    if (number) {
      out.push({ kind: 'number', value: Number(number[0]), at: i });
      i += number[0].length;
      continue;
    }
    const name = /^[A-Za-z][A-Za-z0-9_]*/.exec(text.slice(i));
    if (name) {
      out.push({ kind: 'name', value: name[0].toLowerCase(), at: i });
      i += name[0].length;
      continue;
    }
    const sign = SIGNS.find((s) => text.startsWith(s, i));
    if (!sign) throw new FormulaError(c === '"' || c === "'" ? 'a formula has no text: compare a choice by its position or its price' : `"${c}" cannot be in a formula`, i);
    out.push({ kind: 'sign', value: sign, at: i });
    i += sign.length;
  }
  out.push({ kind: 'end', at: text.length });
  return out;
}

/** Reads a formula into its tree, or throws a {@link FormulaError} saying what is wrong and where. */
export function parseFormula(text: string): Formula {
  if (text.length > FORMULA_MAX) throw new FormulaError(`a formula is at most ${FORMULA_MAX} characters`, FORMULA_MAX);
  const list = tokens(text);
  let at = 0;
  let depth = 0;
  const peek = (): Token => list[at] as Token;
  const isSign = (value: string): boolean => {
    const t = peek();
    return t.kind === 'sign' && t.value === value;
  };
  const expect = (value: string): void => {
    if (!isSign(value)) throw new FormulaError(peek().kind === 'end' ? `"${value}" is missing at the end` : `"${value}" was expected here`, peek().at);
    at++;
  };
  const deeper = (): void => {
    if (++depth > DEPTH_MAX) throw new FormulaError('the formula goes too deep', peek().at);
  };
  const comparison = (): Formula => {
    const left = sum();
    const t = peek();
    if (t.kind === 'sign' && ['<', '<=', '>', '>=', '==', '!='].includes(t.value)) {
      at++;
      const right = sum();
      const next = peek();
      if (next.kind === 'sign' && ['<', '<=', '>', '>=', '==', '!='].includes(next.value)) throw new FormulaError('compare two things at a time: put one comparison in an if', next.at);
      return [t.value as Operator, left, right];
    }
    return left;
  };
  const sum = (): Formula => {
    let left = product();
    for (let t = peek(); t.kind === 'sign' && (t.value === '+' || t.value === '-'); t = peek()) {
      at++;
      left = [t.value, left, product()];
    }
    return left;
  };
  const product = (): Formula => {
    let left = unary();
    for (let t = peek(); t.kind === 'sign' && (t.value === '*' || t.value === '/'); t = peek()) {
      at++;
      left = [t.value, left, unary()];
    }
    return left;
  };
  const unary = (): Formula => {
    if (isSign('-')) {
      at++;
      deeper();
      const inner = unary();
      depth--;
      return ['-', inner];
    }
    if (isSign('+')) {
      at++;
      return unary();
    }
    return primary();
  };
  const primary = (): Formula => {
    const t = peek();
    if (t.kind === 'number') {
      at++;
      return ['n', t.value];
    }
    if (t.kind === 'sign' && t.value === '(') {
      at++;
      deeper();
      const inner = comparison();
      depth--;
      expect(')');
      return inner;
    }
    if (t.kind === 'name') {
      at++;
      if (!isSign('(')) {
        if (FUNCTIONS.has(t.value)) throw new FormulaError(`${t.value} needs brackets: ${t.value}(…)`, t.at);
        return ['v', t.value];
      }
      if (!FUNCTIONS.has(t.value)) throw new FormulaError(`"${t.value}" is not one of the formula's functions (min, max, round, if)`, t.at);
      at++;
      deeper();
      const args: Formula[] = [];
      if (!isSign(')')) {
        args.push(comparison());
        while (isSign(',')) {
          at++;
          args.push(comparison());
        }
      }
      expect(')');
      depth--;
      const name = t.value;
      if (name === 'if') {
        if (args.length !== 3) throw new FormulaError('if takes three things: if(condition, then, else)', t.at);
        return ['if', args[0] as Formula, args[1] as Formula, args[2] as Formula];
      }
      if (name === 'round') {
        if (args.length !== 1 && args.length !== 2) throw new FormulaError('round takes a number, and how many decimals: round(x) or round(x, 2)', t.at);
        return args.length === 1 ? ['round', args[0] as Formula] : ['round', args[0] as Formula, args[1] as Formula];
      }
      if (args.length < 2) throw new FormulaError(`${name} takes two numbers or more: ${name}(a, b)`, t.at);
      return [name as 'min' | 'max', ...args];
    }
    if (t.kind === 'end') throw new FormulaError(at === 0 ? 'the formula is empty' : 'the formula ends too soon', t.at);
    throw new FormulaError(`"${t.value}" is not expected here`, t.at);
  };
  const tree = comparison();
  if (peek().kind !== 'end') {
    const t = peek() as Exclude<Token, { kind: 'end' }>;
    throw new FormulaError(t.kind === 'name' || t.kind === 'number' ? `an operator is missing before "${t.value}"` : `"${t.value}" is not expected here`, t.at);
  }
  return tree;
}

/** Every name a formula reads, once each, in the order they come. */
export function formulaNames(tree: Formula): string[] {
  const out = new Set<string>();
  const walk = (t: Formula): void => {
    if (t[0] === 'v') out.add(t[1]);
    else if (t[0] !== 'n') for (const part of t.slice(1) as Formula[]) walk(part);
  };
  walk(tree);
  return [...out];
}

/**
 * Counts a formula with the values of its names (a missing one is 0). A
 * division by nothing, or a result that is not a number, gives `NaN`: the
 * form is then refused, never sent with a made-up total. Only the branch of
 * an `if` that its condition chooses is counted.
 */
export function evaluate(tree: Formula, values: Record<string, number>): number {
  const ev = (t: Formula): number => {
    switch (t[0]) {
      case 'n':
        return t[1];
      case 'v':
        return Object.hasOwn(values, t[1]) ? (values[t[1]] as number) : 0;
      case 'if':
        return ev(t[1]) !== 0 ? ev(t[2]) : ev(t[3]);
      case 'min':
      case 'max': {
        const all = (t.slice(1) as Formula[]).map(ev);
        return t[0] === 'min' ? Math.min(...all) : Math.max(...all);
      }
      case 'round': {
        const digits = t.length === 3 ? ev(t[2] as Formula) : 0;
        if (!Number.isInteger(digits) || digits < -6 || digits > 6) return Number.NaN;
        const f = 10 ** digits;
        return Math.round(ev(t[1]) * f) / f;
      }
      default:
        break;
    }
    if (t.length === 2) return -ev(t[1] as Formula);
    const a = ev(t[1] as Formula);
    const b = ev(t[2] as Formula);
    switch (t[0]) {
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
        return b === 0 ? Number.NaN : a / b;
      case '<':
        return a < b ? 1 : 0;
      case '<=':
        return a <= b ? 1 : 0;
      case '>':
        return a > b ? 1 : 0;
      case '>=':
        return a >= b ? 1 : 0;
      case '==':
        return a === b ? 1 : 0;
      default:
        return a !== b ? 1 : 0;
    }
  };
  const result = ev(tree);
  return Number.isFinite(result) ? result : Number.NaN;
}
