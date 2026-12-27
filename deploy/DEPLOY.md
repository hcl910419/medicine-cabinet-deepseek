# 部署到 192.168.2.136（Windows 局域网服务器）

目标：家里人用 `https://192.168.2.136:8443` 打开药箱，手机能拍照识药、共用一份药箱数据，服务器按自定义日程自动导出 JSON 快照。

> **目录可以放在任意位置**。本文用 `<ROOT>` 代指部署根目录，例如 `C:\medcab` 或 `C:\software\medcab`。所有 PowerShell 脚本用自身所在位置推导根目录，`deploy\Caddyfile` 只写相对路径，因此**换目录不需要改任何代码或配置**。唯一固定的是站点地址里的 IP `192.168.2.136` 与 HTTPS 端口 `8443`；IP 或端口变了才需要改配置，见第九节。

> **为什么是 8443**：这台服务器的 443 端口已被现有 nginx（calibre-web）占用，它把根路径 302 到 `/calibre-web/`。药箱改用独立的 8443，互不干扰；证书 SAN 只校验 IP、不校验端口，因此**不用重签证书、手机根证书也不用重装**。

## 一、最终目录结构

```
<ROOT>\
├── dist\                   # npm run build 的产物（含 server.mjs）
├── scripts\                # backup.mjs + backup-lib.mjs（计划任务用）
├── deploy\                 # 本文、Caddyfile、各 PS1 脚本
├── certs\                  # setup-https.ps1 生成的服务器证书与私钥
├── ca\                     # 根证书与分发页，由 Caddy 在 8080 端口提供
├── caddy\caddy.exe         # 下载的 Caddy Windows 可执行文件
└── data\                   # 运行时数据（自动创建）
    ├── medicine-db.json    # 全家共享的药箱数据
    ├── db-revision.json    # 多设备并发写入的冲突检测版本号
    ├── backup-config.json  # 定时备份配置（前端设置页写入）
    ├── backup-status.json  # 上次备份结果
    ├── backup-run.log      # 计划任务运行日志
    └── backups\            # medcab-backup-YYYY-MM-DD_HHmm.json 快照
```

**相对路径的前提**：`Caddyfile` 里的 `tls certs/...`、`root * dist`、`root * ca` 都相对 Caddy 进程的**当前工作目录**解析（Caddy 官方行为）。`install-tasks.ps1` 注册 Caddy 任务时已设置 `-WorkingDirectory <ROOT>`，所以计划任务开机自启不需要额外操作；**手动启动 Caddy 必须先 `cd <ROOT>`**，否则会报找不到证书或前端目录。

## 二、前置准备（服务器上，需管理员 PowerShell）

