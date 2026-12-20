/**
 * Forms (ADR 0049): built on a screen of their own, kept by the site, and
 * shown on pages by the "Form" block, which names one. A form has its fields
 * in order, the consent every visitor ticks, and the words around them, in
 * the main language and translated by field into the others.
 *
 * What a visitor sends is checked here, field by field as the form says, so
 * the server and the tests read the same rules.
 */
import type { Block } from './blocks.ts';
import { evaluate, type Formula, FormulaError, formulaNames, parseFormula, FORMULA_MAX } from './formula.ts';
import { moneyOf } from './shop.ts';
import { isObject, slugify, str } from './util.ts';

export type FormFieldKind = 'text' | 'textarea' | 'email' | 'phone' | 'number' | 'date' | 'select' | 'radio' | 'checkboxes' | 'file' | 'step';
export const FORM_FIELD_KINDS: readonly FormFieldKind[] = ['text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'radio', 'checkboxes', 'file', 'step'];
/** The kinds a visitor answers by choosing among the owner's options. */
export const CHOICE_KINDS: readonly FormFieldKind[] = ['select', 'radio', 'checkboxes'];

/**
 * A "New step" row (ADR 0107 d5): not a field, the line between two steps.
 * Its label is the next step's title, which may be left empty.
 */
export const isStep = (field: Pick<FormField, 'kind'>): boolean => field.kind === 'step';

/** The kinds of file a file field takes (ADR 0107 d5), a closed list. */
export type FileKind = 'pictures' | 'pdf' | 'documents';
export const FILE_KINDS: readonly FileKind[] = ['pictures', 'pdf', 'documents'];
/** The endings each kind of file may have. */
export const FILE_ENDINGS: Record<FileKind, readonly string[]> = {
  pictures: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'avif'],
  pdf: ['pdf'],
  documents: ['doc', 'docx', 'odt', 'rtf', 'txt', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp'],
};
/** At most this much a file (10 MB), and this many files a field. */
export const FORM_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FORM_FILES_MAX = 3;

/** A field shown only when one earlier field holds a value (ADR 0107 d5): any value, or, for a choice, the option named. */
export interface FormCondition {
  field: string;
  /** The option chosen or ticked, in the main language; absent: any value at all. */
  is?: string;
}

export interface FormField {
  /** The name it is sent under: kept when the label changes, so what was sent stays readable. */
  id: string;
  kind: FormFieldKind;
  label: string;
  required: boolean;
  /** The options of a choice, in the main language; empty for the other kinds. */
  options: string[];
  /** Shown only when this holds (ADR 0107 d5); absent: always shown. */
  when?: FormCondition;
  /** A file field's kinds of file; absent for the other kinds. */
  accept?: FileKind[];
  /** A file field's number of files, 1 to 3; absent for the other kinds. */
  most?: number;
  /** A choice's price for each of its options, in cents of the main currency, in their order; 0 is no price (ADR 0143 d1). Absent: none has one. */
  prices?: number[];
  /** A number's price for one (ADR 0143 d1), in cents: the number is then a quantity, a whole number from 0 to {@link QUANTITY_MOST}. */
  unit?: number;
  /**
   * Prices for more (ADR 0153 d4), beside `unit`: from `from` on, each one
   * costs `unit` (cents), the whole quantity at the price of the last step it
   * reaches. In order, each from more and each cheaper than the one before.
   */
  steps?: PriceStep[];
}

/** A price for one from a quantity on (ADR 0153 d4). */
export interface PriceStep {
  from: number;
  unit: number;
}
/** A percentage of the total, added (a fee) or taken off (a discount), shown as a line of its own (ADR 0153 d4). */
export interface FormPercent {
  label: string;
  /** -100 to 100, two decimals at most, never 0: negative takes off. */
  percent: number;
}
/** The most steps a price for one may have, and the most percentages a form. */
export const PRICE_STEPS_MAX = 5;
export const FORM_PERCENTS_MAX = 3;

/** A form's words in another language: each a value over the main language's, which shows where one is missing. */
export interface FormTranslation {
  consent?: string;
  button?: string;
  sent?: string;
  failed?: string;
  /** Each field's label, by the field's id. */
  labels?: Record<string, string>;
  /** Each choice's options, by the field's id, in the same order as the main language's. */
  options?: Record<string, string[]>;
  /** Each percentage's label, in the same order as the main language's (ADR 0153 d4). */
  percents?: string[];
}

export interface Form {
  /** `contact`, `quote`: what the block and the messages name it by. */
  name: string;
  /** What the admin calls it. */
  title: string;
  fields: FormField[];
  /** What the visitor agrees to, ticked before anything is sent (ADR 0019 d2). */
  consent: string;
  button: string;
  /** What the page says when it was sent, and when it was not. */
  sent: string;
  failed: string;
  translations: Record<string, FormTranslation>;
  /** Up to three more addresses each message goes to, beside the owner's (ADR 0107 d5). */
  to: string[];
  /** After sending, the page the visitor is taken to, by its address in the main language (`''` is the home page); absent: the thank-you words. */
  then?: string;
  /** A price always counted (ADR 0143 d1), in cents of the main currency; absent: none. */
  base?: number;
  /** Paid through the shop when its total is more than 0 (ADR 0143 d3). */
  pay?: true;
  /** The VAT rate a paid form's order is charged at, one of the shop's (ADR 0143 d3); absent: the shop's first. */
  rate?: number;
  /** Percentages of the total, each a line of its own (ADR 0153 d4); absent: none. */
  percents?: FormPercent[];
  /** The owner's formula for the total (ADR 0153 d4), read by `parseFormula`; absent: the prices' sum. */
  formula?: string;
}

/** The most a priced number may say: a quantity (ADR 0143 d1). */
export const QUANTITY_MOST = 999;
/** The most a form's total may come to, in cents: what the shop writes as a price. */
export const FORM_TOTAL_MAX = 999_999_999;

export const MAX_FORMS = 50;
export const MAX_FORM_FIELDS = 30;
export const MAX_OPTIONS = 30;
/** How long each kind's answer may be. */
export const ANSWER_MAX: Record<FormFieldKind, number> = { text: 200, textarea: 5000, email: 254, phone: 40, number: 30, date: 10, select: 120, radio: 120, checkboxes: 2000, file: 400, step: 0 };
/** How many more addresses a form's messages may go to. */
export const MAX_FORM_TO = 3;
/** The names the form itself sends, which no field may take. */
const RESERVED = new Set(['back', 'form', 'website', 'consent', 'total', 'order']);
const FIELD_ID = /^[a-z][a-z0-9-]{0,39}$/;

/** The words the ready forms are made with, in the site's language. */
export interface FormWords {
  formName: string;
  formEmail: string;
  formMessage: string;
  formConsent: string;
  formSend: string;
  formSent: string;
  formFailed: string;
  formTitle: string;
}

/** The form a site starts with: a name, an address to answer, and the message (ADR 0019). */
export function contactForm(words: FormWords): Form {
  return {
    name: 'contact',
    title: words.formTitle,
    fields: [
      { id: 'name', kind: 'text', label: words.formName, required: true, options: [] },
      { id: 'email', kind: 'email', label: words.formEmail, required: true, options: [] },
      { id: 'message', kind: 'textarea', label: words.formMessage, required: true, options: [] },
    ],
    consent: words.formConsent,
    button: words.formSend,
    sent: words.formSent,
    failed: words.formFailed,
    translations: {},
    to: [],
  };
}

/** A form with nothing in it yet but the consent and the words around it. */
export function emptyForm(words: FormWords, name: string, title: string): Form {
  return { ...contactForm(words), name, title, fields: [] };
}

/** The name the next field of this form takes: `f1`, `f2`, … never one it has. */
export function nextFieldId(form: Pick<Form, 'fields'>): string {
  const taken = new Set(form.fields.map((f) => f.id));
  let n = 1;
  while (taken.has(`f${n}`)) n++;
  return `f${n}`;
}

const words = (value: unknown, max: number): string => str(value, max).trim();
const optionsOf = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.map((o) => words(o, 120)).filter(Boolean))].slice(0, MAX_OPTIONS) : [];

