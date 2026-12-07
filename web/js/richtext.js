// 富文本所见即所得（WYSIWYG）引擎：支持安全白名单清洗、Markdown 无缝兼容、KaTeX 公式、SVG 函数图与题目配图

import { renderMarkdown, markdownToPlainSummary } from './markdown.js';
import { renderMathFormulaEl, formatLatexFallback } from './math-tools.js';

const ALLOWED_TAGS = new Set([
  'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 'mark',
  'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img',
  'svg', 'g', 'line', 'path', 'polyline', 'polygon', 'rect', 'circle', 'text', 'defs', 'marker', 'tspan'
]);

const SVG_TAGS = new Set([
  'svg', 'g', 'line', 'path', 'polyline', 'polygon', 'rect', 'circle', 'text', 'defs', 'marker', 'tspan'
]);

const SVG_ATTRS = new Set([
  'viewBox', 'width', 'height', 'class', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'fill', 'stroke', 'stroke-width',
  'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'marker-end',
  'text-anchor', 'font-size', 'id', 'orient', 'markerWidth', 'markerHeight',
  'refX', 'refY', 'transform', 'role', 'aria-label'
]);

const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'math']);

let formulaModalHandler = null;
let plotModalHandler = null;

export function registerRichMediaHandlers({ onOpenFormula, onOpenPlot }) {
  formulaModalHandler = onOpenFormula || null;
  plotModalHandler = onOpenPlot || null;
}

function cleanDomFragment(sourceRoot) {
  const frag = document.createDocumentFragment();

  function walk(node, targetParent) {
    if (node.nodeType === Node.TEXT_NODE) {
      targetParent.appendChild(document.createTextNode(node.textContent || ''));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const tag = node.tagName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) return;

    if (!ALLOWED_TAGS.has(tag)) {
      for (const child of node.childNodes) {
        walk(child, targetParent);
      }
      return;
    }

    if (tag === 'img') {
      const src = node.getAttribute('src') || '';
      if (!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(src)) return;
      const img = document.createElement('img');
      img.setAttribute('src', src);
      img.setAttribute('alt', node.getAttribute('alt') || '题目配图');
      img.className = 'question-figure-img';
      targetParent.appendChild(img);
      return;
    }

    if (tag === 'span' && node.classList.contains('math-formula') && node.hasAttribute('data-latex')) {
      const span = document.createElement('span');
      span.className = 'math-formula';
      span.setAttribute('data-latex', node.getAttribute('data-latex') || '');
      span.setAttribute('contenteditable', 'false');
      targetParent.appendChild(span);
      return;
    }

    const cleanEl = SVG_TAGS.has(tag)
      ? document.createElementNS('http://www.w3.org/2000/svg', tag)
      : document.createElement(tag);

    if (SVG_TAGS.has(tag)) {
      for (const attr of node.attributes) {
        if (SVG_ATTRS.has(attr.name)) {
          cleanEl.setAttribute(attr.name, attr.value);
        }
      }
    } else {
      if (tag === 'div' && node.classList.contains('md-table-wrap')) {
        cleanEl.className = 'md-table-wrap';
      }
      if ((tag === 'th' || tag === 'td') && node.getAttribute('colspan')) {
        const cs = parseInt(node.getAttribute('colspan'), 10);
        if (cs > 1 && cs <= 12) cleanEl.setAttribute('colspan', String(cs));
      }
    }

    for (const child of node.childNodes) {
      walk(child, cleanEl);
    }

    targetParent.appendChild(cleanEl);
  }

  for (const child of sourceRoot.childNodes) {
    walk(child, frag);
  }
  return frag;
}

/**
 * 严格白名单清洗富文本 HTML，移除 script / on* / 危险标签与不安全 URL
 */
export function sanitizeRichHtml(rawHtml) {
  if (!rawHtml) return '';
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(rawHtml), 'text/html');
  const wrapper = document.createElement('div');
  wrapper.appendChild(cleanDomFragment(doc.body));
  return wrapper.innerHTML;
}

function looksLikeHtml(str) {
  return /<\s*(p|div|h[1-6]|ul|ol|li|table|pre|blockquote|strong|b|em|u|mark|br|img|svg|span)\b[^>]*>/i.test(str);
}

/**
 * 智能转换：若已是富文本 HTML 则清洗返回；若为历史 Markdown 或纯文本则转为干净 HTML
 */
