<script lang="ts">
/**
 * Copy and paste, and a block kept for later (ADR 0107 d8), for the block
 * selected. A block is copied with what it holds and pasted after the block
 * selected, on this page or another; its style alone is copied and pasted
 * onto another block, skipping what that block does not take. What is copied
 * is kept by the admin in this browser, never on the server. A block or a
 * group may be kept as ready-made, with a name: it shows under "Mine" in the
 * Ready-made tab, for every page.
 */
import { type Block, type BlockStyle, styleFor } from '../core/index.ts';
import { t } from './messages.ts';

let { block, onnote, onpaste, onstyle, onkeep }: { block: Block; onnote?: () => void; onpaste: (block: Block) => void; onstyle: (style: BlockStyle) => void; onkeep: (name: string) => Promise<void> } = $props();

const BLOCK_KEY = 'uhlaka:copied-block';
const STYLE_KEY = 'uhlaka:copied-style';
const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};
let copied = $state<{ block: boolean; style: boolean }>({ block: !!read(BLOCK_KEY), style: !!read(STYLE_KEY) });
let said = $state('');
let keeping = $state(false);
let name = $state('');

function copy(): void {
  localStorage.setItem(BLOCK_KEY, JSON.stringify(block));
  copied = { ...copied, block: true };
  said = t.blockTools.copied;
}
function paste(): void {
  const kept = read(BLOCK_KEY);
  if (kept && typeof kept === 'object') onpaste(kept as Block);
}
function copyStyle(): void {
  localStorage.setItem(STYLE_KEY, JSON.stringify(block.style ?? {}));
  copied = { ...copied, style: true };
  said = t.blockTools.styleCopied;
}
function pasteStyle(): void {
  onstyle(styleFor(block.type, read(STYLE_KEY)));
  said = t.blockTools.stylePasted;
}
async function keep(): Promise<void> {
  if (!name.trim()) return;
  await onkeep(name.trim());
  keeping = false;
  name = '';
  said = t.blockTools.kept;
}
</script>

<div class="tools" data-block-tools>
  <button type="button" class="quiet" onclick={copy} data-copy-block>{t.blockTools.copy}</button>
  <button type="button" class="quiet" disabled={!copied.block} onclick={paste} data-paste-block>{t.blockTools.paste}</button>
  <button type="button" class="quiet" onclick={copyStyle} data-copy-style>{t.blockTools.copyStyle}</button>
  <button type="button" class="quiet" disabled={!copied.style} onclick={pasteStyle} data-paste-style>{t.blockTools.pasteStyle}</button>
  <button type="button" class="quiet" onclick={() => (keeping = !keeping)} aria-expanded={keeping} data-keep-block>{t.blockTools.keep}</button>
  {#if onnote}<button type="button" class="quiet" onclick={onnote} data-note-block-tool>{t.notes.onBlock}</button>{/if}
</div>
{#if keeping}
  <form class="keep" onsubmit={(e) => (e.preventDefault(), void keep())}>
    <label class="field">
      <span>{t.blockTools.keepName}</span>
      <input type="text" maxlength="80" bind:value={name} data-keep-name />
    </label>
    <button type="submit" disabled={!name.trim()} data-keep-save>{t.blockTools.keepSave}</button>
    <p class="hint">{t.blockTools.keepHint}</p>
  </form>
{/if}
{#if said}<p class="hint" role="status" data-block-tools-said>{said}</p>{/if}

<style>
  .tools { display: flex; flex-wrap: wrap; gap: var(--sp-1); margin: var(--sp-2) 0; }
  .tools button { font: var(--label-m); padding: var(--sp-1) var(--sp-2); min-height: 0; }
  .keep { display: grid; gap: var(--sp-2); margin-bottom: var(--sp-2); }
</style>
