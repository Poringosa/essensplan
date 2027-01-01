(function (global) {
  'use strict';

  const { ALLOWED_UNITS, UNIT_META, FAMILY_LABELS } = global.App.Constants;

  const EPSILON = 1e-6;

  function isValidUnit(unit) {
    return typeof unit === 'string' && ALLOWED_UNITS.indexOf(unit) !== -1;
  }

  function getUnitMeta(unit) {
    if (!isValidUnit(unit)) {
      throw new Error('Ungültige Einheit: ' + String(unit));
    }
    return UNIT_META[unit];
  }

  function getUnitFamily(unit) {
    return getUnitMeta(unit).family;
  }

  function getFamilyLabel(family) {
    return FAMILY_LABELS[family] || family;
  }

  function getCompatibleUnits(unit) {
    const family = getUnitFamily(unit);
    return ALLOWED_UNITS.filter(function (u) {
      return UNIT_META[u].family === family;
    });
  }

  function areUnitsCompatible(unitA, unitB) {
    if (!isValidUnit(unitA) || !isValidUnit(unitB)) {
      return false;
    }
    return UNIT_META[unitA].family === UNIT_META[unitB].family;
  }

  function roundAmount(value, decimals) {
    const places = typeof decimals === 'number' ? decimals : 6;
    const factor = Math.pow(10, places);
    const rounded = Math.round((Number(value) + Number.EPSILON) * factor) / factor;
    return Math.abs(rounded) < EPSILON ? 0 : rounded;
  }

  function toBaseUnit(amount, unit) {
    const num = Number(amount);
    if (!Number.isFinite(num)) {
      throw new Error('Ungültige Menge: ' + String(amount));
    }
    const meta = getUnitMeta(unit);
    return roundAmount(num * meta.factor, 6);
  }

  function fromBaseUnit(baseAmount, targetUnit) {
    const num = Number(baseAmount);
    if (!Number.isFinite(num)) {
      throw new Error('Ungültige Basismenge: ' + String(baseAmount));
    }
    const meta = getUnitMeta(targetUnit);
    return roundAmount(num / meta.factor, 6);
  }

  function convertUnit(amount, fromUnit, toUnit) {
    if (!areUnitsCompatible(fromUnit, toUnit)) {
      throw new Error(
        'Inkompatible Einheiten: "' + fromUnit + '" und "' + toUnit + '" können nicht umgerechnet werden.'
      );
    }
    if (fromUnit === toUnit) {
      return roundAmount(amount, 6);
    }
    return fromBaseUnit(toBaseUnit(amount, fromUnit), toUnit);
  }

  function chooseDisplayUnit(baseAmount, family) {
    const abs = Math.abs(Number(baseAmount) || 0);
    if (family === 'weight') {
      return abs >= 1000 ? 'kg' : 'g';
    }
    if (family === 'volume') {
      return abs >= 1000 ? 'l' : 'ml';
    }
    if (family === 'can') {
      return 'Dosen';
    }
    return 'Stück';
  }

  // Nutzeinheit für Rezepte & direkte Wochenplan-Einträge:
  // kg -> g, l -> ml, alle anderen Einheiten bleiben identisch zur Einkaufseinheit.
  function getUsageUnit(purchaseUnit) {
    if (!isValidUnit(purchaseUnit)) {
      return purchaseUnit;
    }
    if (purchaseUnit === 'kg') return 'g';
    if (purchaseUnit === 'l') return 'ml';
    return purchaseUnit;
  }

  function formatNumber(value) {
    const num = roundAmount(Number(value) || 0, 3);
    if (Number.isInteger(num)) {
      return num.toLocaleString('de-DE');
    }
    return num.toLocaleString('de-DE', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3
    });
  }

  function formatQuantity(amount, unit) {
    return formatNumber(amount) + ' ' + unit;
  }

  function formatBaseQuantity(baseAmount, family) {
    const unit = chooseDisplayUnit(baseAmount, family);
    const val = fromBaseUnit(baseAmount, unit);
    return formatQuantity(val, unit);
  }

  function parseQuantityInput(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? raw : NaN;
    }
    if (typeof raw !== 'string') {
      return NaN;
    }
    const normalized = raw.trim().replace(',', '.');
    if (normalized === '') {
      return NaN;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function getShortUnitLabel(unit) {
    if (unit === 'Stück') return 'Stk';
    if (unit === 'Dosen') return 'Dos.';
    return String(unit || '');
  }

  function getQuickStepsForUnit(unit) {
    switch (unit) {
      case 'g':
        return [50, 100, 250, 500];
      case 'kg':
        return [0.25, 0.5, 1, 2];
      case 'ml':
        return [100, 250, 500];
      case 'l':
        return [0.5, 1, 2];
      case 'Stück':
        return [1, 2, 5, 10];
      case 'Dosen':
        return [1, 2, 4, 6];
      default:
        return [1];
    }
  }

  global.App = global.App || {};
  global.App.Units = Object.freeze({
    EPSILON: EPSILON,
    isValidUnit: isValidUnit,
    getUnitMeta: getUnitMeta,
    getUnitFamily: getUnitFamily,
    getFamilyLabel: getFamilyLabel,
    getCompatibleUnits: getCompatibleUnits,
    areUnitsCompatible: areUnitsCompatible,
    roundAmount: roundAmount,
    toBaseUnit: toBaseUnit,
    fromBaseUnit: fromBaseUnit,
    convertUnit: convertUnit,
    chooseDisplayUnit: chooseDisplayUnit,
    getUsageUnit: getUsageUnit,
    formatNumber: formatNumber,
    formatQuantity: formatQuantity,
    formatBaseQuantity: formatBaseQuantity,
    parseQuantityInput: parseQuantityInput,
    getShortUnitLabel: getShortUnitLabel,
    getQuickStepsForUnit: getQuickStepsForUnit
  });
})(window);