function cleanField(raw: unknown, taken: Set<string>, before: FormField[]): FormField | null {
  if (!isObject(raw)) return null;
  const kind = FORM_FIELD_KINDS.includes(raw.kind as FormFieldKind) ? (raw.kind as FormFieldKind) : 'text';
  const label = words(raw.label, 200);
  let id = str(raw.id, 40).toLowerCase();
  if (!FIELD_ID.test(id) || RESERVED.has(id) || taken.has(id)) id = nextFieldId({ fields: [...taken].map((one) => ({ id: one }) as FormField) });
  const options = CHOICE_KINDS.includes(kind) ? optionsOf(raw.options) : [];
  // A choice with nothing to choose cannot be answered; it is left out, not kept broken. A step may have no title.
  if ((!label && kind !== 'step') || (CHOICE_KINDS.includes(kind) && options.length === 0)) return null;
  taken.add(id);
  if (kind === 'step') return { id, kind, label, required: false, options: [] };
  const when = cleanCondition(raw.when, before);
  const field: FormField = { id, kind, label, required: raw.required === true, options, ...(when ? { when } : {}) };
  if (kind === 'file') {
    const accept = Array.isArray(raw.accept) ? FILE_KINDS.filter((k) => (raw.accept as unknown[]).includes(k)) : [];
    const most = Math.round(Number(raw.most));
    field.accept = accept.length ? accept : [...FILE_KINDS];
    field.most = Number.isFinite(most) ? Math.min(FORM_FILES_MAX, Math.max(1, most)) : 1;
  }
  // Prices (ADR 0143 d1): one for each option of a choice, kept in the options' order; a price for one on a number.
  if (CHOICE_KINDS.includes(kind) && Array.isArray(raw.prices)) {
    const given = raw.prices as unknown[];
    const prices = options.map((_, i) => moneyOf(given[i]) ?? 0);
    if (prices.some((p) => p > 0)) field.prices = prices;
  }
  if (kind === 'number') {
    const unit = moneyOf(raw.unit);
    if (unit) field.unit = unit;
    const steps = unit ? cleanSteps(raw.steps, unit) : [];
    if (steps.length) field.steps = steps;
  }
  return field;
}

