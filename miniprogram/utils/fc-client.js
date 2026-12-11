// 知错智学 - 阿里云函数计算（FC）后端统一客户端
// 小程序不再依赖微信云开发：
//   数据同步 -> GET/PUT /api/state（整包 db + rev 乐观锁）
//   AI 转发  -> POST /api/ai-proxy（透传）或 /api/ai/chat（服务端托管 Key）
//   鉴权     -> X-Family-Token 请求头（双口令：USER_TOKEN / ADMIN_TOKEN）
// 配置持久化在小程序本地存储，未配置服务地址时全部调用自动降级为纯本地模式。
// 默认服务地址集中在 config.js（发布时只改那一处），家人无需逐台手填。

const appConfig = require('../config.js');

const KEY = {
  baseUrl: 'fc_base_url',
  disabled: 'fc_disabled',
  token: 'fc_token',
  role: 'fc_role',
  rev: 'fc_rev',
  updatedAt: 'fc_updated_at',
  serverAi: 'fc_server_ai'
};

function readStorage(key, fallback) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      const val = wx.getStorageSync(key);
      if (val !== '' && val !== undefined && val !== null) return val;
    }
  } catch (e) {}
  return fallback;
}

function writeStorage(key, value) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
      wx.setStorageSync(key, value);
    }
  } catch (e) {}
}

function normalizeBaseUrl(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  return s;
}

/**
 * 读取服务地址，优先级：
 *   1) 用户主动「断开」→ 返回空（不再回落到内置默认地址）
 *   2) 本机保存过的地址
 *   3) config.js 内置的默认地址（发布时统一改一处，家人免填）
 */
function getBaseUrl() {
  const disabled = readStorage(KEY.disabled, false);
  if (disabled === true || disabled === 'true') return '';
  const saved = normalizeBaseUrl(readStorage(KEY.baseUrl, ''));
  if (saved) return saved;
  return normalizeBaseUrl(appConfig.DEFAULT_FC_BASE_URL || '');
}

function setBaseUrl(value) {
  const clean = normalizeBaseUrl(value);
  writeStorage(KEY.baseUrl, clean);
  // 显式保存过地址后，清除「断开」标记
  writeStorage(KEY.disabled, false);
}

/** 用户主动断开：标记后即使存在内置默认地址，也保持纯本地模式 */
function disconnect() {
  writeStorage(KEY.baseUrl, '');
  writeStorage(KEY.disabled, true);
  setToken('');
  setRole('');
  setRev(0);
  setUpdatedAt(0);
}

function getToken() {
  return String(readStorage(KEY.token, '') || '').trim();
}

function setToken(value) {
  writeStorage(KEY.token, String(value || '').trim());
}

function getRole() {
  return String(readStorage(KEY.role, '') || '').trim();
}

function setRole(value) {
  writeStorage(KEY.role, String(value || '').trim());
}

function getRev() {
  return Number(readStorage(KEY.rev, 0) || 0);
}

function setRev(value) {
  writeStorage(KEY.rev, Number(value || 0));
}

function getUpdatedAt() {
  return Number(readStorage(KEY.updatedAt, 0) || 0);
}

function setUpdatedAt(value) {
  writeStorage(KEY.updatedAt, Number(value || 0));
}

/** 是否已具备连接 FC 后端的条件（服务地址 + 家庭口令） */
function isConfigured() {
  return Boolean(getBaseUrl() && getToken());
}

/** 是否使用 https（小程序正式环境强制要求，且域名须已 ICP 备案并加入 request 合法域名） */
function isSecure() {
  return /^https:\/\//i.test(getBaseUrl());
}

function clearConfig() {
  setToken('');
  setRole('');
  setRev(0);
  setUpdatedAt(0);
}

/**
 * 「服务端托管大模型」开关：开启后小程序不再需要填写 API Key，
 * AI 请求走 /api/ai/chat，由 FC 用云端 ai_config.profiles 里的 Key 转发。
 * 注意：该模式需管理员先在云端保存过模型配置（profiles 内含 apiKey）。
 */
function getServerAi() {
  return readStorage(KEY.serverAi, false) === true || readStorage(KEY.serverAi, false) === 'true';
}

