// 江苏省（苏教版）科学模拟试卷引擎与视图模块（仅 Web 端）

import {
  SCIENCE_CURRICULUM,
  SCIENCE_QUESTIONS,
  SCIENCE_GRADE_LABELS,
  resolveScienceGrade
} from './science-data.js';

const HISTORY_STORAGE_KEY = 'kids_science_history_v1';
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

const MODE_LABELS = {
  unit_order: '按单元复习顺序',
  random: '随机出题',
  comprehensive: '综合出题',
  retry: '错题重练'
};

const TYPE_LABELS = {
  both: '选择 + 填空',
  choice: '仅选择题',
  blank: '仅填空题'
};

const state = {
  activeSubtab: 'exam', // 'exam' | 'keypoints' | 'history'
  selectedGrade: '4上',
  manualGradeOverride: null,
  mode: 'unit_order',
  unitId: 'all',
  typeFilter: 'both',
  count: 15,
  currentPaper: null,
  userAnswers: {},
  gradeResult: null,
  expandedUnits: new Set(),
  lastChildSig: null
};

let getActiveChildCallback = () => null;

// ==================== 工具与纯算法（便于自动化校验） ====================

function shuffleArray(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function normalizeBlankAnswer(raw) {
  let s = String(raw ?? '');
  // 全角 ASCII（字母、数字、常用符号）转半角
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  s = s.replace(/\u3000/g, ' ');
  s = s.replace(/\s+/g, '');
  s = s.toLowerCase();
  s = s.replace(/^[。，、；：.,;:！!？?（）()]+|[。，、；：.,;:！!？?（）()]+$/g, '');
  return s;
}

function getUnitList(grade) {
  return SCIENCE_CURRICULUM[grade] || SCIENCE_CURRICULUM['4上'];
}

function getUnitMap(grade) {
  const map = new Map();
  for (const u of getUnitList(grade)) {
    map.set(u.id, u);
  }
  return map;
}

function pickBalancedByUnits(pool, targetCount) {
  if (targetCount <= 0 || pool.length === 0) return [];
  if (targetCount >= pool.length) return shuffleArray(pool);

  const byUnit = new Map();
  for (const q of pool) {
    if (!byUnit.has(q.unitId)) byUnit.set(q.unitId, []);
    byUnit.get(q.unitId).push(q);
  }

  const unitBuckets = [...byUnit.entries()]
    .sort((a, b) => (a[1][0]?.unitOrder || 0) - (b[1][0]?.unitOrder || 0))
    .map(([, items]) => shuffleArray(items));

  const picked = [];
  let round = 0;
  while (picked.length < targetCount) {
    let addedInRound = false;
    const roundOrder = shuffleArray(unitBuckets.map((_, idx) => idx));
    for (const idx of roundOrder) {
      if (picked.length >= targetCount) break;
      const bucket = unitBuckets[idx];
      if (round < bucket.length) {
        picked.push(bucket[round]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }
  return picked;
}

export function generateSciencePaper({
  grade = '4上',
  mode = 'unit_order',
  unitId = 'all',
  typeFilter = 'both',
  count = 15,
  questionIds = null
} = {}) {
  const safeGrade = grade === '3上' ? '3上' : '4上';
  const units = getUnitList(safeGrade);
  const unitMap = getUnitMap(safeGrade);
  const gradeLabel = safeGrade === '3上' ? '三上' : '四上';

  if (Array.isArray(questionIds) && questionIds.length > 0) {
    const idSet = new Set(questionIds);
    const matched = SCIENCE_QUESTIONS
      .filter((q) => idSet.has(q.id))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'choice' ? -1 : 1;
        return a.unitOrder - b.unitOrder;
      });
    return {
      id: `sci_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      grade: safeGrade,
      mode: 'retry',
      unitId: 'all',
      typeFilter: 'both',
      title: `苏教版科学${gradeLabel} · 错题重练卷（${matched.length}题）`,
      questions: matched
    };
  }

  const gradeQuestions = SCIENCE_QUESTIONS.filter((q) => q.grade === safeGrade);
  const typeFiltered = typeFilter === 'both'
    ? gradeQuestions
    : gradeQuestions.filter((q) => q.type === typeFilter);

  const isAllCount = count === 'all' || String(count) === 'all';
  const numericCount = isAllCount ? Infinity : Math.max(1, Number(count) || 15);

  let selected = [];
  let title = '';

  if (mode === 'comprehensive') {
    const targetTotal = isAllCount ? typeFiltered.length : Math.min(numericCount, typeFiltered.length);
    const specialIds = new Set(units.filter((u) => u.isSpecial).map((u) => u.id));
    const choicePool = typeFiltered.filter((q) => q.type === 'choice');
    const blankPool = typeFiltered.filter((q) => q.type === 'blank');

    const pickSectionWithSpecialCap = (pool, target, maxSpecial) => {
      if (target <= 0 || pool.length === 0) return [];
      const mainPool = pool.filter((q) => !specialIds.has(q.unitId));
      const specialPool = pool.filter((q) => specialIds.has(q.unitId));
      const spTarget = Math.min(maxSpecial, specialPool.length, target);
      const mainTarget = Math.min(mainPool.length, target - spTarget);
      const pickedMain = pickBalancedByUnits(mainPool, mainTarget);
      const pickedSp = shuffleArray(specialPool).slice(0, spTarget);
      const shortfall = target - (pickedMain.length + pickedSp.length);
      const extraSp = shortfall > 0
        ? shuffleArray(specialPool.filter((q) => !pickedSp.includes(q))).slice(0, shortfall)
        : [];
      return shuffleArray([...pickedMain, ...pickedSp, ...extraSp]);
    };

    if (isAllCount) {
      selected = [...shuffleArray(choicePool), ...shuffleArray(blankPool)];
    } else if (typeFilter === 'both') {
      let targetChoice = Math.min(choicePool.length, Math.round(targetTotal * 0.6));
      let targetBlank = Math.min(blankPool.length, targetTotal - targetChoice);
      if (targetChoice + targetBlank < targetTotal) {
        const deficit = targetTotal - (targetChoice + targetBlank);
        if (choicePool.length > targetChoice) {
          targetChoice = Math.min(choicePool.length, targetChoice + deficit);
        } else {
          targetBlank = Math.min(blankPool.length, targetBlank + deficit);
        }
      }
      const spChoiceCap = targetTotal <= 15 ? 1 : (targetTotal <= 30 ? 1 : Infinity);
      const spBlankCap = targetTotal <= 15 ? 0 : (targetTotal <= 30 ? 1 : Infinity);
      const pickedChoices = pickSectionWithSpecialCap(choicePool, targetChoice, spChoiceCap);
      const pickedBlanks = pickSectionWithSpecialCap(blankPool, targetBlank, spBlankCap);
      selected = [...pickedChoices, ...pickedBlanks];
    } else if (typeFilter === 'choice') {
      const spCap = targetTotal <= 15 ? 1 : (targetTotal <= 30 ? 2 : Infinity);
      selected = pickSectionWithSpecialCap(choicePool, targetTotal, spCap);
    } else {
      const spCap = targetTotal <= 15 ? 1 : (targetTotal <= 30 ? 2 : Infinity);
      selected = pickSectionWithSpecialCap(blankPool, targetTotal, spCap);
    }
    title = `苏教版科学${gradeLabel} · 综合模拟卷（${selected.length}题）`;
  } else if (mode === 'random') {
    const pool = unitId && unitId !== 'all'
      ? typeFiltered.filter((q) => q.unitId === unitId)
      : typeFiltered;
    selected = shuffleArray(pool).slice(0, Math.min(numericCount, pool.length));
    const scopeName = unitId !== 'all' && unitMap.has(unitId)
      ? unitMap.get(unitId).shortTitle
      : '全册';
    title = `苏教版科学${gradeLabel} · ${scopeName}随机抽测（${selected.length}题）`;
  } else {
    // unit_order：按单元复习顺序
    const pool = unitId && unitId !== 'all'
      ? typeFiltered.filter((q) => q.unitId === unitId)
      : typeFiltered;
    const indexMap = new Map(SCIENCE_QUESTIONS.map((q, i) => [q.id, i]));
    const ordered = pool.slice().sort((a, b) => {
      if (a.unitOrder !== b.unitOrder) return a.unitOrder - b.unitOrder;
      if (a.type !== b.type) return a.type === 'choice' ? -1 : 1;
      return (indexMap.get(a.id) || 0) - (indexMap.get(b.id) || 0);
    });
    selected = ordered.slice(0, Math.min(numericCount, ordered.length));
    const unitObj = unitId !== 'all' ? unitMap.get(unitId) : null;
    title = unitObj
      ? `苏教版科学${gradeLabel} · ${unitObj.title}（${selected.length}题）`
      : `苏教版科学${gradeLabel} · 按单元复习卷（${selected.length}题）`;
  }

  return {
    id: `sci_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    grade: safeGrade,
    mode,
    unitId: mode === 'comprehensive' ? 'all' : unitId,
    typeFilter,
    title,
    questions: selected,
    unitCount: units.length
  };
}

export function gradeSciencePaper(paper, userAnswers = {}) {
  const questions = Array.isArray(paper?.questions) ? paper.questions : [];
  const total = questions.length;
  const answers = userAnswers || {};
  const unitMap = getUnitMap(paper?.grade || '4上');

  let correctCount = 0;
  const wrongIds = [];
  const details = [];
  const unitStatsMap = new Map();

  for (const q of questions) {
    const rawUser = String(answers[q.id] ?? '');
    let isCorrect = false;
    if (q.type === 'choice') {
      isCorrect = rawUser.trim().toUpperCase() === String(q.answer || '').trim().toUpperCase();
    } else {
      const normUser = normalizeBlankAnswer(rawUser);
      const candidates = [q.answer, ...(Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [])]
        .map(normalizeBlankAnswer)
        .filter(Boolean);
      isCorrect = Boolean(normUser) && candidates.includes(normUser);
    }

    if (isCorrect) {
      correctCount += 1;
    } else {
      wrongIds.push(q.id);
    }

    details.push({
      questionId: q.id,
      userAnswer: rawUser.trim(),
      isCorrect,
      correctAnswer: q.answer
    });

    if (!unitStatsMap.has(q.unitId)) {
      const u = unitMap.get(q.unitId);
      unitStatsMap.set(q.unitId, {
        unitId: q.unitId,
        unitOrder: q.unitOrder,
        shortTitle: u?.shortTitle || `第${q.unitOrder}单元`,
        title: u?.title || `第${q.unitOrder}单元`,
        correct: 0,
        total: 0
      });
    }
    const stat = unitStatsMap.get(q.unitId);
    stat.total += 1;
    if (isCorrect) stat.correct += 1;
  }

  const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;
  const unitStats = [...unitStatsMap.values()].sort((a, b) => a.unitOrder - b.unitOrder);

  return {
    total,
    correctCount,
    score: accuracy,
    accuracy,
    wrongIds,
    unitStats,
    details
  };
}

// ==================== 历史记录持久化（localStorage） ====================

function loadAllHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAllHistory(obj) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // 忽略存储配额限制
  }
}

function getChildKey(child) {
  return child?._id || '__default__';
}

function getChildHistory(child) {
  const all = loadAllHistory();
  const list = all[getChildKey(child)];
  return Array.isArray(list) ? list : [];
}

function appendChildHistory(child, entry) {
  const key = getChildKey(child);
  const all = loadAllHistory();
  const prev = Array.isArray(all[key]) ? all[key] : [];
  all[key] = [entry, ...prev].slice(0, 30);
  saveAllHistory(all);
}

function clearChildHistory(child) {
  const key = getChildKey(child);
  const all = loadAllHistory();
  delete all[key];
  saveAllHistory(all);
}

// ==================== DOM 辅助函数 ====================

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatDateTime(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function countAnswered() {
  if (!state.currentPaper) return 0;
  return state.currentPaper.questions.filter((q) => {
    const v = state.userAnswers[q.id];
    return v !== undefined && String(v).trim() !== '';
  }).length;
}

function updateProgressBadge() {
  const badge = document.getElementById('science-progress-badge');
  if (!badge || !state.currentPaper) return;
  const total = state.currentPaper.questions.length;
  const answered = countAnswered();
  badge.textContent = `已答 ${answered} / ${total}`;
}

// ==================== 打印试卷（挂载到 #print-mount） ====================

function printSciencePaper(paper, activeChild, includeAnswers = false) {
  const mount = document.getElementById('print-mount');
  if (!mount || !paper) return;

  const sheet = el('div', 'a4-sheet science-print-sheet');

  const header = el('div', 'science-print-header');
  header.appendChild(el('h1', 'science-print-title', paper.title));
  const meta = el('div', 'science-print-meta');
  const childLabel = activeChild?.name || '________';
  const gradeLabel = SCIENCE_GRADE_LABELS[paper.grade] || paper.grade;
  const today = new Date();
  const dateStr = `${today.getFullYear()}年${today.getMonth() + 1}月${today.getDate()}日`;
  meta.append(
    el('span', '', `姓名：${childLabel}`),
    el('span', '', `教材：${gradeLabel}`),
    el('span', '', `日期：${dateStr}`),
    el('span', '', '得分：________ / 100')
  );
  header.appendChild(meta);
  sheet.appendChild(header);

  const choices = paper.questions.filter((q) => q.type === 'choice');
  const blanks = paper.questions.filter((q) => q.type === 'blank');
  let globalIdx = 1;

  if (choices.length > 0) {
    sheet.appendChild(el('h2', 'science-print-section-title', `一、选择题（共 ${choices.length} 题）`));
    const list = el('div', 'science-print-list');
    for (const q of choices) {
      const item = el('div', 'science-print-item');
      item.appendChild(el('div', 'science-print-stem', `${globalIdx}. ${q.stem}`));
      const opts = el('div', 'science-print-options');
      q.options.forEach((optText, idx) => {
        opts.appendChild(el('div', 'science-print-opt', `${OPTION_LETTERS[idx]}. ${optText}`));
      });
      item.appendChild(opts);
      list.appendChild(item);
      globalIdx += 1;
    }
    sheet.appendChild(list);
  }

  if (blanks.length > 0) {
    const sectionPrefix = choices.length > 0 ? '二' : '一';
    sheet.appendChild(el('h2', 'science-print-section-title', `${sectionPrefix}、填空题（共 ${blanks.length} 题）`));
    const list = el('div', 'science-print-list');
    for (const q of blanks) {
      const item = el('div', 'science-print-item');
      const stemText = q.stem.replace(/_{2,}/g, '____________');
      item.appendChild(el('div', 'science-print-stem', `${globalIdx}. ${stemText}`));
      list.appendChild(item);
      globalIdx += 1;
    }
    sheet.appendChild(list);
  }

  const nodes = [sheet];

  if (includeAnswers) {
    const ansSheet = el('div', 'a4-sheet science-print-sheet science-print-answer-sheet');
    ansSheet.appendChild(el('h2', 'science-print-title', `${paper.title} · 参考答案与解析`));
    const ansList = el('div', 'science-print-ans-list');
    let ansIdx = 1;
    const orderedForAns = [...choices, ...blanks];
    for (const q of orderedForAns) {
      const row = el('div', 'science-print-ans-item');
      const ansDisplay = q.type === 'choice'
        ? `${q.answer}（${q.options[OPTION_LETTERS.indexOf(q.answer)] || ''}）`
        : q.answer;
      const head = el('div', 'science-print-ans-head');
      head.append(
        el('strong', '', `${ansIdx}. 答案：${ansDisplay}`),
        el('span', 'science-print-kp', `考点：${q.kp}`)
      );
      row.append(head, el('div', 'science-print-ans-exp', `解析：${q.explanation}`));
      ansList.appendChild(row);
      ansIdx += 1;
    }
    ansSheet.appendChild(ansList);
    nodes.push(ansSheet);
  }

  mount.replaceChildren(...nodes);
  window.print();
}

// ==================== 对外生命周期接口 ====================

export function initScienceModule(getActiveChildFn) {
  if (typeof getActiveChildFn === 'function') {
    getActiveChildCallback = getActiveChildFn;
  }
}

function getChildSig(child) {
  const id = child?._id || '';
  const grade = String(child?.current_grade || child?.grade || '').trim();
  const sem = String(child?.current_semester || child?.semester || '').trim();
  return `${id}|${grade}|${sem}`;
}

export function resetScienceStateForChild(activeChild) {
  const resolved = resolveScienceGrade(activeChild);
  state.lastChildSig = getChildSig(activeChild);
  state.manualGradeOverride = null;
  state.selectedGrade = resolved.grade;
  state.unitId = 'all';
  state.currentPaper = null;
  state.userAnswers = {};
  state.gradeResult = null;
  const firstUnit = getUnitList(resolved.grade)[0];
  state.expandedUnits = firstUnit ? new Set([firstUnit.id]) : new Set();
}

function getEffectiveChild(activeChild) {
  return activeChild || getActiveChildCallback() || null;
}

function rerender() {
  renderSciencePage(getActiveChildCallback());
}

function launchPaper(options) {
  state.currentPaper = generateSciencePaper({
    grade: state.selectedGrade,
    mode: options.mode ?? state.mode,
    unitId: options.unitId ?? state.unitId,
    typeFilter: options.typeFilter ?? state.typeFilter,
    count: options.count ?? state.count,
    questionIds: options.questionIds || null
  });
  state.userAnswers = {};
  state.gradeResult = null;
  state.activeSubtab = 'exam';
  rerender();
}

// ==================== 子视图渲染 ====================

function renderExamSubtab(activeChild) {
  const wrap = el('div', 'science-exam-wrap');
  const units = getUnitList(state.selectedGrade);
  const unitMap = getUnitMap(state.selectedGrade);
  const isComprehensive = state.mode === 'comprehensive';

  // 1. 组卷配置卡
  const configCard = el('div', 'card science-config-card');
  const configHead = el('div', 'science-config-head');
  configHead.appendChild(el('h2', 'science-section-title', '组卷设置'));
  configHead.appendChild(el('span', 'science-config-hint', isComprehensive ? '综合出题均衡覆盖全册各单元（含专项学习），先选择题后填空题' : '可按单元顺序复习、随机抽测或切换题型与题量'));
  configCard.appendChild(configHead);

  const configGrid = el('div', 'science-config-grid');

  // 模式
  const modeGroup = el('div', 'science-field');
  modeGroup.appendChild(el('span', 'science-field-label', '出题模式'));
  const modePills = el('div', 'science-pill-group');
  [
    { id: 'unit_order', label: '按单元复习顺序' },
    { id: 'random', label: '随机出题' },
    { id: 'comprehensive', label: '综合出题' }
  ].forEach((m) => {
    const btn = el('button', `science-pill-btn${state.mode === m.id ? ' is-active' : ''}`, m.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      state.mode = m.id;
      if (m.id === 'comprehensive') {
        state.unitId = 'all';
        if (state.count === 15) state.count = 20;
      }
      rerender();
    });
    modePills.appendChild(btn);
  });
  modeGroup.appendChild(modePills);

  // 单元选择
  const unitField = el('label', 'science-field');
  unitField.appendChild(el('span', 'science-field-label', '单元范围'));
  const unitSel = el('select', 'select-input');
  unitSel.id = 'science-unit-select';
  const allOpt = el('option', '', isComprehensive ? '全册各单元均衡覆盖' : '全部单元（含专项学习）');
  allOpt.value = 'all';
  if (state.unitId === 'all' || isComprehensive) allOpt.selected = true;
  unitSel.appendChild(allOpt);
  if (!isComprehensive) {
    units.forEach((u) => {
      const opt = el('option', '', u.title);
      opt.value = u.id;
      if (state.unitId === u.id) opt.selected = true;
      unitSel.appendChild(opt);
    });
  }
  unitSel.disabled = isComprehensive;
  unitSel.addEventListener('change', (e) => {
    state.unitId = e.target.value;
    rerender();
  });
  unitField.appendChild(unitSel);

  // 题型选择
  const typeField = el('label', 'science-field');
  typeField.appendChild(el('span', 'science-field-label', '题型'));
  const typeSel = el('select', 'select-input');
  typeSel.id = 'science-type-select';
  [
    { v: 'both', t: '选择 + 填空' },
    { v: 'choice', t: '仅选择题' },
    { v: 'blank', t: '仅填空题' }
  ].forEach((it) => {
    const opt = el('option', '', it.t);
    opt.value = it.v;
    if (state.typeFilter === it.v) opt.selected = true;
    typeSel.appendChild(opt);
  });
  typeSel.addEventListener('change', (e) => {
    state.typeFilter = e.target.value;
  });
  typeField.appendChild(typeSel);

  // 题量选择
  const countField = el('label', 'science-field');
  countField.appendChild(el('span', 'science-field-label', '题量'));
  const countSel = el('select', 'select-input');
  countSel.id = 'science-count-select';
  [
    { v: '10', t: '10 题' },
    { v: '15', t: '15 题' },
    { v: '20', t: '20 题' },
    { v: '30', t: '30 题' },
    { v: 'all', t: '全部题目' }
  ].forEach((it) => {
    const opt = el('option', '', it.t);
    opt.value = it.v;
    if (String(state.count) === it.v) opt.selected = true;
    countSel.appendChild(opt);
  });
  countSel.addEventListener('change', (e) => {
    state.count = e.target.value === 'all' ? 'all' : Number(e.target.value);
  });
  countField.appendChild(countSel);

  configGrid.append(modeGroup, unitField, typeField, countField);
  configCard.appendChild(configGrid);

  const configActions = el('div', 'science-config-actions');
  const genBtn = el('button', 'btn btn-primary', '生成模拟试卷');
  genBtn.type = 'button';
  genBtn.id = 'btn-science-generate';
  genBtn.addEventListener('click', () => {
    launchPaper({
      mode: state.mode,
      unitId: isComprehensive ? 'all' : state.unitId,
      typeFilter: state.typeFilter,
      count: state.count
    });
  });
  configActions.appendChild(genBtn);
  configCard.appendChild(configActions);
  wrap.appendChild(configCard);

  // 2. 试卷区域
  if (!state.currentPaper) {
    const emptyCard = el('div', 'card science-empty-card');
    emptyCard.appendChild(el('h3', 'science-empty-title', `准备好了吗？开始 ${SCIENCE_GRADE_LABELS[state.selectedGrade]} 科学练习`));
    emptyCard.appendChild(el('p', 'science-empty-desc', '无需联网、无需配置 AI，内置苏教版全册高频考点选择题与填空题，自动判分并支持打印。'));
    const quickRow = el('div', 'science-quick-row');
    const q1 = el('button', 'btn btn-secondary', '按单元顺序复习');
    q1.type = 'button';
    q1.addEventListener('click', () => {
      state.mode = 'unit_order';
      state.unitId = 'all';
      state.typeFilter = 'both';
      state.count = 15;
      launchPaper({});
    });
    const q2 = el('button', 'btn btn-secondary', '随机抽测 15 题');
    q2.type = 'button';
    q2.addEventListener('click', () => {
      state.mode = 'random';
      state.unitId = 'all';
      state.typeFilter = 'both';
      state.count = 15;
      launchPaper({});
    });
    const q3 = el('button', 'btn btn-primary', '综合模拟卷 20 题');
    q3.type = 'button';
    q3.addEventListener('click', () => {
      state.mode = 'comprehensive';
      state.unitId = 'all';
      state.typeFilter = 'both';
      state.count = 20;
      launchPaper({});
    });
    quickRow.append(q1, q2, q3);
    emptyCard.appendChild(quickRow);
    wrap.appendChild(emptyCard);
    return wrap;
  }

  const paper = state.currentPaper;
  const paperCard = el('div', 'card science-paper-card');

  // 试卷顶栏
  const paperBar = el('div', 'science-paper-bar');
  const paperTitleWrap = el('div', 'science-paper-title-wrap');
  paperTitleWrap.appendChild(el('h3', 'science-paper-title', paper.title));
  const progressBadge = el('span', 'science-progress-badge', `已答 ${countAnswered()} / ${paper.questions.length}`);
  progressBadge.id = 'science-progress-badge';
  paperTitleWrap.appendChild(progressBadge);
  paperBar.appendChild(paperTitleWrap);

  const paperActions = el('div', 'science-paper-actions');
  const submitBtn = el('button', 'btn btn-primary btn-sm', state.gradeResult ? '重新批改' : '提交批改');
  submitBtn.type = 'button';
  submitBtn.id = 'btn-science-submit';
  submitBtn.addEventListener('click', () => {
    const result = gradeSciencePaper(paper, state.userAnswers);
    state.gradeResult = result;
    appendChildHistory(activeChild, {
      id: `hist_${Date.now()}`,
      ts: Date.now(),
      grade: paper.grade,
      mode: paper.mode,
      title: paper.title,
      total: result.total,
      correctCount: result.correctCount,
      score: result.score,
      wrongIds: result.wrongIds
    });
    rerender();
  });

  const regenBtn = el('button', 'btn btn-secondary btn-sm', '换一套卷');
  regenBtn.type = 'button';
  regenBtn.addEventListener('click', () => {
    launchPaper({
      mode: paper.mode === 'retry' ? state.mode : paper.mode,
      unitId: paper.unitId,
      typeFilter: paper.typeFilter,
      count: paper.mode === 'retry' ? paper.questions.length : state.count
    });
  });

  const resetBtn = el('button', 'btn btn-ghost btn-sm', '清空重做');
  resetBtn.type = 'button';
  resetBtn.addEventListener('click', () => {
    state.userAnswers = {};
    state.gradeResult = null;
    rerender();
  });

  const printBtn = el('button', 'btn btn-secondary btn-sm', '打印试卷');
  printBtn.type = 'button';
  printBtn.addEventListener('click', () => printSciencePaper(paper, activeChild, false));

  const printAnsBtn = el('button', 'btn btn-secondary btn-sm', '打印含答案');
  printAnsBtn.type = 'button';
  printAnsBtn.addEventListener('click', () => printSciencePaper(paper, activeChild, true));

  paperActions.append(submitBtn, regenBtn, resetBtn, printBtn, printAnsBtn);
  paperBar.appendChild(paperActions);
  paperCard.appendChild(paperBar);

  // 批改结果横幅
  const detailById = new Map();
  if (state.gradeResult) {
    state.gradeResult.details.forEach((d) => detailById.set(d.questionId, d));
    const r = state.gradeResult;
    const toneClass = r.score >= 90 ? 'is-great' : r.score >= 70 ? 'is-good' : 'is-warn';
    const banner = el('div', `science-result-banner ${toneClass}`);
    const bannerMain = el('div', 'science-result-main');
    const scoreBox = el('div', 'science-result-score', `${r.score}`);
    scoreBox.appendChild(el('span', 'science-result-unit', '分'));
    const summaryText = el('div', 'science-result-text');
    summaryText.appendChild(el('strong', '', `答对 ${r.correctCount} / ${r.total} 题（正确率 ${r.accuracy}%）`));
    const pillRow = el('div', 'science-unit-stat-row');
    r.unitStats.forEach((st) => {
      const ok = st.correct === st.total;
      const chip = el('span', `science-unit-stat-pill${ok ? ' is-all-ok' : ''}`, `${st.shortTitle} ${st.correct}/${st.total}`);
      pillRow.appendChild(chip);
    });
    summaryText.appendChild(pillRow);
    bannerMain.append(scoreBox, summaryText);
    banner.appendChild(bannerMain);

    if (r.wrongIds.length > 0) {
      const retryBtn = el('button', 'btn btn-primary btn-sm', `一键重练错题（${r.wrongIds.length}）`);
      retryBtn.type = 'button';
      retryBtn.id = 'btn-science-retry-wrong';
      retryBtn.addEventListener('click', () => {
        launchPaper({ questionIds: r.wrongIds });
      });
      banner.appendChild(retryBtn);
    }
    paperCard.appendChild(banner);
  }

  // 题目列表
  const listEl = el('div', 'science-question-list');
  const showUnitHeaders = paper.mode === 'unit_order' && paper.unitId === 'all';
  const showTypeHeaders = !showUnitHeaders && paper.mode !== 'random' && paper.typeFilter === 'both';
  let lastUnitId = null;
  let lastType = null;
  const blankInputs = [];

  paper.questions.forEach((q, idx) => {
    if (showUnitHeaders && q.unitId !== lastUnitId) {
      lastUnitId = q.unitId;
      const u = unitMap.get(q.unitId);
      listEl.appendChild(el('div', 'science-group-header', u ? u.title : `第 ${q.unitOrder} 单元`));
    } else if (showTypeHeaders && q.type !== lastType) {
      lastType = q.type;
      const label = q.type === 'choice' ? '一、选择题' : (paper.questions.some((it) => it.type === 'choice') ? '二、填空题' : '一、填空题');
      listEl.appendChild(el('div', 'science-group-header', label));
    }

    const detail = detailById.get(q.id);
    const cardCls = ['science-q-card'];
    if (detail) cardCls.push(detail.isCorrect ? 'is-correct' : 'is-wrong');
    const qCard = el('div', cardCls.join(' '));

    const qHead = el('div', 'science-q-head');
    const qMeta = el('div', 'science-q-meta');
    qMeta.append(
      el('span', 'science-q-num', `第 ${idx + 1} 题`),
      el('span', 'science-q-type', q.type === 'choice' ? '选择题' : '填空题'),
      el('span', 'science-q-kp', q.kp)
    );
    qHead.appendChild(qMeta);
    if (detail) {
      qHead.appendChild(el('span', `science-q-verdict ${detail.isCorrect ? 'is-ok' : 'is-err'}`, detail.isCorrect ? '✓ 正确' : '✗ 有误'));
    }
    qCard.appendChild(qHead);

    qCard.appendChild(el('div', 'science-q-stem', q.stem));

    if (q.type === 'choice') {
      const optsWrap = el('div', 'science-options-grid');
      const optButtons = [];
      q.options.forEach((optText, oi) => {
        const letter = OPTION_LETTERS[oi];
        const btn = el('button', 'science-opt-btn');
        btn.type = 'button';
        btn.dataset.letter = letter;
        const selected = String(state.userAnswers[q.id] || '').toUpperCase() === letter;
        if (selected) btn.classList.add('is-selected');
        if (detail) {
          if (letter === q.answer) btn.classList.add('is-answer');
          else if (selected && !detail.isCorrect) btn.classList.add('is-wrong-pick');
        }
        btn.append(
          el('span', 'science-opt-letter', letter),
          el('span', 'science-opt-text', optText)
        );
        btn.addEventListener('click', () => {
          state.userAnswers[q.id] = letter;
          optButtons.forEach((b) => {
            const isSel = b.dataset.letter === letter;
            b.classList.toggle('is-selected', isSel);
          });
          updateProgressBadge();
        });
        optButtons.push(btn);
        optsWrap.appendChild(btn);
      });
      qCard.appendChild(optsWrap);
    } else {
      const blankWrap = el('div', 'science-blank-wrap');
      const input = el('input', 'text-input science-blank-input');
      input.type = 'text';
      input.placeholder = '请输入填空答案（按回车跳转下一空）';
      input.value = state.userAnswers[q.id] || '';
      input.dataset.qid = q.id;
      input.addEventListener('input', (e) => {
        state.userAnswers[q.id] = e.target.value;
        updateProgressBadge();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const curIdx = blankInputs.indexOf(input);
          if (curIdx >= 0 && curIdx + 1 < blankInputs.length) {
            blankInputs[curIdx + 1].focus();
          }
        }
      });
      blankInputs.push(input);
      blankWrap.appendChild(input);
      qCard.appendChild(blankWrap);
    }

    if (detail) {
      const expBox = el('div', 'science-q-explanation');
      const ansText = q.type === 'choice'
        ? `${q.answer}（${q.options[OPTION_LETTERS.indexOf(q.answer)] || ''}）`
        : q.answer;
      expBox.appendChild(el('div', 'science-exp-ans', `参考答案：${ansText}`));
      expBox.appendChild(el('div', 'science-exp-body', `解析：${q.explanation}`));
      qCard.appendChild(expBox);
    }

    listEl.appendChild(qCard);
  });

  paperCard.appendChild(listEl);

  // 底部提交按钮便于长卷提交
  const bottomBar = el('div', 'science-bottom-actions');
  const submitBottomBtn = el('button', 'btn btn-primary', state.gradeResult ? '重新批改' : '提交批改查看解析');
  submitBottomBtn.type = 'button';
  submitBottomBtn.addEventListener('click', () => {
    submitBtn.click();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  bottomBar.appendChild(submitBottomBtn);
  paperCard.appendChild(bottomBar);

  wrap.appendChild(paperCard);
  return wrap;
}

function renderKeypointsSubtab() {
  const wrap = el('div', 'science-kp-wrap');
  const units = getUnitList(state.selectedGrade);

  const toolbar = el('div', 'science-kp-toolbar');
  const jumpRow = el('div', 'science-pill-group');
  units.forEach((u) => {
    const pillText = u.isSpecial ? u.title : `第${u.order}单元 · ${u.shortTitle}`;
    const chip = el('button', 'science-pill-btn', pillText);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      state.expandedUnits.add(u.id);
      rerender();
      const target = document.getElementById(`sci-unit-${u.id}`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    jumpRow.appendChild(chip);
  });
  toolbar.appendChild(jumpRow);

  const toggleBtns = el('div', 'science-kp-toggle-btns');
  const expandAll = el('button', 'btn btn-ghost btn-xs', '全部展开');
  expandAll.type = 'button';
  expandAll.addEventListener('click', () => {
    units.forEach((u) => state.expandedUnits.add(u.id));
    rerender();
  });
  const collapseAll = el('button', 'btn btn-ghost btn-xs', '全部收起');
  collapseAll.type = 'button';
  collapseAll.addEventListener('click', () => {
    state.expandedUnits.clear();
    rerender();
  });
  toggleBtns.append(expandAll, collapseAll);
  toolbar.appendChild(toggleBtns);
  wrap.appendChild(toolbar);

  units.forEach((u) => {
    const isExpanded = state.expandedUnits.has(u.id);
    const card = el('article', `card science-unit-card${isExpanded ? ' is-open' : ''}`);
    card.id = `sci-unit-${u.id}`;

    const head = el('div', 'science-unit-head');
    const titleBox = el('button', 'science-unit-toggle');
    titleBox.type = 'button';
    titleBox.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    titleBox.append(
      el('span', 'science-unit-chevron', isExpanded ? '▾' : '▸'),
      el('h3', 'science-unit-title', u.title)
    );
    titleBox.addEventListener('click', () => {
      if (state.expandedUnits.has(u.id)) state.expandedUnits.delete(u.id);
      else state.expandedUnits.add(u.id);
      rerender();
    });

    const practiceBtn = el('button', 'btn btn-primary btn-xs', '练本单元');
    practiceBtn.type = 'button';
    practiceBtn.addEventListener('click', () => {
      state.mode = 'unit_order';
      state.unitId = u.id;
      state.typeFilter = 'both';
      state.count = 'all';
      launchPaper({
        mode: 'unit_order',
        unitId: u.id,
        typeFilter: 'both',
        count: 'all'
      });
    });

    head.append(titleBox, practiceBtn);
    card.appendChild(head);

    const lessonsRow = el('div', 'science-lesson-row');
    u.lessons.forEach((ls) => lessonsRow.appendChild(el('span', 'science-lesson-tag', ls)));
    card.appendChild(lessonsRow);

    if (isExpanded) {
      const body = el('div', 'science-unit-body');

      // 核心考点
      const kpSec = el('div', 'science-kp-section');
      kpSec.appendChild(el('h4', 'science-kp-subtitle', '核心必背知识点'));
      const kpUl = el('ul', 'science-kp-list');
      u.keyPoints.forEach((pt) => kpUl.appendChild(el('li', '', pt)));
      kpSec.appendChild(kpUl);
      body.appendChild(kpSec);

      // 必考实验
      if (Array.isArray(u.experiments) && u.experiments.length > 0) {
        const expSec = el('div', 'science-kp-section');
        expSec.appendChild(el('h4', 'science-kp-subtitle', '必考实验梳理'));
        const expGrid = el('div', 'science-exp-grid');
        u.experiments.forEach((ex) => {
          const exCard = el('div', 'science-exp-card');
          exCard.appendChild(el('div', 'science-exp-name', ex.name));
          exCard.appendChild(el('p', 'science-exp-line', `步骤：${ex.steps}`));
          exCard.appendChild(el('p', 'science-exp-line is-conclusion', `结论：${ex.conclusion}`));
          expGrid.appendChild(exCard);
        });
        expSec.appendChild(expGrid);
        body.appendChild(expSec);
      }

      // 易错点提醒
      if (Array.isArray(u.pitfalls) && u.pitfalls.length > 0) {
        const pitSec = el('div', 'science-kp-section science-pitfall-box');
        pitSec.appendChild(el('h4', 'science-kp-subtitle', '高频易错点提醒'));
        const pitUl = el('ul', 'science-kp-list');
        u.pitfalls.forEach((pf) => pitUl.appendChild(el('li', '', pf)));
        pitSec.appendChild(pitUl);
        body.appendChild(pitSec);
      }

      card.appendChild(body);
    }

    wrap.appendChild(card);
  });

  return wrap;
}

function renderHistorySubtab(activeChild) {
  const wrap = el('div', 'science-history-wrap');
  const history = getChildHistory(activeChild);

  const head = el('div', 'science-history-head');
  head.appendChild(el('h2', 'science-section-title', `${activeChild?.name || '当前孩子'} · 答题记录（${history.length}）`));
  if (history.length > 0) {
    const clearBtn = el('button', 'btn btn-ghost btn-sm', '清空记录');
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => {
      clearChildHistory(activeChild);
      rerender();
    });
    head.appendChild(clearBtn);
  }
  wrap.appendChild(head);

  if (history.length === 0) {
    const empty = el('div', 'card science-empty-card');
    empty.appendChild(el('h3', 'science-empty-title', '暂无答题记录'));
    empty.appendChild(el('p', 'science-empty-desc', '完成一套模拟试卷并点击“提交批改”后，成绩与错题记录会自动保存在这里。'));
    wrap.appendChild(empty);
    return wrap;
  }

  const list = el('div', 'science-history-list');
  history.forEach((rec) => {
    const row = el('div', 'card science-history-item');
    const left = el('div', 'science-history-info');
    left.appendChild(el('div', 'science-history-title', rec.title || `${rec.grade} 科学练习`));
    const meta = el('div', 'science-history-meta');
    meta.append(
      el('span', '', formatDateTime(rec.ts)),
      el('span', '', SCIENCE_GRADE_LABELS[rec.grade] || rec.grade),
      el('span', '', MODE_LABELS[rec.mode] || rec.mode),
      el('span', '', `答对 ${rec.correctCount}/${rec.total}`)
    );
    left.appendChild(meta);

    const right = el('div', 'science-history-right');
    const scoreTone = rec.score >= 90 ? 'is-great' : rec.score >= 70 ? 'is-good' : 'is-warn';
    right.appendChild(el('span', `science-history-score ${scoreTone}`, `${rec.score} 分`));
    if (Array.isArray(rec.wrongIds) && rec.wrongIds.length > 0) {
      const retryBtn = el('button', 'btn btn-secondary btn-xs', `重练错题(${rec.wrongIds.length})`);
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => {
        state.selectedGrade = rec.grade === '3上' ? '3上' : '4上';
        launchPaper({ questionIds: rec.wrongIds });
      });
      right.appendChild(retryBtn);
    }

    row.append(left, right);
    list.appendChild(row);
  });
  wrap.appendChild(list);
  return wrap;
}

// ==================== 主页面渲染入口 ====================

export function renderSciencePage(activeChild) {
  const container = document.getElementById('page-science');
  if (!container) return;

  const child = getEffectiveChild(activeChild);
  const childSig = getChildSig(child);
  if (childSig !== state.lastChildSig) {
    resetScienceStateForChild(child);
  }

  const resolved = resolveScienceGrade(child);
  if (!state.manualGradeOverride) {
    state.selectedGrade = resolved.grade;
  }

  const root = el('div', 'science-page');

  // 顶部标题与年级匹配栏
  const hero = el('header', 'science-hero');
  const heroLeft = el('div', 'science-hero-left');
  const heading = el('h1', 'page-title', '科学模拟');
  heading.id = 'science-heading';
  heroLeft.appendChild(heading);

  const matchBadge = el('span', 'science-match-badge');
  const gradeLabel = SCIENCE_GRADE_LABELS[state.selectedGrade] || state.selectedGrade;
  const childName = child?.name || '未选择';
  const termSuffix = resolved.childTermLabel ? `（${resolved.childTermLabel}）` : '';
  if (state.manualGradeOverride) {
    matchBadge.textContent = `当前孩子：${childName}${termSuffix} · 已手动切换至 ${gradeLabel}`;
  } else if (resolved.supported) {
    matchBadge.textContent = `当前孩子：${childName}${termSuffix} · 已匹配 ${gradeLabel}`;
  } else {
    matchBadge.textContent = `当前孩子：${childName}${termSuffix} · 暂未收录该学期题库，当前预览 ${gradeLabel}`;
  }
  heroLeft.appendChild(matchBadge);
  hero.appendChild(heroLeft);

  const gradeSwitch = el('div', 'science-grade-switch');
  gradeSwitch.setAttribute('role', 'group');
  gradeSwitch.setAttribute('aria-label', '切换科学年级');
  [
    { grade: '3上', label: '三年级上册' },
    { grade: '4上', label: '四年级上册' }
  ].forEach((opt) => {
    const btn = el('button', `science-grade-btn${state.selectedGrade === opt.grade ? ' is-active' : ''}`, opt.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      if (state.selectedGrade === opt.grade) return;
      state.manualGradeOverride = opt.grade;
      state.selectedGrade = opt.grade;
      state.unitId = 'all';
      state.currentPaper = null;
      state.userAnswers = {};
      state.gradeResult = null;
      const firstUnit = getUnitList(opt.grade)[0];
      state.expandedUnits = firstUnit ? new Set([firstUnit.id]) : new Set();
      rerender();
    });
    gradeSwitch.appendChild(btn);
  });
  hero.appendChild(gradeSwitch);
  root.appendChild(hero);

  // 三段子页签
  const subtabs = el('div', 'science-subtabs');
  subtabs.setAttribute('role', 'tablist');
  [
    { id: 'exam', label: '模拟组卷' },
    { id: 'keypoints', label: '考点速记' },
    { id: 'history', label: '答题记录' }
  ].forEach((tab) => {
    const btn = el('button', `seg-btn${state.activeSubtab === tab.id ? ' is-active' : ''}`, tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', state.activeSubtab === tab.id ? 'true' : 'false');
    btn.addEventListener('click', () => {
      state.activeSubtab = tab.id;
      rerender();
    });
    subtabs.appendChild(btn);
  });
  root.appendChild(subtabs);

  // 内容区
  if (state.activeSubtab === 'keypoints') {
    root.appendChild(renderKeypointsSubtab());
  } else if (state.activeSubtab === 'history') {
    root.appendChild(renderHistorySubtab(child));
  } else {
    root.appendChild(renderExamSubtab(child));
  }

  container.replaceChildren(root);
}
