(function (global) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const DB_NAME = 'WochenplanVorratDB';
  const DB_VERSION = 1;
  const STORE_NAME = 'appState';
  const STATE_KEY = 'root';

  const ALLOWED_UNITS = Object.freeze(['g', 'kg', 'ml', 'l', 'Stück', 'Dosen']);

  const UNIT_META = Object.freeze({
    g: Object.freeze({ unit: 'g', family: 'weight', baseUnit: 'g', factor: 1, label: 'g (Gramm)' }),
    kg: Object.freeze({ unit: 'kg', family: 'weight', baseUnit: 'g', factor: 1000, label: 'kg (Kilogramm)' }),
    ml: Object.freeze({ unit: 'ml', family: 'volume', baseUnit: 'ml', factor: 1, label: 'ml (Milliliter)' }),
    l: Object.freeze({ unit: 'l', family: 'volume', baseUnit: 'ml', factor: 1000, label: 'l (Liter)' }),
    'Stück': Object.freeze({ unit: 'Stück', family: 'count', baseUnit: 'Stück', factor: 1, label: 'Stück' }),
    Dosen: Object.freeze({ unit: 'Dosen', family: 'can', baseUnit: 'Dosen', factor: 1, label: 'Dosen' })
  });

  const FAMILY_LABELS = Object.freeze({
    weight: 'Gewicht (g / kg)',
    volume: 'Volumen (ml / l)',
    count: 'Stückzahl (Stück)',
    can: 'Dosen'
  });

  const NUTRITION_FIELDS = Object.freeze([
    Object.freeze({ key: 'kalorien', label: 'Kalorien', shortLabel: 'Kalorien', unit: 'kcal' }),
    Object.freeze({ key: 'protein', label: 'Protein', shortLabel: 'Protein', unit: 'g' }),
    Object.freeze({ key: 'kohlenhydrate', label: 'Kohlenhydrate', shortLabel: 'KH', unit: 'g' }),
    Object.freeze({ key: 'zucker', label: 'Zucker', shortLabel: 'Zucker', unit: 'g' }),
    Object.freeze({ key: 'fette', label: 'Fette', shortLabel: 'Fett', unit: 'g' }),
    Object.freeze({ key: 'ungesaettigteFettsaeuren', label: 'Ungesättigte Fettsäuren', shortLabel: 'Unges. Fett', unit: 'g' }),
    Object.freeze({ key: 'ballaststoffe', label: 'Ballaststoffe', shortLabel: 'Ballastst.', unit: 'g' })
  ]);

  const DAYS = Object.freeze([
    Object.freeze({ key: 'montag', label: 'Montag', short: 'Mo', offset: 0 }),
    Object.freeze({ key: 'dienstag', label: 'Dienstag', short: 'Di', offset: 1 }),
    Object.freeze({ key: 'mittwoch', label: 'Mittwoch', short: 'Mi', offset: 2 }),
    Object.freeze({ key: 'donnerstag', label: 'Donnerstag', short: 'Do', offset: 3 }),
    Object.freeze({ key: 'freitag', label: 'Freitag', short: 'Fr', offset: 4 }),
    Object.freeze({ key: 'samstag', label: 'Samstag', short: 'Sa', offset: 5 }),
    Object.freeze({ key: 'sonntag', label: 'Sonntag', short: 'So', offset: 6 })
  ]);

  const DAY_KEYS = Object.freeze(DAYS.map(function (d) { return d.key; }));

  // Feste, nicht änderbare und nicht löschbare Mahlzeiten-Slots
  const FIXED_SLOTS = Object.freeze([
    Object.freeze({ key: 'morgens', label: 'Morgens' }),
    Object.freeze({ key: 'mittags', label: 'Mittags' }),
    Object.freeze({ key: 'abends', label: 'Abends' }),
    Object.freeze({ key: 'snacks', label: 'Snacks' }),
    Object.freeze({ key: 'sonstiges', label: 'Sonstiges' })
  ]);

  const SLOT_KEYS = Object.freeze(FIXED_SLOTS.map(function (s) { return s.key; }));

  global.App = global.App || {};
  global.App.Constants = Object.freeze({
    SCHEMA_VERSION: SCHEMA_VERSION,
    DB_NAME: DB_NAME,
    DB_VERSION: DB_VERSION,
    STORE_NAME: STORE_NAME,
    STATE_KEY: STATE_KEY,
    ALLOWED_UNITS: ALLOWED_UNITS,
    UNIT_META: UNIT_META,
    FAMILY_LABELS: FAMILY_LABELS,
    NUTRITION_FIELDS: NUTRITION_FIELDS,
    DAYS: DAYS,
    DAY_KEYS: DAY_KEYS,
    FIXED_SLOTS: FIXED_SLOTS,
    SLOT_KEYS: SLOT_KEYS
  });
})(window);
