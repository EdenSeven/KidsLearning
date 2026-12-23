# 「知错智学」微信小程序 · 阿里云 FC 后端接入指南

> **适用版本**：小程序不再使用微信云开发（CloudBase / 云函数），改为复用 Web 端同一套
> **阿里云函数计算 FC 3.0 + OSS** 后端。小程序与 Web 端读写同一份 `db.json`，真正多端同步。
> 服务端部署见 [`server/DEPLOY_ALIYUN.md`](../server/DEPLOY_ALIYUN.md)，本文只讲小程序侧。

---

## 一、架构总览

```
微信小程序  ──wx.request(X-Family-Token)──▶  FC 自定义域名（已备案 + HTTPS）
                                              │
                    ┌─────────────────────────┼─────────────────────────┐
                    ▼                         ▼                         ▼
            GET/PUT /api/state        POST /api/ai-proxy        POST /api/ai/chat
            （整包 db + rev 锁）      （透传大模型 Key）        （服务端托管 Key）
                    │                         │                         │
                    ▼                         └──────────▶ 百炼 / DeepSeek / 混元 …
             OSS 私有 Bucket
             kids-learning/db.json
                    ▲
            Web 端（GitHub Pages / FC 同源）也读写这一份
```

**关键点**：FC 后端是「整包 db.json + `rev` 乐观锁」，小程序原来是「CloudBase 按 collection 分表」。
`miniprogram/utils/cloud-store.js` 负责两端结构映射，页面代码无需改动。

---

## 二、前置条件（服务端，Boss 已有）

| 项 | 要求 | 检查方式 |
| :--- | :--- | :--- |
| 自定义域名 | 已 **ICP 备案**（2026-12-10 Boss 确认已完成），绑定到 FC 函数，HTTPS 证书有效 | 浏览器打开 `https://域名/api/health` 返回 JSON |
| request 合法域名 | 该域名已加入微信公众平台白名单（见第三节） | 真机预览不报 `request:fail` |
| OSS 私有 Bucket | 已配置 `OSS_BUCKET` / `OSS_ACCESS_KEY_*` | `/api/health` 返回 `"storage": "oss"` |
| 双口令 | `USER_TOKEN` / `ADMIN_TOKEN` 已设置 | `/api/auth/me` 带 `X-Family-Token` 返回 `authenticated:true` |
| 函数超时 | **≥ 120 秒** | `server/s.yaml` 已改为 `timeout: 120`，需重新部署 |

### 当前部署实测（2026-12-10）

**生产地址：`https://zhicuozhixue.top`**（Boss 提供，已 ICP 备案，HTTPS 证书有效）。从公网实测：

| 探测 | 结果 |
| :--- | :--- |
| `GET /api/health` | `200` · `{"ok":true,"storage":"oss","authRequired":true,"aiConfigured":false}` |
| `GET /api/auth/me`（无口令） | `200` · `{"authenticated":false,"role":null,...}` |
| `GET /api/state`（错误口令） | `401` · `{"error":"请先输入家庭口令解锁"}` |
| `GET /`（根路径） | `200` · `text/html`，约 66 KB，标题「知错智学 · AI 学情诊断与错题闭环」 |
| HTTPS / 响应 | 证书校验通过，无重定向，约 0.25s |

**由此确认两件事**：

1. **该域名同时托管 Web 版与 API**。Web 端 `_apiBase()` 默认返回相对路径 `'.'`，在 `https://zhicuozhixue.top/` 打开会**自动同源连后端**，不用填 `?fc=` 参数；PWA「添加到主屏幕」也直接用这个域名，比 GitHub Pages 项目页路径更干净（详见 `docs/ANDROID_PWA.md`）。
2. **`aiConfigured:false` = 服务端尚未配置 `AI_API_KEY`**。此时家人设备即使打开「服务端托管大模型 Key」开关也拿不到 AI 能力，需二选一：① 在 FC 环境变量补 `AI_API_KEY`（可加 `AI_MODEL` / `AI_VISION_MODEL` / `AI_TEXT_MODEL`），推荐；② 各设备在小程序「家庭与设置」里自行配置大模型 Key，走 `/api/ai-proxy` 透传。见第八节。

