(function (global) {
  'use strict';

  const C = global.App.Constants;
  const U = global.App.Units;
  const D = global.App.Dates;
  const Domain = global.App.Domain;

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
      pantryFamilyFilter: 'all', // 'all' | 'weight' | 'volume' | 'count'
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

    navButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tab = btn.dataset.tab;
        if (tab && tab !== uiState.activeTab) {
          uiState.activeTab = tab;
          uiState.importErrors = [];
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

      if (uiState.activeTab === 'wochenplan') {
        renderWochenplanView();
      } else if (uiState.activeTab === 'vorraete') {
        renderVorratsView();
      } else if (uiState.activeTab === 'rezepte') {
        renderRezepteView();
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

      const isDirectIngredient = assignment.entryType === 'ingredient';
      const ledger = Array.isArray(assignment.ledger) ? assignment.ledger : [];
      const shortageCount = ledger.filter(function (l) { return l.shortageBase > U.EPSILON; }).length;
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

      // Mobile Day Jump Bar & Day Cards
      const mobileJumpPills = C.DAYS.map(function (day) {
        const dayIso = D.addDaysToIso(weekKey, day.offset);
        const isToday = dayIso === todayIso;
        return (
          '<a href="#day-card-' + escapeHtml(day.key) + '" class="day-jump-pill' + (isToday ? ' is-today' : '') + '">' +
            escapeHtml(day.short) +
          '</a>'
        );
      }).join('');

      const mobileDayCards = C.DAYS.map(function (day) {
        const dayIso = D.addDaysToIso(weekKey, day.offset);
        const isToday = dayIso === todayIso;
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
          '<article id="day-card-' + escapeHtml(day.key) + '" class="card mobile-day-card">' +
            '<div class="mobile-day-header' + (isToday ? ' is-today' : '') + '">' +
              '<span>' + escapeHtml(day.label) + (isToday ? ' (Heute)' : '') + '</span>' +
              '<span>' + escapeHtml(D.formatGermanDate(dayIso)) + '</span>' +
            '</div>' +
            '<div class="mobile-slot-list">' + slotRows + '</div>' +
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
          const steps = U.getQuickStepsForUnit(item.einheit);
          const primaryStep = steps[0];
          const secondStep = steps[1] || steps[0];
          const familyLabel = U.getFamilyLabel(U.getUnitFamily(item.einheit));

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
                  'data-action="pantry-quick-delta" data-id="' + escapeHtml(item.id) + '" data-delta="-' + primaryStep + '"' +
                  (isEmpty ? ' disabled' : '') + '>' +
                  '−' + escapeHtml(U.formatNumber(primaryStep)) + ' ' + escapeHtml(item.einheit) +
                '</button>' +
                '<button type="button" class="btn btn-soft btn-xs" ' +
                  'data-action="pantry-quick-delta" data-id="' + escapeHtml(item.id) + '" data-delta="' + primaryStep + '">' +
                  '+' + escapeHtml(U.formatNumber(primaryStep)) + ' ' + escapeHtml(item.einheit) +
                '</button>' +
                (secondStep !== primaryStep
                  ? '<button type="button" class="btn btn-soft btn-xs" ' +
                      'data-action="pantry-quick-delta" data-id="' + escapeHtml(item.id) + '" data-delta="' + secondStep + '">' +
                      '+' + escapeHtml(U.formatNumber(secondStep)) + ' ' + escapeHtml(item.einheit) +
                    '</button>'
                  : '') +
                '<button type="button" class="btn btn-xs" data-action="pantry-open-adjust" data-id="' + escapeHtml(item.id) + '">' +
                  'Auffüllen …' +
                '</button>' +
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
          const ingredientsHtml = (recipe.zutaten || []).map(function (z) {
            const pantryItem = Domain.findPantryItemForIngredient(state, z.vorratId, z.name);
            let statusClass = 'dot-short';
            let statusNote = 'nicht im Vorrat';
            let isConflict = false;

            if (pantryItem) {
              if (!U.areUnitsCompatible(z.einheit, pantryItem.einheit)) {
                isConflict = true;
                hasConflict = true;
                statusClass = 'dot-conflict';
                statusNote = 'Konflikt: Vorrat in ' + pantryItem.einheit;
              } else {
                const needBase = U.toBaseUnit(z.menge, z.einheit);
                const availBase = U.toBaseUnit(pantryItem.menge, pantryItem.einheit);
                if (availBase + U.EPSILON >= needBase) {
                  statusClass = 'dot-ok';
                  statusNote = 'Vorrat: ' + U.formatQuantity(pantryItem.menge, pantryItem.einheit);
                } else {
                  statusClass = 'dot-short';
                  statusNote = 'Vorrat: ' + U.formatQuantity(pantryItem.menge, pantryItem.einheit);
                }
              }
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

          return (
            '<article class="card recipe-card">' +
              '<div class="recipe-card-header">' +
                '<h3 class="recipe-title">' + escapeHtml(recipe.titel) + '</h3>' +
                (hasConflict
                  ? '<span class="badge badge-warn">Einheitenkonflikt</span>'
                  : '<span class="badge badge-neutral">' + recipe.zutaten.length + ' ' + (recipe.zutaten.length === 1 ? 'Zutat' : 'Zutaten') + '</span>') +
              '</div>' +
              (recipe.beschreibung
                ? '<p class="recipe-desc">' + escapeHtml(recipe.beschreibung) + '</p>'
                : '') +
              '<ul class="ingredient-list">' + ingredientsHtml + '</ul>' +
              '<div class="recipe-card-footer">' +
                '<button type="button" class="btn btn-soft btn-sm" data-action="recipe-quick-plan" data-id="' + escapeHtml(recipe.id) + '">In Wochenplan</button>' +
                '<div style="display:flex;gap:0.4rem;">' +
                  '<button type="button" class="btn btn-sm" data-action="recipe-open-edit" data-id="' + escapeHtml(recipe.id) + '">Bearbeiten</button>' +
                  '<button type="button" class="btn btn-danger-ghost btn-sm" data-action="recipe-delete" data-id="' + escapeHtml(recipe.id) + '">Löschen</button>' +
                '</div>' +
              '</div>' +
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
    // TAB 4: Backup & Daten (JSON-Export & JSON-Import)
    // =========================================================================

    function renderBackupView() {
      const state = controller.getState();
      const storageStatus = controller.getStorageStatus();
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
            '<p class="section-subtitle">Vollständiger JSON-Export und -Import. Alle Daten liegen ausschließlich lokal in deinem Browser.</p>' +
          '</div>' +
        '</div>' +
        '<div class="backup-grid">' +
          '<section class="card card-body">' +
            '<h3 style="margin:0 0 0.35rem;">JSON-Export</h3>' +
            '<p class="section-subtitle">Exportiert alle Vorräte, Rezepte, historischen &amp; aktuellen Wochenpläne sowie die Einkaufsliste als portable JSON-Datei (Schema v' + C.SCHEMA_VERSION + ').</p>' +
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
            '<p class="section-subtitle" style="margin-bottom:0.85rem;">Stellt den Datenbestand aus einer exportierten JSON-Datei wieder her. Vor dem Überschreiben wird die Struktur geprüft und eine Sicherheitsabfrage angezeigt.</p>' +
            importErrorsHtml +
            '<div class="file-input-box">' +
              '<label for="json-import-file" class="form-label" style="margin:0;">Backup-Datei (.json) auswählen:</label>' +
              '<input type="file" id="json-import-file" accept=".json,application/json">' +
            '</div>' +
          '</section>' +
          '<section class="card card-body">' +
            '<h3 style="margin:0 0 0.35rem;">Lokaler Speicherstatus</h3>' +
            '<p class="section-subtitle" style="margin-bottom:0.85rem;">Kein Server, keine Cloud, kein Tracking.</p>' +
            '<div style="display:flex;flex-direction:column;gap:0.45rem;font-size:0.9rem;">' +
              '<div><strong>Speicher-Engine:</strong> ' +
                (storageStatus.mode === 'indexeddb'
                  ? '<span class="badge badge-success">IndexedDB aktiv</span>'
                  : '<span class="badge badge-warn">Arbeitsspeicher-Fallback</span>') +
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
    // Modal: Vorrat Anlegen / Bearbeiten
    // =========================================================================

    function openPantryFormModal(existingItem) {
      const isEdit = Boolean(existingItem);
      const bodyHtml =
        '<form id="pantry-form" novalidate>' +
          '<div id="pantry-form-error" class="alert alert-error" hidden></div>' +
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
                unitOptionsHtml(isEdit ? existingItem.einheit : 'g') +
              '</select>' +
            '</div>' +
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
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        const payload = {
          name: document.getElementById('pf-name').value,
          menge: document.getElementById('pf-menge').value,
          einheit: document.getElementById('pf-einheit').value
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
      const compatibleUnits = U.getCompatibleUnits(item.einheit);
      const unitOpts = compatibleUnits.map(function (u) {
        return '<option value="' + escapeHtml(u) + '"' + (u === item.einheit ? ' selected' : '') + '>' + escapeHtml(u) + '</option>';
      }).join('');

      const bodyHtml =
        '<form id="pantry-adjust-form" novalidate>' +
          '<div id="pantry-adjust-error" class="alert alert-error" hidden></div>' +
          '<p style="margin:0 0 0.8rem;">Aktueller Bestand von <strong>' + escapeHtml(item.name) + '</strong>: <strong>' +
            escapeHtml(U.formatQuantity(item.menge, item.einheit)) + '</strong></p>' +
          '<div class="form-row">' +
            '<div class="form-group">' +
              '<label class="form-label" for="pa-delta">Änderung (+ auffüllen / − abziehen)</label>' +
              '<input type="number" id="pa-delta" class="input" step="any" required placeholder="z. B. 500 oder -100">' +
            '</div>' +
            '<div class="form-group">' +
              '<label class="form-label" for="pa-unit">Einheit (kompatibel)</label>' +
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
      const rows = isEdit
        ? existingRecipe.zutaten.map(function (z) {
            return { id: z.id, vorratId: z.vorratId || null, name: z.name, menge: String(z.menge), einheit: z.einheit };
          })
        : [{ id: Domain.generateId('zut'), vorratId: null, name: '', menge: '', einheit: 'g' }];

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
            '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.25rem;">' +
              '<label class="form-label" style="margin:0;">Zutaten * <span style="font-weight:400;color:var(--text-muted);">(Vorschläge aus Vorrat beim Tippen)</span></label>' +
              '<button type="button" class="btn btn-soft btn-xs" id="rf-add-row">+ Zutat hinzufügen</button>' +
            '</div>' +
            '<div id="rf-ingredients-rows"></div>' +
          '</div>' +
        '</form>';

      const footerHtml =
        '<button type="button" class="btn" data-action="modal-close">Abbrechen</button>' +
        '<button type="submit" form="recipe-form" class="btn btn-primary">' +
          (isEdit ? 'Rezept speichern' : 'Rezept erstellen') +
        '</button>';

      openModalHtml(isEdit ? 'Rezept bearbeiten' : 'Neues Rezept erstellen', bodyHtml, footerHtml);

      const rowsContainer = document.getElementById('rf-ingredients-rows');
      const errBox = document.getElementById('recipe-form-errors');

      function checkRowCompatibility(row) {
        const currentState = controller.getState();
        const pantryItem = Domain.findPantryItemForIngredient(currentState, row.vorratId, row.name);
        if (!pantryItem) return null;
        if (!U.areUnitsCompatible(row.einheit, pantryItem.einheit)) {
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

      function renderIngredientRows() {
        rowsContainer.innerHTML = rows.map(function (row, idx) {
          const warnMsg = checkRowCompatibility(row);
          return (
            '<div class="editor-ingredient-row" data-row-idx="' + idx + '">' +
              '<div class="autocomplete-wrap ing-name-wrap">' +
                '<input type="text" class="input ing-name-input" ' +
                  'placeholder="Zutat tippen (z. B. Mehl)" value="' + escapeHtml(row.name) + '" aria-label="Zutat Name">' +
                '<div class="ac-dropdown" role="listbox" hidden></div>' +
              '</div>' +
              '<input type="number" class="input ing-qty-input" min="0.001" step="any" ' +
                'placeholder="Menge" value="' + escapeHtml(row.menge) + '" aria-label="Zutat Menge">' +
              '<select class="select ing-unit-select" aria-label="Zutat Einheit">' +
                unitOptionsHtml(row.einheit) +
              '</select>' +
              '<button type="button" class="btn btn-danger-ghost btn-sm ing-remove-btn" ' +
                'data-remove-row="' + idx + '"' + (rows.length <= 1 ? ' disabled' : '') + ' aria-label="Zutat entfernen">×</button>' +
              (warnMsg ? '<div class="editor-ingredient-warn">' + escapeHtml(warnMsg) + '</div>' : '') +
            '</div>'
          );
        }).join('');

        // Live-Vorschläge aus der Vorratsdatenbank an jede Zutatenzeile binden
        Array.from(rowsContainer.querySelectorAll('.editor-ingredient-row')).forEach(function (rowEl) {
          const idx = Number(rowEl.dataset.rowIdx);
          const row = rows[idx];
          const nameInput = rowEl.querySelector('.ing-name-input');
          const acList = rowEl.querySelector('.ac-dropdown');
          const unitSel = rowEl.querySelector('.ing-unit-select');
          const qtyInput = rowEl.querySelector('.ing-qty-input');

          attachPantryAutocomplete(nameInput, acList, function (selectedPantryItem) {
            row.name = selectedPantryItem.name;
            row.vorratId = selectedPantryItem.id;
            if (!U.areUnitsCompatible(row.einheit, selectedPantryItem.einheit)) {
              row.einheit = selectedPantryItem.einheit;
              if (unitSel) unitSel.value = selectedPantryItem.einheit;
            }
            updateRowWarnOnly(rowEl, row);
            if (qtyInput) qtyInput.focus();
          });
        });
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
          const match = Domain.findPantryItemByName(controller.getState(), row.name);
          row.vorratId = match ? match.id : null;
          updateRowWarnOnly(rowEl, row);
        } else if (ev.target.classList.contains('ing-qty-input')) {
          row.menge = ev.target.value;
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
          updateRowWarnOnly(rowEl, row);
        } else if (ev.target.classList.contains('ing-name-input')) {
          const match = Domain.findPantryItemByName(controller.getState(), row.name);
          if (match) {
            row.vorratId = match.id;
            if (!row.menge && !U.areUnitsCompatible(row.einheit, match.einheit)) {
              row.einheit = match.einheit;
              const unitSel = rowEl.querySelector('.ing-unit-select');
              if (unitSel) unitSel.value = match.einheit;
            }
            updateRowWarnOnly(rowEl, row);
          }
        }
      });

      rowsContainer.addEventListener('click', function (ev) {
        const btn = ev.target.closest('[data-remove-row]');
        if (!btn) return;
        const idx = Number(btn.dataset.removeRow);
        if (rows.length > 1) {
          rows.splice(idx, 1);
          renderIngredientRows();
        }
      });

      document.getElementById('rf-add-row').addEventListener('click', function () {
        rows.push({ id: Domain.generateId('zut'), vorratId: null, name: '', menge: '', einheit: 'g' });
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
        if (matchedPantry && !U.areUnitsCompatible(directDraft.einheit, matchedPantry.einheit)) {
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

      attachPantryAutocomplete(directNameInput, directAcList, function (selectedPantryItem) {
        directDraft.name = selectedPantryItem.name;
        directDraft.vorratId = selectedPantryItem.id;
        if (!U.areUnitsCompatible(directDraft.einheit, selectedPantryItem.einheit)) {
          directDraft.einheit = selectedPantryItem.einheit;
          directUnitSelect.value = selectedPantryItem.einheit;
        }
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
        renderActivePanel();
      });

      directQtyInput.addEventListener('input', function () {
        directDraft.menge = directQtyInput.value;
        renderActivePanel();
      });

      directUnitSelect.addEventListener('change', function () {
        directDraft.einheit = directUnitSelect.value;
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
        let statusBadge = '';
        if (entry.shortageBase > U.EPSILON && entry.deductedBase > U.EPSILON) {
          statusBadge =
            '<span class="badge badge-warn">Vorrat: −' + escapeHtml(dedText) + ' · Einkaufsliste: +' + escapeHtml(shortText) + '</span>';
        } else if (entry.shortageBase > U.EPSILON) {
          statusBadge = '<span class="badge badge-danger">Einkaufsliste: +' + escapeHtml(shortText) + '</span>';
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
      const bodyHtml =
        '<p style="margin:0 0 0.75rem;color:var(--text-secondary);font-size:0.9rem;">' +
          '<span class="badge ' + (assignment.entryType === 'ingredient' ? 'badge-neutral' : 'badge-success') + '" style="margin-right:0.45rem;">' + typeLabel + '</span>' +
          escapeHtml(getDayLabel(dayKey) + ' · ' + getSlotLabel(slotKey) + ' · ' + weekInfo.label) +
        '</p>' +
        '<h4 style="margin:0 0 0.5rem;font-size:0.92rem;">Verbuchte Zutaten &amp; Mengenabzug</h4>' +
        '<ul class="ingredient-list">' + ledgerHtml + '</ul>' +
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
        controller.adjustPantryQuantity(target.dataset.id, Number(target.dataset.delta));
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
