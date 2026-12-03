// 零依赖阿里云 OSS 轻量客户端（支持未配置 OSS_BUCKET 时自动回退本地 server/data/db.json）
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_DB_PATH = path.resolve(__dirname, 'data/db.json');

export function isOssConfigured() {
  return Boolean(
    process.env.OSS_BUCKET &&
    process.env.OSS_ACCESS_KEY_ID &&
    process.env.OSS_ACCESS_KEY_SECRET
  );
}

function getOssConfig() {
  const bucket = (process.env.OSS_BUCKET || '').trim();
  const region = (process.env.OSS_REGION || 'cn-hangzhou').trim();
  const endpoint = (process.env.OSS_ENDPOINT || `oss-${region}.aliyuncs.com`)
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const objectKey = (process.env.OSS_OBJECT_KEY || 'kids-learning/db.json')
    .trim()
    .replace(/^\/+/, '');

  return {
    bucket,
    endpoint,
    objectKey,
    accessKeyId: (process.env.OSS_ACCESS_KEY_ID || '').trim(),
    accessKeySecret: (process.env.OSS_ACCESS_KEY_SECRET || '').trim()
  };
}

function signOssV1({ method, contentType = '', dateStr, bucket, objectKey, accessKeyId, accessKeySecret }) {
  const canonicalResource = `/${bucket}/${objectKey}`;
  const stringToSign = `${method}\n\n${contentType}\n${dateStr}\n${canonicalResource}`;
  const signature = crypto
    .createHmac('sha1', accessKeySecret)
    .update(stringToSign, 'utf8')
    .digest('base64');
  return `OSS ${accessKeyId}:${signature}`;
}

export async function readCloudDb() {
  if (!isOssConfigured()) {
    try {
      const raw = await fs.readFile(LOCAL_DB_PATH, 'utf8');
      return JSON.parse(raw);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  }

  const cfg = getOssConfig();
  const dateStr = new Date().toUTCString();
  const authorization = signOssV1({
    method: 'GET',
    dateStr,
    bucket: cfg.bucket,
    objectKey: cfg.objectKey,
    accessKeyId: cfg.accessKeyId,
    accessKeySecret: cfg.accessKeySecret
  });

  const url = `https://${cfg.bucket}.${cfg.endpoint}/${cfg.objectKey}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Date: dateStr,
      Authorization: authorization
    }
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OSS GET 失败 (${res.status}): ${errText.slice(0, 200)}`);
  }

  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function writeCloudDb(payload) {
  const jsonText = JSON.stringify(payload);

  if (!isOssConfigured()) {
    await fs.mkdir(path.dirname(LOCAL_DB_PATH), { recursive: true });
    const tmpPath = `${LOCAL_DB_PATH}.tmp`;
    await fs.writeFile(tmpPath, jsonText, 'utf8');
    await fs.rename(tmpPath, LOCAL_DB_PATH);
    return;
  }

  const cfg = getOssConfig();
  const dateStr = new Date().toUTCString();
  const contentType = 'application/json; charset=utf-8';
  const authorization = signOssV1({
    method: 'PUT',
    contentType,
    dateStr,
    bucket: cfg.bucket,
    objectKey: cfg.objectKey,
    accessKeyId: cfg.accessKeyId,
    accessKeySecret: cfg.accessKeySecret
  });

  const url = `https://${cfg.bucket}.${cfg.endpoint}/${cfg.objectKey}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Date: dateStr,
      'Content-Type': contentType,
      Authorization: authorization
    },
    body: jsonText
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OSS PUT 失败 (${res.status}): ${errText.slice(0, 200)}`);
  }
}
