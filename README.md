# KidsLearning · 家庭智能错题本

面向多孩子、多学科场景的家庭错题管理与 AI 诊断工具。采用**零构建依赖**的纯前端静态架构（原生 HTML / CSS / ES Modules + PWA），开箱即可运行与部署。

---

## 核心功能

- **拍错题**：支持拍照或上传题目图片，结合大模型视觉识图提取题干并归档（支持 Markdown 与富文本展示）。
- **错题本**：按孩子、学科、章节/知识点多维筛选与管理，支持重做与掌握状态跟踪。
- **AI 诊断分析**：自动生成错因诊断与知识点薄弱项分析报告。
- **举一反三**：基于错题生成变式练习题，巩固薄弱环节。
- **多孩子与个性化**：支持多孩子档案切换、浅色/深色主题切换，以及 PWA 添加到手机主屏幕。
- **灵活的大模型配置**：
  - 支持免 Key **本地演示模式**（`demo`）直接体验；
  - 支持直连 OpenAI 兼容接口，内置 **阿里云百炼（通义千问）**、**DeepSeek**、**火山引擎（豆包）**、**小米 MiMo**、**OpenAI / 中转站** 等预设。

---

## 目录结构

```text
KidsLearning/
├── web/                         # 前端静态应用根目录（可直接托管部署）
│   ├── index.html               # 应用入口
│   ├── manifest.webmanifest     # PWA 清单配置
│   ├── sw.js                    # Service Worker 离线缓存
│   ├── css/app.css              # 样式表（含浅色/深色主题）
│   └── js/
│       ├── app.js               # 主界面与交互逻辑
│       ├── store.js             # 数据仓库（localStorage 持久化）
│       ├── ai-service.js        # 大模型 API 引擎与演示模式
│       ├── seed-data.js         # 初始示例数据
│       ├── math-tools.js        # 数学公式/工具支持
│       ├── markdown.js          # Markdown 渲染
│       ├── richtext.js          # 富文本处理
│       └── image-utils.js       # 图片压缩与处理
└── docs/
    └── ALIYUN_DEPLOY_PLAN.md    # 阿里云 FC 3.0 + OSS 多端同步与权限方案（规划中）
```

---

## 本地运行

项目使用原生 ES Modules（`<script type="module">`）及 Service Worker，**请勿直接双击 `index.html`（`file://` 协议会被浏览器拦截）**，请使用任意本地静态 HTTP 服务启动：

```bash
# 方式一：Python 3
cd web
python -m http.server 8080

# 方式二：Node.js（无需安装依赖）
npx serve web -l 8080
```

启动后在浏览器访问：`http://localhost:8080`

> 提示：本地 `localhost` / `127.0.0.1` 访问时，页面会自动清理旧的 Service Worker 缓存以便调试。

---

## 部署说明

当前版本为**纯静态前端应用**（数据默认保存在浏览器 `localStorage` 中，支持在「系统设置」中导入/导出备份），无需后端服务和构建步骤，任意静态托管平台均可部署。

### 1. Cloudflare Pages / Vercel / Netlify（推荐）

- **构建命令（Build Command）**：留空（无需构建）
- **输出 / 根目录（Publish / Root Directory）**：`web`
- 平台会自动提供 HTTPS，适合手机端直接访问与 PWA 安装。

### 2. Nginx / 自有服务器部署

将 `web/` 目录上传至服务器（例如 `/var/www/kids-learning`），配置 Nginx 静态站点即可：

```nginx
server {
    listen 80;
    server_name your-domain.com;

    root /var/www/kids-learning;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

> **手机端使用建议**：在手机浏览器使用拍照上传或 PWA「添加到主屏幕」功能时，强烈建议配置 **HTTPS** 证书。

### 3. GitHub Pages 部署

1. 打开仓库 **Settings → Pages**。
2. Source 选择 **Deploy from a branch**，分支选 `main`、目录选 `/ (root)` 后保存。
3. 部署完成后访问 `https://<你的用户名>.github.io/KidsLearning/web/` 即可。

### 4. 云端多端同步方案（规划中）

如需实现**手机拍题、平板/电脑自动同步**以及**家庭双口令权限隔离**，可参考 [docs/ALIYUN_DEPLOY_PLAN.md](docs/ALIYUN_DEPLOY_PLAN.md) 中规划的 **阿里云函数计算 FC 3.0 + 阿里云 OSS 私有存储** 架构。

---

## 使用提醒

- **数据存储**：当前版本业务数据与模型 API Key 均存储在当前浏览器的 `localStorage` 中，清理浏览器数据前请先在设置中导出备份。
- **API Key 安全**：纯前端直连大模型时，Key 仅保存在本地浏览器并直接请求对应服务商接口；如需多人共用且不暴露 Key，请等待或实施服务端代理方案。
