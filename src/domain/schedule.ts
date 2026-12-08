import { DomainError } from './errors.js';

export type SalaryCycleStatus =
  | 'NO_SCHEDULE_SET'
  | 'AWAITED'
  | 'OVERDUE_AWAITED'
  | 'RECEIVED_FOR_CYCLE';

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function toLocalYmd(date: Date, timezone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = Number(parts.find((p) => p.type === 'year')?.value ?? '1970');
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? '1');
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? '1');
  return { year, month, day };
}

function formatYmd(year: number, month1Based: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month1Based).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function computeExpectedSalaryDates(
  expectedSalaryDay: number | null,
  now: Date = new Date(),
  timezone = 'Africa/Lagos',
): { nextExpectedSalaryDate: string | null; nextExpectedSplitDate: string | null } {
  if (expectedSalaryDay === null) {
    return { nextExpectedSalaryDate: null, nextExpectedSplitDate: null };
  }
  if (!Number.isInteger(expectedSalaryDay) || expectedSalaryDay < 1 || expectedSalaryDay > 31) {
    throw new DomainError('VALIDATION_ERROR', 'expectedSalaryDay must be an integer 1..31', 400);
  }

  const local = toLocalYmd(now, timezone);
  const currentMonthMax = daysInMonth(local.year, local.month - 1);
  const thisMonthPayDay = Math.min(expectedSalaryDay, currentMonthMax);

  let targetYear = local.year;
  let targetMonth = local.month;
  let targetDay = thisMonthPayDay;

  if (local.day > thisMonthPayDay) {
    targetMonth = local.month === 12 ? 1 : local.month + 1;
    targetYear = local.month === 12 ? local.year + 1 : local.year;
    targetDay = Math.min(expectedSalaryDay, daysInMonth(targetYear, targetMonth - 1));
  }

  const dateStr = formatYmd(targetYear, targetMonth, targetDay);
  return {
    nextExpectedSalaryDate: dateStr,
    nextExpectedSplitDate: dateStr, // Automatic split executes on confirmation same day
  };
}

export function getSalaryCycleStatus(
  expectedSalaryDay: number | null,
  now: Date,
  receivedThisCycle: boolean,
  timezone = 'Africa/Lagos',
): SalaryCycleStatus {
  if (expectedSalaryDay === null) return 'NO_SCHEDULE_SET';
  if (receivedThisCycle) return 'RECEIVED_FOR_CYCLE';

  const local = toLocalYmd(now, timezone);
  const clamped = Math.min(expectedSalaryDay, daysInMonth(local.year, local.month - 1));
  return local.day > clamped ? 'OVERDUE_AWAITED' : 'AWAITED';
}
