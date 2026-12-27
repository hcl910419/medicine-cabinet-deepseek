# 智能家庭医药箱 · DeepSeek 版

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-6-646cff.svg)](https://vitejs.dev)
[![Upstream](https://img.shields.io/badge/Forked%20from-yifenqian1990--wq%2FSmart--Family--Medicine--Cabinet-555.svg)](https://github.com/yifenqian1990-wq/Smart-Family-Medicine-Cabinet)

AI 驱动的家庭药品管理应用：拍照识别药品、按病症关键词检索药箱、过期追踪、用药计划提醒、AI 健康助手问答。默认数据只存在浏览器本地；部署随附的局域网服务端后，全家设备共用一份药箱数据。

## 🔗 原项目来源（Upstream）

**本项目是二次改造版，不是原创项目。**

| 项目 | 信息 |
|------|------|
| 原项目 | [yifenqian1990-wq / Smart-Family-Medicine-Cabinet](https://github.com/yifenqian1990-wq/Smart-Family-Medicine-Cabinet) |
| 原作者 | yifenqian1990-wq |
| 原项目在线体验 | https://yifenqian1990-wq.github.io/Smart-Family-Medicine-Cabinet/ （**上游 Gemini 版**，不是本改造版） |
| 原许可证 | MIT，版权所有 © 2026 yifenqian1990-wq（[LICENSE](LICENSE) 已原样保留） |
| 本版性质 | 基于上游源码的 fork / 衍生作品，沿用 MIT 许可证并保留原版权声明 |

**本版相对上游的主要改动**：

1. AI 引擎由 Google Gemini 换成 DeepSeek API（`services/deepseek.ts` 取代 `services/gemini.ts`）；视觉识别用 `deepseek-flash`，扫码反查用独立 `POST /v1/tools/search`；纯前端直连，无需后端代理。
2. 新增「按病症找药」本地检索层（`services/symptomSearch.ts`）与可选 `symptoms` 病症标签字段。
3. 新增局域网 Windows 部署包（`deploy/`）、全家数据共享服务端（`server.ts`）、多设备 revision 冲突检测与服务器侧定时 JSON 快照（`scripts/`）。
4. 照片与 AI 识别解耦：换药盒照片不再调用 API，只有显式点「再次识别」才识别。
5. 修复上游 `dist/server.cjs` 的 CJS / `import.meta` 启动崩溃（改为 ESM `dist/server.mjs`）。
6. 药盒照片改存 IndexedDB 并在拍照时等比压缩（最长边 1280、JPEG 0.75），旧数据自动迁移；存储写入与服务器同步失败改为明确提示，不再静默失败。
7. 优化多设备 409 冲突处理：同页面同步请求串行化、`GET /api/server-db` 禁用缓存，冲突只显示一条「已拉取最新数据，请重试本次操作」的温和提示，不再误报成红色「数据同步失败」。

> 上游在线体验页仍使用 Gemini 引擎；本仓库的 GitHub Pages（若启用）是**本改造版**，需要自己填 DeepSeek Key 才能用拍照识别与 AI 问答。

## ✨ 功能特性

- 📷 **拍照识药**：手机/电脑摄像头拍摄药盒，DeepSeek 视觉模型自动识别药品名称、规格、适应症、有效期
- 🔍 **扫码联网反查**：扫条形码/追溯码后调用 DeepSeek Search API 检索药品公开资料，再由模型整合入库；检索失败自动降级为纯视觉识别
- 🖼️ **照片与识别解耦**（本版新增）：扫码入库后图片默认是二维码照片，可在详情页点「更换药盒照片」，或在录入/编辑页点图片区直接换图，**只保存图片、不调用 API、不消耗额度**；只有编辑页点「再次识别」才会用当前照片重新识别并覆盖表单（带确认提示，走 OCR 视觉模式，不触发收费的条码检索）
- 🩺 **按病症找药**（本版新增）：输入「发烧 / 拉肚子 / 嗓子疼」等口语症状，从名称、适应症、病症标签、分类、品牌、自定义字段加权检索家里现成的药；内置 30 组常见病症同义词，支持多关键词、命中原因展示、默认排除过期与零库存；纯本地计算，不消耗 API 额度
- 🏷️ **病症标签**：录入/编辑页可手工维护标签，也可一键从适应症本地推断；拍照识别后自动推断；详情页标签可点击直接反查同病症药品；检索页提供「批量补全标签」为存量药品一次补齐
- ⏰ **过期追踪**：按过期时间排序展示，临期药品醒目提醒；**仅在应用内展示，没有系统推送 / 后台通知**，需主动打开查看
- 👨‍👩‍👧 **家庭成员档案**：为每位家人建档，药品与用药计划按人管理
- 💊 **用药计划**：制定服药计划并记录服药历史
- 🤖 **AI 健康助手**：基于你的药箱存量进行问答咨询，支持图片提问
- 🔑 **多 Key 管理**：支持配置多个 API Key 并一键切换
- 🕒 **定时备份**（本版新增）：应用内「我的 → 定时备份」可配 **每日 / 每 X 日 / 每周 X** + 执行时刻 + 保留份数；**需部署服务端**，由 Windows 计划任务无人值守生成 JSON 快照，支持「立即生成一次快照」与状态/最近快照列表。每 X 日以起算日为锚点按日历日取模，跨月不重置
- 🌐 **局域网 HTTPS 部署**（本版新增）：`deploy/` 提供 mkcert 私有 CA + Caddy 的完整 Windows 部署包，手机装一次根证书即可拍照识药；Node 服务让全家设备共用一份药箱数据，带 revision 冲突检测避免互相覆盖
- 💾 **数据自主**：默认存浏览器本地——药品文本元数据等业务数据在 localStorage，**药盒照片在 IndexedDB**（另有 IndexedDB 保存 File System Access API 的文件句柄），也可连接本地文件；部署服务端后全家共用 `medicine-db.json`

## 🚀 快速开始（本地运行）

```bash
git clone https://github.com/hcl910419/medicine-cabinet-deepseek.git
cd medicine-cabinet-deepseek
npm install

# 方式一：纯前端静态模式（本地试用，无后端）
npx vite build       # 构建，产物在 dist/
npx vite preview     # 默认 http://localhost:4173，或直接用任意静态服务器托管 dist/

# 方式二：前后端一体（解锁服务器共享与定时备份）
npm run dev          # http://localhost:3000，Vite 热更新 + API 服务
# 或生产模式（Git Bash / Linux / macOS）
npm run build && NODE_ENV=production npm start
# Windows PowerShell 写法：
#   npm run build; $env:NODE_ENV='production'; npm start
npm run backup       # 手动检查/生成一次定时快照（服务器计划任务会定时调用）
```

> 说明：`npx vite preview` 是纯静态预览，没有 `/api/*`，定时备份页会显示「未检测到备份服务」，此时只能手动下载 JSON。数据目录可用 `MED_DATA_DIR` 指定，端口用 `PORT`；未指定时数据写在当前工作目录。`npm start` 必须带 `NODE_ENV=production`，否则打包后的服务会尝试加载开发用的 Vite 中间件而报错。**局域网 HTTPS 部署请照 [deploy/DEPLOY.md](deploy/DEPLOY.md) 操作**（mkcert + Caddy + Windows 计划任务 + 手机证书分发）。

首屏依赖 Tailwind CDN、Font Awesome CDN、esm.sh 加载 React，**首次打开需要能访问外网**；纯内网离线部署需先本地化这三个依赖。

## 🛠️ 技术栈

| 层级 | 技术 |
|------|------|
| 前端框架 | React 19 + TypeScript |
| 构建工具 | Vite 6 |
| AI 能力 | DeepSeek API：`deepseek-flash`（视觉识别/图片提问）、`deepseek-v4-pro`（文本问答）、Search API（扫码反查）；OpenAI 兼容 `/chat/completions` + `response_format: json_object` |
| 本地存储 | localStorage（药品文本等业务数据）+ IndexedDB（药盒照片 + 文件句柄）+ File System Access API（本地文件同步） |
| 可选后端 | Express（`server.ts`，打包为 `dist/server.mjs`，提供 `/api/server-db`、`/api/backup-*`） |
| 定时快照 | `scripts/backup-lib.mjs` + `scripts/backup.mjs`，Windows 计划任务每 15 分钟检查一次 |
| 局域网 HTTPS | mkcert 私有 CA + Caddy 反向代理（`deploy/`） |
| 部署 | 局域网 Windows 服务器（完整功能）／GitHub Pages（可选，纯静态、无后端） |

## 📦 部署

**部署到家庭局域网服务器（推荐，功能完整）**：见 [deploy/DEPLOY.md](deploy/DEPLOY.md)。内含 mkcert 证书签发、Caddyfile、Windows 计划任务脚本、手机根证书分发页（Android / iOS 步骤）、定时备份配置与排障表。摄像头拍照要求 HTTPS 安全上下文，纯 `http://192.168.x.x` 无法使用。

**GitHub Pages（可选）**：仓库内 `.github/workflows/deploy.yml` 会在推送到 `main` 后自动构建并把 `dist/` 发布到 Pages。需在该仓库 Settings → Pages → Source 选择 `GitHub Actions`。Pages 是纯静态环境，没有 `/api/*`，因此全家共享与定时备份不可用，只有本地数据模式可用；但拍照识别、按病症找药等纯前端功能照常可用（需自填 DeepSeek Key）。

## ❓ FAQ

**Q: 需要 API Key 吗？**
A: 拍照识药、扫码反查和 AI 问答需要。在 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 创建 Key，填到应用内「我的 → AI 密钥」；Key 只保存在你的浏览器本地，支持多 Key 自动轮换。也可用 `DEEPSEEK_API_KEY` 环境变量在构建时注入，但**这样 Key 会被打进前端产物，公开部署的站点切勿这样做**。手工录入、过期追踪、按病症找药、定时备份设置都不需要 Key。

**Q: 「按病症找药」要花钱吗？老数据能用吗？**
A: 完全不调用 API，词表、同义词映射、加权匹配都在浏览器本地完成。药品新增可选字段 `symptoms`（病症标签），旧数据没有该字段也能用——检索时会从适应症等已有文字实时推断标签；想持久化到备份文件，可在检索页点「批量补全标签」。检索默认排除已过期和零库存药品，页面上有开关可放宽；查不到结果会提示可能是常备药缺口。

**Q: 扫码模式会不会额外收费？**
A: 会。扫码模式额外调用一次 DeepSeek Search API（按成功请求次数计费），拍照模式不调用。检索失败或额度不足时自动降级为纯视觉识别，不阻断录入。

**Q: 扫码入库后照片是二维码，想换成药盒正面照，会重新扣费吗？**
A: 不会。详情页点「更换药盒照片」拍照后直接落库，编辑页点图片区拍照只更新表单里的图片，两者都不调用 DeepSeek，也不会改动药品其他字段。若还想用新照片更新名称、适应症等信息，在编辑页点「再次识别」（会弹确认框，识别结果覆盖表单已填内容），这时才发起一次 OCR 视觉识别，不走收费的条码检索；主页「拍照识别 / 扫码入库」入口的原有识别行为不变。

**Q: 药盒照片存在哪里？老数据要手动迁移吗？导出备份会受影响吗？**
A: 拍照时先等比缩到最长边 1280、JPEG 质量 0.75，再存入浏览器 IndexedDB（`SmartMedPhotoDB` 的 `photos` store，以药品 id 为键），localStorage 只保留药品文本字段。启动时 `db.initStorage()` 会**自动把旧版 localStorage 里的 `photoUrl` 迁入 IndexedDB**，顺序是「先写 IndexedDB 成功、再剥离旧字段」，中途失败不会丢照片，无需手动操作；若 IndexedDB 不可用则自动保持原有 localStorage 行为并提示。**导出功能不受影响**：导出 / 服务器同步 / 定时快照仍是包含全部照片的完整 JSON（内存照片缓存会在导出时合并回去），导入旧格式备份也会自动把照片写回 IndexedDB；因此这些 JSON 的体积仍随照片数量增长，服务端请求上限为 50mb。

**Q: 录入很多条药品后点「保存」没反应、也没有报错，是怎么回事？**
A: 旧版把照片塞进 localStorage，约 30 条带图药品就会顶满浏览器 5MiB 配额，`setItem` 抛 `QuotaExceededError` 且当时无人捕获，导致保存后的提示与跳页代码全部中断。本版已把照片迁到 IndexedDB 并压缩，同时给所有存储写入加了异常捕获：真再遇到配额不足或 IndexedDB 故障，会直接显示「保存失败：本地存储空间已满…」或「数据同步失败…」的红色提示，不再静默失败。若你用的是旧版 `dist`，请重新 `npm run build` 并更新服务器上的部署文件。

**Q: 为什么不用 Gemini 的 responseSchema / googleSearch？**
A: 二者是 Gemini 专有能力。这里改用 `response_format: {"type":"json_object"}` + prompt 内 JSON 示例约束输出，并用独立 Search API 做两步检索；原有正则提取 JSON 的兜底逻辑保留。

**Q: 定时备份为什么必须部署服务器？手机锁屏会不会漏备份？**
A: 纯静态网页没有常驻进程，页面关掉定时器就不跑，且无用户手势的自动下载会被浏览器拦截；iOS Safari / Firefox 也不支持静默写盘的 File System Access API。所以本版把定时快照放在服务器：Windows 计划任务每 15 分钟调用 `scripts/backup.mjs`，它读 `backup-config.json` 判断「每日 / 每 X 日 / 每周 X + 时刻 + 今天是否已备份」，到点就把 `medicine-db.json` 复制成带日期的快照并按保留份数清理。手机是否开机、是否打开网页都不影响。静态预览与 GitHub Pages 模式下设置页会提示「未检测到备份服务」，只保留手动下载。

**Q: 家里人用不同手机，药箱数据是同一份吗？**
A: 按 DEPLOY.md 部署服务端后是同一份：应用启动时自动连 `/api/server-db`，载入服务器数据，之后每次改动写回。两台设备同时写时后写入方会收到 409 冲突，应用自动刷新为服务器最新数据并提示重做本次操作，避免静默覆盖。纯静态 / GitHub Pages 模式下各设备数据互不相通，只能靠导出导入 JSON 传递。

**Q: 我的药品数据会上传吗？**
A: 默认全部存在浏览器本地（照片在 IndexedDB）；使用局域网服务器部署时，数据会同步到你自己服务器上的 `data/medicine-db.json`（含照片的完整 JSON），不经过公网。除非你主动部署了服务端，否则不会离开设备。AI 识别时，药盒照片会发送给你自己配置的 DeepSeek API（这是唯一出设备的业务数据）。

**Q: 手机能用吗？**
A: 能，是响应式移动网页界面（**不是 PWA / 没有离线 service worker**），手机浏览器打开即可使用；拍照识药需允许摄像头权限，且必须走 HTTPS 或 localhost。

**Q: 网页版点「连接服务器」报错 / 自动连接失败？**
A: 那是自托管功能，GitHub Pages 与 `vite preview` 纯静态环境没有后端，应用会自动回退到浏览器本地数据模式；核心功能不受影响。局域网部署按 DEPLOY.md 配好 Caddy 与 Node 服务后即可连上。

## 📄 许可证

沿用上游的 [MIT](LICENSE) 许可证，并保留原作者 yifenqian1990-wq 的版权声明；本版新增与修改部分同样按 MIT 提供。

## ⚠️ 免责声明

本应用的 AI 健康助手回答仅供参考，不构成医疗建议。用药请遵医嘱，紧急情况请及时就医。
