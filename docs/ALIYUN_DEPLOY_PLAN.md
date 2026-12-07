# 家庭错题本 · 阿里云在线存储与权限控制方案

> 状态：已规划待实施（当前版本为纯前端本地存储 `v12`）

## 1. 方案概述

将当前 `web/` 纯静态本地存储架构升级为 **「阿里云函数计算 FC 3.0 + 阿里云 OSS 私有存储」** 在线同步架构：
1. **多设备在线存储与同步**：手机拍题入库后，平板/电脑打开即自动同步最新错题、学科、知识点与 AI 诊断报告（保留 `localStorage` 作为离线秒开缓存）。
2. **家庭分级权限控制（方案 A：普通口令 / 管理员口令双口令门禁 + Session Cookie）**：
   - 未认证前仅显示极简「家庭空间解锁」锁屏页，不拉取、不展示任何业务数据；
   - 通过环境变量配置双口令，校验通过后由服务端签发 **HMAC-SHA256 签名 `HttpOnly; SameSite=Lax` Cookie**（内置 `role: 'user' | 'admin'`，带防爆破限流）：
     - **普通口令（`USER_TOKEN`）**：孩子或普通家庭成员使用——可录入 / 浏览 / 重做 / 编辑 / 删除错题、练习举一反三、问 AI 辅导、标记「已攻克」；前端仅隐藏「大模型配置」「系统设置」「孩子档案」「学科词库」等系统配置入口。
     - **管理员口令（`ADMIN_TOKEN`）**：家长管理员完整权限——除上述错题操作外，还可管理孩子档案、维护学科知识点与章节词库、配置大模型与导入导出备份。
     - **服务端边界**：普通成员写入云端时，孩子档案、学科词库、章节词库、AI 配置一律以云端值为准覆盖（不可更改系统配置）；错题、学习状态、诊断报告等业务数据完整放行。
3. **服务端大模型代理（可选免 Key）**：将阿里云百炼（通义千问）/ DeepSeek 等 API Key 托管在 FC 环境变量中，家庭设备无需重复配置或暴露 Key。
4. **零第三方 npm 依赖**：后端采用纯 Node.js 原生模块实现（含 OSS HMAC 签名与静态资源托管），本地联调自动回退读写 `server/data/db.json`。

```text
手机 / 平板 / 电脑浏览器 (web/ + localStorage 缓存)
        │  HTTPS + HttpOnly Session Cookie / X-Family-Token
        ▼
阿里云函数计算 FC 3.0 (server/index.js)
  ├─ 静态页面托管：直接返回 web/ 前端资源（同源无跨域）
  ├─ /api/auth/*：口令登录校验、限流防爆破、签发 HMAC Cookie
  ├─ /api/state (GET / PUT)：rev 乐观锁并发校验 + 读写云端数据
  └─ /api/ai/chat (POST)：从 FC 环境变量读取 AI Key 代为请求大模型
        │
        ▼
阿里云 OSS 私有 Bucket (kids-learning/db.json)
```

---

## 2. 上线前前置准备（仅正式部署阿里云时需要）

1. **阿里云账号并开通服务**（按量付费，家庭使用基本在免费额度或几毛钱/月）：
   - **对象存储 OSS**：新建 1 个 **私有读写（Private）** Bucket（如 `kids-mistakes-home`），地域就近选择（如 `oss-cn-hangzhou`）。
   - **函数计算 FC 3.0**：开通服务。
2. **最小权限 RAM 子账号 AccessKey**：
   - 在 RAM 访问控制创建子账号（如 `kids-mistakes-fc`），仅授予该 OSS Bucket 读写权限，保存 `OSS_ACCESS_KEY_ID` 与 `OSS_ACCESS_KEY_SECRET`。
3. **口令与 AI Key**：
   - 预设双口令：`USER_TOKEN`（普通口令，如 `KidStudy#2026`）与 `ADMIN_TOKEN`（管理员口令，如 `ParentAdmin#2026!`）；
   - （可选）准备阿里云百炼或 DeepSeek 的 `AI_API_KEY`。
4. **已备案域名 + 免费 HTTPS 证书（手机使用强烈建议）**：
   - 阿里云 FC 临时测试域名在浏览器打开 HTML 可能受限；绑定已备案二级域名（如 `cuoti.yourdomain.com`）与免费 SSL 证书到 FC 自定义域名后，手机即可正常访问与添加到主屏幕（PWA）。

---

## 3. 拟改造文件清单

### 服务端（新增 `server/`）
- `server/oss-client.js`：纯 Node.js `crypto` + `fetch` 实现的轻量 OSS `getObject` / `putObject` 客户端（未配置 `OSS_BUCKET` 时自动回退 `server/data/db.json`）。
- `server/index.js`：HTTP 服务（兼容 FC 3.0 Custom Runtime / Node.js 20，端口 `process.env.PORT || 9000`），提供静态托管、`/api/health`、`/api/auth/me|login|logout`、`/api/state`（带 `expectedRev` 乐观锁 `409` 检测）、`/api/ai/chat`、`/api/ai-proxy`。全部响应附带 CORS 头（回显 Origin + Allow-Credentials），专门兼容 GitHub Pages 等跨源静态前端。
- **CORS 约束**：GitHub Pages 是纯静态站，浏览器带 `Authorization` 直连第三方大模型 API 必然触发预检并被拦截（上游无 `Access-Control-Allow-Origin`），前端无法绕过。静态部署必须按 `server/DEPLOY_ALIYUN.md` 第四节部署服务端代理，并在「系统设置 → 数据备份与云端同步」填写服务地址 + 家庭口令；`web/js/ai-service.js` 检测到已配置服务地址会自动经 `/api/ai-proxy` 转发。
- `server/s.yaml` & `server/DEPLOY_ALIYUN.md`：Serverless Devs 部署模板与控制台配置说明。

### 前端（改造 `web/`）
- `web/js/store.js`：增加 `rev` 版本号、`updated_at`、`pullFromCloud()`、`pushToCloud()`、`scheduleCloudSync()` 及同步状态通知。
- `web/js/ai-service.js`：支持 `'server'` 云端代理模式调用 `/api/ai/chat`。
- `web/index.html`、`web/css/app.css`、`web/js/app.js`、`web/sw.js`：
  - 新增 Apple 极简锁屏解锁页（未认证前隐藏主应用）；
  - 侧栏与设置页显示云同步状态与「锁定退出」按钮；
  - 「备份与同步」升级为「保存并连接同步 / 立即拉取 / 推送云端」；
  - AI 设置页新增「云端托管代理模式」。
