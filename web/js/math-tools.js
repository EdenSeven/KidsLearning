// 公式渲染降级 & 安全数学表达式 SVG 函数绘图引擎（零 eval / 零外部依赖）

export function formatLatexFallback(latex) {
  return String(latex || '')
    .replace(/\\begin\{cases\}([\s\S]*?)\\end\{cases\}/g, (_, body) =>
      body.split('\\\\').map((s) => s.trim()).filter(Boolean).join(' ; ')
    )
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\cdot/g, '·')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/\\pi/g, 'π')
    .replace(/\\circ/g, '°')
    .replace(/\^\{?2\}?/g, '²')
    .replace(/\^\{?3\}?/g, '³')
    .replace(/_\{([^{}]+)\}/g, '$1')
    .replace(/[{}]/g, '')
    .trim();
}

function appendInlineMathTokens(parent, raw) {
  const s = String(raw || '')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\cdot/g, '·')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/\\pi/g, 'π')
    .replace(/\\circ/g, '°');

  let i = 0;
  const readBraced = () => {
    while (i < s.length && s[i] === ' ') i++;
    if (s[i] !== '{') {
      const ch = s[i] || '';
      i += 1;
      return ch;
    }
    i += 1;
    let depth = 1;
    let out = '';
    while (i < s.length && depth > 0) {
      if (s[i] === '{') depth += 1;
      else if (s[i] === '}') depth -= 1;
      if (depth > 0) out += s[i];
      i += 1;
    }
    return out;
  };

  let textBuf = '';
  const flushText = () => {
    if (textBuf) {
      parent.appendChild(document.createTextNode(textBuf));
      textBuf = '';
    }
  };

  while (i < s.length) {
    if (s.startsWith('\\frac', i)) {
      flushText();
      i += 5;
      const num = readBraced();
      const den = readBraced();
      const frac = document.createElement('span');
      frac.className = 'mf-frac';
      const numEl = document.createElement('span');
      numEl.className = 'mf-num';
      appendInlineMathTokens(numEl, num);
      const denEl = document.createElement('span');
      denEl.className = 'mf-den';
      appendInlineMathTokens(denEl, den);
      frac.append(numEl, denEl);
      parent.appendChild(frac);
      continue;
    }
    if (s.startsWith('\\sqrt', i)) {
      flushText();
      i += 5;
      const inner = readBraced();
      const wrap = document.createElement('span');
      wrap.className = 'mf-sqrt';
      const sym = document.createElement('span');
      sym.className = 'mf-sqrt-sym';
      sym.textContent = '√';
      const body = document.createElement('span');
      body.className = 'mf-sqrt-body';
      appendInlineMathTokens(body, inner);
      wrap.append(sym, body);
      parent.appendChild(wrap);
      continue;
    }
    if (s[i] === '^') {
      flushText();
      i += 1;
      const supTxt = readBraced();
      const sup = document.createElement('sup');
      appendInlineMathTokens(sup, supTxt);
      parent.appendChild(sup);
      continue;
    }
    if (s[i] === '_') {
      flushText();
      i += 1;
      const subTxt = readBraced();
      const sub = document.createElement('sub');
      appendInlineMathTokens(sub, subTxt);
      parent.appendChild(sub);
      continue;
    }
    if (s[i] === '{' || s[i] === '}') {
      i += 1;
      continue;
    }
    textBuf += s[i++];
  }
  flushText();
}

export function renderMathFormulaEl(el, latex) {
  const src = String(latex || '').trim();
  el.setAttribute('data-latex', src);
  el.setAttribute('contenteditable', 'false');
  el.className = 'math-formula';
  el.replaceChildren();
  if (!src) return;

  if (typeof window !== 'undefined' && window.katex && typeof window.katex.render === 'function') {
    try {
      window.katex.render(src, el, { throwOnError: false, displayMode: false });
      return;
    } catch {}
  }

  const casesMatch = src.match(/^\\begin\{cases\}([\s\S]*?)\\end\{cases\}$/);
  if (casesMatch) {
    const wrap = document.createElement('span');
    wrap.className = 'mf-cases';
    const brace = document.createElement('span');
    brace.className = 'mf-cases-brace';
    brace.textContent = '{';
    const rows = document.createElement('span');
    rows.className = 'mf-cases-rows';
    for (const line of casesMatch[1].split('\\\\')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const row = document.createElement('span');
      row.className = 'mf-cases-row';
      appendInlineMathTokens(row, trimmed);
      rows.appendChild(row);
    }
    wrap.append(brace, rows);
    el.appendChild(wrap);
    return;
  }

  appendInlineMathTokens(el, src);
}

