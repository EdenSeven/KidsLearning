// 零依赖 Node.js SMTP 发信客户端（支持 465 SMTPS 隐式加密与 587 STARTTLS）
import net from 'node:net';
import tls from 'node:tls';

function encodeBase64Lines(buf) {
  const b64 = Buffer.isBuffer(buf) ? buf.toString('base64') : Buffer.from(String(buf), 'utf8').toString('base64');
  const lines = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

function encodeMimeWord(str) {
  return `=?UTF-8?B?${Buffer.from(String(str || ''), 'utf8').toString('base64')}?=`;
}

function normalizeEmailAddress(raw, host) {
  let s = String(raw || '').trim();
  const angleMatch = s.match(/<([^<>]+)>/);
  if (angleMatch) {
    s = angleMatch[1].trim();
  }
  s = s.replace(/\s+/g, '');
  if (host && host.toLowerCase() === 'smtp.qq.com' && /^\d{5,12}$/.test(s)) {
    s = `${s}@qq.com`;
  }
  return s;
}

function isValidEmail(email) {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
}

function createSmtpReader(socket) {
  let buffer = '';
  let waiter = null;

  const tryResolve = () => {
    if (!waiter) return;
    const lines = buffer.split('\r\n');
    // Look for a complete multi-line SMTP response ending with "XYZ ..." (space after 3-digit code)
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i])) {
        const respLines = lines.slice(0, i + 1);
        buffer = lines.slice(i + 1).join('\r\n');
        const code = Number(respLines[respLines.length - 1].slice(0, 3));
        const text = respLines.join('\n');
        const resolve = waiter.resolve;
        waiter = null;
        resolve({ code, text });
        return;
      }
    }
  };

  const onData = (chunk) => {
    buffer += chunk.toString('utf8');
    tryResolve();
  };

  const onError = (err) => {
    if (waiter) {
      const reject = waiter.reject;
      waiter = null;
      reject(err);
    }
  };

  const onClose = () => {
    if (waiter) {
      const reject = waiter.reject;
      waiter = null;
      reject(new Error('SMTP 连接已意外关闭'));
    }
  };

  socket.on('data', onData);
  socket.on('error', onError);
  socket.on('close', onClose);

  return {
    readResponse(timeoutMs = 15000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (waiter) {
            waiter = null;
            reject(new Error('SMTP 响应超时'));
          }
        }, timeoutMs);
        waiter = {
          resolve: (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          }
        };
        tryResolve();
      });
    },
    cleanup() {
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    }
  };
}

function connectSocket({ host, port, secure }) {
  return new Promise((resolve, reject) => {
    const opts = { host, port, servername: host };
    const sock = secure ? tls.connect(opts) : net.connect({ host, port });
    const onError = (err) => {
      sock.destroy();
      reject(err);
    };
    sock.once('error', onError);
    sock.once(secure ? 'secureConnect' : 'connect', () => {
      sock.removeListener('error', onError);
      resolve(sock);
    });
  });
}

function upgradeStartTls(socket, host) {
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({ socket, servername: host }, () => resolve(tlsSock));
    tlsSock.once('error', reject);
  });
}

async function sendCommand(socket, reader, cmd, expectedCodes, stage = '') {
  if (cmd !== null) {
    socket.write(`${cmd}\r\n`);
  }
  const res = await reader.readResponse();
  if (!expectedCodes.includes(res.code)) {
    const tag = stage ? ` [${stage}]` : '';
    throw new Error(`SMTP 错误${tag} (${res.code}): ${res.text}`);
  }
  return res;
}

