// 小程序富文本转换工具：将 HTML / Markdown 混合内容转为 <rich-text> 兼容的带内联样式 HTML 或纯文本

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function inlineMarkdown(text) {
  return String(text || '')
    .replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:700;color:#111827;">$1</strong>')
    .replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-family:monospace;font-size:13px;">$1</code>');
}

function convertMarkdownTables(text) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const next = lines[i + 1] || '';
    if (/^\s*\|.+\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(next)) {
      const parseRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.+\|\s*$/.test(lines[i])) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      let html = '<table style="width:100%;border-collapse:collapse;margin:8px 0;font-size:13px;"><thead><tr>';
      headers.forEach((h) => {
        html += `<th style="border:1px solid #d1d5db;background:#f3f4f6;padding:6px 8px;text-align:center;font-weight:600;">${inlineMarkdown(h)}</th>`;
      });
      html += '</tr></thead><tbody>';
      rows.forEach((r) => {
        html += '<tr>';
        r.forEach((c) => {
          html += `<td style="border:1px solid #d1d5db;padding:6px 8px;text-align:center;">${inlineMarkdown(c)}</td>`;
        });
        html += '</tr>';
      });
      html += '</tbody></table>';
      out.push(html);
      continue;
    }
    out.push(line);
    i += 1;
  }
  return out.join('\n');
}

function styleExistingHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '<span style="color:#0f766e;">[几何/函数图]</span>')
    .replace(/<p(\s|>)/gi, '<p style="margin:6px 0;line-height:1.65;"$1')
    .replace(/<h([1-4])(\s|>)/gi, '<h$1 style="margin:10px 0 6px;font-size:15px;font-weight:700;color:#0f766e;"$2')
    .replace(/<table(\s|>)/gi, '<table style="width:100%;border-collapse:collapse;margin:8px 0;font-size:13px;"$1')
    .replace(/<th(\s|>)/gi, '<th style="border:1px solid #d1d5db;background:#f3f4f6;padding:6px 8px;text-align:center;font-weight:600;"$1')
    .replace(/<td(\s|>)/gi, '<td style="border:1px solid #d1d5db;padding:6px 8px;text-align:center;"$1')
    .replace(/<code(\s|>)/gi, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-family:monospace;font-size:13px;"$1')
    .replace(/<pre(\s|>)/gi, '<pre style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;overflow-x:auto;font-family:monospace;font-size:12px;line-height:1.5;margin:8px 0;"$1')
    .replace(/<img(\s)/gi, '<img style="max-width:100%;height:auto;border-radius:8px;margin:6px 0;"$1');
}

function toRichHtml(raw) {
  const src = String(raw || '').trim();
  if (!src) return '';

  // 保护代码块
  const codeBlocks = [];
  let work = src.replace(/```(?:\w*)\r?\n([\s\S]*?)```/g, (_, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;overflow-x:auto;font-family:monospace;font-size:12px;line-height:1.5;margin:8px 0;">${escapeHtml(code.trimEnd())}</pre>`);
    return `__CODE_BLOCK_${idx}__`;
  });

  const hasHtmlTags = /<(p|div|span|strong|b|u|em|i|br|table|thead|tbody|tr|th|td|ul|ol|li|h[1-6]|pre|code|img|blockquote|svg)\b/i.test(work);
  if (hasHtmlTags) {
    work = styleExistingHtml(work);
    work = inlineMarkdown(work);
  } else {
    work = convertMarkdownTables(work);
    work = work
      .replace(/^#{1,4}\s+(.+)$/gm, '<h4 style="margin:10px 0 6px;font-size:15px;font-weight:700;color:#0f766e;">$1</h4>')
      .replace(/\n{2,}/g, '<br/><br/>')
      .replace(/\n/g, '<br/>');
    work = inlineMarkdown(work);
  }

  work = work.replace(/__CODE_BLOCK_(\d+)__/g, (_, idx) => codeBlocks[Number(idx)] || '');
  return work;
}

function toPlainText(raw) {
  return String(raw || '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' [图形] ')
    .replace(/<img[^>]*>/gi, ' [图片] ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&times;/gi, '×')
    .replace(/&divide;/gi, '÷')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = {
  toRichHtml,
  toPlainText
};
