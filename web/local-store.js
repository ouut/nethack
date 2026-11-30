/* Pure Offline Local Storage Backend for NetHack 3.6.7 (GitHub Pages Edition).
 *
 * Zero network requests, zero Firebase, zero login required.
 * All active saves, finished replays, local fork trees, and imported .jsonl
 * recordings live 100% inside the browser's IndexedDB (`nethack_offline_v1`).
 */

const DB_NAME = 'nethack_offline_v1';
const DB_VER = 1;
const STORE_ACTIVE = 'active';
const STORE_FINISHED = 'finished';

const LOCAL_USER = Object.freeze({
  uid: 'local',
  displayName: '本地玩家',
});

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (!globalThis.indexedDB) { resolve(null); return; }
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ACTIVE)) {
        db.createObjectStore(STORE_ACTIVE, { keyPath: 'gameId' });
      }
      if (!db.objectStoreNames.contains(STORE_FINISHED)) {
        db.createObjectStore(STORE_FINISHED, { keyPath: 'gameId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

async function idbPut(storeName, value) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (_) { resolve(false); }
  });
}

async function idbGet(storeName, key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

async function idbGetAll(storeName) {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch (_) { resolve([]); }
  });
}

async function idbDel(storeName, key) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (_) { resolve(false); }
  });
}

