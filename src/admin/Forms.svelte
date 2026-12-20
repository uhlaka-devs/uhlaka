<script lang="ts">
/**
 * Forms (ADR 0049): built here, shown on pages by the "Form" block. A form
 * has its fields in order, the consent every visitor ticks, and the words
 * around them, written in the main language and translated by field into
 * the others. It is kept when saved; one a page shows is not deleted.
 *
 * Prices and payment (ADR 0143): once the form adds up a price, each option
 * of a choice and each number may have one, the form a fee, and the form may
 * be paid through the shop at one of its VAT rates.
 */
import { onMount } from 'svelte';
import { CHOICE_KINDS, contactForm, FORM_PERCENTS_MAX, FORMULA_MAX, formulaName, formulaProblem, hasPrices, PRICE_STEPS_MAX, QUANTITY_MOST, moneyOf, type ShopSettings, emptyForm, FILE_KINDS, type FileKind, type Form, FORM_FIELD_KINDS, FORM_FILES_MAX, type FormField, type FormFieldKind, type FormTranslation, languageName, MAX_FORM_TO, nextFieldId, type Site, slugify } from '../core/index.ts';
import { api } from './api.ts';
import { say, t } from './messages.ts';

let { site, open = '', pages = [], onchange }: { site: Site; open?: string; pages?: { slug: string; title: string }[]; onchange: (forms: Form[]) => void } = $props();

let forms = $state.raw<Form[]>([]);
let usedOn = $state.raw<Record<string, string[]>>({});
let counts = $state.raw<Record<string, number>>({});
/** The form being changed, as a copy, and the name it had: empty for a new one. */
let editing = $state<Form | null>(null);
let was = $state('');
let language = $state('');
let newTitle = $state('');
let start = $state<'contact' | 'empty'>('contact');
let addKind = $state<FormFieldKind>('text');
let problem = $state('');
let notice = $state('');
/** The shop's settings, when they can be read: whether a form may be paid, and at which VAT rates (ADR 0143 d3). */
let shop = $state.raw<ShopSettings | null>(null);
/** Whether the form being changed adds up a price; turned off, its prices are taken away when it is saved. */
let summing = $state(false);
const currency = $derived(site.business?.currency || 'RON');
/** Cents as an amount the owner types: `12.5` → `12.50`, whole amounts without decimals. */
const amount = (cents: number | undefined): string => (cents ? (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100)) : '');
const cents = (typed: string): number => moneyOf(typed) ?? 0;
/** Whether a paid form has where to send the order: a required e-mail field always shown. */
const mailed = $derived(!!editing?.fields.some((f) => f.kind === 'email' && f.required && !f.when));

const main = $derived(!language || language === site.language);
/** The words the ready forms are made with: the main language's, from the ready Contact form the site has, or English. */
const ready = $derived(forms.find((f) => f.name === 'contact'));

function take(state: { forms: Form[]; usedOn: Record<string, string[]>; counts: Record<string, number> }): void {
  forms = state.forms;
  usedOn = state.usedOn;
  counts = state.counts;
  onchange(state.forms);
}

