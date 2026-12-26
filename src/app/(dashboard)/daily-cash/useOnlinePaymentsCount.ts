'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { requestOnlinePaymentsCount } from '@/lib/dailyCashApi';
import {
  afterClearing,
  checkRecount,
  fillChoice,
  isOldCount,
  onlinePartInTerminal,
  usableCount,
  type CountAnswer,
  type CountInUse,
  type CountRefused,
  type FillChoice,
  type NothingCounted,
  type OnlinePartInForm,
  type SaveCheck,
} from '@/lib/onlinePaymentsCount';

interface Options {
  clubId: string | null;
  date: string;
  /** What Terminal holds now, in whole UZS. */
  terminal: number;
  /** Writes Terminal, as if it was typed. */
  fill: (amount: number) => void;
}

/** A count that waits for Replace, Add or Cancel. */
export interface CountQuestion {
  count: CountInUse;
  choice: Extract<FillChoice, { kind: 'ask' }>;
}

/**
 * The count of the day's online payments in the Daily Cash form
 * (docs/plans/click-payments-bot.md, slice 2). It names itself in the save
 * only while it is in use: `drop` takes it out, and with it any answer still
 * on its way, which would be another day's or another club's. What the amount
 * holds of the online payments is remembered on its own (`inForm`), so the
 * next count never adds the same money again.
 *
 * While Terminal holds a count's money, the save names that count, or the next
 * day would have the same payments: a count that could not be taken again stays
 * in use, and one the database refused (`refuse`) blocks Save until there is
 * another, or the person types an amount of their own. The same when a count taken
 * again at Save says that the day has the QR field. The rules are in
 * `lib/onlinePaymentsCount.ts`.
 */
export function useOnlinePaymentsCount({ clubId, date, terminal, fill }: Options) {
  const [held, setHeld] = useState<CountInUse | null>(null);
  const [counting, setCounting] = useState(false);
  /** Why the last tap filled nothing. */
  const [nothing, setNothing] = useState<NothingCounted | CountRefused | null>(null);
  const [question, setQuestion] = useState<CountQuestion | null>(null);
  /** The database refused the count that filled Terminal. */
  const [refused, setRefused] = useState(false);
  const inForm = useRef<OnlinePartInForm>(null);
  /** Bumped by every tap and every drop: an answer to an older one is ignored. */
  const sequence = useRef(0);
  const current = usableCount(held, clubId, date, terminal);
  // The amount may be typed while the server counts.
  const latestTerminal = useRef(terminal);
  useEffect(() => { latestTerminal.current = terminal; });

  const drop = useCallback(() => {
    sequence.current += 1;
    setHeld(null);
    setCounting(false);
    setNothing(null);
    setQuestion(null);
    setRefused(false);
  }, []);
  /** Another amount, club or date: what it holds is the server's to say from here on. */
  const reset = useCallback(() => {
    drop();
    inForm.current = null;
  }, [drop]);
  useEffect(() => reset, [clubId, date, reset]);
  // A cleared Terminal is no longer the counted one, whatever is typed next, and an answer still on its way must not fill it.
  useEffect(() => {
    if (terminal !== 0) return;
    drop();
    inForm.current = afterClearing(inForm.current);
  }, [terminal, drop]);

  /** Asks the server; `stale` when the form moved on meanwhile. */
  async function take(): Promise<{ stale: boolean; answer: CountAnswer | CountRefused }> {
    const mine = ++sequence.current;
    const answer = clubId ? await requestOnlinePaymentsCount(clubId, date) : { status: 'failed' as const };
    return { stale: mine !== sequence.current, answer };
  }
  const toUse = (answer: CountAnswer | CountRefused): CountInUse | null => (
    answer.status === 'counted' && clubId ? { ...answer, clubId, date, receivedAt: Date.now() } : null
  );

  /** The tap on Count. */
  async function count() {
    setCounting(true);
    setNothing(null);
    const { stale, answer } = await take();
    if (stale) return;
    setCounting(false);
    const counted = toUse(answer);
    if (!counted) {
      // The amount, and the count it came from if there was one, stay as they were.
      if (answer.status !== 'counted') setNothing(answer);
      return;
    }
    const amount = latestTerminal.current;
    const choice = fillChoice(amount, onlinePartInTerminal(amount, inForm.current, counted.inEntry), counted.total);
    if (choice.kind === 'ask') setQuestion({ count: counted, choice });
    else accept(counted, choice.amount);
  }

  /** From now on the amount in Terminal is this count's. */
  function accept(counted: CountInUse, amount: number) {
    setQuestion(null);
    setNothing(null);
    setHeld(counted);
    setRefused(false);
    inForm.current = counted.total;
    fill(amount);
  }

  /** Before Save: an old count is taken again. Null when the form moved on meanwhile. */
  async function check(): Promise<SaveCheck | null> {
    if (!current) return { kind: refused ? 'refused' : 'none' };
    if (!isOldCount(current, Date.now())) return { kind: 'ready', count: current };
    const { stale, answer } = await take();
    if (stale) return null;
    const result = checkRecount(terminal, current, toUse(answer), Date.now(), 'flags' in answer ? undefined : answer);
    // The day has the QR field now and takes no count: let go of it, so that a Terminal amount typed anew is saved as it is.
    if (result.kind === 'failed' && result.refused.status === 'qr_field') refuse();
    else if (result.kind === 'ready' || result.kind === 'failed') setHeld(result.count);
    if (result.kind === 'typed_over') {
      drop();
      inForm.current = 'unknown';
    }
    return result;
  }

  /** The database refused the count at Save; Terminal still holds its money. */
  function refuse() {
    drop();
    inForm.current = 'unknown';
    setRefused(true);
  }

  /** The person typed in Terminal. A figure of their own can be saved without the refused count. */
  function typed(amount: number) {
    if (amount !== terminal) setRefused(false);
  }

  return { current, counting, nothing, question, count, accept, check, refuse, typed, reset, cancel: () => setQuestion(null) };
}

export type OnlinePaymentsCountState = ReturnType<typeof useOnlinePaymentsCount>;
