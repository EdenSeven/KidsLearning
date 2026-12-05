'use strict';

const cloud = require('wx-server-sdk');
const http = require('http');
const https = require('https');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const REQUEST_TIMEOUT_MS = 55000;

/**
 * Validate and normalize target endpoint URL.
 * Supports DashScope, DeepSeek, Ark, Xiaomi MiMo, Tencent Hunyuan, OpenAI, and custom compatible gateways.
 */
function buildEndpoint(apiUrl, action) {
  const raw = String(apiUrl || '').trim();
  if (!raw || (!raw.startsWith('https://') && !raw.startsWith('http://'))) {
    throw new Error('apiUrl 必须以 https:// 或 http:// 开头');
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch (err) {
    throw new Error('apiUrl 格式无效');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('仅支持 http 或 https 协议');
  }

  const base = raw.replace(/\/+$/, '');
  if (action === 'models') {
    return base.endsWith('/models') ? base : `${base}/models`;
  }
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

/**
 * Send HTTP/HTTPS request using Node built-in modules (compatible with Node 16/18/20).
 */
function requestJson({ url, method, headers, body, timeoutMs }) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(url);
    } catch (err) {
      resolve({ ok: false, status: 400, error: '目标 URL 解析失败' });
      return;
    }

    const isHttps = target.protocol === 'https:';
    const transport = isHttps ? https : http;
    const payload = body != null ? Buffer.from(JSON.stringify(body), 'utf8') : null;

    const reqHeaders = Object.assign(
      {
        Accept: 'application/json'
      },
      headers || {}
    );
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json; charset=utf-8';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const options = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method: method || 'POST',
      headers: reqHeaders
    };

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = transport.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => {
        chunks.push(chunk);
      });
      res.on('end', () => {
        const status = res.statusCode || 0;
        const rawText = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        if (rawText) {
          try {
            parsed = JSON.parse(rawText);
          } catch (_) {
            parsed = null;
          }
        }

        if (status >= 200 && status < 300) {
          finish({
            ok: true,
            status,
            data: parsed !== null ? parsed : rawText
          });
          return;
        }

        const errMsg =
          (parsed && parsed.error && (parsed.error.message || parsed.error.code)) ||
          (parsed && (parsed.message || parsed.msg)) ||
          (rawText ? rawText.slice(0, 300) : `上游接口返回 HTTP ${status}`);

        finish({
          ok: false,
          status,
          error: String(errMsg)
        });
      });
      res.on('error', (err) => {
        finish({
          ok: false,
          status: 502,
          error: `读取上游响应失败：${err && err.message ? err.message : '未知错误'}`
        });
      });
    });

    req.setTimeout(timeoutMs || REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error('ETIMEDOUT'));
      finish({
        ok: false,
        status: 504,
        error: `上游 AI 接口请求超时（>${Math.round((timeoutMs || REQUEST_TIMEOUT_MS) / 1000)}秒），请重试或切换更快的模型`
      });
    });

    req.on('error', (err) => {
      if (settled) return;
      const msg = err && err.message ? err.message : '网络请求失败';
      finish({
        ok: false,
        status: msg === 'ETIMEDOUT' ? 504 : 502,
        error: `AI 代理请求失败：${msg}`
      });
    });

    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

exports.main = async (event) => {
  try {
    const params = event && typeof event === 'object' ? event : {};
    const action = params.action === 'models' ? 'models' : 'chat';
    const apiUrl = String(params.apiUrl || '').trim();
    const apiKey = String(params.apiKey || '').trim();

    let endpoint;
    try {
      endpoint = buildEndpoint(apiUrl, action);
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error: err.message
      };
    }

    if (!apiKey) {
      return {
        ok: false,
        status: 400,
        error: '缺少 apiKey'
      };
    }

    const headers = {
      Authorization: `Bearer ${apiKey}`
    };

    if (action === 'models') {
      return await requestJson({
        url: endpoint,
        method: 'GET',
        headers,
        body: null,
        timeoutMs: REQUEST_TIMEOUT_MS
      });
    }

    // Default action: 'chat'
    const model = String(params.model || '').trim();
    const messages = params.messages;
    if (!model) {
      return {
        ok: false,
        status: 400,
        error: '缺少 model 参数'
      };
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      return {
        ok: false,
        status: 400,
        error: '缺少有效的 messages 数组'
      };
    }

    const body = {
      model,
      messages,
      temperature: typeof params.temperature === 'number' ? params.temperature : 0.3,
      max_tokens: Number(params.maxTokens) > 0 ? Math.floor(Number(params.maxTokens)) : 1600
    };

    if (params.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    return await requestJson({
      url: endpoint,
      method: 'POST',
      headers,
      body,
      timeoutMs: REQUEST_TIMEOUT_MS
    });
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: `aiProxy 内部异常：${err && err.message ? err.message : '未知错误'}`
    };
  }
};