onMount(async () => {
  try {
    take(await api.forms());
    shop = (await api.shop().catch(() => null))?.settings ?? null;
    const asked = forms.find((f) => f.name === open);
    if (asked) edit(asked);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
});

function edit(form: Form): void {
  editing = structuredClone($state.snapshot(form) as Form);
  was = form.name;
  summing = hasPrices(form);
  language = '';
  problem = notice = '';
}

/** A name no form has: from the title, with a number when it is taken. */
function freeName(title: string): string {
  const base = slugify(title).slice(0, 50) || 'form';
  let name = base;
  for (let n = 2; forms.some((f) => f.name === name); n++) name = `${base}-${n}`;
  return name;
}

function create(): void {
  const title = newTitle.trim();
  if (!title) return;
  const words = {
    formTitle: title,
    formName: ready?.fields.find((f) => f.id === 'name')?.label ?? 'Name',
    formEmail: ready?.fields.find((f) => f.id === 'email')?.label ?? 'Email',
    formMessage: ready?.fields.find((f) => f.id === 'message')?.label ?? 'Message',
    formConsent: ready?.consent ?? '',
    formSend: ready?.button ?? '',
    formSent: ready?.sent ?? '',
    formFailed: ready?.failed ?? '',
  };
  const name = freeName(title);
  editing = start === 'contact' ? { ...contactForm(words), name, title } : emptyForm(words, name, title);
  was = '';
  summing = false;
  language = '';
  newTitle = '';
  problem = notice = '';
}

async function keep(next: Form[]): Promise<boolean> {
  problem = '';
  try {
    take(await api.setForms(next));
    return true;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
    return false;
  }
}

async function save(): Promise<void> {
  if (!editing) return;
  const form = $state.snapshot(editing) as Form;
  // A form that no longer adds up a price keeps none (ADR 0143).
  if (!summing) {
    delete form.base;
    delete form.pay;
    delete form.rate;
    delete form.percents;
    delete form.formula;
    for (const field of form.fields) {
      delete field.prices;
      delete field.unit;
      delete field.steps;
    }
  }
  const next = was ? forms.map((f) => (f.name === was ? form : f)) : [...forms, form];
  if (await keep(next)) {
    const kept = forms.find((f) => f.name === form.name);
    if (kept) edit(kept);
    notice = t.forms.saved;
  }
}

async function remove(name: string): Promise<void> {
  await keep(forms.filter((f) => f.name !== name));
}

function addField(): void {
  if (!editing) return;
  const choice = CHOICE_KINDS.includes(addKind);
  const label = addKind === 'step' ? t.forms.newStep : t.forms.newField;
  editing.fields.push({ id: nextFieldId(editing), kind: addKind, label, required: false, options: choice ? ['1', '2'] : [], ...(addKind === 'file' ? { accept: [...FILE_KINDS], most: 1 } : {}) });
}

/** The fields a field may wait for: those before it that hold an answer (ADR 0107 d5). */
const earlier = (i: number): FormField[] => (editing?.fields.slice(0, i) ?? []).filter((f) => f.kind !== 'step' && f.kind !== 'file');
/** A condition as one value of a list: `field` for any value, `field\u0000option` for one option. */
const whenValue = (field: FormField): string => (field.when ? (field.when.is ? `${field.when.field}\u0000${field.when.is}` : field.when.field) : '');
function setWhen(field: FormField, value: string): void {
  if (!value) {
    delete field.when;
    return;
  }
  const [on, is] = value.split('\u0000');
  field.when = is ? { field: on as string, is } : { field: on as string };
}
const sayWith = (text: string, values: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
function toggleAccept(field: FormField, kind: FileKind, on: boolean): void {
  const now = new Set(field.accept ?? FILE_KINDS);
  if (on) now.add(kind);
  else now.delete(kind);
  field.accept = FILE_KINDS.filter((k) => now.has(k));
}

function move(i: number, by: number): void {
  if (!editing) return;
  const fields = editing.fields;
  const [field] = fields.splice(i, 1);
  if (field) fields.splice(i + by, 0, field);
}

/** The translation being written, made when the first word of it is. */
function own(): FormTranslation {
  if (!editing) return {};
  editing.translations[language] ??= {};
  return editing.translations[language] as FormTranslation;
}
const words = (key: 'consent' | 'button' | 'sent' | 'failed'): string => (main ? editing?.[key] : editing?.translations[language]?.[key]) ?? '';
function setWords(key: 'consent' | 'button' | 'sent' | 'failed', value: string): void {
  if (!editing) return;
  if (main) editing[key] = value;
  else own()[key] = value;
}
const lines = (value: string): string[] => value.split('\n');
/** What the formula reads (ADR 0153 d4): `sum`, then each number and choice by its name, with its label. */
const readable = $derived((editing?.fields ?? []).filter((f) => f.kind === 'number' || CHOICE_KINDS.includes(f.kind)));
/** Why the formula would be refused, said as it is typed; the server says the same on saving. */
const formulaSaid = $derived(editing?.formula?.trim() ? formulaProblem(editing.formula.trim(), editing.fields) : null);
function setPrice(field: FormField, i: number, typed: string): void {
  const prices = field.options.map((_, j) => field.prices?.[j] ?? 0);
  prices[i] = cents(typed);
  field.prices = prices;
}
</script>

<section class="screen" data-list="forms">
  {#if editing}
    <header>
      <button type="button" class="quiet" onclick={() => (editing = null)} data-forms-back>← {t.forms.back}</button>
    </header>
    <div class="form-editor" data-form-editor={editing.name}>
      <label class="wide">
        <span>{t.forms.title}</span>
        <input type="text" maxlength="120" bind:value={editing.title} data-form-title />
      </label>
      {#if site.languages.length}
        <label class="wide">
          <span>{t.forms.language}</span>
          <select bind:value={language} data-form-language>
            <option value="">{languageName(site.language)}</option>
            {#each site.languages as other (other)}<option value={other}>{languageName(other)}</option>{/each}
          </select>
        </label>
        {#if !main}<p class="hint">{t.forms.translating}</p>{/if}
      {/if}

      <h2>{t.forms.fields}</h2>
      {#if editing.fields.length === 0}<p class="hint">{t.forms.noFields}</p>{/if}
      <ol class="fields">
        {#each editing.fields as field, i (field.id)}
          <li data-form-field={field.id} data-kind={field.kind}>
            {#if main && field.kind === 'step'}
              <label class="wide">
                <span>{t.forms.stepTitle}</span>
                <input type="text" maxlength="200" bind:value={field.label} data-field-label />
                <small class="hint">{t.forms.stepHint}</small>
              </label>
              <div class="tools">
                <button type="button" class="quiet" disabled={i === 0} onclick={() => move(i, -1)} data-field-up>{t.forms.up}</button>
                <button type="button" class="quiet" disabled={i === editing.fields.length - 1} onclick={() => move(i, 1)} data-field-down>{t.forms.down}</button>
                <button type="button" class="quiet" onclick={() => editing?.fields.splice(i, 1)} data-field-remove>{t.forms.remove}</button>
              </div>
            {:else if main}
              <label>
                <span>{t.forms.label}</span>
                <input type="text" maxlength="200" bind:value={field.label} data-field-label />
              </label>
              <label>
                <span>{t.forms.kind}</span>
                <select
                  bind:value={field.kind}
                  onchange={() => {
                    if (CHOICE_KINDS.includes(field.kind) && field.options.length === 0) field.options = ['1', '2'];
                    if (field.kind === 'file' && !field.accept) {
                      field.accept = [...FILE_KINDS];
                      field.most = 1;
                    }
                  }}
                  data-field-kind
                >
                  {#each FORM_FIELD_KINDS.filter((k) => k !== 'step') as kind (kind)}<option value={kind}>{t.forms.kinds[kind] ?? kind}</option>{/each}
                </select>
              </label>
              <label class="tick"><input type="checkbox" bind:checked={field.required} data-field-required /> {t.forms.required}</label>
              {#if CHOICE_KINDS.includes(field.kind)}
                <label class="wide">
                  <span>{t.forms.options}</span>
                  <textarea rows="4" value={field.options.join('\n')} oninput={(e) => (field.options = lines(e.currentTarget.value))} data-field-options></textarea>
                </label>
              {/if}
              {#if summing && CHOICE_KINDS.includes(field.kind)}
                <fieldset class="wide prices" data-field-prices>
                  <legend>{t.forms.prices}</legend>
                  {#each field.options.filter(Boolean) as option, j (j)}
                    <label>
                      <span>{sayWith(t.forms.priceOf, { option })}</span>
                      <input type="text" inputmode="decimal" placeholder="0" value={amount(field.prices?.[field.options.indexOf(option)])} onchange={(e) => setPrice(field, field.options.indexOf(option), e.currentTarget.value)} data-option-price={j} />
                    </label>
                  {/each}
                </fieldset>
              {/if}
              {#if summing && field.kind === 'number'}
                <label class="wide">
                  <span>{t.forms.unit}</span>
                  <input type="text" inputmode="decimal" placeholder="0" value={amount(field.unit)} onchange={(e) => {
                    const unit = cents(e.currentTarget.value);
                    if (unit) field.unit = unit;
                    else delete field.unit;
                  }} data-field-unit />
                </label>
                {#if field.unit}
                  <!-- Prices for more (ADR 0153 d4): each from a larger quantity, each cheaper. -->
                  <fieldset class="wide steps" data-field-steps>
                    <legend>{t.forms.steps}</legend>
                    {#each field.steps ?? [] as step, j (j)}
                      <div class="step-row" data-field-step={j}>
                        <label><span>{t.forms.stepFrom}</span><input type="number" min="2" max={QUANTITY_MOST} step="1" bind:value={step.from} data-step-from /></label>
                        <label><span>{t.forms.stepUnit}</span><input type="text" inputmode="decimal" placeholder="0" value={amount(step.unit)} onchange={(e) => (step.unit = cents(e.currentTarget.value))} data-step-unit /></label>
                        <button type="button" class="quiet" onclick={() => field.steps?.splice(j, 1)} data-step-remove>{t.forms.remove}</button>
                      </div>
                    {/each}
                    {#if (field.steps?.length ?? 0) < PRICE_STEPS_MAX}
                      <button type="button" class="quiet" onclick={() => (field.steps = [...(field.steps ?? []), { from: Math.min(QUANTITY_MOST, (field.steps?.at(-1)?.from ?? 1) < 10 ? 10 : (field.steps?.at(-1)?.from ?? 1) * 2), unit: Math.max(1, Math.round((field.steps?.at(-1)?.unit ?? field.unit ?? 0) * 0.9)) }])} data-step-add>{t.forms.stepAdd}</button>
                    {/if}
                    <small class="hint">{t.forms.stepsHint}</small>
                  </fieldset>
                {/if}
              {/if}
              {#if field.kind === 'file'}
                <fieldset class="wide choices" data-field-accept>
                  <legend>{t.forms.accept}</legend>
                  {#each FILE_KINDS as kind (kind)}
                    <label class="tick"><input type="checkbox" checked={(field.accept ?? FILE_KINDS).includes(kind)} onchange={(e) => toggleAccept(field, kind, e.currentTarget.checked)} data-accept={kind} /> {t.forms.acceptKinds[kind]}</label>
                  {/each}
                </fieldset>
                <label>
                  <span>{t.forms.most}</span>
                  <select value={String(field.most ?? 1)} onchange={(e) => (field.most = Number(e.currentTarget.value))} data-field-most>
                    {#each Array.from({ length: FORM_FILES_MAX }, (_, n) => n + 1) as n (n)}<option value={String(n)}>{n}</option>{/each}
                  </select>
                </label>
                <p class="hint wide">{t.forms.fileHint}{#if site.formsOutside} {t.forms.outsideFiles}{/if}</p>
              {/if}
              {#if earlier(i).length}
                <label class="wide">
                  <span>{t.forms.when}</span>
                  <select value={whenValue(field)} onchange={(e) => setWhen(field, e.currentTarget.value)} data-field-when>
                    <option value="">{t.forms.always}</option>
                    {#each earlier(i) as other (other.id)}
                      <option value={other.id}>{sayWith(t.forms.whenAny, { field: other.label })}</option>
                      {#each other.options as option (option)}<option value={`${other.id}\u0000${option}`}>{sayWith(t.forms.whenIs, { field: other.label, option })}</option>{/each}
                    {/each}
                  </select>
                  {#if field.when}<small class="hint">{t.forms.whenHint}</small>{/if}
                </label>
              {/if}
              <div class="tools">
                <button type="button" class="quiet" disabled={i === 0} onclick={() => move(i, -1)} data-field-up>{t.forms.up}</button>
                <button type="button" class="quiet" disabled={i === editing.fields.length - 1} onclick={() => move(i, 1)} data-field-down>{t.forms.down}</button>
                <button type="button" class="quiet" onclick={() => editing?.fields.splice(i, 1)} data-field-remove>{t.forms.remove}</button>
              </div>
            {:else}
              <label class="wide">
                <span>{field.label}</span>
                <input type="text" maxlength="200" placeholder={field.label} value={editing.translations[language]?.labels?.[field.id] ?? ''} oninput={(e) => ((own().labels ??= {})[field.id] = e.currentTarget.value)} data-field-label />
              </label>
              {#if CHOICE_KINDS.includes(field.kind)}
                <label class="wide">
                  <span>{t.forms.options}</span>
                  <textarea rows="4" placeholder={field.options.join('\n')} value={(editing.translations[language]?.options?.[field.id] ?? []).join('\n')} oninput={(e) => ((own().options ??= {})[field.id] = lines(e.currentTarget.value))} data-field-options></textarea>
                </label>
              {/if}
            {/if}
          </li>
        {/each}
      </ol>
      {#if !main && editing.percents?.length}
        <fieldset class="wide percents" data-form-percents-words>
          <legend>{t.forms.percents}</legend>
          {#each editing.percents as line, j (j)}
            <label><span>{line.label}</span><input type="text" maxlength="120" placeholder={line.label} value={editing.translations[language]?.percents?.[j] ?? ''} oninput={(e) => {
              const list = (own().percents ??= []);
              while (list.length < (editing?.percents?.length ?? 0)) list.push('');
              list[j] = e.currentTarget.value;
            }} data-percent-label /></label>
          {/each}
        </fieldset>
      {/if}
      {#if main}
        <div class="add">
          <select bind:value={addKind} aria-label={t.forms.kind} data-add-kind>
            {#each FORM_FIELD_KINDS as kind (kind)}<option value={kind}>{t.forms.kinds[kind] ?? kind}</option>{/each}
          </select>
          <button type="button" onclick={addField} data-add-field>{t.forms.addField}</button>
        </div>
      {/if}

      {#if main}
        <fieldset class="wide pricing" data-form-prices>
          <legend>{t.forms.prices}</legend>
          <label class="tick"><input type="checkbox" bind:checked={summing} data-form-summing /> {t.forms.pricesOn}</label>
          {#if summing}
            <p class="hint">{sayWith(t.forms.pricesHint, { currency })}{#if site.formsOutside} {t.forms.outsidePrices}{/if}</p>
            <label>
              <span>{t.forms.base}</span>
              <input type="text" inputmode="decimal" placeholder="0" value={amount(editing.base)} onchange={(e) => {
                if (!editing) return;
                const base = cents(e.currentTarget.value);
                if (base) editing.base = base;
                else delete editing.base;
              }} data-form-base />
            </label>
            <!-- Percentages (ADR 0153 d4): a fee or a discount, each a line of its own. -->
            <fieldset class="wide percents" data-form-percents>
              <legend>{t.forms.percents}</legend>
              {#each editing.percents ?? [] as line, j (j)}
                <div class="step-row" data-form-percent={j}>
                  <label><span>{t.forms.percentLabel}</span><input type="text" maxlength="120" bind:value={line.label} data-percent-label /></label>
                  <label><span>{t.forms.percentValue}</span><input type="number" min="-100" max="100" step="0.01" bind:value={line.percent} data-percent-value /></label>
                  <button type="button" class="quiet" onclick={() => editing?.percents?.splice(j, 1)} data-percent-remove>{t.forms.remove}</button>
                </div>
              {/each}
              {#if (editing.percents?.length ?? 0) < FORM_PERCENTS_MAX}
                <button type="button" class="quiet" onclick={() => editing && (editing.percents = [...(editing.percents ?? []), { label: t.forms.percentNew, percent: 10 }])} data-percent-add>{t.forms.percentAdd}</button>
              {/if}
              <small class="hint">{t.forms.percentsHint}</small>
            </fieldset>
            <!-- The owner's formula (ADR 0153 d4), checked as it is typed and again by the server. -->
            <label class="wide">
              <span>{t.forms.formula}</span>
              <textarea rows="2" maxlength={FORMULA_MAX} spellcheck="false" placeholder="sum + guests * 25" value={editing.formula ?? ''} oninput={(e) => {
                if (!editing) return;
                const typed = e.currentTarget.value;
                if (typed.trim()) editing.formula = typed;
                else delete editing.formula;
              }} aria-describedby="form-formula-hint" data-form-formula></textarea>
              <small class="hint" id="form-formula-hint">{t.forms.formulaHint}</small>
              <small class="hint" data-form-formula-names>{t.forms.formulaNames} <code>sum</code> ({t.forms.formulaSum}){#each readable as f (f.id)}, <code>{formulaName(f.id)}</code> ({f.label}){/each}</small>
              {#if formulaSaid}<small class="bad" role="alert" data-form-formula-bad>{formulaSaid}</small>{/if}
            </label>
            <label class="tick"><input type="checkbox" checked={editing.pay === true} disabled={!shop?.on} onchange={(e) => {
              if (!editing) return;
              if (e.currentTarget.checked) editing.pay = true;
              else delete editing.pay;
            }} data-form-pay /> {t.forms.pay}</label>
            {#if !shop?.on}<p class="hint">{t.forms.payNoShop}</p>
            {:else if editing.pay}
              <p class="hint">{t.forms.payHint}</p>
              {#if !mailed}<p class="bad" role="alert" data-form-pay-email>{t.forms.payNoEmail}</p>{/if}
              {#if shop.vat && shop.rates.length > 1}
                <label>
                  <span>{t.forms.rate}</span>
                  <select value={editing.rate === undefined ? '' : String(editing.rate)} onchange={(e) => {
                    if (!editing) return;
                    const value = e.currentTarget.value;
                    if (value) editing.rate = Number(value);
                    else delete editing.rate;
                  }} data-form-rate>
                    <option value="">{sayWith(t.forms.rateFirst, { rate: String(shop.rates[0] ?? 0) })}</option>
                    {#each shop.rates.slice(1) as rate (rate)}<option value={String(rate)}>{rate}%</option>{/each}
                  </select>
                </label>
              {/if}
            {/if}
          {/if}
        </fieldset>
        <label class="wide">
          <span>{t.forms.to}</span>
          <textarea rows={MAX_FORM_TO} value={(editing.to ?? []).join('\n')} oninput={(e) => editing && (editing.to = lines(e.currentTarget.value))} data-form-to></textarea>
          <small class="hint">{t.forms.toHint}</small>
        </label>
        <label class="wide">
          <span>{t.forms.then}</span>
          <select
            value={editing.then === undefined ? '' : `/${editing.then}`}
            onchange={(e) => {
              if (!editing) return;
              const value = e.currentTarget.value;
              if (value) editing.then = value.slice(1);
              else delete editing.then;
            }}
            data-form-then
          >
            <option value="">{t.forms.thenWords}</option>
            {#each pages as page (page.slug)}<option value={`/${page.slug}`}>{sayWith(t.forms.thenPage, { page: page.title })}</option>{/each}
          </select>
        </label>
      {/if}
      <label class="wide">
        <span>{t.forms.consent}</span>
        <textarea rows="3" maxlength="600" placeholder={main ? '' : editing.consent} value={words('consent')} oninput={(e) => setWords('consent', e.currentTarget.value)} data-form-consent></textarea>
        <small class="hint">{t.forms.consentHint}</small>
      </label>
      <label class="wide">
        <span>{t.forms.button}</span>
        <input type="text" maxlength="60" placeholder={main ? '' : editing.button} value={words('button')} oninput={(e) => setWords('button', e.currentTarget.value)} data-form-button />
      </label>
      <label class="wide">
        <span>{t.forms.sent}</span>
        <input type="text" maxlength="300" placeholder={main ? '' : editing.sent} value={words('sent')} oninput={(e) => setWords('sent', e.currentTarget.value)} data-form-sent />
      </label>
      <label class="wide">
        <span>{t.forms.failed}</span>
        <input type="text" maxlength="300" placeholder={main ? '' : editing.failed} value={words('failed')} oninput={(e) => setWords('failed', e.currentTarget.value)} data-form-failed />
      </label>
      <p><button type="button" onclick={save} data-form-save>{t.forms.save}</button></p>
      {#if notice}<p class="hint" role="status" data-form-saved>{notice}</p>{/if}
      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
    </div>
  {:else}
    <header>
      <h1>{t.forms.heading}</h1>
    </header>
    <p class="hint">{t.forms.intro}</p>
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
    <ul class="forms">
      {#each forms as form (form.name)}
        <li data-form={form.name}>
          <p><strong>{form.title}</strong> <small>{say(t.forms.count, { count: counts[form.name] ?? 0 })}</small></p>
          <p class="hint">{usedOn[form.name]?.length ? `${t.forms.usedOn}: ${usedOn[form.name]?.join(', ')}` : t.forms.unused}</p>
          <div class="tools">
            <button type="button" onclick={() => edit(form)} data-form-edit>{t.forms.edit}</button>
            <button type="button" class="quiet" onclick={() => remove(form.name)} data-form-delete>{t.forms.delete}</button>
          </div>
        </li>
      {/each}
    </ul>
    <h2>{t.forms.add}</h2>
    <div class="add">
      <input type="text" maxlength="120" placeholder={t.forms.newName} bind:value={newTitle} data-new-form />
      <label>{t.forms.startFrom}
        <select bind:value={start} data-new-form-start>
          <option value="contact">{t.forms.fromContact}</option>
          <option value="empty">{t.forms.fromEmpty}</option>
        </select>
      </label>
      <button type="button" disabled={!newTitle.trim()} onclick={create} data-create-form>{t.forms.create}</button>
    </div>
  {/if}
</section>

<style>
  .step-row { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: end; }
  .steps, .percents { display: grid; gap: var(--sp-2); }
  header { margin-bottom: var(--sp-2); }
  h1 { margin: 0; font-size: var(--size-2xl); }
  h2 { margin: var(--sp-6) 0 var(--sp-2); font-size: var(--size-l); }
  .forms { list-style: none; margin: var(--sp-4) 0 0; padding: 0; display: grid; gap: var(--sp-3); max-width: 46rem; }
  .forms li, .fields li { padding: var(--sp-4) var(--sp-4); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); }
  .forms p { margin: 0 0 var(--sp-1); }
  .forms small { color: var(--on-surface-variant); margin-inline-start: var(--sp-2); }
  .form-editor { max-width: 46rem; display: grid; gap: var(--sp-3); }
  .form-editor label { display: grid; gap: var(--sp-1); }
  .form-editor label > span { font-weight: 600; font-size: var(--size-m); }
  .fields { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-2); }
  .fields li { display: grid; grid-template-columns: 1fr 14rem; gap: var(--sp-2) var(--sp-4); align-items: end; }
  .fields .wide, .fields .tools { grid-column: 1 / -1; }
  .tick { display: flex !important; gap: var(--sp-2); align-items: center; }
  .choices { border: 0; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-4); }
  .choices legend { font-weight: 600; font-size: var(--size-m); padding: 0; margin-bottom: var(--sp-1); }
  .pricing, .prices { border: 0; margin: 0; padding: 0; display: grid; gap: var(--sp-2); }
  .pricing legend, .prices legend { font-weight: 600; font-size: var(--size-m); padding: 0; margin-bottom: var(--sp-1); }
  .fields li[data-kind='step'] { background: var(--surface-container); }
  .tools, .add { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
  .add input { flex: 1 1 14rem; }
  .add select { width: auto; }
  @media (max-width: 40rem) { .fields li { grid-template-columns: 1fr; } }
</style>
