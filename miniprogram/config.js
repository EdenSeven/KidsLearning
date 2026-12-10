// 知错智学 · 小程序发布配置
//
// ✅ 发布时只需改这里一处：填入已 ICP 备案、且已在微信公众平台
//    「开发管理 → 开发设置 → 服务器域名 → request 合法域名」里登记过的 FC 自定义域名。
//
// 本项目当前值：https://zhicuozhixue.top （2026-12-10 实测 /api/health 200、storage=oss）
// 填好后，家人打开小程序不用再逐台手填服务地址，设置页会自动带出，
// 只需填家庭口令即可；AppID、口令、AI Key 一律不写进代码。
//
// 格式：完整 https 前缀，不要尾斜杠、不要路径（normalizeBaseUrl 会自动去尾斜杠）。
// 留空 = 不预置地址，小程序保持纯本地模式，仍可在「设置 → 云端服务」手动填写。
// ⚠️ 不要填 FC 自带的 *.fcapp.run / *.fc.aliyuncs.com —— 无法备案，配不进合法域名。

const DEFAULT_FC_BASE_URL = 'https://zhicuozhixue.top';

module.exports = {
  DEFAULT_FC_BASE_URL
};
