import type { ProductUnit } from '@/types';
import { amountsByUnit, type MeasuredAmount } from '../calculations/units';
import { formatCurrency, formatDateShort, formatUnitCurrency } from '../formatters';

/**
 * Shared pieces of the Russian club-group messages. Every message follows one
 * shape: line 1 says what happened and how much; line 2 holds the details,
 * always including the date; the last line names who did it, followed by the
 * entry's comment like a chat line.
 */

/** Telegram rejects photo captions longer than 1024 characters. */
export const TELEGRAM_CAPTION_MAX_LENGTH = 1_024;

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Наличные',
  terminal: 'Терминал',
  card: 'Карта',
  playstation: 'PlayStation',
  usd: 'Доллары США',
};

export const SOURCE_LABELS: Record<string, string> = { game_club: 'Игровой клуб', bar: 'Бар' };

export const noticeDate = (iso: string) => formatDateShort(iso, 'ru');
/** A whole-UZS amount, written "UZS" as the daily report writes it; the words around it stay Russian. */
export const sum = (value: number) => `${formatCurrency(value)} UZS`;
/** A unit price, keeping its fractions (a weighted-average cost). */
export const unitSum = (value: number) => `${formatUnitCurrency(value)} UZS`;
/** What a price is for: "шт.", or "г" and "мл" of an ingredient (263). */
export const UNIT_LABELS: Record<ProductUnit, string> = { pcs: 'шт.', g: 'г', ml: 'мл' };
/** A stock quantity: whole units, or up to two decimals; an ingredient (263) in what it is counted in. */
export const units = (value: number, unit: ProductUnit = 'pcs') => `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value)} ${UNIT_LABELS[unit]}`;
/** Several amounts as one text, each unit apart: "12 шт. + 500 г". */
export const unitTotals = (items: readonly MeasuredAmount[]) => amountsByUnit(items).map(({ quantity, unit }) => units(quantity, unit)).join(' + ');
export const method = (value: string | null | undefined) => (value ? PAYMENT_METHOD_LABELS[value] ?? value : '—');
export const source = (value: string | null | undefined) => (value ? SOURCE_LABELS[value] ?? value : '—');

type Part = string | null | undefined | false;

/** Details joined with " · ", skipping empty parts. */
export const details = (...parts: Part[]) => parts.filter(Boolean).join(' · ');

/** The person who wrote the entry, followed by their comment. */
export const authorLine = (author: string, comment?: string | null) => (comment ? `${author}: ${comment}` : author);

/** An entry's own comment, on a notice written by someone else (a deletion or a correction). */
export const commentLine = (comment: string | null | undefined) => (comment ? `💬 ${comment}` : null);

export const lines = (...items: Part[]) => items.filter(Boolean).join('\n');