/** Prices for more (ADR 0153 d4): each from a larger quantity (2 to 999) and cheaper than the one before; the rest is left out. */
function cleanSteps(raw: unknown, unit: number): PriceStep[] {
  const out: PriceStep[] = [];
  for (const one of Array.isArray(raw) ? raw.slice(0, 20) : []) {
    if (!isObject(one) || out.length === PRICE_STEPS_MAX) continue;
    const from = Math.floor(Number(one.from));
    const price = moneyOf(one.unit);
    const last = out.at(-1);
    if (!Number.isFinite(from) || from < 2 || from > QUANTITY_MOST || price === null || from <= (last?.from ?? 1) || price >= (last?.unit ?? unit)) continue;
    out.push({ from, unit: price });
  }
  return out;
}

/** The price for one at a quantity (ADR 0153 d4): the last step it reaches, else the field's own. */
export function unitAt(field: Pick<FormField, 'unit' | 'steps'>, quantity: number): number {
  let unit = field.unit ?? 0;
  for (const step of field.steps ?? []) if (quantity >= step.from) unit = step.unit;
  return unit;
}

/** Percentages as kept (ADR 0153 d4): each with a label and between -100 and 100, never 0; at most three. */
function cleanPercents(raw: unknown): FormPercent[] {
  const out: FormPercent[] = [];
  for (const one of Array.isArray(raw) ? raw.slice(0, 10) : []) {
    if (!isObject(one) || out.length === FORM_PERCENTS_MAX) continue;
    const label = words(one.label, 120);
    const typed = typeof one.percent === 'string' ? Number(one.percent.replace(',', '.')) : Number(one.percent);
    const percent = Math.round(typed * 100) / 100;
    if (label && Number.isFinite(percent) && percent !== 0 && percent >= -100 && percent <= 100) out.push({ label, percent });
  }
  return out;
}

/** The kinds a formula may read (ADR 0153 d4): a number, or a choice. */
const READ_KINDS: readonly FormFieldKind[] = ['number', ...CHOICE_KINDS];
/** The name a formula reads a field by: its id, with `_` for each `-`. */
export const formulaName = (id: string): string => id.replace(/-/g, '_');

/**
 * Why a form's formula cannot be kept (ADR 0153 d4), said to the owner on
 * saving, or null when it reads well: what the parser says, a name that is no
 * field, or a field it cannot read (only numbers and choices; `sum` is what
 * the prices add up to).
 */
