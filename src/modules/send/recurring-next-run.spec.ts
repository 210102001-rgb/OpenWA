import { computeNextRun, RecurringScheduleSpec } from './recurring-next-run';

const JAKARTA = 'Asia/Jakarta'; // UTC+7, no DST

function spec(overrides: Partial<RecurringScheduleSpec>): RecurringScheduleSpec {
  return { period: 'daily', timeOfDay: '09:00', timezone: JAKARTA, ...overrides };
}

describe('computeNextRun — daily', () => {
  it('later today when the time is still ahead (Asia/Jakarta)', () => {
    // 2026-12-05 00:00 UTC = 07:00 Jakarta → next 09:00 Jakarta is 02:00 UTC today.
    const after = new Date('2026-12-05T00:00:00.000Z');
    expect(computeNextRun(spec({}), after)?.toISOString()).toBe('2026-12-05T02:00:00.000Z');
  });

  it('tomorrow when today’s time already passed', () => {
    // 2026-12-05 05:00 UTC = 12:00 Jakarta → next is tomorrow 09:00 Jakarta.
    const after = new Date('2026-12-05T05:00:00.000Z');
    expect(computeNextRun(spec({}), after)?.toISOString()).toBe('2026-12-06T02:00:00.000Z');
  });

  it('an occurrence exactly at `after` does not count (strictly after)', () => {
    const after = new Date('2026-12-05T02:00:00.000Z'); // exactly 09:00 Jakarta
    expect(computeNextRun(spec({}), after)?.toISOString()).toBe('2026-12-06T02:00:00.000Z');
  });

  it('UTC timezone behaves as plain UTC', () => {
    const after = new Date('2026-12-05T08:30:00.000Z');
    expect(computeNextRun(spec({ timezone: 'UTC' }), after)?.toISOString()).toBe('2026-12-05T09:00:00.000Z');
  });

  it('the same wall time lands on different instants per timezone', () => {
    const after = new Date('2026-12-05T00:00:00.000Z');
    const jakarta = computeNextRun(spec({ timezone: JAKARTA }), after);
    const utc = computeNextRun(spec({ timezone: 'UTC' }), after);
    expect(jakarta?.toISOString()).toBe('2026-12-05T02:00:00.000Z');
    expect(utc?.toISOString()).toBe('2026-12-05T09:00:00.000Z');
  });
});

describe('computeNextRun — weekly', () => {
  // 2026-12-05 is a Saturday. Weekly Mon(1)+Wed(3) at 09:00 Jakarta.
  const weekly = spec({ period: 'weekly', daysOfWeek: [1, 3] });

  it('picks the next matching weekday (Sat → Mon)', () => {
    const after = new Date('2026-12-05T00:00:00.000Z'); // Sat 07:00 Jakarta
    expect(computeNextRun(weekly, after)?.toISOString()).toBe('2026-12-07T02:00:00.000Z'); // Mon
  });

  it('multi-day: after Monday’s run comes Wednesday', () => {
    const after = new Date('2026-12-07T02:00:00.000Z'); // Mon 09:00 Jakarta exactly
    expect(computeNextRun(weekly, after)?.toISOString()).toBe('2026-12-09T02:00:00.000Z'); // Wed
  });

  it('later today when today matches and the time is ahead', () => {
    const after = new Date('2026-12-07T00:00:00.000Z'); // Mon 07:00 Jakarta
    expect(computeNextRun(weekly, after)?.toISOString()).toBe('2026-12-07T02:00:00.000Z');
  });

  it('Sunday is day 0', () => {
    const sunday = spec({ period: 'weekly', daysOfWeek: [0] });
    const after = new Date('2026-12-05T00:00:00.000Z'); // Saturday
    expect(computeNextRun(sunday, after)?.toISOString()).toBe('2026-12-06T02:00:00.000Z'); // Sunday
  });
});

describe('computeNextRun — monthly', () => {
  it('same month when the day is ahead', () => {
    const monthly = spec({ period: 'monthly', dayOfMonth: 14 });
    const after = new Date('2026-12-05T00:00:00.000Z');
    expect(computeNextRun(monthly, after)?.toISOString()).toBe('2026-12-14T02:00:00.000Z');
  });

  it('next month when the day passed', () => {
    const monthly = spec({ period: 'monthly', dayOfMonth: 14 });
    const after = new Date('2026-12-14T02:00:00.000Z'); // exactly at the occurrence
    expect(computeNextRun(monthly, after)?.toISOString()).toBe('2027-01-14T02:00:00.000Z');
  });

  it('clamps day 31 to the month length (Jan 31 → Feb 28)', () => {
    const monthly = spec({ period: 'monthly', dayOfMonth: 31 });
    const after = new Date('2027-01-31T02:00:00.000Z'); // Jan 31 09:00 Jakarta, exactly at run
    expect(computeNextRun(monthly, after)?.toISOString()).toBe('2027-02-28T02:00:00.000Z');
  });

  it('clamps to Feb 29 in a leap year', () => {
    const monthly = spec({ period: 'monthly', dayOfMonth: 31 });
    const after = new Date('2028-01-31T02:00:00.000Z');
    expect(computeNextRun(monthly, after)?.toISOString()).toBe('2028-02-29T02:00:00.000Z');
  });
});