1. 把服务器 IP 固定为 `192.168.2.136`，**放行入站 8443（HTTPS 药箱）与 8080（证书分发页）**，或放行 `caddy.exe`、`node.exe`。443 归现有 nginx 使用，3000 只需本机回环访问（`127.0.0.1:3000`），不必对外开放。
2. 安装 [Node.js 22 LTS](https://nodejs.org/)：建议用系统级 MSI 安装，确保 SYSTEM 账户的 PATH 里能找到 `node.exe`（计划任务以 SYSTEM 运行；若装在用户级路径或 nvm 下，开机自启会静默失败）。
3. 安装 mkcert：已装 Chocolatey 用 `choco install mkcert`，或 Scoop `scoop install mkcert`；验证 `mkcert -version`。
4. 下载 [Caddy Windows 版](https://caddyserver.com/download)，把 `caddy.exe` 放到 `<ROOT>\caddy\caddy.exe`。
5. 在开发机上执行 `npm install && npm run build`，把项目里的 `dist\`、`scripts\`、`deploy\` 三个目录整体复制到 `<ROOT>\`（`certs\`、`ca\`、`data\` 由脚本自动创建）。

> 只部署静态产物即可，服务器**不需要**安装项目依赖（Express 已打进 `dist/server.mjs`）。若 `node dist/server.mjs` 提示找不到 express，在 `<ROOT>` 执行 `npm install express --omit=dev` 即可。

## 三、生成证书并启动 HTTPS

```powershell
cd <ROOT>\deploy
powershell -ExecutionPolicy Bypass -File .\setup-https.ps1
```

脚本会：安装本地 CA → 签发含 `IP:192.168.2.136` 的证书到 `<ROOT>\certs\` → 生成 `<ROOT>\ca\rootCA.pem`（电脑）、`rootCA.der.crt`（Android）、`mkcert-rootCA.mobileconfig`（iOS）→ 发布 `ca\index.html` 分发页。证书文件名里的 IP 是站点地址，与安装目录、HTTPS 端口都无关——**改端口不需要重跑本脚本**（重跑会新建 CA，导致家人手机要重装根证书）。若只改了引导页文案，用 `Copy-Item <ROOT>\deploy\ca-index.html <ROOT>\ca\index.html -Force` 刷新即可。

手动启动 Caddy 验证（**注意先 cd 到部署根目录**）：

```powershell
cd <ROOT>
.\caddy\caddy.exe run --config .\deploy\Caddyfile --adapter caddyfile
```

Caddy 同时监听：
- `https://192.168.2.136:8443` → 静态前端 + `/api/*` 反代到本机 `127.0.0.1:3000`
- `http://192.168.2.136:8080` → 证书分发页（未装 CA 的手机也能访问）

前端把 `/api/*` 写成同源根路径，浏览器会往当前 origin 的 8443 发请求，Caddy 再反代到 3000，因此**换 HTTPS 端口不需要改前端代码或重建 dist**。

## 四、注册计划任务与常驻服务

以**管理员**身份运行（`<ROOT>` 换成实际路径，例如 `C:\software\medcab`）：

```powershell
cd <ROOT>
powershell -ExecutionPolicy Bypass -File .\deploy\install-tasks.ps1
```

会注册三个任务：`MedCab-Caddy`（开机启动）、`MedCab-Server`（开机启动，跑 `dist\server.mjs`，`MED_DATA_DIR=<ROOT>\data`）、`MedCab-Backup`（每 15 分钟跑一次 `scripts\backup.mjs`）。脚本执行完会立刻启动这三个任务，并把 `<ROOT>` 的绝对路径写进任务 Action。

**服务器重启后无需任何操作**：Caddy 与 Server 是 `-AtStartup` 触发、SYSTEM 身份（无需登录）、不限运行时长且失败自动重试；Backup 带 `-StartWhenAvailable`，错过的检查会补跑。

验证：

```powershell
Get-ScheduledTask -TaskName MedCab-* | Select TaskName,State
Get-ScheduledTaskInfo -TaskName MedCab-* | Select TaskName,LastRunTime,LastTaskResult
Invoke-RestMethod http://127.0.0.1:3000/api/backup-status
Invoke-WebRequest https://192.168.2.136:8443/ -UseBasicParsing | Select-Object StatusCode
Get-Content <ROOT>\data\backup-run.log -Tail 5
```

`LastTaskResult=0` 且 Caddy/Server 为 `Running` 即正常。**换目录后必须重跑一次 `install-tasks.ps1`**，因为任务里存的是注册那一刻的绝对路径（详见第九节）。

**为什么是每 15 分钟**：计划任务只负责"记得去问一次"，是否真的生成快照由 `backup-lib.mjs` 读取 `backup-config.json` 判断。所以在网页里改备份日程**不需要改计划任务**。

## 五、每台家人手机装一次根证书

用手机浏览器打开 **`http://192.168.2.136:8080`**（注意是 http、8080 端口），按页面指引：

- **Android**：下载 `rootCA.der.crt` → 设置 → 安全 → 加密与凭据 → 从存储安装 → CA 证书 → 用途选「VPN 和应用」。
- **iPhone / iPad**：必须用 **Safari** 打开分发页 → 下载描述文件 → 设置 → 通用 → VPN 与设备管理 → 安装 → **设置 → 通用 → 关于本机 → 证书信任设置 → 打开 MedCab Local CA 的完全信任**（不打开会一直报不安全，摄像头也用不了）。

装好后访问 `https://192.168.2.136:8443`，地址栏应是锁形图标、无「不安全」警告；点「拍照识别」能唤起摄像头即成功。

## 六、定时备份怎么配

应用内「**我的 → 定时备份**」（或「存储同步」页顶部入口）：

| 频率 | 含义 |
|---|---|
| 每日 | 每天指定时刻生成一份 |
| 每 X 日 | 以「起算日」为锚点，按日历日取模，每 X 天一次；跨月不会重置 |
| 每周 X | 每周指定的星期几、指定时刻 |

另有：执行时刻、保留份数（超出自动删除最旧快照）、启用开关、**立即生成一次快照**、上次备份时间与最近 5 份快照列表。配置保存在服务器 `<ROOT>\data\backup-config.json`，全家共用一份。

到点后快照写入 `<ROOT>\data\backups\medcab-backup-YYYY-MM-DD_HHmm.json`，内容与 `medicine-db.json` 完全一致，可直接用应用「数据导入」恢复。当天最多生成一份；`data\backup-run.log` 记录每次计划任务的检查结果，排查备份没生成时先看这个文件。

想立即出一份，也可在服务器上执行 `node <ROOT>\scripts\backup.mjs --force`。

## 七、多设备共享与冲突处理

- 应用启动时自动探测 `/api/server-db`，连上后载入服务器数据；以后每次本地改动都会写回服务器。家人看到的是同一份药箱。
- **首次部署建议**：服务器还没有 `medicine-db.json` 时，第一台接入的设备会把自己浏览器里的药箱作为初始数据上传。因此先在一台设备上整理好（或从「数据导入」恢复备份），再让家人接入；之后所有设备都以服务器数据为准。
- 若两台设备几乎同时写入，后写的那台会收到 409 冲突：应用自动拉取服务器最新数据并提示「药箱已被其他设备更新，已刷新为最新数据，请重试本次操作」，避免静默覆盖。冲突时重做一次刚才的录入即可。

## 八、常见问题

| 现象 | 处理 |
|---|---|
| 手机提示「连接不是私密连接」 | 根证书没装，或 iOS 的「完全信任」没开；重新走第五节 |
| 「安全连接受限」无法拍照 | 访问地址不是 https（或不是 localhost）；必须用 `https://192.168.2.136:8443` |
| 点引导页「打开药箱」却跳到 `/calibre-web/` | 访问的是 443（现有 nginx），漏了端口；必须用 `https://192.168.2.136:8443`。若引导页链接本身没带 :8443，说明 `ca\index.html` 是旧版，用 `Copy-Item <ROOT>\deploy\ca-index.html <ROOT>\ca\index.html -Force` 刷新 |
| 8443 打不开 / 连接超时 | 防火墙没放行 8443；或 Caddy 没重新加载配置：`Stop-ScheduledTask -TaskName MedCab-Caddy; Start-ScheduledTask -TaskName MedCab-Caddy`，再看任务日志 |
| 页面样式错乱 / 白屏 | 首屏依赖 Tailwind CDN、Font Awesome CDN、esm.sh 加载 React，**需要能访问外网**。若要求纯内网离线，需另行本地化这三个依赖 |
| 手动启动 Caddy 报找不到证书 / 站点 404 | cwd 不对；先 `cd <ROOT>` 再执行 `caddy run --config .\deploy\Caddyfile` |
| 备份设置了却没生成 | 看 `data\backup-run.log`；检查计划任务状态、是否已过设定时刻、`data\medicine-db.json` 是否存在（至少有一台设备同步过数据） |
| 重启后服务没起来 | `Get-ScheduledTaskInfo` 看 `LastTaskResult`；非 0 多为 SYSTEM 找不到 `node.exe`（用系统级 MSI 装 Node）；也可能是任务里仍指向旧目录，重跑 `install-tasks.ps1` |
| 证书到期 | mkcert 签发的服务器证书约 2 年 3 个月有效。到期重跑 `setup-https.ps1` 并重启 Caddy 即可；本地 CA 未变的话手机根证书不用重装 |
| 更新前端 | 在开发机 `npm run build` 后覆盖 `<ROOT>\dist\`；`data\` 与 `certs\` 不动 |

## 九、更换安装目录 / 端口 / 服务器 IP

**换目录（例如 `C:\medcab` → `C:\software\medcab`）**：整个 `<ROOT>` 目录一起搬（`certs\`、`ca\`、`caddy\`、`data\`、`dist\`、`scripts\`、`deploy\` 一个都别落下），代码与 `Caddyfile` **都不用改**。只需两步：

```powershell
Get-ScheduledTask -TaskName MedCab-* | Stop-ScheduledTask
# 移动整个目录后：
cd <新ROOT>
powershell -ExecutionPolicy Bypass -File .\deploy\install-tasks.ps1
```

原因：`install-tasks.ps1` 注册任务时把 `<ROOT>` 展开成绝对路径写进了 Action（`-File "<ROOT>\deploy\run-server.ps1"`、`--config <ROOT>\deploy\Caddyfile`、`WorkingDirectory`），这部分不随目录移动自动更新；重跑脚本会用 `-Force` 覆盖注册并立即启动。证书 SAN 绑定的是 IP 而非路径，**不用重签，手机根证书也不用重装**；`data\` 里的药箱数据与历史快照跟着搬即可。

**换 HTTPS 端口**（例如 8443 被别的程序占用）：改三处文案/配置，然后重启 Caddy，**不用重签证书、不用重装手机根证书**：
1. `deploy\Caddyfile` 第一处站点地址 `https://192.168.2.136:新端口`；
2. `deploy\ca-index.html` 第二步链接与提示文字，再 `Copy-Item <ROOT>\deploy\ca-index.html <ROOT>\ca\index.html -Force` 刷新分发页；
3. `DEPLOY.md` 中的地址示例与防火墙放行端口。

```powershell
Stop-ScheduledTask -TaskName MedCab-Caddy
Start-ScheduledTask -TaskName MedCab-Caddy
```

前端 `/api/*` 是同源根路径、证书 SAN 只含 IP，都不受端口影响。

**换 IP**：`Caddyfile` 两处站点地址、`setup-https.ps1` 里的证书文件名与 SAN、`ca-index.html` 里的访问链接都要改成新 IP，然后重跑 `setup-https.ps1`；手机根证书需按新 CA 情况重装，且所有设备改用新地址访问。

## 十、安全说明

- `certs\` 里的 `-key.pem` 是服务器私钥、`mkcert` 的 `rootCA-key.pem` 是 CA 私钥，**只留在服务器上，绝不要放到 `ca\` 分发目录或发给家人**。
- 这套证书是私有 CA 签发，只在装了根证书的设备上受信任；所有数据都留在 `192.168.2.136`，不经过公网。
- 建议定期把 `data\backups\` 复制到另一块硬盘或 NAS，防止服务器磁盘故障。
