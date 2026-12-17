import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { loadDailyCashSummary } from './dailyCashSummary';

// The shortages repaid from salary are their own read (`fetchShortageSalaryRows`, tested with it).
const repaid = vi.hoisted(() => ({ rows: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []) }));
vi.mock('./shortageCharges', () => ({ fetchShortageSalaryRows: repaid.rows }));
import { calculateFinancialReportTotals } from '../calculations/dailyReport';
import { canReadFinanceReportSnapshot, canReadFinancialTotals, FINANCE_REPORT_SNAPSHOT_FEATURES } from '../permissions';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type RpcResult = { data: unknown; error: { code?: string; message: string } | null };
/** Before migration 049 the snapshot function does not exist, so the table reads run. */
const MISSING_RPC: RpcResult = { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_finance_report_snapshot' } };

function database(failTable?: string, rpcResult: RpcResult = MISSING_RPC) {
  const requests: Array<{table: string; filters: Record<string,string>; from: number}> = [];
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const db = { async rpc(name: string, args: Record<string, unknown>) { rpcCalls.push({ name, args }); return rpcResult; }, from(table: string) {
    const filters: Record<string,string> = {};
    const query = {
      select() { return query; },
      eq(key: string,value: string) { filters[key]=value; return query; },
      order() { return query; },
      async range(from: number,to: number) {
        requests.push({table,filters,from});
        if(table===failTable) return {data:null,error:{message:'read failed'}};
        const rows = table === 'daily_stock_counts' ? [{bar_income:'300000',bar_cost:'100000'}]
          : table === 'expenses' ? [
            ...Array.from({length:1000},()=>({amount:'100',payment_source:'game_club'})),
            {amount:'50000',payment_source:'bar'}, // salary payment beyond the first page
          ] : [{amount:'20000'}];
        return {data:rows.slice(from,to+1),error:null};
      },
    };return query;
  }} as unknown as SupabaseClient;
  return {db,requests,rpcCalls};
}
it('includes all expenses, salary payments and new debt principal in each side\'s daily profit',async()=>{
  const {db,requests}=database();
  const summary=await loadDailyCashSummary(db,'club-a','2026-09-26',true);
  const totals=calculateFinancialReportTotals({...summary,manualIncome:1000000});
  expect(totals).toMatchObject({gameClubExpenses:100000,barExpenses:50000,debtIncome:20000,gameClubProfit:920000,barProfit:150000});
  expect(requests.some(r=>r.table==='expenses' && r.from===1000)).toBe(true);
  expect(requests.every(r=>r.filters.club_id==='club-a' && r.filters.date==='2026-09-26')).toBe(true);
  expect(requests.some(r=>r.table==='debt_payments')).toBe(false);
});
it('does not request profit inputs for restricted daily-cash users',async()=>{
  const {db,requests}=database();
  const canSeeProfit=canReadFinancialTotals('admin',['daily_cash']);
  expect(canSeeProfit).toBe(false);
  await loadDailyCashSummary(db,'club-a','2026-09-26',canSeeProfit);
  expect(requests.map(r=>r.table)).toEqual(['daily_stock_counts']);
  expect(canReadFinancialTotals('admin',['daily_cash','expenses'])).toBe(false);
  for(const role of ['owner','admin','viewer'] as const) expect(canReadFinancialTotals(role,null)).toBe(true);
  for(const feature of ['dashboard','reports','owner_profit']) expect(canReadFinancialTotals('admin',[feature])).toBe(true);
});
it.each(['expenses','new_debts','daily_stock_counts'])('does not silently show incomplete profit if %s fails',async(table)=>{
  await expect(loadDailyCashSummary(database(table).db,'club-a','2026-09-26',true)).rejects.toThrow('read failed');
});

it('reads the three profit inputs in one snapshot call when the function exists', async () => {
  const { db, requests, rpcCalls } = database(undefined, { data: {
    stockTotalRows: [{ date: '2026-09-26', bar_income: '300000', bar_cost: '100000' }],
    expenseRows: [{ amount: '100000', payment_source: 'game_club' }, { amount: '50000', payment_source: 'bar' }],
    debtRows: [{ id: 'd1', date: '2026-09-26', amount: '20000' }],
  }, error: null });
  const summary = await loadDailyCashSummary(db, 'club-a', '2026-09-26', true);
  expect(rpcCalls).toEqual([{ name: 'get_finance_report_snapshot', args: {
    p_club_id: 'club-a', p_range_from: '2026-09-26', p_range_to: '2026-09-26', p_sections: ['stock_totals', 'expenses', 'debts'],
  } }]);
  expect(requests).toEqual([]);
  // The same figures as the table reads in the first test.
  expect(calculateFinancialReportTotals({ ...summary, manualIncome: 1000000 }))
    .toMatchObject({ gameClubExpenses: 100000, barExpenses: 50000, debtIncome: 20000, gameClubProfit: 920000, barProfit: 150000 });
});

it('never calls the snapshot for restricted daily-cash users', async () => {
  const { db, rpcCalls } = database();
  await loadDailyCashSummary(db, 'club-a', '2026-09-26', false);
  expect(rpcCalls).toEqual([]);
});

it('does not fall back to table reads when the snapshot fails for another reason', async () => {
  const { db, requests } = database(undefined, { data: null, error: { code: '42501', message: 'snapshot denied' } });
  await expect(loadDailyCashSummary(db, 'club-a', '2026-09-26', true)).rejects.toThrow('snapshot denied');
  expect(requests).toEqual([]);
});

it('reads an Owner Profit-only member\'s profit inputs from the ledgers, never the snapshot it is refused (CASH-R09)', async () => {
  const access = ['daily_cash', 'owner_profit'];
  expect(canReadFinancialTotals('admin', access)).toBe(true);
  expect(canReadFinanceReportSnapshot('admin', access)).toBe(false);
  const { db, requests, rpcCalls } = database(undefined, { data: null, error: { code: 'P0001', message: 'Not authorized for this club report.' } });
  const summary = await loadDailyCashSummary(db, 'club-a', '2026-09-26', true, { snapshot: canReadFinanceReportSnapshot('admin', access) });
  expect(rpcCalls).toEqual([]);
  expect(new Set(requests.map((request) => request.table))).toEqual(new Set(['daily_stock_counts', 'expenses', 'new_debts']));
  expect(calculateFinancialReportTotals({ ...summary, manualIncome: 1000000 }))
    .toMatchObject({ gameClubExpenses: 100000, barExpenses: 50000, debtIncome: 20000 });
});

it('names the features get_finance_report_snapshot accepts', () => {
  const migration = readFileSync(join(process.cwd(), 'migrations/156_reserve_purchases_apart.sql'), 'utf8');
  const check = /function public\.get_finance_report_snapshot\(p_club_id uuid, p_range_from date, p_range_to date, p_sections text\[\]\)[\s\S]*?current_user_can_access_club_feature_any\(\s*p_club_id,\s*array\[(.*?)\]/.exec(migration);
  expect(check?.[1].replace(/['\s]/g, '').split(',')).toEqual([...FINANCE_REPORT_SNAPSHOT_FEATURES]);
  for (const feature of FINANCE_REPORT_SNAPSHOT_FEATURES) expect(canReadFinanceReportSnapshot('admin', [feature])).toBe(true);
  expect(canReadFinanceReportSnapshot('owner', null)).toBe(true);
});

it('reads the day\'s shortages repaid from salary only with the profit inputs: they lower profit, never cash left', async () => {
  const { db } = database();
  repaid.rows.mockClear();
  await loadDailyCashSummary(db, 'club-a', '2026-09-26', false);
  expect(repaid.rows).not.toHaveBeenCalled();
  repaid.rows.mockResolvedValueOnce([{ date: '2026-09-26', amount: 30_000, payment_source: 'bar' }]);
  const summary = await loadDailyCashSummary(db, 'club-a', '2026-09-26', true);
  expect(repaid.rows).toHaveBeenCalledWith(db, 'club-a', '2026-09-26', '2026-09-26');
  const totals = calculateFinancialReportTotals({ ...summary, manualIncome: 1000000 });
  expect(totals).toMatchObject({ barSalaryRepaidShortages: 30000, barProfit: 120000, barCashLeft: 250000 });
});