async function sha256Hex(text) {
  try {
    if (globalThis.crypto && globalThis.crypto.subtle) {
      const buf = new TextEncoder().encode(String(text || ''));
      const digest = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch (_) { /* ignore on non-secure http contexts */ }
  return '';
}

function b64ByteLen(b64) {
  if (!b64 || typeof b64 !== 'string') return 0;
  try {
    return atob(b64).length;
  } catch (_) {
    return 0;
  }
}

const localStore = {
  isOffline: true,

  currentUser() {
    return LOCAL_USER;
  },

  onUserChange(fn) {
    if (typeof fn === 'function') {
      setTimeout(() => fn(LOCAL_USER), 0);
    }
  },

  async loadActiveIndex() {
    const rows = await idbGetAll(STORE_ACTIVE);
    const games = {};
    for (const r of rows) {
      if (!r || !r.gameId) continue;
      games[r.gameId] = {
        gameId: r.gameId,
        seed: r.seed,
        seedSource: r.seedSource,
        options: r.options,
        playerName: r.playerName || 'fleck',
        roleEn: r.roleEn || 'valkyrie',
        turns: r.turns || 0,
        dlvl: r.dlvl || 1,
        hp: r.hp != null ? r.hp : null,
        hpmax: r.hpmax != null ? r.hpmax : null,
        thumb: r.thumb || null,
        startedAt: r.startedAt || null,
        updatedAt: r.updatedAt || new Date().toISOString(),
        sessionId: r.sessionId || null,
        parentGameId: r.parentGameId || null,
        forkTurn: r.forkTurn != null ? r.forkTurn : null,
      };
    }
    return { version: 1, games };
  },

  async loadActiveGame(gameId) {
    if (!gameId) return null;
    return idbGet(STORE_ACTIVE, gameId);
  },

  async saveActiveGame(snapshot) {
    if (!snapshot || !snapshot.gameId) return;
    await idbPut(STORE_ACTIVE, snapshot);
  },

  async deleteActiveGame(gameId) {
    if (!gameId) return;
    await idbDel(STORE_ACTIVE, gameId);
  },

  async finalizeGame(info) {
    if (!info || !info.gameId) return null;
    const recText = String(info.recordingText || '');
    const recordingSha256 = await sha256Hex(recText);
    const doc = {
      id: info.gameId,
      gameId: info.gameId,
      uid: LOCAL_USER.uid,
      displayName: info.displayName || LOCAL_USER.displayName,
      seed: String(info.seed ?? '?'),
      seedSource: info.seedSource || 'given',
      date: info.date || 1700000000,
      options: info.options || '',
      restored: null,
      status: 'verified',
      end: info.end ?? 0,
      turns: info.turns || 0,
      frames: info.frames || 0,
      framesMatched: info.frames || 0,
      framesCompared: info.frames || 0,
      keysTotal: info.keysTotal || 0,
      maxDlvl: info.maxDlvl || 1,
      outcome: info.outcome || 'ended',
      deathReason: info.deathReason || null,
      thumb: info.thumb || null,
      recordingSha256,
      recordingText: recText,
      parentGameId: info.parentGameId || null,
      forkTurn: info.forkTurn != null ? info.forkTurn : null,
      imported: !!info.imported,
      createdAt: info.createdAt || new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    };
    await idbPut(STORE_FINISHED, doc);
    await idbDel(STORE_ACTIVE, info.gameId);
    return doc;
  },

  async listMyGames(maxCount = 200) {
    const rows = await idbGetAll(STORE_FINISHED);
    rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return rows.slice(0, maxCount);
  },

  async getFinishedGame(gameId) {
    if (!gameId) return null;
    return idbGet(STORE_FINISHED, gameId);
  },

  async loadOwnRecording(gameId) {
    const doc = await idbGet(STORE_FINISHED, gameId);
    return doc && typeof doc.recordingText === 'string' ? doc.recordingText : null;
  },

  async softDeleteGame(gameId) {
    if (!gameId) return;
    await idbDel(STORE_FINISHED, gameId);
  },

  async listForksOf(parentGameId) {
    if (!parentGameId) return [];
    const rows = await idbGetAll(STORE_FINISHED);
    return rows
      .filter((r) => r && r.parentGameId === parentGameId)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  },

  async importRecordingJsonl(text, fallbackName = '') {
    const raw = String(text || '').trim();
    if (!raw) throw new Error('录像文件为空');
    const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    let header = null;
    let turns = 0;
    let frames = 0;
    let keysTotal = 0;
    let endRec = null;
    for (const line of lines) {
      let obj;
      try { obj = JSON.parse(line); } catch (_) { continue; }
      if (!obj) continue;
      if (obj.k === 'header' && !header) {
        header = obj;
      } else if (obj.k === 'turn') {
        frames++;
        if (obj.turn != null) turns = Math.max(turns, Number(obj.turn) || 0);
        keysTotal += b64ByteLen(obj.keys || obj.in || '');
      } else if (obj.k === 'tail') {
        keysTotal += b64ByteLen(obj.keys || '');
      } else if (obj.k === 'end') {
        endRec = obj;
        if (obj.turns != null) turns = Math.max(turns, Number(obj.turns) || 0);
        if (obj.frames != null) frames = Math.max(frames, Number(obj.frames) || 0);
        if (obj.keysTotal != null) keysTotal = Math.max(keysTotal, Number(obj.keysTotal) || 0);
      }
    }
    if (!header || header.seed == null || !header.options) {
      throw new Error('不是有效的 NetHack .jsonl 录像文件（缺少 header / seed / options）');
    }
    const baseId = String(header.gameId || fallbackName.replace(/\.jsonl$/i, '') || ('imp-' + Date.now()))
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .slice(0, 80);
    const existing = await idbGet(STORE_FINISHED, baseId);
    const gameId = existing ? `${baseId}-${Date.now().toString(36).slice(-4)}` : baseId;
    const recordingSha256 = await sha256Hex(raw + '\n');
    const doc = {
      id: gameId,
      gameId,
      uid: LOCAL_USER.uid,
      displayName: '导入录像',
      seed: String(header.seed),
      seedSource: header.seedSource || 'given',
      date: header.date || 1700000000,
      options: header.options,
      restored: null,
      status: 'verified',
      end: endRec && endRec.end != null ? endRec.end : 0,
      turns: turns || frames,
      frames,
      framesMatched: frames,
      framesCompared: frames,
      keysTotal,
      maxDlvl: 1,
      outcome: 'ended',
      deathReason: fallbackName ? `本地导入：${fallbackName}` : '本地导入录像',
      thumb: null,
      recordingSha256,
      recordingText: raw + '\n',
      parentGameId: header.parentGameId || null,
      forkTurn: header.forkTurn != null ? Number(header.forkTurn) : null,
      imported: true,
      createdAt: header.startedAt || new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    };
    await idbPut(STORE_FINISHED, doc);
    return doc;
  },
};

export default localStore;