export function contentToRichHtml(content) {
  const text = String(content || '').trim();
  if (!text) return '';
  if (looksLikeHtml(text)) {
    return sanitizeRichHtml(text);
  }
  const tmp = document.createElement('div');
  renderMarkdown(tmp, text);
  return tmp.innerHTML;
}

/**
 * 安全渲染富文本到目标容器，并渲染其中所有的数学公式
 */
export function renderRichContent(container, content) {
  container.replaceChildren();
  const safeHtml = contentToRichHtml(content);
  if (!safeHtml) return;

  const parser = new DOMParser();
  const doc = parser.parseFromString(safeHtml, 'text/html');
  container.replaceChildren(cleanDomFragment(doc.body));

  // 渲染数学公式节点（支持 KaTeX 与纯文本兜底）
  for (const fEl of container.querySelectorAll('.math-formula[data-latex]')) {
    renderMathFormulaEl(fEl, fEl.getAttribute('data-latex'));
  }

  // 确保裸 <table> 外层有可横滑的 .md-table-wrap
  for (const tbl of container.querySelectorAll('table')) {
    if (!tbl.parentElement?.classList.contains('md-table-wrap')) {
      const wrap = document.createElement('div');
      wrap.className = 'md-table-wrap';
      tbl.replaceWith(wrap);
      wrap.appendChild(tbl);
    }
  }
}

/**
 * 提取富文本纯文本摘要，用于错题卡片展示
 */
