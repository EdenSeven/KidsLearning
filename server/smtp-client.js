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

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    tryResolve();
  });

  socket.on('error', (err) => {
    if (waiter) {
      const reject = waiter.reject;
      waiter = null;
      reject(err);
    }
  });

  socket.on('close', () => {
    if (waiter) {
      const reject = waiter.reject;
      waiter = null;
      reject(new Error('SMTP 连接已意外关闭'));
    }
  });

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

async function sendCommand(socket, reader, cmd, expectedCodes) {
  if (cmd !== null) {
    socket.write(`${cmd}\r\n`);
  }
  const res = await reader.readResponse();
  if (!expectedCodes.includes(res.code)) {
    throw new Error(`SMTP 错误 (${res.code}): ${res.text}`);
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
  textBody = '知错智学云打印附件，请查收打印。',
  filename = 'print.png',
  mimeType = 'image/png',
  attachmentBase64
}) {
  const cleanHost = String(host || '').trim();
  const cleanPort = Number(port) || 465;
  const cleanUser = String(user || '').trim();
  const cleanPass = String(pass || '').trim();
  const cleanTo = String(to || '').trim();

  if (!cleanHost || !cleanUser || !cleanPass || !cleanTo) {
    throw new Error('缺少发件 SMTP 配置或收件打印机邮箱');
  }

  const secure = cleanPort === 465;
  let socket = await connectSocket({ host: cleanHost, port: cleanPort, secure });
  let reader = createSmtpReader(socket);

  try {
    await sendCommand(socket, reader, null, [220]);
    const ehloRes = await sendCommand(socket, reader, `EHLO zhicuozhixue.top`, [250]);

    if (!secure && /STARTTLS/i.test(ehloRes.text)) {
      await sendCommand(socket, reader, 'STARTTLS', [220]);
      socket = await upgradeStartTls(socket, cleanHost);
      reader = createSmtpReader(socket);
      await sendCommand(socket, reader, `EHLO zhicuozhixue.top`, [250]);
    }

    await sendCommand(socket, reader, 'AUTH LOGIN', [334]);
    await sendCommand(socket, reader, Buffer.from(cleanUser, 'utf8').toString('base64'), [334]);
    await sendCommand(socket, reader, Buffer.from(cleanPass, 'utf8').toString('base64'), [235]);

    await sendCommand(socket, reader, `MAIL FROM:<${cleanUser}>`, [250]);
    await sendCommand(socket, reader, `RCPT TO:<${cleanTo}>`, [250, 251]);
    await sendCommand(socket, reader, 'DATA', [354]);

    const boundary = `----=_KL_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const cleanB64 = String(attachmentBase64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    const safeFileName = encodeMimeWord(filename);

    const parts = [
      `From: ${encodeMimeWord('知错智学云打印')} <${cleanUser}>`,
      `To: <${cleanTo}>`,
      `Subject: ${encodeMimeWord(subject || '知错智学打印任务')}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      ``,
      `--${boundary}`,
      `Content-Type: text/plain; charset="utf-8"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      encodeBase64Lines(textBody)
    ];

    if (cleanB64) {
      parts.push(
        `--${boundary}`,
        `Content-Type: ${mimeType}; name="${safeFileName}"`,
        `Content-Transfer-Encoding: base64`,
        `Content-Disposition: attachment; filename="${safeFileName}"`,
        ``,
        encodeBase64Lines(Buffer.from(cleanB64, 'base64'))
      );
    }

    parts.push(`--${boundary}--`, ``);
    // Dot-stuff lines starting with '.' per RFC 5321
    const rawMime = parts.join('\r\n').replace(/\r\n\./g, '\r\n..');
    socket.write(`${rawMime}\r\n.\r\n`);
    await sendCommand(socket, reader, null, [250]);

    try {
      await sendCommand(socket, reader, 'QUIT', [221]);
    } catch {}
  } finally {
    try {
      socket.end();
      socket.destroy();
    } catch {}
  }
}
