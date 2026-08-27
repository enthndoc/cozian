/**
 * 연차(annual leave) 계산 엔진
 *
 * 근로기준법 제60조를 기준으로, **입사일(입사 월/일)** 을 기준으로 연차를 산정한다.
 * 회계연도(1월 1일) 기준이 아니라 직원마다 자신의 입사 기념일에 연차가 갱신된다.
 *
 *  - 1년 미만 (연차연도 0): 1개월 개근 시 1일씩, 최대 11일
 *  - 1년 이상 (연차연도 1 이상): 15일 + 가산일수
 *  - 가산일수: 계속근로 3년 이상부터 매 2년마다 1일 (floor((N-1)/2)), 총 25일 한도
 *
 * 이 파일은 브라우저와 Node(테스트) 양쪽에서 그대로 쓰이는 순수 함수 모음이다.
 */

export const BASE_ANNUAL_DAYS = 15;   // 1년 이상 근속 시 기본 부여일수
export const MAX_ANNUAL_DAYS = 25;    // 가산 포함 법정 상한
export const MAX_MONTHLY_DAYS = 11;   // 1년 미만 근속 시 월 단위 부여 상한

/* ------------------------------------------------------------------ */
/* 날짜 유틸 - 모두 "로컬 자정" Date 로 다뤄 타임존 밀림을 피한다.        */
/* ------------------------------------------------------------------ */

/** 'YYYY-MM-DD' → 로컬 자정 Date. 형식이 틀리면 null. */
export function parseDate(value) {
  if (value instanceof Date) return startOfDay(value);
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  const date = new Date(y, mo - 1, d);
  // 2025-02-30 처럼 존재하지 않는 날짜를 걸러낸다.
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date;
}

/** Date → 'YYYY-MM-DD' (로컬 기준). */
export function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function today() {
  return startOfDay(new Date());
}

/** 해당 연/월의 말일(1~31). */
function lastDayOfMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/**
 * n개월 후. 말일 보정을 한다 - 1월 31일의 1개월 후는 2월 28일(윤년 29일).
 * 이 보정 덕분에 "1개월 개근" 판정이 월말 입사자에게도 정확히 맞는다.
 */
export function addMonths(date, n) {
  const total = date.getMonth() + n;
  const year = date.getFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const day = Math.min(date.getDate(), lastDayOfMonth(year, month));
  return new Date(year, month, day);
}

/** n년 후. 2월 29일 입사자는 평년에 2월 28일로 보정된다. */
export function addYears(date, n) {
  return addMonths(date, n * 12);
}

/** 두 날짜의 일수 차이 (to - from). */
export function daysBetween(from, to) {
  return Math.round((startOfDay(to) - startOfDay(from)) / 86400000);
}

/** 입사일 기준 만(滿) 근속 개월 수. */
export function completedMonths(hireDate, asOf) {
  let n = (asOf.getFullYear() - hireDate.getFullYear()) * 12
        + (asOf.getMonth() - hireDate.getMonth());
  if (addMonths(hireDate, n) > asOf) n -= 1;
  return Math.max(0, n);
}

/** 입사일 기준 만(滿) 근속 연수. 곧 연차연도 인덱스와 같다. */
export function completedYears(hireDate, asOf) {
  let n = asOf.getFullYear() - hireDate.getFullYear();
  if (addYears(hireDate, n) > asOf) n -= 1;
  return Math.max(0, n);
}

/* ------------------------------------------------------------------ */
/* 연차연도 (입사기념일 ~ 다음 입사기념일 전날)                          */
/* ------------------------------------------------------------------ */

/**
 * 연차연도 인덱스로 기간을 만든다.
 *  index 0 → 입사일 ~ 1주년 전날   (입사 1년차, 1년 미만)
 *  index 1 → 1주년 ~ 2주년 전날    (입사 2년차)
 */
