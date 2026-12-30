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

  function createInitialState() {
    return {
      schemaVersion: C.SCHEMA_VERSION,
      vorraete: [],
      rezepte: [],
      wochenplaene: {},
      einkaufsliste: []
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

  // =========================================================================
  // 4.1 Vorratsdatenbank (CRUD + schnelles Anpassen)
  // =========================================================================

  function validatePantryUnitChange(state, existingItem, newUnit) {
    if (U.areUnitsCompatible(existingItem.einheit, newUnit)) {
      return [];
    }
    const conflicts = [];
    const normName = normalizeName(existingItem.name);

    state.rezepte.forEach(function (rezept) {
      (rezept.zutaten || []).forEach(function (z) {
        const matches =
          (z.vorratId && z.vorratId === existingItem.id) ||
          normalizeName(z.name) === normName;
        if (matches && !U.areUnitsCompatible(z.einheit, newUnit)) {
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
    const recipeConflicts = [];
    next.rezepte.forEach(function (r) {
      (r.zutaten || []).forEach(function (z) {
        if (normalizeName(z.name) === norm && !U.areUnitsCompatible(z.einheit, einheit)) {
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
      einheit: einheit
    };
    next.vorraete.push(newItem);

    // Verknüpfe passende, bisher unverknüpfte Rezeptzutaten gleicher Einheitenfamilie
    next.rezepte.forEach(function (r) {
      (r.zutaten || []).forEach(function (z) {
        if (!z.vorratId && normalizeName(z.name) === norm && U.areUnitsCompatible(z.einheit, einheit)) {
          z.vorratId = newItem.id;
        }
      });
    });

    return {
      ok: true,
      state: next,
      item: newItem,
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

    const conflicts = validatePantryUnitChange(next, item, einheit);
    if (conflicts.length > 0) {
      return {
        ok: false,
        error:
          'Die Einheit kann nicht auf „' +
          einheit +
          '“ (' +
          U.getFamilyLabel(U.getUnitFamily(einheit)) +
          ') geändert werden, da inkompatible Verwendungen bestehen: ' +
          conflicts.join('; ') +
          '.'
      };
    }

    const oldName = item.name;
    item.name = name;
    item.menge = U.roundAmount(menge, 6);
    item.einheit = einheit;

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

    return { ok: true, state: next, item: item };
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

    const unitToUse = deltaUnit || item.einheit;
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

    return { ok: true, state: next, item: item };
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
      if (pantryItem && !U.areUnitsCompatible(einheit, pantryItem.einheit)) {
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
            ') gespeichert. Gewicht (g/kg), Volumen (ml/l), Stück und Dosen sind untereinander nicht kompatibel.'
        );
        return;
      }

      const foodKey = pantryItem ? 'id:' + pantryItem.id : 'name:' + normalizeName(name);
      const family = U.getUnitFamily(einheit);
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

      normalizedIngredients.push({
        id: raw.id || generateId('zut'),
        vorratId: pantryItem ? pantryItem.id : null,
        name: pantryItem ? pantryItem.name : name,
        menge: U.roundAmount(menge, 6),
        einheit: einheit
      });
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
    if (input.id) {
      const existing = next.rezepte.find(function (r) { return r.id === input.id; });
      if (!existing) {
        return { ok: false, errors: ['Rezept wurde nicht gefunden.'] };
      }
      existing.titel = titel;
      existing.beschreibung = beschreibung;
      existing.zutaten = validation.zutaten;
      return { ok: true, state: next, recipe: existing, isNew: false };
    }

    const newRecipe = {
      id: generateId('rezept'),
      titel: titel,
      beschreibung: beschreibung,
      zutaten: validation.zutaten
    };
    next.rezepte.push(newRecipe);
    return { ok: true, state: next, recipe: newRecipe, isNew: true };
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
      if (pantryItem && !U.areUnitsCompatible(ing.einheit, pantryItem.einheit)) {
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

      const openShopItem = findOpenShoppingItem(state, pantryItem ? pantryItem.id : ing.vorratId, ing.name);
      if (openShopItem && !U.areUnitsCompatible(ing.einheit, openShopItem.einheit)) {
        errors.push(
          'Inkompatible Einheit bei „' +
            ing.name +
            '“: Offener Einkaufslisteneintrag verwendet ' +
            openShopItem.einheit +
            ', Rezept verwendet ' +
            ing.einheit +
            '.'
        );
      }

      const foodKey = pantryItem ? 'id:' + pantryItem.id : 'name:' + normalizeName(ing.name);
      const family = U.getUnitFamily(ing.einheit);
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
      const neededBase = U.toBaseUnit(ing.menge, ing.einheit);
      const family = U.getUnitFamily(ing.einheit);
      const pantryItem = findPantryItemForIngredient(tempState, ing.vorratId, ing.name);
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
      const neededBase = U.toBaseUnit(ing.menge, ing.einheit);
      const family = U.getUnitFamily(ing.einheit);
      const baseUnit = U.getUnitMeta(ing.einheit).baseUnit;
      const pantryItem = findPantryItemForIngredient(state, ing.vorratId, ing.name);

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
        return {
          vorratId: z.vorratId || null,
          name: z.name,
          menge: z.menge,
          einheit: z.einheit
        };
      }),
      ledger: ledger
    };

    week.slots[dayKey][slotKey] = assignment;
    return assignment;
  }

  function rebalanceOpenShortagesFromReturnedStock(state, pantryItem, returnedBase) {
    if (!pantryItem || returnedBase <= U.EPSILON) return;

    const family = U.getUnitFamily(pantryItem.einheit);
    let availableToTransfer = returnedBase;

    const shopItem = findOpenShoppingItem(state, pantryItem.id, pantryItem.name);
    if (!shopItem || shopItem.family !== family || shopItem.baseMenge <= U.EPSILON) {
      return;
    }

    const sources = Array.isArray(shopItem.sources) ? shopItem.sources : [];
    for (let i = 0; i < sources.length && availableToTransfer > U.EPSILON; i++) {
      const src = sources[i];
      if (!src || src.shortageBase <= U.EPSILON) continue;

      const week = state.wochenplaene[src.weekKey];
      const otherAssignment =
        week && week.slots && week.slots[src.dayKey] ? week.slots[src.dayKey][src.slotKey] : null;
      if (!otherAssignment || otherAssignment.id !== src.assignmentId || !Array.isArray(otherAssignment.ledger)) {
        continue;
      }

      // Finde passende Ledger-Einträge dieses anderen Slots, die noch shortageBase > 0 haben
      for (let j = 0; j < otherAssignment.ledger.length && availableToTransfer > U.EPSILON && src.shortageBase > U.EPSILON; j++) {
        const entry = otherAssignment.ledger[j];
        const matchesItem =
          entry.family === family &&
          ((entry.vorratId && entry.vorratId === pantryItem.id) ||
            normalizeName(entry.name) === normalizeName(pantryItem.name));

        if (!matchesItem || entry.shortageBase <= U.EPSILON) continue;

        const transfer = Math.min(availableToTransfer, src.shortageBase, entry.shortageBase, shopItem.baseMenge);
        if (transfer <= U.EPSILON) continue;

        // 1. Vom Vorrat wieder abziehen (wird nun von diesem anderen Slot belegt)
        const currentPantryBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
        const nextPantryBase = Math.max(0, U.roundAmount(currentPantryBase - transfer, 6));
        pantryItem.menge = U.fromBaseUnit(nextPantryBase, pantryItem.einheit);

        // 2. Einkaufsliste reduzieren
        shopItem.baseMenge = Math.max(0, U.roundAmount(shopItem.baseMenge - transfer, 6));
        src.shortageBase = Math.max(0, U.roundAmount(src.shortageBase - transfer, 6));

        // 3. Ledger des anderen Slots exakt anpassen (Masseerhaltung!)
        entry.shortageBase = Math.max(0, U.roundAmount(entry.shortageBase - transfer, 6));
        entry.deductedBase = U.roundAmount(entry.deductedBase + transfer, 6);
        entry.vorratId = pantryItem.id;
        if (entry.shortageBase <= U.EPSILON) {
          entry.shoppingItemId = null;
        }

        availableToTransfer = Math.max(0, U.roundAmount(availableToTransfer - transfer, 6));
      }
    }

    // Bereinige leere Quellen und ggf. leeren Einkaufslisteneintrag
    shopItem.sources = sources.filter(function (s) {
      return s && s.shortageBase > U.EPSILON;
    });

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
            einheit: restoreUnit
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
    const neededBase = U.toBaseUnit(ing.menge, ing.einheit);
    const family = U.getUnitFamily(ing.einheit);
    const pantryItem = findPantryItemForIngredient(state, ing.vorratId, ing.name);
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
        einheit: unit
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
      einkaufsliste: cloneState(state.einkaufsliste || [])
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
      cleanVorraete.push({
        id: id,
        name: name,
        menge: U.roundAmount(menge, 6),
        einheit: v.einheit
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
        cleanZutaten.push({
          id: typeof z.id === 'string' && z.id ? z.id : generateId('zut'),
          vorratId: typeof z.vorratId === 'string' && z.vorratId ? z.vorratId : null,
          name: zName,
          menge: U.roundAmount(zMenge, 6),
          einheit: z.einheit
        });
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
      einkaufsliste: cleanEinkaufsliste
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
    addPantryItem: addPantryItem,
    updatePantryItem: updatePantryItem,
    adjustPantryQuantity: adjustPantryQuantity,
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
