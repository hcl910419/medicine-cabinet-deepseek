
import { Medicine, MedicineCategory, FamilyMember, MedicationPlan, ChatMessage, ApiKeyEntry, MedicationHistory, MedicalApiConfig, BackupConfig, BackupStatus } from '../types';
import { photoStore } from './photoStore';

const STORAGE_KEY = 'smart_med_cabinet_db';
const PROFILES_KEY = 'smart_med_family_profiles';
const PLANS_KEY = 'smart_med_medication_plans';
const HISTORY_KEY = 'smart_med_medication_history';
const CHAT_HISTORY_KEY = 'smart_med_chat_history';
const KEYS_KEY = 'smart_med_api_keys';
const MED_API_KEY = 'smart_med_medical_api_config';
const DB_METADATA_KEY = 'smart_med_db_metadata';
const IDB_NAME = 'SmartMedFileDB';
const IDB_STORE = 'handles';

interface DbMetadata {
  isConnected: boolean;
  currentFileName: string;
  lastSyncTime: string;
  isPermissionDenied?: boolean;
  syncMode?: 'local' | 'server';
}

const DEFAULT_METADATA: DbMetadata = {
  isConnected: false,
  currentFileName: '未连接文件',
  lastSyncTime: '从未同步',
  syncMode: 'local'
};

const DEFAULT_API_CONFIG: MedicalApiConfig = {
  endpoint: 'https://api.healthdata.com/v1',
  apiKey: '',
  isEnabled: false,
  provider: 'default'
};

let activeFileHandle: FileSystemFileHandle | null = null;
// 服务器端数据的版本号，用于多设备并发写入时的冲突检测
let serverRevision = 0;
// 同页面串行化同步请求，避免连续操作发出多个带相同 baseRevision 的 POST 自撞 409
let syncQueue: Promise<void> = Promise.resolve();

/** 409 冲突专用错误：界面应按「已拉取最新数据，请重试」温和提示，而非「同步失败」红色报错 */
class ServerConflictError extends Error {
  readonly isConflict = true;
  constructor(message = '药箱已被其他设备更新，已拉取最新数据，请重试本次操作') {
    super(message);
    this.name = 'ServerConflictError';
  }
}

// IndexedDB 助手用于存储 FileSystemHandle
const idb = {
  async getHandle(): Promise<FileSystemFileHandle | null> {
    return new Promise((resolve) => {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get('active_db');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      };
      request.onerror = () => resolve(null);
    });
  },
  async saveHandle(handle: FileSystemFileHandle) {
    return new Promise((resolve) => {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(handle, 'active_db');
        tx.oncomplete = () => resolve(true);
      };
    });
  },
  async clear() {
    return new Promise((resolve) => {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete('active_db');
        tx.oncomplete = () => resolve(true);
      };
    });
  }
};

/** localStorage 写入统一入口：把配额等异常转成用户能看懂的中文错误，不再静默失败 */
const safeSet = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch (e: any) {
    const quota = e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e?.code === 22;
    throw new Error(quota
      ? '本地存储空间已满，无法保存。请先导出备份，再删除部分药盒照片或聊天记录后重试。'
      : `本地存储写入失败：${e?.message || '未知错误'}`);
  }
};

/** 写药品：照片剥离到 IndexedDB，localStorage 只留文本元数据 */
const writeMedicines = (list: Medicine[]): void => {
  if (!photoStore.isAvailable()) {
    safeSet(STORAGE_KEY, JSON.stringify(list));
    return;
  }
  const metas = list.map(m => {
    if (m.photoUrl) photoStore.set(m.id, m.photoUrl);
    else photoStore.remove(m.id);
    const { photoUrl, ...rest } = m;
    return rest as Medicine;
  });
  safeSet(STORAGE_KEY, JSON.stringify(metas));
};

