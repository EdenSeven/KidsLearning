# 安卓使用方案（PWA 装桌面）

> 2026-12-07 定：安卓端走 **A 方案（PWA 添加到主屏幕）**，暂不打包独立 APK。

## 结论

`web/` 本身就是完整 PWA（`manifest.webmanifest` + `sw.js` + `standalone`），安卓端不需要重写，也不需要打包工程。直接用手机浏览器打开线上地址 → 「添加到主屏幕」，即可获得全屏、有图标、可离线启动的应用。

选 A 不选 B/C 的理由：

| 方案 | 结论 |
|---|---|
| **A. PWA 装桌面** | ✅ 采用。0 元、0 备案、0 审核、无需 JDK/Android SDK，改动仅补齐图标与元信息 |
| B. TWA / Bubblewrap | ❌ 需在域名根放 `/.well-known/assetlinks.json`；当前是 GitHub Pages 项目页，得另建 `<用户名>.github.io` 仓库，且要签名密钥，只为上架 Play 才值得 |
| C. Capacitor WebView | ⏸ 暂缓。想要「能直接发的 .apk + 完全离线」时再上，需 JDK + Android SDK，并要处理 `index.html` 中 `localhost` 反注册 SW 的逻辑 |

**费用与合规**：自用 APK / PWA 不上架境内应用商店，不强制 APP 备案，软著自动产生无需登记；微信小程序那套「request 合法域名白名单 / 认证费 / 体验成员上限 / 审核」在安卓浏览器里全都不存在。后端 `server/index.js` 的 CORS 已对任意 origin 放行且允许 `X-Family-Token` 头，**无需改动**。

## 家人手机安装步骤

1. 手机 Chrome / Edge 打开 `https://EdenSeven.github.io/KidsLearning/web/`
2. 菜单 →「添加到主屏幕」/「安装应用」，确认名称为「知错智学」
3. 桌面点图标启动（全屏无地址栏）；离线时由 `sw.js` 缓存兜底
4. 首次进入在「设置 → 云端服务」填 FC 服务地址 + 家庭口令，点「保存并同步」，即可与 Web / 小程序共用同一份 `db.json`

## 图标资产

| 文件 | 用途 |
|---|---|
| `web/assets/icons/icon.svg` | 矢量设计源（改品牌色改这里） |
| `icon-192.png` / `icon-512.png` | `purpose: any`，Chrome 装桌面 / Bubblewrap 用 |
| `icon-maskable-192.png` / `icon-maskable-512.png` | `purpose: maskable`，Android 自适应图标安全区 |
| `apple-touch-icon.png` | iOS 添加到主屏幕（180×180，不透明底） |

生成脚本 `tools/gen-pwa-icons.py`：**纯 Python 标准库**，无第三方依赖，直接重跑即可重建全套位图：

```bash
python tools/gen-pwa-icons.py
```

改品牌色或图形时，同步修改 `icon.svg` 与脚本顶部的颜色常量。

## 版本对齐（每次改 `web/` 必做）

三处必须一致，否则线上继续命中旧缓存：

- `web/sw.js` → `CACHE_NAME`
- `web/index.html` → `css/app.css?v=NN`
- `web/index.html` → `js/app.js?v=NN`

本次图标补齐为 **v90**。新增静态资源要同时写进 `sw.js` 的 `ASSETS` 预缓存清单。

## 后续升级到 C 的触发条件

当且仅当需要下列之一时再评估 Capacitor：① 要一个可离线分发、不依赖 GitHub Pages 在线的 `.apk`；② 需要原生能力（相机直连、本地通知、文件导出到系统分享）。届时复用现有 `web/` 静态资源即可，业务代码基本不动。
