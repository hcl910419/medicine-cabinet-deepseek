/**
 * 药盒照片存储层。
 *
 * 背景：药盒照片是 base64 data URL，直接放在 localStorage 的药品 JSON 里，
 * 累积到约 30 条就会顶满浏览器 5MiB 配额，导致保存静默失败。
 * 这里把照片迁到 IndexedDB（容量按磁盘配额，通常几百 MB），localStorage 只存文本元数据。
 *
 * 为了不改动 db.getMedicines() / exportAllData() 的同步接口，进程内维护一份
 * photoCache：启动时从 IndexedDB 全量载入，之后读写都先命中缓存，再异步落盘。
 */

const PHOTO_DB = 'SmartMedPhotoDB';
const PHOTO_STORE = 'photos';

const cache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;
let available = false;
let ready = false;

function notifyError(message: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('medcab:storage-error', { detail: message }));
  }
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('浏览器不支持 IndexedDB')); return; }
    const req = indexedDB.open(PHOTO_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(PHOTO_STORE)) {
        req.result.createObjectStore(PHOTO_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
    req.onblocked = () => reject(new Error('IndexedDB 被其他标签页阻塞'));
  });
  return dbPromise;
}

/** 事务完成才算落盘成功，避免「先剥离 localStorage、后写 IndexedDB」导致丢图 */
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => T | void): Promise<T | undefined> {
  const database = await openDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(PHOTO_STORE, mode);
    const store = tx.objectStore(PHOTO_STORE);
    let result: T | undefined;
    try { result = run(store) as T | undefined; } catch (e) { reject(e); return; }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error('照片存储事务失败'));
    tx.onabort = () => reject(tx.error || new Error('照片存储事务被中止'));
  });
}

export const photoStore = {
  isAvailable: () => available,
  isReady: () => ready,
  get: (id: string) => cache.get(id),
  entries: () => cache,

  /**
   * 启动初始化：打开 IndexedDB → 全量载入缓存 → 迁移旧数据。
   * 迁移遵循「先写 IndexedDB 成功后，调用方才剥离 localStorage」的顺序。
   * @param legacy 直接从 localStorage 读出的原始药品数组（可能仍含 photoUrl）
   */
  init: async (legacy: Array<{ id?: string; photoUrl?: string }> = []): Promise<{ available: boolean; migrated: number }> => {
    try {
      const database = await openDb();
      // 1. 全量载入已有照片
      const stored = await new Promise<Array<[string, string]>>((resolve, reject) => {
        const tx = database.transaction(PHOTO_STORE, 'readonly');
        const req = tx.objectStore(PHOTO_STORE).openCursor();
        const items: Array<[string, string]> = [];
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            if (typeof cursor.value === 'string') items.push([String(cursor.key), cursor.value]);
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve(items);
        tx.onerror = () => reject(tx.error || new Error('读取照片失败'));
      });
      stored.forEach(([id, url]) => cache.set(id, url));
      available = true;

      // 2. 旧数据迁移：只补 IndexedDB 里还没有的照片
      const pending = legacy.filter(m => m.id && m.photoUrl && !cache.has(m.id));
      if (pending.length) {
        await withStore('readwrite', store => {
          pending.forEach(m => store.put(m.photoUrl, m.id as string));
        });
        pending.forEach(m => cache.set(m.id as string, m.photoUrl as string));
      }
      ready = true;
      return { available: true, migrated: pending.length };
    } catch (e: any) {
      available = false;
      ready = false;
      console.error('照片存储初始化失败，保持原有 localStorage 行为:', e);
      notifyError('照片存储（IndexedDB）不可用，已保持原有存储方式：' + (e?.message || '未知错误'));
      return { available: false, migrated: 0 };
    }
  },

  /** 同步更新缓存保证界面即时，再异步落盘；写入失败时明确通知，不静默 */
  set: (id: string, dataUrl: string) => {
    if (!available || cache.get(id) === dataUrl) return;
    cache.set(id, dataUrl);
    withStore('readwrite', store => { store.put(dataUrl, id); }).catch((e: any) => {
      console.error('照片写入失败:', e);
      notifyError('药盒照片保存失败：' + (e?.message || '未知错误'));
    });
  },

  remove: (id: string) => {
    if (!available || !cache.has(id)) return;
    cache.delete(id);
    withStore('readwrite', store => { store.delete(id); }).catch((e: any) => {
      console.error('照片删除失败:', e);
      notifyError('药盒照片删除失败：' + (e?.message || '未知错误'));
    });
  },

  /** 全量替换（导入备份/拉取服务器数据时用）：缓存立即替换，IndexedDB 异步清库重写 */
  replaceAll: (items: Array<[string, string]>) => {
    if (!available) return;
    cache.clear();
    items.forEach(([id, url]) => cache.set(id, url));
    withStore('readwrite', store => {
      store.clear();
      items.forEach(([id, url]) => store.put(url, id));
    }).catch((e: any) => {
      console.error('照片全量替换失败:', e);
      notifyError('导入的照片未能写入本地存储：' + (e?.message || '未知错误'));
    });
  }
};
