
import fs from 'fs';
import path from 'path';
import { runSnapshot, getPaths } from './backup-lib.mjs';

/** Windows 计划任务每 15 分钟调用一次；是否真的生成快照由 backup-lib 按日程判断 */
const force = process.argv.includes('--force');
const result = runSnapshot({ force });
const line = `[${new Date().toLocaleString('zh-CN')}] ${result.ok ? `OK ${result.file}` : `SKIP ${result.reason}`}\n`;

try {
  const p = getPaths();
  fs.mkdirSync(p.root, { recursive: true });
  fs.appendFileSync(path.join(p.root, 'backup-run.log'), line, 'utf-8');
} catch {}
console.log(line.trim());