export function richContentToPlainSummary(content) {
  const text = String(content || '').trim();
  if (!text) return '';
  if (!looksLikeHtml(text)) {
    return markdownToPlainSummary(text);
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(sanitizeRichHtml(text), 'text/html');
  for (const fEl of doc.body.querySelectorAll('.math-formula[data-latex]')) {
    fEl.replaceWith(document.createTextNode(formatLatexFallback(fEl.getAttribute('data-latex'))));
  }
  for (const fig of doc.body.querySelectorAll('img, svg')) {
    fig.replaceWith(document.createTextNode('[附图]'));
  }
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

/**
 * 创建轻量所见即所得富文本编辑器（支持加粗、下划线、重点高亮、列表、表格、竖式块）
 */
export function createRichEditor({ hostEl, placeholder = '可直接输入或粘贴题目内容...', minHeight = 110 }) {
  const box = document.createElement('div');
  box.className = 'rte-box';

  const toolbar = document.createElement('div');
  toolbar.className = 'rte-toolbar';

  const editor = document.createElement('div');
  editor.className = 'rte-editor md-content';
  editor.contentEditable = 'true';
  editor.dataset.placeholder = placeholder;
  editor.style.minHeight = `${minHeight}px`;

  function insertHtmlAtSelection(html) {
    editor.focus();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      editor.insertAdjacentHTML('beforeend', sanitizeRichHtml(html));
      return;
    }
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) {
      editor.insertAdjacentHTML('beforeend', sanitizeRichHtml(html));
      return;
    }
    range.deleteContents();
    const tmp = document.createElement('div');
    tmp.appendChild(cleanDomFragment(new DOMParser().parseFromString(html, 'text/html').body));
    const lastChild = tmp.lastChild;
    range.insertNode(tmp.firstChild ? extractFragment(tmp) : document.createTextNode(''));
    if (lastChild) {
      range.setStartAfter(lastChild);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function extractFragment(node) {
    const frag = document.createDocumentFragment();
    while (node.firstChild) frag.appendChild(node.firstChild);
    return frag;
  }

  function toggleHighlight() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    const parentMark =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer.closest('mark')
        : range.commonAncestorContainer.parentElement?.closest('mark');
    if (parentMark && editor.contains(parentMark)) {
      parentMark.replaceWith(...parentMark.childNodes);
      return;
    }
    const mark = document.createElement('mark');
    mark.appendChild(range.extractContents());
    range.insertNode(mark);
    sel.removeAllRanges();
    const after = document.createRange();
    after.setStartAfter(mark);
    after.collapse(true);
    sel.addRange(after);
  }

  const tools = [
    {
      label: 'B',
      title: '加粗重点',
      cls: 'rte-btn-bold',
      run: () => document.execCommand('bold')
    },
    {
      label: 'U',
      title: '下划线 / 填空线',
      cls: 'rte-btn-underline',
      run: () => document.execCommand('underline')
    },
    {
      label: '高亮',
      title: '荧光高亮',
      run: toggleHighlight
    },
    {
      label: '列表',
      title: '有序步骤列表',
      run: () => document.execCommand('insertOrderedList')
    },
    {
      label: '表格',
      title: '插入 2×3 表格',
      run: () =>
        insertHtmlAtSelection(
          '<div class="md-table-wrap"><table><thead><tr><th>项目</th><th>数量</th><th>结果</th></tr></thead><tbody><tr><td>示例</td><td>1</td><td>—</td></tr></tbody></table></div><p><br></p>'
        )
    },
    {
      label: '竖式块',
      title: '插入等宽竖式演算块',
      run: () =>
        insertHtmlAtSelection('<pre><code>    2 4\n×   1 2\n-------\n    4 8\n  2 4\n-------\n  2 8 8</code></pre><p><br></p>')
    },
    {
      label: '公式',
      title: '插入数学公式（分数/根号/幂次等）',
      run: () => {
        if (!formulaModalHandler) return;
        formulaModalHandler({
          initialLatex: '',
          onConfirm: (latex) => {
            if (!latex) return;
            const span = document.createElement('span');
            renderMathFormulaEl(span, latex);
            insertHtmlAtSelection(` ${span.outerHTML} `);
            for (const fEl of editor.querySelectorAll('.math-formula[data-latex]')) {
              renderMathFormulaEl(fEl, fEl.getAttribute('data-latex'));
            }
          }
        });
      }
    },
    {
      label: '函数图',
      title: '输入表达式生成矢量函数图像',
      run: () => {
        if (!plotModalHandler) return;
        plotModalHandler({
          onConfirm: (svgHtml) => {
            if (!svgHtml) return;
            insertHtmlAtSelection(`<p>${svgHtml}</p><p><br></p>`);
          }
        });
      }
    },
    {
      label: '清格式',
      title: '清除选中格式',
      run: () => document.execCommand('removeFormat')
    }
  ];

  // 双击已有公式块可重新编辑
  editor.addEventListener('dblclick', (e) => {
    const fEl = e.target.closest?.('.math-formula[data-latex]');
    if (!fEl || !formulaModalHandler) return;
    e.preventDefault();
    formulaModalHandler({
      initialLatex: fEl.getAttribute('data-latex') || '',
      onConfirm: (nextLatex) => {
        if (!nextLatex) {
          fEl.remove();
        } else {
          renderMathFormulaEl(fEl, nextLatex);
        }
      }
    });
  });

  const SEP_BEFORE = new Set(['列表', '公式', '清格式']);
  for (const t of tools) {
    if (SEP_BEFORE.has(t.label)) {
      const sep = document.createElement('span');
      sep.className = 'rte-sep';
      sep.setAttribute('aria-hidden', 'true');
      toolbar.appendChild(sep);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rte-btn ${t.cls || ''}`.trim();
    btn.title = t.title;
    btn.textContent = t.label;
    btn.addEventListener('pointerdown', (e) => {
      // 保留选区焦点不丢失
      e.preventDefault();
      editor.focus();
      t.run();
    });
    toolbar.appendChild(btn);
  }

  // 粘贴时自动过滤外部杂乱样式，只保留干净文本/结构
  editor.addEventListener('paste', (e) => {
    const html = e.clipboardData?.getData('text/html');
    const plain = e.clipboardData?.getData('text/plain');
    if (html) {
      e.preventDefault();
      insertHtmlAtSelection(sanitizeRichHtml(html));
    } else if (plain) {
      e.preventDefault();
      const lines = plain.replace(/\r\n/g, '\n').split('\n');
      const safe = lines.map((l) => `<p>${l.replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</p>`).join('');
      insertHtmlAtSelection(safe);
    }
  });

  box.append(toolbar, editor);
  hostEl.replaceChildren(box);

  return {
    setValue(content) {
      renderRichContent(editor, content);
    },
    insertHtml(html) {
      insertHtmlAtSelection(html);
      for (const fEl of editor.querySelectorAll('.math-formula[data-latex]')) {
        renderMathFormulaEl(fEl, fEl.getAttribute('data-latex'));
      }
    },
    getValue() {
      const textOnly = (editor.textContent || '').trim();
      const hasStruct = editor.querySelector('table, pre, ul, ol, hr, img, svg, .math-formula');
      if (!textOnly && !hasStruct) return '';
      return sanitizeRichHtml(editor.innerHTML);
    },
    focus() {
      editor.focus();
    }
  };
}