export function formulaProblem(text: string, fields: Pick<FormField, 'id' | 'kind'>[]): string | null {
  try {
    const tree = parseFormula(text);
    for (const name of formulaNames(tree)) {
      if (name === 'sum') continue;
      const field = fields.find((f) => formulaName(f.id) === name);
      if (!field) return `"${name}" is not one of the form's fields`;
      if (!READ_KINDS.includes(field.kind)) return `"${name}" cannot be read by a formula: only numbers and choices can`;
    }
    return null;
  } catch (error) {
    return error instanceof FormulaError ? `${error.message} (at character ${error.at + 1})` : String(error);
  }
}

/** A form's formula read, when it has one that reads well. */
export function formulaOf(form: Pick<Form, 'formula' | 'fields'>): Formula | null {
  if (!form.formula || formulaProblem(form.formula, form.fields)) return null;
  return parseFormula(form.formula);
}

/**
 * What a formula reads for each option of a choice (ADR 0153 d4): its price
 * in the main currency (50.5 for 50,50) when the choice has prices; else its
 * position (1, 2, …) for a list or round buttons, and 1 for each box, so
 * boxes count how many are ticked. A field's value is what its chosen
 * options read, added.
 */
export function optionValues(field: Pick<FormField, 'kind' | 'options' | 'prices'>): number[] {
  if (field.prices) return field.options.map((_, i) => (field.prices?.[i] ?? 0) / 100);
  return field.options.map((_, i) => (field.kind === 'checkboxes' ? 1 : i + 1));
}

/** A condition names an earlier field that holds an answer, and, for a choice, one of its options; anything else is dropped. */
function cleanCondition(raw: unknown, before: FormField[]): FormCondition | undefined {
  if (!isObject(raw)) return undefined;
  const on = before.find((f) => f.id === raw.field && f.kind !== 'step' && f.kind !== 'file');
  if (!on) return undefined;
  const is = words(raw.is, 120);
  if (is && CHOICE_KINDS.includes(on.kind)) return on.options.includes(is) ? { field: on.id, is } : undefined;
  return { field: on.id };
}

function cleanTranslation(raw: unknown, fields: FormField[], percents = 0): FormTranslation {
  if (!isObject(raw)) return {};
  const out: FormTranslation = {};
  for (const key of ['consent', 'button', 'sent', 'failed'] as const) {
    const value = words(raw[key], key === 'consent' ? 600 : 300);
    if (value) out[key] = value;
  }
  const labels: Record<string, string> = {};
  const options: Record<string, string[]> = {};
  for (const field of fields) {
    const label = isObject(raw.labels) ? words(raw.labels[field.id], 200) : '';
    if (label) labels[field.id] = label;
    const given = isObject(raw.options) && Array.isArray(raw.options[field.id]) ? (raw.options[field.id] as unknown[]) : [];
    // One word for each option of the main language, in its order; a missing one shows the main language's.
    const list = field.options.map((_, i) => words(given[i], 120));
    if (list.some(Boolean)) options[field.id] = list;
  }
  if (Object.keys(labels).length) out.labels = labels;
  if (Object.keys(options).length) out.options = options;
  const given = Array.isArray(raw.percents) ? (raw.percents as unknown[]) : [];
  const labels2 = Array.from({ length: percents }, (_, i) => words(given[i], 120));
  if (labels2.some(Boolean)) out.percents = labels2;
  return out;
}