// ==================== 安全数学表达式求值器（Shunting-Yard，无 eval） ====================
function tokenizeExpr(raw) {
  let s = String(raw || '')
    .trim()
    .replace(/^y\s*=\s*/i, '')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-');

  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < s.length && /[0-9.]/.test(s[i])) {
        numStr += s[i++];
      }
      const val = parseFloat(numStr);
      if (Number.isNaN(val)) throw new Error(`无效数字: ${numStr}`);
      tokens.push({ type: 'num', value: val });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let id = '';
      while (i < s.length && /[a-zA-Z]/.test(s[i])) {
        id += s[i++];
      }
      const low = id.toLowerCase();
      if (low === 'x') tokens.push({ type: 'var', value: 'x' });
      else if (low === 'pi') tokens.push({ type: 'num', value: Math.PI });
      else if (low === 'e') tokens.push({ type: 'num', value: Math.E });
      else if (['sin', 'cos', 'tan', 'abs', 'sqrt', 'log', 'ln'].includes(low)) {
        tokens.push({ type: 'fn', value: low });
      } else {
        throw new Error(`不支持的符号: ${id}`);
      }
      continue;
    }
    if ('+-*/^()'.includes(ch)) {
      tokens.push({ type: ch === '(' || ch === ')' ? ch : 'op', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`不支持的字符: ${ch}`);
  }

  // 插入隐式乘法：2x -> 2*x, 2(x+1) -> 2*(x+1), x(x+1) -> x*(x+1), )( -> )*(
  const out = [];
  for (let k = 0; k < tokens.length; k++) {
    const cur = tokens[k];
    const prev = out[out.length - 1];
    if (prev) {
      const prevIsVal = prev.type === 'num' || prev.type === 'var' || prev.type === ')';
      const curStartsVal = cur.type === 'var' || cur.type === 'fn' || cur.type === '(';
      if (prevIsVal && curStartsVal) {
        out.push({ type: 'op', value: '*' });
      }
    }
    // 处理一元负号: 开头或 ( 或 op 后的 '-'
    if (
      cur.type === 'op' &&
      cur.value === '-' &&
      (!prev || prev.type === 'op' || prev.type === '(')
    ) {
      out.push({ type: 'num', value: 0 });
    }
    out.push(cur);
  }
  return out;
}

const PRECEDENCE = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };

export function compileMathExpr(raw) {
  const tokens = tokenizeExpr(raw);
  const output = [];
  const ops = [];

  for (const t of tokens) {
    if (t.type === 'num' || t.type === 'var') {
      output.push(t);
    } else if (t.type === 'fn') {
      ops.push(t);
    } else if (t.type === 'op') {
      while (ops.length > 0) {
        const top = ops[ops.length - 1];
        if (top.type === '(') break;
        if (
          top.type === 'fn' ||
          (top.type === 'op' &&
            (PRECEDENCE[top.value] > PRECEDENCE[t.value] ||
              (PRECEDENCE[top.value] === PRECEDENCE[t.value] && t.value !== '^')))
        ) {
          output.push(ops.pop());
        } else {
          break;
        }
      }
      ops.push(t);
    } else if (t.type === '(') {
      ops.push(t);
    } else if (t.type === ')') {
      while (ops.length > 0 && ops[ops.length - 1].type !== '(') {
        output.push(ops.pop());
      }
      if (ops.length === 0) throw new Error('括号不匹配');
      ops.pop();
      if (ops.length > 0 && ops[ops.length - 1].type === 'fn') {
        output.push(ops.pop());
      }
    }
  }
  while (ops.length > 0) {
    const top = ops.pop();
    if (top.type === '(') throw new Error('括号不匹配');
    output.push(top);
  }

  return (x) => {
    const stack = [];
    for (const t of output) {
      if (t.type === 'num') stack.push(t.value);
      else if (t.type === 'var') stack.push(x);
      else if (t.type === 'op') {
        const b = stack.pop();
        const a = stack.pop();
        if (a === undefined || b === undefined) return NaN;
        if (t.value === '+') stack.push(a + b);
        else if (t.value === '-') stack.push(a - b);
        else if (t.value === '*') stack.push(a * b);
        else if (t.value === '/') stack.push(b === 0 ? NaN : a / b);
        else if (t.value === '^') stack.push(Math.pow(a, b));
      } else if (t.type === 'fn') {
        const a = stack.pop();
        if (a === undefined) return NaN;
        if (t.value === 'sin') stack.push(Math.sin(a));
        else if (t.value === 'cos') stack.push(Math.cos(a));
        else if (t.value === 'tan') stack.push(Math.tan(a));
        else if (t.value === 'abs') stack.push(Math.abs(a));
        else if (t.value === 'sqrt') stack.push(a < 0 ? NaN : Math.sqrt(a));
        else if (t.value === 'log') stack.push(a <= 0 ? NaN : Math.log10(a));
        else if (t.value === 'ln') stack.push(a <= 0 ? NaN : Math.log(a));
      }
    }
    return stack.length === 1 ? stack[0] : NaN;
  };
}

