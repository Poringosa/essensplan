(function (global) {
  'use strict';

  const C = global.App.Constants;

  let dbInstance = null;
  let storageStatus = {
    mode: 'indexeddb', // 'indexeddb' | 'memory-fallback'
    lastError: null,
    lastSavedAt: null
  };

  function describeIdbError(err) {
    if (!err) return 'Unbekannter Speicherfehler.';
    const name = err.name || '';
    if (name === 'QuotaExceededError') {
      return 'Der lokale Browser-Speicherplatz ist voll (QuotaExceededError). Bitte exportiere deine Daten als JSON und gib Speicherplatz frei.';
    }
    if (name === 'InvalidStateError' || name === 'SecurityError') {
      return 'IndexedDB ist in diesem Browser-Kontext gesperrt (z. B. Privater Modus in Firefox oder deaktivierte Cookies/Websitedaten). Änderungen werden nur temporär im Arbeitsspeicher gehalten – bitte nutze regelmäßig den JSON-Export.';
    }
    if (name === 'VersionError') {
      return 'Die lokale Datenbank hat eine neuere Version als diese App-Version.';
    }
    if (name === 'AbortError') {
      return 'Die lokale Speicher-Transaktion wurde abgebrochen.';
    }
    return err.message || 'Fehler beim Zugriff auf den lokalen Speicher (' + name + ').';
  }

  function openDatabase() {
    return new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB wird von diesem Browser nicht unterstützt.'));
        return;
      }

      let request;
      try {
        request = global.indexedDB.open(C.DB_NAME, C.DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }

      request.onupgradeneeded = function (event) {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(C.STORE_NAME)) {
          db.createObjectStore(C.STORE_NAME, { keyPath: 'key' });
        }
      };

      request.onblocked = function () {
        reject(
          new Error(
            'Die lokale Datenbank ist durch einen anderen geöffneten Tab blockiert. Bitte schließe andere Tabs dieser App.'
          )
        );
      };

      request.onerror = function () {
        reject(request.error || new Error('IndexedDB konnte nicht geöffnet werden.'));
      };

      request.onsuccess = function () {
        const db = request.result;
        db.onversionchange = function () {
          db.close();
          dbInstance = null;
        };
        resolve(db);
      };
    });
  }

  function getDb() {
    if (dbInstance) {
      return Promise.resolve(dbInstance);
    }
    return openDatabase().then(function (db) {
      dbInstance = db;
      return db;
    });
  }

  function loadState() {
    return getDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(C.STORE_NAME, 'readonly');
          const store = tx.objectStore(C.STORE_NAME);
          const req = store.get(C.STATE_KEY);

          req.onsuccess = function () {
            storageStatus.mode = 'indexeddb';
            storageStatus.lastError = null;
            const record = req.result;
            if (record && record.data) {
              resolve({ ok: true, state: record.data, status: getStatus() });
            } else {
              resolve({ ok: true, state: null, status: getStatus() });
            }
          };

          req.onerror = function () {
            reject(req.error || new Error('Fehler beim Lesen aus IndexedDB.'));
          };

          tx.onabort = function () {
            reject(tx.error || new Error('Lese-Transaktion abgebrochen.'));
          };
        });
      })
      .catch(function (err) {
        const msg = describeIdbError(err);
        storageStatus.mode = 'memory-fallback';
        storageStatus.lastError = msg;
        return { ok: false, state: null, error: msg, status: getStatus() };
      });
  }

  function saveState(state) {
    const savedAt = new Date().toISOString();
    if (storageStatus.mode === 'memory-fallback' && !global.indexedDB) {
      return Promise.resolve({
        ok: false,
        error: storageStatus.lastError || 'IndexedDB nicht verfügbar.',
        status: getStatus()
      });
    }

    return getDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(C.STORE_NAME, 'readwrite');
          const store = tx.objectStore(C.STORE_NAME);
          store.put({
            key: C.STATE_KEY,
            schemaVersion: C.SCHEMA_VERSION,
            updatedAt: savedAt,
            data: state
          });

          tx.oncomplete = function () {
            storageStatus.mode = 'indexeddb';
            storageStatus.lastError = null;
            storageStatus.lastSavedAt = savedAt;
            resolve({ ok: true, status: getStatus() });
          };

          tx.onerror = function () {
            reject(tx.error || new Error('Fehler beim Speichern in IndexedDB.'));
          };

          tx.onabort = function () {
            reject(tx.error || new Error('Speicher-Transaktion abgebrochen.'));
          };
        });
      })
      .catch(function (err) {
        const msg = describeIdbError(err);
        storageStatus.mode = 'memory-fallback';
        storageStatus.lastError = msg;
        return { ok: false, error: msg, status: getStatus() };
      });
  }

  function getStatus() {
    return Object.assign({}, storageStatus);
  }

  global.App = global.App || {};
  global.App.Storage = Object.freeze({
    loadState: loadState,
    saveState: saveState,
    getStatus: getStatus
  });
})(window);