/** One form as the site keeps it: what cannot be a field is left out, and every word has a value. */
export function normalizeForm(raw: unknown, fallback: FormWords): Form | null {
  if (!isObject(raw)) return null;
  const name = slugify(raw.name).slice(0, 60);
  if (!name) return null;
  const taken = new Set<string>();
  const fields: FormField[] = [];
  for (const one of Array.isArray(raw.fields) ? raw.fields : []) {
    const field = cleanField(one, taken, fields);
    if (field) fields.push(field);
    if (fields.length === MAX_FORM_FIELDS) break;
  }
  // A step with nothing after it, or two in a row, divides nothing. One at the very start titles the first step, when there is another.
  for (let i = fields.length - 1; i >= 0; i--) if (isStep(fields[i] as FormField) && (i === fields.length - 1 || isStep(fields[i + 1] as FormField))) fields.splice(i, 1);
  if (fields.filter(isStep).length === 1 && fields[0] && isStep(fields[0])) fields.shift();
  const to = Array.isArray(raw.to) ? [...new Set(raw.to.map((a) => words(a, 254).toLowerCase()).filter(isEmail))].slice(0, MAX_FORM_TO) : [];
  const then = typeof raw.then === 'string' ? raw.then.split('/').map(slugify).filter(Boolean).join('/') : undefined;
  const base = moneyOf(raw.base);
  const percents = cleanPercents(raw.percents);
  // A formula is kept only when it reads well with these fields; saving one that does not is refused (`formulaProblem`).
  const formula = typeof raw.formula === 'string' ? raw.formula.trim() : '';
  const keepFormula = formula !== '' && formula.length <= FORMULA_MAX && formulaProblem(formula, fields) === null;
  const rate = typeof raw.rate === 'number' && Number.isFinite(raw.rate) && raw.rate >= 0 && raw.rate <= 100 ? Math.round(raw.rate * 100) / 100 : null;
  const translations: Record<string, FormTranslation> = {};
  if (isObject(raw.translations)) {
    for (const [language, value] of Object.entries(raw.translations).slice(0, 10)) {
      if (/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language)) translations[language] = cleanTranslation(value, fields, percents.length);
    }
  }
  return {
    name,
    title: words(raw.title, 120) || name,
    fields,
    consent: words(raw.consent, 600) || fallback.formConsent,
    button: words(raw.button, 60) || fallback.formSend,
    sent: words(raw.sent, 300) || fallback.formSent,
    failed: words(raw.failed, 300) || fallback.formFailed,
    translations,
    to,
    ...(then !== undefined ? { then } : {}),
    ...(base ? { base } : {}),
    // Paid only with an address to send the order to: a required e-mail field always shown (ADR 0143 d3).
    ...(raw.pay === true && fields.some((f) => f.kind === 'email' && f.required && !f.when) ? { pay: true as const } : {}),
    ...(rate !== null ? { rate } : {}),
    ...(percents.length ? { percents } : {}),
    ...(keepFormula ? { formula } : {}),
  };
}

/** The site's forms: each name once, at most MAX_FORMS. */
export function normalizeForms(input: unknown, fallback: FormWords): Form[] {
  const seen = new Set<string>();
  const out: Form[] = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const form = normalizeForm(raw, fallback);
    if (!form || seen.has(form.name)) continue;
    seen.add(form.name);
    out.push(form);
    if (out.length === MAX_FORMS) break;
  }
  return out;
}

/** What a field is shown with in a language: its label, and its options as the visitor reads them (each sent as the main language's). */
export interface ShownField extends FormField {
  /** The options' words in this language, one for each of `options`. */
  shown: string[];
}
export interface ShownForm extends Omit<Form, 'fields' | 'translations' | 'to' | 'then' | 'pay' | 'rate' | 'formula'> {
  fields: ShownField[];
}

/** A form in a language: its words there, the main language's where none is given. */
export function formIn(form: Form, language: string): ShownForm {
  const own = form.translations[language] ?? {};
  return {
    name: form.name,
    title: form.title,
    consent: own.consent || form.consent,
    button: own.button || form.button,
    sent: own.sent || form.sent,
    failed: own.failed || form.failed,
    ...(form.base ? { base: form.base } : {}),
    ...(form.percents ? { percents: form.percents.map((p, i) => ({ ...p, label: own.percents?.[i] || p.label })) } : {}),
    fields: form.fields.map((field) => ({
      ...field,
      label: own.labels?.[field.id] || field.label,
      shown: field.options.map((option, i) => own.options?.[field.id]?.[i] || option),
    })),
  };
}

/** The form a block shows: the one it names. A block from before forms had a name shows the contact form. */
export const formOf = (block: Pick<Block, 'content'>): string => (typeof block.content.form === 'string' && block.content.form) || 'contact';

