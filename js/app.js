(function (global) {
  'use strict';

  const Domain = global.App.Domain;
  const Storage = global.App.Storage;
  const Dates = global.App.Dates;
  const Units = global.App.Units;
  const UIFactory = global.App.UI;

  let currentState = Domain.createInitialState();
  let ui = null;
  let pwaStatus = {
    supported: Boolean(global.navigator && 'serviceWorker' in global.navigator),
    active: false,
    note: ''
  };

  function persistAndRender(toastMessage, toastType) {
    ui.render();
    if (toastMessage) {
      ui.showToast(toastMessage, toastType || 'success');
    }
    Storage.saveState(currentState).then(function (saveResult) {
      ui.updateStorageBanner(saveResult.status);
      if (!saveResult.ok && saveResult.error) {
        ui.showToast('Speicherfehler: ' + saveResult.error, 'error');
      }
    });
  }

  const controller = {
    getState: function () {
      return currentState;
    },

    getStorageStatus: function () {
      return Storage.getStatus();
    },

    getPwaStatus: function () {
      return Object.assign({}, pwaStatus);
    },

    addPantryItem: function (input) {
      const res = Domain.addPantryItem(currentState, input);
      if (!res.ok) return res;
      currentState = res.state;
      if (res.warnings && res.warnings.length > 0) {
        persistAndRender(res.warnings[0], 'warn');
      } else if (res.reconciliation && res.reconciliation.allocatedBase > Units.EPSILON) {
        const allocatedText = Units.formatBaseQuantity(
          res.reconciliation.allocatedBase,
          Units.getUnitFamily(res.item.einheit)
        );
        persistAndRender(
          '„' + res.item.name + '“ angelegt (' + allocatedText + ' für offene Wochenplan-Fehlmenge verrechnet, Bestand: ' +
            Units.formatQuantity(res.item.menge, res.item.einheit) + ').'
        );
      } else {
        persistAndRender('„' + res.item.name + '“ wurde im Vorrat angelegt.');
      }
      return res;
    },

    updatePantryItem: function (id, input) {
      const res = Domain.updatePantryItem(currentState, id, input);
      if (!res.ok) return res;
      currentState = res.state;
      if (res.reconciliation && res.reconciliation.allocatedBase > Units.EPSILON) {
        const allocatedText = Units.formatBaseQuantity(
          res.reconciliation.allocatedBase,
          Units.getUnitFamily(res.item.einheit)
        );
        persistAndRender(
          '„' + res.item.name + '“ aktualisiert (' + allocatedText + ' für offene Wochenplan-Fehlmenge verrechnet, Bestand: ' +
            Units.formatQuantity(res.item.menge, res.item.einheit) + ').'
        );
      } else {
        persistAndRender('„' + res.item.name + '“ aktualisiert.');
      }
      return res;
    },

    adjustPantryQuantity: function (id, deltaAmount, deltaUnit) {
      const res = Domain.adjustPantryQuantity(currentState, id, deltaAmount, deltaUnit);
      if (!res.ok) {
        ui.showToast(res.error, 'error');
        return res;
      }
      currentState = res.state;
      if (res.reconciliation && res.reconciliation.allocatedBase > Units.EPSILON) {
        const allocatedText = Units.formatBaseQuantity(
          res.reconciliation.allocatedBase,
          Units.getUnitFamily(res.item.einheit)
        );
        persistAndRender(
          res.item.name + ': ' + Units.formatQuantity(res.item.menge, res.item.einheit) +
            ' (' + allocatedText + ' mit offener Einkaufsliste verrechnet)'
        );
      } else {
        persistAndRender(
          res.item.name + ': ' + Units.formatQuantity(res.item.menge, res.item.einheit)
        );
      }
      return res;
    },

    updatePantryNutritionField: function (id, fieldKey, rawValue) {
      const res = Domain.updatePantryNutritionField(currentState, id, fieldKey, rawValue);
      if (!res.ok) {
        ui.showToast(res.error, 'error');
        return res;
      }
      currentState = res.state;
      const valText =
        res.value === null
          ? 'geleert'
          : Units.formatNumber(res.value) + ' ' + res.field.unit;
      persistAndRender(res.item.name + ' · ' + res.field.label + ': ' + valText);
      return res;
    },

    deletePantryItem: function (id) {
      const res = Domain.deletePantryItem(currentState, id);
      if (!res.ok) {
        ui.showToast(res.error, 'error');
        return res;
      }
      currentState = res.state;
      persistAndRender('„' + res.removed.name + '“ gelöscht.');
      return res;
    },

    saveRecipe: function (input) {
      const res = Domain.saveRecipe(currentState, input);
      if (!res.ok) return res;
      currentState = res.state;
      let msg = res.isNew
        ? 'Rezept „' + res.recipe.titel + '“ erstellt.'
        : 'Rezept „' + res.recipe.titel + '“ aktualisiert.';
      const extras = [];
      if (res.createdPantryCount > 0) {
        extras.push(
          res.createdPantryCount +
            (res.createdPantryCount === 1 ? ' Zutat im Vorrat gespeichert' : ' Zutaten im Vorrat gespeichert')
        );
      }
      if (res.updatedPantryCount > 0) {
        extras.push(
          res.updatedPantryCount +
            (res.updatedPantryCount === 1 ? ' Vorratsmenge aktualisiert' : ' Vorratsmengen aktualisiert')
        );
      }
      if (extras.length > 0) {
        msg += ' (' + extras.join(', ') + ')';
      }
      persistAndRender(msg);
      return res;
    },

    deleteRecipe: function (id) {
      const res = Domain.deleteRecipe(currentState, id);
      if (!res.ok) {
        ui.showToast(res.error, 'error');
        return res;
      }
      currentState = res.state;
      persistAndRender('Rezept „' + res.removed.titel + '“ gelöscht.');
      return res;
    },

    assignOrReplaceSlot: function (weekKey, dayKey, slotKey, recipeId) {
      const res = Domain.assignOrReplaceSlot(currentState, weekKey, dayKey, slotKey, recipeId);
      if (!res.ok) {
        ui.showToast(res.errors[0] || 'Rezept konnte nicht eingetragen werden.', 'error');
        return res;
      }
      currentState = res.state;
      let msg = res.replaced
        ? 'Eintrag ausgetauscht (Rollback + neuer Abzug für „' + res.assignment.rezeptTitel + '“).'
        : '„' + res.assignment.rezeptTitel + '“ eingetragen & Vorrat abgezogen.';
      if (res.shortageCount > 0) {
        msg += ' ' + res.shortageCount + ' Fehlmenge' + (res.shortageCount > 1 ? 'n' : '') + ' auf die Einkaufsliste gesetzt.';
      }
      persistAndRender(msg, res.shortageCount > 0 ? 'warn' : 'success');
      return res;
    },

    assignOrReplaceSlotWithIngredient: function (weekKey, dayKey, slotKey, ingredientInput) {
      const res = Domain.assignOrReplaceSlotWithIngredient(
        currentState,
        weekKey,
        dayKey,
        slotKey,
        ingredientInput
      );
      if (!res.ok) {
        ui.showToast(res.errors[0] || 'Zutat konnte nicht eingetragen werden.', 'error');
        return res;
      }
      currentState = res.state;
      let msg = res.replaced
        ? 'Eintrag ausgetauscht (Rollback + neuer Abzug für „' + res.assignment.rezeptTitel + '“).'
        : 'Zutat „' + res.assignment.rezeptTitel + '“ eingetragen & Vorrat abgezogen.';
      if (res.shortageCount > 0) {
        msg += ' Fehlmenge auf die Einkaufsliste gesetzt.';
      }
      persistAndRender(msg, res.shortageCount > 0 ? 'warn' : 'success');
      return res;
    },

    removeSlotRecipe: function (weekKey, dayKey, slotKey) {
      const res = Domain.removeSlotRecipe(currentState, weekKey, dayKey, slotKey);
      if (!res.ok) {
        ui.showToast(res.error, 'error');
        return res;
      }
      currentState = res.state;
      persistAndRender(
        '„' + res.removed.rezeptTitel + '“ entfernt – Vorrat & Einkaufsliste zurückgebucht (Rollback).'
      );
      return res;
    },

    toggleShoppingItemChecked: function (itemId) {
      const res = Domain.toggleShoppingItemChecked(currentState, itemId);
      if (!res.ok) return res;
      currentState = res.state;
      persistAndRender(
        res.item.checked
          ? '„' + res.item.name + '“ abgehakt.'
          : '„' + res.item.name + '“ wieder als offen markiert.'
      );
      return res;
    },

    purchaseShoppingItemToPantry: function (itemId) {
      const res = Domain.purchaseShoppingItemToPantry(currentState, itemId);
      if (!res.ok) {
        ui.showToast(res.error, 'error');
        return res;
      }
      currentState = res.state;
      persistAndRender(
        '„' + res.pantryItem.name + '“ (+' + res.addedText + ') in den Vorrat übernommen.'
      );
      return res;
    },

    removeShoppingItem: function (itemId) {
      const res = Domain.removeShoppingItem(currentState, itemId);
      if (!res.ok) return res;
      currentState = res.state;
      persistAndRender('„' + res.removed.name + '“ von der Einkaufsliste entfernt.');
      return res;
    },

    clearCheckedShoppingItems: function () {
      const res = Domain.clearCheckedShoppingItems(currentState);
      if (!res.ok) return res;
      currentState = res.state;
      persistAndRender(res.removedCount + ' erledigte Einträge bereinigt.');
      return res;
    },

    clearAllShoppingItems: function () {
      const res = Domain.clearAllShoppingItems(currentState);
      if (!res.ok) return res;
      currentState = res.state;
      persistAndRender('Einkaufsliste geleert.');
      return res;
    },

    exportBackupJson: function () {
      try {
        const payload = Domain.buildExportPayload(currentState);
        const json = JSON.stringify(payload, null, 2);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'wochenplan-backup-' + Dates.getTodayIso() + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 1000);
        ui.showToast('JSON-Backup wurde heruntergeladen.', 'success');
      } catch (err) {
        ui.showToast('Fehler beim JSON-Export: ' + err.message, 'error');
      }
    },

    replaceEntireState: function (newState, toastMsg) {
      currentState = newState;
      persistAndRender(toastMsg || 'Daten wiederhergestellt.', 'success');
    },

    updateNutritionGoals: function (input) {
      const res = Domain.updateNutritionGoals(currentState, input);
      if (!res.ok) return res;
      currentState = res.state;
      persistAndRender('Tagesziele gespeichert.');
      return res;
    },

    toggleCaloriesOnlyEvaluation: function () {
      const res = Domain.toggleCaloriesOnlyEvaluation(currentState);
      if (!res.ok) return res;
      currentState = res.state;
      persistAndRender(
        res.ziele.nurKalorienBewerten
          ? 'Bewertung umgestellt: Nur Kalorien fließen in die Bewertung ein.'
          : 'Bewertung umgestellt: Alle gesetzten Nährwertziele fließen in die Bewertung ein.'
      );
      return res;
    }
  };

  function registerServiceWorker() {
    if (!global.navigator || !('serviceWorker' in global.navigator)) {
      pwaStatus.active = false;
      pwaStatus.note = 'Browser unterstützt keinen Service Worker';
      return;
    }

    const proto = global.location ? global.location.protocol : '';
    const host = global.location ? global.location.hostname : '';
    const isSecureContextForSw =
      proto === 'https:' || host === 'localhost' || host === '127.0.0.1';

    if (!isSecureContextForSw) {
      pwaStatus.active = false;
      pwaStatus.note = 'Nur über HTTPS oder localhost aktiv';
      return;
    }

    const hadController = Boolean(global.navigator.serviceWorker.controller);

    global.navigator.serviceWorker
      .register('./service-worker.js')
      .then(function (registration) {
        pwaStatus.active = true;
        pwaStatus.note = 'Offline-Cache aktiv';
        if (ui && document.getElementById('json-import-file')) {
          ui.render();
        }

        registration.addEventListener('updatefound', function () {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', function () {
            if (installing.state === 'installed' && hadController && ui) {
              ui.showToast('Neue App-Version installiert – beim nächsten Laden aktiv.', 'success');
            }
          });
        });
      })
      .catch(function () {
        pwaStatus.active = false;
        pwaStatus.note = 'Offline-Cache nicht aktiv';
      });
  }

  function bootstrap() {
    ui = UIFactory.createUI(controller);
    Storage.loadState().then(function (loadResult) {
      if (loadResult.ok && loadResult.state) {
        const parsed = Domain.validateAndParseImport(loadResult.state);
        if (parsed.ok) {
          currentState = parsed.state;
        } else {
          // Falls gespeicherter Zustand unerwartet beschädigt ist, sauber abfangen
          currentState = Domain.createInitialState();
          ui.showToast(
            'Lokale Daten konnten nicht vollständig validiert werden. Es wurde ein leerer Zustand geladen.',
            'warn'
          );
        }
      } else {
        currentState = Domain.createInitialState();
      }

      ui.updateStorageBanner(loadResult.status);
      ui.render();
      registerServiceWorker();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window);
