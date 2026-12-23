# 家庭错题本 · 阿里云 FC 3.0 + OSS 部署指南

本文档说明如何将本项目部署到 **阿里云函数计算 FC 3.0 + 对象存储 OSS（私有读写）**，实现手机、平板、电脑多端云同步与家庭双口令权限控制。

---

## 一、前置准备（阿里云控制台）

### 1. 创建私有 OSS Bucket
1. 登录阿里云控制台 → **对象存储 OSS** → **Bucket 列表** → **创建 Bucket**。
2. 建议配置：
   - **Bucket 名称**：如 `kids-mistakes-home`（全局唯一）
   - **地域**：选择离家最近的地域（如 **华东1（杭州）** `cn-hangzhou`）
   - **读写权限**：**私有（Private）**（重要！不要选公共读）
   - **存储类型**：标准存储

### 2. 创建最小权限 RAM 子账号（获取 AccessKey）
1. 进入 **RAM 访问控制** → **用户** → **创建用户**（如 `kids-mistakes-fc`），勾选 **OpenAPI 调用访问**。
2. 保存生成的 `AccessKey ID` 和 `AccessKey Secret`。
3. 为该用户 **添加权限** → 创建自定义权限策略，仅授予目标 Bucket 的读写权限（把 `kids-mistakes-home` 替换为你的 Bucket 名）：

```json
{
  "Version": "1.0",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "oss:GetObject",
        "oss:PutObject"
      ],
      "Resource": [
        "acs:oss:*:*:kids-mistakes-home/*"
      ]
    }
  ]
}
```

---

## 二、部署到函数计算 FC 3.0

### 方式 A：使用 Serverless Devs 命令行（推荐）
1. 本地安装 Serverless Devs（需要 Node.js 18+）：
   ```bash
   npm install -g @serverless-devs/s
   s config add
   ```
2. 设置环境变量并执行部署：
   ```bash
   # 在项目根目录 KidsLearning/ 下执行
   s deploy -t server/s.yaml
   ```

### 方式 B：阿里云 FC 控制台手动创建
1. 进入 **函数计算 FC 3.0** → **函数** → **创建函数** → 选择 **Web 函数**（或 **Custom Runtime / Node.js 20**）。
2. 将整个 `KidsLearning` 目录打包上传（需包含 `server/` 与 `web/`，无需 `node_modules`）。
3. 启动命令设置为：`node server/index.js`，监听端口设置为：`9000`。
4. 在函数 **配置 → 环境变量** 中添加以下变量：

| 变量名 | 说明 | 示例值 |
| :--- | :--- | :--- |
| `PORT` | 监听端口 | `9000` |
| `USER_TOKEN` | 普通家庭成员口令（错题增删改 / 重做 / 练变式；不可改系统配置） | `KidStudy#2026` |
| `ADMIN_TOKEN` | 家长管理员口令（额外可改孩子档案、学科词库、模型与系统设置） | `ParentAdmin#2026!` |
| `SESSION_SECRET` | Cookie 签名密钥（建议随机长字符串） | `your-random-32char-secret` |
| `OSS_REGION` | OSS 地域 | `cn-hangzhou` |
| `OSS_BUCKET` | OSS Bucket 名称 | `kids-mistakes-home` |
| `OSS_ENDPOINT` | 同地域建议用内网 Endpoint（免流量费） | `oss-cn-hangzhou-internal.aliyuncs.com` |
| `OSS_OBJECT_KEY` | 云端数据文件 Key | `kids-learning/db.json` |
| `OSS_ACCESS_KEY_ID` | RAM 子账号 AccessKey ID | `LTAI5t...` |
| `OSS_ACCESS_KEY_SECRET` | RAM 子账号 AccessKey Secret | `...` |
| `AI_API_URL` | （可选）服务端托管大模型地址 | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| `AI_API_KEY` | （可选）服务端托管大模型 Key | `sk-...` |
| `AI_VISION_MODEL` | （可选）识图模型 | `qwen-vl-max` |
| `AI_TEXT_MODEL` | （可选）文本诊断/出题模型 | `qwen-plus` |

> 若暂时不配置 `OSS_BUCKET`，服务会自动退回到本地 `server/data/db.json`（适合在 ECS / 轻量应用服务器或本机直接运行）。

---

## 三、绑定自定义域名与 HTTPS（手机端必看）