> ⚠️ **域名备案 ≠ 小程序备案**：这是两个独立的备案，网站/域名 ICP 备案不能替代小程序备案。
> - **体验版（家庭自用，推荐）**：不需要小程序备案，不需要微信审核，今天就能用，最多 15 位体验成员。
> - **正式版（对外发布）**：必须另外在小程序后台完成**小程序备案**（免费，平台初审 1–2 工作日 + 管局 1–20 工作日）+ 提交微信审核 + 配置用户隐私保护指引。
> 备案期间可正常开发与体验版测试，不影响进度。

> ⚠️ **改了 `s.yaml` 必须重新部署才生效**：在项目根目录执行 `s deploy -t server/s.yaml`。
> 推理模型（`hy4-flash` / `deepseek-reasoner`）先吐 `reasoning_content` 再吐正文，60s 容易被截断；
> 小程序 `wx.request` 的 AI 超时也统一设为 120s。

> **排查「提交 AI 后没反应 / `Function timed out after 60 seconds`」**（2026-12-23）
> 报错里的秒数是**线上函数当前超时**，不是 `s.yaml` 里写的值 —— 出现 60s 就说明 120s 从未部署上去（或函数被重建回滚）。先在项目根目录执行 `s deploy -t server/s.yaml`，再探 `/api/health` 确认。
> 另一个高频放大器：AI 纠错（`refineMistakeWithAi`）曾把题干内嵌的 `<img src="data:image/...;base64,...">` 原图随 `JSON.stringify` 塞进 prompt，输出要求又让模型「保留 `<img>` 配图标签」→ 必须回吐数万字符 base64 → `finish_reason:'length'` → 自动翻倍预算重试 → 稳定打满超时。现口径是**文本与图片分两路**：`stripInlineBase64Images` 把文本里的内联图换成 `[题目配图]` 占位符、输出要求禁止回吐 `<img>`/base64，`collectInlineBase64Images` 则把原图提取出来以 `image_url` 视觉输入传给模型（最多 3 张，`modelType:'vision'`），前端 `figMatch` 自动补回原图。这样纠错仍能看到题目原图（含详情页「AI 重新分析」这类没有裁剪草稿的场景），又不会把 base64 灌进输出。
> 服务端 `/api/ai/chat` 与 `/api/ai-proxy` 的上游请求现由 `AI_UPSTREAM_TIMEOUT_MS`（默认 110000ms，**必须小于函数 timeout**）限时，超时返回 **504 JSON `{error}`**，不再让 FC 硬杀函数、前端拿到非 JSON 错误页而「没反应」。

---

## 三、微信公众平台配置（必须，且只做一次）