function setServerAi(value) {
  writeStorage(KEY.serverAi, Boolean(value));
}

function normalizePayload(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (e) {
      return { error: text.slice(0, 300) };
    }
  }
  return {};
}

/**
 * 底层请求。允许传入临时 baseUrl/token，供设置页「测试连接」使用（尚未保存时也能测）。
 * 409 冲突不抛错，返回 { conflict: true, ... } 交给数据层合并重试。
 */
function doRequest(baseUrl, path, opts) {
  const options = opts || {};
  const url = normalizeBaseUrl(baseUrl);
  if (!url) {
    return Promise.reject(new Error('尚未配置云端服务地址，请前往「设置 → 云端服务」填写'));
  }
  const method = options.method || 'GET';
  const token = String(options.token !== undefined ? options.token : getToken()).trim();
  const header = Object.assign(
    { 'Content-Type': 'application/json' },
    token ? { 'X-Family-Token': token } : {},
    options.header || {}
  );

  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx.request !== 'function') {
      reject(new Error('当前环境不支持 wx.request'));
      return;
    }
    wx.request({
      url: `${url}${path}`,
      method,
      data: options.data || undefined,
      header,
      timeout: options.timeout || 15000,
      success: (res) => {
        const status = Number(res.statusCode || 0);
        const payload = normalizePayload(res.data);
        if (status === 409) {
          resolve({ conflict: true, status, data: payload });
          return;
        }
        if (status < 200 || status >= 300) {
          const msg =
            (payload && (payload.error || payload.message)) ||
            `云端服务返回 HTTP ${status}`;
          const err = new Error(String(msg));
          err.status = status;
          err.payload = payload;
          if (status === 401) {
            err.message = `家庭口令无效或已过期，请到「设置 → 云端服务」重新填写（${err.message}）`;
          }
          reject(err);
          return;
        }
        resolve({ status, data: payload });
      },
      fail: (err) => {
        const detail = err && (err.errMsg || err.message) ? (err.errMsg || err.message) : '网络异常';
        reject(new Error(
          `无法连接云端服务：${detail}。请确认：① 域名已加入小程序 request 合法域名；② 已备案且 HTTPS 证书有效；③ FC 函数已部署`
        ));
      }
    });
  });
}

function request(path, opts) {
  return doRequest(getBaseUrl(), path, opts);
}

/** 测试服务地址 + 口令是否可用，返回 { role, aiConfigured, storage } */
async function checkConnection(params) {
  const p = params || {};
  const baseUrl = normalizeBaseUrl(p.baseUrl || getBaseUrl());
  const token = String(p.token !== undefined ? p.token : getToken()).trim();
  if (!baseUrl) throw new Error('请填写云端服务地址（如 https://zhicuozhixue.top）');
  if (!token) throw new Error('请填写家庭口令');

  const health = await doRequest(baseUrl, '/api/health', { method: 'GET', token, timeout: 10000 });
  const me = await doRequest(baseUrl, '/api/auth/me', { method: 'GET', token, timeout: 10000 });
  if (!me.data || !me.data.authenticated) {
    throw new Error('家庭口令不正确，或服务端未启用口令门禁（USER_TOKEN / ADMIN_TOKEN 均未配置）');
  }
  return {
    ok: true,
    role: me.data.role || 'user',
    aiConfigured: Boolean(me.data.aiConfigured),
    aiModel: me.data.aiModel || '',
    storage: (health.data && health.data.storage) || 'unknown'
  };
}

/** 拉取云端整包数据 */
async function getState() {
  const res = await request('/api/state', { method: 'GET', timeout: 20000 });
  const payload = res.data || {};
  const rev = Number(payload.rev || 0);
  const updatedAt = Number(payload.updated_at || 0);
  setRev(rev);
  setUpdatedAt(updatedAt);
  return { rev, updated_at: updatedAt, data: payload.data || null };
}