export function leaveYearRange(hireDate, index) {
  const start = addYears(hireDate, index);
  const nextStart = addYears(hireDate, index + 1);
  const end = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate() - 1);
  return { index, start, end, nextStart };
}

/** asOf 시점이 속한 연차연도. */
export function currentLeaveYear(hireDate, asOf) {
  return leaveYearRange(hireDate, completedYears(hireDate, asOf));
}

/**
 * 해당 연차연도에 부여되는 연차 일수.
 *
 * 연차연도 0(1년 미만)은 1개월 개근마다 1일씩 늘어나므로 asOf 시점까지
 * 채운 개월 수만큼만 부여된 것으로 본다(최대 11일).
 * 연차연도 1 이상은 연도 시작일에 일괄 부여된다.
 */
export function grantedDays(hireDate, index, asOf) {
  if (index <= 0) {
    const { end } = leaveYearRange(hireDate, 0);
    const cutoff = asOf > end ? end : asOf;           // 이미 지나간 연도면 만 11개월치
    return Math.min(completedMonths(hireDate, cutoff), MAX_MONTHLY_DAYS);
  }
  const bonus = Math.floor((index - 1) / 2);           // 3년 이상부터 2년마다 1일
  return Math.min(BASE_ANNUAL_DAYS + bonus, MAX_ANNUAL_DAYS);
}

/* ------------------------------------------------------------------ */
/* 직원 단위 집계                                                       */
/* ------------------------------------------------------------------ */

/** 기록(사용/조정) 중 해당 연차연도 구간에 속하는 것만 고른다. */
function withinRange(records, range) {
  return records.filter((r) => {
    const d = parseDate(r.date);
    return d && d >= range.start && d <= range.end;
  });
}

export function sumDays(records) {
  return records.reduce((acc, r) => acc + (Number(r.days) || 0), 0);
}

/** 소수점 오차 정리 (반차 0.5 누적 대비). */
export function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * 한 직원의 특정 연차연도 요약.
 * 반환: { index, start, end, nextStart, granted, adjusted, total, used, remaining, leaves, adjustments }
 */
export function summarizeLeaveYear(employee, index, asOf = today()) {
  const hireDate = parseDate(employee.hireDate);
  if (!hireDate) return null;

  const range = leaveYearRange(hireDate, index);
  const leaves = withinRange(employee.leaves || [], range)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const adjustments = withinRange(employee.adjustments || [], range)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const granted = grantedDays(hireDate, index, asOf);
  const adjusted = round2(sumDays(adjustments));
  const total = round2(granted + adjusted);
  const used = round2(sumDays(leaves));

  return {
    index,
    label: `${index + 1}년차`,
    start: range.start,
    end: range.end,
    nextStart: range.nextStart,
    granted,
    adjusted,
    total,
    used,
    remaining: round2(total - used),
    leaves,
    adjustments,
  };
}

/**
 * 직원 전체 요약 - 화면에서 필요한 값 한 번에.
 */
export function summarizeEmployee(employee, asOf = today()) {
  const hireDate = parseDate(employee.hireDate);
  if (!hireDate) return null;

  const years = completedYears(hireDate, asOf);
  const months = completedMonths(hireDate, asOf);
  const current = summarizeLeaveYear(employee, years, asOf);

  return {
    hireDate,
    serviceYears: years,
    serviceMonths: months % 12,
    totalServiceMonths: months,
    /** 입사 n년차 (사람이 말하는 방식: 입사 당해가 1년차) */
    serviceLabel: years >= 1
      ? `${years}년 ${months % 12}개월`
      : `${months}개월`,
    nthYear: years + 1,
    current,
    /** 다음 갱신일 = 다음 입사기념일 */
    renewalDate: current.nextStart,
    daysUntilRenewal: daysBetween(asOf, current.nextStart),
    /** 지나온 모든 연차연도 (최신순) */
    history: Array.from({ length: years + 1 }, (_, i) => summarizeLeaveYear(employee, i, asOf))
      .reverse(),
  };
}