1. 登录 [微信公众平台](https://mp.weixin.qq.com/) → **开发管理 → 开发设置 → 服务器域名**。
2. 在 **request 合法域名** 添加 `https://zhicuozhixue.top`（本项目生产地址，一次填对，每月可改次数有限）。
   - 域名已完成 ICP 备案（Boss 2026-12-10 确认）；**新备案域名需等 24 小时后**才能配置。
   - 每月可修改次数有限，一次填对。
3. 约束（微信官方硬性要求）：
   - 只支持 **HTTPS**，不能用 IP / localhost，不带端口（配了端口就必须带端口请求）；
   - 域名必须 **已 ICP 备案**，新备案域名需等 24 小时后才能配置；
   - 配置时需在域名根目录放置微信校验文件（FC 静态托管 `web/` 目录可放）。
4. 本地调试可在微信开发者工具勾选「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」，
   但**体验版 / 正式版必须走已备案域名**。

> FC 自带的 `*.fcapp.run` / `*.fc.aliyuncs.com` 是阿里云域名，无法由你备案，
> 且响应会被强制加 `content-disposition: attachment`，**不能**填进小程序合法域名。

---

## 四、小程序端配置（发布时只改一处）

### 步骤 0：域名（✅ 已配置，通常无需再改）

**`miniprogram/config.js` 已填入生产地址**，家人打开小程序会自动带出，无需逐台手填：

```js
const DEFAULT_FC_BASE_URL = 'https://zhicuozhixue.top';
```

仅当更换域名或部署到另一套 FC 时才需要改这一行（改完记得同步更新 `utils/fc-client.js` 的错误提示与设置页 placeholder 里的示例地址）。

- 完整 `https://` 前缀，**不要尾斜杠、不要路径**。
- ❌ 不要填 `*.fcapp.run` / `*.fc.aliyuncs.com`（无法备案）。
- ❌ **不要把家庭口令、API Key、AppID 写进代码**，口令仍由各设备首次使用时手填。
- 填好后，家人打开小程序设置页会自动带出该地址，**只需填家庭口令**，不用逐台手填服务地址。

> 留空 = 不预置地址，小程序保持纯本地模式，仍可在「设置 → 云端服务」手动填写。

### 步骤 1～3：导入与连接

1. 用微信开发者工具导入项目根目录（`project.config.json` 已含真实 AppID `wx03c0cac3664762e7`）。
2. 编译运行 → 进入 **「设置」→「云端服务（阿里云 FC）」**：
   - **服务地址**：已由 `config.js` 自动带出（无需手填，也可临时改成别的地址测试）
   - **家庭口令**：填 `USER_TOKEN`（日常使用）或 `ADMIN_TOKEN`（要改系统配置时）
   - 点 **「测试连接」** → 应返回角色、OSS 存储状态、服务端 AI 是否配置
   - 点 **「保存并同步」** → 立即拉取云端整包数据，与 Web 端合并
3. 顶部状态变为「已连接 · 管理员 / 普通成员」即接入成功。

**降级行为**：不填口令 / 点「断开云端服务」→ 小程序回到**纯本地模式**（`wx.setStorageSync`），
所有错题功能照常可用，只是不与 Web 端同步、AI 不可用。断开后即使 `config.js` 有默认地址也不会自动重连，
需重新在设置页保存一次。

---

## 五、数据映射（cloud-store.js 内部完成，无需关心实现）

| 小程序本地集合 | FC `db.json` 字段 | 说明 |
| :--- | :--- | :--- |
| `mistakes` | `mistakes[]` | 字段基本兼容；小程序额外的 `family_code / ai_detected / user_hint` 会被保留 |
| `children` | `children[]` | `grade / semester` 与 `current_grade / current_semester` 双写兼容 |
| `subjects` | `subjects[]` | 学科与知识点词库 |
| `ai_reports` | `ai_reports[]` | 学情诊断报告 |
| `daily_progress` | `daily_progress[childId][dateKey]` | 两端结构天然一致 |
| `ai_config` | `ai_config` | 模型配置；**普通成员读到的 `apiKey` 会被服务端清空**（防泄漏） |
| — | `chapters[] / papers[]` | 小程序不管理，推送时原样保留，**不会清掉 Web 端章节词库与试卷** |

**同步机制**：
- 读操作前 `GET /api/state`（3 秒缓存），整包写入本地各集合；
- 写操作先写本地、再 `PUT /api/state` 带 `expectedRev`；
- 遇到 **409 冲突**：按 `_id` 合并本地较新记录后自动重推一次；
- 云端请求失败**绝不阻塞本地录入**，数据留在本机，控制台打印告警。

---

## 五之二、拍错题分步交互（与 Web 端口径一致）

`pages/capture` 采用 **`pick → crop → review` 三段分步**，每步只渲染一块内容，顶部步骤条可回退到已完成阶段，核对阶段底部有固定保存栏（不用滚到表单最底）。与 Web 端 `state.captureStage` / `setCaptureStage()` 口径一致。

| 阶段 | 内容 | 进入方式 |
| :--- | :--- | :--- |
| `pick` | 拍照/选图、手动录入入口 | 初始态；移除图片或保存成功后回到此步 |
| `crop` | 框选区域、AI 模型选择、识别按钮、识别中处理态 | 选图成功自动进入 |
| `review` | 核对编辑全部字段、AI 纠错、底部固定「保存到错题本」 | 识别成功 / 手动录入 / 识别失败选「手动录入」 |

约束：步骤条**只允许回退**，不允许向前跳；识别进行中禁止切阶段；手动录入（无原图）不会进入空框选页。阶段切换由 `_setStage()` 统一维护 `stage / stageIdx / showReview` 并滚回顶部。

---

## 六、双口令权限口径（与 Web 端一致）

| 角色 | 能做什么 | 不能做什么 |
| :--- | :--- | :--- |
| 普通成员 `USER_TOKEN` | 录入 / 浏览 / 重做 / 编辑 / 删除错题、问 AI、标记已攻克、举一反三、生成诊断报告 | 改孩子档案、学科与知识点词库、章节词库、AI 模型配置、系统设置与备份导入导出 |
| 管理员 `ADMIN_TOKEN` | 全部 | — |

> 服务端 `PUT /api/state` 对普通成员会用云端值覆盖 `children / subjects / chapters / ai_config`。
> 因此**在小程序里改孩子档案或模型配置，请使用管理员口令**，否则会「保存成功但下次拉取回滚」。
> **两端前端都隐藏管理入口 + 服务端兜底**：Web 端 `body.is-user-role` 隐藏管理导航，
> 小程序设置页以 `canManage`（纯本地模式或 `admin` 角色才为 true）隐藏「孩子档案管理」与「云端共享大模型配置」两张卡片，
> 普通成员改为显示一张「权限说明」卡。纯本地模式无权限概念，全部可配。

**AI Key 的两种模式**：

| 模式 | 设置 | Key 存放 | 适用 |
| :--- | :--- | :--- | :--- |
| 透传（默认） | 关闭「服务端托管大模型 Key」，在「云端共享大模型配置」填 API Key | 小程序本地 + 请求体经 FC 转发 | 管理员自己手机 |
| 服务端托管（推荐全家） | 打开开关 | **只在云端 `ai_config.profiles`**，不下发到手机 | 普通成员手机，全家只配一次 |

服务端托管模式走 `/api/ai/chat` 的 `profileId` 分支，要求管理员**先在云端保存过含 Key 的模型配置**
（Web 端「系统设置 → 模型配置 → 推送到云端」，或用管理员口令在小程序设置页保存一次）。
普通成员拿不到明文 Key，必须走这个模式，否则 AI 识题会提示缺少 Key。

### 怎么切换模型（2026-12-22）

**先分清两套配置源，切换方式完全不同**：

| 配置源 | 谁决定模型 | 切换方式 |
| :--- | :--- | :--- |
| **FC 环境变量**（`AI_MODEL` 等，服务端托管开关打开且未选中配置档时） | `server/index.js` 的 `getAiEnvConfig()`：`model = body.modelType === 'vision' ? ai.visionModel : ai.textModel`，**忽略客户端传的 `model`** | 改 FC 环境变量后 `s deploy -t server/s.yaml` 重新部署 |
| **云端 `ai_config.profiles`**（设置页「云端共享大模型配置」保存的档） | `/api/ai/chat` 的 `profileId` 分支：`model = body.model || prof.textModel || prof.visionModel`，**客户端选的模型优先** | 设置页点模型 chip（小程序 `onSelectModel` / Web 端模型选择），无需重新部署 |

**服务端环境变量的三个变量（分层）**：

| 变量 | 作用 | 回落 |
| :--- | :--- | :--- |
| `AI_MODEL` | 兜底默认模型 | `qwen-plus`（`s.yaml` 默认值） |
| `AI_TEXT_MODEL` | 文本任务：诊断报告、举一反三、AI 讲题、模型连通性测试 | `AI_MODEL` |
| `AI_VISION_MODEL` | 拍照识题、拍照批改（`modelType: 'vision'`） | `AI_MODEL` → `AI_TEXT_MODEL` |
| `AI_API_URL` | OpenAI 兼容接口地址 | 通义千问兼容模式 |
| `AI_API_KEY` | 服务端托管密钥（**不入库**，FC 控制台直接配） | — |

即 `defaultModel = AI_MODEL || AI_TEXT_MODEL`、`visionModel = AI_VISION_MODEL || defaultModel`、`textModel = AI_TEXT_MODEL || defaultModel`。
想让「识图用视觉模型、文本用便宜快模型」，分别设 `AI_VISION_MODEL=qwen-vl-max` 与 `AI_TEXT_MODEL=qwen-plus` 即可。

**推荐操作**：日常切换走**设置页的模型 chip**（不重新部署、立即生效、全家同步）；只有要换厂商 / 换 Key / 改默认分层时才动 FC 环境变量。
**纠错场景也能就地切换**：Web 详情页「AI 纠错与重新分析」对话框、核对页 AI 纠错条，以及小程序对应的重新分析弹窗 / 核对页，都挂了同一份配置档模型下拉（Web `onQuickModelSwitch`、小程序 `onModelPickerChange` 写回 `selectAiModel`），切完立即作用于本次纠错，带图纠错时可直接换到支持图片输入的模型。
注意环境变量模式下，客户端 `model` 参数被服务端忽略，只按 `modelType` 二选一 —— 在设置页点模型 chip 不会改变实际调用的模型。

**验证当前生效模型**：带 `X-Family-Token` 请求 `GET /api/auth/me`，返回里的 `aiModel` 即 FC 环境变量的 `textModel`；
`GET /api/health` 的 `aiConfigured` 表示服务端 Key + 模型是否就位。

---

## 七、不再需要的东西

- ❌ 微信云开发（CloudBase）环境、云环境 ID `cloud_env_id`
- ❌ `cloudfunctions/aiProxy`、`cloudfunctions/familyInit` 的部署
- ❌ 6 个 CloudBase 数据库集合（`families / children / subjects / mistakes / ai_reports / daily_progress`）
- ❌ 在小程序后台为大模型厂商域名配置合法域名（AI 全部由 FC 转发）

> `cloudfunctions/` 目录与旧代码暂时保留在仓库以兼容回滚，但已从 `project.config.json`
> 移除 `cloudfunctionRoot`，并加入 `packOptions.ignore`，**不会进入小程序上传包**；代码已不再引用。
> 确认无回滚需求后可整个删除。

---

## 八、常见坑速查

| 现象 | 原因 / 处理 |
| :--- | :--- |
| **「加载失败，请下拉重试」**（进错题页就弹） | 多为数据层调用了未定义函数导致 bootstrap 抛错。2026-12-11 修复：组卷模块从旧 CloudBase 版移植时残留 `ensureInitialized` / `readCollection` / `writeCollection` / `syncAfterLocalWrite` / `getId`（已在 FC 改造中删除或更名），现已补兼容别名并统一走 `pullFromFc` / `pushToFc`；`ai-client.js` 的 `resolveEffectiveAiConfig` 同类问题也已补。若仍复现，开调试器看 `console.error('[mistakes] bootstrap error')` 的具体报错 |
| `无法连接云端服务：request:fail ...` | 域名没加进 request 合法域名 / 未备案 / 证书失效；或填了 `*.fcapp.run` |
| 连接测试提示「口令不正确」 | `X-Family-Token` 与服务端 `USER_TOKEN` / `ADMIN_TOKEN` 不一致；注意别带空格 |
| `/api/health` 返回 `storage: "local"` | 没配 OSS；FC 实例重启后数据会丢，按 `server/DEPLOY_ALIYUN.md` 补 OSS 环境变量 |
| 普通成员 AI 识题报「请先配置 API Key」 | 服务端清空了 Key；打开「服务端托管大模型 Key」开关。⚠️ 若 `/api/health` 返回 `aiConfigured:false`，说明 FC 的 `AI_API_KEY` 没配，开关也无效，先补环境变量或改用本机透传 |
| 改了孩子档案又被还原 | 用的是普通成员口令；换 `ADMIN_TOKEN` |
| AI 请求 200 但内容为空 | 推理模型输出预算被思考链吃光；两端已自动抬到 6000 并在截断时重试到 12000，仍失败请换非思考模型（见 `server/DEPLOY_ALIYUN.md` 第五节） |
| 多设备同时录入互相覆盖 | 正常走 409 合并；若持续冲突，点「立即拉取云端」手动同步 |

---

## 九、发布

### 路径 A：体验版（家庭自用，0 元，推荐）

**命令行上传（推荐，免开开发者工具 / 免扫码）**：用官方 `miniprogram-ci` + 代码上传密钥，
脚本 `tools/mp-upload.cjs` 已封装，密钥放 `.secrets/private.<appid>.key`（已被 .gitignore 忽略）：

```bash
npm install --no-save miniprogram-ci   # 首次
node tools/mp-upload.cjs --check       # 本地自检（不联网）
node tools/mp-upload.cjs               # 上传，版本取 package.json，备注为完整说明
node tools/mp-upload.cjs --version=1.0.1 --desc="本次改动说明"
node tools/mp-upload.cjs --preview     # 只生成预览二维码
```

- 备注已写足（192 字符，个人使用 / 家庭错题管理 / 自用不对外 / 数据仅存自有 FC + OSS）。
- 固定 `robot: 1`：**首次**在后台把该 robot 的版本「选为体验版本」后，后续同 robot 上传会自动成为体验版且二维码不变。
- 硬前提：公众平台「小程序代码上传」生成密钥，并配 **IP 白名单**或关闭白名单限制（家庭宽带出口 IP 会变，脚本会打印当前出口 IP 便于核对）。
- 脚本绝不读入/打印密钥内容，且自检 `miniprogram/` 下无 `.key`，避免密钥被打进代码包。

**或用开发者工具**：右上角「上传」，填版本号与备注。之后同样去后台选为体验版。

1. 公众平台 → **版本管理** → 把开发版本 **「选为体验版本」**（仅首次必做）。
2. **成员管理 → 体验成员** 添加家人微信号（个人主体最多 15 人）。
3. 家人扫「体验版二维码」打开后，各自在「设置 → 云端服务」填**家庭口令**即可（服务地址已由 `config.js` 带出）。

> 家庭自用无需提交微信审核、无需微信认证（30 元/年）、**无需小程序备案**；
> 但 **FC 自定义域名的 ICP 备案** 是硬前提（微信要求 request 合法域名已备案）。

### 路径 B：正式版（对外发布，需额外合规）

1. 小程序后台 → **设置 → 小程序备案** 单独提交（网站备案不能替代），等待 1–20 工作日。
2. 补齐 **用户隐私保护指引**（涉及拍照/相册需声明）、按类目可能需要 UGC 信息安全声明。
3. 提交微信审核；每个小程序每周最多 3 次提审，建议先用体验版真机验收再提。
4. 审核通过并发布后，任意微信可搜索/扫码打开。

> 两条路径都不影响代码：同一个工程、同一个 `config.js`、同一份 FC `db.json`。

---

## 十、上线前自检清单

| # | 检查项 | 通过标准 |
| :-- | :--- | :--- |
| 1 | `miniprogram/config.js` | 已填真实已备案域名，无尾斜杠、无路径 |
| 2 | 微信公众平台 request 合法域名 | 域名已添加且备案满 24h |
| 3 | `https://域名/api/health` | 返回 `{"ok":true,...}`，`storage` 为 `oss` |
| 4 | `s deploy -t server/s.yaml` | 已重新部署，函数超时 120s 生效 |
| 5 | 开发者工具编译 | 无报错；关闭「不校验合法域名」后真机预览也能连 |
| 6 | 设置页「测试连接」 | 返回角色 / OSS 状态 / 服务端 AI 配置 |
| 7 | 「保存并同步」 | 状态变「已连接」，与 Web 端数据一致 |
| 8 | 服务端托管大模型 Key | 家人设备打开该开关，普通成员才能用 AI 识题 |

> **2026-12-10 实测状态**：第 1、3 项已通过（域名已填入 `config.js`；`/api/health` 返回 `ok:true`、`storage:oss`，401 拦截生效，HTTPS 证书有效）；
> 第 8 项**当前未通过** —— `aiConfigured:false`，需在 FC 环境变量补 `AI_API_KEY`；第 2、4、5、6、7 项需在微信后台 / 开发者工具侧确认。

> 校验脚本口径：13 个 JS 语法、10 个 JSON、20 处 require、7 页面四件套、
> 85 个 WXML 事件绑定、fc-client 状态机（默认值/保存/断开/重连）、服务端 5 个路由 —— 28/28 PASS。
