/**
 * CSV read and written in one place, for the lists an owner brings or takes
 * (ADR 0158, ADR 0159): with commas, semicolons or tabs, as a spreadsheet of
 * any country saves it, a cell in quotes holding line breaks and quotes of
 * its own.
 */

/** The most cells a list brought in may hold: past it, it is split into several files. */
export const CSV_MAX_CELLS = 5_000_000;

/** The separator a file uses: the one its first line has most of, outside quotes; a comma when it has none. */
function separatorOf(text: string): string {
  const count = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c in count) count[c as keyof typeof count]++;
  }
  const [most, times] = Object.entries(count).sort((a, b) => b[1] - a[1])[0] as [string, number];
  return times > 0 ? most : ',';
}

/** A line of a file, by the number a person finds it at, and its cells. */
export interface CsvRow {
  line: number;
  cells: string[];
}

/** The rows of a CSV, empty ones left out; each says the line it starts on. */
export function parseCsv(source: string): CsvRow[] {
  const text = source.replace(/^\uFEFF/, '').replace(/^sep=.\r?\n/i, '');
  const separator = separatorOf(text);
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let parts: string[] = [];
  let from = 0;
  let line = 1;
  let started = 1;
  let quoted = false;
  let total = 0;
  const endCell = (at: number): void => {
    parts.push(text.slice(from, at));
    // As a spreadsheet writes it: a mark kept in front so that a cell is not run as a formula is no part of the value.
    cells.push(parts.join('').trim().replace(/^'(?=[=+\-@])/, ''));
    parts = [];
    if (++total > CSV_MAX_CELLS) throw new Error('the file is too large; split it into several');
  };
  const endRow = (): void => {
    if (cells.some((c) => c !== '')) rows.push({ line: started, cells });
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') continue;
      parts.push(text.slice(from, i));
      if (text[i + 1] === '"') {
        parts.push('"');
        i++;
      } else quoted = false;
      from = i + 1;
    } else if (c === '"' && !text.slice(from, i).trim() && parts.length === 0) {
      quoted = true;
      from = i + 1;
    } else if (c === separator) {
      endCell(i);
      from = i + 1;
    } else if (c === '\n') {
      endCell(text[i - 1] === '\r' && i > from ? i - 1 : i);
      endRow();
      from = i + 1;
      started = line;
    }
  }
  if (from < text.length || cells.length || parts.length) {
    endCell(text.length);
    endRow();
  }
  return rows;
}

/** A column's name as it is compared: small letters, words one space apart, no accents or marks. */
export const columnName = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** One cell written: quoted when it must be, and never read as a formula by a spreadsheet. */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r;\t]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A whole file, with the mark that tells a spreadsheet its letters are UTF-8. */
export const csvFile = (rows: readonly (readonly (string | number)[])[]): string => `\ufeff${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