export async function sendMailWithAttachment({
  host,
  port = 465,
  user,
  pass,
  to,
  subject,
  textBody = ' ',
  filename = 'print.png',
  mimeType = 'image/png',
  attachmentBase64,
  attachments
}) {
  const cleanHost = String(host || '').trim();
  const cleanPort = Number(port) || 465;
  const cleanUser = normalizeEmailAddress(user, cleanHost);
  const cleanPass = String(pass || '').trim();
  const cleanTo = normalizeEmailAddress(to, '');

  if (!cleanHost || !cleanUser || !cleanPass || !cleanTo) {
    throw new Error('缺少发件 SMTP 配置或收件打印机邮箱');
  }
  if (!isValidEmail(cleanUser)) {
    throw new Error(`发件邮箱格式不正确（当前为 "${cleanUser}"），请填写完整邮箱地址（如 123456@qq.com）`);
  }
  if (!isValidEmail(cleanTo)) {
    throw new Error(`收件打印机邮箱格式不正确（当前为 "${cleanTo}"）`);
  }

  const attachmentList = [];
  if (Array.isArray(attachments) && attachments.length > 0) {
    for (let i = 0; i < attachments.length; i++) {
      const item = attachments[i] || {};
      const b64 = String(item.base64 || item.attachmentBase64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
      if (!b64) continue;
      attachmentList.push({
        filename: item.filename || `page-${i + 1}.png`,
        mimeType: item.mimeType || 'image/png',
        base64: b64
      });
    }
  } else {
    const cleanB64 = String(attachmentBase64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    if (cleanB64) {
      attachmentList.push({ filename, mimeType, base64: cleanB64 });
    }
  }

  const secure = cleanPort === 465;
  let socket = await connectSocket({ host: cleanHost, port: cleanPort, secure });
  let reader = createSmtpReader(socket);

  try {
    await sendCommand(socket, reader, null, [220], '连接欢迎语');
    const ehloRes = await sendCommand(socket, reader, 'EHLO zhicuozhixue.top', [250], 'EHLO');

    if (!secure && /STARTTLS/i.test(ehloRes.text)) {
      await sendCommand(socket, reader, 'STARTTLS', [220], 'STARTTLS');
      reader.cleanup();
      socket = await upgradeStartTls(socket, cleanHost);
      reader = createSmtpReader(socket);
      await sendCommand(socket, reader, 'EHLO zhicuozhixue.top', [250], 'EHLO(TLS)');
    }

    await sendCommand(socket, reader, 'AUTH LOGIN', [334], 'AUTH LOGIN');
    await sendCommand(socket, reader, Buffer.from(cleanUser, 'utf8').toString('base64'), [334], 'AUTH 用户名');
    await sendCommand(socket, reader, Buffer.from(cleanPass, 'utf8').toString('base64'), [235], 'AUTH 授权码');

    await sendCommand(socket, reader, `MAIL FROM:<${cleanUser}>`, [250], 'MAIL FROM');
    await sendCommand(socket, reader, `RCPT TO:<${cleanTo}>`, [250, 251], 'RCPT TO');
    await sendCommand(socket, reader, 'DATA', [354], 'DATA');

    const boundary = `----=_KL_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const msgId = `<${Date.now()}.${Math.random().toString(36).slice(2, 10)}@zhicuozhixue.top>`;

    const parts = [
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${msgId}`,
      `From: ${encodeMimeWord('知错智学云打印')} <${cleanUser}>`,
      `To: <${cleanTo}>`,
      `Subject: ${encodeMimeWord(subject || '知错智学打印任务')}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      ``
    ];

    const trimmedText = String(textBody ?? '').trim();
    if (trimmedText || attachmentList.length === 0) {
      parts.push(
        `--${boundary}`,
        `Content-Type: text/plain; charset="utf-8"`,
        `Content-Transfer-Encoding: base64`,
        ``,
        encodeBase64Lines(trimmedText || ' ')
      );
    }

    for (let i = 0; i < attachmentList.length; i++) {
      const att = attachmentList[i];
      const extMatch = String(att.filename || '').match(/(\.[a-z0-9]{2,5})$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : '.png';
      const asciiBase = String(att.filename || '')
        .replace(/(\.[a-z0-9]{2,5})$/i, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '')
        .replace(/^[._-]+|[._-]+$/g, '');
      const safeFileName = `${asciiBase || `print-${i + 1}`}${ext}`;
      parts.push(
        `--${boundary}`,
        `Content-Type: ${att.mimeType}; name="${safeFileName}"`,
        `Content-Transfer-Encoding: base64`,
        `Content-Disposition: attachment; filename="${safeFileName}"`,
        ``,
        encodeBase64Lines(Buffer.from(att.base64, 'base64'))
      );
    }

    parts.push(`--${boundary}--`, ``);
    // Dot-stuff lines starting with '.' per RFC 5321
    const rawMime = parts.join('\r\n').replace(/\r\n\./g, '\r\n..');
    socket.write(`${rawMime}\r\n.\r\n`);
    await sendCommand(socket, reader, null, [250], '邮件正文');

    try {
      await sendCommand(socket, reader, 'QUIT', [221], 'QUIT');
    } catch {}
  } finally {
    try {
      reader.cleanup();
      socket.end();
      socket.destroy();
    } catch {}
  }
}
