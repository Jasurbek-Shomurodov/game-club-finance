export interface GameClubIncomeInput {
  cashIncome: number;
  terminalIncome: number;
  cardIncome: number;
  playstationIncome?: number;
  /** The day's QR payments, apart from Terminal (`qrMoney.ts`); absent or null: none. */
  qrIncome?: number | null;
}

export function calculateGameClubIncome({
  cashIncome,
  terminalIncome,
  cardIncome,
  playstationIncome = 0,
  qrIncome,
}: GameClubIncomeInput): number {
  return cashIncome + terminalIncome + cardIncome + playstationIncome + (qrIncome ?? 0);
}
