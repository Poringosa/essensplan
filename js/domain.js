(function (global) {
  'use strict';

  const C = global.App.Constants;
  const U = global.App.Units;
  const D = global.App.Dates;

  function generateId(prefix) {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return (prefix ? prefix + '_' : '') + global.crypto.randomUUID();
    }
    return (
      (prefix ? prefix + '_' : 'id_') +
      Date.now().toString(36) +
      '_' +
      Math.random().toString(36).slice(2, 10)
    );
  }

  function normalizeName(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function cleanName(name) {
    return String(name || '').trim().replace(/\s+/g, ' ');
  }

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function createEmptyWeekSlots() {
    const slots = {};
    C.DAY_KEYS.forEach(function (dayKey) {
      slots[dayKey] = {};
      C.SLOT_KEYS.forEach(function (slotKey) {
        slots[dayKey][slotKey] = null;
      });
    });
    return slots;
  }

  function createEmptyWeek(weekKey) {
    const canonicalKey = D.getWeekKey(weekKey);
    const info = D.getIsoWeekInfo(canonicalKey);
    return {
      weekKey: canonicalKey,
      isoYear: info.isoYear,
      isoWeek: info.weekNumber,
      slots: createEmptyWeekSlots()
    };
  }

  function createInitialGoals() {
    return {
      kalorien: null,
      protein: null,
      kohlenhydrate: null,
      fette: null,
      nurKalorienBewerten: false
    };
  }

  function normalizeGoals(raw) {
    const out = createInitialGoals();
    if (!raw || typeof raw !== 'object') return out;
    ['kalorien', 'protein', 'kohlenhydrate', 'fette'].forEach(function (k) {
      const val = raw[k];
      if (val === null || typeof val === 'undefined' || val === '') {
        out[k] = null;
        return;
      }
      const num = U.parseQuantityInput(val);
      out[k] = Number.isFinite(num) && num > 0 ? U.roundAmount(num, 1) : null;
    });
    out.nurKalorienBewerten = Boolean(raw.nurKalorienBewerten);
    return out;
  }

  function createInitialState() {
    return {
      schemaVersion: C.SCHEMA_VERSION,
      vorraete: [],
      rezepte: [],
      wochenplaene: {},
      einkaufsliste: [],
      ziele: createInitialGoals()
    };
  }

  function ensureWeekExists(state, weekKey) {
    const canonical = D.getWeekKey(weekKey);
    if (!state.wochenplaene[canonical]) {
      state.wochenplaene[canonical] = createEmptyWeek(canonical);
    } else {
      // Stelle sicher, dass alle 7 Tage und alle 5 festen Slots vorhanden sind
      const week = state.wochenplaene[canonical];
      week.slots = week.slots || {};
      C.DAY_KEYS.forEach(function (dayKey) {
        if (!week.slots[dayKey] || typeof week.slots[dayKey] !== 'object') {
          week.slots[dayKey] = {};
        }
        C.SLOT_KEYS.forEach(function (slotKey) {
          if (typeof week.slots[dayKey][slotKey] === 'undefined') {
            week.slots[dayKey][slotKey] = null;
          }
        });
      });
    }
    return state.wochenplaene[canonical];
  }

  function findPantryItemById(state, id) {
    if (!id) return null;
    for (let i = 0; i < state.vorraete.length; i++) {
      if (state.vorraete[i].id === id) return state.vorraete[i];
    }
    return null;
  }

  function findPantryItemByName(state, name) {
    const norm = normalizeName(name);
    if (!norm) return null;
    for (let i = 0; i < state.vorraete.length; i++) {
      if (normalizeName(state.vorraete[i].name) === norm) {
        return state.vorraete[i];
      }
    }
    return null;
  }

  function findPantryItemForIngredient(state, vorratId, name) {
    const byId = findPantryItemById(state, vorratId);
    if (byId) return byId;
    return findPantryItemByName(state, name);
  }

  function findOpenShoppingItem(state, vorratId, name) {
    const norm = normalizeName(name);
    for (let i = 0; i < state.einkaufsliste.length; i++) {
      const item = state.einkaufsliste[i];
      if (item.checked) continue;
      if (vorratId && item.vorratId && item.vorratId === vorratId) {
        return item;
      }
      if (norm && normalizeName(item.name) === norm) {
        return item;
      }
    }
    return null;
  }

  function findShoppingItemById(state, id) {
    if (!id) return null;
    for (let i = 0; i < state.einkaufsliste.length; i++) {
      if (state.einkaufsliste[i].id === id) return state.einkaufsliste[i];
    }
    return null;
  }

  function getPantryPurchaseUnit(pantryItem) {
    if (!pantryItem) return null;
    if (
      U.isValidUnit(pantryItem.einkaufsEinheit) &&
      U.areUnitsCompatible(pantryItem.einkaufsEinheit, pantryItem.einheit)
    ) {
      return pantryItem.einkaufsEinheit;
    }
    return pantryItem.einheit;
  }

  function isDiscreteUnit(unit) {
    return unit === 'Stück' || unit === 'Dosen';
  }

  function normalizeUnitSize(raw, pantryUnit) {
    if (!isDiscreteUnit(pantryUnit)) {
      return { ok: true, value: null };
    }
    if (!raw || typeof raw !== 'object') {
      return { ok: true, value: null };
    }
    const rawMenge = raw.menge;
    if (rawMenge === null || typeof rawMenge === 'undefined' || String(rawMenge).trim() === '') {
      return { ok: true, value: null };
    }
    const num = U.parseQuantityInput(rawMenge);
    if (!Number.isFinite(num) || num <= 0) {
      return {
        ok: false,
        error:
          'Die Angabe in g oder ml pro ' +
          (pantryUnit === 'Dosen' ? 'Dose' : 'Stück') +
          ' muss größer als 0 sein (oder leer lassen).'
      };
    }
    const sizeUnit = raw.einheit === 'ml' ? 'ml' : (raw.einheit === 'g' ? 'g' : null);
    if (!sizeUnit) {
      return {
        ok: false,
        error: 'Für die Menge pro Stück/Dose sind nur die Einheiten g oder ml erlaubt.'
      };
    }
    return {
      ok: true,
      value: {
        menge: U.roundAmount(num, 3),
        einheit: sizeUnit
      }
    };
  }

  function hasValidUnitSize(pantryItem) {
    return Boolean(
      pantryItem &&
        isDiscreteUnit(pantryItem.einheit) &&
        pantryItem.einheitsGroesse &&
        typeof pantryItem.einheitsGroesse.menge === 'number' &&
        Number.isFinite(pantryItem.einheitsGroesse.menge) &&
        pantryItem.einheitsGroesse.menge > 0 &&
        (pantryItem.einheitsGroesse.einheit === 'g' || pantryItem.einheitsGroesse.einheit === 'ml')
    );
  }

  function isIngredientCompatibleWithPantry(ingUnit, pantryItem) {
    if (!U.isValidUnit(ingUnit) || !pantryItem || !U.isValidUnit(pantryItem.einheit)) {
      return false;
    }
    if (U.areUnitsCompatible(ingUnit, pantryItem.einheit)) {
      return true;
    }
    if (hasValidUnitSize(pantryItem)) {
      return U.areUnitsCompatible(ingUnit, pantryItem.einheitsGroesse.einheit);
    }
    return false;
  }

  function convertIngredientToPantryBase(ingMenge, ingUnit, pantryItem) {
    if (!pantryItem) {
      return {
        base: U.toBaseUnit(ingMenge, ingUnit),
        family: U.getUnitFamily(ingUnit),
        baseUnit: U.getUnitMeta(ingUnit).baseUnit
      };
    }
    const pantryFamily = U.getUnitFamily(pantryItem.einheit);
    const pantryBaseUnit = U.getUnitMeta(pantryItem.einheit).baseUnit;

    if (U.areUnitsCompatible(ingUnit, pantryItem.einheit)) {
      return {
        base: U.toBaseUnit(ingMenge, ingUnit),
        family: pantryFamily,
        baseUnit: pantryBaseUnit
      };
    }

    if (hasValidUnitSize(pantryItem) && U.areUnitsCompatible(ingUnit, pantryItem.einheitsGroesse.einheit)) {
      const measureInBase = U.toBaseUnit(ingMenge, ingUnit); // in g oder ml
      const proportionalUnits = U.roundAmount(measureInBase / pantryItem.einheitsGroesse.menge, 6);
      return {
        base: proportionalUnits,
        family: pantryFamily,
        baseUnit: pantryBaseUnit
      };
    }

    throw new Error(
      'Inkompatible Einheiten: ' + String(ingUnit) + ' vs. ' + String(pantryItem.einheit)
    );
  }

  function createEmptyNutrition() {
    return {
      kalorien: null,
      protein: null,
      kohlenhydrate: null,
      zucker: null,
      fette: null,
      ungesaettigteFettsaeuren: null,
      ballaststoffe: null,
      quelle: null,
      offCode: null,
      offProduktName: null
    };
  }

  function normalizeNutrition(raw) {
    const out = createEmptyNutrition();
    if (!raw || typeof raw !== 'object') {
      return out;
    }
    C.NUTRITION_FIELDS.forEach(function (field) {
      const val = raw[field.key];
      if (val === null || typeof val === 'undefined' || val === '') {
        out[field.key] = null;
        return;
      }
      const num = U.parseQuantityInput(val);
      if (Number.isFinite(num) && num >= 0) {
        out[field.key] = U.roundAmount(num, 2);
      } else {
        out[field.key] = null;
      }
    });
    out.quelle = typeof raw.quelle === 'string' && raw.quelle ? raw.quelle : null;
    out.offCode = typeof raw.offCode === 'string' && raw.offCode ? raw.offCode : null;
    out.offProduktName = typeof raw.offProduktName === 'string' && raw.offProduktName ? raw.offProduktName : null;
    return out;
  }

  function hasAnyNutrition(naehrwerte) {
    if (!naehrwerte || typeof naehrwerte !== 'object') return false;
    return C.NUTRITION_FIELDS.some(function (f) {
      return typeof naehrwerte[f.key] === 'number' && Number.isFinite(naehrwerte[f.key]);
    });
  }

  function getNutritionBasisLabel(unit, einheitsGroesse) {
    if (!U.isValidUnit(unit)) return 'pro 100 g';
    if (
      isDiscreteUnit(unit) &&
      einheitsGroesse &&
      typeof einheitsGroesse.menge === 'number' &&
      Number.isFinite(einheitsGroesse.menge) &&
      einheitsGroesse.menge > 0 &&
      (einheitsGroesse.einheit === 'g' || einheitsGroesse.einheit === 'ml')
    ) {
      return einheitsGroesse.einheit === 'ml' ? 'pro 100 ml' : 'pro 100 g';
    }
    const family = U.getUnitFamily(unit);
    if (family === 'weight') return 'pro 100 g';
    if (family === 'volume') return 'pro 100 ml';
    if (family === 'can') return 'pro 1 Dose';
    return 'pro 1 Stück';
  }

  function calculateIngredientsNutrition(state, zutaten) {
    const list = Array.isArray(zutaten) ? zutaten : [];
    const totals = {};
    const fieldHasValue = {};
    C.NUTRITION_FIELDS.forEach(function (f) {
      totals[f.key] = 0;
      fieldHasValue[f.key] = false;
    });

    let coveredCount = 0;
    const missingIngredients = [];

    list.forEach(function (ing) {
      if (!ing || !U.isValidUnit(ing.einheit)) return;
      const qty = U.parseQuantityInput(ing.menge);
      if (!Number.isFinite(qty) || qty <= 0) return;

      const pantryItem = findPantryItemForIngredient(state, ing.vorratId, ing.name);
      let sourceNutr = null;
      let usedPantryItem = null;

      if (
        pantryItem &&
        isIngredientCompatibleWithPantry(ing.einheit, pantryItem) &&
        hasAnyNutrition(pantryItem.naehrwerte)
      ) {
        sourceNutr = pantryItem.naehrwerte;
        usedPantryItem = pantryItem;
      } else if (hasAnyNutrition(ing.naehrwerte)) {
        sourceNutr = ing.naehrwerte;
      }

      if (!sourceNutr) {
        if (ing.name) {
          missingIngredients.push(ing.name);
        }
        return;
      }

      let factor = 0;
      if (usedPantryItem && hasValidUnitSize(usedPantryItem)) {
        // Nährwerte sind pro 100 g / 100 ml hinterlegt
        if (U.areUnitsCompatible(ing.einheit, usedPantryItem.einheit)) {
          // z. B. "1 Stück" bei 60 g/Stück -> 60 / 100 = 0,6
          factor = (qty * usedPantryItem.einheitsGroesse.menge) / 100;
        } else {
          // z. B. "50 g" bei 200 g/Dose -> 50 / 100 = 0,5
          factor = U.toBaseUnit(qty, ing.einheit) / 100;
        }
      } else {
        const family = U.getUnitFamily(ing.einheit);
        const baseAmount = U.toBaseUnit(qty, ing.einheit);
        factor = family === 'weight' || family === 'volume' ? baseAmount / 100 : baseAmount;
      }

      let contributedAny = false;
      C.NUTRITION_FIELDS.forEach(function (f) {
        const val = sourceNutr[f.key];
        if (typeof val === 'number' && Number.isFinite(val)) {
          totals[f.key] = U.roundAmount(totals[f.key] + val * factor, 2);
          fieldHasValue[f.key] = true;
          contributedAny = true;
        }
      });

      if (contributedAny) {
        coveredCount++;
      } else if (ing.name) {
        missingIngredients.push(ing.name);
      }
    });

    const finalTotals = {};
    C.NUTRITION_FIELDS.forEach(function (f) {
      finalTotals[f.key] = fieldHasValue[f.key] ? U.roundAmount(totals[f.key], 1) : null;
    });

    return {
      hasData: coveredCount > 0,
      totals: finalTotals,
      coveredCount: coveredCount,
      totalCount: list.length,
      missingIngredients: missingIngredients
    };
  }

  function calculateRecipeNutrition(state, recipe) {
    return calculateIngredientsNutrition(state, recipe ? recipe.zutaten : []);
  }

  // =========================================================================
  // Tagesziele, Wochenübersichts-Vergleich & Auswertung (Woche / Monat / Jahr)
  // =========================================================================

  const GOAL_METRIC_KEYS = ['kalorien', 'protein', 'kohlenhydrate', 'fette'];

  function updateNutritionGoals(state, input) {
    const next = cloneState(state);
    const current = normalizeGoals(next.ziele);
    const updated = {
      kalorien: current.kalorien,
      protein: current.protein,
      kohlenhydrate: current.kohlenhydrate,
      fette: current.fette,
      nurKalorienBewerten:
        typeof input.nurKalorienBewerten === 'boolean'
          ? input.nurKalorienBewerten
          : current.nurKalorienBewerten
    };

    const labels = {
      kalorien: 'Kalorien',
      protein: 'Protein',
      kohlenhydrate: 'Kohlenhydrate',
      fette: 'Fette'
    };

    for (let i = 0; i < GOAL_METRIC_KEYS.length; i++) {
      const k = GOAL_METRIC_KEYS[i];
      if (typeof input[k] === 'undefined') continue;
      const raw = String(input[k] == null ? '' : input[k]).trim();
      if (raw === '') {
        updated[k] = null;
        continue;
      }
      const num = U.parseQuantityInput(raw);
      if (!Number.isFinite(num) || num <= 0) {
        return {
          ok: false,
          error: 'Das Tagesziel für „' + labels[k] + '“ muss eine Zahl größer als 0 sein (oder leer lassen).'
        };
      }
      updated[k] = U.roundAmount(num, 1);
    }

    next.ziele = updated;
    return { ok: true, state: next, ziele: updated };
  }

  function toggleCaloriesOnlyEvaluation(state) {
    const next = cloneState(state);
    const goals = normalizeGoals(next.ziele);
    goals.nurKalorienBewerten = !goals.nurKalorienBewerten;
    next.ziele = goals;
    return { ok: true, state: next, ziele: goals };
  }

  // Exakte Bewertungsregeln:
  // - Kalorien: genau -> Ist <= Ziel ist gut, Ist > Ziel ist schlecht.
  // - Protein: -25 % bis unbegrenzt mehr ist gut (Ist >= 0.75 * Ziel).
  // - Kohlenhydrate: unbegrenzt weniger bis +25 % ist gut (Ist <= 1.25 * Ziel).
  // - Fette: +/-25 % Abweichung ist gut (0.75 * Ziel <= Ist <= 1.25 * Ziel).
  function evaluateMetricAgainstGoal(key, actual, target, evaluated) {
    const hasTarget = typeof target === 'number' && Number.isFinite(target) && target > 0;
    const actualVal = typeof actual === 'number' && Number.isFinite(actual) ? U.roundAmount(actual, 1) : 0;
    const percent = hasTarget ? U.roundAmount((actualVal / target) * 100, 1) : null;

    if (!hasTarget || !evaluated) {
      return {
        key: key,
        actual: actualVal,
        target: hasTarget ? target : null,
        percent: percent,
        evaluated: false,
        status: 'neutral' // 'ok' | 'fail' | 'neutral'
      };
    }

    const tol = 0.05;
    let isOk = false;
    if (key === 'kalorien') {
      isOk = actualVal <= target + tol;
    } else if (key === 'protein') {
      isOk = actualVal >= target * 0.75 - tol;
    } else if (key === 'kohlenhydrate') {
      isOk = actualVal <= target * 1.25 + tol;
    } else if (key === 'fette') {
      isOk = actualVal >= target * 0.75 - tol && actualVal <= target * 1.25 + tol;
    }

    return {
      key: key,
      actual: actualVal,
      target: target,
      percent: percent,
      evaluated: true,
      status: isOk ? 'ok' : 'fail'
    };
  }

  function calculateDayNutrition(state, weekKey, dayKey) {
    const canonicalWeek = D.getWeekKey(weekKey);
    const week = state.wochenplaene && state.wochenplaene[canonicalWeek];
    const daySlots = week && week.slots ? week.slots[dayKey] : null;
    const allIngredients = [];
    let mealCount = 0;

    if (daySlots) {
      C.SLOT_KEYS.forEach(function (slotKey) {
        const assignment = daySlots[slotKey];
        if (!assignment) return;
        mealCount++;
        const snap = Array.isArray(assignment.zutatenSnapshot) ? assignment.zutatenSnapshot : [];
        snap.forEach(function (z) {
          allIngredients.push(z);
        });
      });
    }

    const calc = calculateIngredientsNutrition(state, allIngredients);
    const goals = normalizeGoals(state.ziele);
    const onlyKcal = goals.nurKalorienBewerten;

    const metrics = {};
    let evaluatedCount = 0;
    let allEvaluatedPassed = true;

    GOAL_METRIC_KEYS.forEach(function (key) {
      const shouldEvaluate = !onlyKcal || key === 'kalorien';
      const actual = calc.hasData ? (calc.totals[key] !== null ? calc.totals[key] : 0) : null;
      const evalObj = calc.hasData
        ? evaluateMetricAgainstGoal(key, actual, goals[key], shouldEvaluate)
        : {
            key: key,
            actual: null,
            target: goals[key],
            percent: null,
            evaluated: false,
            status: 'neutral'
          };
      metrics[key] = evalObj;
      if (calc.hasData && evalObj.evaluated) {
        evaluatedCount++;
        if (evalObj.status !== 'ok') {
          allEvaluatedPassed = false;
        }
      }
    });

    return {
      hasMeals: mealCount > 0,
      hasData: calc.hasData,
      mealCount: mealCount,
      totals: calc.totals,
      metrics: metrics,
      evaluatedCount: evaluatedCount,
      dayPassed: calc.hasData && evaluatedCount > 0 ? allEvaluatedPassed : null
    };
  }

  function evaluatePeriodGoals(state, periodType, referenceDateIso) {
    const todayIso = referenceDateIso || D.getTodayIso();
    const currentWeekKey = D.getWeekKey(todayIso);
    const currentMonthPrefix = todayIso.slice(0, 7); // YYYY-MM
    const currentYearPrefix = todayIso.slice(0, 4); // YYYY
    const goals = normalizeGoals(state.ziele);
    const onlyKcal = goals.nurKalorienBewerten;

    let trackedDays = 0;
    let passedDays = 0;
    const perMetric = {};
    GOAL_METRIC_KEYS.forEach(function (k) {
      perMetric[k] = {
        key: k,
        target: goals[k],
        evaluated: Boolean(goals[k] && (!onlyKcal || k === 'kalorien')),
        passed: 0,
        total: 0,
        percent: null
      };
    });

    const seenDayIso = new Set();
    const weekKeys = Object.keys(state.wochenplaene || {}).sort();

    weekKeys.forEach(function (wk) {
      C.DAYS.forEach(function (dayObj) {
        const dayIso = D.addDaysToIso(wk, dayObj.offset);
        if (seenDayIso.has(dayIso)) return;

        let inPeriod = false;
        if (periodType === 'week') {
          inPeriod = wk === currentWeekKey;
        } else if (periodType === 'month') {
          inPeriod = dayIso.slice(0, 7) === currentMonthPrefix;
        } else if (periodType === 'year') {
          inPeriod = dayIso.slice(0, 4) === currentYearPrefix;
        }
        if (!inPeriod) return;

        seenDayIso.add(dayIso);
        const dayEval = calculateDayNutrition(state, wk, dayObj.key);
        if (!dayEval.hasData) return;

        trackedDays++;
        if (dayEval.dayPassed === true) {
          passedDays++;
        }

        GOAL_METRIC_KEYS.forEach(function (k) {
          const m = dayEval.metrics[k];
          if (m && m.evaluated) {
            perMetric[k].total++;
            if (m.status === 'ok') {
              perMetric[k].passed++;
            }
          }
        });
      });
    });

    const hasActiveGoals = GOAL_METRIC_KEYS.some(function (k) {
      return perMetric[k].evaluated;
    });

    GOAL_METRIC_KEYS.forEach(function (k) {
      perMetric[k].percent =
        perMetric[k].total > 0
          ? U.roundAmount((perMetric[k].passed / perMetric[k].total) * 100, 1)
          : null;
    });

    return {
      periodType: periodType,
      hasActiveGoals: hasActiveGoals,
      onlyCaloriesMode: onlyKcal,
      trackedDays: trackedDays,
      passedDays: passedDays,
      failedDays: Math.max(0, trackedDays - passedDays),
      percent:
        trackedDays > 0 && hasActiveGoals
          ? U.roundAmount((passedDays / trackedDays) * 100, 1)
          : null,
      perMetric: perMetric
    };
  }

  function getSlotOpenShortageCount(state, assignment) {
    if (!assignment || !Array.isArray(assignment.ledger)) return 0;
    let count = 0;
    for (let i = 0; i < assignment.ledger.length; i++) {
      const entry = assignment.ledger[i];
      if (!entry || !(entry.shortageBase > U.EPSILON)) continue;
      if (entry.shoppingItemId) {
        const shopItem = findShoppingItemById(state, entry.shoppingItemId);
        if (shopItem && shopItem.checked) {
          continue;
        }
      }
      count++;
    }
    return count;
  }

  // Gleicht offenen Bedarf in Wochenplan-Slots & Einkaufsliste automatisch mit neu verfügbarem Vorrat ab.
  // maxBaseToUse: optionales Limit (z. B. beim Rollback), sonst gesamter aktueller Vorratsbestand.
  function reconcileOpenShortagesForPantryItem(state, pantryItem, maxBaseToUse) {
    if (!pantryItem) {
      return { allocatedBase: 0, updatedSlots: 0, clearedSlots: 0 };
    }
    const family = U.getUnitFamily(pantryItem.einheit);
    const currentPantryBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
    let availableToAllocate =
      typeof maxBaseToUse === 'number'
        ? Math.min(currentPantryBase, Math.max(0, maxBaseToUse))
        : currentPantryBase;

    if (availableToAllocate <= U.EPSILON) {
      return { allocatedBase: 0, updatedSlots: 0, clearedSlots: 0 };
    }

    const normPantryName = normalizeName(pantryItem.name);
    const weekKeys = Object.keys(state.wochenplaene || {}).sort();
    let totalAllocatedBase = 0;
    let updatedSlots = 0;
    let clearedSlots = 0;

    for (let w = 0; w < weekKeys.length && availableToAllocate > U.EPSILON; w++) {
      const weekKey = weekKeys[w];
      const week = state.wochenplaene[weekKey];
      if (!week || !week.slots) continue;

      for (let d = 0; d < C.DAY_KEYS.length && availableToAllocate > U.EPSILON; d++) {
        const dayKey = C.DAY_KEYS[d];
        const daySlots = week.slots[dayKey];
        if (!daySlots) continue;

        for (let s = 0; s < C.SLOT_KEYS.length && availableToAllocate > U.EPSILON; s++) {
          const slotKey = C.SLOT_KEYS[s];
          const assignment = daySlots[slotKey];
          if (!assignment || !Array.isArray(assignment.ledger)) continue;

          const openBefore = getSlotOpenShortageCount(state, assignment);
          let slotTouched = false;

          for (let j = 0; j < assignment.ledger.length && availableToAllocate > U.EPSILON; j++) {
            const entry = assignment.ledger[j];
            if (!entry || !(entry.shortageBase > U.EPSILON)) continue;

            const matchesItem =
              entry.family === family &&
              ((entry.vorratId && entry.vorratId === pantryItem.id) ||
                normalizeName(entry.name) === normPantryName);
            if (!matchesItem) continue;

            // Falls der zugehörige Einkaufslisteneintrag bereits erledigt/abgehakt wurde, nicht doppelt verrechnen
            let shopItem = entry.shoppingItemId ? findShoppingItemById(state, entry.shoppingItemId) : null;
            if (shopItem && shopItem.checked) continue;
            if (!shopItem) {
              const fallback = findOpenShoppingItem(state, pantryItem.id, pantryItem.name);
              if (fallback && fallback.family === family) {
                shopItem = fallback;
              }
            }

            const transfer = Math.min(availableToAllocate, entry.shortageBase);
            if (transfer <= U.EPSILON) continue;

            // 1. Vom Vorrat abziehen (für diesen Slot reserviert/verbraucht)
            const livePantryBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
            const nextPantryBase = Math.max(0, U.roundAmount(livePantryBase - transfer, 6));
            pantryItem.menge = U.fromBaseUnit(nextPantryBase, pantryItem.einheit);

            // 2. Slot-Ledger exakt nachführen (Masseerhaltung für Rollback!)
            entry.shortageBase = Math.max(0, U.roundAmount(entry.shortageBase - transfer, 6));
            entry.deductedBase = U.roundAmount(entry.deductedBase + transfer, 6);
            entry.vorratId = pantryItem.id;
            entry.name = pantryItem.name;
            entry.preferredUnit = pantryItem.einheit;
            if (entry.shortageBase <= U.EPSILON) {
              entry.shoppingItemId = null;
            }

            // 3. Zugehörigen offenen Einkaufslisteneintrag reduzieren oder entfernen
            if (shopItem && !shopItem.checked) {
              const shopReduce = Math.min(shopItem.baseMenge, transfer);
              shopItem.baseMenge = Math.max(0, U.roundAmount(shopItem.baseMenge - shopReduce, 6));

              if (Array.isArray(shopItem.sources)) {
                shopItem.sources = shopItem.sources
                  .map(function (src) {
                    if (src && src.assignmentId === assignment.id) {
                      const nextSrcShortage = Math.max(0, U.roundAmount(src.shortageBase - transfer, 6));
                      return Object.assign({}, src, { shortageBase: nextSrcShortage });
                    }
                    return src;
                  })
                  .filter(function (src) {
                    return src && src.shortageBase > U.EPSILON;
                  });
              }

              if (shopItem.baseMenge <= U.EPSILON) {
                const removeId = shopItem.id;
                state.einkaufsliste = state.einkaufsliste.filter(function (item) {
                  return item.id !== removeId;
                });
              } else {
                shopItem.einheit = U.chooseDisplayUnit(shopItem.baseMenge, shopItem.family);
                shopItem.menge = U.fromBaseUnit(shopItem.baseMenge, shopItem.einheit);
                shopItem.updatedAt = new Date().toISOString();
              }
            }

            availableToAllocate = Math.max(0, U.roundAmount(availableToAllocate - transfer, 6));
            totalAllocatedBase = U.roundAmount(totalAllocatedBase + transfer, 6);
            slotTouched = true;
          }

          if (slotTouched) {
            updatedSlots++;
            const openAfter = getSlotOpenShortageCount(state, assignment);
            if (openBefore > 0 && openAfter === 0) {
              clearedSlots++;
            }
          }
        }
      }
    }

    return {
      allocatedBase: totalAllocatedBase,
      updatedSlots: updatedSlots,
      clearedSlots: clearedSlots
    };
  }

  // =========================================================================
  // 4.1 Vorratsdatenbank (CRUD + schnelles Anpassen)
  // =========================================================================

  function validatePantryUnitChange(state, existingItem, newUnit, newUnitSize) {
    const candidate = {
      einheit: newUnit,
      einheitsGroesse: newUnitSize || null
    };
    const conflicts = [];
    const normName = normalizeName(existingItem.name);

    state.rezepte.forEach(function (rezept) {
      (rezept.zutaten || []).forEach(function (z) {
        const matches =
          (z.vorratId && z.vorratId === existingItem.id) ||
          normalizeName(z.name) === normName;
        if (matches && !isIngredientCompatibleWithPantry(z.einheit, candidate)) {
          conflicts.push(
            'Rezept „' +
              rezept.titel +
              '“ verwendet „' +
              z.name +
              '“ in ' +
              z.einheit +
              ' (' +
              U.getFamilyLabel(U.getUnitFamily(z.einheit)) +
              ')'
          );
        }
      });
    });

    if (!U.areUnitsCompatible(existingItem.einheit, newUnit)) {
      state.einkaufsliste.forEach(function (item) {
        if (item.checked) return;
        const matches =
          (item.vorratId && item.vorratId === existingItem.id) ||
          normalizeName(item.name) === normName;
        if (matches && !U.areUnitsCompatible(item.einheit, newUnit)) {
          conflicts.push(
            'Offener Einkaufslisteneintrag „' +
              item.name +
              '“ verwendet ' +
              item.einheit +
              ' (' +
              U.getFamilyLabel(U.getUnitFamily(item.einheit)) +
              ')'
          );
        }
      });
    }

    return conflicts;
  }

  function addPantryItem(state, input) {
    const name = cleanName(input.name);
    const menge = U.parseQuantityInput(input.menge);
    const einheit = input.einheit;

    if (!name) {
      return { ok: false, error: 'Bitte gib einen Namen für das Nahrungsmittel ein.' };
    }
    if (!Number.isFinite(menge) || menge < 0) {
      return { ok: false, error: 'Die Menge muss eine Zahl größer oder gleich 0 sein.' };
    }
    if (!U.isValidUnit(einheit)) {
      return { ok: false, error: 'Ungültige Einheit. Erlaubt sind nur: g, kg, ml, l, Stück, Dosen.' };
    }

    const sizeCheck = normalizeUnitSize(input.einheitsGroesse, einheit);
    if (!sizeCheck.ok) {
      return { ok: false, error: sizeCheck.error };
    }
    const einheitsGroesse = sizeCheck.value;

    const existing = findPantryItemByName(state, name);
    if (existing) {
      return {
        ok: false,
        error:
          'Das Nahrungsmittel „' +
          existing.name +
          '“ existiert bereits im Vorrat. Bitte bearbeite den vorhandenen Eintrag oder fülle ihn auf.'
      };
    }

    // Prüfe ob bestehende Rezepte diesen Namen mit inkompatibler Einheit nutzen
    const next = cloneState(state);
    const norm = normalizeName(name);
    const candidateItem = { einheit: einheit, einheitsGroesse: einheitsGroesse };
    const recipeConflicts = [];
    next.rezepte.forEach(function (r) {
      (r.zutaten || []).forEach(function (z) {
        if (normalizeName(z.name) === norm && !isIngredientCompatibleWithPantry(z.einheit, candidateItem)) {
          recipeConflicts.push(
            'Rezept „' + r.titel + '“ nutzt „' + z.name + '“ in ' + z.einheit
          );
        }
      });
    });

    const newItem = {
      id: generateId('vorrat'),
      name: name,
      menge: U.roundAmount(menge, 6),
      einheit: einheit,
      einkaufsEinheit: einheit,
      einheitsGroesse: einheitsGroesse,
      naehrwerte: normalizeNutrition(input.naehrwerte)
    };
    next.vorraete.push(newItem);

    // Verknüpfe passende, bisher unverknüpfte Rezeptzutaten
    next.rezepte.forEach(function (r) {
      (r.zutaten || []).forEach(function (z) {
        if (!z.vorratId && normalizeName(z.name) === norm && isIngredientCompatibleWithPantry(z.einheit, newItem)) {
          z.vorratId = newItem.id;
        }
      });
    });

    // Prüfe offene Wochenplan-Fehlmengen & Einkaufsliste gegen neuen Vorrat
    const reconciliation = reconcileOpenShortagesForPantryItem(next, newItem);

    return {
      ok: true,
      state: next,
      item: newItem,
      reconciliation: reconciliation,
      warnings: recipeConflicts.length > 0
        ? [
            'Hinweis zu inkompatiblen Einheiten: ' +
              recipeConflicts.join('; ') +
              '. Beim Einplanen dieser Rezepte wird eine Warnung angezeigt.'
          ]
        : []
    };
  }

  function updatePantryItem(state, id, input) {
    const next = cloneState(state);
    const item = findPantryItemById(next, id);
    if (!item) {
      return { ok: false, error: 'Vorratseintrag wurde nicht gefunden.' };
    }

    const name = cleanName(input.name);
    const menge = U.parseQuantityInput(input.menge);
    const einheit = input.einheit;

    if (!name) {
      return { ok: false, error: 'Bitte gib einen Namen ein.' };
    }
    if (!Number.isFinite(menge) || menge < 0) {
      return { ok: false, error: 'Die Menge muss eine Zahl größer oder gleich 0 sein.' };
    }
    if (!U.isValidUnit(einheit)) {
      return { ok: false, error: 'Ungültige Einheit. Erlaubt sind nur: g, kg, ml, l, Stück, Dosen.' };
    }

    const duplicate = findPantryItemByName(next, name);
    if (duplicate && duplicate.id !== id) {
      return {
        ok: false,
        error: 'Ein anderer Vorratseintrag heißt bereits „' + duplicate.name + '“.'
      };
    }

    const sizeCheck = normalizeUnitSize(
      typeof input.einheitsGroesse !== 'undefined' ? input.einheitsGroesse : item.einheitsGroesse,
      einheit
    );
    if (!sizeCheck.ok) {
      return { ok: false, error: sizeCheck.error };
    }
    const einheitsGroesse = sizeCheck.value;

    const conflicts = validatePantryUnitChange(next, item, einheit, einheitsGroesse);
    if (conflicts.length > 0) {
      return {
        ok: false,
        error:
          'Die Einheit bzw. Mengenangabe pro Stück/Dose kann nicht geändert werden, da inkompatible Verwendungen bestehen: ' +
          conflicts.join('; ') +
          '.'
      };
    }

    const oldName = item.name;
    const oldUnit = item.einheit;
    const oldBase = U.toBaseUnit(item.menge, item.einheit);
    const sameFamily = U.areUnitsCompatible(oldUnit, einheit);

    item.name = name;
    item.menge = U.roundAmount(menge, 6);
    item.einheit = einheit;
    item.einheitsGroesse = einheitsGroesse;
    if (typeof input.naehrwerte !== 'undefined') {
      item.naehrwerte = normalizeNutrition(input.naehrwerte);
    } else if (!item.naehrwerte) {
      item.naehrwerte = createEmptyNutrition();
    }
    // Ursprüngliche Einkaufseinheit beibehalten, solange die Einheitenfamilie kompatibel bleibt
    if (!U.isValidUnit(item.einkaufsEinheit) || !U.areUnitsCompatible(item.einkaufsEinheit, einheit)) {
      item.einkaufsEinheit = einheit;
    }

    const newBase = U.toBaseUnit(item.menge, item.einheit);

    // Aktualisiere verknüpfte Namen in Rezepten und offenen Einkaufslisteneinträgen
    if (oldName !== name) {
      next.rezepte.forEach(function (r) {
        (r.zutaten || []).forEach(function (z) {
          if (z.vorratId === item.id) {
            z.name = name;
          }
        });
      });
      next.einkaufsliste.forEach(function (e) {
        if (e.vorratId === item.id && !e.checked) {
          e.name = name;
        }
      });
    }

    // Bei Erhöhung des Bestands (oder neuem positiven Bestand nach Familienwechsel): offene Slots & Einkaufsliste abgleichen
    let reconciliation = { allocatedBase: 0, updatedSlots: 0, clearedSlots: 0 };
    if ((!sameFamily && newBase > U.EPSILON) || newBase > oldBase + U.EPSILON) {
      reconciliation = reconcileOpenShortagesForPantryItem(next, item);
    }

    return { ok: true, state: next, item: item, reconciliation: reconciliation };
  }

  function adjustPantryQuantity(state, id, deltaAmount, deltaUnit) {
    const next = cloneState(state);
    const item = findPantryItemById(next, id);
    if (!item) {
      return { ok: false, error: 'Vorratseintrag wurde nicht gefunden.' };
    }

    const deltaNum = U.parseQuantityInput(deltaAmount);
    if (!Number.isFinite(deltaNum)) {
      return { ok: false, error: 'Bitte gib eine gültige Zahl ein.' };
    }

    const unitToUse = deltaUnit || getPantryPurchaseUnit(item);
    if (!U.areUnitsCompatible(unitToUse, item.einheit)) {
      return {
        ok: false,
        error:
          'Inkompatible Einheit: „' +
          item.name +
          '“ wird in ' +
          item.einheit +
          ' geführt, nicht in ' +
          unitToUse +
          '.'
      };
    }

    const currentBase = U.toBaseUnit(item.menge, item.einheit);
    const deltaBase = U.toBaseUnit(deltaNum, unitToUse);
    const nextBase = Math.max(0, U.roundAmount(currentBase + deltaBase, 6));
    item.menge = U.fromBaseUnit(nextBase, item.einheit);

    let reconciliation = { allocatedBase: 0, updatedSlots: 0, clearedSlots: 0 };
    if (deltaBase > U.EPSILON) {
      reconciliation = reconcileOpenShortagesForPantryItem(next, item);
    }

    return { ok: true, state: next, item: item, reconciliation: reconciliation };
  }

  function updatePantryNutritionField(state, id, fieldKey, rawValue) {
    const validField = C.NUTRITION_FIELDS.find(function (f) { return f.key === fieldKey; });
    if (!validField) {
      return { ok: false, error: 'Unbekanntes Nährwertfeld.' };
    }

    const next = cloneState(state);
    const item = findPantryItemById(next, id);
    if (!item) {
      return { ok: false, error: 'Vorratseintrag wurde nicht gefunden.' };
    }

    const trimmed = String(rawValue == null ? '' : rawValue).trim();
    let parsedVal = null;
    if (trimmed !== '') {
      const num = U.parseQuantityInput(trimmed);
      if (!Number.isFinite(num) || num < 0) {
        return {
          ok: false,
          error: 'Bitte gib für „' + validField.label + '“ eine gültige Zahl ≥ 0 ein (oder leer lassen).'
        };
      }
      parsedVal = U.roundAmount(num, 2);
    }

    item.naehrwerte = normalizeNutrition(item.naehrwerte);
    item.naehrwerte[fieldKey] = parsedVal;
    if (parsedVal !== null && !item.naehrwerte.quelle) {
      item.naehrwerte.quelle = 'manuell';
    }

    return { ok: true, state: next, item: item, field: validField, value: parsedVal };
  }

  function deletePantryItem(state, id) {
    const next = cloneState(state);
    const idx = next.vorraete.findIndex(function (v) { return v.id === id; });
    if (idx === -1) {
      return { ok: false, error: 'Vorratseintrag wurde nicht gefunden.' };
    }
    const removed = next.vorraete.splice(idx, 1)[0];

    // Entferne vorratId-Verweise in Rezepten (Name bleibt erhalten)
    next.rezepte.forEach(function (r) {
      (r.zutaten || []).forEach(function (z) {
        if (z.vorratId === removed.id) {
          z.vorratId = null;
        }
      });
    });

    return { ok: true, state: next, removed: removed };
  }

  // =========================================================================
  // 4.2 Rezeptverwaltung (CRUD + Einheitenvalidierung)
  // =========================================================================

  function validateRecipeIngredients(state, zutaten) {
    const errors = [];
    const normalizedIngredients = [];
    const seenFamilyByFood = {};

    if (!Array.isArray(zutaten) || zutaten.length === 0) {
      return {
        ok: false,
        errors: ['Ein Rezept muss mindestens eine Zutat enthalten.']
      };
    }

    zutaten.forEach(function (raw, index) {
      const rowNum = index + 1;
      const name = cleanName(raw.name);
      const menge = U.parseQuantityInput(raw.menge);
      const einheit = raw.einheit;

      if (!name) {
        errors.push('Zutat #' + rowNum + ': Name fehlt.');
        return;
      }
      if (!Number.isFinite(menge) || menge <= 0) {
        errors.push('Zutat „' + name + '“: Menge muss größer als 0 sein.');
        return;
      }
      if (!U.isValidUnit(einheit)) {
        errors.push(
          'Zutat „' + name + '“: Ungültige Einheit „' + String(einheit) + '“. Erlaubt: g, kg, ml, l, Stück, Dosen.'
        );
        return;
      }

      const pantryItem = findPantryItemForIngredient(state, raw.vorratId, name);
      if (pantryItem && !isIngredientCompatibleWithPantry(einheit, pantryItem)) {
        const sizeHint = hasValidUnitSize(pantryItem)
          ? ' (oder ' + U.getFamilyLabel(U.getUnitFamily(pantryItem.einheitsGroesse.einheit)) + ' über ' +
            U.formatQuantity(pantryItem.einheitsGroesse.menge, pantryItem.einheitsGroesse.einheit) +
            '/' + (pantryItem.einheit === 'Dosen' ? 'Dose' : 'Stück') + ')'
          : '';
        errors.push(
          'Einheitenkonflikt bei „' +
            name +
            '“: Rezept verwendet ' +
            einheit +
            ' (' +
            U.getFamilyLabel(U.getUnitFamily(einheit)) +
            '), aber im Vorrat ist „' +
            pantryItem.name +
            '“ als ' +
            pantryItem.einheit +
            ' (' +
            U.getFamilyLabel(U.getUnitFamily(pantryItem.einheit)) +
            sizeHint +
            ') gespeichert.'
        );
        return;
      }

      const foodKey = pantryItem ? 'id:' + pantryItem.id : 'name:' + normalizeName(name);
      const family = pantryItem ? U.getUnitFamily(pantryItem.einheit) : U.getUnitFamily(einheit);
      if (seenFamilyByFood[foodKey] && seenFamilyByFood[foodKey] !== family) {
        errors.push(
          'Einheitenkonflikt innerhalb des Rezepts bei „' +
            name +
            '“: Dieselbe Zutat wird mit inkompatiblen Einheiten (' +
            U.getFamilyLabel(seenFamilyByFood[foodKey]) +
            ' vs. ' +
            U.getFamilyLabel(family) +
            ') verwendet.'
        );
        return;
      }
      seenFamilyByFood[foodKey] = family;

      const normalizedIng = {
        id: raw.id || generateId('zut'),
        vorratId: pantryItem ? pantryItem.id : null,
        name: pantryItem ? pantryItem.name : name,
        menge: U.roundAmount(menge, 6),
        einheit: einheit
      };
      if (hasAnyNutrition(raw.naehrwerte)) {
        normalizedIng.naehrwerte = normalizeNutrition(raw.naehrwerte);
      }
      // Optionale Vorrats-Synchronisation aus dem Rezept-Editor prüfen
      if (typeof raw.pantryStock !== 'undefined' && raw.pantryStock !== null && String(raw.pantryStock).trim() !== '') {
        const stockNum = U.parseQuantityInput(raw.pantryStock);
        if (!Number.isFinite(stockNum) || stockNum < 0) {
          errors.push('Zutat „' + name + '“: Vorhandene Menge im Vorrat muss eine Zahl ≥ 0 sein.');
          return;
        }
        const stockUnit = U.isValidUnit(raw.pantryStockUnit)
          ? raw.pantryStockUnit
          : (pantryItem ? pantryItem.einheit : einheit);
        if (pantryItem && !U.areUnitsCompatible(stockUnit, pantryItem.einheit)) {
          errors.push('Zutat „' + name + '“: Einheit der Vorratsmenge ist nicht kompatibel.');
          return;
        }
        normalizedIng._pantrySync = {
          stockMenge: U.roundAmount(stockNum, 6),
          stockUnit: stockUnit,
          stockDirty: Boolean(raw.pantryStockDirty),
          fromOff: Boolean(raw.fromOpenFoodFacts)
        };
      } else if (raw.fromOpenFoodFacts) {
        normalizedIng._pantrySync = {
          stockMenge: 0,
          stockUnit: pantryItem ? pantryItem.einheit : einheit,
          stockDirty: false,
          fromOff: true
        };
      }
      normalizedIngredients.push(normalizedIng);
    });

    if (errors.length > 0) {
      return { ok: false, errors: errors };
    }
    return { ok: true, zutaten: normalizedIngredients };
  }

  function saveRecipe(state, input) {
    const titel = cleanName(input.titel);
    const beschreibung = typeof input.beschreibung === 'string' ? input.beschreibung.trim() : '';

    if (!titel) {
      return { ok: false, errors: ['Bitte gib einen Titel für das Rezept ein.'] };
    }

    const validation = validateRecipeIngredients(state, input.zutaten);
    if (!validation.ok) {
      return { ok: false, errors: validation.errors };
    }

    const next = cloneState(state);
    let createdPantryCount = 0;
    let updatedPantryCount = 0;

    // 1. OpenFoodFacts-Zutaten automatisch in die Vorratsdatenbank übernehmen & bearbeitete Vorratsmengen speichern
    const finalZutaten = validation.zutaten.map(function (ing) {
      const sync = ing._pantrySync || null;
      const cleanIng = {
        id: ing.id,
        vorratId: ing.vorratId,
        name: ing.name,
        menge: ing.menge,
        einheit: ing.einheit
      };
      if (hasAnyNutrition(ing.naehrwerte)) {
        cleanIng.naehrwerte = normalizeNutrition(ing.naehrwerte);
      }

      if (!sync) {
        return cleanIng;
      }

      let pantryItem = findPantryItemForIngredient(next, cleanIng.vorratId, cleanIng.name);

      if (!pantryItem && (sync.fromOff || sync.stockDirty)) {
        const pantryUnit = U.isValidUnit(sync.stockUnit) ? sync.stockUnit : cleanIng.einheit;
        pantryItem = {
          id: generateId('vorrat'),
          name: cleanIng.name,
          menge: U.roundAmount(sync.stockMenge, 6),
          einheit: pantryUnit,
          einkaufsEinheit: pantryUnit,
          naehrwerte: hasAnyNutrition(cleanIng.naehrwerte)
            ? normalizeNutrition(cleanIng.naehrwerte)
            : createEmptyNutrition()
        };
        next.vorraete.push(pantryItem);
        createdPantryCount++;

        // Verknüpfe passende, bisher unverknüpfte Rezeptzutaten in anderen Rezepten
        const norm = normalizeName(pantryItem.name);
        next.rezepte.forEach(function (r) {
          (r.zutaten || []).forEach(function (z) {
            if (!z.vorratId && normalizeName(z.name) === norm && U.areUnitsCompatible(z.einheit, pantryItem.einheit)) {
              z.vorratId = pantryItem.id;
            }
          });
        });

        if (pantryItem.menge > U.EPSILON) {
          reconcileOpenShortagesForPantryItem(next, pantryItem);
        }
      } else if (pantryItem) {
        let modified = false;
        const oldBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);

        if (sync.stockDirty) {
          const targetBase = U.toBaseUnit(sync.stockMenge, sync.stockUnit);
          pantryItem.menge = U.fromBaseUnit(targetBase, pantryItem.einheit);
          modified = true;
          if (targetBase > oldBase + U.EPSILON) {
            reconcileOpenShortagesForPantryItem(next, pantryItem);
          }
        }

        if (sync.fromOff && hasAnyNutrition(cleanIng.naehrwerte)) {
          pantryItem.naehrwerte = normalizeNutrition(cleanIng.naehrwerte);
          modified = true;
        }

        if (modified) {
          updatedPantryCount++;
        }
      }

      if (pantryItem) {
        cleanIng.vorratId = pantryItem.id;
        cleanIng.name = pantryItem.name;
      }

      return cleanIng;
    });

    if (input.id) {
      const existing = next.rezepte.find(function (r) { return r.id === input.id; });
      if (!existing) {
        return { ok: false, errors: ['Rezept wurde nicht gefunden.'] };
      }
      existing.titel = titel;
      existing.beschreibung = beschreibung;
      existing.zutaten = finalZutaten;
      return {
        ok: true,
        state: next,
        recipe: existing,
        isNew: false,
        createdPantryCount: createdPantryCount,
        updatedPantryCount: updatedPantryCount
      };
    }

    const newRecipe = {
      id: generateId('rezept'),
      titel: titel,
      beschreibung: beschreibung,
      zutaten: finalZutaten
    };
    next.rezepte.push(newRecipe);
    return {
      ok: true,
      state: next,
      recipe: newRecipe,
      isNew: true,
      createdPantryCount: createdPantryCount,
      updatedPantryCount: updatedPantryCount
    };
  }

  function deleteRecipe(state, id) {
    const next = cloneState(state);
    const idx = next.rezepte.findIndex(function (r) { return r.id === id; });
    if (idx === -1) {
      return { ok: false, error: 'Rezept wurde nicht gefunden.' };
    }
    const removed = next.rezepte.splice(idx, 1)[0];
    return { ok: true, state: next, removed: removed };
  }

  // =========================================================================
  // 4.3 & 4.4 Wochenplan: Vorschau, Mengenabzug, Einkaufsliste & Rollback
  // =========================================================================

  function validateRecipeForPlanning(state, recipe) {
    const errors = [];
    if (!recipe || !Array.isArray(recipe.zutaten)) {
      return { ok: false, errors: ['Ungültiges Rezept.'] };
    }

    const seenFamily = {};
    recipe.zutaten.forEach(function (ing) {
      if (!U.isValidUnit(ing.einheit)) {
        errors.push('Zutat „' + ing.name + '“ hat eine ungültige Einheit (' + String(ing.einheit) + ').');
        return;
      }

      const pantryItem = findPantryItemForIngredient(state, ing.vorratId, ing.name);
      if (pantryItem && !isIngredientCompatibleWithPantry(ing.einheit, pantryItem)) {
        errors.push(
          'Inkompatible Einheit bei „' +
            ing.name +
            '“: Rezept benötigt ' +
            U.formatQuantity(ing.menge, ing.einheit) +
            ' (' +
            U.getFamilyLabel(U.getUnitFamily(ing.einheit)) +
            '), Vorrat führt „' +
            pantryItem.name +
            '“ aber in ' +
            pantryItem.einheit +
            ' (' +
            U.getFamilyLabel(U.getUnitFamily(pantryItem.einheit)) +
            ').'
        );
      }

      const resolvedUnitForShop = pantryItem ? pantryItem.einheit : ing.einheit;
      const openShopItem = findOpenShoppingItem(state, pantryItem ? pantryItem.id : ing.vorratId, ing.name);
      if (openShopItem && !U.areUnitsCompatible(resolvedUnitForShop, openShopItem.einheit)) {
        errors.push(
          'Inkompatible Einheit bei „' +
            ing.name +
            '“: Offener Einkaufslisteneintrag verwendet ' +
            openShopItem.einheit +
            ', Rezept benötigt ' +
            resolvedUnitForShop +
            '.'
        );
      }

      const foodKey = pantryItem ? 'id:' + pantryItem.id : 'name:' + normalizeName(ing.name);
      const family = pantryItem ? U.getUnitFamily(pantryItem.einheit) : U.getUnitFamily(ing.einheit);
      if (seenFamily[foodKey] && seenFamily[foodKey] !== family) {
        errors.push(
          'Inkompatible Einheiten innerhalb des Rezepts für „' + ing.name + '“.'
        );
      }
      seenFamily[foodKey] = family;
    });

    if (errors.length > 0) {
      return { ok: false, errors: errors };
    }
    return { ok: true, errors: [] };
  }

  function simulateRecipeImpact(state, recipeId) {
    const recipe = state.rezepte.find(function (r) { return r.id === recipeId; });
    if (!recipe) {
      return { ok: false, errors: ['Rezept nicht gefunden.'], lines: [] };
    }
    const validation = validateRecipeForPlanning(state, recipe);
    if (!validation.ok) {
      return { ok: false, errors: validation.errors, lines: [] };
    }

    const tempState = cloneState(state);
    const lines = recipe.zutaten.map(function (ing) {
      const pantryItem = findPantryItemForIngredient(tempState, ing.vorratId, ing.name);
      const conv = convertIngredientToPantryBase(ing.menge, ing.einheit, pantryItem);
      const neededBase = conv.base;
      const family = conv.family;
      const availBase = pantryItem ? U.toBaseUnit(pantryItem.menge, pantryItem.einheit) : 0;
      const deductedBase = Math.min(availBase, neededBase);
      const shortageBase = U.roundAmount(neededBase - deductedBase, 6);

      if (pantryItem) {
        const nextBase = Math.max(0, U.roundAmount(availBase - deductedBase, 6));
        pantryItem.menge = U.fromBaseUnit(nextBase, pantryItem.einheit);
      }

      return {
        name: pantryItem ? pantryItem.name : ing.name,
        requestedText: U.formatQuantity(ing.menge, ing.einheit),
        deductedBase: deductedBase,
        shortageBase: shortageBase,
        family: family,
        deductedText: U.formatBaseQuantity(deductedBase, family),
        shortageText: shortageBase > U.EPSILON ? U.formatBaseQuantity(shortageBase, family) : null,
        inPantry: Boolean(pantryItem),
        sufficient: shortageBase <= U.EPSILON
      };
    });

    return { ok: true, errors: [], lines: lines };
  }

  function upsertShoppingShortage(state, params) {
    const {
      vorratId,
      name,
      family,
      shortageBase,
      weekKey,
      dayKey,
      slotKey,
      assignmentId,
      rezeptTitel
    } = params;

    const now = new Date().toISOString();
    let shopItem = findOpenShoppingItem(state, vorratId, name);

    if (shopItem) {
      shopItem.baseMenge = U.roundAmount(shopItem.baseMenge + shortageBase, 6);
      shopItem.einheit = U.chooseDisplayUnit(shopItem.baseMenge, family);
      shopItem.menge = U.fromBaseUnit(shopItem.baseMenge, shopItem.einheit);
      if (!shopItem.vorratId && vorratId) {
        shopItem.vorratId = vorratId;
      }
      shopItem.updatedAt = now;

      const existingSrc = (shopItem.sources || []).find(function (s) {
        return s.assignmentId === assignmentId;
      });
      if (existingSrc) {
        existingSrc.shortageBase = U.roundAmount(existingSrc.shortageBase + shortageBase, 6);
      } else {
        shopItem.sources = shopItem.sources || [];
        shopItem.sources.push({
          weekKey: weekKey,
          dayKey: dayKey,
          slotKey: slotKey,
          assignmentId: assignmentId,
          rezeptTitel: rezeptTitel,
          shortageBase: shortageBase
        });
      }
      return shopItem;
    }

    const displayUnit = U.chooseDisplayUnit(shortageBase, family);
    shopItem = {
      id: generateId('shop'),
      vorratId: vorratId || null,
      itemKey: vorratId ? 'id:' + vorratId : 'name:' + normalizeName(name),
      name: name,
      menge: U.fromBaseUnit(shortageBase, displayUnit),
      einheit: displayUnit,
      family: family,
      baseMenge: shortageBase,
      checked: false,
      addedToPantry: false,
      sources: [
        {
          weekKey: weekKey,
          dayKey: dayKey,
          slotKey: slotKey,
          assignmentId: assignmentId,
          rezeptTitel: rezeptTitel,
          shortageBase: shortageBase
        }
      ],
      createdAt: now,
      updatedAt: now
    };
    state.einkaufsliste.push(shopItem);
    return shopItem;
  }

  function applyRecipeDeductionInPlace(state, weekKey, dayKey, slotKey, recipe, entryType) {
    const resolvedType = entryType === 'ingredient' ? 'ingredient' : 'recipe';
    const assignmentId = generateId('slot');
    const ledger = [];

    recipe.zutaten.forEach(function (ing) {
      const pantryItem = findPantryItemForIngredient(state, ing.vorratId, ing.name);
      const conv = convertIngredientToPantryBase(ing.menge, ing.einheit, pantryItem);
      const neededBase = conv.base;
      const family = conv.family;
      const baseUnit = conv.baseUnit;

      let deductedBase = 0;
      let shortageBase = neededBase;
      let preferredUnit = ing.einheit;
      let resolvedName = ing.name;
      let resolvedVorratId = null;

      if (pantryItem) {
        resolvedVorratId = pantryItem.id;
        resolvedName = pantryItem.name;
        preferredUnit = pantryItem.einheit;

        const availBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
        deductedBase = Math.min(availBase, neededBase);
        shortageBase = U.roundAmount(neededBase - deductedBase, 6);
        const remainingBase = Math.max(0, U.roundAmount(availBase - deductedBase, 6));
        pantryItem.menge = U.fromBaseUnit(remainingBase, pantryItem.einheit);
      }

      let shoppingItemId = null;
      if (shortageBase > U.EPSILON) {
        const shopItem = upsertShoppingShortage(state, {
          vorratId: resolvedVorratId,
          name: resolvedName,
          family: family,
          shortageBase: shortageBase,
          weekKey: weekKey,
          dayKey: dayKey,
          slotKey: slotKey,
          assignmentId: assignmentId,
          rezeptTitel: recipe.titel
        });
        shoppingItemId = shopItem.id;
      }

      ledger.push({
        vorratId: resolvedVorratId,
        itemKey: resolvedVorratId ? 'id:' + resolvedVorratId : 'name:' + normalizeName(resolvedName),
        name: resolvedName,
        family: family,
        baseUnit: baseUnit,
        preferredUnit: preferredUnit,
        requestedBase: neededBase,
        deductedBase: deductedBase,
        shortageBase: shortageBase,
        shoppingItemId: shoppingItemId
      });
    });

    const week = ensureWeekExists(state, weekKey);
    const assignment = {
      id: assignmentId,
      entryType: resolvedType,
      rezeptId: resolvedType === 'recipe' ? recipe.id : null,
      rezeptTitel: recipe.titel,
      assignedAt: new Date().toISOString(),
      zutatenSnapshot: recipe.zutaten.map(function (z) {
        const snap = {
          vorratId: z.vorratId || null,
          name: z.name,
          menge: z.menge,
          einheit: z.einheit
        };
        if (hasAnyNutrition(z.naehrwerte)) {
          snap.naehrwerte = normalizeNutrition(z.naehrwerte);
        }
        return snap;
      }),
      ledger: ledger
    };

    week.slots[dayKey][slotKey] = assignment;
    return assignment;
  }

  function rebalanceOpenShortagesFromReturnedStock(state, pantryItem, returnedBase) {
    if (!pantryItem || returnedBase <= U.EPSILON) return;
    reconcileOpenShortagesForPantryItem(state, pantryItem, returnedBase);
  }

  function rollbackSlotInPlace(state, weekKey, dayKey, slotKey) {
    const canonical = D.getWeekKey(weekKey);
    const week = state.wochenplaene[canonical];
    if (!week || !week.slots || !week.slots[dayKey] || !week.slots[dayKey][slotKey]) {
      return { removed: null, restoredCount: 0, shoppingReducedCount: 0 };
    }

    const assignment = week.slots[dayKey][slotKey];
    const ledger = Array.isArray(assignment.ledger) ? assignment.ledger : [];
    let restoredCount = 0;
    let shoppingReducedCount = 0;

    // 1. Slot leeren, damit Rebalancing ihn nicht als anderen offenen Slot sieht
    week.slots[dayKey][slotKey] = null;

    // 2. Zuerst durch diesen Slot entstandene/erhöhte Fehlmengen auf der Einkaufsliste reduzieren/entfernen
    ledger.forEach(function (entry) {
      if (entry.shortageBase > U.EPSILON) {
        let shopItem = findShoppingItemById(state, entry.shoppingItemId);
        if (!shopItem || shopItem.checked) {
          const fallback = findOpenShoppingItem(state, entry.vorratId, entry.name);
          if (fallback && fallback.family === entry.family) {
            shopItem = fallback;
          } else {
            shopItem = null;
          }
        }

        if (shopItem && !shopItem.checked) {
          const reduceBy = Math.min(shopItem.baseMenge, entry.shortageBase);
          shopItem.baseMenge = Math.max(0, U.roundAmount(shopItem.baseMenge - reduceBy, 6));
          if (reduceBy > U.EPSILON) {
            shoppingReducedCount++;
          }

          if (Array.isArray(shopItem.sources)) {
            shopItem.sources = shopItem.sources
              .map(function (src) {
                if (src.assignmentId === assignment.id) {
                  const nextShortage = Math.max(0, U.roundAmount(src.shortageBase - reduceBy, 6));
                  return Object.assign({}, src, { shortageBase: nextShortage });
                }
                return src;
              })
              .filter(function (src) {
                return src.shortageBase > U.EPSILON;
              });
          }

          if (shopItem.baseMenge <= U.EPSILON) {
            state.einkaufsliste = state.einkaufsliste.filter(function (item) {
              return item.id !== shopItem.id;
            });
          } else {
            shopItem.einheit = U.chooseDisplayUnit(shopItem.baseMenge, shopItem.family);
            shopItem.menge = U.fromBaseUnit(shopItem.baseMenge, shopItem.einheit);
            shopItem.updatedAt = new Date().toISOString();
          }
        }
      }
    });

    // 3. Verbleibende (abgezogene) Mengen wieder auf den Vorrat addieren
    ledger.forEach(function (entry) {
      if (entry.deductedBase > U.EPSILON) {
        let pantryItem = findPantryItemForIngredient(state, entry.vorratId, entry.name);
        if (pantryItem && U.getUnitFamily(pantryItem.einheit) === entry.family) {
          const currentBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
          const nextBase = U.roundAmount(currentBase + entry.deductedBase, 6);
          pantryItem.menge = U.fromBaseUnit(nextBase, pantryItem.einheit);
          restoredCount++;
          rebalanceOpenShortagesFromReturnedStock(state, pantryItem, entry.deductedBase);
        } else if (!pantryItem) {
          // Vorrat wurde zwischenzeitlich gelöscht -> sauber mit ursprünglicher Einheit wiederherstellen
          const restoreUnit = U.isValidUnit(entry.preferredUnit)
            ? entry.preferredUnit
            : U.chooseDisplayUnit(entry.deductedBase, entry.family);
          pantryItem = {
            id: entry.vorratId || generateId('vorrat'),
            name: entry.name,
            menge: U.fromBaseUnit(entry.deductedBase, restoreUnit),
            einheit: restoreUnit,
            einkaufsEinheit: restoreUnit,
            naehrwerte: createEmptyNutrition()
          };
          state.vorraete.push(pantryItem);
          restoredCount++;
          rebalanceOpenShortagesFromReturnedStock(state, pantryItem, entry.deductedBase);
        }
      }
    });

    return {
      removed: assignment,
      restoredCount: restoredCount,
      shoppingReducedCount: shoppingReducedCount
    };
  }

  function buildVirtualIngredientRecipe(state, ingredientInput) {
    const name = cleanName(ingredientInput && ingredientInput.name);
    const menge = U.parseQuantityInput(ingredientInput && ingredientInput.menge);
    const einheit = ingredientInput && ingredientInput.einheit;

    if (!name) {
      return { ok: false, errors: ['Bitte gib den Namen der Zutat ein.'] };
    }
    if (!Number.isFinite(menge) || menge <= 0) {
      return { ok: false, errors: ['Die Menge muss größer als 0 sein.'] };
    }
    if (!U.isValidUnit(einheit)) {
      return { ok: false, errors: ['Ungültige Einheit. Erlaubt sind nur: g, kg, ml, l, Stück, Dosen.'] };
    }

    const pantryItem = findPantryItemForIngredient(state, ingredientInput.vorratId, name);
    const resolvedName = pantryItem ? pantryItem.name : name;
    const normalizedMenge = U.roundAmount(menge, 6);

    return {
      ok: true,
      virtualRecipe: {
        id: null,
        titel: resolvedName + ' (' + U.formatQuantity(normalizedMenge, einheit) + ')',
        zutaten: [
          {
            vorratId: pantryItem ? pantryItem.id : null,
            name: resolvedName,
            menge: normalizedMenge,
            einheit: einheit
          }
        ]
      }
    };
  }

  function simulateDirectIngredientImpact(state, ingredientInput) {
    const built = buildVirtualIngredientRecipe(state, ingredientInput);
    if (!built.ok) {
      return { ok: false, errors: built.errors, lines: [] };
    }
    const virtualRecipe = built.virtualRecipe;
    const validation = validateRecipeForPlanning(state, virtualRecipe);
    if (!validation.ok) {
      return { ok: false, errors: validation.errors, lines: [] };
    }

    const ing = virtualRecipe.zutaten[0];
    const pantryItem = findPantryItemForIngredient(state, ing.vorratId, ing.name);
    const conv = convertIngredientToPantryBase(ing.menge, ing.einheit, pantryItem);
    const neededBase = conv.base;
    const family = conv.family;
    const availBase = pantryItem ? U.toBaseUnit(pantryItem.menge, pantryItem.einheit) : 0;
    const deductedBase = Math.min(availBase, neededBase);
    const shortageBase = U.roundAmount(neededBase - deductedBase, 6);

    return {
      ok: true,
      errors: [],
      lines: [
        {
          name: pantryItem ? pantryItem.name : ing.name,
          requestedText: U.formatQuantity(ing.menge, ing.einheit),
          deductedBase: deductedBase,
          shortageBase: shortageBase,
          family: family,
          deductedText: U.formatBaseQuantity(deductedBase, family),
          shortageText: shortageBase > U.EPSILON ? U.formatBaseQuantity(shortageBase, family) : null,
          inPantry: Boolean(pantryItem),
          sufficient: shortageBase <= U.EPSILON
        }
      ]
    };
  }

  function assignOrReplaceSlot(state, weekKey, dayKey, slotKey, recipeId) {
    if (C.DAY_KEYS.indexOf(dayKey) === -1) {
      return { ok: false, errors: ['Ungültiger Wochentag.'] };
    }
    if (C.SLOT_KEYS.indexOf(slotKey) === -1) {
      return { ok: false, errors: ['Ungültiger Mahlzeiten-Slot.'] };
    }

    const recipe = state.rezepte.find(function (r) { return r.id === recipeId; });
    if (!recipe) {
      return { ok: false, errors: ['Ausgewähltes Rezept wurde nicht gefunden.'] };
    }

    const canonicalWeek = D.getWeekKey(weekKey);
    const next = cloneState(state);
    const week = ensureWeekExists(next, canonicalWeek);
    const hadPrevious = Boolean(week.slots[dayKey][slotKey]);

    // Bei Austausch: zuerst Rollback des alten Eintrags auf dem Klon
    let rollbackInfo = null;
    if (hadPrevious) {
      rollbackInfo = rollbackSlotInPlace(next, canonicalWeek, dayKey, slotKey);
    }

    // Validierung des neuen Rezepts (atomar – bei Fehler bleibt Originalzustand unverändert!)
    const validation = validateRecipeForPlanning(next, recipe);
    if (!validation.ok) {
      return { ok: false, errors: validation.errors };
    }

    // Danach Mengenabzug des neuen Rezepts
    const assignment = applyRecipeDeductionInPlace(next, canonicalWeek, dayKey, slotKey, recipe, 'recipe');

    const shortageItems = assignment.ledger.filter(function (l) {
      return l.shortageBase > U.EPSILON;
    });

    return {
      ok: true,
      state: next,
      assignment: assignment,
      replaced: hadPrevious,
      rollbackInfo: rollbackInfo,
      shortageCount: shortageItems.length
    };
  }

  function assignOrReplaceSlotWithIngredient(state, weekKey, dayKey, slotKey, ingredientInput) {
    if (C.DAY_KEYS.indexOf(dayKey) === -1) {
      return { ok: false, errors: ['Ungültiger Wochentag.'] };
    }
    if (C.SLOT_KEYS.indexOf(slotKey) === -1) {
      return { ok: false, errors: ['Ungültiger Mahlzeiten-Slot.'] };
    }

    const canonicalWeek = D.getWeekKey(weekKey);
    const next = cloneState(state);
    const week = ensureWeekExists(next, canonicalWeek);
    const hadPrevious = Boolean(week.slots[dayKey][slotKey]);

    // Bei Austausch: zuerst Rollback des alten Eintrags auf dem Klon
    let rollbackInfo = null;
    if (hadPrevious) {
      rollbackInfo = rollbackSlotInPlace(next, canonicalWeek, dayKey, slotKey);
    }

    const built = buildVirtualIngredientRecipe(next, ingredientInput);
    if (!built.ok) {
      return { ok: false, errors: built.errors };
    }

    const validation = validateRecipeForPlanning(next, built.virtualRecipe);
    if (!validation.ok) {
      return { ok: false, errors: validation.errors };
    }

    const assignment = applyRecipeDeductionInPlace(
      next,
      canonicalWeek,
      dayKey,
      slotKey,
      built.virtualRecipe,
      'ingredient'
    );

    const shortageItems = assignment.ledger.filter(function (l) {
      return l.shortageBase > U.EPSILON;
    });

    return {
      ok: true,
      state: next,
      assignment: assignment,
      replaced: hadPrevious,
      rollbackInfo: rollbackInfo,
      shortageCount: shortageItems.length
    };
  }

  function removeSlotRecipe(state, weekKey, dayKey, slotKey) {
    if (C.DAY_KEYS.indexOf(dayKey) === -1 || C.SLOT_KEYS.indexOf(slotKey) === -1) {
      return { ok: false, error: 'Ungültiger Tag oder Slot.' };
    }

    const canonicalWeek = D.getWeekKey(weekKey);
    const next = cloneState(state);
    const week = next.wochenplaene[canonicalWeek];
    if (!week || !week.slots || !week.slots[dayKey] || !week.slots[dayKey][slotKey]) {
      return { ok: false, error: 'Dieser Slot ist bereits leer.' };
    }

    const rollbackInfo = rollbackSlotInPlace(next, canonicalWeek, dayKey, slotKey);
    return {
      ok: true,
      state: next,
      removed: rollbackInfo.removed,
      restoredCount: rollbackInfo.restoredCount,
      shoppingReducedCount: rollbackInfo.shoppingReducedCount
    };
  }

  // =========================================================================
  // 4.5 Einkaufsliste (Abhaken, Einkauf in Vorrat übernehmen, Bereinigen)
  // =========================================================================

  function toggleShoppingItemChecked(state, itemId) {
    const next = cloneState(state);
    const item = findShoppingItemById(next, itemId);
    if (!item) {
      return { ok: false, error: 'Einkaufslisteneintrag nicht gefunden.' };
    }
    item.checked = !item.checked;
    item.updatedAt = new Date().toISOString();
    return { ok: true, state: next, item: item };
  }

  function purchaseShoppingItemToPantry(state, itemId) {
    const next = cloneState(state);
    const item = findShoppingItemById(next, itemId);
    if (!item) {
      return { ok: false, error: 'Einkaufslisteneintrag nicht gefunden.' };
    }
    if (item.addedToPantry) {
      return { ok: false, error: 'Dieser Einkauf wurde bereits in den Vorrat übernommen.' };
    }

    const family = U.getUnitFamily(item.einheit);
    const addBase = Number.isFinite(item.baseMenge)
      ? item.baseMenge
      : U.toBaseUnit(item.menge, item.einheit);

    let pantryItem = findPantryItemForIngredient(next, item.vorratId, item.name);
    let createdPantry = false;

    if (pantryItem) {
      if (!U.areUnitsCompatible(pantryItem.einheit, item.einheit)) {
        return {
          ok: false,
          error:
            'Inkompatible Einheit: Vorrat „' +
            pantryItem.name +
            '“ verwendet ' +
            pantryItem.einheit +
            ', Einkaufsliste verwendet ' +
            item.einheit +
            '.'
        };
      }
      const currBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
      const nextBase = U.roundAmount(currBase + addBase, 6);
      pantryItem.menge = U.fromBaseUnit(nextBase, pantryItem.einheit);
    } else {
      const unit = U.chooseDisplayUnit(addBase, family);
      pantryItem = {
        id: item.vorratId || generateId('vorrat'),
        name: item.name,
        menge: U.fromBaseUnit(addBase, unit),
        einheit: unit,
        einkaufsEinheit: unit,
        naehrwerte: createEmptyNutrition()
      };
      next.vorraete.push(pantryItem);
      createdPantry = true;
    }

    item.vorratId = pantryItem.id;
    item.checked = true;
    item.addedToPantry = true;
    item.updatedAt = new Date().toISOString();

    return {
      ok: true,
      state: next,
      item: item,
      pantryItem: pantryItem,
      createdPantry: createdPantry,
      addedText: U.formatQuantity(item.menge, item.einheit)
    };
  }

  function removeShoppingItem(state, itemId) {
    const next = cloneState(state);
    const idx = next.einkaufsliste.findIndex(function (e) { return e.id === itemId; });
    if (idx === -1) {
      return { ok: false, error: 'Einkaufslisteneintrag nicht gefunden.' };
    }
    const removed = next.einkaufsliste.splice(idx, 1)[0];
    return { ok: true, state: next, removed: removed };
  }

  function clearCheckedShoppingItems(state) {
    const next = cloneState(state);
    const before = next.einkaufsliste.length;
    next.einkaufsliste = next.einkaufsliste.filter(function (e) { return !e.checked; });
    return { ok: true, state: next, removedCount: before - next.einkaufsliste.length };
  }

  function clearAllShoppingItems(state) {
    const next = cloneState(state);
    const count = next.einkaufsliste.length;
    next.einkaufsliste = [];
    return { ok: true, state: next, removedCount: count };
  }

  // =========================================================================
  // 4.6 JSON-Export & JSON-Import (inkl. strenger Validierung)
  // =========================================================================

  function buildExportPayload(state) {
    return {
      schemaVersion: C.SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      vorraete: cloneState(state.vorraete || []),
      rezepte: cloneState(state.rezepte || []),
      wochenplaene: cloneState(state.wochenplaene || {}),
      einkaufsliste: cloneState(state.einkaufsliste || []),
      ziele: normalizeGoals(state.ziele)
    };
  }

  function validateAndParseImport(rawData) {
    const errors = [];
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
      return { ok: false, errors: ['Die JSON-Datei enthält kein gültiges Datenobjekt.'] };
    }

    if (rawData.schemaVersion !== C.SCHEMA_VERSION) {
      return {
        ok: false,
        errors: [
          'Nicht unterstützte schemaVersion: ' +
            String(rawData.schemaVersion) +
            ' (erwartet: ' +
            C.SCHEMA_VERSION +
            ').'
        ]
      };
    }

    if (!Array.isArray(rawData.vorraete)) {
      errors.push('Feld „vorraete“ fehlt oder ist keine Liste.');
    }
    if (!Array.isArray(rawData.rezepte)) {
      errors.push('Feld „rezepte“ fehlt oder ist keine Liste.');
    }
    if (!rawData.wochenplaene || typeof rawData.wochenplaene !== 'object' || Array.isArray(rawData.wochenplaene)) {
      errors.push('Feld „wochenplaene“ fehlt oder ist kein Objekt.');
    }
    if (!Array.isArray(rawData.einkaufsliste)) {
      errors.push('Feld „einkaufsliste“ fehlt oder ist keine Liste.');
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors };
    }

    // 1. Vorräte prüfen
    const cleanVorraete = [];
    const seenPantryIds = new Set();
    rawData.vorraete.forEach(function (v, idx) {
      if (!v || typeof v !== 'object') {
        errors.push('Vorrat #' + (idx + 1) + ': ungültiges Objekt.');
        return;
      }
      const id = typeof v.id === 'string' && v.id.trim() ? v.id.trim() : generateId('vorrat');
      if (seenPantryIds.has(id)) {
        errors.push('Vorrat #' + (idx + 1) + ': doppelte ID „' + id + '“.');
        return;
      }
      seenPantryIds.add(id);

      const name = cleanName(v.name);
      const menge = Number(v.menge);
      if (!name) {
        errors.push('Vorrat #' + (idx + 1) + ': Name fehlt.');
        return;
      }
      if (!Number.isFinite(menge) || menge < 0) {
        errors.push('Vorrat „' + name + '“: Menge muss eine Zahl >= 0 sein.');
        return;
      }
      if (!U.isValidUnit(v.einheit)) {
        errors.push('Vorrat „' + name + '“: unerlaubte Einheit „' + String(v.einheit) + '“.');
        return;
      }
      const einkaufsEinheit =
        U.isValidUnit(v.einkaufsEinheit) && U.areUnitsCompatible(v.einkaufsEinheit, v.einheit)
          ? v.einkaufsEinheit
          : v.einheit;
      const sizeParsed = normalizeUnitSize(v.einheitsGroesse, v.einheit);
      cleanVorraete.push({
        id: id,
        name: name,
        menge: U.roundAmount(menge, 6),
        einheit: v.einheit,
        einkaufsEinheit: einkaufsEinheit,
        einheitsGroesse: sizeParsed.ok ? sizeParsed.value : null,
        naehrwerte: normalizeNutrition(v.naehrwerte)
      });
    });

    // 2. Rezepte prüfen
    const cleanRezepte = [];
    rawData.rezepte.forEach(function (r, idx) {
      if (!r || typeof r !== 'object') {
        errors.push('Rezept #' + (idx + 1) + ': ungültiges Objekt.');
        return;
      }
      const titel = cleanName(r.titel);
      if (!titel) {
        errors.push('Rezept #' + (idx + 1) + ': Titel fehlt.');
        return;
      }
      if (!Array.isArray(r.zutaten)) {
        errors.push('Rezept „' + titel + '“: Zutatenliste fehlt.');
        return;
      }
      const cleanZutaten = [];
      r.zutaten.forEach(function (z, zIdx) {
        if (!z || typeof z !== 'object') {
          errors.push('Rezept „' + titel + '“, Zutat #' + (zIdx + 1) + ': ungültig.');
          return;
        }
        const zName = cleanName(z.name);
        const zMenge = Number(z.menge);
        if (!zName || !Number.isFinite(zMenge) || zMenge <= 0) {
          errors.push('Rezept „' + titel + '“, Zutat #' + (zIdx + 1) + ': ungültiger Name oder Menge.');
          return;
        }
        if (!U.isValidUnit(z.einheit)) {
          errors.push('Rezept „' + titel + '“, Zutat „' + zName + '“: unerlaubte Einheit „' + String(z.einheit) + '“.');
          return;
        }
        const cleanIng = {
          id: typeof z.id === 'string' && z.id ? z.id : generateId('zut'),
          vorratId: typeof z.vorratId === 'string' && z.vorratId ? z.vorratId : null,
          name: zName,
          menge: U.roundAmount(zMenge, 6),
          einheit: z.einheit
        };
        if (hasAnyNutrition(z.naehrwerte)) {
          cleanIng.naehrwerte = normalizeNutrition(z.naehrwerte);
        }
        cleanZutaten.push(cleanIng);
      });

      cleanRezepte.push({
        id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : generateId('rezept'),
        titel: titel,
        beschreibung: typeof r.beschreibung === 'string' ? r.beschreibung : '',
        zutaten: cleanZutaten
      });
    });

    // 3. Wochenpläne prüfen (strikte 7 Tage & 5 feste Slots)
    const cleanWochenplaene = {};
    Object.keys(rawData.wochenplaene).forEach(function (weekKey) {
      if (!D.parseIsoDate(weekKey)) {
        errors.push('Wochenplan „' + weekKey + '“: ungültiges Startdatum.');
        return;
      }
      const canonicalKey = D.getWeekKey(weekKey);
      const rawWeek = rawData.wochenplaene[weekKey];
      if (!rawWeek || typeof rawWeek !== 'object' || !rawWeek.slots || typeof rawWeek.slots !== 'object') {
        errors.push('Wochenplan „' + weekKey + '“: ungültige Struktur.');
        return;
      }

      const rawDayKeys = Object.keys(rawWeek.slots);
      rawDayKeys.forEach(function (dk) {
        if (C.DAY_KEYS.indexOf(dk) === -1) {
          errors.push('Wochenplan „' + weekKey + '“: ungültiger Tag „' + dk + '“.');
        }
      });

      const weekObj = createEmptyWeek(canonicalKey);
      C.DAY_KEYS.forEach(function (dayKey) {
        const rawDay = rawWeek.slots[dayKey];
        if (!rawDay || typeof rawDay !== 'object') return;

        Object.keys(rawDay).forEach(function (sk) {
          if (C.SLOT_KEYS.indexOf(sk) === -1) {
            errors.push(
              'Wochenplan „' + weekKey + '“ (' + dayKey + '): ungültiger Slot „' + sk + '“. Nur die 5 festen Slots sind erlaubt.'
            );
          }
        });

        C.SLOT_KEYS.forEach(function (slotKey) {
          const cell = rawDay[slotKey];
          if (cell === null || typeof cell === 'undefined') {
            weekObj.slots[dayKey][slotKey] = null;
            return;
          }
          if (typeof cell !== 'object' || typeof cell.rezeptTitel !== 'string') {
            errors.push('Wochenplan „' + weekKey + '“ (' + dayKey + '/' + slotKey + '): ungültiger Slot-Eintrag.');
            return;
          }
          weekObj.slots[dayKey][slotKey] = {
            id: typeof cell.id === 'string' && cell.id ? cell.id : generateId('slot'),
            entryType: cell.entryType === 'ingredient' ? 'ingredient' : 'recipe',
            rezeptId: typeof cell.rezeptId === 'string' ? cell.rezeptId : null,
            rezeptTitel: cleanName(cell.rezeptTitel) || 'Rezept',
            assignedAt: typeof cell.assignedAt === 'string' ? cell.assignedAt : new Date().toISOString(),
            zutatenSnapshot: Array.isArray(cell.zutatenSnapshot) ? cell.zutatenSnapshot : [],
            ledger: Array.isArray(cell.ledger) ? cell.ledger : []
          };
        });
      });

      cleanWochenplaene[canonicalKey] = weekObj;
    });

    // 4. Einkaufsliste prüfen
    const cleanEinkaufsliste = [];
    rawData.einkaufsliste.forEach(function (e, idx) {
      if (!e || typeof e !== 'object') {
        errors.push('Einkaufsliste #' + (idx + 1) + ': ungültiges Objekt.');
        return;
      }
      const eName = cleanName(e.name);
      const eMenge = Number(e.menge);
      if (!eName || !Number.isFinite(eMenge) || eMenge < 0) {
        errors.push('Einkaufsliste #' + (idx + 1) + ': ungültiger Name oder Menge.');
        return;
      }
      if (!U.isValidUnit(e.einheit)) {
        errors.push('Einkaufsliste „' + eName + '“: unerlaubte Einheit „' + String(e.einheit) + '“.');
        return;
      }
      const family = U.getUnitFamily(e.einheit);
      const baseMenge = Number.isFinite(Number(e.baseMenge))
        ? U.roundAmount(Number(e.baseMenge), 6)
        : U.toBaseUnit(eMenge, e.einheit);

      cleanEinkaufsliste.push({
        id: typeof e.id === 'string' && e.id ? e.id : generateId('shop'),
        vorratId: typeof e.vorratId === 'string' && e.vorratId ? e.vorratId : null,
        itemKey: typeof e.itemKey === 'string' && e.itemKey ? e.itemKey : 'name:' + normalizeName(eName),
        name: eName,
        menge: U.roundAmount(eMenge, 6),
        einheit: e.einheit,
        family: family,
        baseMenge: baseMenge,
        checked: Boolean(e.checked),
        addedToPantry: Boolean(e.addedToPantry),
        sources: Array.isArray(e.sources) ? e.sources : [],
        createdAt: typeof e.createdAt === 'string' ? e.createdAt : new Date().toISOString(),
        updatedAt: typeof e.updatedAt === 'string' ? e.updatedAt : new Date().toISOString()
      });
    });

    if (errors.length > 0) {
      return { ok: false, errors: errors };
    }

    const parsedState = {
      schemaVersion: C.SCHEMA_VERSION,
      vorraete: cleanVorraete,
      rezepte: cleanRezepte,
      wochenplaene: cleanWochenplaene,
      einkaufsliste: cleanEinkaufsliste,
      ziele: normalizeGoals(rawData.ziele)
    };

    const plannedWeeksCount = Object.keys(cleanWochenplaene).filter(function (wk) {
      return countPlannedSlotsInWeek(cleanWochenplaene[wk]) > 0;
    }).length;

    return {
      ok: true,
      state: parsedState,
      meta: {
        schemaVersion: rawData.schemaVersion,
        exportedAt: typeof rawData.exportedAt === 'string' ? rawData.exportedAt : null,
        vorraeteCount: cleanVorraete.length,
        rezepteCount: cleanRezepte.length,
        wochenCount: Object.keys(cleanWochenplaene).length,
        plannedWeeksCount: plannedWeeksCount,
        einkaufslisteCount: cleanEinkaufsliste.length
      }
    };
  }

  function countPlannedSlotsInWeek(week) {
    if (!week || !week.slots) return 0;
    let count = 0;
    C.DAY_KEYS.forEach(function (dk) {
      const day = week.slots[dk];
      if (!day) return;
      C.SLOT_KEYS.forEach(function (sk) {
        if (day[sk]) count++;
      });
    });
    return count;
  }

  function getHistoryWeekKeys(state, activeWeekKey) {
    const set = new Set(Object.keys(state.wochenplaene || {}));
    set.add(D.getCurrentWeekKey());
    if (activeWeekKey) {
      set.add(D.getWeekKey(activeWeekKey));
    }
    return Array.from(set).sort(function (a, b) {
      return b.localeCompare(a); // Neueste zuerst
    });
  }

  global.App = global.App || {};
  global.App.Domain = Object.freeze({
    generateId: generateId,
    normalizeName: normalizeName,
    cleanName: cleanName,
    cloneState: cloneState,
    createInitialState: createInitialState,
    createEmptyWeek: createEmptyWeek,
    ensureWeekExists: ensureWeekExists,
    findPantryItemById: findPantryItemById,
    findPantryItemByName: findPantryItemByName,
    findPantryItemForIngredient: findPantryItemForIngredient,
    getPantryPurchaseUnit: getPantryPurchaseUnit,
    isDiscreteUnit: isDiscreteUnit,
    hasValidUnitSize: hasValidUnitSize,
    isIngredientCompatibleWithPantry: isIngredientCompatibleWithPantry,
    convertIngredientToPantryBase: convertIngredientToPantryBase,
    createEmptyNutrition: createEmptyNutrition,
    normalizeNutrition: normalizeNutrition,
    hasAnyNutrition: hasAnyNutrition,
    getNutritionBasisLabel: getNutritionBasisLabel,
    calculateIngredientsNutrition: calculateIngredientsNutrition,
    calculateRecipeNutrition: calculateRecipeNutrition,
    normalizeGoals: normalizeGoals,
    updateNutritionGoals: updateNutritionGoals,
    toggleCaloriesOnlyEvaluation: toggleCaloriesOnlyEvaluation,
    calculateDayNutrition: calculateDayNutrition,
    evaluatePeriodGoals: evaluatePeriodGoals,
    getSlotOpenShortageCount: getSlotOpenShortageCount,
    addPantryItem: addPantryItem,
    updatePantryItem: updatePantryItem,
    adjustPantryQuantity: adjustPantryQuantity,
    updatePantryNutritionField: updatePantryNutritionField,
    deletePantryItem: deletePantryItem,
    validateRecipeIngredients: validateRecipeIngredients,
    saveRecipe: saveRecipe,
    deleteRecipe: deleteRecipe,
    validateRecipeForPlanning: validateRecipeForPlanning,
    simulateRecipeImpact: simulateRecipeImpact,
    simulateDirectIngredientImpact: simulateDirectIngredientImpact,
    assignOrReplaceSlot: assignOrReplaceSlot,
    assignOrReplaceSlotWithIngredient: assignOrReplaceSlotWithIngredient,
    removeSlotRecipe: removeSlotRecipe,
    toggleShoppingItemChecked: toggleShoppingItemChecked,
    purchaseShoppingItemToPantry: purchaseShoppingItemToPantry,
    removeShoppingItem: removeShoppingItem,
    clearCheckedShoppingItems: clearCheckedShoppingItems,
    clearAllShoppingItems: clearAllShoppingItems,
    buildExportPayload: buildExportPayload,
    validateAndParseImport: validateAndParseImport,
    countPlannedSlotsInWeek: countPlannedSlotsInWeek,
    getHistoryWeekKeys: getHistoryWeekKeys
  });
})(window);