阿里云函数计算自带的临时测试域名（`*.fcapp.run`）在浏览器直接访问网页时会被强制触发下载：
1. 在 **函数计算 FC 控制台 → 域名管理 → 添加自定义域名**，填入已备案的二级域名（如 `zhicuozhixue.top`）。
2. 在域名 DNS 解析添加对应的 CNAME 记录指向 FC 提供的公网地址。
3. 开启 **HTTPS** 并申请/绑定阿里云免费 SSL 证书，路由规则将 `/*` 指向函数 `kids-learning-web`。
4. 完成后手机浏览器打开 `https://zhicuozhixue.top`，即可解锁使用并「添加到主屏幕（PWA）」。

---

## 四、GitHub Pages 静态前端的 CORS 限制与接入（重要）

> ✅ **2026-12-10 更新**：生产已启用 `https://zhicuozhixue.top`，FC 同时托管 `web/` 静态资源与 `/api/*`。
> 直接打开该域名时 Web 端 `_apiBase()` 走相对路径 `'.'`（同源），**不存在下面的 CORS 问题，也无需 `?fc=` 参数**。
> 本节仅适用于仍从 GitHub Pages 项目页访问的备用场景。

若前端部署在 **GitHub Pages**（`https://<user>.github.io/<repo>/web/`）等纯静态托管，**浏览器直连第三方大模型 API 一定会失败**：

```
Access to fetch at 'https://xxx/v1/chat/completions' from origin 'https://xxx.github.io'
has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header ...
```

原因：请求带 `Authorization` 头会触发 CORS 预检（OPTIONS），而多数国内大模型网关不返回 `Access-Control-Allow-Origin`。这是浏览器安全限制，**前端代码无法绕过**；同理也不应把 API Key 明文放在静态站点里。

### 正确做法：走服务端 AI 代理
1. 按本文第一~三节部署 `server/index.js`（FC / ECS / 本机均可），确保 `/api/ai-proxy` 与 `/api/ai/chat` 可访问。服务端已配置 CORS 头（`Access-Control-Allow-Origin` 回显来源 + `Allow-Credentials`），专门用于兼容跨源静态前端。
2. 在前端 **「系统设置 → 数据备份与云端同步」** 填写该服务地址（如 `https://zhicuozhixue.top`），并用家庭口令解锁。
   - 也可通过 URL 参数一次性注入：`https://<user>.github.io/<repo>/web/?fc=https://zhicuozhixue.top`
3. 「直连大模型 API 模式」检测到已配置服务地址后会**自动经 `/api/ai-proxy` 转发**，不再发起注定失败的跨域直连；代理接口需要家庭口令，未解锁会给出明确提示。
4. 更推荐 **「云端托管代理模式」**：把 `AI_API_KEY` 配在服务端环境变量（见第二节表格），浏览器完全不接触 Key，走 `/api/ai/chat`。

### 三种模式对照
| 模式 | Key 存放位置 | 纯静态 Pages 可用性 |
| :--- | :--- | :--- |
| 本地演示模式 | 无 | ✅ 可用（本地示例数据） |
| 云端托管代理模式 | 服务端环境变量 | ✅ 需已配置服务地址并解锁 |
| 直连大模型 API 模式 | 浏览器本地 | ⚠️ 仅在「同源后端」或「已填服务地址」时可用；纯静态直连必然被 CORS 拦截 |

> 未配置服务地址时，前端会给出可操作的中文提示，而不是抛一句裸 CORS 报错。本地开发用 `server/dev-server.js`（8765）自带 `/api/ai-proxy`，同源直连失败会自动回退到它。

---

## 五、推理模型「请求成功但返回空内容」

### 现象
用混元 `hy4-flash`（腾讯 TokenHub `https://tokenhub.tencentmaas.com/v1`）等**推理模型**识别错题时，接口返回 200，但 `choices[0].message.content` 是空字符串，前端拿不到识别结果。响应里通常是：

```json
{
  "choices": [{ "finish_reason": "length", "message": { "content": "", "reasoning_content": "（长篇思考过程）" } }],
  "usage": { "completion_tokens": 2000, "completion_tokens_details": { "reasoning_tokens": 2000 } }
}
```

### 根因
推理模型会先输出 `reasoning_content`（思考链）再输出正文 `content`。若 `max_tokens` 给得太小（旧版识别任务只给 2000），**2000 token 全部被思考链吃光**，`finish_reason` 变成 `length`，模型还没开始写 JSON 就被截断。这不是 CORS、不是 Key 失效、也不是服务端故障 —— 请求本身是成功的。

