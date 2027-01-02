(function (global) {
  'use strict';

  const C = global.App.Constants;
  const U = global.App.Units;
  const D = global.App.Dates;
  const Domain = global.App.Domain;
  const OFF = global.App.OpenFoodFacts;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function unitOptionsHtml(selectedUnit) {
    return C.ALLOWED_UNITS.map(function (u) {
      const sel = u === selectedUnit ? ' selected' : '';
      return '<option value="' + escapeHtml(u) + '"' + sel + '>' + escapeHtml(u) + '</option>';
    }).join('');
  }

  function getDayLabel(dayKey) {
    const found = C.DAYS.find(function (d) { return d.key === dayKey; });
    return found ? found.label : dayKey;
  }

  function getSlotLabel(slotKey) {
    const found = C.FIXED_SLOTS.find(function (s) { return s.key === slotKey; });
    return found ? found.label : slotKey;
  }

  function createUI(controller) {
    const mainEl = document.getElementById('app-main');
    const modalRoot = document.getElementById('modal-root');
    const toastRegion = document.getElementById('toast-region');
    const storageBanner = document.getElementById('storage-alert-banner');
    const navButtons = Array.from(document.querySelectorAll('.nav-btn'));
    const navBadgeShopping = document.getElementById('nav-badge-shopping');
    const navCountPantry = document.getElementById('nav-count-pantry');
    const navCountRecipes = document.getElementById('nav-count-recipes');

    const uiState = {
      activeTab: 'wochenplan',
      activeWeekKey: D.getCurrentWeekKey(),
      pantrySearch: '',
      pantryStatusFilter: 'all', // 'all' | 'in_stock' | 'empty'
      pantryFamilyFilter: 'all', // 'all' | 'weight' | 'volume' | 'count' | 'can'
      expandedPantryNutritionIds: new Set(),
      expandedRecipeIds: new Set(),
      collapsedMobileDays: new Set(),
      pantryEditingNutrition: null, // { itemId, fieldKey } | null
      recipeSearch: '',
      modal: null,
      importErrors: []
    };

    // =========================================================================
    // Toasts & Banners
    // =========================================================================

    function showToast(message, type) {
      const toast = document.createElement('div');
      toast.className = 'toast' + (type ? ' toast-' + type : '');
      toast.textContent = message;
      toastRegion.appendChild(toast);
      setTimeout(function () {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      }, 4200);
    }

    function updateStorageBanner(status) {
      if (status && status.lastError) {
        storageBanner.hidden = false;
        storageBanner.textContent = 'Speicher-Hinweis: ' + status.lastError;
      } else {
        storageBanner.hidden = true;
        storageBanner.textContent = '';
      }
    }

    // =========================================================================
    // Navigation & Badges
    // =========================================================================

    function updateHeaderBadges() {
      const state = controller.getState();
      const openShoppingCount = state.einkaufsliste.filter(function (i) { return !i.checked; }).length;
      if (openShoppingCount > 0) {
        navBadgeShopping.hidden = false;
        navBadgeShopping.textContent = String(openShoppingCount);
      } else {
        navBadgeShopping.hidden = true;
      }
      navCountPantry.textContent = String(state.vorraete.length);
      navCountRecipes.textContent = String(state.rezepte.length);

      navButtons.forEach(function (btn) {
        const isActive = btn.dataset.tab === uiState.activeTab;
        btn.classList.toggle('is-active', isActive);
        if (isActive) {
          btn.setAttribute('aria-current', 'page');
        } else {
          btn.removeAttribute('aria-current');
        }
      });
    }

    function syncStickyHeaderOffset() {
      const headerEl = document.querySelector('.app-header');
      if (headerEl) {
        const h = Math.ceil(headerEl.getBoundingClientRect().height);
        if (h > 0) {
          document.documentElement.style.setProperty('--app-header-h', h + 'px');
        }
      }
    }

    global.addEventListener('resize', syncStickyHeaderOffset);

    navButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tab = btn.dataset.tab;
        if (tab && tab !== uiState.activeTab) {
          uiState.activeTab = tab;
          uiState.importErrors = [];
          uiState.expandedPantryNutritionIds.clear();
          uiState.expandedRecipeIds.clear();
          uiState.pantryEditingNutrition = null;
          render();
        }
      });
    });

    // =========================================================================
    // Main Render Dispatcher
    // =========================================================================

    function render() {
      updateHeaderBadges();
      updateStorageBanner(controller.getStorageStatus());
      syncStickyHeaderOffset();

      if (uiState.activeTab === 'wochenplan') {
        renderWochenplanView();
      } else if (uiState.activeTab === 'vorraete') {
        renderVorratsView();
      } else if (uiState.activeTab === 'rezepte') {
        renderRezepteView();
      } else if (uiState.activeTab === 'ziele') {
        renderZieleView();
      } else if (uiState.activeTab === 'backup') {
        renderBackupView();
      }
    }

    function highlightMatchHtml(text, query) {
      const safeText = String(text || '');
      const q = String(query || '').trim();
      if (!q) return escapeHtml(safeText);
      const lowerText = safeText.toLowerCase();
      const lowerQ = q.toLowerCase();
      const idx = lowerText.indexOf(lowerQ);
      if (idx === -1) return escapeHtml(safeText);
      return (
        escapeHtml(safeText.slice(0, idx)) +
        '<mark class="ac-mark">' +
        escapeHtml(safeText.slice(idx, idx + q.length)) +
        '</mark>' +
        escapeHtml(safeText.slice(idx + q.length))
      );
    }

    function getPantrySuggestions(query) {
      const vorraete = controller.getState().vorraete || [];
      const normQ = Domain.normalizeName(query);
      const matches = vorraete.filter(function (v) {
        if (!normQ) return true;
        return Domain.normalizeName(v.name).indexOf(normQ) !== -1;
      });
      matches.sort(function (a, b) {
        if (normQ) {
          const aStarts = Domain.normalizeName(a.name).indexOf(normQ) === 0 ? 0 : 1;
          const bStarts = Domain.normalizeName(b.name).indexOf(normQ) === 0 ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
        }
        return a.name.localeCompare(b.name, 'de');
      });
      return matches.slice(0, 8);
    }

    function attachPantryAutocomplete(inputEl, listEl, onSelect) {
      let activeIndex = -1;
      let currentItems = [];

      function closeDropdown() {
        currentItems = [];
        activeIndex = -1;
        listEl.hidden = true;
        listEl.innerHTML = '';
        inputEl.setAttribute('aria-expanded', 'false');
      }

      function renderDropdown(items, query) {
        currentItems = items;
        if (items.length === 0) {
          closeDropdown();
          return;
        }
        if (activeIndex >= items.length) activeIndex = 0;
        listEl.hidden = false;
        inputEl.setAttribute('aria-expanded', 'true');
        listEl.innerHTML = items.map(function (v, i) {
          const isAct = i === activeIndex;
          const qtyText = U.formatQuantity(v.menge, v.einheit);
          const isEmpty = v.menge <= U.EPSILON;
          return (
            '<div class="ac-option' + (isAct ? ' is-active' : '') + '" role="option" ' +
              'aria-selected="' + (isAct ? 'true' : 'false') + '" data-ac-idx="' + i + '">' +
              '<span class="ac-name">' + highlightMatchHtml(v.name, query) + '</span>' +
              '<span class="ac-meta' + (isEmpty ? ' is-empty' : '') + '">' + escapeHtml(qtyText) + '</span>' +
            '</div>'
          );
        }).join('');
        if (typeof listEl.scrollIntoView === 'function') {
          listEl.scrollIntoView({ block: 'nearest' });
        }
      }

      function updateFromInput(showWhenEmpty) {
        const val = inputEl.value;
        if (!showWhenEmpty && !val.trim()) {
          closeDropdown();
          return;
        }
        const items = getPantrySuggestions(val);
        activeIndex = items.length > 0 ? 0 : -1;
        renderDropdown(items, val);
      }

      function commitSelection(item) {
        inputEl.value = item.name;
        closeDropdown();
        if (typeof onSelect === 'function') {
          onSelect(item);
        }
      }

      inputEl.setAttribute('autocomplete', 'off');
      inputEl.setAttribute('role', 'combobox');
      inputEl.setAttribute('aria-autocomplete', 'list');
      inputEl.setAttribute('aria-expanded', 'false');

      inputEl.addEventListener('input', function () {
        updateFromInput(false);
      });

      inputEl.addEventListener('focus', function () {
        if (inputEl.value.trim()) {
          updateFromInput(false);
        }
      });

      inputEl.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowDown') {
          if (listEl.hidden) {
            ev.preventDefault();
            updateFromInput(true);
            return;
          }
          if (currentItems.length > 0) {
            ev.preventDefault();
            activeIndex = (activeIndex + 1) % currentItems.length;
            renderDropdown(currentItems, inputEl.value);
          }
          return;
        }
        if (ev.key === 'ArrowUp' && !listEl.hidden && currentItems.length > 0) {
          ev.preventDefault();
          activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length;
          renderDropdown(currentItems, inputEl.value);
          return;
        }
        if (ev.key === 'Enter' && !listEl.hidden && activeIndex >= 0 && currentItems[activeIndex]) {
          ev.preventDefault();
          commitSelection(currentItems[activeIndex]);
          return;
        }
        if (ev.key === 'Escape' && !listEl.hidden) {
          ev.preventDefault();
          ev.stopPropagation();
          closeDropdown();
        }
      });

      inputEl.addEventListener('blur', function () {
        setTimeout(closeDropdown, 120);
      });

      listEl.addEventListener('mousedown', function (ev) {
        const opt = ev.target.closest('[data-ac-idx]');
        if (!opt) return;
        ev.preventDefault();
        const idx = Number(opt.dataset.acIdx);
        if (currentItems[idx]) {
          commitSelection(currentItems[idx]);
        }
      });

      return { close: closeDropdown };
    }

    function attachRecipeIngredientSearch(inputEl, listEl, options) {
      const getSource = options.getSource;
      const onSelectLocal = options.onSelectLocal;
      const onSelectOff = options.onSelectOff;

      let activeIndex = -1;
      let currentItems = [];
      let currentMode = 'local';
      let offTimer = null;
      let offAbort = null;

      function cancelPendingOff() {
        if (offTimer) {
          clearTimeout(offTimer);
          offTimer = null;
        }
        if (offAbort) {
          offAbort.abort();
          offAbort = null;
        }
      }

      function closeDropdown() {
        cancelPendingOff();
        currentItems = [];
        activeIndex = -1;
        listEl.hidden = true;
        listEl.innerHTML = '';
        inputEl.setAttribute('aria-expanded', 'false');
      }

      function renderStatusMessage(text, isError) {
        currentItems = [];
        activeIndex = -1;
        listEl.hidden = false;
        inputEl.setAttribute('aria-expanded', 'true');
        listEl.innerHTML =
          '<div class="ac-status' + (isError ? ' is-error' : '') + '">' +
            escapeHtml(text) +
          '</div>';
      }

      function renderLocalDropdown(items, query) {
        currentMode = 'local';
        currentItems = items;
        if (items.length === 0) {
          closeDropdown();
          return;
        }
        if (activeIndex >= items.length) activeIndex = 0;
        listEl.hidden = false;
        inputEl.setAttribute('aria-expanded', 'true');
        listEl.innerHTML = items.map(function (v, i) {
          const isAct = i === activeIndex;
          const qtyText = U.formatQuantity(v.menge, v.einheit);
          const isEmpty = v.menge <= U.EPSILON;
          return (
            '<div class="ac-option' + (isAct ? ' is-active' : '') + '" role="option" ' +
              'aria-selected="' + (isAct ? 'true' : 'false') + '" data-ac-idx="' + i + '">' +
              '<span class="ac-name">' + highlightMatchHtml(v.name, query) + '</span>' +
              '<span class="ac-meta' + (isEmpty ? ' is-empty' : '') + '">' + escapeHtml(qtyText) + '</span>' +
            '</div>'
          );
        }).join('');
        if (typeof listEl.scrollIntoView === 'function') {
          listEl.scrollIntoView({ block: 'nearest' });
        }
      }

      function renderOffDropdown(products, query) {
        currentMode = 'off';
        currentItems = products;
        if (products.length === 0) {
          renderStatusMessage('Keine Produkte bei OpenFoodFacts gefunden.', false);
          return;
        }
        if (activeIndex >= products.length) activeIndex = 0;
        listEl.hidden = false;
        inputEl.setAttribute('aria-expanded', 'true');
        listEl.innerHTML = products.map(function (p, i) {
          const isAct = i === activeIndex;
          const n = p.nutrientsPer100 || {};
          const metaParts = [];
          if (p.brand) metaParts.push(p.brand);
          if (p.quantity) metaParts.push(p.quantity);
          const macroParts = [];
          if (n.kalorien !== null) macroParts.push(U.formatNumber(n.kalorien) + ' kcal');
          if (n.protein !== null) macroParts.push('P ' + U.formatNumber(n.protein) + ' g');
          if (n.kohlenhydrate !== null) macroParts.push('KH ' + U.formatNumber(n.kohlenhydrate) + ' g');
          if (n.fette !== null) macroParts.push('F ' + U.formatNumber(n.fette) + ' g');

          return (
            '<div class="ac-option ac-option-off' + (isAct ? ' is-active' : '') + '" role="option" ' +
              'aria-selected="' + (isAct ? 'true' : 'false') + '" data-ac-idx="' + i + '">' +
              '<div class="ac-off-main">' +
                '<div class="ac-name">' + highlightMatchHtml(p.name, query) + '</div>' +
                (metaParts.length > 0 ? '<div class="ac-off-sub">' + escapeHtml(metaParts.join(' · ')) + '</div>' : '') +
              '</div>' +
              '<div class="ac-off-kcal">' +
                (macroParts.length > 0 ? escapeHtml(macroParts.join(' · ')) : 'keine Nährwerte') +
              '</div>' +
            '</div>'
          );
        }).join('');
        if (typeof listEl.scrollIntoView === 'function') {
          listEl.scrollIntoView({ block: 'nearest' });
        }
      }

      function executeOffSearch(query) {
        cancelPendingOff();
        const trimmed = String(query || '').trim();
        if (trimmed.length < 2) {
          closeDropdown();
          return;
        }
        renderStatusMessage('Suche bei OpenFoodFacts …', false);
        offAbort = typeof AbortController === 'function' ? new AbortController() : null;
        OFF.searchProducts(trimmed, offAbort ? offAbort.signal : undefined).then(function (res) {
          if (res.aborted) return;
          if (getSource() !== 'off') return;
          if (!res.ok) {
            renderStatusMessage(res.error || 'OpenFoodFacts-Suche fehlgeschlagen.', true);
            return;
          }
          const products = res.products || [];
          activeIndex = products.length > 0 ? 0 : -1;
          renderOffDropdown(products, trimmed);
        });
      }

      function triggerSearch(showWhenEmpty, immediateOff) {
        const source = getSource();
        const val = inputEl.value;
        if (source === 'local') {
          cancelPendingOff();
          if (!showWhenEmpty && !val.trim()) {
            closeDropdown();
            return;
          }
          const items = getPantrySuggestions(val);
          activeIndex = items.length > 0 ? 0 : -1;
          renderLocalDropdown(items, val);
          return;
        }

        // OpenFoodFacts Modus
        const trimmed = val.trim();
        if (trimmed.length < 2) {
          cancelPendingOff();
          if (showWhenEmpty) {
            renderStatusMessage('Mindestens 2 Zeichen oder Barcode für OpenFoodFacts eingeben …', false);
          } else {
            closeDropdown();
          }
          return;
        }
        if (immediateOff) {
          executeOffSearch(trimmed);
          return;
        }
        cancelPendingOff();
        renderStatusMessage('Suche bei OpenFoodFacts …', false);
        offTimer = setTimeout(function () {
          offTimer = null;
          executeOffSearch(trimmed);
        }, 320);
      }

      function commitSelection(item) {
        const mode = currentMode;
        closeDropdown();
        inputEl.value = item.name;
        if (mode === 'off') {
          if (typeof onSelectOff === 'function') onSelectOff(item);
        } else {
          if (typeof onSelectLocal === 'function') onSelectLocal(item);
        }
      }

      inputEl.setAttribute('autocomplete', 'off');
      inputEl.setAttribute('role', 'combobox');
      inputEl.setAttribute('aria-autocomplete', 'list');
      inputEl.setAttribute('aria-expanded', 'false');

      inputEl.addEventListener('input', function () {
        triggerSearch(false, false);
      });

      inputEl.addEventListener('focus', function () {
        if (inputEl.value.trim()) {
          triggerSearch(false, false);
        }
      });

      inputEl.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowDown') {
          if (listEl.hidden) {
            ev.preventDefault();
            triggerSearch(true, true);
            return;
          }
          if (currentItems.length > 0) {
            ev.preventDefault();
            activeIndex = (activeIndex + 1) % currentItems.length;
            if (currentMode === 'off') {
              renderOffDropdown(currentItems, inputEl.value);
            } else {
              renderLocalDropdown(currentItems, inputEl.value);
            }
          }
          return;
        }
        if (ev.key === 'ArrowUp' && !listEl.hidden && currentItems.length > 0) {
          ev.preventDefault();
          activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length;
          if (currentMode === 'off') {
            renderOffDropdown(currentItems, inputEl.value);
          } else {
            renderLocalDropdown(currentItems, inputEl.value);
          }
          return;
        }
        if (ev.key === 'Enter') {
          if (!listEl.hidden && activeIndex >= 0 && currentItems[activeIndex]) {
            ev.preventDefault();
            commitSelection(currentItems[activeIndex]);
            return;
          }
          if (getSource() === 'off' && inputEl.value.trim().length >= 2) {
            ev.preventDefault();
            triggerSearch(false, true);
            return;
          }
        }
        if (ev.key === 'Escape' && !listEl.hidden) {
          ev.preventDefault();
          ev.stopPropagation();
          closeDropdown();
        }
      });

      inputEl.addEventListener('blur', function () {
        setTimeout(closeDropdown, 150);
      });

      listEl.addEventListener('mousedown', function (ev) {
        const opt = ev.target.closest('[data-ac-idx]');
        if (!opt) return;
        ev.preventDefault();
        const idx = Number(opt.dataset.acIdx);
        if (currentItems[idx]) {
          commitSelection(currentItems[idx]);
        }
      });

      return {
        close: closeDropdown,
        refresh: function () {
          triggerSearch(false, true);
        }
      };
    }

    // =========================================================================
    // TAB 1: Wochenplan + Einkaufsliste (direkt unter dem Wochenplan)
    // =========================================================================

    function renderSlotContentHtml(weekKey, dayKey, slotKey, assignment, isMobile) {
      if (!assignment) {
        return (
          '<button type="button" class="slot-empty-btn" ' +
          'data-action="open-slot-picker" ' +
          'data-week="' + escapeHtml(weekKey) + '" ' +
          'data-day="' + escapeHtml(dayKey) + '" ' +
          'data-slot="' + escapeHtml(slotKey) + '">' +
          '+ Eintragen' +
          '</button>'
        );
      }

      const state = controller.getState();
      const isDirectIngredient = assignment.entryType === 'ingredient';
      const ledger = Array.isArray(assignment.ledger) ? assignment.ledger : [];
      const shortageCount = Domain.getSlotOpenShortageCount(state, assignment);
      const ingredientCount = Array.isArray(assignment.zutatenSnapshot) ? assignment.zutatenSnapshot.length : ledger.length;
      let metaText = '';
      if (isDirectIngredient) {
        metaText = shortageCount > 0 ? 'Direkte Zutat · Fehlmenge' : 'Direkte Zutat';
      } else {
        metaText =
          shortageCount > 0
            ? ingredientCount + ' ' + (ingredientCount === 1 ? 'Zutat' : 'Zutaten') + ' · ' + shortageCount + ' Fehlmenge' + (shortageCount > 1 ? 'n' : '')
            : ingredientCount + ' ' + (ingredientCount === 1 ? 'Zutat' : 'Zutaten');
      }

      return (
        '<div class="slot-filled-card' +
          (isDirectIngredient ? ' is-direct-ingredient' : '') +
          (shortageCount > 0 ? ' has-shortage' : '') + '">' +
          '<button type="button" class="slot-recipe-trigger" ' +
            'data-action="open-slot-detail" ' +
            'data-week="' + escapeHtml(weekKey) + '" ' +
            'data-day="' + escapeHtml(dayKey) + '" ' +
            'data-slot="' + escapeHtml(slotKey) + '" ' +
            'title="Details &amp; Mengenabzug anzeigen">' +
            '<span class="slot-recipe-title">' + escapeHtml(assignment.rezeptTitel) + '</span>' +
            '<span class="slot-recipe-meta">' + escapeHtml(metaText) + '</span>' +
          '</button>' +
          '<div class="slot-card-actions">' +
            '<button type="button" class="slot-action-btn" ' +
              'data-action="open-slot-picker" ' +
              'data-week="' + escapeHtml(weekKey) + '" ' +
              'data-day="' + escapeHtml(dayKey) + '" ' +
              'data-slot="' + escapeHtml(slotKey) + '">' +
              'Tauschen' +
            '</button>' +
            '<button type="button" class="slot-action-btn is-remove" ' +
              'data-action="remove-slot-recipe" ' +
              'data-week="' + escapeHtml(weekKey) + '" ' +
              'data-day="' + escapeHtml(dayKey) + '" ' +
              'data-slot="' + escapeHtml(slotKey) + '" ' +
              'aria-label="Eintrag aus ' + escapeHtml(getDayLabel(dayKey)) + ' ' + escapeHtml(getSlotLabel(slotKey)) + ' entfernen">' +
              (isMobile ? 'Entfernen' : '×') +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }

    function renderShoppingSectionHtml(state) {
      const openItems = state.einkaufsliste.filter(function (item) { return !item.checked; });
      const checkedItems = state.einkaufsliste.filter(function (item) { return item.checked; });
      const sortedItems = openItems.concat(checkedItems);

      let listHtml = '';
      if (sortedItems.length === 0) {
        listHtml =
          '<div class="shopping-empty">' +
            'Keine fehlenden Zutaten. Alle für den Wochenplan benötigten Mengen sind aktuell im Vorrat vorhanden.' +
          '</div>';
      } else {
        listHtml =
          '<ul class="shopping-list">' +
          sortedItems.map(function (item) {
            const sourceLabels = (item.sources || [])
              .map(function (src) {
                const kw = D.getIsoWeekInfo(src.weekKey);
                return src.rezeptTitel + ' (KW ' + kw.weekNumber + ', ' + getDayLabel(src.dayKey).slice(0, 2) + ')';
              })
              .filter(function (val, idx, arr) { return arr.indexOf(val) === idx; });

            const qtyText = U.formatQuantity(item.menge, item.einheit);
            const inPantryAction = item.addedToPantry
              ? '<span class="badge badge-success">Im Vorrat ergänzt</span>'
              : '<button type="button" class="btn btn-soft btn-sm" data-action="shop-buy-to-pantry" data-id="' +
                escapeHtml(item.id) +
                '">In Vorrat (+' +
                escapeHtml(qtyText) +
                ')</button>';

            return (
              '<li class="shopping-item' + (item.checked ? ' is-checked' : '') + '">' +
                '<div class="shopping-item-main">' +
                  '<input type="checkbox" class="shopping-checkbox" ' +
                    'data-action="shop-toggle" data-id="' + escapeHtml(item.id) + '"' +
                    (item.checked ? ' checked' : '') +
                    ' aria-label="' + escapeHtml(item.name) + ' als erledigt markieren">' +
                  '<div class="shopping-item-info">' +
                    '<div class="shopping-item-name">' +
                      '<span class="shopping-item-name-text">' + escapeHtml(item.name) + '</span>' +
                      '<span class="shopping-qty-pill">' + escapeHtml(qtyText) + '</span>' +
                    '</div>' +
                    (sourceLabels.length > 0
                      ? '<div class="shopping-sources">Aus Wochenplan: ' + escapeHtml(sourceLabels.join(' · ')) + '</div>'
                      : '') +
                  '</div>' +
                '</div>' +
                '<div class="shopping-item-controls">' +
                  inPantryAction +
                  '<button type="button" class="btn btn-danger-ghost btn-sm" data-action="shop-remove" data-id="' +
                    escapeHtml(item.id) +
                    '" title="Eintrag manuell entfernen">Entfernen</button>' +
                '</div>' +
              '</li>'
            );
          }).join('') +
          '</ul>';
      }

      return (
        '<section id="shopping-section" class="card shopping-section" aria-labelledby="shopping-heading">' +
          '<div class="shopping-header">' +
            '<div class="shopping-title-wrap">' +
              '<h2 id="shopping-heading" class="shopping-title">Einkaufsliste</h2>' +
              '<span class="badge ' + (openItems.length > 0 ? 'badge-danger' : 'badge-success') + '">' +
                openItems.length + ' offen' +
              '</span>' +
              (checkedItems.length > 0
                ? '<span class="badge badge-neutral">' + checkedItems.length + ' erledigt</span>'
                : '') +
            '</div>' +
            '<div class="shopping-actions">' +
              (checkedItems.length > 0
                ? '<button type="button" class="btn btn-sm" data-action="shop-clear-checked">Erledigte bereinigen</button>'
                : '') +
              (sortedItems.length > 0
                ? '<button type="button" class="btn btn-danger-ghost btn-sm" data-action="shop-clear-all">Liste leeren</button>'
                : '') +
            '</div>' +
          '</div>' +
          listHtml +
        '</section>'
      );
    }

    function renderDayNutritionSummaryHtml(dayEval, isMobile) {
      if (!dayEval || !dayEval.hasData) {
        return '<div class="day-nutr-empty">Keine Nährwerte</div>';
      }

      const defs = [
        { key: 'kalorien', shortLabel: 'kcal', fullLabel: 'Kalorien', unit: 'kcal' },
        { key: 'protein', shortLabel: 'P', fullLabel: 'Protein', unit: 'g' },
        { key: 'kohlenhydrate', shortLabel: 'KH', fullLabel: 'Kohlenhydrate', unit: 'g' },
        { key: 'fette', shortLabel: 'F', fullLabel: 'Fette', unit: 'g' }
      ];

      const rowsHtml = defs.map(function (def) {
        const m = dayEval.metrics[def.key];
        const statusCls = m.evaluated ? (' is-' + m.status) : ' is-neutral';
        const iconHtml = m.evaluated
          ? '<span class="day-nutr-icon" aria-label="' + (m.status === 'ok' ? 'Ziel erreicht' : 'Ziel verfehlt') + '">' +
              (m.status === 'ok' ? '✓' : '✗') +
            '</span>'
          : '';
        const actualText = U.formatNumber(m.actual);
        const targetText = m.target !== null ? U.formatNumber(m.target) : null;
        let valueHtml = '';
        if (isMobile) {
          valueHtml = targetText !== null
            ? '<strong>' + escapeHtml(actualText) + '</strong> / ' + escapeHtml(targetText) + ' ' + escapeHtml(def.unit)
            : '<strong>' + escapeHtml(actualText) + '</strong> ' + escapeHtml(def.unit);
        } else {
          const unitSuffix = def.key === 'kalorien' ? '' : def.unit;
          valueHtml = targetText !== null
            ? '<strong>' + escapeHtml(actualText) + '</strong>/' + escapeHtml(targetText) + escapeHtml(unitSuffix)
            : '<strong>' + escapeHtml(actualText) + '</strong> ' + escapeHtml(def.unit);
        }
        const pctHtml =
          m.target !== null && m.percent !== null && m.evaluated
            ? '<span class="day-nutr-pct">' + escapeHtml(U.formatNumber(m.percent)) + '%</span>'
            : '';

        const tooltip =
          def.fullLabel + ': ' + actualText +
          (targetText !== null ? ' / ' + targetText : '') + ' ' + def.unit +
          (m.percent !== null ? ' (' + U.formatNumber(m.percent) + ' %)' : '');

        return (
          '<div class="day-nutr-line' + statusCls + '" data-day-metric="' + escapeHtml(def.key) + '" data-metric-status="' + escapeHtml(m.status) + '" title="' + escapeHtml(tooltip) + '">' +
            '<span class="day-nutr-name">' + iconHtml + escapeHtml(isMobile ? def.fullLabel : def.shortLabel) + '</span>' +
            '<span class="day-nutr-val">' + valueHtml + (pctHtml ? ' ' + pctHtml : '') + '</span>' +
          '</div>'
        );
      }).join('');

      let dayBadgeHtml = '';
      if (dayEval.dayPassed === true) {
        dayBadgeHtml = '<div class="day-nutr-overall is-ok">Tagesziel erreicht</div>';
      } else if (dayEval.dayPassed === false) {
        dayBadgeHtml = '<div class="day-nutr-overall is-fail">Tagesziel verfehlt</div>';
      }

      return '<div class="day-nutr-summary">' + rowsHtml + dayBadgeHtml + '</div>';
    }

    function renderWochenplanView() {
      const state = controller.getState();
      const weekKey = uiState.activeWeekKey;
      const currentWeekKey = D.getCurrentWeekKey();
      const todayIso = D.getTodayIso();
      const weekInfo = D.getIsoWeekInfo(weekKey);
      const weekData = state.wochenplaene[weekKey] || Domain.createEmptyWeek(weekKey);

      let weekStatusBadge = '';
      if (weekKey === currentWeekKey) {
        weekStatusBadge = '<span class="badge badge-success">Aktuelle Woche</span>';
      } else if (weekKey < currentWeekKey) {
        weekStatusBadge = '<span class="badge badge-neutral">Vergangene Woche (Historie)</span>';
      } else {
        weekStatusBadge = '<span class="badge badge-warn">Zukünftige Woche</span>';
      }

      const historyKeys = Domain.getHistoryWeekKeys(state, weekKey);
      const historyOptions = historyKeys.map(function (wk) {
        const info = D.getIsoWeekInfo(wk);
        const wObj = state.wochenplaene[wk];
        const count = Domain.countPlannedSlotsInWeek(wObj);
        const range = D.formatWeekRange(wk);
        const suffix = count > 0 ? ' · ' + count + ' ' + (count === 1 ? 'Eintrag' : 'Einträge') : ' · leer';
        const marker = wk === currentWeekKey ? ' (Aktuell)' : '';
        return (
          '<option value="' + escapeHtml(wk) + '"' + (wk === weekKey ? ' selected' : '') + '>' +
            escapeHtml(info.label + ' · ' + range + suffix + marker) +
          '</option>'
        );
      }).join('');

      const openShoppingCount = state.einkaufsliste.filter(function (i) { return !i.checked; }).length;

      // Desktop Matrix Header
      const desktopDayHeaders = C.DAYS.map(function (day) {
        const dayIso = D.addDaysToIso(weekKey, day.offset);
        const isToday = dayIso === todayIso;
        return (
          '<th scope="col" class="' + (isToday ? 'is-today' : '') + '">' +
            escapeHtml(day.label) +
            '<span class="day-header-date">' + escapeHtml(D.formatGermanShortDate(dayIso)) + '</span>' +
          '</th>'
        );
      }).join('');

      // Desktop Matrix Rows (5 feste Slots)
      const desktopRows = C.FIXED_SLOTS.map(function (slot) {
        const cells = C.DAYS.map(function (day) {
          const dayIso = D.addDaysToIso(weekKey, day.offset);
          const isToday = dayIso === todayIso;
          const assignment =
            weekData.slots && weekData.slots[day.key] ? weekData.slots[day.key][slot.key] : null;
          return (
            '<td class="slot-cell' + (isToday ? ' is-today' : '') + '">' +
              renderSlotContentHtml(weekKey, day.key, slot.key, assignment, false) +
            '</td>'
          );
        }).join('');

        return (
          '<tr>' +
            '<th scope="row" class="slot-row-label">' + escapeHtml(slot.label) + '</th>' +
            cells +
          '</tr>'
        );
      }).join('');

      // Desktop Matrix Footer: Tageswerte (Kalorien, Protein, KH, Fett) im Vergleich zu Tageszielen
      const desktopNutritionCells = C.DAYS.map(function (day) {
        const dayIso = D.addDaysToIso(weekKey, day.offset);
        const isToday = dayIso === todayIso;
        const dayEval = Domain.calculateDayNutrition(state, weekKey, day.key);
        return (
          '<td class="day-nutr-cell' + (isToday ? ' is-today' : '') + '" data-day-nutr="' + escapeHtml(day.key) + '">' +
            renderDayNutritionSummaryHtml(dayEval, false) +
          '</td>'
        );
      }).join('');

      const desktopFooter =
        '<tfoot><tr class="week-nutr-footer-row">' +
          '<th scope="row" class="slot-row-label day-nutr-row-label">Tageswerte' +
            (state.ziele && state.ziele.nurKalorienBewerten
              ? '<span class="day-nutr-mode-hint">Nur kcal bewertet</span>'
              : '') +
          '</th>' +
          desktopNutritionCells +
        '</tr></tfoot>';

      // Mobile Day Jump Bar & Day Cards
      const mobileJumpPills = C.DAYS.map(function (day) {
        const dayIso = D.addDaysToIso(weekKey, day.offset);
        const isToday = dayIso === todayIso;
        return (
          '<a href="#day-card-' + escapeHtml(day.key) + '" class="day-jump-pill' + (isToday ? ' is-today' : '') + '" ' +
            'data-action="mobile-day-jump" data-day="' + escapeHtml(day.key) + '">' +
            escapeHtml(day.short) +
          '</a>'
        );
      }).join('');

      const mobileDayCards = C.DAYS.map(function (day) {
        const dayIso = D.addDaysToIso(weekKey, day.offset);
        const isToday = dayIso === todayIso;
        const dayEval = Domain.calculateDayNutrition(state, weekKey, day.key);
        const isCollapsed = uiState.collapsedMobileDays.has(day.key);
        const plannedCount = C.FIXED_SLOTS.reduce(function (acc, slot) {
          const assignment =
            weekData.slots && weekData.slots[day.key] ? weekData.slots[day.key][slot.key] : null;
          return acc + (assignment ? 1 : 0);
        }, 0);

        const slotRows = C.FIXED_SLOTS.map(function (slot) {
          const assignment =
            weekData.slots && weekData.slots[day.key] ? weekData.slots[day.key][slot.key] : null;
          return (
            '<div class="mobile-slot-row">' +
              '<div class="mobile-slot-name">' + escapeHtml(slot.label) + '</div>' +
              '<div class="mobile-slot-content">' +
                renderSlotContentHtml(weekKey, day.key, slot.key, assignment, true) +
              '</div>' +
            '</div>'
          );
        }).join('');

        return (
          '<article id="day-card-' + escapeHtml(day.key) + '" class="card mobile-day-card' + (isCollapsed ? ' is-collapsed' : '') + '">' +
            '<button type="button" class="mobile-day-header' + (isToday ? ' is-today' : '') + '" ' +
              'data-action="mobile-day-toggle" data-day="' + escapeHtml(day.key) + '" ' +
              'aria-expanded="' + (isCollapsed ? 'false' : 'true') + '">' +
              '<span class="mobile-day-header-left">' +
                '<span class="mobile-day-chevron" aria-hidden="true">' + (isCollapsed ? '▸' : '▾') + '</span>' +
                '<span>' + escapeHtml(day.label) + (isToday ? ' (Heute)' : '') + '</span>' +
              '</span>' +
              '<span class="mobile-day-header-right">' +
                (isCollapsed && plannedCount > 0
                  ? '<span class="badge badge-neutral">' + plannedCount + ' ' + (plannedCount === 1 ? 'Eintrag' : 'Einträge') + '</span>'
                  : '') +
                '<span>' + escapeHtml(D.formatGermanDate(dayIso)) + '</span>' +
              '</span>' +
            '</button>' +
            '<div class="mobile-day-body"' + (isCollapsed ? ' hidden' : '') + '>' +
              '<div class="mobile-slot-list">' + slotRows + '</div>' +
              '<div class="mobile-day-nutrition">' +
                '<div class="mobile-day-nutrition-title">Tageswerte' +
                  (state.ziele && state.ziele.nurKalorienBewerten ? ' (nur Kalorien bewertet)' : '') +
                '</div>' +
                renderDayNutritionSummaryHtml(dayEval, true) +
              '</div>' +
            '</div>' +
          '</article>'
        );
      }).join('');

      const noRecipesHint = state.rezepte.length === 0 && state.vorraete.length === 0
        ? '<div class="alert alert-info">Tipp: Lege unter <strong>Vorräte</strong> deine Nahrungsmittel und unter <strong>Rezepte</strong> deine Gerichte an – oder trage direkt über <strong>+ Eintragen</strong> eine Zutat in den Wochenplan ein.</div>'
        : '';

      mainEl.innerHTML =
        '<div class="card week-controls-bar">' +
          '<div class="week-nav-group">' +
            '<button type="button" class="btn btn-sm" data-action="week-prev" aria-label="Vorherige Woche">‹ Vorherige</button>' +
            '<div class="week-heading-block">' +
              '<div class="week-kw-line">' +
                '<span class="week-kw-title">' + escapeHtml(weekInfo.label) + '</span>' +
                weekStatusBadge +
              '</div>' +
              '<span class="week-range-text">' + escapeHtml(D.formatWeekRange(weekKey)) + '</span>' +
            '</div>' +
            '<button type="button" class="btn btn-sm" data-action="week-next" aria-label="Nächste Woche">Nächste ›</button>' +
            (weekKey !== currentWeekKey
              ? '<button type="button" class="btn btn-soft btn-sm" data-action="week-today">Aktuelle Woche</button>'
              : '') +
          '</div>' +
          '<div class="week-history-group">' +
            '<label for="week-history-select" class="form-label" style="margin:0;">Historie:</label>' +
            '<select id="week-history-select" class="select history-select" aria-label="Woche aus Historie wählen">' +
              historyOptions +
            '</select>' +
            (openShoppingCount > 0
              ? '<a href="#shopping-section" class="btn btn-danger-ghost btn-sm">Einkaufsliste (' + openShoppingCount + ')</a>'
              : '') +
          '</div>' +
        '</div>' +
        noRecipesHint +
        '<div class="mobile-day-jump" aria-label="Tage dieser Woche">' + mobileJumpPills + '</div>' +
        '<div class="card week-desktop-wrap">' +
          '<table class="week-matrix" aria-label="Wochenplan ' + escapeHtml(weekInfo.label) + '">' +
            '<thead><tr><th scope="col" class="col-slot-header">Slot</th>' + desktopDayHeaders + '</tr></thead>' +
            '<tbody>' + desktopRows + '</tbody>' +
            desktopFooter +
          '</table>' +
        '</div>' +
        '<div class="week-mobile-stack">' + mobileDayCards + '</div>' +
        renderShoppingSectionHtml(state);

      const historySelect = document.getElementById('week-history-select');
      if (historySelect) {
        historySelect.addEventListener('change', function () {
          uiState.activeWeekKey = historySelect.value;
          render();
        });
      }
    }

    // =========================================================================
    // TAB 2: Vorratsdatenbank
    // =========================================================================

    function getFilteredPantryItems(state) {
      const q = Domain.normalizeName(uiState.pantrySearch);
      return state.vorraete
        .filter(function (item) {
          if (q && Domain.normalizeName(item.name).indexOf(q) === -1) {
            return false;
          }
          if (uiState.pantryStatusFilter === 'in_stock' && item.menge <= U.EPSILON) {
            return false;
          }
          if (uiState.pantryStatusFilter === 'empty' && item.menge > U.EPSILON) {
            return false;
          }
          if (
            uiState.pantryFamilyFilter !== 'all' &&
            U.getUnitFamily(item.einheit) !== uiState.pantryFamilyFilter
          ) {
            return false;
          }
          return true;
        })
        .sort(function (a, b) {
          return a.name.localeCompare(b.name, 'de');
        });
    }

    function renderPantryListHtml(state) {
      const items = getFilteredPantryItems(state);
      if (state.vorraete.length === 0) {
        return (
          '<div class="empty-state">' +
            '<h3>Noch keine Vorräte eingetragen</h3>' +
            '<p>Lege deine vorhandenen Nahrungsmittel mit Menge und Einheit (g, kg, ml, l, Stück, Dosen) an.</p>' +
            '<button type="button" class="btn btn-primary" data-action="pantry-open-add">+ Erstes Nahrungsmittel anlegen</button>' +
          '</div>'
        );
      }
      if (items.length === 0) {
        return (
          '<div class="empty-state">' +
            '<h3>Keine passenden Vorräte gefunden</h3>' +
            '<p>Passe Suchbegriff oder Filter an.</p>' +
          '</div>'
        );
      }

      return (
        '<div class="pantry-grid">' +
        items.map(function (item) {
          const isEmpty = item.menge <= U.EPSILON;
          const purchaseUnit = Domain.getPantryPurchaseUnit(item);
          const shortPurchaseUnit =
            typeof U.getShortUnitLabel === 'function'
              ? U.getShortUnitLabel(purchaseUnit)
              : (purchaseUnit === 'Stück' ? 'Stk' : purchaseUnit === 'Dosen' ? 'Dos.' : purchaseUnit);
          const steps = U.getQuickStepsForUnit(purchaseUnit);
          const primaryStep = steps[0];
          const secondStep = steps[1] || steps[0];
          const familyLabel = U.getFamilyLabel(U.getUnitFamily(item.einheit));
          const nutr = Domain.normalizeNutrition(item.naehrwerte);
          const basisLabel = Domain.getNutritionBasisLabel(item.einheit, item.einheitsGroesse);
          const hasNutr = Domain.hasAnyNutrition(nutr);
          const isNutrExpanded = uiState.expandedPantryNutritionIds.has(item.id);

          const nutritionRowsHtml = C.NUTRITION_FIELDS.map(function (field) {
            const isEditingField =
              uiState.pantryEditingNutrition &&
              uiState.pantryEditingNutrition.itemId === item.id &&
              uiState.pantryEditingNutrition.fieldKey === field.key;
            const val = nutr[field.key];
            const valDisplay =
              typeof val === 'number' && Number.isFinite(val)
                ? U.formatNumber(val) + ' ' + field.unit
                : '—';

            if (isEditingField) {
              return (
                '<div class="nutr-row is-editing">' +
                  '<span class="nutr-label">' + escapeHtml(field.label) + '</span>' +
                  '<div class="nutr-inline-editor">' +
                    '<input type="text" inputmode="decimal" class="input nutr-inline-input" ' +
                      'data-nutr-inline-input="1" ' +
                      'data-id="' + escapeHtml(item.id) + '" ' +
                      'data-field="' + escapeHtml(field.key) + '" ' +
                      'value="' + escapeHtml(val !== null ? String(val) : '') + '" ' +
                      'placeholder="' + escapeHtml(field.unit) + '" ' +
                      'aria-label="' + escapeHtml(field.label) + ' in ' + escapeHtml(field.unit) + '">' +
                    '<button type="button" class="btn btn-primary btn-xs" ' +
                      'data-action="pantry-nutr-confirm" ' +
                      'data-id="' + escapeHtml(item.id) + '" ' +
                      'data-field="' + escapeHtml(field.key) + '">Bestätigen</button>' +
                    '<button type="button" class="btn btn-xs" ' +
                      'data-action="pantry-nutr-cancel" aria-label="Abbrechen">×</button>' +
                  '</div>' +
                '</div>'
              );
            }

            return (
              '<div class="nutr-row">' +
                '<span class="nutr-label">' + escapeHtml(field.label) + '</span>' +
                '<span class="nutr-value-wrap">' +
                  '<span class="nutr-value' + (val === null ? ' is-missing' : '') + '">' + escapeHtml(valDisplay) + '</span>' +
                  '<button type="button" class="nutr-edit-btn" ' +
                    'data-action="pantry-nutr-edit" ' +
                    'data-id="' + escapeHtml(item.id) + '" ' +
                    'data-field="' + escapeHtml(field.key) + '" ' +
                    'title="' + escapeHtml(field.label) + ' bearbeiten" ' +
                    'aria-label="' + escapeHtml(field.label) + ' für ' + escapeHtml(item.name) + ' bearbeiten">✎</button>' +
                '</span>' +
              '</div>'
            );
          }).join('');

          return (
            '<article class="card pantry-card' + (isEmpty ? ' is-empty' : '') + '">' +
              '<div class="pantry-card-top">' +
                '<div>' +
                  '<h3 class="pantry-name">' + escapeHtml(item.name) + '</h3>' +
                  '<span class="badge ' + (isEmpty ? 'badge-danger' : 'badge-neutral') + '">' +
                    escapeHtml(isEmpty ? 'Leer · ' + familyLabel : familyLabel) +
                  '</span>' +
                '</div>' +
                '<div class="pantry-qty">' + escapeHtml(U.formatQuantity(item.menge, item.einheit)) + '</div>' +
              '</div>' +
              '<div class="pantry-quick-row">' +
                '<button type="button" class="btn btn-xs" ' +
                  'data-action="pantry-quick-delta" data-id="' + escapeHtml(item.id) + '" data-delta="-' + primaryStep + '" data-unit="' + escapeHtml(purchaseUnit) + '" ' +
                  'title="−' + escapeHtml(U.formatNumber(primaryStep)) + ' ' + escapeHtml(purchaseUnit) + '"' +
                  (isEmpty ? ' disabled' : '') + '>' +
                  '−' + escapeHtml(U.formatNumber(primaryStep)) + ' ' + escapeHtml(shortPurchaseUnit) +
                '</button>' +
                '<button type="button" class="btn btn-soft btn-xs" ' +
                  'data-action="pantry-quick-delta" data-id="' + escapeHtml(item.id) + '" data-delta="' + primaryStep + '" data-unit="' + escapeHtml(purchaseUnit) + '" ' +
                  'title="+' + escapeHtml(U.formatNumber(primaryStep)) + ' ' + escapeHtml(purchaseUnit) + '">' +
                  '+' + escapeHtml(U.formatNumber(primaryStep)) + ' ' + escapeHtml(shortPurchaseUnit) +
                '</button>' +
                (secondStep !== primaryStep
                  ? '<button type="button" class="btn btn-soft btn-xs" ' +
                      'data-action="pantry-quick-delta" data-id="' + escapeHtml(item.id) + '" data-delta="' + secondStep + '" data-unit="' + escapeHtml(purchaseUnit) + '" ' +
                      'title="+' + escapeHtml(U.formatNumber(secondStep)) + ' ' + escapeHtml(purchaseUnit) + '">' +
                      '+' + escapeHtml(U.formatNumber(secondStep)) + ' ' + escapeHtml(shortPurchaseUnit) +
                    '</button>'
                  : '') +
                '<button type="button" class="btn btn-xs" data-action="pantry-open-adjust" data-id="' + escapeHtml(item.id) + '" title="Beliebige Menge auffüllen oder abziehen">' +
                  'Auffüllen …' +
                '</button>' +
              '</div>' +
              '<div class="pantry-nutr-box' + (isNutrExpanded ? ' is-expanded' : '') + '">' +
                '<button type="button" class="pantry-nutr-toggle" ' +
                  'data-action="pantry-nutr-toggle" ' +
                  'data-id="' + escapeHtml(item.id) + '" ' +
                  'aria-expanded="' + (isNutrExpanded ? 'true' : 'false') + '">' +
                  '<span class="pantry-nutr-toggle-label">' +
                    '<span class="pantry-nutr-chevron" aria-hidden="true">' + (isNutrExpanded ? '▾' : '▸') + '</span>' +
                    '<span>Nährwerte (' + escapeHtml(basisLabel) + ')</span>' +
                  '</span>' +
                  (nutr.quelle === 'openfoodfacts'
                    ? '<span class="badge badge-success">OpenFoodFacts</span>'
                    : (hasNutr ? '<span class="badge badge-neutral">Hinterlegt</span>' : '<span class="badge badge-neutral">Leer</span>')) +
                '</button>' +
                '<div class="pantry-nutr-list"' + (isNutrExpanded ? '' : ' hidden') + '>' + nutritionRowsHtml + '</div>' +
              '</div>' +
              '<div class="pantry-card-footer">' +
                '<button type="button" class="btn btn-sm" data-action="pantry-open-edit" data-id="' + escapeHtml(item.id) + '">Bearbeiten</button>' +
                '<button type="button" class="btn btn-danger-ghost btn-sm" data-action="pantry-delete" data-id="' + escapeHtml(item.id) + '">Löschen</button>' +
              '</div>' +
            '</article>'
          );
        }).join('') +
        '</div>'
      );
    }

    function renderVorratsView() {
      const state = controller.getState();
      mainEl.innerHTML =
        '<div class="section-header">' +
          '<div>' +
            '<h2 class="section-title">Vorratsdatenbank</h2>' +
            '<p class="section-subtitle">Vorhandene Nahrungsmittel in g, kg, ml, l, Stück oder Dosen (Bestand ist immer ≥ 0).</p>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" data-action="pantry-open-add">+ Nahrungsmittel anlegen</button>' +
        '</div>' +
        '<div class="toolbar">' +
          '<input type="search" id="pantry-search-input" class="input toolbar-search" ' +
            'placeholder="Vorräte durchsuchen …" value="' + escapeHtml(uiState.pantrySearch) + '" aria-label="Vorräte durchsuchen">' +
          '<select id="pantry-status-filter" class="select toolbar-select" aria-label="Nach Bestand filtern">' +
            '<option value="all"' + (uiState.pantryStatusFilter === 'all' ? ' selected' : '') + '>Alle Bestände</option>' +
            '<option value="in_stock"' + (uiState.pantryStatusFilter === 'in_stock' ? ' selected' : '') + '>Vorrätig (&gt; 0)</option>' +
            '<option value="empty"' + (uiState.pantryStatusFilter === 'empty' ? ' selected' : '') + '>Leer (0)</option>' +
          '</select>' +
          '<select id="pantry-family-filter" class="select toolbar-select" aria-label="Nach Einheitenart filtern">' +
            '<option value="all"' + (uiState.pantryFamilyFilter === 'all' ? ' selected' : '') + '>Alle Einheiten</option>' +
            '<option value="weight"' + (uiState.pantryFamilyFilter === 'weight' ? ' selected' : '') + '>Gewicht (g / kg)</option>' +
            '<option value="volume"' + (uiState.pantryFamilyFilter === 'volume' ? ' selected' : '') + '>Volumen (ml / l)</option>' +
            '<option value="count"' + (uiState.pantryFamilyFilter === 'count' ? ' selected' : '') + '>Stückzahl (Stück)</option>' +
            '<option value="can"' + (uiState.pantryFamilyFilter === 'can' ? ' selected' : '') + '>Dosen</option>' +
          '</select>' +
        '</div>' +
        '<div id="pantry-list-container">' + renderPantryListHtml(state) + '</div>';

      const searchEl = document.getElementById('pantry-search-input');
      const statusEl = document.getElementById('pantry-status-filter');
      const familyEl = document.getElementById('pantry-family-filter');
      const listContainer = document.getElementById('pantry-list-container');

      searchEl.addEventListener('input', function () {
        uiState.pantrySearch = searchEl.value;
        listContainer.innerHTML = renderPantryListHtml(controller.getState());
      });
      statusEl.addEventListener('change', function () {
        uiState.pantryStatusFilter = statusEl.value;
        listContainer.innerHTML = renderPantryListHtml(controller.getState());
      });
      familyEl.addEventListener('change', function () {
        uiState.pantryFamilyFilter = familyEl.value;
        listContainer.innerHTML = renderPantryListHtml(controller.getState());
      });
    }

    // =========================================================================
    // TAB 3: Rezeptverwaltung
    // =========================================================================

    function getFilteredRecipes(state) {
      const q = Domain.normalizeName(uiState.recipeSearch);
      return state.rezepte
        .filter(function (recipe) {
          if (!q) return true;
          if (Domain.normalizeName(recipe.titel).indexOf(q) !== -1) return true;
          if (Domain.normalizeName(recipe.beschreibung).indexOf(q) !== -1) return true;
          return (recipe.zutaten || []).some(function (z) {
            return Domain.normalizeName(z.name).indexOf(q) !== -1;
          });
        })
        .sort(function (a, b) {
          return a.titel.localeCompare(b.titel, 'de');
        });
    }

    function renderCalculatedNutritionBoxHtml(calc, heading) {
      if (!calc || !calc.hasData) {
        return (
          '<div class="recipe-nutr-box is-empty">' +
            '<div class="recipe-nutr-header">' +
              '<span>' + escapeHtml(heading || 'Nährwerte (gesamt)') + '</span>' +
              '<span class="recipe-nutr-note">Keine Nährwerte bei den Zutaten hinterlegt</span>' +
            '</div>' +
          '</div>'
        );
      }

      const cellsHtml = C.NUTRITION_FIELDS.map(function (f) {
        const v = calc.totals[f.key];
        const text = typeof v === 'number' && Number.isFinite(v)
          ? U.formatNumber(v) + ' ' + f.unit
          : '—';
        return (
          '<div class="recipe-nutr-cell">' +
            '<span class="recipe-nutr-cell-label">' + escapeHtml(f.shortLabel) + '</span>' +
            '<span class="recipe-nutr-cell-val">' + escapeHtml(text) + '</span>' +
          '</div>'
        );
      }).join('');

      const coverageNote =
        calc.coveredCount < calc.totalCount
          ? '<div class="recipe-nutr-coverage">Berechnet aus ' +
              calc.coveredCount +
              ' von ' +
              calc.totalCount +
              ' Zutaten' +
              (calc.missingIngredients.length > 0
                ? ' (ohne Nährwerte: ' + escapeHtml(calc.missingIngredients.join(', ')) + ')'
                : '') +
            '</div>'
          : '<div class="recipe-nutr-coverage">Berechnet aus allen ' + calc.totalCount + ' Zutaten</div>';

      return (
        '<div class="recipe-nutr-box">' +
          '<div class="recipe-nutr-header">' +
            '<span>' + escapeHtml(heading || 'Berechnete Nährwerte (gesamt)') + '</span>' +
          '</div>' +
          '<div class="recipe-nutr-grid">' + cellsHtml + '</div>' +
          coverageNote +
        '</div>'
      );
    }

    function renderRecipeListHtml(state) {
      const recipes = getFilteredRecipes(state);
      if (state.rezepte.length === 0) {
        return (
          '<div class="empty-state">' +
            '<h3>Noch keine Rezepte gespeichert</h3>' +
            '<p>Erstelle Rezepte mit Zutaten und benötigten Mengen, um sie im Wochenplan einzutragen.</p>' +
            '<button type="button" class="btn btn-primary" data-action="recipe-open-add">+ Erstes Rezept erstellen</button>' +
          '</div>'
        );
      }
      if (recipes.length === 0) {
        return (
          '<div class="empty-state">' +
            '<h3>Keine passenden Rezepte gefunden</h3>' +
            '<p>Suche nach Rezepttitel, Beschreibung oder Zutatenname.</p>' +
          '</div>'
        );
      }

      return (
        '<div class="recipe-grid">' +
        recipes.map(function (recipe) {
          let hasConflict = false;
          const distinctIngredientKeys = new Set();
          const missingIngredientKeys = new Set();
          const isExpanded = uiState.expandedRecipeIds.has(recipe.id);

          const ingredientsHtml = (recipe.zutaten || []).map(function (z) {
            const pantryItem = Domain.findPantryItemForIngredient(state, z.vorratId, z.name);
            const foodKey = pantryItem ? 'id:' + pantryItem.id : 'name:' + Domain.normalizeName(z.name);
            distinctIngredientKeys.add(foodKey);

            let statusClass = 'dot-short';
            let statusNote = 'nicht im Vorrat';
            let isConflict = false;

            if (pantryItem) {
              if (!Domain.isIngredientCompatibleWithPantry(z.einheit, pantryItem)) {
                isConflict = true;
                hasConflict = true;
                statusClass = 'dot-conflict';
                statusNote = 'Konflikt: Vorrat in ' + pantryItem.einheit;
              } else {
                const needBase = Domain.convertIngredientToPantryBase(z.menge, z.einheit, pantryItem).base;
                const availBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
                if (availBase + U.EPSILON >= needBase) {
                  statusClass = 'dot-ok';
                  statusNote = 'Vorrat: ' + U.formatQuantity(pantryItem.menge, pantryItem.einheit);
                } else {
                  statusClass = 'dot-short';
                  statusNote = 'Vorrat: ' + U.formatQuantity(pantryItem.menge, pantryItem.einheit);
                  missingIngredientKeys.add(foodKey);
                }
              }
            } else {
              missingIngredientKeys.add(foodKey);
            }

            return (
              '<li class="ingredient-list-item' + (isConflict ? ' is-conflict' : '') + '">' +
                '<span>' +
                  '<span class="ingredient-status-dot ' + statusClass + '" aria-hidden="true"></span>' +
                  '<strong>' + escapeHtml(U.formatQuantity(z.menge, z.einheit)) + '</strong> ' +
                  escapeHtml(z.name) +
                '</span>' +
                '<span style="font-size:0.76rem;color:inherit;opacity:0.85;">' + escapeHtml(statusNote) + '</span>' +
              '</li>'
            );
          }).join('');

          const distinctCount = distinctIngredientKeys.size || (recipe.zutaten || []).length;
          const missingCount = missingIngredientKeys.size;

          let availabilityClass = 'is-ok';
          let availabilityText = 'Alle Zutaten vorhanden';
          if (hasConflict) {
            availabilityClass = 'is-conflict';
            availabilityText =
              missingCount > 0
                ? missingCount + ' ' + (missingCount === 1 ? 'Zutat fehlt' : 'Zutaten fehlen') + ' · Einheitenkonflikt'
                : 'Einheitenkonflikt mit Vorrat';
          } else if (missingCount > 0) {
            availabilityClass = 'is-missing';
            availabilityText =
              missingCount === 1 ? '1 Zutat fehlt' : missingCount + ' Zutaten fehlen';
          }

          const nutritionCalc = isExpanded ? Domain.calculateRecipeNutrition(state, recipe) : null;

          return (
            '<article class="card recipe-card' + (isExpanded ? ' is-expanded' : ' is-collapsed') + '">' +
              '<button type="button" class="recipe-card-toggle" ' +
                'data-action="recipe-card-toggle" data-id="' + escapeHtml(recipe.id) + '" ' +
                'aria-expanded="' + (isExpanded ? 'true' : 'false') + '">' +
                '<div class="recipe-card-toggle-top">' +
                  '<h3 class="recipe-title">' + escapeHtml(recipe.titel) + '</h3>' +
                  '<span class="recipe-toggle-right">' +
                    '<span class="badge badge-neutral">' + distinctCount + ' ' + (distinctCount === 1 ? 'Zutat' : 'Zutaten') + '</span>' +
                    '<span class="recipe-toggle-chevron" aria-hidden="true">' + (isExpanded ? '▾' : '▸') + '</span>' +
                  '</span>' +
                '</div>' +
                '<div class="recipe-availability-line ' + availabilityClass + '">' +
                  '<span class="ingredient-status-dot ' +
                    (availabilityClass === 'is-ok' ? 'dot-ok' : (availabilityClass === 'is-conflict' ? 'dot-conflict' : 'dot-short')) +
                    '" aria-hidden="true"></span>' +
                  '<span>' + escapeHtml(availabilityText) + '</span>' +
                '</div>' +
              '</button>' +
              (isExpanded
                ? '<div class="recipe-card-details">' +
                    (recipe.beschreibung
                      ? '<p class="recipe-desc">' + escapeHtml(recipe.beschreibung) + '</p>'
                      : '') +
                    '<ul class="ingredient-list">' + ingredientsHtml + '</ul>' +
                    renderCalculatedNutritionBoxHtml(nutritionCalc, 'Berechnete Nährwerte (gesamt)') +
                    '<div class="recipe-card-footer">' +
                      '<button type="button" class="btn btn-soft btn-sm" data-action="recipe-quick-plan" data-id="' + escapeHtml(recipe.id) + '">In Wochenplan</button>' +
                      '<div style="display:flex;gap:0.4rem;">' +
                        '<button type="button" class="btn btn-sm" data-action="recipe-open-edit" data-id="' + escapeHtml(recipe.id) + '">Bearbeiten</button>' +
                        '<button type="button" class="btn btn-danger-ghost btn-sm" data-action="recipe-delete" data-id="' + escapeHtml(recipe.id) + '">Löschen</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>'
                : '') +
            '</article>'
          );
        }).join('') +
        '</div>'
      );
    }

    function renderRezepteView() {
      const state = controller.getState();
      mainEl.innerHTML =
        '<div class="section-header">' +
          '<div>' +
            '<h2 class="section-title">Rezeptverwaltung</h2>' +
            '<p class="section-subtitle">Verwalte Rezepte, Zutaten und Mengen mit automatischer Einheitenprüfung.</p>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" data-action="recipe-open-add">+ Neues Rezept</button>' +
        '</div>' +
        '<div class="toolbar">' +
          '<input type="search" id="recipe-search-input" class="input toolbar-search" ' +
            'placeholder="Rezepte oder Zutaten suchen …" value="' + escapeHtml(uiState.recipeSearch) + '" aria-label="Rezepte suchen">' +
        '</div>' +
        '<div id="recipe-list-container">' + renderRecipeListHtml(state) + '</div>';

      const searchEl = document.getElementById('recipe-search-input');
      const listContainer = document.getElementById('recipe-list-container');
      searchEl.addEventListener('input', function () {
        uiState.recipeSearch = searchEl.value;
        listContainer.innerHTML = renderRecipeListHtml(controller.getState());
      });
    }

    // =========================================================================
    // TAB 4: Ziele & Auswertung (Tagesziele + Woche / Monat / Jahr)
    // =========================================================================

    function renderPeriodEvaluationCardHtml(title, subtitle, evalData) {
      const metricDefs = [
        { key: 'kalorien', label: 'Kalorien', unit: 'kcal' },
        { key: 'protein', label: 'Protein', unit: 'g' },
        { key: 'kohlenhydrate', label: 'Kohlenhydrate', unit: 'g' },
        { key: 'fette', label: 'Fette', unit: 'g' }
      ];

      let heroHtml = '';
      if (!evalData.hasActiveGoals) {
        heroHtml =
          '<div class="eval-empty">Lege oben mindestens ein Tagesziel fest, um die Auswertung zu sehen.</div>';
      } else if (evalData.trackedDays === 0) {
        heroHtml =
          '<div class="eval-empty">In diesem Zeitraum sind noch keine Tage mit Nährwerten eingetragen.</div>';
      } else {
        const pct = evalData.percent !== null ? evalData.percent : 0;
        const barClass = pct >= 75 ? 'is-ok' : (pct >= 50 ? 'is-warn' : 'is-fail');
        heroHtml =
          '<div class="eval-hero">' +
            '<div class="eval-hero-numbers">' +
              '<span class="eval-abs">' + evalData.passedDays + ' / ' + evalData.trackedDays + ' Tage</span>' +
              '<span class="eval-pct">' + escapeHtml(U.formatNumber(pct)) + ' %</span>' +
            '</div>' +
            '<div class="eval-progress-track" aria-hidden="true">' +
              '<div class="eval-progress-fill ' + barClass + '" style="width:' + Math.min(100, Math.max(0, pct)) + '%;"></div>' +
            '</div>' +
            '<div class="eval-sub-counts">' +
              evalData.passedDays + ' erfüllt · ' + evalData.failedDays + ' verfehlt' +
              (evalData.onlyCaloriesMode ? ' · nur Kalorien bewertet' : '') +
            '</div>' +
          '</div>';
      }

      const breakdownHtml = metricDefs.map(function (def) {
        const m = evalData.perMetric[def.key];
        let rightHtml = '';
        if (!m.target) {
          rightHtml = '<span class="eval-metric-muted">kein Ziel</span>';
        } else if (!m.evaluated) {
          rightHtml = '<span class="eval-metric-muted">nicht bewertet</span>';
        } else if (m.total === 0) {
          rightHtml = '<span class="eval-metric-muted">0 / 0 (—)</span>';
        } else {
          rightHtml =
            '<span class="eval-metric-score"><strong>' + m.passed + ' / ' + m.total + '</strong> (' +
              escapeHtml(U.formatNumber(m.percent)) + ' %)</span>';
        }

        return (
          '<div class="eval-metric-row">' +
            '<span class="eval-metric-label">' + escapeHtml(def.label) +
              (m.target ? ' <small>(' + escapeHtml(U.formatNumber(m.target)) + ' ' + escapeHtml(def.unit) + ')</small>' : '') +
            '</span>' +
            rightHtml +
          '</div>'
        );
      }).join('');

      return (
        '<article class="card card-body eval-card" data-eval-period="' + escapeHtml(evalData.periodType) + '">' +
          '<div class="eval-card-head">' +
            '<div>' +
              '<h3 class="eval-card-title">' + escapeHtml(title) + '</h3>' +
              '<p class="eval-card-subtitle">' + escapeHtml(subtitle) + '</p>' +
            '</div>' +
            (evalData.onlyCaloriesMode
              ? '<span class="badge badge-warn">Nur Kalorien</span>'
              : '<span class="badge badge-neutral">Alle Ziele</span>') +
          '</div>' +
          heroHtml +
          '<div class="eval-metric-list">' + breakdownHtml + '</div>' +
        '</article>'
      );
    }

    function renderZieleView() {
      const state = controller.getState();
      const goals = Domain.normalizeGoals(state.ziele);
      const todayIso = D.getTodayIso();
      const currentWeekKey = D.getWeekKey(todayIso);
      const currentWeekInfo = D.getIsoWeekInfo(currentWeekKey);
      const todayDate = D.parseIsoDate(todayIso) || new Date();
      const monthName = todayDate.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
      const yearLabel = String(todayDate.getFullYear());

      const weekEval = Domain.evaluatePeriodGoals(state, 'week', todayIso);
      const monthEval = Domain.evaluatePeriodGoals(state, 'month', todayIso);
      const yearEval = Domain.evaluatePeriodGoals(state, 'year', todayIso);

      mainEl.innerHTML =
        '<div class="section-header">' +
          '<div>' +
            '<h2 class="section-title">Tagesziele &amp; Auswertung</h2>' +
            '<p class="section-subtitle">Lege deine angestrebten Tageswerte fest und sieh, wie oft du deine Ziele in Woche, Monat und Jahr erreicht hast.</p>' +
          '</div>' +
        '</div>' +
        '<section class="card card-body goals-form-card">' +
          '<div class="goals-card-top">' +
            '<div>' +
              '<h3 style="margin:0 0 0.2rem;">Tagesziele festlegen</h3>' +
              '<p class="section-subtitle" style="margin:0;">Kalorien: ≤ Ziel = gut, &gt; Ziel = schlecht · Protein: ≥ 75 % (mehr immer ok) · Kohlenhydrate: ≤ 125 % (weniger immer ok) · Fette: ±25 % ok.</p>' +
            '</div>' +
            '<button type="button" id="toggle-calories-only-btn" class="btn ' +
              (goals.nurKalorienBewerten ? 'btn-primary' : 'btn-soft') + '" ' +
              'data-action="toggle-calories-only" aria-pressed="' + (goals.nurKalorienBewerten ? 'true' : 'false') + '">' +
              'Nur Kalorien bewerten: ' + (goals.nurKalorienBewerten ? 'AN' : 'AUS') +
            '</button>' +
          '</div>' +
          (goals.nurKalorienBewerten
            ? '<div class="alert alert-info" style="margin:0.85rem 0 0;">Aktiv: Nur die <strong>Kalorien</strong> fließen in die Bewertung ein. In der Wochenübersicht bleiben Protein, Kohlenhydrate und Fette pro Tag weiterhin sichtbar, aber ohne Bewertung.</div>'
            : '') +
          '<form id="goals-form" novalidate style="margin-top:0.95rem;">' +
            '<div id="goals-form-error" class="alert alert-error" hidden></div>' +
            '<div class="goals-inputs-grid">' +
              '<div class="form-group" style="margin-bottom:0;">' +
                '<label class="form-label" for="goal-kalorien">Kalorien (kcal / Tag)</label>' +
                '<input type="number" id="goal-kalorien" class="input" min="1" step="any" placeholder="z. B. 2000" value="' +
                  escapeHtml(goals.kalorien !== null ? String(goals.kalorien) : '') + '">' +
                '<span class="goal-hint">Weniger oder gleich Ziel = gut</span>' +
              '</div>' +
              '<div class="form-group" style="margin-bottom:0;">' +
                '<label class="form-label" for="goal-protein">Protein (g / Tag)</label>' +
                '<input type="number" id="goal-protein" class="input" min="1" step="any" placeholder="z. B. 120" value="' +
                  escapeHtml(goals.protein !== null ? String(goals.protein) : '') + '">' +
                '<span class="goal-hint">Ab −25 % ok, mehr immer gut</span>' +
              '</div>' +
              '<div class="form-group" style="margin-bottom:0;">' +
                '<label class="form-label" for="goal-kohlenhydrate">Kohlenhydrate (g / Tag)</label>' +
                '<input type="number" id="goal-kohlenhydrate" class="input" min="1" step="any" placeholder="z. B. 220" value="' +
                  escapeHtml(goals.kohlenhydrate !== null ? String(goals.kohlenhydrate) : '') + '">' +
                '<span class="goal-hint">Bis +25 % ok, weniger immer gut</span>' +
              '</div>' +
              '<div class="form-group" style="margin-bottom:0;">' +
                '<label class="form-label" for="goal-fette">Fette (g / Tag)</label>' +
                '<input type="number" id="goal-fette" class="input" min="1" step="any" placeholder="z. B. 70" value="' +
                  escapeHtml(goals.fette !== null ? String(goals.fette) : '') + '">' +
                '<span class="goal-hint">±25 % Abweichung ok</span>' +
              '</div>' +
            '</div>' +
            '<div style="margin-top:0.95rem;display:flex;justify-content:flex-end;">' +
              '<button type="submit" class="btn btn-primary">Tagesziele speichern</button>' +
            '</div>' +
          '</form>' +
        '</section>' +
        '<div class="eval-grid">' +
          renderPeriodEvaluationCardHtml('Diese Woche', currentWeekInfo.label + ' · ' + D.formatWeekRange(currentWeekKey), weekEval) +
          renderPeriodEvaluationCardHtml('Dieser Monat', monthName, monthEval) +
          renderPeriodEvaluationCardHtml('Dieses Jahr', 'Kalenderjahr ' + yearLabel, yearEval) +
        '</div>';

      const form = document.getElementById('goals-form');
      const errBox = document.getElementById('goals-form-error');
      if (form) {
        form.addEventListener('submit', function (ev) {
          ev.preventDefault();
          const res = controller.updateNutritionGoals({
            kalorien: document.getElementById('goal-kalorien').value,
            protein: document.getElementById('goal-protein').value,
            kohlenhydrate: document.getElementById('goal-kohlenhydrate').value,
            fette: document.getElementById('goal-fette').value
          });
          if (!res.ok) {
            errBox.hidden = false;
            errBox.textContent = res.error;
            return;
          }
          errBox.hidden = true;
        });
      }
    }

    // =========================================================================
    // TAB 5: Backup & Daten (JSON-Export & JSON-Import)
    // =========================================================================

    function renderBackupView() {
      const state = controller.getState();
      const storageStatus = controller.getStorageStatus();
      const pwaStatus = typeof controller.getPwaStatus === 'function' ? controller.getPwaStatus() : { active: false, note: '' };
      const weekKeys = Object.keys(state.wochenplaene || {});
      const plannedWeeks = weekKeys.filter(function (wk) {
        return Domain.countPlannedSlotsInWeek(state.wochenplaene[wk]) > 0;
      }).length;

      const importErrorsHtml =
        uiState.importErrors.length > 0
          ? '<div class="alert alert-error" role="alert"><strong>Import abgebrochen – Datei ist ungültig:</strong><ul>' +
            uiState.importErrors.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') +
            '</ul></div>'
          : '';

      mainEl.innerHTML =
        '<div class="section-header">' +
          '<div>' +
            '<h2 class="section-title">Backup &amp; Lokale Daten</h2>' +
            '<p class="section-subtitle">Sichere regelmäßig deine lokalen Daten als JSON-Datei oder spiele ein vorhandenes Backup wieder ein.</p>' +
          '</div>' +
        '</div>' +
        '<div class="alert alert-warn" role="note">' +
          '<strong>Wichtiger Hinweis:</strong> Alle deine Daten (Vorräte, Rezepte, Wochenpläne, Einkaufsliste und Ziele) werden ausschließlich lokal in diesem Browser gespeichert. ' +
          '<strong>Wenn du Cookies bzw. Websitedaten löschst, den Browser wechselst oder das Gerät zurücksetzt, sind alle Daten unwiderruflich weg.</strong> ' +
          'Erstelle deshalb bitte regelmäßig ein JSON-Backup!' +
        '</div>' +
        '<div class="backup-grid">' +
          '<section class="card card-body">' +
            '<h3 style="margin:0 0 0.35rem;">JSON-Export</h3>' +
            '<p class="section-subtitle">Lädt alle Vorräte, Rezepte, historischen &amp; aktuellen Wochenpläne, Einkaufsliste und Ziele als Backup-Datei herunter – ideal als regelmäßige Sicherung oder für den Umzug auf einen anderen Browser bzw. ein anderes Gerät (Schema v' + C.SCHEMA_VERSION + ').</p>' +
            '<div class="stats-grid">' +
              '<div class="stat-box"><div class="stat-value">' + state.vorraete.length + '</div><div class="stat-label">Vorräte</div></div>' +
              '<div class="stat-box"><div class="stat-value">' + state.rezepte.length + '</div><div class="stat-label">Rezepte</div></div>' +
              '<div class="stat-box"><div class="stat-value">' + plannedWeeks + '</div><div class="stat-label">Geplante Wochen</div></div>' +
              '<div class="stat-box"><div class="stat-value">' + state.einkaufsliste.length + '</div><div class="stat-label">Einkaufsliste</div></div>' +
            '</div>' +
            '<button type="button" class="btn btn-primary" data-action="backup-export">JSON-Backup herunterladen</button>' +
          '</section>' +
          '<section class="card card-body">' +
            '<h3 style="margin:0 0 0.35rem;">JSON-Import</h3>' +
            '<p class="section-subtitle" style="margin-bottom:0.85rem;">Stellt deine gesicherten Daten aus einer exportierten JSON-Datei wieder her (z. B. nach einem Browserwechsel oder Datenverlust). Vor dem Überschreiben wird eine Sicherheitsabfrage angezeigt.</p>' +
            importErrorsHtml +
            '<div class="file-input-box">' +
              '<label for="json-import-file" class="form-label" style="margin:0;">Backup-Datei (.json) auswählen:</label>' +
              '<input type="file" id="json-import-file" accept=".json,application/json">' +
            '</div>' +
          '</section>' +
          '<section class="card card-body">' +
            '<h3 style="margin:0 0 0.35rem;">Lokaler Speicherstatus</h3>' +
            '<p class="section-subtitle" style="margin-bottom:0.85rem;">Deine Daten verlassen diesen Browser nicht automatisch – beim Löschen von Cookies/Websitedaten oder einem Browserwechsel gehen sie ohne Backup verloren.</p>' +
            '<div style="display:flex;flex-direction:column;gap:0.45rem;font-size:0.9rem;">' +
              '<div><strong>Speicher-Engine:</strong> ' +
                (storageStatus.mode === 'indexeddb'
                  ? '<span class="badge badge-success">IndexedDB aktiv</span>'
                  : '<span class="badge badge-warn">Arbeitsspeicher-Fallback</span>') +
              '</div>' +
              '<div><strong>PWA / Offline-Cache:</strong> ' +
                (pwaStatus.active
                  ? '<span class="badge badge-success">Aktiv (Offline-bereit)</span>'
                  : '<span class="badge badge-neutral">' + escapeHtml(pwaStatus.note || 'Wird initialisiert …') + '</span>') +
              '</div>' +
              '<div><strong>Datenbank:</strong> <code>' + escapeHtml(C.DB_NAME) + '</code> (Schema v' + C.SCHEMA_VERSION + ')</div>' +
              '<div><strong>Zuletzt gespeichert:</strong> ' +
                (storageStatus.lastSavedAt
                  ? escapeHtml(new Date(storageStatus.lastSavedAt).toLocaleString('de-DE'))
                  : 'Noch keine Änderung in dieser Sitzung') +
              '</div>' +
            '</div>' +
          '</section>' +
        '</div>';

      const fileInput = document.getElementById('json-import-file');
      if (fileInput) {
        fileInput.addEventListener('change', function () {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = function () {
            try {
              const parsedJson = JSON.parse(String(reader.result || ''));
              const validation = Domain.validateAndParseImport(parsedJson);
              if (!validation.ok) {
                uiState.importErrors = validation.errors;
                renderBackupView();
                return;
              }
              uiState.importErrors = [];
              openImportConfirmModal(validation, file.name);
            } catch (err) {
              uiState.importErrors = ['Die ausgewählte Datei enthält kein gültiges JSON (' + err.message + ').'];
              renderBackupView();
            } finally {
              fileInput.value = '';
            }
          };
          reader.onerror = function () {
            uiState.importErrors = ['Die Datei konnte im Browser nicht gelesen werden.'];
            renderBackupView();
          };
          reader.readAsText(file, 'UTF-8');
        });
      }
    }

    // =========================================================================
    // Modals Infrastructure
    // =========================================================================

    function closeModal() {
      uiState.modal = null;
      modalRoot.hidden = true;
      modalRoot.innerHTML = '';
    }

    function openModalHtml(title, bodyHtml, footerHtml) {
      modalRoot.hidden = false;
      modalRoot.innerHTML =
        '<div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title-heading">' +
          '<div class="modal-header">' +
            '<h3 id="modal-title-heading" class="modal-title">' + escapeHtml(title) + '</h3>' +
            '<button type="button" class="modal-close-btn" data-action="modal-close" aria-label="Dialog schließen">×</button>' +
          '</div>' +
          '<div class="modal-body">' + bodyHtml + '</div>' +
          (footerHtml ? '<div class="modal-footer">' + footerHtml + '</div>' : '') +
        '</div>';

      const firstFocus = modalRoot.querySelector('input, select, textarea, button.btn-primary');
      if (firstFocus && typeof firstFocus.focus === 'function') {
        firstFocus.focus();
      }
    }

    modalRoot.addEventListener('click', function (ev) {
      if (ev.target === modalRoot) {
        closeModal();
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !modalRoot.hidden) {
        closeModal();
      }
    });

    // =========================================================================
    // Modal: Confirm Dialog
    // =========================================================================

    function openConfirmModal(opts) {
      const confirmClass = opts.danger ? 'btn-danger' : 'btn-primary';
      openModalHtml(
        opts.title,
        opts.html || '<p style="margin:0;">' + escapeHtml(opts.message) + '</p>',
        '<button type="button" class="btn" data-action="modal-close">Abbrechen</button>' +
        '<button type="button" class="btn ' + confirmClass + '" id="modal-confirm-ok">' +
          escapeHtml(opts.confirmLabel || 'Bestätigen') +
        '</button>'
      );
      const okBtn = document.getElementById('modal-confirm-ok');
      okBtn.addEventListener('click', function () {
        closeModal();
        if (typeof opts.onConfirm === 'function') {
          opts.onConfirm();
        }
      });
    }

    function openImportConfirmModal(validation, fileName) {
      const m = validation.meta;
      const exportedText = m.exportedAt
        ? new Date(m.exportedAt).toLocaleString('de-DE')
        : 'Unbekannt';

      const html =
        '<div class="alert alert-warn">' +
          '<strong>Achtung:</strong> Alle aktuellen lokalen Daten (Vorräte, Rezepte, alle Wochenpläne und Einkaufsliste) werden vollständig durch diese Datei ersetzt.' +
        '</div>' +
        '<p style="margin:0 0 0.7rem;font-size:0.9rem;">Datei: <strong>' + escapeHtml(fileName) + '</strong> (Schema v' + m.schemaVersion + ', Export: ' + escapeHtml(exportedText) + ')</p>' +
        '<div class="stats-grid">' +
          '<div class="stat-box"><div class="stat-value">' + m.vorraeteCount + '</div><div class="stat-label">Vorräte</div></div>' +
          '<div class="stat-box"><div class="stat-value">' + m.rezepteCount + '</div><div class="stat-label">Rezepte</div></div>' +
          '<div class="stat-box"><div class="stat-value">' + m.plannedWeeksCount + '</div><div class="stat-label">Geplante Wochen</div></div>' +
          '<div class="stat-box"><div class="stat-value">' + m.einkaufslisteCount + '</div><div class="stat-label">Einkaufsliste</div></div>' +
        '</div>';

      openConfirmModal({
        title: 'Backup importieren & Daten überschreiben?',
        html: html,
        confirmLabel: 'Ja, lokale Daten überschreiben',
        danger: true,
        onConfirm: function () {
          controller.replaceEntireState(validation.state, 'JSON-Backup erfolgreich importiert.');
        }
      });
    }

    // =========================================================================
    // Modal: Vorrat Anlegen / Bearbeiten (inkl. OpenFoodFacts-Suche & Nährwerte)
    // =========================================================================

    function openPantryFormModal(existingItem) {
      const isEdit = Boolean(existingItem);
      const nutritionDraft = Domain.normalizeNutrition(isEdit ? existingItem.naehrwerte : null);
      let activeModalEditField = null;
      let selectedOffProduct = null;
      let offScaleNote = '';
      let offSearchAbort = null;
      let offResults = [];

      const initialUnit = isEdit ? existingItem.einheit : 'g';
      const initialUnitSize = isEdit && Domain.hasValidUnitSize(existingItem)
        ? existingItem.einheitsGroesse
        : null;
      const showInitialUnitSize = Domain.isDiscreteUnit(initialUnit);
      const initialSizeUnit = initialUnitSize ? initialUnitSize.einheit : 'g';

      const bodyHtml =
        '<form id="pantry-form" novalidate>' +
          '<div id="pantry-form-error" class="alert alert-error" hidden></div>' +
          '<div class="off-search-panel">' +
            '<label class="form-label" for="off-search-input">Bei OpenFoodFacts suchen (Produktname oder Barcode)</label>' +
            '<div class="off-search-row">' +
              '<input type="search" id="off-search-input" class="input" placeholder="z. B. Haferflocken, Milch 3,5% oder Barcode …">' +
              '<button type="button" id="off-search-btn" class="btn btn-soft">Suchen</button>' +
            '</div>' +
            '<div id="off-search-status" class="off-search-status" hidden></div>' +
            '<div id="off-results-list" class="off-results-list" hidden></div>' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="pf-name">Name des Nahrungsmittels *</label>' +
            '<input type="text" id="pf-name" class="input" required placeholder="z. B. Mehl, Milch, Eier" value="' +
              escapeHtml(isEdit ? existingItem.name : '') + '">' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group">' +
              '<label class="form-label" for="pf-menge">Menge (≥ 0) *</label>' +
              '<input type="number" id="pf-menge" class="input" required min="0" step="any" value="' +
                escapeHtml(isEdit ? String(existingItem.menge) : '0') + '">' +
            '</div>' +
            '<div class="form-group">' +
              '<label class="form-label" for="pf-einheit">Einheit *</label>' +
              '<select id="pf-einheit" class="select">' +
                unitOptionsHtml(initialUnit) +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div id="pf-unit-size-box" class="unit-size-box"' + (showInitialUnitSize ? '' : ' hidden') + '>' +
            '<label id="pf-unit-size-label" class="form-label" for="pf-unit-size-val">' +
              (initialUnit === 'Dosen' ? 'Gewicht / Volumen pro Dose *' : 'Gewicht / Volumen pro Stück') +
            '</label>' +
            '<div class="form-row">' +
              '<input type="number" id="pf-unit-size-val" class="input" min="0.001" step="any" ' +
                'placeholder="z. B. 200" value="' + escapeHtml(initialUnitSize ? String(initialUnitSize.menge) : '') + '">' +
              '<select id="pf-unit-size-unit" class="select" aria-label="Einheit pro Stück/Dose (g oder ml)">' +
                '<option value="g"' + (initialSizeUnit === 'g' ? ' selected' : '') + '>g</option>' +
                '<option value="ml"' + (initialSizeUnit === 'ml' ? ' selected' : '') + '>ml</option>' +
              '</select>' +
            '</div>' +
            '<div id="pf-unit-size-note" class="unit-size-note"' + (initialUnit === 'Dosen' ? '' : ' hidden') + '>' +
              '* Abtropfgewicht wenn nötig' +
            '</div>' +
          '</div>' +
          '<div class="modal-nutr-section">' +
            '<div class="pantry-nutr-header" style="margin-bottom:0.45rem;">' +
              '<span id="pf-nutr-basis-label">Nährwerte (' + escapeHtml(Domain.getNutritionBasisLabel(initialUnit, initialUnitSize)) + ')</span>' +
              '<span id="pf-nutr-source-badge"></span>' +
            '</div>' +
            '<div id="pf-nutr-note" class="alert alert-info" style="font-size:0.82rem;padding:0.5rem 0.7rem;" hidden></div>' +
            '<div id="pf-nutr-list" class="pantry-nutr-list"></div>' +
          '</div>' +
        '</form>';

      const footerHtml =
        '<button type="button" class="btn" data-action="modal-close">Abbrechen</button>' +
        '<button type="submit" form="pantry-form" class="btn btn-primary">' +
          (isEdit ? 'Speichern' : 'Anlegen') +
        '</button>';

      openModalHtml(isEdit ? 'Vorrat bearbeiten' : 'Neues Nahrungsmittel', bodyHtml, footerHtml);

      const form = document.getElementById('pantry-form');
      const errBox = document.getElementById('pantry-form-error');
      const nameInput = document.getElementById('pf-name');
      const unitSelect = document.getElementById('pf-einheit');
      const unitSizeBox = document.getElementById('pf-unit-size-box');
      const unitSizeLabel = document.getElementById('pf-unit-size-label');
      const unitSizeValInput = document.getElementById('pf-unit-size-val');
      const unitSizeUnitSelect = document.getElementById('pf-unit-size-unit');
      const unitSizeNote = document.getElementById('pf-unit-size-note');
      const offInput = document.getElementById('off-search-input');
      const offBtn = document.getElementById('off-search-btn');
      const offStatus = document.getElementById('off-search-status');
      const offListEl = document.getElementById('off-results-list');
      const nutrBasisEl = document.getElementById('pf-nutr-basis-label');
      const nutrSourceEl = document.getElementById('pf-nutr-source-badge');
      const nutrNoteEl = document.getElementById('pf-nutr-note');
      const nutrListEl = document.getElementById('pf-nutr-list');

      function getCurrentUnitSizeDraft() {
        if (!Domain.isDiscreteUnit(unitSelect.value)) {
          return null;
        }
        const raw = unitSizeValInput.value.trim();
        if (!raw) return null;
        const parsed = U.parseQuantityInput(raw);
        return {
          menge: Number.isFinite(parsed) && parsed > 0 ? parsed : raw,
          einheit: unitSizeUnitSelect.value === 'ml' ? 'ml' : 'g'
        };
      }

      function syncUnitSizeVisibility() {
        const u = unitSelect.value;
        const isDisc = Domain.isDiscreteUnit(u);
        unitSizeBox.hidden = !isDisc;
        if (isDisc) {
          unitSizeLabel.textContent =
            u === 'Dosen' ? 'Gewicht / Volumen pro Dose *' : 'Gewicht / Volumen pro Stück';
          unitSizeNote.hidden = u !== 'Dosen';
        }
      }

      function renderModalNutritionList() {
        const sizeDraft = getCurrentUnitSizeDraft();
        const validSize =
          sizeDraft && typeof sizeDraft.menge === 'number' && sizeDraft.menge > 0 ? sizeDraft : null;
        nutrBasisEl.textContent = 'Nährwerte (' + Domain.getNutritionBasisLabel(unitSelect.value, validSize) + ')';
        if (nutritionDraft.quelle === 'openfoodfacts') {
          nutrSourceEl.innerHTML = '<span class="badge badge-success">OpenFoodFacts</span>';
        } else if (Domain.hasAnyNutrition(nutritionDraft)) {
          nutrSourceEl.innerHTML = '<span class="badge badge-neutral">Manuell</span>';
        } else {
          nutrSourceEl.innerHTML = '<span class="badge badge-neutral">Optional</span>';
        }

        if (offScaleNote) {
          nutrNoteEl.hidden = false;
          nutrNoteEl.textContent = offScaleNote;
        } else {
          nutrNoteEl.hidden = true;
          nutrNoteEl.textContent = '';
        }

        nutrListEl.innerHTML = C.NUTRITION_FIELDS.map(function (field) {
          const val = nutritionDraft[field.key];
          const isEditingThis = activeModalEditField === field.key;
          if (isEditingThis) {
            return (
              '<div class="nutr-row is-editing">' +
                '<span class="nutr-label">' + escapeHtml(field.label) + '</span>' +
                '<div class="nutr-inline-editor">' +
                  '<input type="text" inputmode="decimal" class="input nutr-inline-input" ' +
                    'id="pf-nutr-edit-input" value="' + escapeHtml(val !== null ? String(val) : '') + '" ' +
                    'placeholder="' + escapeHtml(field.unit) + '" ' +
                    'aria-label="' + escapeHtml(field.label) + '">' +
                  '<button type="button" class="btn btn-primary btn-xs" data-pf-nutr-confirm="' + escapeHtml(field.key) + '">Bestätigen</button>' +
                  '<button type="button" class="btn btn-xs" data-pf-nutr-cancel="1" aria-label="Abbrechen">×</button>' +
                '</div>' +
              '</div>'
            );
          }

          const valDisplay =
            typeof val === 'number' && Number.isFinite(val)
              ? U.formatNumber(val) + ' ' + field.unit
              : '—';
          return (
            '<div class="nutr-row">' +
              '<span class="nutr-label">' + escapeHtml(field.label) + '</span>' +
              '<span class="nutr-value-wrap">' +
                '<span class="nutr-value' + (val === null ? ' is-missing' : '') + '">' + escapeHtml(valDisplay) + '</span>' +
                '<button type="button" class="nutr-edit-btn" data-pf-nutr-edit="' + escapeHtml(field.key) + '" ' +
                  'title="' + escapeHtml(field.label) + ' bearbeiten" ' +
                  'aria-label="' + escapeHtml(field.label) + ' bearbeiten">✎</button>' +
              '</span>' +
            '</div>'
          );
        }).join('');

        if (activeModalEditField) {
          const inp = document.getElementById('pf-nutr-edit-input');
          if (inp) {
            inp.focus();
            inp.select();
          }
        }
      }

      function commitModalNutrientEdit(fieldKey) {
        const inp = document.getElementById('pf-nutr-edit-input');
        if (!inp) return;
        const raw = inp.value.trim();
        if (raw === '') {
          nutritionDraft[fieldKey] = null;
        } else {
          const num = U.parseQuantityInput(raw);
          if (!Number.isFinite(num) || num < 0) {
            errBox.hidden = false;
            errBox.textContent = 'Bitte gib eine gültige Zahl ≥ 0 ein (oder leer lassen).';
            return;
          }
          nutritionDraft[fieldKey] = U.roundAmount(num, 2);
          if (!nutritionDraft.quelle) {
            nutritionDraft.quelle = 'manuell';
          }
        }
        errBox.hidden = true;
        activeModalEditField = null;
        renderModalNutritionList();
      }

      nutrListEl.addEventListener('click', function (ev) {
        const editBtn = ev.target.closest('[data-pf-nutr-edit]');
        if (editBtn) {
          activeModalEditField = editBtn.dataset.pfNutrEdit;
          renderModalNutritionList();
          return;
        }
        const confirmBtn = ev.target.closest('[data-pf-nutr-confirm]');
        if (confirmBtn) {
          commitModalNutrientEdit(confirmBtn.dataset.pfNutrConfirm);
          return;
        }
        if (ev.target.closest('[data-pf-nutr-cancel]')) {
          activeModalEditField = null;
          renderModalNutritionList();
        }
      });

      nutrListEl.addEventListener('keydown', function (ev) {
        if (ev.target && ev.target.id === 'pf-nutr-edit-input') {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            if (activeModalEditField) {
              commitModalNutrientEdit(activeModalEditField);
            }
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            activeModalEditField = null;
            renderModalNutritionList();
          }
        }
      });

      function applyOffProduct(product) {
        selectedOffProduct = product;
        if (Domain.isDiscreteUnit(unitSelect.value) && !unitSizeValInput.value.trim()) {
          if (unitSelect.value === 'Dosen' && product.packageGrams && product.packageGrams > 0) {
            unitSizeValInput.value = String(product.packageGrams);
            unitSizeUnitSelect.value = product.packageMeasureUnit === 'ml' ? 'ml' : 'g';
          } else if (unitSelect.value === 'Stück' && product.servingQuantity && product.servingQuantity > 0) {
            unitSizeValInput.value = String(product.servingQuantity);
            unitSizeUnitSelect.value = 'g';
          }
        }
        const sizeDraft = getCurrentUnitSizeDraft();
        const hasExplicitSize = Boolean(sizeDraft && typeof sizeDraft.menge === 'number' && sizeDraft.menge > 0);
        const scaled = OFF.scaleNutrientsForUnit(product, unitSelect.value, hasExplicitSize);
        C.NUTRITION_FIELDS.forEach(function (f) {
          nutritionDraft[f.key] = scaled.naehrwerte[f.key];
        });
        nutritionDraft.quelle = 'openfoodfacts';
        nutritionDraft.offCode = scaled.naehrwerte.offCode;
        nutritionDraft.offProduktName = scaled.naehrwerte.offProduktName;
        offScaleNote = scaled.note;

        if (!nameInput.value.trim() || nameInput.dataset.fromOff === '1') {
          nameInput.value = product.name;
          nameInput.dataset.fromOff = '1';
        }

        offListEl.hidden = true;
        offStatus.hidden = false;
        offStatus.className = 'off-search-status is-success';
        offStatus.textContent = 'Übernommen: ' + product.name + (product.brand ? ' (' + product.brand + ')' : '');
        renderModalNutritionList();
      }

      function runOffSearch() {
        const q = offInput.value.trim();
        if (q.length < 2) {
          offStatus.hidden = false;
          offStatus.className = 'off-search-status is-error';
          offStatus.textContent = 'Bitte gib mindestens 2 Zeichen oder einen Barcode ein.';
          offListEl.hidden = true;
          return;
        }
        if (offSearchAbort) {
          offSearchAbort.abort();
        }
        offSearchAbort = typeof AbortController === 'function' ? new AbortController() : null;
        offStatus.hidden = false;
        offStatus.className = 'off-search-status';
        offStatus.textContent = 'Suche bei OpenFoodFacts …';
        offListEl.hidden = true;
        offBtn.disabled = true;

        OFF.searchProducts(q, offSearchAbort ? offSearchAbort.signal : undefined).then(function (res) {
          offBtn.disabled = false;
          if (res.aborted) return;
          if (!res.ok) {
            offStatus.hidden = false;
            offStatus.className = 'off-search-status is-error';
            offStatus.textContent = res.error || 'Suche fehlgeschlagen.';
            offListEl.hidden = true;
            return;
          }

          offResults = res.products || [];
          if (offResults.length === 0) {
            offStatus.hidden = false;
            offStatus.className = 'off-search-status';
            offStatus.textContent = 'Keine Produkte bei OpenFoodFacts gefunden.';
            offListEl.hidden = true;
            return;
          }

          offStatus.hidden = false;
          offStatus.className = 'off-search-status';
          offStatus.textContent = offResults.length + ' Treffer gefunden – zum Übernehmen anklicken:';
          offListEl.hidden = false;
          offListEl.innerHTML = offResults.map(function (p, idx) {
            const n = p.nutrientsPer100 || {};
            const metaParts = [];
            if (p.brand) metaParts.push(p.brand);
            if (p.quantity) metaParts.push(p.quantity);
            const macroParts = [];
            if (n.kalorien !== null) macroParts.push(U.formatNumber(n.kalorien) + ' kcal');
            if (n.protein !== null) macroParts.push('P ' + U.formatNumber(n.protein) + ' g');
            if (n.kohlenhydrate !== null) macroParts.push('KH ' + U.formatNumber(n.kohlenhydrate) + ' g');
            if (n.fette !== null) macroParts.push('F ' + U.formatNumber(n.fette) + ' g');
            if (n.ballaststoffe !== null) macroParts.push('Bal ' + U.formatNumber(n.ballaststoffe) + ' g');

            return (
              '<button type="button" class="off-result-item" data-off-idx="' + idx + '">' +
                '<div class="off-result-title">' + escapeHtml(p.name) + '</div>' +
                (metaParts.length > 0
                  ? '<div class="off-result-sub">' + escapeHtml(metaParts.join(' · ')) + '</div>'
                  : '') +
                '<div class="off-result-macros">' +
                  (macroParts.length > 0
                    ? escapeHtml('pro 100 g/ml: ' + macroParts.join(' · '))
                    : 'Keine Nährwerte bei OpenFoodFacts hinterlegt') +
                '</div>' +
              '</button>'
            );
          }).join('');
        });
      }

      offBtn.addEventListener('click', runOffSearch);
      offInput.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          runOffSearch();
        }
      });
      offListEl.addEventListener('click', function (ev) {
        const itemBtn = ev.target.closest('[data-off-idx]');
        if (!itemBtn) return;
        const idx = Number(itemBtn.dataset.offIdx);
        if (offResults[idx]) {
          applyOffProduct(offResults[idx]);
        }
      });

      nameInput.addEventListener('input', function () {
        delete nameInput.dataset.fromOff;
      });

      unitSelect.addEventListener('change', function () {
        syncUnitSizeVisibility();
        if (selectedOffProduct) {
          applyOffProduct(selectedOffProduct);
        } else {
          renderModalNutritionList();
        }
      });

      unitSizeValInput.addEventListener('input', function () {
        if (selectedOffProduct) {
          applyOffProduct(selectedOffProduct);
        } else {
          renderModalNutritionList();
        }
      });

      unitSizeUnitSelect.addEventListener('change', function () {
        if (selectedOffProduct) {
          applyOffProduct(selectedOffProduct);
        } else {
          renderModalNutritionList();
        }
      });

      syncUnitSizeVisibility();
      renderModalNutritionList();

      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (activeModalEditField) {
          commitModalNutrientEdit(activeModalEditField);
          if (activeModalEditField) return;
        }
        const payload = {
          name: nameInput.value,
          menge: document.getElementById('pf-menge').value,
          einheit: unitSelect.value,
          einheitsGroesse: getCurrentUnitSizeDraft(),
          naehrwerte: nutritionDraft
        };
        const result = isEdit
          ? controller.updatePantryItem(existingItem.id, payload)
          : controller.addPantryItem(payload);

        if (!result.ok) {
          errBox.hidden = false;
          errBox.textContent = result.error;
          return;
        }
        closeModal();
      });
    }

    // =========================================================================
    // Modal: Vorrat Auffüllen / Schnellanpassung (mit kompatibler Umrechnung!)
    // =========================================================================

    function openPantryAdjustModal(item) {
      const purchaseUnit = Domain.getPantryPurchaseUnit(item);
      const compatibleUnits = U.getCompatibleUnits(item.einheit);
      const unitOpts = compatibleUnits.map(function (u) {
        return '<option value="' + escapeHtml(u) + '"' + (u === purchaseUnit ? ' selected' : '') + '>' + escapeHtml(u) + '</option>';
      }).join('');

      const bodyHtml =
        '<form id="pantry-adjust-form" novalidate>' +
          '<div id="pantry-adjust-error" class="alert alert-error" hidden></div>' +
          '<p style="margin:0 0 0.8rem;">Aktueller Bestand von <strong>' + escapeHtml(item.name) + '</strong>: <strong>' +
            escapeHtml(U.formatQuantity(item.menge, item.einheit)) + '</strong></p>' +
          '<div class="form-row">' +
            '<div class="form-group">' +
              '<label class="form-label" for="pa-delta">Änderung (+ auffüllen / − abziehen)</label>' +
              '<input type="number" id="pa-delta" class="input" step="any" required placeholder="z. B. 1 oder 500">' +
            '</div>' +
            '<div class="form-group">' +
              '<label class="form-label" for="pa-unit">Einkaufseinheit</label>' +
              '<select id="pa-unit" class="select">' + unitOpts + '</select>' +
            '</div>' +
          '</div>' +
          '<div id="pa-preview" class="alert alert-info" style="margin-bottom:0;">Gib eine Menge ein, um den neuen Bestand zu sehen.</div>' +
        '</form>';

      const footerHtml =
        '<button type="button" class="btn" data-action="modal-close">Abbrechen</button>' +
        '<button type="submit" form="pantry-adjust-form" class="btn btn-primary">Bestand anpassen</button>';

      openModalHtml('Bestand anpassen / auffüllen', bodyHtml, footerHtml);

      const deltaInput = document.getElementById('pa-delta');
      const unitSelect = document.getElementById('pa-unit');
      const previewEl = document.getElementById('pa-preview');
      const errBox = document.getElementById('pantry-adjust-error');

      function updatePreview() {
        const val = U.parseQuantityInput(deltaInput.value);
        if (!Number.isFinite(val)) {
          previewEl.textContent = 'Gib eine Menge ein, um den neuen Bestand zu sehen.';
          return;
        }
        const currBase = U.toBaseUnit(item.menge, item.einheit);
        const deltaBase = U.toBaseUnit(val, unitSelect.value);
        const nextBase = Math.max(0, U.roundAmount(currBase + deltaBase, 6));
        const nextVal = U.fromBaseUnit(nextBase, item.einheit);
        previewEl.textContent =
          'Neuer Bestand: ' + U.formatQuantity(nextVal, item.einheit) +
          (currBase + deltaBase < 0 ? ' (auf 0 begrenzt – kein negativer Vorrat)' : '');
      }

      deltaInput.addEventListener('input', updatePreview);
      unitSelect.addEventListener('change', updatePreview);

      document.getElementById('pantry-adjust-form').addEventListener('submit', function (ev) {
        ev.preventDefault();
        const res = controller.adjustPantryQuantity(item.id, deltaInput.value, unitSelect.value);
        if (!res.ok) {
          errBox.hidden = false;
          errBox.textContent = res.error;
          return;
        }
        closeModal();
      });
    }

    // =========================================================================
    // Modal: Rezept Erstellen / Bearbeiten (inkl. Echtzeit-Einheitenprüfung!)
    // =========================================================================

    function openRecipeFormModal(existingRecipe) {
      const isEdit = Boolean(existingRecipe);
      const initialState = controller.getState();
      const rows = isEdit
        ? existingRecipe.zutaten.map(function (z) {
            const existingPantry = Domain.findPantryItemForIngredient(initialState, z.vorratId, z.name);
            return {
              id: z.id,
              vorratId: existingPantry ? existingPantry.id : (z.vorratId || null),
              name: z.name,
              menge: String(z.menge),
              einheit: z.einheit,
              naehrwerte: Domain.hasAnyNutrition(z.naehrwerte) ? Domain.normalizeNutrition(z.naehrwerte) : null,
              pantryStock: existingPantry ? String(existingPantry.menge) : '',
              pantryStockUnit: existingPantry ? existingPantry.einheit : z.einheit,
              pantryStockDirty: false,
              fromOpenFoodFacts: false,
              _unitManuallySet: true,
              _searchSource: 'local',
              _offProduct: null
            };
          })
        : [{
            id: Domain.generateId('zut'),
            vorratId: null,
            name: '',
            menge: '',
            einheit: 'g',
            naehrwerte: null,
            pantryStock: '',
            pantryStockUnit: 'g',
            pantryStockDirty: false,
            fromOpenFoodFacts: false,
            _unitManuallySet: false,
            _searchSource: 'local',
            _offProduct: null
          }];

      const bodyHtml =
        '<form id="recipe-form" novalidate>' +
          '<div id="recipe-form-errors" class="alert alert-error" hidden></div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="rf-titel">Rezepttitel *</label>' +
            '<input type="text" id="rf-titel" class="input" required placeholder="z. B. Pfannkuchen" value="' +
              escapeHtml(isEdit ? existingRecipe.titel : '') + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="rf-desc">Beschreibung / Zubereitung (optional)</label>' +
            '<textarea id="rf-desc" class="textarea" placeholder="Kurze Notizen zum Rezept …">' +
              escapeHtml(isEdit ? existingRecipe.beschreibung : '') +
            '</textarea>' +
          '</div>' +
          '<div class="form-group">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.25rem;gap:0.5rem;flex-wrap:wrap;">' +
              '<label class="form-label" style="margin:0;">Zutaten * <span style="font-weight:400;color:var(--text-muted);">(Symbol links: Vorrat ↔ OpenFoodFacts)</span></label>' +
              '<button type="button" class="btn btn-soft btn-xs" id="rf-add-row">+ Zutat hinzufügen</button>' +
            '</div>' +
            '<div id="rf-ingredients-rows"></div>' +
          '</div>' +
          '<div id="rf-nutrition-preview"></div>' +
        '</form>';

      const footerHtml =
        '<button type="button" class="btn" data-action="modal-close">Abbrechen</button>' +
        '<button type="submit" form="recipe-form" class="btn btn-primary">' +
          (isEdit ? 'Rezept speichern' : 'Rezept erstellen') +
        '</button>';

      openModalHtml(isEdit ? 'Rezept bearbeiten' : 'Neues Rezept erstellen', bodyHtml, footerHtml);

      const rowsContainer = document.getElementById('rf-ingredients-rows');
      const nutrPreviewEl = document.getElementById('rf-nutrition-preview');
      const errBox = document.getElementById('recipe-form-errors');

      function updateRecipeNutritionPreview() {
        if (!nutrPreviewEl) return;
        const calc = Domain.calculateIngredientsNutrition(controller.getState(), rows);
        nutrPreviewEl.innerHTML = renderCalculatedNutritionBoxHtml(calc, 'Berechnete Nährwerte (Vorschau)');
      }

      function checkRowCompatibility(row) {
        const currentState = controller.getState();
        const pantryItem = Domain.findPantryItemForIngredient(currentState, row.vorratId, row.name);
        if (!pantryItem) return null;
        if (!Domain.isIngredientCompatibleWithPantry(row.einheit, pantryItem)) {
          return (
            'Warnung: „' +
            pantryItem.name +
            '“ ist im Vorrat als ' +
            pantryItem.einheit +
            ' (' +
            U.getFamilyLabel(U.getUnitFamily(pantryItem.einheit)) +
            ') gespeichert. „' +
            row.einheit +
            '“ (' +
            U.getFamilyLabel(U.getUnitFamily(row.einheit)) +
            ') ist nicht kompatibel!'
          );
        }
        return null;
      }

      function updateRowWarnOnly(rowEl, row) {
        let warnEl = rowEl.querySelector('.editor-ingredient-warn');
        const msg = checkRowCompatibility(row);
        if (msg) {
          if (!warnEl) {
            warnEl = document.createElement('div');
            warnEl.className = 'editor-ingredient-warn';
            rowEl.appendChild(warnEl);
          }
          warnEl.textContent = msg;
        } else if (warnEl) {
          warnEl.parentNode.removeChild(warnEl);
        }
      }

      const ICON_LOCAL_DB =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<ellipse cx="12" cy="5" rx="8" ry="3"/>' +
          '<path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/>' +
          '<path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/>' +
        '</svg>';

      const ICON_OPENFOODFACTS =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<circle cx="12" cy="12" r="9"/>' +
          '<path d="M3.6 9h16.8M3.6 15h16.8"/>' +
          '<path d="M11.5 3a14 14 0 0 0 0 18M12.5 3a14 14 0 0 1 0 18"/>' +
        '</svg>';

      const rowSearchHandles = {};

      function buildRowStockBarInnerHtml(row) {
        const currentState = controller.getState();
        const pantryItem = Domain.findPantryItemForIngredient(currentState, row.vorratId, row.name);
        const stockUnit = pantryItem ? pantryItem.einheit : (row.pantryStockUnit || row.einheit);
        const stockVal =
          row.pantryStock !== '' && row.pantryStock !== null && typeof row.pantryStock !== 'undefined'
            ? String(row.pantryStock)
            : (pantryItem ? String(pantryItem.menge) : (row.fromOpenFoodFacts ? '0' : ''));

        let statusHtml = '';
        if (row.fromOpenFoodFacts && !pantryItem) {
          const kcal = row.naehrwerte && typeof row.naehrwerte.kalorien === 'number'
            ? ' · ' + U.formatNumber(row.naehrwerte.kalorien) + ' kcal'
            : '';
          statusHtml =
            '<span class="badge badge-success">Wird im Vorrat gespeichert (OpenFoodFacts' + escapeHtml(kcal) + ')</span>';
        } else if (row.fromOpenFoodFacts && pantryItem) {
          statusHtml = '<span class="badge badge-success">Vorrat &amp; OpenFoodFacts-Nährwerte werden aktualisiert</span>';
        } else if (pantryItem) {
          statusHtml = '<span class="ing-stock-status">Im Vorrat vorhanden</span>';
        } else {
          statusHtml = '<span class="ing-stock-status">Optional: Menge eintragen, um im Vorrat anzulegen</span>';
        }

        return (
          '<label class="ing-stock-label">' +
            '<span>Vorhandener Vorrat:</span>' +
            '<input type="number" min="0" step="any" class="input ing-stock-input" ' +
              'value="' + escapeHtml(stockVal) + '" placeholder="0" aria-label="Vorhandene Menge im Vorrat">' +
            '<span class="ing-stock-unit">' + escapeHtml(stockUnit) + '</span>' +
          '</label>' +
          statusHtml
        );
      }

      function updateRowStockBar(rowEl, row) {
        let barEl = rowEl.querySelector('.editor-ingredient-stock-bar');
        const hasName = Boolean(String(row.name || '').trim());
        if (!hasName && !row.fromOpenFoodFacts) {
          if (barEl) barEl.parentNode.removeChild(barEl);
          return;
        }
        if (!barEl) {
          barEl = document.createElement('div');
          barEl.className = 'editor-ingredient-stock-bar';
          rowEl.appendChild(barEl);
        }
        barEl.innerHTML = buildRowStockBarInnerHtml(row);
      }

      function renderIngredientRows() {
        Object.keys(rowSearchHandles).forEach(function (k) {
          if (rowSearchHandles[k]) rowSearchHandles[k].close();
          delete rowSearchHandles[k];
        });

        rowsContainer.innerHTML = rows.map(function (row, idx) {
          const isOff = row._searchSource === 'off';
          const warnMsg = checkRowCompatibility(row);
          const placeholder = isOff
            ? 'Bei OpenFoodFacts suchen (z. B. Zucchini) …'
            : 'Zutat aus Vorrat tippen (z. B. Mehl)';
          const toggleTitle = isOff
            ? 'Suche: OpenFoodFacts (klicken für lokale Vorratsdatenbank)'
            : 'Suche: Lokale Vorratsdatenbank (klicken für OpenFoodFacts)';
          const showStockBar = Boolean(String(row.name || '').trim()) || row.fromOpenFoodFacts;

          return (
            '<div class="editor-ingredient-row" data-row-idx="' + idx + '">' +
              '<div class="ing-input-combo">' +
                '<button type="button" class="ing-source-btn ' + (isOff ? 'is-off' : 'is-local') + '" ' +
                  'data-toggle-source="' + idx + '" ' +
                  'aria-pressed="' + (isOff ? 'true' : 'false') + '" ' +
                  'title="' + escapeHtml(toggleTitle) + '" ' +
                  'aria-label="' + escapeHtml(toggleTitle) + '">' +
                  (isOff ? ICON_OPENFOODFACTS : ICON_LOCAL_DB) +
                '</button>' +
                '<div class="autocomplete-wrap ing-name-wrap">' +
                  '<input type="text" class="input ing-name-input" ' +
                    'placeholder="' + escapeHtml(placeholder) + '" value="' + escapeHtml(row.name) + '" aria-label="Zutat Name">' +
                  '<div class="ac-dropdown" role="listbox" hidden></div>' +
                '</div>' +
              '</div>' +
              '<input type="number" class="input ing-qty-input" min="0.001" step="any" ' +
                'placeholder="Menge" value="' + escapeHtml(row.menge) + '" aria-label="Zutat Menge">' +
              '<select class="select ing-unit-select" aria-label="Zutat Einheit">' +
                unitOptionsHtml(row.einheit) +
              '</select>' +
              '<button type="button" class="btn btn-danger-ghost btn-sm ing-remove-btn" ' +
                'data-remove-row="' + idx + '"' + (rows.length <= 1 ? ' disabled' : '') + ' aria-label="Zutat entfernen">×</button>' +
              (warnMsg ? '<div class="editor-ingredient-warn">' + escapeHtml(warnMsg) + '</div>' : '') +
              (showStockBar ? '<div class="editor-ingredient-stock-bar">' + buildRowStockBarInnerHtml(row) + '</div>' : '') +
            '</div>'
          );
        }).join('');

        // Suche (Lokal oder OpenFoodFacts) an jede Zutatenzeile binden
        Array.from(rowsContainer.querySelectorAll('.editor-ingredient-row')).forEach(function (rowEl) {
          const idx = Number(rowEl.dataset.rowIdx);
          const row = rows[idx];
          const nameInput = rowEl.querySelector('.ing-name-input');
          const acList = rowEl.querySelector('.ac-dropdown');
          const unitSel = rowEl.querySelector('.ing-unit-select');
          const qtyInput = rowEl.querySelector('.ing-qty-input');

          rowSearchHandles[idx] = attachRecipeIngredientSearch(nameInput, acList, {
            getSource: function () {
              return row._searchSource === 'off' ? 'off' : 'local';
            },
            onSelectLocal: function (selectedPantryItem) {
              const usageUnit = U.getUsageUnit(Domain.getPantryPurchaseUnit(selectedPantryItem));
              row.name = selectedPantryItem.name;
              row.vorratId = selectedPantryItem.id;
              row.einheit = usageUnit;
              row.naehrwerte = null;
              row.pantryStock = String(selectedPantryItem.menge);
              row.pantryStockUnit = selectedPantryItem.einheit;
              row.pantryStockDirty = false;
              row.fromOpenFoodFacts = false;
              row._offProduct = null;
              row._unitManuallySet = false;
              if (unitSel) unitSel.value = usageUnit;
              updateRowWarnOnly(rowEl, row);
              updateRowStockBar(rowEl, row);
              updateRecipeNutritionPreview();
              if (qtyInput) qtyInput.focus();
            },
            onSelectOff: function (product) {
              row.name = product.name;
              row._offProduct = product;
              row.fromOpenFoodFacts = true;
              const match = Domain.findPantryItemByName(controller.getState(), product.name);
              row.vorratId = match ? match.id : null;
              if (match && !row._unitManuallySet) {
                const usageUnit = U.getUsageUnit(Domain.getPantryPurchaseUnit(match));
                row.einheit = usageUnit;
                if (unitSel) unitSel.value = usageUnit;
              }
              if (match) {
                row.pantryStock = String(match.menge);
                row.pantryStockUnit = match.einheit;
                row.pantryStockDirty = false;
              } else {
                row.pantryStock = row.pantryStockDirty ? row.pantryStock : '0';
                row.pantryStockUnit = row.einheit;
              }
              const scaled = OFF.scaleNutrientsForUnit(product, row.einheit);
              row.naehrwerte = Domain.normalizeNutrition(scaled.naehrwerte);
              updateRowWarnOnly(rowEl, row);
              updateRowStockBar(rowEl, row);
              updateRecipeNutritionPreview();
              if (qtyInput) qtyInput.focus();
            }
          });
        });
        updateRecipeNutritionPreview();
      }

      renderIngredientRows();

      rowsContainer.addEventListener('input', function (ev) {
        const rowEl = ev.target.closest('.editor-ingredient-row');
        if (!rowEl) return;
        const idx = Number(rowEl.dataset.rowIdx);
        const row = rows[idx];
        if (!row) return;

        if (ev.target.classList.contains('ing-name-input')) {
          row.name = ev.target.value;
          row._offProduct = null;
          row.naehrwerte = null;
          row.fromOpenFoodFacts = false;
          const match = Domain.findPantryItemByName(controller.getState(), row.name);
          row.vorratId = match ? match.id : null;
          if (match) {
            if (!row._unitManuallySet) {
              const usageUnit = U.getUsageUnit(Domain.getPantryPurchaseUnit(match));
              row.einheit = usageUnit;
              const unitSel = rowEl.querySelector('.ing-unit-select');
              if (unitSel) unitSel.value = usageUnit;
            }
            if (!row.pantryStockDirty) {
              row.pantryStock = String(match.menge);
            }
            row.pantryStockUnit = match.einheit;
          } else {
            if (!row.pantryStockDirty) {
              row.pantryStock = '';
            }
            row.pantryStockUnit = row.einheit;
          }
          updateRowWarnOnly(rowEl, row);
          updateRowStockBar(rowEl, row);
          updateRecipeNutritionPreview();
        } else if (ev.target.classList.contains('ing-qty-input')) {
          row.menge = ev.target.value;
          updateRecipeNutritionPreview();
        } else if (ev.target.classList.contains('ing-stock-input')) {
          row.pantryStock = ev.target.value;
          row.pantryStockDirty = true;
        }
      });

      rowsContainer.addEventListener('change', function (ev) {
        const rowEl = ev.target.closest('.editor-ingredient-row');
        if (!rowEl) return;
        const idx = Number(rowEl.dataset.rowIdx);
        const row = rows[idx];
        if (!row) return;

        if (ev.target.classList.contains('ing-unit-select')) {
          row.einheit = ev.target.value;
          row._unitManuallySet = true;
          const match = Domain.findPantryItemForIngredient(controller.getState(), row.vorratId, row.name);
          if (!match) {
            row.pantryStockUnit = row.einheit;
          }
          if (row._offProduct) {
            const scaled = OFF.scaleNutrientsForUnit(row._offProduct, row.einheit);
            row.naehrwerte = Domain.normalizeNutrition(scaled.naehrwerte);
          }
          updateRowWarnOnly(rowEl, row);
          updateRowStockBar(rowEl, row);
          updateRecipeNutritionPreview();
        } else if (ev.target.classList.contains('ing-name-input')) {
          const match = Domain.findPantryItemByName(controller.getState(), row.name);
          if (match) {
            row.vorratId = match.id;
            if (!row._unitManuallySet) {
              const usageUnit = U.getUsageUnit(Domain.getPantryPurchaseUnit(match));
              row.einheit = usageUnit;
              const unitSel = rowEl.querySelector('.ing-unit-select');
              if (unitSel) unitSel.value = usageUnit;
            }
            if (!row.pantryStockDirty) {
              row.pantryStock = String(match.menge);
            }
            row.pantryStockUnit = match.einheit;
            updateRowWarnOnly(rowEl, row);
            updateRowStockBar(rowEl, row);
            updateRecipeNutritionPreview();
          }
        }
      });

      rowsContainer.addEventListener('click', function (ev) {
        const toggleBtn = ev.target.closest('[data-toggle-source]');
        if (toggleBtn) {
          const idx = Number(toggleBtn.dataset.toggleSource);
          const row = rows[idx];
          const rowEl = toggleBtn.closest('.editor-ingredient-row');
          if (!row || !rowEl) return;

          row._searchSource = row._searchSource === 'off' ? 'local' : 'off';
          const isOff = row._searchSource === 'off';
          const title = isOff
            ? 'Suche: OpenFoodFacts (klicken für lokale Vorratsdatenbank)'
            : 'Suche: Lokale Vorratsdatenbank (klicken für OpenFoodFacts)';

          toggleBtn.classList.toggle('is-off', isOff);
          toggleBtn.classList.toggle('is-local', !isOff);
          toggleBtn.setAttribute('aria-pressed', isOff ? 'true' : 'false');
          toggleBtn.setAttribute('title', title);
          toggleBtn.setAttribute('aria-label', title);
          toggleBtn.innerHTML = isOff ? ICON_OPENFOODFACTS : ICON_LOCAL_DB;

          const nameInput = rowEl.querySelector('.ing-name-input');
          if (nameInput) {
            nameInput.placeholder = isOff
              ? 'Bei OpenFoodFacts suchen (z. B. Zucchini) …'
              : 'Zutat aus Vorrat tippen (z. B. Mehl)';
            nameInput.focus();
          }
          if (rowSearchHandles[idx]) {
            rowSearchHandles[idx].close();
            if (nameInput && nameInput.value.trim()) {
              rowSearchHandles[idx].refresh();
            }
          }
          return;
        }

        const btn = ev.target.closest('[data-remove-row]');
        if (!btn) return;
        const idx = Number(btn.dataset.removeRow);
        if (rows.length > 1) {
          rows.splice(idx, 1);
          renderIngredientRows();
        }
      });

      document.getElementById('rf-add-row').addEventListener('click', function () {
        rows.push({
          id: Domain.generateId('zut'),
          vorratId: null,
          name: '',
          menge: '',
          einheit: 'g',
          naehrwerte: null,
          pantryStock: '',
          pantryStockUnit: 'g',
          pantryStockDirty: false,
          fromOpenFoodFacts: false,
          _unitManuallySet: false,
          _searchSource: 'local',
          _offProduct: null
        });
        renderIngredientRows();
        const inputs = rowsContainer.querySelectorAll('.ing-name-input');
        if (inputs.length > 0) inputs[inputs.length - 1].focus();
      });

      document.getElementById('recipe-form').addEventListener('submit', function (ev) {
        ev.preventDefault();
        const res = controller.saveRecipe({
          id: isEdit ? existingRecipe.id : null,
          titel: document.getElementById('rf-titel').value,
          beschreibung: document.getElementById('rf-desc').value,
          zutaten: rows
        });
        if (!res.ok) {
          errBox.hidden = false;
          errBox.innerHTML =
            '<strong>Bitte korrigiere folgende Punkte:</strong><ul>' +
            res.errors.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') +
            '</ul>';
          return;
        }
        closeModal();
      });
    }

    // =========================================================================
    // Modal: Rezept oder direkte Zutat für Wochenplan-Slot wählen / austauschen
    // =========================================================================

    function openSlotPickerModal(weekKey, dayKey, slotKey) {
      const state = controller.getState();
      const week = state.wochenplaene[weekKey];
      const existingAssignment =
        week && week.slots && week.slots[dayKey] ? week.slots[dayKey][slotKey] : null;
      const isReplace = Boolean(existingAssignment);
      const weekInfo = D.getIsoWeekInfo(weekKey);

      // Simuliere Zustand nach Rollback für präzise Vorschau beim Austauschen!
      let previewBaseState = state;
      if (isReplace) {
        const rbRes = Domain.removeSlotRecipe(state, weekKey, dayKey, slotKey);
        if (rbRes.ok) {
          previewBaseState = rbRes.state;
        }
      }

      let activeMode =
        (isReplace && existingAssignment.entryType === 'ingredient') || state.rezepte.length === 0
          ? 'ingredient'
          : 'recipe';

      let selectedRecipeId = state.rezepte.length > 0 ? state.rezepte[0].id : null;
      let searchTerm = '';

      const existingDirect =
        isReplace && existingAssignment.entryType === 'ingredient' && existingAssignment.zutatenSnapshot && existingAssignment.zutatenSnapshot[0]
          ? existingAssignment.zutatenSnapshot[0]
          : null;

      const directDraft = {
        vorratId: existingDirect ? existingDirect.vorratId : null,
        name: existingDirect ? existingDirect.name : '',
        menge: existingDirect ? String(existingDirect.menge) : '',
        einheit: existingDirect ? existingDirect.einheit : 'Stück'
      };

      const replaceBanner = isReplace
        ? '<div class="alert alert-info">' +
            'Aktuell eingetragen: <strong>' + escapeHtml(existingAssignment.rezeptTitel) + '</strong>. ' +
            'Beim Austauschen erfolgt zuerst das Rollback dieses Eintrags und danach der Mengenabzug des neuen Eintrags.' +
          '</div>'
        : '';

      const bodyHtml =
        replaceBanner +
        '<div class="mode-switcher" role="tablist" aria-label="Eintragsart wählen">' +
          '<button type="button" role="tab" class="mode-tab' + (activeMode === 'recipe' ? ' is-active' : '') + '" ' +
            'id="mode-tab-recipe" data-picker-mode="recipe" aria-selected="' + (activeMode === 'recipe' ? 'true' : 'false') + '">Rezept</button>' +
          '<button type="button" role="tab" class="mode-tab' + (activeMode === 'ingredient' ? ' is-active' : '') + '" ' +
            'id="mode-tab-ingredient" data-picker-mode="ingredient" aria-selected="' + (activeMode === 'ingredient' ? 'true' : 'false') + '">Direkte Zutat</button>' +
        '</div>' +
        '<div id="picker-errors" class="alert alert-error" hidden></div>' +
        '<div id="picker-panel-recipe"' + (activeMode !== 'recipe' ? ' hidden' : '') + '>' +
          '<div class="form-group">' +
            '<input type="search" id="picker-search" class="input" placeholder="Rezept suchen …" aria-label="Rezept suchen">' +
          '</div>' +
          '<div id="picker-list" class="picker-list"></div>' +
        '</div>' +
        '<div id="picker-panel-ingredient"' + (activeMode !== 'ingredient' ? ' hidden' : '') + '>' +
          '<div class="form-group">' +
            '<label class="form-label" for="direct-ing-name">Zutat / Nahrungsmittel * <span style="font-weight:400;color:var(--text-muted);">(Vorschläge aus Vorrat)</span></label>' +
            '<div class="autocomplete-wrap">' +
              '<input type="text" id="direct-ing-name" class="input" placeholder="z. B. Apfel, Joghurt, Milch …" value="' + escapeHtml(directDraft.name) + '">' +
              '<div id="direct-ing-ac" class="ac-dropdown" role="listbox" hidden></div>' +
            '</div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group">' +
              '<label class="form-label" for="direct-ing-qty">Menge (&gt; 0) *</label>' +
              '<input type="number" id="direct-ing-qty" class="input" min="0.001" step="any" placeholder="z. B. 1 oder 250" value="' + escapeHtml(directDraft.menge) + '">' +
            '</div>' +
            '<div class="form-group">' +
              '<label class="form-label" for="direct-ing-unit">Einheit *</label>' +
              '<select id="direct-ing-unit" class="select">' + unitOptionsHtml(directDraft.einheit) + '</select>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="picker-impact" class="impact-preview-box"></div>';

      const footerHtml =
        '<button type="button" class="btn" data-action="modal-close">Abbrechen</button>' +
        '<button type="button" class="btn btn-primary" id="picker-confirm-btn">' +
          (isReplace ? 'Austauschen (Rollback + Abzug)' : 'Eintragen &amp; abziehen') +
        '</button>';

      openModalHtml(
        getDayLabel(dayKey) + ' · ' + getSlotLabel(slotKey) + ' (' + weekInfo.label + ')',
        bodyHtml,
        footerHtml
      );

      const tabRecipeBtn = document.getElementById('mode-tab-recipe');
      const tabIngBtn = document.getElementById('mode-tab-ingredient');
      const panelRecipe = document.getElementById('picker-panel-recipe');
      const panelIngredient = document.getElementById('picker-panel-ingredient');
      const searchInput = document.getElementById('picker-search');
      const listEl = document.getElementById('picker-list');
      const directNameInput = document.getElementById('direct-ing-name');
      const directAcList = document.getElementById('direct-ing-ac');
      const directQtyInput = document.getElementById('direct-ing-qty');
      const directUnitSelect = document.getElementById('direct-ing-unit');
      const impactEl = document.getElementById('picker-impact');
      const confirmBtn = document.getElementById('picker-confirm-btn');
      const errBox = document.getElementById('picker-errors');

      function renderImpactBox(sim, emptyHintText) {
        if (!sim) {
          confirmBtn.disabled = true;
          impactEl.innerHTML =
            '<div style="font-size:0.86rem;color:var(--text-muted);">' + escapeHtml(emptyHintText) + '</div>';
          return;
        }
        if (!sim.ok) {
          confirmBtn.disabled = true;
          impactEl.innerHTML =
            '<div class="alert alert-error" style="margin:0;">' +
              '<strong>Einplanen nicht möglich:</strong><ul>' +
              sim.errors.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') +
              '</ul>' +
            '</div>';
          return;
        }
        confirmBtn.disabled = false;
        impactEl.innerHTML =
          '<h4>Vorschau Mengenabzug &amp; Einkaufsliste' + (isReplace ? ' (nach Rollback)' : '') + '</h4>' +
          '<ul class="ingredient-list">' +
          sim.lines.map(function (line) {
            const detail = line.sufficient
              ? '<span class="badge badge-success">Vorrat reicht (−' + escapeHtml(line.deductedText) + ')</span>'
              : '<span class="badge badge-danger">Fehlt: +' + escapeHtml(line.shortageText) + ' auf Einkaufsliste</span>';
            return (
              '<li class="ingredient-list-item">' +
                '<span><strong>' + escapeHtml(line.requestedText) + '</strong> ' + escapeHtml(line.name) + '</span>' +
                detail +
              '</li>'
            );
          }).join('') +
          '</ul>';
      }

      function renderActivePanel() {
        errBox.hidden = true;
        tabRecipeBtn.classList.toggle('is-active', activeMode === 'recipe');
        tabRecipeBtn.setAttribute('aria-selected', activeMode === 'recipe' ? 'true' : 'false');
        tabIngBtn.classList.toggle('is-active', activeMode === 'ingredient');
        tabIngBtn.setAttribute('aria-selected', activeMode === 'ingredient' ? 'true' : 'false');
        panelRecipe.hidden = activeMode !== 'recipe';
        panelIngredient.hidden = activeMode !== 'ingredient';

        if (activeMode === 'recipe') {
          if (state.rezepte.length === 0) {
            listEl.innerHTML =
              '<div style="padding:0.75rem;color:var(--text-muted);text-align:center;">' +
                'Noch keine Rezepte angelegt. Wechsle auf <strong>Direkte Zutat</strong> oder erstelle zuerst ein Rezept.' +
              '</div>';
            renderImpactBox(null, 'Kein Rezept zum Auswählen vorhanden.');
            return;
          }

          const normQ = Domain.normalizeName(searchTerm);
          const filtered = state.rezepte
            .filter(function (r) {
              return !normQ || Domain.normalizeName(r.titel).indexOf(normQ) !== -1;
            })
            .sort(function (a, b) { return a.titel.localeCompare(b.titel, 'de'); });

          if (filtered.length > 0 && !filtered.some(function (r) { return r.id === selectedRecipeId; })) {
            selectedRecipeId = filtered[0].id;
          }

          if (filtered.length === 0) {
            listEl.innerHTML = '<div style="padding:0.75rem;color:var(--text-muted);text-align:center;">Kein Rezept gefunden.</div>';
            renderImpactBox(null, 'Kein passendes Rezept ausgewählt.');
            return;
          }

          listEl.innerHTML = filtered.map(function (r) {
            const isSel = r.id === selectedRecipeId;
            return (
              '<button type="button" class="picker-option' + (isSel ? ' is-selected' : '') + '" data-pick-recipe="' + escapeHtml(r.id) + '">' +
                '<strong>' + escapeHtml(r.titel) + '</strong>' +
                '<span class="badge badge-neutral">' + r.zutaten.length + ' ' + (r.zutaten.length === 1 ? 'Zutat' : 'Zutaten') + '</span>' +
              '</button>'
            );
          }).join('');

          renderImpactBox(Domain.simulateRecipeImpact(previewBaseState, selectedRecipeId), '');
          return;
        }

        // Direkte Zutat Modus
        if (!directDraft.name.trim()) {
          renderImpactBox(null, 'Gib eine Zutat und eine Menge ein, um die Vorrats- und Einkaufslisten-Vorschau zu sehen.');
          return;
        }

        // Prüfe sofort auf Einheitenkonflikt, auch bevor die Menge eingegeben wurde
        const matchedPantry = Domain.findPantryItemForIngredient(previewBaseState, directDraft.vorratId, directDraft.name);
        if (matchedPantry && !Domain.isIngredientCompatibleWithPantry(directDraft.einheit, matchedPantry)) {
          renderImpactBox({
            ok: false,
            errors: [
              'Inkompatible Einheit bei „' +
                matchedPantry.name +
                '“: Vorrat führt ' +
                matchedPantry.einheit +
                ' (' +
                U.getFamilyLabel(U.getUnitFamily(matchedPantry.einheit)) +
                '), gewählt ist aber ' +
                directDraft.einheit +
                ' (' +
                U.getFamilyLabel(U.getUnitFamily(directDraft.einheit)) +
                ').'
            ]
          }, '');
          return;
        }

        if (!String(directDraft.menge).trim()) {
          renderImpactBox(null, 'Gib eine Menge größer als 0 ein.');
          return;
        }

        renderImpactBox(Domain.simulateDirectIngredientImpact(previewBaseState, directDraft), '');
      }

      let directUnitManuallySet = Boolean(existingDirect);

      attachPantryAutocomplete(directNameInput, directAcList, function (selectedPantryItem) {
        const usageUnit = U.getUsageUnit(Domain.getPantryPurchaseUnit(selectedPantryItem));
        directDraft.name = selectedPantryItem.name;
        directDraft.vorratId = selectedPantryItem.id;
        directDraft.einheit = usageUnit;
        directUnitSelect.value = usageUnit;
        directUnitManuallySet = false;
        renderActivePanel();
        directQtyInput.focus();
      });

      tabRecipeBtn.addEventListener('click', function () {
        activeMode = 'recipe';
        renderActivePanel();
      });

      tabIngBtn.addEventListener('click', function () {
        activeMode = 'ingredient';
        renderActivePanel();
        directNameInput.focus();
      });

      searchInput.addEventListener('input', function () {
        searchTerm = searchInput.value;
        renderActivePanel();
      });

      listEl.addEventListener('click', function (ev) {
        const opt = ev.target.closest('[data-pick-recipe]');
        if (!opt) return;
        selectedRecipeId = opt.dataset.pickRecipe;
        renderActivePanel();
      });

      directNameInput.addEventListener('input', function () {
        directDraft.name = directNameInput.value;
        const match = Domain.findPantryItemByName(previewBaseState, directDraft.name);
        directDraft.vorratId = match ? match.id : null;
        if (match && !directUnitManuallySet) {
          const usageUnit = U.getUsageUnit(Domain.getPantryPurchaseUnit(match));
          directDraft.einheit = usageUnit;
          directUnitSelect.value = usageUnit;
        }
        renderActivePanel();
      });

      directQtyInput.addEventListener('input', function () {
        directDraft.menge = directQtyInput.value;
        renderActivePanel();
      });

      directUnitSelect.addEventListener('change', function () {
        directDraft.einheit = directUnitSelect.value;
        directUnitManuallySet = true;
        renderActivePanel();
      });

      confirmBtn.addEventListener('click', function () {
        const res =
          activeMode === 'ingredient'
            ? controller.assignOrReplaceSlotWithIngredient(weekKey, dayKey, slotKey, directDraft)
            : controller.assignOrReplaceSlot(weekKey, dayKey, slotKey, selectedRecipeId);

        if (!res.ok) {
          errBox.hidden = false;
          errBox.innerHTML =
            '<strong>Einplanen fehlgeschlagen:</strong><ul>' +
            res.errors.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') +
            '</ul>';
          return;
        }
        closeModal();
      });

      renderActivePanel();
      if (activeMode === 'ingredient') {
        directNameInput.focus();
      }
    }

    // =========================================================================
    // Modal: Slot Detail & Rollback-Übersicht
    // =========================================================================

    function openSlotDetailModal(weekKey, dayKey, slotKey) {
      const state = controller.getState();
      const week = state.wochenplaene[weekKey];
      const assignment =
        week && week.slots && week.slots[dayKey] ? week.slots[dayKey][slotKey] : null;
      if (!assignment) return;

      const weekInfo = D.getIsoWeekInfo(weekKey);
      const ledger = Array.isArray(assignment.ledger) ? assignment.ledger : [];

      const ledgerHtml = ledger.map(function (entry) {
        const reqText = U.formatBaseQuantity(entry.requestedBase, entry.family);
        const dedText = U.formatBaseQuantity(entry.deductedBase, entry.family);
        const shortText = U.formatBaseQuantity(entry.shortageBase, entry.family);
        const linkedShop = entry.shoppingItemId
          ? state.einkaufsliste.find(function (s) { return s.id === entry.shoppingItemId; })
          : null;
        const shortageStillOpen = entry.shortageBase > U.EPSILON && !(linkedShop && linkedShop.checked);

        let statusBadge = '';
        if (shortageStillOpen && entry.deductedBase > U.EPSILON) {
          statusBadge =
            '<span class="badge badge-warn">Vorrat: −' + escapeHtml(dedText) + ' · Einkaufsliste: +' + escapeHtml(shortText) + '</span>';
        } else if (shortageStillOpen) {
          statusBadge = '<span class="badge badge-danger">Einkaufsliste: +' + escapeHtml(shortText) + '</span>';
        } else if (entry.shortageBase > U.EPSILON && linkedShop && linkedShop.checked) {
          statusBadge = '<span class="badge badge-success">Gekauft / erledigt</span>';
        } else {
          statusBadge = '<span class="badge badge-success">Aus Vorrat: −' + escapeHtml(dedText) + '</span>';
        }
        return (
          '<li class="ingredient-list-item">' +
            '<span><strong>' + escapeHtml(reqText) + '</strong> ' + escapeHtml(entry.name) + '</span>' +
            statusBadge +
          '</li>'
        );
      }).join('');

      const typeLabel = assignment.entryType === 'ingredient' ? 'Direkte Zutat' : 'Rezept';
      const slotNutrCalc = Domain.calculateIngredientsNutrition(state, assignment.zutatenSnapshot || []);
      const bodyHtml =
        '<p style="margin:0 0 0.75rem;color:var(--text-secondary);font-size:0.9rem;">' +
          '<span class="badge ' + (assignment.entryType === 'ingredient' ? 'badge-neutral' : 'badge-success') + '" style="margin-right:0.45rem;">' + typeLabel + '</span>' +
          escapeHtml(getDayLabel(dayKey) + ' · ' + getSlotLabel(slotKey) + ' · ' + weekInfo.label) +
        '</p>' +
        '<h4 style="margin:0 0 0.5rem;font-size:0.92rem;">Verbuchte Zutaten &amp; Mengenabzug</h4>' +
        '<ul class="ingredient-list">' + ledgerHtml + '</ul>' +
        '<div style="margin-top:0.85rem;">' +
          renderCalculatedNutritionBoxHtml(slotNutrCalc, 'Berechnete Nährwerte') +
        '</div>' +
        '<p style="margin:0.85rem 0 0;font-size:0.82rem;color:var(--text-muted);">' +
          'Beim Entfernen oder Austauschen werden die oben aufgeführten Fehlmengen auf der Einkaufsliste reduziert/entfernt und die abgezogenen Vorratsmengen wieder gutgeschrieben (Rollback).' +
        '</p>';

      const footerHtml =
        '<button type="button" class="btn btn-danger-ghost" id="detail-remove-btn">Entfernen (Rollback)</button>' +
        '<button type="button" class="btn btn-soft" id="detail-replace-btn">Austauschen</button>' +
        '<button type="button" class="btn" data-action="modal-close">Schließen</button>';

      openModalHtml(assignment.rezeptTitel, bodyHtml, footerHtml);

      document.getElementById('detail-remove-btn').addEventListener('click', function () {
        closeModal();
        controller.removeSlotRecipe(weekKey, dayKey, slotKey);
      });
      document.getElementById('detail-replace-btn').addEventListener('click', function () {
        openSlotPickerModal(weekKey, dayKey, slotKey);
      });
    }

    // =========================================================================
    // Modal: Schnell aus Rezepte-Tab in Wochenplan eintragen
    // =========================================================================

    function openQuickPlanModal(recipe) {
      const state = controller.getState();
      const validation = Domain.validateRecipeForPlanning(state, recipe);

      const dayOpts = C.DAYS.map(function (d) {
        return '<option value="' + escapeHtml(d.key) + '">' + escapeHtml(d.label) + '</option>';
      }).join('');

      const slotOpts = C.FIXED_SLOTS.map(function (s) {
        return '<option value="' + escapeHtml(s.key) + '">' + escapeHtml(s.label) + '</option>';
      }).join('');

      const weekInfo = D.getIsoWeekInfo(uiState.activeWeekKey);

      const bodyHtml =
        '<form id="quick-plan-form">' +
          (!validation.ok
            ? '<div class="alert alert-error"><strong>Einheitenkonflikt – kann nicht eingeplant werden:</strong><ul>' +
              validation.errors.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') +
              '</ul></div>'
            : '<div class="alert alert-info">Zielwoche: <strong>' + escapeHtml(weekInfo.label + ' (' + D.formatWeekRange(uiState.activeWeekKey) + ')') + '</strong></div>') +
          '<div class="form-row">' +
            '<div class="form-group">' +
              '<label class="form-label" for="qp-day">Wochentag</label>' +
              '<select id="qp-day" class="select">' + dayOpts + '</select>' +
            '</div>' +
            '<div class="form-group">' +
              '<label class="form-label" for="qp-slot">Fester Slot</label>' +
              '<select id="qp-slot" class="select">' + slotOpts + '</select>' +
            '</div>' +
          '</div>' +
        '</form>';

      const footerHtml =
        '<button type="button" class="btn" data-action="modal-close">Abbrechen</button>' +
        '<button type="submit" form="quick-plan-form" class="btn btn-primary"' + (!validation.ok ? ' disabled' : '') + '>In Wochenplan eintragen</button>';

      openModalHtml('„' + recipe.titel + '“ einplanen', bodyHtml, footerHtml);

      document.getElementById('quick-plan-form').addEventListener('submit', function (ev) {
        ev.preventDefault();
        const dayKey = document.getElementById('qp-day').value;
        const slotKey = document.getElementById('qp-slot').value;
        const res = controller.assignOrReplaceSlot(uiState.activeWeekKey, dayKey, slotKey, recipe.id);
        if (res.ok) {
          closeModal();
          uiState.activeTab = 'wochenplan';
          render();
        }
      });
    }

    // =========================================================================
    // Delegated Click / Change Handlers on Main & Modal
    // =========================================================================

    document.addEventListener('click', function (ev) {
      const target = ev.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'modal-close') {
        closeModal();
        return;
      }

      // Wochenplan Navigation & Slots
      if (action === 'week-prev') {
        uiState.activeWeekKey = D.shiftWeekKey(uiState.activeWeekKey, -1);
        render();
        return;
      }
      if (action === 'week-next') {
        uiState.activeWeekKey = D.shiftWeekKey(uiState.activeWeekKey, 1);
        render();
        return;
      }
      if (action === 'week-today') {
        uiState.activeWeekKey = D.getCurrentWeekKey();
        render();
        return;
      }
      if (action === 'mobile-day-toggle') {
        const dayKey = target.dataset.day;
        if (dayKey) {
          if (uiState.collapsedMobileDays.has(dayKey)) {
            uiState.collapsedMobileDays.delete(dayKey);
          } else {
            uiState.collapsedMobileDays.add(dayKey);
          }
          render();
        }
        return;
      }
      if (action === 'mobile-day-jump') {
        const dayKey = target.dataset.day;
        if (dayKey && uiState.collapsedMobileDays.has(dayKey)) {
          uiState.collapsedMobileDays.delete(dayKey);
          render();
          const cardEl = document.getElementById('day-card-' + dayKey);
          if (cardEl && typeof cardEl.scrollIntoView === 'function') {
            cardEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
        return;
      }
      if (action === 'open-slot-picker') {
        openSlotPickerModal(target.dataset.week, target.dataset.day, target.dataset.slot);
        return;
      }
      if (action === 'open-slot-detail') {
        openSlotDetailModal(target.dataset.week, target.dataset.day, target.dataset.slot);
        return;
      }
      if (action === 'remove-slot-recipe') {
        controller.removeSlotRecipe(target.dataset.week, target.dataset.day, target.dataset.slot);
        return;
      }

      // Einkaufsliste
      if (action === 'shop-buy-to-pantry') {
        controller.purchaseShoppingItemToPantry(target.dataset.id);
        return;
      }
      if (action === 'shop-remove') {
        controller.removeShoppingItem(target.dataset.id);
        return;
      }
      if (action === 'shop-clear-checked') {
        controller.clearCheckedShoppingItems();
        return;
      }
      if (action === 'shop-clear-all') {
        openConfirmModal({
          title: 'Einkaufsliste vollständig leeren?',
          message: 'Alle offenen und erledigten Einträge auf der Einkaufsliste werden entfernt. Deine Vorräte und Wochenpläne bleiben unverändert.',
          confirmLabel: 'Liste leeren',
          danger: true,
          onConfirm: function () {
            controller.clearAllShoppingItems();
          }
        });
        return;
      }

      // Vorräte
      if (action === 'pantry-open-add') {
        openPantryFormModal(null);
        return;
      }
      if (action === 'pantry-open-edit') {
        const item = Domain.findPantryItemById(controller.getState(), target.dataset.id);
        if (item) openPantryFormModal(item);
        return;
      }
      if (action === 'pantry-open-adjust') {
        const item = Domain.findPantryItemById(controller.getState(), target.dataset.id);
        if (item) openPantryAdjustModal(item);
        return;
      }
      if (action === 'pantry-quick-delta') {
        controller.adjustPantryQuantity(target.dataset.id, Number(target.dataset.delta), target.dataset.unit || undefined);
        return;
      }
      if (action === 'pantry-nutr-toggle') {
        const itemId = target.dataset.id;
        if (uiState.expandedPantryNutritionIds.has(itemId)) {
          uiState.expandedPantryNutritionIds.delete(itemId);
          if (uiState.pantryEditingNutrition && uiState.pantryEditingNutrition.itemId === itemId) {
            uiState.pantryEditingNutrition = null;
          }
        } else {
          uiState.expandedPantryNutritionIds.add(itemId);
        }
        const listContainer = document.getElementById('pantry-list-container');
        if (listContainer) {
          listContainer.innerHTML = renderPantryListHtml(controller.getState());
        }
        return;
      }
      if (action === 'pantry-nutr-edit') {
        uiState.pantryEditingNutrition = {
          itemId: target.dataset.id,
          fieldKey: target.dataset.field
        };
        const listContainer = document.getElementById('pantry-list-container');
        if (listContainer) {
          listContainer.innerHTML = renderPantryListHtml(controller.getState());
          const inp = listContainer.querySelector('[data-nutr-inline-input]');
          if (inp) {
            inp.focus();
            inp.select();
          }
        }
        return;
      }
      if (action === 'pantry-nutr-cancel') {
        uiState.pantryEditingNutrition = null;
        const listContainer = document.getElementById('pantry-list-container');
        if (listContainer) {
          listContainer.innerHTML = renderPantryListHtml(controller.getState());
        }
        return;
      }
      if (action === 'pantry-nutr-confirm') {
        const listContainer = document.getElementById('pantry-list-container');
        const inp = listContainer ? listContainer.querySelector('[data-nutr-inline-input]') : null;
        const rawVal = inp ? inp.value : '';
        const res = controller.updatePantryNutritionField(target.dataset.id, target.dataset.field, rawVal);
        if (res.ok) {
          uiState.pantryEditingNutrition = null;
          render();
        }
        return;
      }
      if (action === 'pantry-delete') {
        const item = Domain.findPantryItemById(controller.getState(), target.dataset.id);
        if (!item) return;
        openConfirmModal({
          title: 'Vorratseintrag löschen?',
          message: 'Möchtest du „' + item.name + '“ (' + U.formatQuantity(item.menge, item.einheit) + ') aus der Vorratsdatenbank entfernen?',
          confirmLabel: 'Löschen',
          danger: true,
          onConfirm: function () {
            controller.deletePantryItem(item.id);
          }
        });
        return;
      }

      // Rezepte
      if (action === 'recipe-card-toggle') {
        const recipeId = target.dataset.id;
        if (recipeId) {
          if (uiState.expandedRecipeIds.has(recipeId)) {
            uiState.expandedRecipeIds.delete(recipeId);
          } else {
            uiState.expandedRecipeIds.add(recipeId);
          }
          const listContainer = document.getElementById('recipe-list-container');
          if (listContainer) {
            listContainer.innerHTML = renderRecipeListHtml(controller.getState());
          }
        }
        return;
      }
      if (action === 'recipe-open-add') {
        openRecipeFormModal(null);
        return;
      }
      if (action === 'recipe-open-edit') {
        const recipe = controller.getState().rezepte.find(function (r) { return r.id === target.dataset.id; });
        if (recipe) openRecipeFormModal(recipe);
        return;
      }
      if (action === 'recipe-quick-plan') {
        const recipe = controller.getState().rezepte.find(function (r) { return r.id === target.dataset.id; });
        if (recipe) openQuickPlanModal(recipe);
        return;
      }
      if (action === 'recipe-delete') {
        const recipe = controller.getState().rezepte.find(function (r) { return r.id === target.dataset.id; });
        if (!recipe) return;
        openConfirmModal({
          title: 'Rezept löschen?',
          message: 'Möchtest du das Rezept „' + recipe.titel + '“ löschen? Bereits geplante Einträge in der Wochenplan-Historie bleiben unverändert erhalten.',
          confirmLabel: 'Rezept löschen',
          danger: true,
          onConfirm: function () {
            controller.deleteRecipe(recipe.id);
          }
        });
        return;
      }

      // Ziele & Auswertung
      if (action === 'toggle-calories-only') {
        controller.toggleCaloriesOnlyEvaluation();
        return;
      }

      // Backup
      if (action === 'backup-export') {
        controller.exportBackupJson();
      }
    });

    document.addEventListener('change', function (ev) {
      const target = ev.target;
      if (target && target.dataset && target.dataset.action === 'shop-toggle') {
        controller.toggleShoppingItemChecked(target.dataset.id);
      }
    });

    document.addEventListener('keydown', function (ev) {
      const target = ev.target;
      if (target && target.dataset && target.dataset.nutrInlineInput === '1') {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const res = controller.updatePantryNutritionField(
            target.dataset.id,
            target.dataset.field,
            target.value
          );
          if (res.ok) {
            uiState.pantryEditingNutrition = null;
            render();
          }
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          uiState.pantryEditingNutrition = null;
          const listContainer = document.getElementById('pantry-list-container');
          if (listContainer) {
            listContainer.innerHTML = renderPantryListHtml(controller.getState());
          }
        }
      }
    });

    return {
      render: render,
      showToast: showToast,
      updateStorageBanner: updateStorageBanner
    };
  }

  global.App = global.App || {};
  global.App.UI = Object.freeze({
    createUI: createUI
  });
})(window);
