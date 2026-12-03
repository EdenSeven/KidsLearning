// 零依赖纯 DOM 安全 Markdown 渲染器（含小学数学符号可读化 + 横滑 GFM 表格）

/**
 * 将偶发的 LaTeX 数学语法转为小学生可直接阅读的排版文本
 */
export function normalizeMathText(input) {
  if (!input) return '';
  let text = String(input);
  // 去掉行内/块级 $ 包裹（保留代码块内容不动）
  const segments = text.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg) => {
      if (seg.startsWith('```')) return seg;
      return seg
        .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
        .replace(/\$([^$\n]+?)\$/g, '$1')
        .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1/$2)')
        .replace(/\\times/g, '×')
        .replace(/\\div/g, '÷')
        .replace(/\\cdot/g, '·')
        .replace(/\\le/g, '≤')
        .replace(/\\ge/g, '≥')
        .replace(/\\neq/g, '≠')
        .replace(/\\approx/g, '≈')
        .replace(/\^\\circ|\\circ/g, '°');
    })
    .join('');
}

/**
 * 提取纯文本摘要，用于错题卡片列表预览
 */
export function markdownToPlainSummary(md) {
  const clean = normalizeMathText(md || '')
    .replace(/```[\s\S]*?```/g, '[竖式/计算过程]')
    .replace(/\|[-:\s|]+\|/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean;
}

/**
 * 安全渲染行内语法（**粗体**、*斜体*、`行内代码`）到指定父节点
 */
function appendInlineNodes(parent, text) {
  const tokenRe = /(`[^`]+`|\*\*[\s\S]+?\*\*|\*[^*\n]+?\*)/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith('**')) {
      const strong = document.createElement('strong');
      appendInlineNodes(strong, token.slice(2, -2));
      parent.appendChild(strong);
    } else {
      const em = document.createElement('em');
      appendInlineNodes(em, token.slice(1, -1));
      parent.appendChild(em);
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

/**
 * 使用纯 DOM API 将 Markdown 渲染到容器内，完全规避 innerHTML XSS 风险
 */
export function renderMarkdown(container, rawMd) {
  container.replaceChildren();
  const text = normalizeMathText(rawMd || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. 跳过空行
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1.5 分隔线
    if (/^\s*[-*_]{3,}\s*$/.test(line)) {
      const hr = document.createElement('hr');
      hr.style.border = 'none';
      hr.style.borderTop = '1px dashed var(--border)';
      hr.style.margin = '10px 0';
      container.appendChild(hr);
      i += 1;
      continue;
    }

    // 2. 代码块（如数学竖式对齐）
    if (line.trim().startsWith('```')) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    // 3. GFM 表格
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }

      const wrap = document.createElement('div');
      wrap.className = 'md-table-wrap';
      const table = document.createElement('table');

      const thead = document.createElement('thead');
      const trHead = document.createElement('tr');
      for (const h of headers) {
        const th = document.createElement('th');
        appendInlineNodes(th, h);
        trHead.appendChild(th);
      }
      thead.appendChild(trHead);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const r of rows) {
        const tr = document.createElement('tr');
        for (let col = 0; col < headers.length; col += 1) {
          const td = document.createElement('td');
          appendInlineNodes(td, r[col] || '');
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      container.appendChild(wrap);
      continue;
    }

    // 4. 标题
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length + 2, 4);
      const h = document.createElement(`h${level}`);
      appendInlineNodes(h, headingMatch[2].trim());
      container.appendChild(h);
      i += 1;
      continue;
    }

    // 5. 引用块
    if (line.trim().startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const bq = document.createElement('blockquote');
      appendInlineNodes(bq, quoteLines.join(' '));
      container.appendChild(bq);
      continue;
    }

    // 6. 无序列表
    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement('ul');
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendInlineNodes(li, lines[i].replace(/^\s*[-*]\s+/, ''));
        ul.appendChild(li);
        i += 1;
      }
      container.appendChild(ul);
      continue;
    }

    // 7. 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement('ol');
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendInlineNodes(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
        ol.appendChild(li);
        i += 1;
      }
      container.appendChild(ol);
      continue;
    }

    // 8. 普通段落（连续非空非特殊行合并，支持换行）
    const p = document.createElement('p');
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    paraLines.forEach((pl, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      appendInlineNodes(p, pl);
    });
    container.appendChild(p);
  }
}

/**
 * 遵循 Sanitizer API 规范的安全 HTML 注入兜底工具（如未来需插入受限 HTML 片段）
 */
export function safeSetHTML(el, html) {
  const elements = ['p', 'b', 'i', 'strong', 'em', 'br', 'code'];
  const attributes = ['class'];
  if ('setHTML' in Element.prototype) {
    el.setHTML(html, { sanitizer: { elements, attributes } });
  } else {
    el.textContent = html;
  }
}
