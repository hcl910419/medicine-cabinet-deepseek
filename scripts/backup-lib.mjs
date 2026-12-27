
import fs from 'fs';
import path from 'path';

/**
 * 定时备份核心逻辑（纯 Node，无第三方依赖）
 * 同时被「服务器 /api/backup-* 接口」和「Windows 计划任务调用的 backup.mjs」复用。
 * 数据目录由 MED_DATA_DIR 指定，未设置时为当前工作目录。
 */

const pad = (n) => String(n).padStart(2, '0');

export function getPaths() {
  const root = process.env.MED_DATA_DIR ? path.resolve(process.env.MED_DATA_DIR) : process.cwd();
  return {
    root,
    db: path.join(root, 'medicine-db.json'),
    config: path.join(root, 'backup-config.json'),
    status: path.join(root, 'backup-status.json'),
    dir: path.join(root, 'backups')
  };
}

export const DEFAULT_CONFIG = {
  enabled: true,
  schedule: 'daily',     // 'daily' | 'everyNDays' | 'weekly'
  intervalDays: 3,        // everyNDays 时的间隔天数
  weekday: 1,             // weekly 时：0=周日, 1=周一 ... 6=周六
  time: '09:00',          // HH:mm，本地时间
  keepCount: 30,          // 保留最近几份快照
  anchorDate: ''          // everyNDays 的起算日 YYYY-MM-DD
};

const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return null; }
};

export function readConfig() {
  const raw = readJson(getPaths().config) || {};
  return { ...DEFAULT_CONFIG, ...raw };
}

export function validateConfig(input = {}) {
  const cfg = { ...readConfig(), ...input };
  if (!['daily', 'everyNDays', 'weekly'].includes(cfg.schedule)) cfg.schedule = 'daily';
  cfg.intervalDays = Math.min(365, Math.max(1, Number(cfg.intervalDays) || 1));
  cfg.weekday = Math.min(6, Math.max(0, Number(cfg.weekday) || 0));
  cfg.keepCount = Math.min(365, Math.max(1, Number(cfg.keepCount) || 30));
  cfg.enabled = Boolean(cfg.enabled);
  if (!/^\d{1,2}:\d{2}$/.test(cfg.time)) cfg.time = '09:00';
  const [h, m] = cfg.time.split(':').map(Number);
  cfg.time = `${pad(Math.min(23, h))}:${pad(Math.min(59, m))}`;
  cfg.anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(cfg.anchorDate || '') ? cfg.anchorDate : localDateStr();
  return cfg;
}

export function writeConfig(input) {
  const cfg = validateConfig(input);
  fs.mkdirSync(getPaths().root, { recursive: true });
  fs.writeFileSync(getPaths().config, JSON.stringify(cfg, null, 2), 'utf-8');
  return cfg;
}

export const readStatus = () => readJson(getPaths().status) || {};
export const writeStatus = (s) =>
  fs.writeFileSync(getPaths().status, JSON.stringify(s, null, 2), 'utf-8');

export function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 按日历日计算天数差，避免时区/夏令时干扰 */
export function daysBetween(fromDate, toDate) {
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${toDate}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

export function isScheduledDay(cfg, now = new Date()) {
  if (cfg.schedule === 'daily') return true;
  if (cfg.schedule === 'weekly') return now.getDay() === Number(cfg.weekday);
  if (cfg.schedule === 'everyNDays') {
    const anchor = cfg.anchorDate || localDateStr(now);
    const diff = daysBetween(anchor, localDateStr(now));
    return diff >= 0 && diff % Math.max(1, Number(cfg.intervalDays)) === 0;
  }
  return false;
}

export function timeReached(cfg, now = new Date()) {
  const [h, m] = (cfg.time || '09:00').split(':').map(Number);
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m;
}

/** 是否该执行一次快照：开启 + 轮到该日 + 已过设定时刻 + 今天还没备份过 */
export function isDue(cfg, status = {}, now = new Date()) {
  if (!cfg.enabled) return false;
  if (!isScheduledDay(cfg, now)) return false;
  if (!timeReached(cfg, now)) return false;
  return status.lastBackupDate !== localDateStr(now);
}

export function listBackups() {
  const p = getPaths();
  if (!fs.existsSync(p.dir)) return [];
  return fs.readdirSync(p.dir)
    .filter(f => f.startsWith('medcab-backup-') && f.endsWith('.json'))
    .map(f => {
      const st = fs.statSync(path.join(p.dir, f));
      return { name: f, size: st.size, mtime: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

export function getBackupStatus() {
  const p = getPaths();
  return {
    config: readConfig(),
    status: readStatus(),
    files: listBackups(),
    dbExists: fs.existsSync(p.db),
    backupDir: p.dir
  };
}

/** 生成一次快照。force=true 供「立即备份」使用，跳过日程判断（但每天仍只记一次去重标记） */
export function runSnapshot({ force = false, now = new Date() } = {}) {
  const p = getPaths();
  const cfg = readConfig();
  const status = readStatus();
  if (!fs.existsSync(p.db)) return { ok: false, reason: '服务器尚无数据文件（还没有设备同步过药箱）' };
  if (!force && !isDue(cfg, status, now)) {
    return { ok: false, skipped: true, reason: '未到备份时间或今日已备份' };
  }

  fs.mkdirSync(p.dir, { recursive: true });
  const stamp = `${localDateStr(now)}_${pad(now.getHours())}${pad(now.getMinutes())}`;
  const filename = `medcab-backup-${stamp}.json`;
  fs.copyFileSync(p.db, path.join(p.dir, filename));

  const files = listBackups().map(f => f.name);
  const keep = Math.max(1, Number(cfg.keepCount) || 30);
  let removed = 0;
  while (files.length > keep) {
    const oldest = files.pop();
    try { fs.unlinkSync(path.join(p.dir, oldest)); removed++; } catch {}
  }

  const next = {
    lastBackupDate: localDateStr(now),
    lastBackupAt: now.toISOString(),
    lastFile: filename,
    count: listBackups().length,
    removedOld: removed
  };
  writeStatus(next);
  return { ok: true, file: filename, status: next };
}
