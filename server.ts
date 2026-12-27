import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { readConfig, writeConfig, getBackupStatus, runSnapshot } from './scripts/backup-lib.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);
// 数据目录：部署时用 MED_DATA_DIR 指定绝对路径（如 <ROOT>/data），未设置则用当前工作目录
const DATA_DIR = process.env.MED_DATA_DIR ? path.resolve(process.env.MED_DATA_DIR) : process.cwd();
const DB_PATH = path.join(DATA_DIR, 'medicine-db.json');
const REV_PATH = path.join(DATA_DIR, 'db-revision.json');

app.use(express.json({ limit: '50mb' }));

const ensureDir = () => fs.mkdirSync(DATA_DIR, { recursive: true });

const readRevision = (): { revision: number; updatedAt: string } => {
  try { return JSON.parse(fs.readFileSync(REV_PATH, 'utf-8')); }
  catch { return { revision: 0, updatedAt: '' }; }
};

const bumpRevision = () => {
  ensureDir();
  const next = { revision: readRevision().revision + 1, updatedAt: new Date().toISOString() };
  fs.writeFileSync(REV_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
};

/** 全家共享的药箱数据。GET 返回 revision 供多设备并发写入时做冲突检测 */
app.get('/api/server-db', (req, res) => {
  // 禁止浏览器缓存 GET 响应，避免客户端读到过期 revision 而误触发 409
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  try {
    if (fs.existsSync(DB_PATH)) {
      res.json({ success: true, data: fs.readFileSync(DB_PATH, 'utf-8'), ...readRevision() });
    } else {
      res.json({ success: false, message: 'File not found on server', data: null, ...readRevision() });
    }
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * 写入药箱数据。客户端带上它上次看到的 baseRevision，
 * 若与服务器当前 revision 不符说明别的设备已改过，返回 409 让客户端刷新，避免静默覆盖家人录入的药品。
 */
app.post('/api/server-db', (req, res) => {
  try {
    const { data, baseRevision } = req.body || {};
    if (data === undefined || data === null) {
      return res.status(400).json({ success: false, message: 'Missing data' });
    }
    ensureDir();
    const current = readRevision();
    if (baseRevision !== undefined && Number(baseRevision) !== current.revision) {
      return res.status(409).json({
        success: false,
        conflict: true,
        message: '药箱已被其他设备更新',
        data: fs.existsSync(DB_PATH) ? fs.readFileSync(DB_PATH, 'utf-8') : null,
        ...current
      });
    }
    const stringData = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    fs.writeFileSync(DB_PATH, stringData, 'utf-8');
    const rev = bumpRevision();
    res.json({ success: true, message: 'Saved to server successfully', ...rev });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/** 定时备份配置 */
app.get('/api/backup-config', (req, res) => res.json(readConfig()));
app.post('/api/backup-config', (req, res) => {
  try { res.json({ success: true, config: writeConfig(req.body || {}) }); }
  catch (error: any) { res.status(500).json({ success: false, message: error.message }); }
});

/** 备份状态 + 已有快照列表 */
app.get('/api/backup-status', (req, res) => {
  try { res.json({ success: true, ...getBackupStatus() }); }
  catch (error: any) { res.status(500).json({ success: false, message: error.message }); }
});

/** 前端「立即备份」按钮 */
app.post('/api/backup-now', (req, res) => {
  try { res.json({ success: true, ...runSnapshot({ force: true }) }); }
  catch (error: any) { res.status(500).json({ success: false, message: error.message }); }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(__dirname));
    app.use((req, res) => res.sendFile(path.join(__dirname, 'index.html')));
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`药箱服务已启动: http://0.0.0.0:${PORT}  数据目录: ${DATA_DIR}`);
  });
}

startServer();
