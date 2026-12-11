'use client';

import { StockAdjustmentsLedger } from '@/components/stock-adjustments/StockAdjustmentsLedger';

/**
 * Reports' Write-offs tab: the period's bar write-offs and corrections, valued
 * at cost (owner only), with who each shortage is charged to (migration 215)
 * read-only; charging happens on Write-offs. `today` is the club's business
 * date, the day recoveries are counted through.
 */
export default function WriteOffsTab({ clubId, from, to, today }: { clubId: string | null; from: string; to: string; today: string }) {
  return <StockAdjustmentsLedger clubId={clubId} from={from} to={to} showCost chargeToday={today} chargeReadOnly />;
}
