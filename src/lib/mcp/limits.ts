import { ToolError } from 'hoggish-assistant/server';

const WINDOW_MS = 60_000;

/**
 * Counts what each account did in the last minute, at most `perMinute` times.
 * Per server instance, so it is a brake, not an exact quota. Gives 0 and
 * counts, or, when over, the seconds until there is room again.
 */
export function createMinuteCounter({ perMinute, now = Date.now }: { perMinute: number; now?: () => number }) {
  const recent = new Map<string, number[]>();

  return function count(userId: string): number {
    const time = now();
    for (const [id, times] of recent) {
      const kept = times.filter((earlier) => earlier > time - WINDOW_MS);
      if (kept.length) recent.set(id, kept);
      else recent.delete(id);
    }
    const times = recent.get(userId) ?? [];
    if (times.length >= perMinute) return Math.max(1, Math.ceil((times[0] + WINDOW_MS - time) / 1000));
    recent.set(userId, [...times, time]);
    return 0;
  };
}

export type MinuteCounter = ReturnType<typeof createMinuteCounter>;

/**
 * Every request of an account, the ones that call no tool (initialize,
 * tools/list) and the refused calls included: each one reads the guard and the
 * memberships. Over it the endpoint answers 429 before any of that.
 */
export const createRequestLimit = ({ perMinute = 120, now }: { perMinute?: number; now?: () => number } = {}) => createMinuteCounter({ perMinute, now });

/**
 * Keeps the tools' reads from crowding out the app, which shares the same
 * database: at most `perMinute` questions per account, and `concurrent` reads
 * at a time (the rest wait their turn), per server instance.
 */
export function createAgentLimits({ perMinute = 30, concurrent = 3, now }: {
  perMinute?: number;
  concurrent?: number;
  now?: () => number;
} = {}) {
  const count = createMinuteCounter({ perMinute, now });
  const waiting: (() => void)[] = [];
  let running = 0;

  return async function limited<T>(userId: string, run: () => Promise<T>): Promise<T> {
    if (count(userId) > 0) {
      throw new ToolError(`Too many questions in one minute (at most ${perMinute}). Wait a minute, then ask for a longer period in one question instead of many short ones.`);
    }
    // A finished read hands its place straight to the next one waiting.
    if (running >= concurrent) await new Promise<void>((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      return await run();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

export type AgentLimits = ReturnType<typeof createAgentLimits>;
