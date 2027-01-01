(function (global) {
  'use strict';

  const SEARCH_ENDPOINT = 'https://search.openfoodfacts.org/search';
  const PRODUCT_ENDPOINT = 'https://world.openfoodfacts.org/api/v2/product/';

  function toNum(val) {
    if (val === null || typeof val === 'undefined' || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function round2(val) {
    if (val === null || !Number.isFinite(val)) return null;
    return Math.round((val + Number.EPSILON) * 100) / 100;
  }

  function cleanBrandString(brands) {
    if (!brands) return '';
    const list = Array.isArray(brands) ? brands : String(brands).split(',');
    const cleaned = list
      .map(function (b) {
        return String(b || '')
          .replace(/^[a-z]{2}:/i, '')
          .replace(/-/g, ' ')
          .trim();
      })
      .filter(Boolean);
    return cleaned.slice(0, 2).join(', ');
  }

  function parseQuantityMeasure(rawQuantity) {
    if (!rawQuantity) return null;
    const str = String(rawQuantity).toLowerCase().replace(',', '.');
    const match = str.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/);
    if (!match) return null;
    const val = Number(match[1]);
    const unit = match[2];
    if (!Number.isFinite(val) || val <= 0) return null;
    if (unit === 'kg') return { menge: round2(val * 1000), einheit: 'g' };
    if (unit === 'l') return { menge: round2(val * 1000), einheit: 'ml' };
    return { menge: round2(val), einheit: unit };
  }

  function parseWeightGramsOrMl(rawQuantity) {
    const parsed = parseQuantityMeasure(rawQuantity);
    return parsed ? parsed.menge : null;
  }

  function extractNutrientsPer100(nutriments) {
    const n = nutriments && typeof nutriments === 'object' ? nutriments : {};

    let kalorien = toNum(n['energy-kcal_100g']);
    if (kalorien === null) {
      const kj = toNum(n['energy-kj_100g']);
      const energy = kj !== null ? kj : toNum(n['energy_100g']);
      if (energy !== null) {
        kalorien = round2(energy / 4.184);
      }
    } else {
      kalorien = round2(kalorien);
    }

    const protein = round2(toNum(n['proteins_100g']));
    const kohlenhydrate = round2(toNum(n['carbohydrates_100g']));
    const zucker = round2(toNum(n['sugars_100g']));
    const fette = round2(toNum(n['fat_100g']));
    const ballaststoffe = round2(toNum(n['fiber_100g']));

    // Ungesättigte Fettsäuren:
    // 1. Direktfeld unsaturated-fat_100g
    // 2. Summe aus einfach + mehrfach ungesättigten Fettsäuren
    // 3. Berechnung aus Fett gesamt minus gesättigte Fettsäuren (Standard auf deutschen Nährwerttabellen)
    let ungesaettigte = round2(toNum(n['unsaturated-fat_100g']));
    if (ungesaettigte === null) {
      const mono = toNum(n['monounsaturated-fat_100g']);
      const poly = toNum(n['polyunsaturated-fat_100g']);
      if (mono !== null || poly !== null) {
        const sum = (mono || 0) + (poly || 0);
        ungesaettigte = round2(fette !== null ? Math.min(fette, sum) : sum);
      } else {
        const sat = toNum(n['saturated-fat_100g']);
        if (fette !== null && sat !== null) {
          ungesaettigte = round2(Math.max(0, fette - sat));
        }
      }
    }

    return {
      kalorien: kalorien,
      protein: protein,
      kohlenhydrate: kohlenhydrate,
      zucker: zucker,
      fette: fette,
      ungesaettigteFettsaeuren: ungesaettigte,
      ballaststoffe: ballaststoffe
    };
  }

  function countPopulatedNutrients(nutr) {
    if (!nutr) return 0;
    const keys = [
      'kalorien',
      'protein',
      'kohlenhydrate',
      'zucker',
      'fette',
      'ungesaettigteFettsaeuren',
      'ballaststoffe'
    ];
    let c = 0;
    for (let i = 0; i < keys.length; i++) {
      if (typeof nutr[keys[i]] === 'number' && Number.isFinite(nutr[keys[i]])) {
        c++;
      }
    }
    return c;
  }

  function normalizeProduct(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.product_name_de || raw.product_name || '').trim();
    if (!name) return null;

    const per100 = extractNutrientsPer100(raw.nutriments);
    const populatedCount = countPopulatedNutrients(per100);
    const brand = cleanBrandString(raw.brands);
    const quantity = raw.quantity ? String(raw.quantity).trim() : '';
    const servingQty = toNum(raw.serving_quantity);
    const parsedPkg = parseQuantityMeasure(quantity);
    const packageGrams = toNum(raw.product_quantity) || (parsedPkg ? parsedPkg.menge : null);
    const packageMeasureUnit = parsedPkg ? parsedPkg.einheit : 'g';

    return {
      code: String(raw.code || ''),
      name: name,
      brand: brand,
      quantity: quantity,
      servingQuantity: servingQty,
      packageGrams: packageGrams,
      packageMeasureUnit: packageMeasureUnit,
      populatedCount: populatedCount,
      nutrientsPer100: per100
    };
  }

  function scaleNutrientsForUnit(product, targetUnit, hasExplicitUnitSize) {
    const base = product.nutrientsPer100 || {};
    const keys = [
      'kalorien',
      'protein',
      'kohlenhydrate',
      'zucker',
      'fette',
      'ungesaettigteFettsaeuren',
      'ballaststoffe'
    ];

    let factor = 1;
    let note = '';

    // Wenn für Stück/Dosen eine g/ml-Angabe pro Einheit hinterlegt ist,
    // bleiben die Nährwerte exakt pro 100 g / 100 ml gespeichert (keine Doppel-Skalierung!).
    if ((targetUnit === 'Stück' || targetUnit === 'Dosen') && hasExplicitUnitSize) {
      factor = 1;
      note =
        'OpenFoodFacts-Werte pro 100 g/ml übernommen – Rezepte rechnen automatisch über die hinterlegte Menge pro ' +
        (targetUnit === 'Dosen' ? 'Dose' : 'Stück') +
        '.';
    } else if (targetUnit === 'Dosen' && product.packageGrams && product.packageGrams > 0) {
      factor = product.packageGrams / 100;
      note =
        'Nährwerte von OpenFoodFacts anhand der Packungsgröße (' +
        product.packageGrams +
        ' ' +
        (product.packageMeasureUnit || 'g') +
        ') auf 1 Dose umgerechnet – bei Bedarf anpassbar.';
    } else if (targetUnit === 'Stück' && product.servingQuantity && product.servingQuantity > 0) {
      factor = product.servingQuantity / 100;
      note =
        'Nährwerte von OpenFoodFacts anhand der Portionsgröße (' +
        product.servingQuantity +
        ' g/ml) auf 1 Stück umgerechnet – bei Bedarf anpassbar.';
    } else if (targetUnit === 'Stück' || targetUnit === 'Dosen') {
      note =
        'OpenFoodFacts liefert Werte pro 100 g/ml. Trage oben g oder ml pro ' +
        (targetUnit === 'Dosen' ? 'Dose' : 'Stück') +
        ' ein oder passe die Werte auf 1 ' +
        (targetUnit === 'Dosen' ? 'Dose' : 'Stück') +
        ' an.';
    }

    const result = {
      quelle: 'openfoodfacts',
      offCode: product.code || null,
      offProduktName: product.name || null
    };

    keys.forEach(function (k) {
      const v = base[k];
      result[k] = typeof v === 'number' && Number.isFinite(v) ? round2(v * factor) : null;
    });

    return { naehrwerte: result, note: note };
  }

  function describeNetworkError(err) {
    if (err && err.name === 'AbortError') {
      return null;
    }
    if (global.location && global.location.protocol === 'file:') {
      return 'OpenFoodFacts-Suche über file:// wurde vom Browser blockiert (CORS). Starte die App über einen lokalen Webserver (z. B. python -m http.server) oder gib die Nährwerte manuell ein.';
    }
    return 'OpenFoodFacts konnte nicht erreicht werden. Prüfe deine Internetverbindung oder gib die Nährwerte manuell ein.';
  }

  function searchProducts(query, signal) {
    const trimmed = String(query || '').trim();
    if (trimmed.length < 2) {
      return Promise.resolve({ ok: true, products: [] });
    }

    const isBarcode = /^\d{8,14}$/.test(trimmed);
    const url = isBarcode
      ? PRODUCT_ENDPOINT +
        encodeURIComponent(trimmed) +
        '.json?fields=code,product_name,product_name_de,brands,quantity,product_quantity,serving_quantity,nutriments'
      : SEARCH_ENDPOINT +
        '?q=' +
        encodeURIComponent(trimmed) +
        '&langs=de&page_size=20&fields=code,product_name,product_name_de,brands,quantity,product_quantity,serving_quantity,nutriments';

    const fetchOpts = signal ? { signal: signal } : {};

    return fetch(url, fetchOpts)
      .then(function (resp) {
        if (!resp.ok) {
          throw new Error('HTTP ' + resp.status);
        }
        return resp.json();
      })
      .then(function (data) {
        let rawList = [];
        if (isBarcode) {
          if (data && data.status === 1 && data.product) {
            rawList = [data.product];
          }
        } else {
          rawList = (data && (data.hits || data.products)) || [];
        }

        const normalized = rawList
          .map(normalizeProduct)
          .filter(Boolean);

        // Produkte mit vorhandenen Nährwerten klar nach oben sortieren
        normalized.sort(function (a, b) {
          const aHas = a.populatedCount > 0 ? 1 : 0;
          const bHas = b.populatedCount > 0 ? 1 : 0;
          if (aHas !== bHas) return bHas - aHas;
          if (a.populatedCount !== b.populatedCount) return b.populatedCount - a.populatedCount;
          return 0;
        });

        return { ok: true, products: normalized.slice(0, 10) };
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') {
          return { ok: false, aborted: true, products: [] };
        }
        return {
          ok: false,
          error: describeNetworkError(err),
          products: []
        };
      });
  }

  global.App = global.App || {};
  global.App.OpenFoodFacts = Object.freeze({
    searchProducts: searchProducts,
    scaleNutrientsForUnit: scaleNutrientsForUnit
  });
})(window);
