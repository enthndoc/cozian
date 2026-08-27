import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDate, toISO, addMonths, addYears, completedMonths, completedYears,
  leaveYearRange, currentLeaveYear, grantedDays, summarizeEmployee,
  summarizeLeaveYear, daysBetween,
} from '../assets/js/leave.js';

const d = (s) => parseDate(s);

test('parseDate rejects malformed and impossible dates', () => {
  assert.equal(parseDate('2025-02-30'), null);
  assert.equal(parseDate('2025-13-01'), null);
  assert.equal(parseDate('20250101'), null);
  assert.equal(parseDate(''), null);
  assert.equal(toISO(parseDate('2025-02-28')), '2025-02-28');
});

test('addMonths clamps to end of month', () => {
  assert.equal(toISO(addMonths(d('2025-01-31'), 1)), '2025-02-28');
  assert.equal(toISO(addMonths(d('2024-01-31'), 1)), '2024-02-29'); // 윤년
  assert.equal(toISO(addMonths(d('2025-03-31'), 1)), '2025-04-30');
  assert.equal(toISO(addMonths(d('2025-01-15'), 13)), '2026-02-15');
});

test('addYears clamps Feb 29 hire dates', () => {
  assert.equal(toISO(addYears(d('2024-02-29'), 1)), '2025-02-28');
  assert.equal(toISO(addYears(d('2024-02-29'), 4)), '2028-02-29');
});

test('completedMonths counts a month as complete on the matching day', () => {
  const hire = d('2025-03-10');
  assert.equal(completedMonths(hire, d('2025-04-09')), 0);
  assert.equal(completedMonths(hire, d('2025-04-10')), 1);
  assert.equal(completedMonths(hire, d('2026-03-09')), 11);
  assert.equal(completedMonths(hire, d('2026-03-10')), 12);
});

test('completedMonths handles month-end hires', () => {
  const hire = d('2025-01-31');
  assert.equal(completedMonths(hire, d('2025-02-27')), 0);
  assert.equal(completedMonths(hire, d('2025-02-28')), 1); // 2월 말일 = 1개월 개근
  assert.equal(completedMonths(hire, d('2025-03-30')), 1);
  assert.equal(completedMonths(hire, d('2025-03-31')), 2);
});

test('completedYears flips exactly on the hire anniversary', () => {
  const hire = d('2022-07-01');
  assert.equal(completedYears(hire, d('2025-06-30')), 2);
  assert.equal(completedYears(hire, d('2025-07-01')), 3);
  assert.equal(completedYears(hire, d('2022-07-01')), 0);
});

test('leave year runs anniversary to anniversary, not calendar year', () => {
  const hire = d('2023-09-15');
  const y0 = leaveYearRange(hire, 0);
  assert.equal(toISO(y0.start), '2023-09-15');
  assert.equal(toISO(y0.end), '2024-09-14');
  const y2 = leaveYearRange(hire, 2);
  assert.equal(toISO(y2.start), '2025-09-15');
  assert.equal(toISO(y2.end), '2026-09-14');

  // 12/31 -> 1/1 을 걸쳐도 같은 연차연도로 유지된다.
  const cur = currentLeaveYear(hire, d('2026-01-05'));
  assert.equal(cur.index, 2);
  assert.equal(toISO(cur.start), '2025-09-15');
});

test('grantedDays: under one year accrues one day per completed month, max 11', () => {
  const hire = d('2025-01-01');
  assert.equal(grantedDays(hire, 0, d('2025-01-31')), 0);
  assert.equal(grantedDays(hire, 0, d('2025-02-01')), 1);
  assert.equal(grantedDays(hire, 0, d('2025-07-01')), 6);
  assert.equal(grantedDays(hire, 0, d('2025-12-01')), 11);
  assert.equal(grantedDays(hire, 0, d('2025-12-31')), 11); // 상한
  // 이미 지나간 1년차를 나중에 조회해도 11일로 고정
  assert.equal(grantedDays(hire, 0, d('2030-05-05')), 11);
});

