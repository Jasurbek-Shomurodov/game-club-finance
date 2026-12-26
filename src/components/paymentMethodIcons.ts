import { Banknote, CircleDollarSign, CreditCard, Gamepad2, QrCode, WalletCards, type LucideIcon } from 'lucide-react';
import type { ExpensePaymentMethod } from '@/types';

/** One icon per payment method, shared by every form and list that names a method. */
export const PAYMENT_METHOD_ICONS: Record<ExpensePaymentMethod | 'qr', LucideIcon> = {
  cash: Banknote,
  terminal: CreditCard,
  card: WalletCards,
  // Not a method of its own: the QR payments of a day's income (243).
  qr: QrCode,
  playstation: Gamepad2,
  usd: CircleDollarSign,
};
