// 知错智学 - Canvas 2D 高清打印图片生成器（A4 补弱卷 / A4 诊断报告 / 58mm 热敏错题贴）

function stripRichText(raw) {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatDate(ts) {
  const d = new Date(ts || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = String(text || '').split(/\r?\n/);
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let current = '';
    for (let i = 0; i < para.length; i += 1) {
      const ch = para[i];
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = ch;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawWrappedBlock(ctx, text, x, y, maxWidth, lineHeight, maxY) {
  const lines = wrapLines(ctx, text, maxWidth);
  let curY = y;
  for (let i = 0; i < lines.length; i += 1) {
    if (maxY && curY + lineHeight > maxY) {
      ctx.fillText('…（内容过长，请分批导出）', x, curY);
      return curY + lineHeight;
    }
    if (lines[i]) {
      ctx.fillText(lines[i], x, curY);
    }
    curY += lineHeight;
  }
  return curY;
}

function canvasToPng(canvas, width, height) {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx.canvasToTempFilePath !== 'function') {
      reject(new Error('当前环境不支持 wx.canvasToTempFilePath'));
      return;
    }
    wx.canvasToTempFilePath({
      canvas,
      fileType: 'png',
      quality: 1,
      destWidth: width,
      destHeight: height,
      success: (res) => resolve(res.tempFilePath),
      fail: (err) => reject(new Error((err && err.errMsg) || '导出打印图片失败'))
    });
  });
}

function resolveSubjectName(subjectsMap, subjectId) {
  if (!subjectsMap) return '';
  if (typeof subjectsMap.get === 'function') {
    return subjectsMap.get(subjectId) || '';
  }
  return subjectsMap[subjectId] || '';
}

/**
 * 1. 导出 A4 靶向补弱卷 PNG（1240 x 1754，适配 Epson 微信云打印）
 */
async function exportA4PaperImage({
  canvas,
  title,
  child,
  items,
  subjectsMap,
  includeVariants = true,
  includeAnswers = false
}) {
  if (!canvas) throw new Error('缺少 canvas 节点实例');
  const W = 1240;
  const H = 1754;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // 纯白底色
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  const padX = 76;
  const contentW = W - padX * 2;
  const maxY = H - 100;
  let y = 78;

  // 顶部标题栏
  ctx.fillStyle = '#1D1D1F';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText(title || '知错智学 · 靶向补弱练习卷', padX, y);
  y += 44;

  const childName = (child && child.name) || '学生';
  const grade = (child && (child.grade || child.current_grade)) || '';
  const semester = (child && (child.semester || child.current_semester)) || '';
  const list = Array.isArray(items) ? items : [];

  ctx.fillStyle = '#6E6E73';
  ctx.font = '24px sans-serif';
  ctx.fillText(
    `姓名：${childName}    年级：${grade}${semester}    题量：${list.length} 题    日期：${formatDate()}`,
    padX,
    y
  );
  y += 26;

  // 分隔线
  ctx.strokeStyle = '#1D1D1F';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(W - padX, y);
  ctx.stroke();
  y += 42;

  // 逐题绘制
  for (let idx = 0; idx < list.length; idx += 1) {
    if (y > maxY - 60) break;
    const item = list[idx];
    const subjName = resolveSubjectName(subjectsMap, item.subject_id);
    const header = `${idx + 1}. [${subjName || '学科'} · ${item.knowledge_point || '核心知识点'}]`;

    ctx.fillStyle = '#007AFF';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(header, padX, y);
    y += 36;

    const qText =
      includeVariants && item.variant_question_md
        ? stripRichText(item.variant_question_md)
        : stripRichText(item.question_md);

    ctx.fillStyle = '#1D1D1F';
    ctx.font = '26px sans-serif';
    y = drawWrappedBlock(ctx, qText || '（题干为空）', padX, y, contentW, 38, maxY);

    if (includeAnswers) {
      const ansText =
        includeVariants && item.variant_answer_md
          ? stripRichText(item.variant_answer_md)
          : stripRichText(item.analysis_md);
      if (ansText && y < maxY - 40) {
        y += 8;
        ctx.fillStyle = '#3A3A3C';
        ctx.font = '22px sans-serif';
        y = drawWrappedBlock(ctx, `【参考解析】${ansText}`, padX + 12, y, contentW - 12, 32, maxY);
      }
    } else {
      // 预留手写答题空白区
      y += 90;
    }

    // 淡灰分割线
    if (y < maxY - 20) {
      ctx.strokeStyle = '#E5E5EA';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(W - padX, y);
      ctx.stroke();
      y += 34;
    }
  }

  // 页脚
  ctx.fillStyle = '#8E8E93';
  ctx.font = '20px sans-serif';
  ctx.fillText('由「知错智学」小程序生成 · 适配 A4 微信云打印', padX, H - 46);

  return canvasToPng(canvas, W, H);
}

/**
 * 2. 导出 A4 AI 学情诊断报告 PNG（1240 x 1754）
 */
async function exportA4DiagnosisImage({ canvas, title, child, report }) {
  if (!canvas) throw new Error('缺少 canvas 节点实例');
  const W = 1240;
  const H = 1754;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  const padX = 76;
  const contentW = W - padX * 2;
  const maxY = H - 150;
  let y = 78;

  // 头部
  ctx.fillStyle = '#1D1D1F';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText(title || '知错智学 · AI 深度学情诊断报告', padX, y);
  y += 44;

  const childName = (child && child.name) || '学生';
  const grade = (child && (child.grade || child.current_grade)) || '';
  const semester = (child && (child.semester || child.current_semester)) || '';
  const scopeLabel = (report && report.scope_label) || '全学科';

  ctx.fillStyle = '#6E6E73';
  ctx.font = '24px sans-serif';
  ctx.fillText(
    `学生：${childName}（${grade}${semester}）    范围：${scopeLabel}    日期：${formatDate(report && report.created_at)}`,
    padX,
    y
  );
  y += 26;

  ctx.strokeStyle = '#1D1D1F';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(W - padX, y);
  ctx.stroke();
  y += 42;

  // 一、诊断总评
  ctx.fillStyle = '#007AFF';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('一、全量学情总评', padX, y);
  y += 38;

  ctx.fillStyle = '#1D1D1F';
  ctx.font = '25px sans-serif';
  y = drawWrappedBlock(ctx, stripRichText((report && report.summary) || '暂无诊断总评'), padX, y, contentW, 38, maxY);
  y += 24;

  // 二、薄弱根因与调整方法
  ctx.fillStyle = '#007AFF';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('二、核心薄弱根因与调整建议', padX, y);
  y += 40;

  const causes = (report && Array.isArray(report.root_causes)) ? report.root_causes : [];
  for (let i = 0; i < causes.length; i += 1) {
    if (y > maxY - 80) break;
    const rc = causes[i];
    const sevTag = rc.severity === 'high' ? '【重点突破】' : '【持续巩固】';

    ctx.fillStyle = '#1D1D1F';
    ctx.font = 'bold 26px sans-serif';
    y = drawWrappedBlock(ctx, `${i + 1}. ${sevTag} ${rc.title || rc.knowledge_point || ''}`, padX, y, contentW, 36, maxY);

    ctx.fillStyle = '#3A3A3C';
    ctx.font = '24px sans-serif';
    if (rc.cause || rc.detail) {
      y = drawWrappedBlock(
        ctx,
        `【薄弱根因】${stripRichText(rc.cause || rc.detail)}`,
        padX + 16,
        y + 4,
        contentW - 16,
        35,
        maxY
      );
    }
    if (rc.adjustment) {
      y = drawWrappedBlock(
        ctx,
        `【如何调整】${stripRichText(rc.adjustment)}`,
        padX + 16,
        y + 4,
        contentW - 16,
        35,
        maxY
      );
    }
    y += 18;
  }

  // 三、7 天靶向调整行动计划
  const plan = (report && Array.isArray(report.action_plan)) ? report.action_plan : [];
  if (plan.length > 0 && y < maxY - 80) {
    y += 8;
    ctx.fillStyle = '#007AFF';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('三、本周 7 天靶向调整计划', padX, y);
    y += 40;

    ctx.fillStyle = '#1D1D1F';
    ctx.font = '24px sans-serif';
    for (let i = 0; i < plan.length; i += 1) {
      if (y > maxY - 36) break;
      y = drawWrappedBlock(ctx, `□ ${stripRichText(plan[i])}`, padX + 8, y, contentW - 8, 36, maxY);
      y += 6;
    }
  }

  // 底部家长签字栏
  const signY = H - 108;
  ctx.strokeStyle = '#D1D1D6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, signY - 26);
  ctx.lineTo(W - padX, signY - 26);
  ctx.stroke();

  ctx.fillStyle = '#1D1D1F';
  ctx.font = '24px sans-serif';
  ctx.fillText('家长签字：__________________        孩子承诺签字：__________________        日期：____年__月__日', padX, signY + 12);

  ctx.fillStyle = '#8E8E93';
  ctx.font = '20px sans-serif';
  ctx.fillText('由「知错智学」小程序生成 · 适配 A4 微信云打印', padX, H - 42);

  return canvasToPng(canvas, W, H);
}

/**
 * 3. 导出 58mm 热敏错题贴 PNG（384px 宽，高对比纯黑白，适配 58mm 蓝牙热敏打印机）
 */
async function export58mmStickerImage({ canvas, mistake, subjectName }) {
  if (!canvas) throw new Error('缺少 canvas 节点实例');
  const W = 384;
  const padX = 16;
  const contentW = W - padX * 2;
  const ctx = canvas.getContext('2d');

  const qText = stripRichText((mistake && mistake.question_md) || '（题干为空）');
  const wrongText = stripRichText((mistake && mistake.wrong_note) || '');
  const analysisText = stripRichText((mistake && mistake.analysis_md) || '');

  // 先测量所需总高度
  ctx.font = '22px sans-serif';
  const qLines = wrapLines(ctx, qText, contentW);
  ctx.font = '20px sans-serif';
  const wrongLines = wrongText ? wrapLines(ctx, `错因：${wrongText}`, contentW) : [];
  const analysisLines = analysisText ? wrapLines(ctx, `解析：${analysisText}`, contentW) : [];

  const estimatedH =
    110 +
    qLines.length * 30 +
    (wrongLines.length ? wrongLines.length * 28 + 20 : 0) +
    (analysisLines.length ? analysisLines.length * 28 + 20 : 0) +
    64;
  const H = Math.max(320, Math.min(1600, estimatedH));

  canvas.width = W;
  canvas.height = H;

  // 纯白背景 + 纯黑文字（热敏打印最清晰）
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  let y = 34;
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 24px sans-serif';
  const headerText = `${subjectName || '错题'} · ${(mistake && mistake.knowledge_point) || '核心知识点'}`;
  y = drawWrappedBlock(ctx, headerText, padX, y, contentW, 30, H - 40);

  ctx.font = '18px sans-serif';
  ctx.fillText(
    `${(mistake && mistake.error_reason) || ''}  ${formatDate(mistake && mistake.created_at)}`,
    padX,
    y + 4
  );
  y += 18;

  // 虚线分隔
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(W - padX, y);
  ctx.stroke();
  y += 30;

  // 题干
  ctx.font = '22px sans-serif';
  y = drawWrappedBlock(ctx, qText, padX, y, contentW, 30, H - 48);

  if (wrongText && y < H - 70) {
    y += 12;
    ctx.font = 'bold 20px sans-serif';
    y = drawWrappedBlock(ctx, `错因：${wrongText}`, padX, y, contentW, 28, H - 48);
  }

  if (analysisText && y < H - 70) {
    y += 12;
    ctx.font = '20px sans-serif';
    y = drawWrappedBlock(ctx, `解析：${analysisText}`, padX, y, contentW, 28, H - 48);
  }

  // 底部品牌标记
  ctx.font = '18px sans-serif';
  ctx.fillText('—— 知错智学 · 58mm 错题贴 ——', padX, H - 18);

  return canvasToPng(canvas, W, H);
}

module.exports = {
  exportA4PaperImage,
  exportA4DiagnosisImage,
  export58mmStickerImage
};
