/**
 * The Daily Cash form's amount fields by how many are shown; the page and its
 * skeleton share it. They stand in one row on wide screens and leave no cell
 * alone on a row. Literal strings so Tailwind sees them.
 */
export const PAYMENT_GRID: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4',
  // Three and two, then one row.
  5: 'grid-cols-1 sm:grid-cols-6 sm:[&>*]:col-span-2 sm:[&>*:nth-child(n+4)]:col-span-3 xl:grid-cols-5 xl:[&>*]:col-span-1 xl:[&>*:nth-child(n+4)]:col-span-1',
};

/**
 * The fields with the QR one among them: after Terminal, which its payments were
 * part of before; without Terminal after Cash; with neither switched on, first.
 * It is there in every case: the database asks for its amount.
 */
export function withQrField<T extends { key: string }>(fields: readonly T[]): Array<T | 'qr_income'> {
  const place = fields.findLastIndex(({ key }) => key === 'cash_income' || key === 'terminal_income') + 1;
  return [...fields.slice(0, place), 'qr_income', ...fields.slice(place)];
}
