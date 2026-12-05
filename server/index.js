// 零依赖阿里云 FC 3.0 / Node 20 服务端：静态托管 + 双口令门禁 + OSS 云同步 + 大模型代理
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOssConfigured, readCloudDb, writeCloudDb } from './oss-client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, '../web');
const PORT = Number(process.env.PORT || 9000);
const COOKIE_NAME = 'kl_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 15 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

// 防爆破限流表：ip -> { fails, lockUntil }
const loginAttempts = new Map();

function getAuthConfig() {
  const userToken = (process.env.USER_TOKEN || '').trim();
  const adminToken = (process.env.ADMIN_TOKEN || '').trim();
  const authRequired = Boolean(userToken || adminToken);
  const rawSecret = (process.env.SESSION_SECRET || '').trim();
  const sessionSecret = rawSecret || crypto
    .createHash('sha256')
    .update(`kl:${adminToken}:${userToken}:session_v1`)
    .digest('hex');
  return { userToken, adminToken, authRequired, sessionSecret };
}

function getAiEnvConfig() {
  const apiUrl = (process.env.AI_API_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1')
    .trim()
    .replace(/\/+$/, '');
  const apiKey = (process.env.AI_API_KEY || '').trim();
  const defaultModel = (process.env.AI_MODEL || process.env.AI_TEXT_MODEL || '').trim();
  const visionModel = (process.env.AI_VISION_MODEL || defaultModel).trim();
  const textModel = (process.env.AI_TEXT_MODEL || defaultModel).trim();
  return {
    configured: Boolean(apiKey && (visionModel || textModel)),
    apiUrl,
    apiKey,
    visionModel,
    textModel
  };
}

function safeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSession(role, secret) {
  const payload = Buffer.from(JSON.stringify({
    role,
    exp: Date.now() + SESSION_TTL_MS
  }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySession(cookieVal, secret) {
  if (!cookieVal || !cookieVal.includes('.')) return null;
  const [payload, sig] = cookieVal.split('.', 2);
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!safeEqualStr(sig, expectedSig)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || (data.role !== 'user' && data.role !== 'admin')) return null;
    if (typeof data.exp !== 'number' || data.exp < Date.now()) return null;
    return data.role;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function resolveRequestRole(req) {
  const auth = getAuthConfig();
  if (!auth.authRequired) {
    return { authenticated: true, role: 'admin', authRequired: false };
  }

  // 1. 优先校验 X-Family-Token 请求头
  const headerToken = (req.headers['x-family-token'] || '').toString().trim();
  if (headerToken) {
    if (auth.adminToken && safeEqualStr(headerToken, auth.adminToken)) {
      return { authenticated: true, role: 'admin', authRequired: true };
    }
    if (auth.userToken && safeEqualStr(headerToken, auth.userToken)) {
      return { authenticated: true, role: 'user', authRequired: true };
    }
  }

  // 2. 校验 HttpOnly Session Cookie
  const cookies = parseCookies(req);
  const role = verifySession(cookies[COOKIE_NAME], auth.sessionSecret);
  if (role) {
    return { authenticated: true, role, authRequired: true };
  }
  return { authenticated: false, role: null, authRequired: true };
}

function getClientIp(req) {
  const xff = (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim();
  return xff || req.socket?.remoteAddress || 'unknown';
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function getCorsHeaders(req) {
  const origin = (req.headers.origin || '').toString().trim();
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Family-Token',
    'Access-Control-Max-Age': '86400'
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers.Vary = 'Origin';
  } else {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  return headers;
}

function sendJson(res, status, data, extraHeaders = {}, req = null) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(req ? getCorsHeaders(req) : {}),
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function validateUserRoleStateWrite(prevData, nextData) {
  if (!prevData || typeof prevData !== 'object') return { ok: true };
  const prevMistakes = Array.isArray(prevData.mistakes) ? prevData.mistakes : [];
  const nextMistakes = Array.isArray(nextData?.mistakes) ? nextData.mistakes : [];
  if (nextMistakes.length < prevMistakes.length) {
    return { ok: false, reason: '普通口令无权删除错题，请使用管理员口令' };
  }
  const prevChildren = Array.isArray(prevData.children) ? prevData.children : [];
  const nextChildren = Array.isArray(nextData?.children) ? nextData.children : [];
  if (JSON.stringify(prevChildren) !== JSON.stringify(nextChildren)) {
    return { ok: false, reason: '普通口令无权修改孩子档案，请使用管理员口令' };
  }
  const prevSubjects = Array.isArray(prevData.subjects) ? prevData.subjects : [];
  const nextSubjects = Array.isArray(nextData?.subjects) ? nextData.subjects : [];
  if (JSON.stringify(prevSubjects) !== JSON.stringify(nextSubjects)) {
    return { ok: false, reason: '普通口令无权修改学科与知识点词库，请使用管理员口令' };
  }
  return { ok: true };
}

function isHttpsRequest(req) {
  const proto = (req.headers['x-forwarded-proto'] || '').toString().toLowerCase();
  return proto === 'https' || Boolean(req.socket?.encrypted);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const reqPath = urlObj.pathname;

  // CORS 预检请求
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...getCorsHeaders(req),
      'Cache-Control': 'no-store'
    });
    res.end();
    return;
  }

  // 所有后续 sendJson 自动附加 CORS 头（兼容 GitHub Pages 等跨源静态前端）
  const replyJson = (status, data, extraHeaders = {}) => sendJson(res, status, data, extraHeaders, req);

  // 健康检查
  if (req.method === 'GET' && reqPath === '/api/health') {
    const auth = getAuthConfig();
    const ai = getAiEnvConfig();
    return replyJson(200, {
      ok: true,
      storage: isOssConfigured() ? 'oss' : 'local',
      authRequired: auth.authRequired,
      aiConfigured: ai.configured
    });
  }

  // 查询当前会话状态
  if (req.method === 'GET' && reqPath === '/api/auth/me') {
    const session = resolveRequestRole(req);
    const ai = getAiEnvConfig();
    return replyJson(200, {
      ...session,
      aiConfigured: ai.configured,
      aiModel: ai.textModel || ai.visionModel || ''
    });
  }

  // 口令登录
  if (req.method === 'POST' && reqPath === '/api/auth/login') {
    const ip = getClientIp(req);
    const record = loginAttempts.get(ip) || { fails: 0, lockUntil: 0 };
    if (record.lockUntil > Date.now()) {
      const waitSec = Math.ceil((record.lockUntil - Date.now()) / 1000);
      return replyJson(429, { error: `尝试次数过多，请 ${waitSec} 秒后再试` });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return replyJson(400, { error: err.message });
    }

    const token = String(body.token || '').trim();
    const auth = getAuthConfig();
    let role = null;
    if (!auth.authRequired) {
      role = 'admin';
    } else if (auth.adminToken && safeEqualStr(token, auth.adminToken)) {
      role = 'admin';
    } else if (auth.userToken && safeEqualStr(token, auth.userToken)) {
      role = 'user';
    }

    if (!role) {
      record.fails += 1;
      if (record.fails >= 8) {
        record.lockUntil = Date.now() + 60 * 1000;
        record.fails = 0;
      }
      loginAttempts.set(ip, record);
      return replyJson(401, { error: '口令不正确，请重新输入' });
    }

    loginAttempts.delete(ip);
    const cookieParts = [
      `${COOKIE_NAME}=${encodeURIComponent(signSession(role, auth.sessionSecret))}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    ];
    if (isHttpsRequest(req)) cookieParts.push('Secure');

    return replyJson(200, { ok: true, role }, { 'Set-Cookie': cookieParts.join('; ') });
  }

  // 锁定退出
  if (req.method === 'POST' && reqPath === '/api/auth/logout') {
    const cookieParts = [
      `${COOKIE_NAME}=`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      'Max-Age=0'
    ];
    if (isHttpsRequest(req)) cookieParts.push('Secure');
    return replyJson(200, { ok: true }, { 'Set-Cookie': cookieParts.join('; ') });
  }

  // 读取云端数据
  if (req.method === 'GET' && reqPath === '/api/state') {
    const session = resolveRequestRole(req);
    if (!session.authenticated) {
      return replyJson(401, { error: '请先输入家庭口令解锁' });
    }
    try {
      const cloud = await readCloudDb();
      if (!cloud) {
        return replyJson(200, { rev: 0, updated_at: null, data: null });
      }
      let outData = cloud.data || null;
      if (session.role === 'user' && outData && outData.ai_config) {
        outData = structuredClone(outData);
        outData.ai_config.apiKey = '';
        if (Array.isArray(outData.ai_config.profiles)) {
          outData.ai_config.profiles = outData.ai_config.profiles.map((p) => ({ ...p, apiKey: '' }));
        }
      }
      return replyJson(200, {
        rev: Number(cloud.rev || 1),
        updated_at: cloud.updated_at || null,
        data: outData
      });
    } catch (err) {
      return replyJson(502, { error: `读取云端存储失败：${err.message}` });
    }
  }

  // 写入云端数据（带 rev 乐观锁与普通口令权限校验）
  if (req.method === 'PUT' && reqPath === '/api/state') {
    const session = resolveRequestRole(req);
    if (!session.authenticated) {
      return replyJson(401, { error: '请先输入家庭口令解锁' });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return replyJson(400, { error: err.message });
    }

    if (!body.data || typeof body.data !== 'object') {
      return replyJson(400, { error: '缺少有效的 data 数据体' });
    }

    try {
      const current = await readCloudDb();
      const currentRev = Number(current?.rev || 0);
      const expectedRev = body.expectedRev;

      if (typeof expectedRev === 'number' && currentRev > 0 && expectedRev !== currentRev) {
        return replyJson(409, {
          error: '云端数据已被其他设备更新，请先拉取最新数据',
          currentRev,
          updated_at: current?.updated_at || null,
          data: current?.data || null
        });
      }

      if (session.role === 'user') {
        const check = validateUserRoleStateWrite(current?.data, body.data);
        if (!check.ok) {
          return replyJson(403, { error: check.reason });
        }
        if (current?.data?.ai_config) {
          body.data.ai_config = current.data.ai_config;
        }
      }

      const nextRev = currentRev + 1;
      const updatedAt = Date.now();
      await writeCloudDb({
        rev: nextRev,
        updated_at: updatedAt,
        data: body.data
      });

      return replyJson(200, { ok: true, rev: nextRev, updated_at: updatedAt });
    } catch (err) {
      return replyJson(502, { error: `写入云端存储失败：${err.message}` });
    }
  }

  // 服务端托管大模型代理（免在浏览器暴露 Key）
  if (req.method === 'POST' && reqPath === '/api/ai/chat') {
    const session = resolveRequestRole(req);
    if (!session.authenticated) {
      return replyJson(401, { error: '请先输入家庭口令解锁' });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return replyJson(400, { error: err.message });
    }

    let ai = getAiEnvConfig();
    let model;
    if (body.profileId) {
      // 按云端已保存的模型配置代理（Key 不下发给浏览器）
      try {
        const cloud = await readCloudDb();
        const profiles = cloud?.data?.ai_config?.profiles || [];
        const prof = profiles.find((p) => p.id === body.profileId);
        if (!prof || !prof.apiKey || !prof.apiUrl) {
          return replyJson(400, { error: '云端未找到该模型配置或缺少 Key，请管理员重新「推送到云端」' });
        }
        ai = { configured: true, apiUrl: String(prof.apiUrl).replace(/\/+$/, ''), apiKey: prof.apiKey };
        model = String(body.model || prof.textModel || prof.visionModel || '');
      } catch (err) {
        return replyJson(502, { error: `读取云端配置失败：${err.message}` });
      }
    } else {
      if (!ai.configured) {
        return replyJson(400, { error: '服务端未配置 AI_API_KEY 或模型环境变量' });
      }
      model = body.modelType === 'vision' ? ai.visionModel : ai.textModel;
    }

    const payload = {
      model,
      messages: Array.isArray(body.messages) ? body.messages : [],
      temperature: typeof body.temperature === 'number' ? body.temperature : 0.3,
      max_tokens: typeof body.maxTokens === 'number' ? body.maxTokens : 1800
    };
    if (body.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }

    try {
      const upstream = await fetch(`${ai.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ai.apiKey}`
        },
        body: JSON.stringify(payload)
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...getCorsHeaders(req)
      });
      res.end(text);
    } catch (err) {
      return replyJson(502, { error: `服务端 AI 请求失败：${err.message}` });
    }
    return;
  }

  // 兼容前端直连模型的 CORS 转发代理
  if (req.method === 'POST' && reqPath === '/api/ai-proxy') {
    const session = resolveRequestRole(req);
    if (!session.authenticated) {
      return replyJson(401, { error: '请先输入家庭口令解锁' });
    }
    try {
      const { targetUrl, method = 'POST', apiKey, payload } = await readJsonBody(req);
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        return replyJson(400, { error: '无效的 targetUrl' });
      }
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const upstream = await fetch(targetUrl, {
        method,
        headers,
        body: method === 'GET' ? undefined : JSON.stringify(payload ?? {})
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...getCorsHeaders(req)
      });
      res.end(text);
    } catch (err) {
      return replyJson(502, { error: err.message || '代理请求失败' });
    }
    return;
  }

  // 静态文件托管（web/）
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return replyJson(405, { error: 'Method Not Allowed' });
  }

  let safeRel = decodeURIComponent(reqPath).replace(/^\/+/, '');
  if (!safeRel) safeRel = 'index.html';
  const filePath = path.resolve(WEB_DIR, safeRel);
  if (filePath !== WEB_DIR && !filePath.startsWith(WEB_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isShell = safeRel === 'index.html' || safeRel === 'sw.js';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': isShell ? 'no-cache' : 'public, max-age=300'
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const auth = getAuthConfig();
  console.log(
    `KidsLearning server listening on http://0.0.0.0:${PORT} ` +
    `(storage=${isOssConfigured() ? 'oss' : 'local'}, auth=${auth.authRequired ? 'enabled' : 'disabled'})`
  );
});