export function generateFunctionPlotSvg({ expr, xMin = -6, xMax = 6, yMin = -6, yMax = 6 }) {
  const fn = compileMathExpr(expr);
  const W = 320;
  const H = 220;
  const PAD = 24;
  const plotW = W - PAD * 2;
  const plotH = H - PAD * 2;

  const toSvgX = (x) => PAD + ((x - xMin) / (xMax - xMin)) * plotW;
  const toSvgY = (y) => PAD + ((yMax - y) / (yMax - yMin)) * plotH;

  const gridLines = [];
  const xStep = (xMax - xMin) <= 16 ? 1 : 2;
  const yStep = (yMax - yMin) <= 16 ? 1 : 2;

  for (let gx = Math.ceil(xMin); gx <= Math.floor(xMax); gx += xStep) {
    const sx = toSvgX(gx).toFixed(1);
    gridLines.push(`<line x1="${sx}" y1="${PAD}" x2="${sx}" y2="${H - PAD}" stroke="#CBD5E1" stroke-width="0.6" stroke-dasharray="2,2" />`);
    if (gx !== 0 && gx % (xStep * 2) === 0) {
      const axisY = yMin <= 0 && yMax >= 0 ? toSvgY(0) + 12 : H - PAD + 12;
      gridLines.push(`<text x="${sx}" y="${axisY.toFixed(1)}" font-size="9" fill="#64748B" text-anchor="middle">${gx}</text>`);
    }
  }
  for (let gy = Math.ceil(yMin); gy <= Math.floor(yMax); gy += yStep) {
    const sy = toSvgY(gy).toFixed(1);
    gridLines.push(`<line x1="${PAD}" y1="${sy}" x2="${W - PAD}" y2="${sy}" stroke="#CBD5E1" stroke-width="0.6" stroke-dasharray="2,2" />`);
    if (gy !== 0 && gy % (yStep * 2) === 0) {
      const axisX = xMin <= 0 && xMax >= 0 ? toSvgX(0) - 6 : PAD - 4;
      gridLines.push(`<text x="${axisX.toFixed(1)}" y="${(parseFloat(sy) + 3).toFixed(1)}" font-size="9" fill="#64748B" text-anchor="end">${gy}</text>`);
    }
  }

  const axes = [];
  const x0 = toSvgX(Math.max(xMin, Math.min(xMax, 0))).toFixed(1);
  const y0 = toSvgY(Math.max(yMin, Math.min(yMax, 0))).toFixed(1);
  if (yMin <= 0 && yMax >= 0) {
    axes.push(`<line x1="${PAD - 4}" y1="${y0}" x2="${W - PAD + 8}" y2="${y0}" stroke="#334155" stroke-width="1.2" />`);
    axes.push(`<text x="${W - PAD + 11}" y="${(parseFloat(y0) + 3).toFixed(1)}" font-size="10" fill="#334155">x</text>`);
  }
  if (xMin <= 0 && xMax >= 0) {
    axes.push(`<line x1="${x0}" y1="${H - PAD + 4}" x2="${x0}" y2="${PAD - 8}" stroke="#334155" stroke-width="1.2" />`);
    axes.push(`<text x="${(parseFloat(x0) + 5).toFixed(1)}" y="${PAD - 6}" font-size="10" fill="#334155">y</text>`);
  }
  if (xMin <= 0 && xMax >= 0 && yMin <= 0 && yMax >= 0) {
    axes.push(`<text x="${(parseFloat(x0) - 5).toFixed(1)}" y="${(parseFloat(y0) + 11).toFixed(1)}" font-size="9" fill="#64748B" text-anchor="end">O</text>`);
  }

  // 采样曲线（自动断开渐近线/超界跳变）
  const samples = 240;
  const paths = [];
  let currentD = '';
  let prevY = null;
  const ySpan = yMax - yMin;

  for (let i = 0; i <= samples; i++) {
    const x = xMin + (i / samples) * (xMax - xMin);
    const y = fn(x);
    if (!Number.isFinite(y) || y < yMin - ySpan * 0.5 || y > yMax + ySpan * 0.5) {
      if (currentD) {
        paths.push(`<path d="${currentD}" fill="none" stroke="#007AFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />`);
        currentD = '';
      }
      prevY = null;
      continue;
    }
    if (prevY !== null && Math.abs(y - prevY) > ySpan * 0.65) {
      if (currentD) {
        paths.push(`<path d="${currentD}" fill="none" stroke="#007AFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />`);
        currentD = '';
      }
    }
    const sx = toSvgX(x).toFixed(1);
    const sy = toSvgY(Math.max(yMin - 0.5, Math.min(yMax + 0.5, y))).toFixed(1);
    currentD += currentD ? ` L${sx},${sy}` : `M${sx},${sy}`;
    prevY = y;
  }
  if (currentD) {
    paths.push(`<path d="${currentD}" fill="none" stroke="#007AFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />`);
  }

  const label = String(expr || '').trim().replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<svg class="math-plot-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="函数图像 ${label}"><rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="#FFFFFF" stroke="#E2E8F0" />${gridLines.join('')}${axes.join('')}${paths.join('')}<text x="${W - PAD}" y="${PAD - 6}" font-size="10" fill="#007AFF" text-anchor="end">y = ${label.replace(/^y\s*=\s*/i, '')}</text></svg>`;
}