export const db = {
  /**
   * 启动初始化：先载入 IndexedDB 照片缓存并迁移旧数据，再进行任何联网/重连。
   * 迁移顺序是「先写 IndexedDB 成功 → 再剥离 localStorage」，中途失败也不会丢照片。
   */
  initStorage: async (): Promise<{ available: boolean; migrated: number }> => {
    let legacy: Array<{ id?: string; photoUrl?: string }> = [];
    try { legacy = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); } catch { legacy = []; }
    const res = await photoStore.init(legacy);
    if (res.available && res.migrated > 0) {
      try {
        const stripped = legacy.map(m => { const { photoUrl, ...rest } = m; return rest; });
        safeSet(STORAGE_KEY, JSON.stringify(stripped));
      } catch (e) { console.error('旧照片剥离失败（IndexedDB 中已有副本，不会丢图）:', e); }
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('medcab:photos-ready'));
    }
    return res;
  },

  getMetadata: (): DbMetadata => {
    const data = localStorage.getItem(DB_METADATA_KEY);
    return data ? JSON.parse(data) : DEFAULT_METADATA;
  },

  saveMetadata: (meta: DbMetadata) => {
    safeSet(DB_METADATA_KEY, JSON.stringify(meta));
  },

  /** 同步入口：串行排队，确保同一页面不会并发发出多个带相同 baseRevision 的 POST */
  syncToFile: (): Promise<void> => {
    const run = syncQueue.then(() => db.syncToFileInternal(), () => db.syncToFileInternal());
    // 队列只关心「上一次已结束」，吞掉错误避免未捕获 rejection；错误仍由 run 返回给调用方
    syncQueue = run.catch(() => {});
    return run;
  },

  // 核心：将所有内存/本地存储数据同步到选中的文件
  syncToFileInternal: async () => {
    const meta = db.getMetadata();

    if (meta.syncMode === 'server') {
      try {
        const res = await fetch('/api/server-db', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: db.exportAllData(), baseRevision: serverRevision })
        });
        const result = await res.json().catch(() => ({}));
        // 别的设备先写入了：以服务器数据为准刷新本地，并通知界面提示，避免静默覆盖家人录入的药品
        if (res.status === 409 && result.conflict) {
          serverRevision = Number(result.revision) || 0;
          if (typeof result.data === 'string' && result.data.trim()) {
            db.importAllData(result.data, '部署端服务器：药品.json');
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('medcab:server-conflict', {
              detail: '药箱已被其他设备更新，已拉取最新数据，请重试本次操作'
            }));
          }
          throw new ServerConflictError();
        }
        if (!res.ok || !result.success) {
          meta.isPermissionDenied = true;
          db.saveMetadata(meta);
          throw new Error(result.message || `HTTP Error: ${res.status}`);
        }
        serverRevision = Number(result.revision) || 0;
        meta.isConnected = true;
        meta.isPermissionDenied = false;
        meta.lastSyncTime = new Date().toLocaleTimeString();
        db.saveMetadata(meta);
      } catch (e: any) {
        if (e?.isConflict) console.info('服务器数据已更新:', e?.message);
        else console.error('服务器同步失败:', e);
        throw e;
      }
      return;
    }

    if (!activeFileHandle) return;
    
    try {
      // Fix: Cast activeFileHandle to any to access queryPermission which may not be in standard types
      const state = await (activeFileHandle as any).queryPermission({ mode: 'readwrite' });
      if (state !== 'granted') {
        const meta = db.getMetadata();
        meta.isPermissionDenied = true;
        db.saveMetadata(meta);
        return;
      }

      const data = db.exportAllData();
      const writable = await activeFileHandle.createWritable();
      await writable.write(data);
      await writable.close();
      
      const meta = db.getMetadata();
      meta.isConnected = true;
      meta.isPermissionDenied = false;
      meta.currentFileName = activeFileHandle.name;
      meta.lastSyncTime = new Date().toLocaleTimeString();
      db.saveMetadata(meta);
    } catch (e) {
      console.error('文件同步失败:', e);
    }
  },

  updateSyncTime: () => {
    const meta = db.getMetadata();
    meta.lastSyncTime = new Date().toLocaleTimeString();
    db.saveMetadata(meta);
    // 异步同步失败不能变成未捕获的 Promise rejection，否则界面毫无提示
    db.syncToFile().catch((e: any) => {
      // 409 冲突已由 medcab:server-conflict 温和提示并自动拉取最新数据，不再叠加红色「同步失败」报错
      if (e?.isConflict) {
        console.info('服务器数据已更新:', e?.message);
        return;
      }
      console.error('数据同步失败:', e);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('medcab:sync-error', { detail: e?.message || '未知错误' }));
      }
    });
  },

  // 自动重连逻辑
  autoConnect: async (): Promise<boolean> => {
    const meta = db.getMetadata();
    if (meta.syncMode === 'server' && meta.isConnected) {
      // 检查服务器端文件是否可访问
      try {
        const res = await fetch('/api/server-db');
        if (res.ok) {
           return true; 
        }
      } catch (e) {
        return false;
      }
      return false;
    }

    const handle = await idb.getHandle();
    if (handle) {
      activeFileHandle = handle;
      // Fix: Cast handle to any to access queryPermission
      const state = await (handle as any).queryPermission({ mode: 'readwrite' });
      const meta = db.getMetadata();
      if (state === 'granted') {
        meta.isConnected = true;
        meta.isPermissionDenied = false;
        meta.currentFileName = handle.name;
        db.saveMetadata(meta);
        return true;
      } else {
        meta.isConnected = true;
        meta.isPermissionDenied = true;
        db.saveMetadata(meta);
        return false;
      }
    }
    return false;
  },

  connectToServerFile: async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/server-db');
      
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('text/html')) {
        throw new Error('API返回了HTML网页。您可能使用了Vite的静态预览模式(vite preview)。请确保使用 npm run dev 或 node dist/server.cjs 启动服务。');
      }

      if (res.ok) {
        const { success, data, message, revision } = await res.json();
        serverRevision = Number(revision) || 0;
        
        const meta = db.getMetadata();
        meta.isConnected = true;
        meta.currentFileName = '部署端服务器：药品.json';
        meta.syncMode = 'server';
        meta.isPermissionDenied = false;
        meta.lastSyncTime = new Date().toLocaleTimeString();
        db.saveMetadata(meta);

        if (!success && !data) {
           // File not found on server, try to create it by syncing
           try { await db.syncToFile(); }
           catch (e: any) { if (!e?.isConflict) throw e; }
        } else if (success && data && typeof data === 'string' && data.trim()) {
           db.importAllData(data, '部署端服务器：药品.json');
        }
        
        return true;
      } else {
        throw new Error(`HTTP error: ${res.status}`);
      }
    } catch (e: any) {
      console.error('连接服务器文件失败:', e);
      throw e;
    }
  },

  connectToLocalFile: async (createNew = false) => {
    try {
      const options = {
        types: [{ description: 'JSON Database', accept: { 'application/json': ['.json'] } }],
      };
      
      // Fix: Cast window to any to access File System Access API methods
      const handle = createNew 
        ? await (window as any).showSaveFilePicker({ ...options, suggestedName: '我的药库.json' })
        : (await (window as any).showOpenFilePicker(options))[0];
      
      activeFileHandle = handle;
      await idb.saveHandle(handle);
      
      // 如果是打开现有文件，尝试加载数据
      if (!createNew) {
        const file = await handle.getFile();
        const content = await file.text();
        if (content.trim()) {
           db.importAllData(content, handle.name);
        }
      } else {
        // 如果是新建，先同步一次当前内存数据
        await db.syncToFile();
      }
      
      const meta = db.getMetadata();
      meta.isConnected = true;
      meta.currentFileName = handle.name;
      meta.syncMode = 'local';
      meta.isPermissionDenied = false;
      meta.lastSyncTime = new Date().toLocaleTimeString();
      db.saveMetadata(meta);
      
      return true;
    } catch (e) {
      console.error('连接本地文件取消或失败:', e);
      return false;
    }
  },

  disconnectFile: async () => {
    const meta = db.getMetadata();
    if (meta.syncMode === 'local') {
      activeFileHandle = null;
      await idb.clear();
    }
    
    meta.isConnected = false;
    meta.currentFileName = '未连接文件';
    meta.syncMode = 'local';
    db.saveMetadata(meta);
  },

  /** 同步接口保持不变：读元数据后合并内存中的照片缓存 */
  getMedicines: (): Medicine[] => {
    const data = localStorage.getItem(STORAGE_KEY);
    const list: Medicine[] = data ? JSON.parse(data) : [];
    if (!photoStore.isAvailable()) return list;
    return list.map(m => {
      const url = photoStore.get(m.id);
      return url ? { ...m, photoUrl: url } : m;
    });
  },

  saveMedicine: (medicine: Medicine): void => {
    const meds = db.getMedicines();
    const index = meds.findIndex(m => m.id === medicine.id);
    if (index > -1) meds[index] = medicine;
    else meds.push(medicine);
    writeMedicines(meds);
    db.updateSyncTime();
  },

  /** 批量写入（如批量补全病症标签）：只触发一次文件同步 */
  saveMedicinesBatch: (list: Medicine[]): void => {
    writeMedicines(list);
    db.updateSyncTime();
  },

  deleteMedicines: (ids: string[]): void => {
    const meds = db.getMedicines().filter(m => !ids.includes(m.id));
    writeMedicines(meds);
    if (photoStore.isAvailable()) ids.forEach(id => photoStore.remove(id));
    db.updateSyncTime();
  },

  getProfiles: (): FamilyMember[] => {
    const data = localStorage.getItem(PROFILES_KEY);
    return data ? JSON.parse(data) : [];
  },

  saveProfile: (profile: FamilyMember): void => {
    const profiles = db.getProfiles();
    const index = profiles.findIndex(p => p.id === profile.id);
    if (index > -1) profiles[index] = profile;
    else profiles.push(profile);
    safeSet(PROFILES_KEY, JSON.stringify(profiles));
    db.updateSyncTime();
  },

  getPlans: (): MedicationPlan[] => {
    const data = localStorage.getItem(PLANS_KEY);
    return data ? JSON.parse(data) : [];
  },

  savePlan: (plan: MedicationPlan): void => {
    const plans = db.getPlans();
    const index = plans.findIndex(p => p.id === plan.id);
    if (index > -1) plans[index] = plan;
    else plans.push(plan);
    safeSet(PLANS_KEY, JSON.stringify(plans));
    db.updateSyncTime();
  },

  deletePlan: (id: string): void => {
    const plans = db.getPlans().filter(p => p.id !== id);
    safeSet(PLANS_KEY, JSON.stringify(plans));
    db.updateSyncTime();
  },

  recordIntake: (planId: string, memberName: string): void => {
    const plans = db.getPlans();
    const index = plans.findIndex(p => p.id === planId);
    if (index > -1) {
      const plan = plans[index];
      
      const meds = db.getMedicines();
      const mIdx = meds.findIndex(m => m.id === plan.medicineId);
      if (mIdx > -1) {
        meds[mIdx].stock = Math.max(0, meds[mIdx].stock - plan.dosageAmount);
        writeMedicines(meds);
      }

      const historyEntry: MedicationHistory = {
        id: Date.now().toString(),
        planId: plan.id,
        memberId: plan.memberId,
        memberName: memberName,
        medicineId: plan.medicineId,
        medicineName: plan.medicineName,
        dosageAmount: plan.dosageAmount,
        dosageUnit: plan.dosageUnit,
        timestamp: Date.now()
      };
      const history = db.getHistory();
      history.unshift(historyEntry);
      safeSet(HISTORY_KEY, JSON.stringify(history));
      
      plan.lastTakenTimestamp = Date.now();
      safeSet(PLANS_KEY, JSON.stringify(plans));
      db.updateSyncTime();
    }
  },

  getHistory: (): MedicationHistory[] => {
    const data = localStorage.getItem(HISTORY_KEY);
    return data ? JSON.parse(data) : [];
  },

  getApiKeys: (): ApiKeyEntry[] => {
    const data = localStorage.getItem(KEYS_KEY);
    return data ? JSON.parse(data) : [];
  },

  saveApiKeys: (keys: ApiKeyEntry[]): void => {
    safeSet(KEYS_KEY, JSON.stringify(keys));
    db.updateSyncTime();
  },

  getChatHistory: (): ChatMessage[] => {
    const data = localStorage.getItem(CHAT_HISTORY_KEY);
    return data ? JSON.parse(data) : [];
  },

  saveChatHistory: (history: ChatMessage[]): void => {
    safeSet(CHAT_HISTORY_KEY, JSON.stringify(history));
    db.updateSyncTime();
  },

  getMedicalApiConfig: (): MedicalApiConfig => {
    const data = localStorage.getItem(MED_API_KEY);
    return data ? JSON.parse(data) : DEFAULT_API_CONFIG;
  },

  saveMedicalApiConfig: (config: MedicalApiConfig): void => {
    safeSet(MED_API_KEY, JSON.stringify(config));
    db.updateSyncTime();
  },

  exportAllData: (): string => {
    const data = {
      medicines: db.getMedicines(),
      profiles: db.getProfiles(),
      plans: db.getPlans(),
      history: db.getHistory(),
      chatHistory: db.getChatHistory(),
      apiKeys: db.getApiKeys(),
      timestamp: Date.now()
    };
    return JSON.stringify(data, null, 2);
  },

  importAllData: (jsonStr: string, fileName: string): boolean => {
    try {
      const data = JSON.parse(jsonStr);
      if (data.medicines) {
        // 旧格式备份 / 服务器快照里的药品自带 photoUrl，导入时写入照片库并剥离元数据
        if (photoStore.isAvailable()) {
          const photos: Array<[string, string]> = data.medicines
            .filter((m: Medicine) => m.id && m.photoUrl)
            .map((m: Medicine) => [m.id, m.photoUrl as string]);
          photoStore.replaceAll(photos);
        }
        writeMedicines(data.medicines);
      }
      if (data.profiles) safeSet(PROFILES_KEY, JSON.stringify(data.profiles));
      if (data.plans) safeSet(PLANS_KEY, JSON.stringify(data.plans));
      if (data.history) safeSet(HISTORY_KEY, JSON.stringify(data.history));
      if (data.chatHistory) safeSet(CHAT_HISTORY_KEY, JSON.stringify(data.chatHistory));
      if (data.apiKeys) safeSet(KEYS_KEY, JSON.stringify(data.apiKeys));
      
      const meta = db.getMetadata();
      meta.isConnected = true;
      meta.currentFileName = fileName;
      meta.lastSyncTime = new Date().toLocaleTimeString();
      db.saveMetadata(meta);
      return true;
    } catch (e) {
      return false;
    }
  },

  /** 部署在服务器上时自动接入全家共享数据；纯静态预览（无 API）时静默跳过 */
  autoConnectServer: async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/server-db');
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) return false;
      return await db.connectToServerFile();
    } catch (e) {
      return false;
    }
  },

  getServerRevision: () => serverRevision,

  // ---- 服务器端定时备份接口 ----
  getBackupConfig: async (): Promise<BackupConfig | null> => {
    try {
      const res = await fetch('/api/backup-config');
      return res.ok ? await res.json() : null;
    } catch { return null; }
  },

  saveBackupConfig: async (cfg: BackupConfig): Promise<{ ok: boolean; config?: BackupConfig; message?: string }> => {
    try {
      const res = await fetch('/api/backup-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      });
      const result = await res.json().catch(() => ({}));
      return res.ok ? { ok: true, config: result.config || cfg } : { ok: false, message: result.message || `HTTP ${res.status}` };
    } catch (e: any) { return { ok: false, message: e.message || '网络错误' }; }
  },

  getBackupStatus: async (): Promise<BackupStatus | null> => {
    try {
      const res = await fetch('/api/backup-status');
      return res.ok ? await res.json() : null;
    } catch { return null; }
  },

  backupNow: async (): Promise<{ ok: boolean; message?: string; file?: string }> => {
    try {
      const res = await fetch('/api/backup-now', { method: 'POST' });
      const result = await res.json().catch(() => ({}));
      return res.ok && result.ok
        ? { ok: true, file: result.file }
        : { ok: false, message: result.reason || result.message || `HTTP ${res.status}` };
    } catch (e: any) { return { ok: false, message: e.message || '网络错误' }; }
  }
};
