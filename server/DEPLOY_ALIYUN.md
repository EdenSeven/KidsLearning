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
1. 在 **函数计算 FC 控制台 → 域名管理 → 添加自定义域名**，填入已备案的二级域名（如 `cuoti.yourdomain.com`）。
2. 在域名 DNS 解析添加对应的 CNAME 记录指向 FC 提供的公网地址。
3. 开启 **HTTPS** 并申请/绑定阿里云免费 SSL 证书，路由规则将 `/*` 指向函数 `kids-learning-web`。
4. 完成后手机浏览器打开 `https://cuoti.yourdomain.com`，即可解锁使用并「添加到主屏幕（PWA）」。

---

## 四、GitHub Pages 静态前端的 CORS 限制与接入（重要）

若前端部署在 **GitHub Pages**（`https://<user>.github.io/<repo>/web/`）等纯静态托管，**浏览器直连第三方大模型 API 一定会失败**：

```
Access to fetch at 'https://xxx/v1/chat/completions' from origin 'https://xxx.github.io'
has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header ...
```

原因：请求带 `Authorization` 头会触发 CORS 预检（OPTIONS），而多数国内大模型网关不返回 `Access-Control-Allow-Origin`。这是浏览器安全限制，**前端代码无法绕过**；同理也不应把 API Key 明文放在静态站点里。

### 正确做法：走服务端 AI 代理
1. 按本文第一~三节部署 `server/index.js`（FC / ECS / 本机均可），确保 `/api/ai-proxy` 与 `/api/ai/chat` 可访问。服务端已配置 CORS 头（`Access-Control-Allow-Origin` 回显来源 + `Allow-Credentials`），专门用于兼容跨源静态前端。
2. 在前端 **「系统设置 → 数据备份与云端同步」** 填写该服务地址（如 `https://cuoti.yourdomain.com`），并用家庭口令解锁。
   - 也可通过 URL 参数一次性注入：`https://<user>.github.io/<repo>/web/?fc=https://cuoti.yourdomain.com`
3. 「直连大模型 API 模式」检测到已配置服务地址后会**自动经 `/api/ai-proxy` 转发**，不再发起注定失败的跨域直连；代理接口需要家庭口令，未解锁会给出明确提示。
4. 更推荐 **「云端托管代理模式」**：把 `AI_API_KEY` 配在服务端环境变量（见第二节表格），浏览器完全不接触 Key，走 `/api/ai/chat`。

### 三种模式对照
| 模式 | Key 存放位置 | 纯静态 Pages 可用性 |
| :--- | :--- | :--- |
| 本地演示模式 | 无 | ✅ 可用（本地示例数据） |
| 云端托管代理模式 | 服务端环境变量 | ✅ 需已配置服务地址并解锁 |
| 直连大模型 API 模式 | 浏览器本地 | ⚠️ 仅在「同源后端」或「已填服务地址」时可用；纯静态直连必然被 CORS 拦截 |

> 未配置服务地址时，前端会给出可操作的中文提示，而不是抛一句裸 CORS 报错。本地开发用 `server/dev-server.js`（8765）自带 `/api/ai-proxy`，同源直连失败会自动回退到它。
