import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { fetchOuraDay, fetchOuraActivityRange } from '../oura.js';

const realFetch = globalThis.fetch;

function stubOura(responses) {
  const requested = [];
  globalThis.fetch = async (url) => {
    const endpoint = new URL(url, 'https://app.test').searchParams.get('endpoint');
    requested.push(endpoint);
    const r = responses[endpoint];
    if (r instanceof Error) return new Response('{}', { status: 500 });
    return new Response(JSON.stringify({ data: r || [] }));
  };
  return requested;
}

beforeEach(() => {
  // Legacy personal access token path: no OAuth refresh involved
  const store = new Map([['ww_settings', JSON.stringify({ ouraToken: 'test-token' })]]);
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
});
afterEach(() => { globalThis.fetch = realFetch; });

describe('fetchOuraDay', () => {
  it('requests sleep, readiness, and daily activity (for steps) — no workouts', async () => {
    const requested = stubOura({});
    await fetchOuraDay('2026-11-01');
    expect(requested.sort()).toEqual(['daily_activity', 'daily_readiness', 'daily_sleep', 'sleep']);
  });

  it('maps sleep, readiness, and steps', async () => {
    stubOura({
      daily_sleep: [{ score: 84 }],
      sleep: [
        { type: 'rest', total_sleep_duration: 1200 },
        { type: 'long_sleep', total_sleep_duration: 27000, deep_sleep_duration: 5400, rem_sleep_duration: 6300, lowest_heart_rate: 48, average_hrv: 61.4 },
      ],
      daily_readiness: [{ score: 77, temperature_deviation: -0.2 }],
      daily_activity: [{ day: '2026-11-01', steps: 9120, score: 80, active_calories: 450 }, { day: '2026-11-02', steps: 50, active_calories: 5 }],
    });
    const day = await fetchOuraDay('2026-11-01');

    expect(day.sleep).toMatchObject({ score: 84, totalSeconds: 27000, restingHeartRate: 48, averageHrv: 61.4 });
    expect(day.readiness).toEqual({ score: 77, temperatureDeviation: -0.2 });
    expect(day.activity).toEqual({ steps: 9120, activeCalories: 450 });
    expect(day).not.toHaveProperty('workouts');
    expect(day.errors).toBeUndefined();
  });

  it('keeps sleep when readiness fails, and reports the failure', async () => {
    stubOura({ daily_sleep: [{ score: 84 }], daily_readiness: new Error('down') });
    const day = await fetchOuraDay('2026-11-01');

    expect(day.sleep.score).toBe(84);
    expect(day.readiness).toBeNull();
    expect(day.errors.readiness).toMatch(/500/);
  });
});

describe('fetchOuraActivityRange', () => {
  it('returns steps and active calories by day, in 30-day requests that include the last day', async () => {
    const ranges = [];
    globalThis.fetch = async (url) => {
      const p = new URL(url, 'https://app.test').searchParams;
      ranges.push([p.get('start_date'), p.get('end_date')]);
      const data = [
        { day: '2026-09-15', steps: 8000, active_calories: 700 },
        { day: '2026-10-20', steps: 11000, active_calories: 1050 },
        { day: '2026-11-01', steps: 4000, active_calories: 300 }, // past the range
      ].filter(d => d.day >= p.get('start_date') && d.day <= p.get('end_date'));
      return new Response(JSON.stringify({ data }));
    };
    const byDay = await fetchOuraActivityRange('2026-09-15', '2026-10-31');
    expect(byDay).toEqual({
      '2026-09-15': { steps: 8000, activeCalories: 700 },
      '2026-10-20': { steps: 11000, activeCalories: 1050 },
    });
    expect(ranges).toEqual([['2026-09-15', '2026-10-15'], ['2026-10-15', '2026-11-01']]);
  });
});
