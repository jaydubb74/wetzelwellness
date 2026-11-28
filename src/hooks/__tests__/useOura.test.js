import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { backfillActivityHistory } from '../useOura.js';

const realFetch = globalThis.fetch;
let store;

beforeEach(() => {
  store = new Map([['ww_settings', JSON.stringify({ ouraToken: 'test-token' })]]);
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
});
afterEach(() => { globalThis.fetch = realFetch; });

const logs = () => JSON.parse(store.get('ww_daily_logs'));

describe('backfillActivityHistory', () => {
  it('fills in active calories for past days stored before they were fetched', async () => {
    const sleep = { score: 80 };
    store.set('ww_daily_logs', JSON.stringify({
      '2026-11-10': { date: '2026-11-10', meals: [{ id: 'm1' }], oura: { sleep, activity: { steps: 9000 } } },
      '2026-11-11': { date: '2026-11-11', oura: { sleep } }, // from before steps were fetched
      '2026-11-12': { date: '2026-11-12', oura: { sleep, activity: { steps: 7000 } } }, // Oura has no record
      '2026-11-13': { date: '2026-11-13', oura: { sleep, activity: { steps: 5000, activeCalories: 400 } } }, // current
      '2026-11-15': { date: '2026-11-15', oura: { sleep, activity: { steps: 100 } } }, // today
    }));
    const requests = [];
    globalThis.fetch = async (url) => {
      requests.push(new URL(url, 'https://app.test').searchParams.toString());
      return new Response(JSON.stringify({ data: [
        { day: '2026-11-10', steps: 9500, active_calories: 820 },
        { day: '2026-11-11', steps: 12000, active_calories: 1100 },
      ] }));
    };

    await backfillActivityHistory('2026-11-15');

    expect(requests).toHaveLength(1);
    const after = logs();
    expect(after['2026-11-10'].oura).toMatchObject({ sleep, activity: { steps: 9500, activeCalories: 820 } });
    expect(after['2026-11-10'].meals).toEqual([{ id: 'm1' }]);
    expect(after['2026-11-11'].oura.activity).toEqual({ steps: 12000, activeCalories: 1100 });
    expect(after['2026-11-12'].oura.activity).toEqual({ steps: 7000, activeCalories: null });
    expect(after['2026-11-13'].oura.activity).toEqual({ steps: 5000, activeCalories: 400 });
    expect(after['2026-11-15'].oura.activity).toEqual({ steps: 100 });

    // Nothing left to fill in, so a second run asks Oura nothing
    await backfillActivityHistory('2026-11-15');
    expect(requests).toHaveLength(1);
  });
});