/** Each form block in these blocks, with the form it names. */
export function formBlocks(blocks: Block[]): { block: Block; form: string }[] {
  const out: { block: Block; form: string }[] = [];
  const walk = (list: Block[]): void => {
    for (const block of list) {
      if (block.type === 'form') out.push({ block, form: formOf(block) });
      if (block.children) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

/** One answer as it is kept: the field, its label as the visitor read it in the main language, and what they gave. */
export interface Answer {
  id: string;
  label: string;
  value: string;
}

const EMAIL = /^[^\s@<>,;:"\\]+@[^\s@<>,;:"\\]+\.[^\s@<>,;:"\\]+$/;
export const isEmail = (value: string): boolean => value.length <= 254 && EMAIL.test(value);
const PHONE = /^\+?[\d\s().\/-]{3,40}$/;
const NUMBER = /^-?\d{1,20}([.,]\d{1,8})?$/;
const QUANTITY = /^\d{1,3}$/;

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** A file a visitor sent, as the form's check sees it: never its bytes. */
export interface SentFile {
  name: string;
  size: number;
}

/** A file's name as it is kept: no folder, no control character, at most 120 characters with its ending. */
export function fileName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim();
  const dot = base.lastIndexOf('.');
  const ending = dot > 0 ? base.slice(dot).slice(0, 10) : '';
  const stem = (dot > 0 ? base.slice(0, dot) : base).slice(0, 120 - ending.length);
  return stem ? `${stem}${ending}` : '';
}

/** The kind of file a name says it is, by its ending; null for one no file field takes. */
export function fileKindOf(name: string): FileKind | null {
  const ending = name.toLowerCase().split('.').pop() ?? '';
  return FILE_KINDS.find((kind) => FILE_ENDINGS[kind].includes(ending)) ?? null;
}

/**
 * Whether a file's first bytes are what its name says (ADR 0107 d5): a
 * picture or a PDF is told by its first bytes, an Office document by being a
 * zip or the old compound file; a text file by having no zero byte.
 */
export function looksLike(name: string, head: Uint8Array): boolean {
  const ending = name.toLowerCase().split('.').pop() ?? '';
  const starts = (...bytes: number[]): boolean => bytes.every((b, i) => head[i] === b);
  const ascii = (at: number, text: string): boolean => [...text].every((c, i) => head[at + i] === c.charCodeAt(0));
  switch (ending) {
    case 'jpg':
    case 'jpeg':
      return starts(0xff, 0xd8, 0xff);
    case 'png':
      return starts(0x89, 0x50, 0x4e, 0x47);
    case 'gif':
      return ascii(0, 'GIF8');
    case 'webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case 'heic':
    case 'avif':
      return ascii(4, 'ftyp');
    case 'pdf':
      return ascii(0, '%PDF-');
    case 'docx':
    case 'xlsx':
    case 'pptx':
    case 'odt':
    case 'ods':
    case 'odp':
      return starts(0x50, 0x4b, 0x03, 0x04);
    case 'doc':
    case 'xls':
    case 'ppt':
      return starts(0xd0, 0xcf, 0x11, 0xe0);
    case 'rtf':
      return ascii(0, '{\\rtf');
    case 'txt':
    case 'csv':
      return !head.includes(0);
    default:
      return false;
  }
}

/** What the browser's file picker is told a field takes: its endings. */
export const acceptOf = (field: Pick<FormField, 'accept'>): string => (field.accept ?? FILE_KINDS).flatMap((kind) => FILE_ENDINGS[kind].map((e) => `.${e}`)).join(',');

/** Whether a field's condition holds for what was given to the field it names. */
export function conditionHolds(when: FormCondition | undefined, given: (id: string) => string[]): boolean {
  if (!when) return true;
  const values = given(when.field).map((v) => v.trim()).filter(Boolean);
  return when.is ? values.includes(when.is) : values.length > 0;
}

/**
 * What a visitor sent, checked field by field (ADR 0049 d4): the answers to
 * keep, or the field that is wrong. `values` gives every value sent under a
 * name, as a form sends several for the boxes of one field; `files` the files
 * sent under a file field's name.
 *
 * A field whose condition does not hold was hidden from the visitor (ADR
 * 0107 d5): it is not required, and what came under its name is dropped. A
 * step is not a field and has no answer.
 */
export function checkAnswers(
  form: Pick<Form, 'fields' | 'base'> & Partial<Pick<Form, 'percents' | 'formula'>>,
  values: (name: string) => string[],
  files: (name: string) => SentFile[] = () => [],
  /** Each price in the currency the total is counted in (ADR 0151 d6): the main one's as it is, by default. */
  price: (cents: number) => number = (cents) => cents,
  /**
   * The smallest unit of money (ADR 0153 d4), in cents: 1, or 100 for a
   * currency without decimals; `main` for the main currency, in which a
   * formula is counted, `counted` for the one the total is counted in.
   */
  smallest: { main: number; counted: number } = { main: 1, counted: 1 },
): { answers: Answer[]; total: number; lines: FormLine[] } | { wrong: string } {
  const answers: Answer[] = [];
  let total = price(form.base ?? 0);
  /** The sum in the main currency, which a formula reads as `sum`. */
  let main = form.base ?? 0;
  /** What a formula reads (ADR 0153 d4): each number and choice shown, by name. */
  const read: Record<string, number> = {};
  /** What each field shown was given, for the conditions after it. */
  const shown = new Map<string, string[]>();
  for (const field of form.fields) {
    if (isStep(field)) continue;
    if (!conditionHolds(field.when, (id) => shown.get(id) ?? [])) continue;
    if (field.kind === 'file') {
      const sent = files(field.id).filter((f) => f.size > 0 && f.name);
      if (!sent.length) {
        if (field.required) return { wrong: field.id };
        answers.push({ id: field.id, label: field.label, value: '' });
        continue;
      }
      const accept = field.accept ?? FILE_KINDS;
      const ok =
        sent.length <= (field.most ?? 1) &&
        sent.every((f) => {
          const kind = fileKindOf(f.name);
          return f.size <= FORM_FILE_MAX_BYTES && kind !== null && accept.includes(kind) && fileName(f.name) !== '';
        });
      if (!ok) return { wrong: field.id };
      const names = sent.map((f) => fileName(f.name));
      shown.set(field.id, names);
      answers.push({ id: field.id, label: field.label, value: names.join(', ') });
      continue;
    }
    const given = values(field.id).map((v) => v.trim()).filter(Boolean);
    const value = field.kind === 'checkboxes' ? [...new Set(given)].join(', ') : (given[0] ?? '');
    if (!value) {
      if (field.required) return { wrong: field.id };
      answers.push({ id: field.id, label: field.label, value: '' });
      continue;
    }
    if (value.length > ANSWER_MAX[field.kind]) return { wrong: field.id };
    const ok =
      field.kind === 'email' ? isEmail(value)
      : field.kind === 'phone' ? PHONE.test(value)
      : field.kind === 'number' ? (field.unit ? QUANTITY.test(value) && Number(value) <= QUANTITY_MOST : NUMBER.test(value))
      : field.kind === 'date' ? validDate(value)
      : field.kind === 'checkboxes' ? given.every((v) => field.options.includes(v))
      : field.kind === 'select' || field.kind === 'radio' ? field.options.includes(value)
      : field.kind === 'text' ? !/[\r\n]/.test(value)
      : true;
    if (!ok) return { wrong: field.id };
    const picked = field.kind === 'checkboxes' ? [...new Set(given)] : [value];
    shown.set(field.id, picked);
    // What it adds (ADR 0143 d1): each option chosen, or the number times its price for one, at the step it reaches (ADR 0153 d4).
    for (const one of field.prices ? picked : []) {
      const cents = field.prices?.[field.options.indexOf(one)] ?? 0;
      total += price(cents);
      main += cents;
    }
    if (field.unit) {
      const unit = unitAt(field, Number(value));
      total += price(unit) * Number(value);
      main += unit * Number(value);
    }
    if (field.kind === 'number') read[formulaName(field.id)] = Number(value.replace(',', '.'));
    if (CHOICE_KINDS.includes(field.kind)) {
      const each = optionValues(field);
      read[formulaName(field.id)] = picked.reduce((sum, one) => sum + (each[field.options.indexOf(one)] ?? 0), 0);
    }
    answers.push({ id: field.id, label: field.label, value });
  }
  // The owner's formula (ADR 0153 d4), counted in the main currency and rounded to its smallest unit, then converted.
  const tree = form.formula ? formulaOf({ formula: form.formula, fields: form.fields }) : null;
  if (tree) {
    const result = evaluate(tree, { ...read, sum: main / 100 });
    if (!Number.isFinite(result) || result < 0 || result * 100 > FORM_TOTAL_MAX) return { wrong: 'total' };
    total = price(roundTo(result * 100, smallest.main));
  }
  // Percentages (ADR 0153 d4), each of the same total, each rounded to the smallest unit.
  const lines: FormLine[] = (form.percents ?? []).map((p) => ({ label: p.label, percent: p.percent, amount: roundTo((total * p.percent) / 100, smallest.counted) }));
  total += lines.reduce((sum, l) => sum + l.amount, 0);
  if (total < 0 || total > FORM_TOTAL_MAX) return { wrong: 'total' };
  return { answers, total, lines };
}

/** A percentage counted (ADR 0153 d4): its label, its percent, and what it adds (or, below 0, takes off), in cents. */
export interface FormLine {
  label: string;
  percent: number;
  amount: number;
}

/** An amount in cents rounded to a smallest unit (1, or 100 for a currency without decimals), halves away from nought. */
export function roundTo(cents: number, smallest: number): number {
  const r = Math.sign(cents) * Math.round(Math.abs(cents) / smallest) * smallest;
  return r === 0 ? 0 : r;
}

/** Whether a form adds up a sum (ADR 0143 d1): it has a price somewhere. */
export const hasPrices = (form: Pick<Form, 'fields' | 'base'> & Partial<Pick<Form, 'formula'>>): boolean => !!form.base || !!form.formula || form.fields.some((f) => !!f.prices || !!f.unit);

/**
 * What a paid form's order says under its line (ADR 0143 d3): each answer
 * that added to the sum, as `label: value`, at most 200 characters.
 */
export function pricedDetail(form: Pick<Form, 'fields'> & Partial<Pick<Form, 'formula'>>, answers: Answer[]): string {
  // A field the formula reads counts too (ADR 0153 d4).
  const tree = form.formula ? formulaOf({ formula: form.formula, fields: form.fields }) : null;
  const named = new Set(tree ? formulaNames(tree) : []);
  const priced = new Set(form.fields.filter((f) => f.prices || f.unit || named.has(formulaName(f.id))).map((f) => f.id));
  const text = answers
    .filter((a) => a.value && priced.has(a.id))
    .map((a) => `${a.label}: ${a.value}`)
    .join('; ');
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

/** A form's fields in steps (ADR 0107 d5): each step's title (empty for an untitled one) and its fields. A form without steps is one. */
export function formSteps<F extends Pick<FormField, 'kind' | 'label'>>(fields: F[]): { title: string; fields: F[] }[] {
  const steps: { title: string; fields: F[] }[] = [{ title: '', fields: [] }];
  for (const field of fields) {
    if (isStep(field)) {
      if ((steps.at(-1) as { fields: F[] }).fields.length) steps.push({ title: field.label, fields: [] });
      else (steps.at(-1) as { title: string }).title = field.label;
    } else (steps.at(-1) as { fields: F[] }).fields.push(field);
  }
  return steps.filter((s) => s.fields.length);
}

/** What a message kept says, as the e-mail and an older message have it: each field on its line. */
export const answersText = (answers: Answer[]): string =>
  answers
    .filter((a) => a.value)
    .map((a) => (a.value.includes('\n') ? `${a.label}:\n${a.value}` : `${a.label}: ${a.value}`))
    .join('\n\n');

/** A message as the CSV file is made from it. */
export interface MessageRow {
  receivedAt: string;
  page: string;
  name: string;
  email: string;
  body: string;
  consent: string;
  answers?: Answer[];
}

/** A cell of a CSV file: quoted, and never read by a spreadsheet as a formula. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * A form's messages as a CSV file (ADR 0049 d5): when it came, the page, one
 * column for each field, and what the visitor agreed to. The fields are the
 * form's as it is, then any a message has that the form no longer does. A
 * message from before forms had fields gives its name, address and words.
 */
export function messagesCsv(form: Pick<Form, 'fields'> | null, messages: MessageRow[], headings: { receivedAt: string; page: string; consent: string }): string {
  const columns = new Map<string, string>((form?.fields ?? []).filter((f) => !isStep(f)).map((f) => [f.id, f.label]));
  for (const m of messages) for (const a of m.answers ?? []) if (!columns.has(a.id)) columns.set(a.id, a.label);
  const old: Record<string, (m: MessageRow) => string> = { name: (m) => m.name, email: (m) => m.email, message: (m) => m.body };
  if (!columns.size) for (const [id, label] of [['name', 'Name'], ['email', 'Email'], ['message', 'Message']] as const) columns.set(id, label);
  const ids = [...columns.keys()];
  const lines = [[headings.receivedAt, headings.page, ...columns.values(), headings.consent].map(cell).join(',')];
  for (const m of messages) {
    const value = (id: string): string => (m.answers ? (m.answers.find((a) => a.id === id)?.value ?? '') : (old[id]?.(m) ?? ''));
    lines.push([m.receivedAt, m.page, ...ids.map(value), m.consent].map(cell).join(','));
  }
  // The mark at the start tells a spreadsheet the file is UTF-8, so ă and ș read as they were written.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
