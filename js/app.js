(function (global) {
  'use strict';

  const Domain = global.App.Domain;
  const Storage = global.App.Storage;
  const Dates = global.App.Dates;
  const Units = global.App.Units;
  const UIFactory = global.App.UI;

  let currentState = Domain.createInitialState();
  let ui = null;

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

    addPantryItem: function (input) {
      const res = Domain.addPantryItem(currentState, input);
      if (!res.ok) return res;
      currentState = res.state;
      if (res.warnings && res.warnings.length > 0) {
        persistAndRender(res.warnings[0], 'warn');
      } else {
        persistAndRender('„' + res.item.name + '“ wurde im Vorrat angelegt.');
      }
      return res;
    },

    updatePantryItem: function (id, input) {
      const res = Domain.updatePantryItem(currentState, id, input);
      if (!res.ok) return res;
      currentState = res.state;
      persistAndRender('„' + res.item.name + '“ aktualisiert.');
      return res;
    },

    adjustPantryQuantity: function (id, deltaAmount, deltaUnit) {
      const res = Domain.adjustPantryQuantity(currentState, id, deltaAmount, deltaUnit);
      if (!res.ok) {
        ui.showToast(res.error, 'error');
        return res;
      }
      currentState = res.state;
      persistAndRender(
        res.item.name + ': ' + Units.formatQuantity(res.item.menge, res.item.einheit)
      );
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
      persistAndRender(
        res.isNew
          ? 'Rezept „' + res.recipe.titel + '“ erstellt.'
          : 'Rezept „' + res.recipe.titel + '“ aktualisiert.'
      );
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
    }
  };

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
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window);
