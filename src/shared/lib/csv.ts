// CSV writer tuned for Microsoft Excel:
// * UTF-8 byte-order mark so accented names (e.g. "Peña") display correctly.
// * CRLF line endings, RFC 4180 quoting.
// * Cells starting with = + - @ (or tab/CR) are prefixed with ' to block
//   spreadsheet formula injection from attendee-entered text.

const DANGEROUS = /^[=+\-@\t\r]/;

/** Marks a value that must stay text in Excel (e.g. "09171234567" keeps its leading 0). */
export interface ExcelText {
  __excelText: string;
}

export type CsvValue = string | number | null | undefined | ExcelText;

export function cell(value: unknown, { raw = false }: { raw?: boolean } = {}): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (!raw && DANGEROUS.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s) || s !== s.trim()) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Only use for values already validated to be plain digits/letters. */
export function excelText(value: string): ExcelText {
  return { __excelText: String(value) };
}

function isExcelText(v: CsvValue): v is ExcelText {
  return typeof v === 'object' && v !== null && '__excelText' in v;
}

export function toCsv(headers: string[], rows: CsvValue[][]): string {
  const lines = [headers.map((h) => cell(h)).join(',')];
  for (const row of rows) {
    lines.push(
      row
        .map((v) => {
          if (isExcelText(v)) {
            const safe = v.__excelText.replace(/[^0-9A-Za-z-]/g, '');
            return cell(`="${safe}"`, { raw: true });
          }
          return cell(v);
        })
        .join(','),
    );
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}