/** 推送整包数据；409 时返回冲突信息由调用方合并重试 */
async function putState(db, expectedRev) {
  const body = { data: db };
  const rev = typeof expectedRev === 'number' ? expectedRev : getRev();
  if (rev > 0) body.expectedRev = rev;
  const res = await request('/api/state', { method: 'PUT', data: body, timeout: 20000 });
  if (res.conflict) {
    const d = res.data || {};
    return {
      conflict: true,
      currentRev: Number(d.currentRev || 0),
      data: d.data || null,
      updated_at: Number(d.updated_at || 0)
    };
  }
  const nextRev = Number((res.data && res.data.rev) || 0);
  const nextAt = Number((res.data && res.data.updated_at) || 0);
  setRev(nextRev);
  setUpdatedAt(nextAt);
  return { ok: true, rev: nextRev, updated_at: nextAt };
}

/**
 * AI 透传代理：把原云函数 aiProxy 的参数映射为 /api/ai-proxy 的 { targetUrl, method, apiKey, payload }
 * 返回上游大模型原始 JSON（与云函数的 result.data 口径一致）。
 */
async function aiProxy(params) {
  const p = params || {};
  const apiUrl = String(p.apiUrl || '').trim().replace(/\/+$/, '');
  if (!apiUrl) throw new Error('请先在「设置」中配置大模型 API 地址');
  const isModels = p.action === 'models';
  const targetUrl = isModels ? `${apiUrl}/models` : `${apiUrl}/chat/completions`;

  let payload;
  if (!isModels) {
    payload = {
      model: String(p.model || '').trim(),
      messages: Array.isArray(p.messages) ? p.messages : [],
      temperature: typeof p.temperature === 'number' ? p.temperature : 0.3,
      max_tokens: Number(p.maxTokens) > 0 ? Math.floor(Number(p.maxTokens)) : 1600
    };
    if (p.jsonMode) payload.response_format = { type: 'json_object' };
  }

  const res = await request('/api/ai-proxy', {
    method: 'POST',
    timeout: 120000,
    data: {
      targetUrl,
      method: isModels ? 'GET' : 'POST',
      apiKey: String(p.apiKey || '').trim(),
      payload
    }
  });
  const data = res.data || {};
  if (data.error) {
    const msg = (data.error.message || data.error.code || data.error) || '上游模型接口返回错误';
    throw new Error(String(msg).slice(0, 300));
  }
  return data;
}

/** 服务端托管 Key 模式：不把 API Key 放在小程序里，走 /api/ai/chat */
async function aiChat(params) {
  const p = params || {};
  const res = await request('/api/ai/chat', {
    method: 'POST',
    timeout: 120000,
    data: {
      profileId: p.profileId || undefined,
      model: p.model || undefined,
      modelType: p.modelType || undefined,
      messages: Array.isArray(p.messages) ? p.messages : [],
      maxTokens: Number(p.maxTokens) > 0 ? Number(p.maxTokens) : 1600,
      jsonMode: Boolean(p.jsonMode)
    }
  });
  const data = res.data || {};
  if (data.error) {
    const msg = (data.error.message || data.error.code || data.error) || '服务端 AI 代理返回错误';
    throw new Error(String(msg).slice(0, 300));
  }
  return data;
}

/**
 * 一键发送本地生成的 A4 图片到 Epson Email Print 云打印机
 */
async function sendEpsonImageFile({ filePath, title, filename = 'zhicuozhixue-a4.png', printerEmail }) {
  if (!isConfigured()) {
    throw new Error('请先在「家庭与设置」连接云端服务');
  }
  const base64 = await new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve(res.data),
      fail: reject
    });
  });
  const res = await request('/api/print/epson', {
    method: 'POST',
    timeout: 30000,
    data: {
      title: title || '知错智学 A4 云打印',
      attachmentBase64: base64,
      filename,
      mimeType: 'image/png',
      printerEmail
    }
  });
  return res.data || { ok: true };
}

module.exports = {
  getBaseUrl,
  setBaseUrl,
  getToken,
  setToken,
  getRole,
  setRole,
  getRev,
  setRev,
  getUpdatedAt,
  setUpdatedAt,
  isConfigured,
  isSecure,
  clearConfig,
  disconnect,
  getServerAi,
  setServerAi,
  request,
  checkConnection,
  getState,
  putState,
  aiProxy,
  aiChat,
  sendEpsonImageFile
};