### 当前处理（Web 端 + 小程序端一致）
1. 所有 `jsonMode` 结构化任务（识别错题、举一反三、诊断报告等）的输出预算**自动抬到至少 6000**；`max_tokens` 只是上限，普通模型不会因此多消耗 token。
2. 若仍出现 `finish_reason === 'length'` 且正文为空（或 JSON 被截断），**自动加大预算重试一次**（上限 12000）。
3. 两次都失败才报错，并给出可操作提示：换用非思考模型（如 `qwen-plus` / `hunyuan-turbos-latest`）或缩小裁剪范围。
4. 连通性测试（`testAiConnection`）保留「有 `reasoning_content` 即视为连通」，不触发重试。

### 建议
- 结构化 JSON 抽取任务优先用**非思考 / 快模型**（`qwen-plus`、`hunyuan-turbos-latest`、`mimo-v2.6-flash`），更快更省，也不会把预算浪费在思考链上。
- 推理模型 + 6000~12000 token 生成可能接近 **120 秒**超时上限（`server/s.yaml` 已由 60s 调整为 120s，与小程序 `wx.request` 对齐，改动后需 `s deploy -t server/s.yaml` 重新部署）；若频繁超时，请换模型而非继续加大预算。
- **看到 `Function timed out after 60 seconds` 就是线上函数仍是 60s**，`s.yaml` 的 `timeout: 120` 没部署上去（或函数重建回滚）。报错里的秒数取自线上实际配置，不是本地文件。先 `s deploy -t server/s.yaml` 再验 `/api/health`。`/api/ai/chat`、`/api/ai-proxy` 的上游请求现已由 `AI_UPSTREAM_TIMEOUT_MS`（默认 110s，须小于函数 timeout）限时，超时返回 504 JSON 而非被 FC 硬杀。
- **AI 纠错的文本 prompt 不得携带内联 base64 配图，但图片必须作为视觉输入传入**：两端 `refineMistakeWithAi` 把 `<img src="data:image/...;base64,...">` 剥离成 `[题目配图]` 并禁止模型回吐 `<img>`/base64，同时用 `collectInlineBase64Images` 提取原图，以 `image_url` 视觉输入传给模型（最多 3 张、有图时 `modelType:'vision'`），由前端 `figMatch` 自动补回。否则模型被迫原样回吐数万字符，`length` 截断 + 翻倍预算重试会稳定打满超时；反过来只剥离不传图，模型就是在盲改题干。
- **带图纠错需要支持图片输入的模型**：云端 profile 模式下 `model` 由客户端当前选中模型决定，若模型不支持 `image_url`，上游返回 400/422 时 Web 端会提示切换视觉模型（如 `qwen-vl-max` / `hunyuan-vision`）；服务端环境变量模式没有 `profileId` 时按 `modelType:'vision'` 使用 `AI_VISION_MODEL`。
- `AI_PRESETS` 已内置 **腾讯 TokenHub** 模板（Web 端「选择常用厂商模板」/ 小程序「家庭与设置」），无需再手填 URL；模型名以控制台实际可用列表为准。

---

## 六、微信小程序接入同一套 FC 后端

小程序已改为复用本服务，**不再使用微信云开发（CloudBase / 云函数）**：

| 小程序调用 | 对应本服务接口 | 说明 |
| :--- | :--- | :--- |
| 数据读写 | `GET` / `PUT /api/state` | 整包 `db.json` + `rev` 乐观锁，与 Web 端共用同一份 OSS 数据 |
| AI 转发（透传） | `POST /api/ai-proxy` | 小程序本地保存的 Key 经服务端代发 |
| AI 转发（托管） | `POST /api/ai/chat` | Key 只在云端 `ai_config.profiles`，不下发手机 |
| 鉴权 | `X-Family-Token` 请求头 | 复用 `USER_TOKEN` / `ADMIN_TOKEN` 双口令 |

小程序侧完整配置（合法域名、设置页填写、权限口径、常见坑）见
[`docs/MINIPROGRAM_SETUP.md`](../docs/MINIPROGRAM_SETUP.md)。

> 注意：`PUT /api/state` 对普通成员会用云端值覆盖 `children / subjects / chapters / ai_config`，
> 因此小程序里修改孩子档案、词库与模型配置必须用 `ADMIN_TOKEN`；错题业务数据两类口令都可写。
> 普通成员读取 `ai_config` 时服务端会清空 `apiKey`，请让家人开启「服务端托管大模型 Key」开关。