describe('computeNextRun — annually', () => {
  it('same month/day next year once this year’s date passed', () => {
    const annually = spec({ period: 'annually', fromDate: '2026-03-15' });
    const after = new Date('2026-12-05T00:00:00.000Z');
    expect(computeNextRun(annually, after)?.toISOString()).toBe('2027-03-15T02:00:00.000Z');
  });

  it('Feb 29 anchor clamps to Feb 28 in non-leap years and returns to Feb 29 in leap years', () => {
    const annually = spec({ period: 'annually', fromDate: '2028-02-29' });
    const afterLeap = new Date('2028-02-29T02:00:00.000Z'); // exactly at the 2028 run
    expect(computeNextRun(annually, afterLeap)?.toISOString()).toBe('2029-02-28T02:00:00.000Z');
    const after2029 = new Date('2029-02-28T02:00:00.000Z');
    expect(computeNextRun(annually, after2029)?.toISOString()).toBe('2030-02-28T02:00:00.000Z');
    const after2031 = new Date('2031-03-01T00:00:00.000Z');
    expect(computeNextRun(annually, after2031)?.toISOString()).toBe('2032-02-29T02:00:00.000Z');
  });

  it('anchors on the creation date when fromDate is absent', () => {
    const annually = spec({ period: 'annually', createdAt: new Date('2026-06-10T05:00:00.000Z') });
    const after = new Date('2026-12-05T00:00:00.000Z');
    expect(computeNextRun(annually, after)?.toISOString()).toBe('2027-06-10T02:00:00.000Z');
  });
});

describe('computeNextRun — fromDate / toDate bounds', () => {
  it('never runs before fromDate', () => {
    const daily = spec({ fromDate: '2026-12-10' });
    const after = new Date('2026-12-05T00:00:00.000Z');
    expect(computeNextRun(daily, after)?.toISOString()).toBe('2026-12-10T02:00:00.000Z');
  });

  it('runs ON toDate but not after it', () => {
    const daily = spec({ toDate: '2026-12-06' });
    const beforeLast = new Date('2026-12-05T05:00:00.000Z'); // Dec 5 noon Jakarta
    expect(computeNextRun(daily, beforeLast)?.toISOString()).toBe('2026-12-06T02:00:00.000Z');
    const atLast = new Date('2026-12-06T02:00:00.000Z'); // exactly the last occurrence
    expect(computeNextRun(daily, atLast)).toBeNull();
  });

  it('a toDate before the first occurrence yields null', () => {
    const weekly = spec({ period: 'weekly', daysOfWeek: [1], toDate: '2026-12-06' }); // Sat..Sun window, no Monday
    const after = new Date('2026-12-05T00:00:00.000Z');
    expect(computeNextRun(weekly, after)).toBeNull();
  });

  it('accepts Date objects for the bounds', () => {
    const daily = spec({ fromDate: new Date('2026-12-10T00:00:00.000Z') });
    const after = new Date('2026-12-05T00:00:00.000Z');
    expect(computeNextRun(daily, after)?.toISOString()).toBe('2026-12-10T02:00:00.000Z');
  });
});

describe('computeNextRun — validation', () => {
  it('rejects an invalid timezone', () => {
    expect(() => computeNextRun(spec({ timezone: 'Mars/Olympus' }), new Date())).toThrow(/Invalid timezone/);
  });

  it('rejects an invalid timeOfDay', () => {
    expect(() => computeNextRun(spec({ timeOfDay: '25:00' }), new Date())).toThrow(/Invalid timeOfDay/);
    expect(() => computeNextRun(spec({ timeOfDay: '9am' }), new Date())).toThrow(/Invalid timeOfDay/);
  });

  it('a weekly schedule with no days never matches', () => {
    expect(computeNextRun(spec({ period: 'weekly', daysOfWeek: [] }), new Date('2026-12-05T00:00:00.000Z'))).toBeNull();
  });
});
