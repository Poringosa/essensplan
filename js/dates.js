(function (global) {
  'use strict';

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatIsoDate(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function parseIsoDate(isoStr) {
    if (typeof isoStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoStr)) {
      return null;
    }
    const parts = isoStr.split('-');
    const year = Number(parts[0]);
    const month = Number(parts[1]) - 1;
    const day = Number(parts[2]);
    const date = new Date(year, month, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  function getMondayDate(dateInput) {
    const d = dateInput instanceof Date
      ? new Date(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate())
      : (parseIsoDate(dateInput) || new Date());
    const dayOfWeek = d.getDay(); // 0 = So, 1 = Mo, ..., 6 = Sa
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    d.setDate(d.getDate() + diffToMonday);
    return d;
  }

  function getWeekKey(dateInput) {
    return formatIsoDate(getMondayDate(dateInput || new Date()));
  }

  function getCurrentWeekKey() {
    return getWeekKey(new Date());
  }

  function addDaysToIso(isoStr, days) {
    const d = parseIsoDate(isoStr);
    if (!d) {
      throw new Error('Ungültiges Datum: ' + String(isoStr));
    }
    d.setDate(d.getDate() + days);
    return formatIsoDate(d);
  }

  function shiftWeekKey(weekKey, weekDelta) {
    return getWeekKey(addDaysToIso(weekKey, weekDelta * 7));
  }

  function getIsoWeekInfo(weekKey) {
    const monday = getMondayDate(weekKey);
    // ISO-8601 Kalenderwoche: Donnerstag der Woche bestimmt das Jahr und die KW
    const thursday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
    const isoYear = thursday.getFullYear();
    const jan4 = new Date(isoYear, 0, 4);
    const jan4Monday = getMondayDate(jan4);
    const diffMs = thursday.getTime() - jan4Monday.getTime();
    const weekNumber = Math.floor(diffMs / (7 * 24 * 60 * 60 * 1000)) + 1;
    return {
      isoYear: isoYear,
      weekNumber: weekNumber,
      label: 'KW ' + pad2(weekNumber) + ' / ' + isoYear
    };
  }

  function formatGermanDate(isoStr) {
    const d = parseIsoDate(isoStr);
    if (!d) return String(isoStr || '');
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear();
  }

  function formatGermanShortDate(isoStr) {
    const d = parseIsoDate(isoStr);
    if (!d) return String(isoStr || '');
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.';
  }

  function formatWeekRange(weekKey) {
    const start = getWeekKey(weekKey);
    const end = addDaysToIso(start, 6);
    return formatGermanDate(start) + ' – ' + formatGermanDate(end);
  }

  function isValidWeekKey(weekKey) {
    const parsed = parseIsoDate(weekKey);
    if (!parsed) return false;
    // Muss ein Montag sein (day === 1)
    return parsed.getDay() === 1;
  }

  function getTodayIso() {
    return formatIsoDate(new Date());
  }

  global.App = global.App || {};
  global.App.Dates = Object.freeze({
    formatIsoDate: formatIsoDate,
    parseIsoDate: parseIsoDate,
    getMondayDate: getMondayDate,
    getWeekKey: getWeekKey,
    getCurrentWeekKey: getCurrentWeekKey,
    addDaysToIso: addDaysToIso,
    shiftWeekKey: shiftWeekKey,
    getIsoWeekInfo: getIsoWeekInfo,
    formatGermanDate: formatGermanDate,
    formatGermanShortDate: formatGermanShortDate,
    formatWeekRange: formatWeekRange,
    isValidWeekKey: isValidWeekKey,
    getTodayIso: getTodayIso
  });
})(window);