test('grantedDays: statutory table for one year and beyond', () => {
  const hire = d('2020-01-01');
  const asOf = d('2045-01-01');
  const table = {
    1: 15, 2: 15, 3: 16, 4: 16, 5: 17, 6: 17,
    7: 18, 9: 19, 11: 20, 21: 25, 23: 25, 30: 25, // 25일 상한
  };
  for (const [index, expected] of Object.entries(table)) {
    assert.equal(grantedDays(hire, Number(index), asOf), expected, `연차연도 ${index}`);
  }
});

test('used days only count inside the current leave year', () => {
  const employee = {
    hireDate: '2023-06-10',
    leaves: [
      { id: 'a', date: '2025-07-01', days: 1 },   // 현재 연차연도 (2025-06-10~2026-06-09)
      { id: 'b', date: '2026-01-20', days: 0.5 }, // 해 넘겼지만 같은 연차연도
      { id: 'c', date: '2025-05-02', days: 3 },   // 직전 연차연도 -> 제외
    ],
    adjustments: [],
  };
  const s = summarizeEmployee(employee, d('2026-02-01'));
  assert.equal(s.current.index, 2);
  assert.equal(s.current.granted, 15);
  assert.equal(s.current.used, 1.5);
  assert.equal(s.current.remaining, 13.5);
});

test('leave resets on the hire anniversary', () => {
  const employee = {
    hireDate: '2023-06-10',
    leaves: [{ id: 'a', date: '2026-06-01', days: 10 }],
    adjustments: [],
  };
  const before = summarizeEmployee(employee, d('2026-06-09'));
  assert.equal(before.current.used, 10);
  assert.equal(before.current.remaining, 5);

  const after = summarizeEmployee(employee, d('2026-06-10')); // 입사기념일 = 갱신
  assert.equal(after.current.index, 3);
  assert.equal(after.current.used, 0);
  assert.equal(after.current.granted, 16);
  assert.equal(after.current.remaining, 16);
});

test('manual adjustments (carry-over / correction) apply to their leave year', () => {
  const employee = {
    hireDate: '2022-03-01',
    leaves: [{ id: 'l1', date: '2026-03-05', days: 2 }],
    adjustments: [
      { id: 'a1', date: '2026-03-01', days: 3, reason: '이월' },
      { id: 'a2', date: '2025-04-01', days: 5, reason: '작년 조정' }, // 다른 연차연도
    ],
  };
  const s = summarizeEmployee(employee, d('2026-05-01'));
  assert.equal(s.current.granted, 16);
  assert.equal(s.current.adjusted, 3);
  assert.equal(s.current.total, 19);
  assert.equal(s.current.used, 2);
  assert.equal(s.current.remaining, 17);
});

test('half-day accumulation stays exact', () => {
  const employee = {
    hireDate: '2020-01-01',
    leaves: Array.from({ length: 7 }, (_, i) => ({
      id: `h${i}`, date: `2026-02-0${i + 1}`, days: 0.5,
    })),
    adjustments: [],
  };
  const s = summarizeEmployee(employee, d('2026-03-01'));
  assert.equal(s.current.granted, 17);   // 7년차 = 15 + 가산 2
  assert.equal(s.current.used, 3.5);
  assert.equal(s.current.remaining, 13.5);
});

test('renewal countdown points at the next hire anniversary', () => {
  const employee = { hireDate: '2021-11-20', leaves: [], adjustments: [] };
  const s = summarizeEmployee(employee, d('2026-11-10'));
  assert.equal(toISO(s.renewalDate), '2026-11-20');
  assert.equal(s.daysUntilRenewal, 10);
  assert.equal(daysBetween(d('2026-11-10'), d('2026-11-20')), 10);
});

test('history covers every leave year, newest first', () => {
  const employee = { hireDate: '2023-01-01', leaves: [], adjustments: [] };
  const s = summarizeEmployee(employee, d('2026-06-01'));
  assert.equal(s.history.length, 4);           // 연차연도 0,1,2,3
  assert.equal(s.history[0].index, 3);
  assert.equal(s.history.at(-1).index, 0);
  assert.equal(s.history.at(-1).granted, 11);  // 1년차는 11일로 마감
});

test('summarize returns null for a missing or invalid hire date', () => {
  assert.equal(summarizeEmployee({ hireDate: '', leaves: [] }), null);
  assert.equal(summarizeLeaveYear({ hireDate: 'nope', leaves: [] }, 0), null);
});
