// 江苏省（苏教版）科学模拟试卷引擎与视图模块（仅 Web 端）

import {
  SCIENCE_CURRICULUM,
  SCIENCE_QUESTIONS,
  SCIENCE_GRADE_LABELS,
  resolveScienceGrade
} from './science-data.js?v=116';

const HISTORY_STORAGE_KEY = 'kids_science_history_v1';
const SOUND_STORAGE_KEY = 'kids_science_sound_v1';
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

const MODE_LABELS = {
  unit_order: '按单元顺序',
  random: '按单元随机',
  comprehensive: '综合复习',
  retry: '错题重练'
};

const TYPE_LABELS = {
  both: '选择 + 填空',
  choice: '仅选择题',
  blank: '仅填空题'
};

function loadSoundMuted() {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SOUND_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveSoundMuted(muted) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SOUND_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // 忽略存储配额限制
  }
}

const state = {
  activeSubtab: 'exam', // 'exam' | 'keypoints' | 'history'
  selectedGrade: '4上',
  unitConfig: {
    unitIds: [], // 空时默认该年级全部单元
    typeFilter: 'both',
    count: 15,
    order: 'unit_order' // 'unit_order' | 'random'
  },
  compConfig: {
    typeFilter: 'both',
    count: 20
  },
  currentPaper: null,
  userAnswers: {},
  gradeResult: null,
  expandedUnits: new Set(),
  lastChildSig: null,
  resultModalFilter: 'wrong',
  soundMuted: loadSoundMuted(),
  lastSaveToast: ''
};

let storeRef = null;
let getActiveChildCallback = () => null;
let confirmDialogCallback = null;
let onMistakesChangedCallback = () => {};
let showToastCallback = () => {};
let audioCtx = null;
let moreMenuListenersBound = false;

function closeScienceMoreMenus() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.science-more-menu').forEach((menu) => {
    menu.hidden = true;
  });
  document.querySelectorAll('.science-more-btn').forEach((btn) => {
    btn.setAttribute('aria-expanded', 'false');
  });
}

function ensureMoreMenuGlobalListeners() {
  if (moreMenuListenersBound || typeof document === 'undefined') return;
  moreMenuListenersBound = true;
  document.addEventListener('click', (e) => {
    if (!e.target?.closest?.('.science-more-wrap')) {
      closeScienceMoreMenus();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeScienceMoreMenus();
    }
  });
}

// 静态受信任的 15×15 关闭图标，与全站 .icon-close-btn 一致
const CLOSE_ICON_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

function createCloseIconButton(ariaLabel, onClick) {
  const btn = el('button', 'icon-close-btn');
  btn.type = 'button';
  btn.setAttribute('aria-label', ariaLabel);
  btn.innerHTML = CLOSE_ICON_SVG;
  btn.addEventListener('click', onClick);
  return btn;
}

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

function interleaveByType(items) {
  const choices = shuffleArray(items.filter((q) => q.type === 'choice'));
  const blanks = shuffleArray(items.filter((q) => q.type === 'blank'));
  if (choices.length === 0 || blanks.length === 0) {
    return shuffleArray(items);
  }
  const merged = [];
  let ci = 0;
  let bi = 0;
  while (ci < choices.length || bi < blanks.length) {
    if (ci >= choices.length) {
      merged.push(blanks[bi++]);
    } else if (bi >= blanks.length) {
      merged.push(choices[ci++]);
    } else if (ci / choices.length <= bi / blanks.length) {
      merged.push(choices[ci++]);
    } else {
      merged.push(blanks[bi++]);
    }
  }
  return merged;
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
    .map(([, items]) => interleaveByType(items));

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
  unitIds = null,
  order = null,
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
      unitIds: units.map((u) => u.id),
      order: 'unit_order',
      typeFilter: 'both',
      requestedCount: matched.length,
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
  let effectiveMode = mode;
  let effectiveOrder = order || (mode === 'comprehensive' ? 'comprehensive' : (mode === 'random' ? 'random' : 'unit_order'));
  let resolvedUnitIds = units.map((u) => u.id);
  let resolvedUnitId = 'all';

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
    effectiveMode = 'comprehensive';
    effectiveOrder = 'comprehensive';
    resolvedUnitId = 'all';
    resolvedUnitIds = units.map((u) => u.id);
    title = `苏教版科学${gradeLabel} · 综合模拟卷（${selected.length}题）`;
  } else {
    // 单元复习分支：支持 unit / unit_order / random 及单/多单元选择
    if (Array.isArray(unitIds) && unitIds.length > 0) {
      const seen = new Set();
      resolvedUnitIds = unitIds
        .filter((id) => unitMap.has(id) && !seen.has(id) && (seen.add(id), true))
        .sort((a, b) => (unitMap.get(a)?.order || 0) - (unitMap.get(b)?.order || 0));
      if (resolvedUnitIds.length === 0) {
        resolvedUnitIds = units.map((u) => u.id);
      }
    } else if (unitId && unitId !== 'all' && unitMap.has(unitId)) {
      resolvedUnitIds = [unitId];
    } else {
      resolvedUnitIds = units.map((u) => u.id);
    }

    effectiveOrder = (order === 'random' || (order == null && mode === 'random')) ? 'random' : 'unit_order';
    effectiveMode = effectiveOrder === 'random' ? 'random' : 'unit_order';

    const selectedUnitSet = new Set(resolvedUnitIds);
    const pool = typeFiltered.filter((q) => selectedUnitSet.has(q.unitId));
    const picked = (isAllCount || numericCount >= pool.length)
      ? pool.slice()
      : pickBalancedByUnits(pool, numericCount);

    if (effectiveOrder === 'random') {
      selected = shuffleArray(picked);
    } else {
      const indexMap = new Map(SCIENCE_QUESTIONS.map((q, i) => [q.id, i]));
      selected = picked.slice().sort((a, b) => {
        if (a.unitOrder !== b.unitOrder) return a.unitOrder - b.unitOrder;
        if (a.type !== b.type) return a.type === 'choice' ? -1 : 1;
        return (indexMap.get(a.id) || 0) - (indexMap.get(b.id) || 0);
      });
    }

    const isAllUnits = resolvedUnitIds.length === units.length;
    resolvedUnitId = isAllUnits ? 'all' : (resolvedUnitIds.length === 1 ? resolvedUnitIds[0] : 'multi');
    if (resolvedUnitIds.length === 1) {
      const u = unitMap.get(resolvedUnitIds[0]);
      title = effectiveOrder === 'random'
        ? `苏教版科学${gradeLabel} · ${u.shortTitle}随机抽测（${selected.length}题）`
        : `苏教版科学${gradeLabel} · ${u.title}（${selected.length}题）`;
    } else if (isAllUnits) {
      title = effectiveOrder === 'random'
        ? `苏教版科学${gradeLabel} · 全册随机抽测（${selected.length}题）`
        : `苏教版科学${gradeLabel} · 全册按单元复习卷（${selected.length}题）`;
    } else if (resolvedUnitIds.length <= 3) {
      const names = resolvedUnitIds.map((id) => unitMap.get(id)?.shortTitle || id).join('、');
      title = effectiveOrder === 'random'
        ? `苏教版科学${gradeLabel} · ${names}随机抽测（${selected.length}题）`
        : `苏教版科学${gradeLabel} · ${names}复习卷（${selected.length}题）`;
    } else {
      title = effectiveOrder === 'random'
        ? `苏教版科学${gradeLabel} · 已选 ${resolvedUnitIds.length} 个单元随机抽测（${selected.length}题）`
        : `苏教版科学${gradeLabel} · 已选 ${resolvedUnitIds.length} 个单元复习卷（${selected.length}题）`;
    }
  }

  return {
    id: `sci_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    grade: safeGrade,
    mode: effectiveMode,
    order: effectiveOrder,
    unitId: resolvedUnitId,
    unitIds: resolvedUnitIds,
    typeFilter,
    requestedCount: isAllCount ? 'all' : numericCount,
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

// ==================== 历史记录持久化（优先云同步 store，回退 localStorage） ====================

function loadAllHistory() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAllHistory(obj) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // 忽略存储配额限制
  }
}

function getChildKey(child) {
  return child?._id || '__default__';
}

function getChildHistory(child) {
  if (storeRef?.getScienceHistory && child?._id) {
    const list = storeRef.getScienceHistory(child._id);
    return Array.isArray(list) ? list : [];
  }
  const all = loadAllHistory();
  const list = all[getChildKey(child)];
  return Array.isArray(list) ? list : [];
}

function appendChildHistory(child, entry) {
  if (storeRef?.addScienceHistory && child?._id) {
    storeRef.addScienceHistory({ ...entry, child_id: child._id });
    return;
  }
  const key = getChildKey(child);
  const all = loadAllHistory();
  const prev = Array.isArray(all[key]) ? all[key] : [];
  all[key] = [entry, ...prev].slice(0, 30);
  saveAllHistory(all);
}

function clearChildHistory(child) {
  if (storeRef?.clearScienceHistory && child?._id) {
    storeRef.clearScienceHistory(child._id);
    return;
  }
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

function isQuestionAnswered(q) {
  const v = state.userAnswers[q.id];
  return v !== undefined && String(v).trim() !== '';
}

function getUnansweredIndices(paper) {
  if (!paper) return [];
  const res = [];
  paper.questions.forEach((q, idx) => {
    if (!isQuestionAnswered(q)) res.push(idx);
  });
  return res;
}

function countAnswered() {
  if (!state.currentPaper) return 0;
  return state.currentPaper.questions.filter(isQuestionAnswered).length;
}

export function canRegeneratePaper(paper) {
  if (!paper) return { ok: false, reason: '' };
  if (paper.mode === 'retry') {
    return { ok: false, reason: '错题重练卷为固定错题集合' };
  }
  if (paper.mode === 'unit_order') {
    const unitSet = new Set(Array.isArray(paper.unitIds) && paper.unitIds.length > 0 ? paper.unitIds : []);
    const pool = SCIENCE_QUESTIONS.filter((q) => {
      if (q.grade !== paper.grade) return false;
      if (unitSet.size > 0 && !unitSet.has(q.unitId)) return false;
      if (paper.typeFilter && paper.typeFilter !== 'both' && q.type !== paper.typeFilter) return false;
      return true;
    });
    if ((paper.questions?.length || 0) >= pool.length) {
      return { ok: false, reason: '当前已包含所选范围全部题目' };
    }
  }
  return { ok: true, reason: '' };
}

function syncPaperInlineSaveButtons(child) {
  if (typeof document === 'undefined' || !state.currentPaper || !storeRef || !child?._id) return;
  const qById = new Map((state.currentPaper.questions || []).map((q) => [q.id, q]));
  document.querySelectorAll('[data-paper-save-qid]').forEach((btn) => {
    const qid = btn.getAttribute('data-paper-save-qid');
    const q = qById.get(qid);
    if (!q) return;
    const saved = isScienceQuestionSaved(storeRef, child, q);
    btn.classList.toggle('is-saved', saved);
    btn.disabled = saved;
    btn.textContent = saved ? '✓ 已收入错题本' : '+ 收入错题本';
  });
}

function syncAnswerSheet() {
  if (typeof document === 'undefined' || !state.currentPaper) return;
  const total = state.currentPaper.questions.length;
  const answered = countAnswered();
  const unanswered = Math.max(0, total - answered);

  const summary = document.getElementById('science-sheet-summary');
  if (summary) {
    if (state.gradeResult) {
      summary.textContent = `正确 ${state.gradeResult.correctCount} · 错误 ${state.gradeResult.total - state.gradeResult.correctCount}`;
    } else {
      summary.textContent = `已答 ${answered} · 未答 ${unanswered}`;
    }
  }

  const detailById = new Map();
  if (state.gradeResult) {
    state.gradeResult.details.forEach((d) => detailById.set(d.questionId, d));
  }

  state.currentPaper.questions.forEach((q, idx) => {
    const btn = document.getElementById(`science-sheet-btn-${idx}`);
    if (!btn) return;
    btn.classList.remove('is-unanswered', 'is-answered', 'is-correct', 'is-wrong');
    const detail = detailById.get(q.id);
    if (detail) {
      btn.classList.add(detail.isCorrect ? 'is-correct' : 'is-wrong');
    } else if (isQuestionAnswered(q)) {
      btn.classList.add('is-answered');
    } else {
      btn.classList.add('is-unanswered');
    }
  });
}

function updateProgressBadge() {
  if (typeof document !== 'undefined' && state.currentPaper && !state.gradeResult) {
    const total = state.currentPaper.questions.length;
    const answered = countAnswered();
    const isComplete = total > 0 && answered === total;
    const badge = document.getElementById('science-progress-badge');
    if (badge) {
      badge.textContent = `已答 ${answered} / ${total}`;
      badge.classList.toggle('is-complete', isComplete);
    }
    const bottomSubmit = document.getElementById('btn-science-submit-bottom');
    if (bottomSubmit) {
      bottomSubmit.textContent = isComplete
        ? '全部答完，提交批改查看解析'
        : `提交批改查看解析（已答 ${answered} / ${total}）`;
    }
    const resetItem = document.getElementById('science-more-reset');
    if (resetItem) {
      resetItem.disabled = answered === 0;
      resetItem.title = answered === 0 ? '尚未作答' : '清空本卷所有作答重新开始';
    }
  }
  syncAnswerSheet();
}

function jumpToScienceQuestion(idx) {
  if (typeof document === 'undefined') return;
  const card = document.getElementById(`science-q-card-${idx}`);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.remove('is-jump-highlight');
  void card.offsetWidth;
  card.classList.add('is-jump-highlight');
  setTimeout(() => card.classList.remove('is-jump-highlight'), 1400);
  if (!state.gradeResult) {
    const input = card.querySelector('.science-blank-input');
    if (input && !input.disabled) {
      setTimeout(() => input.focus({ preventScroll: true }), 220);
    }
  }
}

function ensureUnansweredDialog() {
  let dialog = document.getElementById('dialog-science-unanswered');
  if (dialog) return dialog;
  dialog = el('dialog', 'modal-dialog modal-sm');
  dialog.id = 'dialog-science-unanswered';
  dialog.setAttribute('closedby', 'any');
  dialog.setAttribute('aria-labelledby', 'science-unanswered-title');
  document.body.appendChild(dialog);
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e) && dialog.open) dialog.close(); });
  }
  return dialog;
}

function requestSubmitPaper(paper, activeChild) {
  if (!paper) return;
  if (state.gradeResult) {
    openScienceResultModal(paper, state.gradeResult, getEffectiveChild(activeChild), { playSound: false });
    return;
  }
  const unanswered = getUnansweredIndices(paper);
  if (unanswered.length === 0) {
    handleSubmitPaper(paper, activeChild, { skipUnansweredCheck: true });
    return;
  }

  const answeredCount = paper.questions.length - unanswered.length;
  const firstIdx = unanswered[0];
  const dialog = ensureUnansweredDialog();
  const shell = el('div', 'dialog-shell');
  const header = el('header', 'dialog-header');
  const title = el('h2', 'dialog-title', answeredCount === 0 ? '尚未作答任何题目' : `还有 ${unanswered.length} 道题未作答`);
  title.id = 'science-unanswered-title';
  const closeBtn = createCloseIconButton('关闭提示弹窗', () => {
    if (dialog.open) dialog.close();
  });
  header.append(title, closeBtn);

  const body = el('div', 'dialog-body');
  const msg = answeredCount === 0
    ? '您还没有作答任何题目，建议先完成作答后再提交批改。'
    : `还有 ${unanswered.length} 道题未作答（第 ${unanswered.slice(0, 8).map((i) => i + 1).join('、')}${unanswered.length > 8 ? ' 等' : ''} 题），未答题将按错题计分。可以先回去补充，或直接提交批改。`;
  body.appendChild(el('p', 'science-unanswered-msg', msg));

  const footer = el('footer', 'dialog-footer dialog-footer-split');
  const goBtn = el('button', answeredCount === 0 ? 'btn btn-primary' : 'btn btn-secondary', answeredCount === 0 ? '去作答第 1 题' : `去补答第 ${firstIdx + 1} 题`);
  goBtn.type = 'button';
  goBtn.addEventListener('click', () => {
    if (dialog.open) dialog.close();
    jumpToScienceQuestion(firstIdx);
  });
  const submitAnywayBtn = el('button', answeredCount === 0 ? 'btn btn-secondary' : 'btn btn-primary', '仍然提交');
  submitAnywayBtn.type = 'button';
  submitAnywayBtn.addEventListener('click', () => {
    if (dialog.open) dialog.close();
    handleSubmitPaper(paper, activeChild, { skipUnansweredCheck: true });
  });
  footer.append(goBtn, submitAnywayBtn);

  shell.append(header, body, footer);
  dialog.replaceChildren(shell);
  if (!dialog.open && typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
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

// ==================== 鼓励分档、卡通博士形象与音效 ====================

export function getEncouragementTier(score, childName) {
  const numericScore = Number(score) || 0;
  const who = String(childName || '').trim() || '小朋友';
  if (numericScore === 100) {
    return {
      tier: 'perfect',
      title: '🏆 满分科学小博士',
      stars: 5,
      mascotType: 'crown_bear',
      confetti: 'rich',
      message: `${who}太厉害了！全卷一题不错，科学知识稳稳拿下！`
    };
  }
  if (numericScore >= 90) {
    return {
      tier: 'great',
      title: '🌟 超级科学小达人',
      stars: 5,
      mascotType: 'grad_bear',
      confetti: 'light',
      message: `${who}表现超棒！距离满分只差一步，看看小失误就能全对！`
    };
  }
  if (numericScore >= 70) {
    return {
      tier: 'good',
      title: '👏 进步科学小能手',
      stars: 4,
      mascotType: 'clap_cat',
      confetti: 'sparkle',
      message: `${who}已经掌握大部分考点啦！把这几道错题弄明白就更厉害！`
    };
  }
  return {
    tier: 'cheer',
    title: '💪 勇敢科学小探险家',
    stars: 3,
    mascotType: 'goggle_bear',
    confetti: 'none',
    message: `${who}敢于挑战真棒！每发现一道错题都是变强的好机会，一起攻克它！`
  };
}

// 仅使用完全静态受信任的 SVG 标记，严禁插入任何用户输入
const MASCOT_META = Object.freeze({
  crown_bear: {
    label: '戴着金色皇冠捧着奖杯的小熊博士',
    svg: `<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
      <circle cx="20" cy="26" r="2.6" fill="#f59e0b"/>
      <path d="M101 18l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fbbf24"/>
      <circle cx="96" cy="40" r="2" fill="#38bdf8"/>
      <path d="M36 90c0-10 10-16 24-16s24 6 24 16v18H36z" fill="#ffffff" stroke="#cbd5e1" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M51 82l9 9 9-9" fill="none" stroke="#0ea5e9" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="60" cy="91" r="3" fill="#f59e0b"/>
      <circle cx="35" cy="39" r="11" fill="#a86d42" stroke="#683e22" stroke-width="2.5"/>
      <circle cx="35" cy="39" r="5.5" fill="#f2c7a2"/>
      <circle cx="85" cy="39" r="11" fill="#a86d42" stroke="#683e22" stroke-width="2.5"/>
      <circle cx="85" cy="39" r="5.5" fill="#f2c7a2"/>
      <circle cx="60" cy="59" r="28" fill="#bf8152" stroke="#683e22" stroke-width="2.5"/>
      <path d="M40 33l4-16 10 9 6-13 6 13 10-9 4 16z" fill="#fbbf24" stroke="#d97706" stroke-width="2.2" stroke-linejoin="round"/>
      <rect x="40" y="29" width="40" height="6" rx="3" fill="#f59e0b" stroke="#d97706" stroke-width="1.8"/>
      <circle cx="60" cy="14" r="3.2" fill="#ef4444" stroke="#b91c1c" stroke-width="1"/>
      <circle cx="44" cy="18" r="2.4" fill="#38bdf8"/>
      <circle cx="76" cy="18" r="2.4" fill="#38bdf8"/>
      <ellipse cx="60" cy="67" rx="11.5" ry="8.5" fill="#f7e2ce"/>
      <path d="M44 55q5-7 10 0" fill="none" stroke="#3e2414" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M66 55q5-7 10 0" fill="none" stroke="#3e2414" stroke-width="3.2" stroke-linecap="round"/>
      <ellipse cx="41" cy="64" rx="5.5" ry="3.4" fill="#f472b6" opacity="0.48"/>
      <ellipse cx="79" cy="64" rx="5.5" ry="3.4" fill="#f472b6" opacity="0.48"/>
      <ellipse cx="60" cy="63.5" rx="4.2" ry="2.8" fill="#4e2e18"/>
      <path d="M54.5 69.5q5.5 5.5 11 0" fill="none" stroke="#4e2e18" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M79 71h24v8c0 9-5 15-12 15s-12-6-12-15z" fill="#fbbf24" stroke="#b45309" stroke-width="2.2"/>
      <path d="M79 75h-5c-2 0-3 2-2 5 1 3 4 5 7 5" fill="none" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M103 75h5c2 0 3 2 2 5-1 3-4 5-7 5" fill="none" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"/>
      <rect x="88" y="94" width="6" height="8" rx="1.5" fill="#f59e0b" stroke="#b45309" stroke-width="1.8"/>
      <rect x="81" y="101" width="20" height="6" rx="2.5" fill="#d97706"/>
      <path d="M85 75v9" stroke="#fef3c7" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="42" cy="96" r="8" fill="#bf8152" stroke="#683e22" stroke-width="2.2"/>
      <circle cx="77" cy="89" r="7.5" fill="#bf8152" stroke="#683e22" stroke-width="2.2"/>
    </svg>`
  },
  grad_bear: {
    label: '戴着学士帽竖大拇指的小熊博士',
    svg: `<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
      <path d="M22 24l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#34d399"/>
      <circle cx="101" cy="54" r="2.4" fill="#fbbf24"/>
      <path d="M32 92c0-11 11-18 28-18s28 7 28 18v18H32z" fill="#1d4ed8" stroke="#1e3a8a" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M49 78l11 20 11-20z" fill="#f8fafc"/>
      <path d="M49 78l11 20 11-20" fill="none" stroke="#fbbf24" stroke-width="2.8" stroke-linejoin="round"/>
      <circle cx="34" cy="45" r="10.5" fill="#a86d42" stroke="#683e22" stroke-width="2.5"/>
      <circle cx="34" cy="45" r="5" fill="#f2c7a2"/>
      <circle cx="86" cy="45" r="10.5" fill="#a86d42" stroke="#683e22" stroke-width="2.5"/>
      <circle cx="86" cy="45" r="5" fill="#f2c7a2"/>
      <circle cx="60" cy="61" r="27" fill="#bf8152" stroke="#683e22" stroke-width="2.5"/>
      <rect x="41" y="30" width="38" height="11" rx="3" fill="#2563eb" stroke="#1e3a8a" stroke-width="2.2"/>
      <polygon points="60,12 97,25 60,38 23,25" fill="#1e3a8a" stroke="#172554" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="60" cy="24.5" r="3" fill="#fbbf24"/>
      <path d="M60 24.5Q78 27 89 32v17" fill="none" stroke="#fbbf24" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="89" cy="51" r="3.4" fill="#f59e0b"/>
      <circle cx="48" cy="58" r="5.2" fill="#2d1a0f"/>
      <circle cx="46.3" cy="56" r="2" fill="#ffffff"/>
      <circle cx="49.8" cy="59.6" r="0.9" fill="#ffffff"/>
      <circle cx="72" cy="58" r="5.2" fill="#2d1a0f"/>
      <circle cx="70.3" cy="56" r="2" fill="#ffffff"/>
      <circle cx="73.8" cy="59.6" r="0.9" fill="#ffffff"/>
      <ellipse cx="40" cy="66" rx="5.2" ry="3.2" fill="#f472b6" opacity="0.45"/>
      <ellipse cx="80" cy="66" rx="5.2" ry="3.2" fill="#f472b6" opacity="0.45"/>
      <ellipse cx="60" cy="69" rx="11" ry="8" fill="#f7e2ce"/>
      <ellipse cx="60" cy="65.5" rx="4" ry="2.6" fill="#4e2e18"/>
      <path d="M53 71q7 7 14 0z" fill="#e11d48" opacity="0.88"/>
      <path d="M53 71q7 7 14 0" fill="none" stroke="#4e2e18" stroke-width="2" stroke-linecap="round"/>
      <path d="M90 79c0-5 2-11 5.5-11s4.5 4 4 8h4.5c3.5 0 4.5 3 4 6l-1.5 9c-.5 3-3 5-6.5 5H91c-3 0-4.5-2.5-4.5-5.5V82c0-2 1.5-3 3.5-3z" fill="#bf8152" stroke="#683e22" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M99 63l3-4M106 67l4-2M108 74l4 1" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="42" cy="96" r="8" fill="#bf8152" stroke="#683e22" stroke-width="2.2"/>
    </svg>`
  },
  clap_cat: {
    label: '眨眼拍手欢呼的小橘猫博士',
    svg: `<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
      <path d="M18 28l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fbbf24"/>
      <path d="M101 23l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z" fill="#38bdf8"/>
      <circle cx="20" cy="70" r="2.6" fill="#fb7185"/>
      <circle cx="101" cy="68" r="2.6" fill="#f59e0b"/>
      <path d="M35 90c0-10 10-16 25-16s25 6 25 16v18H35z" fill="#ffffff" stroke="#cbd5e1" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M46 80h28v7c0 3-6 5-14 5s-14-2-14-5z" fill="#38bdf8" stroke="#0284c7" stroke-width="2"/>
      <polygon points="33,44 37,16 54,34" fill="#f5a962" stroke="#8a4f21" stroke-width="2.5" stroke-linejoin="round"/>
      <polygon points="38,39 40,24 49,34" fill="#ffd2c2"/>
      <polygon points="87,44 83,16 66,34" fill="#f5a962" stroke="#8a4f21" stroke-width="2.5" stroke-linejoin="round"/>
      <polygon points="82,39 80,24 71,34" fill="#ffd2c2"/>
      <circle cx="60" cy="58" r="27" fill="#fbd3a5" stroke="#8a4f21" stroke-width="2.5"/>
      <path d="M54 33v8M60 32v10M66 33v8" stroke="#e58e42" stroke-width="3" stroke-linecap="round"/>
      <path d="M34 59h-9M35 64l-8 3M86 59h9M85 64l8 3" stroke="#8a4f21" stroke-width="1.8" stroke-linecap="round"/>
      <circle cx="48" cy="55" r="5.3" fill="#2d1a0f"/>
      <circle cx="46.2" cy="53" r="2.1" fill="#ffffff"/>
      <circle cx="49.7" cy="56.8" r="0.9" fill="#ffffff"/>
      <path d="M66 56q6-7 12 0" fill="none" stroke="#2d1a0f" stroke-width="3.2" stroke-linecap="round"/>
      <ellipse cx="40" cy="64" rx="5.2" ry="3.2" fill="#fb7185" opacity="0.48"/>
      <ellipse cx="80" cy="64" rx="5.2" ry="3.2" fill="#fb7185" opacity="0.48"/>
      <polygon points="60,63.5 56.5,59.5 63.5,59.5" fill="#f472b6"/>
      <path d="M53 65q3.5 5 7 0 3.5 5 7 0" fill="none" stroke="#6b3e1f" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M46 92c-3-4-2-10 3-12 4-1 8 2 10 7l2 6c2 4-1 9-5 9-4 0-8-4-10-10z" fill="#fbd3a5" stroke="#8a4f21" stroke-width="2.2"/>
      <path d="M74 92c3-4 2-10-3-12-4-1-8 2-10 7l-2 6c-2 4 1 9 5 9 4 0 8-4 10-10z" fill="#fbd3a5" stroke="#8a4f21" stroke-width="2.2"/>
      <circle cx="51" cy="89" r="2.4" fill="#fca5a5"/>
      <circle cx="69" cy="89" r="2.4" fill="#fca5a5"/>
      <path d="M56 76l-2-4M60 75v-5M64 76l2-4" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`
  },
  goggle_bear: {
    label: '戴着蓝色护目镜举加油牌的小熊博士',
    svg: `<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
      <path d="M30 92c0-11 11-18 28-18s28 7 28 18v18H30z" fill="#ffffff" stroke="#cbd5e1" stroke-width="2.4" stroke-linejoin="round"/>
      <rect x="40" y="92" width="12" height="10" rx="2" fill="#e0f2fe" stroke="#38bdf8" stroke-width="1.6"/>
      <circle cx="33" cy="36" r="10.5" fill="#a86d42" stroke="#683e22" stroke-width="2.5"/>
      <circle cx="33" cy="36" r="5" fill="#f2c7a2"/>
      <circle cx="83" cy="36" r="10.5" fill="#a86d42" stroke="#683e22" stroke-width="2.5"/>
      <circle cx="83" cy="36" r="5" fill="#f2c7a2"/>
      <circle cx="58" cy="57" r="27" fill="#c08556" stroke="#683e22" stroke-width="2.5"/>
      <rect x="29" y="49" width="58" height="8" rx="4" fill="#1d4ed8"/>
      <circle cx="45.5" cy="53" r="11.5" fill="#dbeafe" fill-opacity="0.78" stroke="#2563eb" stroke-width="3.2"/>
      <circle cx="70.5" cy="53" r="11.5" fill="#dbeafe" fill-opacity="0.78" stroke="#2563eb" stroke-width="3.2"/>
      <path d="M55.5 51.5q2.5-3.2 5 0" fill="none" stroke="#2563eb" stroke-width="3.2" stroke-linecap="round"/>
      <circle cx="45.5" cy="53.5" r="4.8" fill="#2d1a0f"/>
      <circle cx="43.8" cy="51.7" r="1.9" fill="#ffffff"/>
      <circle cx="70.5" cy="53.5" r="4.8" fill="#2d1a0f"/>
      <circle cx="68.8" cy="51.7" r="1.9" fill="#ffffff"/>
      <path d="M39 46l5-4M63 46l5-4" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" opacity="0.85"/>
      <ellipse cx="36" cy="66" rx="5" ry="3" fill="#f472b6" opacity="0.42"/>
      <ellipse cx="80" cy="66" rx="5" ry="3" fill="#f472b6" opacity="0.42"/>
      <ellipse cx="58" cy="68" rx="11" ry="8" fill="#f7e2ce"/>
      <ellipse cx="58" cy="64.5" rx="4" ry="2.6" fill="#4e2e18"/>
      <path d="M51 70q7 6 14 0" fill="none" stroke="#4e2e18" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M18 74c-4-7 0-14 6-13 5 1 8 8 9 14l1 8c0 4-3 7-7 7-5 0-8-8-9-16z" fill="#c08556" stroke="#683e22" stroke-width="2.2"/>
      <path d="M12 61q-3-6 2-11M17 58q-1-4 2-7" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round"/>
      <rect x="92" y="88" width="5.5" height="22" rx="2.5" fill="#b45309"/>
      <rect x="74" y="64" width="42" height="28" rx="8" fill="#fefce8" stroke="#f59e0b" stroke-width="2.6"/>
      <text x="95" y="83" text-anchor="middle" font-size="14" font-weight="800" fill="#ea580c" font-family="system-ui, -apple-system, sans-serif">加油!</text>
      <circle cx="84" cy="96" r="7.5" fill="#c08556" stroke="#683e22" stroke-width="2.2"/>
    </svg>`
  }
});

function createMascotElement(mascotType) {
  const meta = MASCOT_META[mascotType] || MASCOT_META.goggle_bear;
  const wrap = el('div', 'science-mascot-wrap');
  wrap.setAttribute('role', 'img');
  wrap.setAttribute('aria-label', meta.label);
  // meta.svg 为常量表中的纯静态 SVG
  wrap.innerHTML = meta.svg;
  return wrap;
}

const SOUND_PATTERNS = Object.freeze({
  perfect: { freqs: [523, 659, 784, 1047, 1319], type: 'triangle', step: 0.11, gain: 0.11 },
  great: { freqs: [523, 659, 784, 1047], type: 'triangle', step: 0.11, gain: 0.1 },
  good: { freqs: [523, 659, 784], type: 'sine', step: 0.12, gain: 0.1 },
  cheer: { freqs: [392, 494, 523], type: 'sine', step: 0.13, gain: 0.09 }
});

function playToneSequence(freqs, waveType = 'sine', stepSec = 0.11, peakGain = 0.1) {
  if (state.soundMuted || typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  try {
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    const base = audioCtx.currentTime + 0.02;
    freqs.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const start = base + idx * stepSec;
      const isLast = idx === freqs.length - 1;
      const dur = isLast ? 0.34 : 0.19;
      osc.type = waveType;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peakGain, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
  } catch {
    // 忽略音频环境异常
  }
}

function playEncouragementSound(tier) {
  if (state.soundMuted || typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  const pattern = SOUND_PATTERNS[tier] || SOUND_PATTERNS.cheer;
  playToneSequence(pattern.freqs, pattern.type, pattern.step, pattern.gain);
}

// ==================== 收入错题本（去重） ====================

export function isScienceQuestionSaved(storeInstance, child, question) {
  if (!storeInstance || !child?._id || !question?.id) return false;
  const subjects = typeof storeInstance.getSubjects === 'function' ? storeInstance.getSubjects() : [];
  const subj = Array.isArray(subjects)
    ? subjects.find((s) => s && (s._id === 'sub_science' || s.name === '科学'))
    : null;
  if (!subj) return false;
  const list = typeof storeInstance.getMistakes === 'function'
    ? (storeInstance.getMistakes({ childId: child._id, semesterMode: 'all', subjectId: subj._id }) || [])
    : [];
  const tag = `science_qid:${question.id}`;
  const stem = String(question.stem || '');
  return list.some((m) => m && (m.user_hint === tag || (stem && String(m.question_md || '').includes(stem))));
}

function formatQuestionAnswerDisplay(question) {
  if (question.type === 'choice') {
    const opts = Array.isArray(question.options) ? question.options : [];
    const idx = OPTION_LETTERS.indexOf(question.answer);
    return `${question.answer}（${opts[idx] || ''}）`;
  }
  return question.answer;
}

function formatUserAnswerDisplay(question, detail) {
  const raw = String(detail?.userAnswer ?? '').trim();
  if (!raw) return '未作答';
  if (question.type === 'choice') {
    const upper = raw.toUpperCase();
    const idx = OPTION_LETTERS.indexOf(upper);
    const opts = Array.isArray(question.options) ? question.options : [];
    if (idx >= 0 && opts[idx] !== undefined) {
      return `${upper}（${opts[idx]}）`;
    }
  }
  return raw;
}

export function saveScienceMistake(storeInstance, child, paper, question, detail) {
  if (!storeInstance || !child?._id || !question) {
    return { saved: false, reason: 'missing' };
  }
  const subj = storeInstance.ensureScienceSubject();
  if (isScienceQuestionSaved(storeInstance, child, question)) {
    return { saved: false, duplicate: true };
  }
  const opts = Array.isArray(question.options) ? question.options : [];
  const question_md = question.type === 'choice'
    ? [question.stem, ...opts.map((optText, idx) => `${OPTION_LETTERS[idx] || String.fromCharCode(65 + idx)}. ${optText}`)].join('\n')
    : question.stem;
  const ansDisplay = formatQuestionAnswerDisplay(question);
  const unitMap = getUnitMap(paper?.grade || '4上');
  const userAns = String(detail?.userAnswer ?? '').trim();
  const record = storeInstance.createMistake({
    child_id: child._id,
    grade_snapshot: child.current_grade || (paper?.grade === '3上' ? '三年级' : '四年级'),
    semester_snapshot: child.current_semester || '上册',
    subject_id: subj._id,
    knowledge_point: question.kp || '科学综合',
    chapter_title: unitMap.get(question.unitId)?.title || `第${question.unitOrder}单元`,
    error_reason: !userAns ? '审题遗漏关键词' : '科学概念混淆',
    difficulty: '中等',
    question_md,
    wrong_note: !userAns ? '科学模拟测验中未作答' : `科学模拟测验作答：${userAns}`,
    analysis_md: `**参考答案**：${ansDisplay}\n\n**解析**：${question.explanation}`,
    standard_answers: [{ label: '参考答案', answer: ansDisplay, unit: '' }],
    user_hint: `science_qid:${question.id}`
  });
  return { saved: true, duplicate: false, record };
}

function saveAllWrongToMistakes(paper, gradeResult, activeChild) {
  const child = getEffectiveChild(activeChild);
  if (!storeRef || !child?._id || !paper || !gradeResult) {
    return { added: 0, skipped: 0 };
  }
  const detailById = new Map();
  (gradeResult.details || []).forEach((d) => detailById.set(d.questionId, d));
  let added = 0;
  let skipped = 0;
  for (const q of paper.questions || []) {
    const detail = detailById.get(q.id);
    if (!detail || detail.isCorrect) continue;
    const res = saveScienceMistake(storeRef, child, paper, q, detail);
    if (res.saved) added += 1;
    else if (res.duplicate) skipped += 1;
  }
  if (added > 0) {
    onMistakesChangedCallback();
  }
  return { added, skipped };
}

// ==================== 成绩与卡通鼓励弹窗 ====================

const CONFETTI_COLORS = ['#fbbf24', '#f97316', '#38bdf8', '#34d399', '#f472b6', '#a78bfa'];

function buildConfettiLayer(confettiMode) {
  const count = confettiMode === 'rich' ? 18 : confettiMode === 'light' ? 12 : confettiMode === 'sparkle' ? 8 : 0;
  if (count <= 0) return null;
  const layer = el('div', 'science-confetti-layer');
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i += 1) {
    const isStar = confettiMode === 'sparkle' || i % 3 === 0;
    const piece = el('span', `science-confetti-piece${isStar ? ' is-star' : ''}`);
    const x = Math.round(((i * 97 + 19) % 94) + 3);
    const delay = ((i % 7) * 0.28).toFixed(2);
    const dur = (2.2 + (i % 5) * 0.35).toFixed(2);
    const rot = ((i * 53) % 360) - 180;
    const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    piece.style.setProperty('--x', `${x}%`);
    piece.style.setProperty('--delay', `${delay}s`);
    piece.style.setProperty('--dur', `${dur}s`);
    piece.style.setProperty('--color', color);
    piece.style.setProperty('--rot', `${rot}deg`);
    layer.appendChild(piece);
  }
  return layer;
}

function openScienceResultModal(paper, result, activeChild, { playSound = false, preserveScroll = false } = {}) {
  const dialog = document.getElementById('dialog-science-result');
  if (!dialog || !paper || !result) return;

  if (!preserveScroll) {
    state.lastSaveToast = '';
  }

  const child = getEffectiveChild(activeChild);
  const tierInfo = getEncouragementTier(result.score, child?.name);
  const detailById = new Map();
  (result.details || []).forEach((d) => detailById.set(d.questionId, d));
  const wrongCount = Array.isArray(result.wrongIds) ? result.wrongIds.length : 0;
  const canSaveMistakes = Boolean(storeRef && child?._id);

  const shell = el('div', 'dialog-shell science-modal-shell');

  // 顶部卡通鼓励区（仅创建一次，切换 tab 或收入错题本时不重建，避免彩纸动画跳动）
  const hero = el('div', `science-modal-hero is-${tierInfo.tier}`);
  const confettiLayer = buildConfettiLayer(tierInfo.confetti);
  if (confettiLayer) hero.appendChild(confettiLayer);

  const topActions = el('div', 'science-modal-top-actions');
  const soundBtn = el('button', 'science-sound-btn', state.soundMuted ? '🔇 静音' : '🔊 音效');
  soundBtn.type = 'button';
  soundBtn.setAttribute('aria-pressed', state.soundMuted ? 'true' : 'false');
  soundBtn.title = '切换鼓励音效';
  soundBtn.addEventListener('click', () => {
    state.soundMuted = !state.soundMuted;
    saveSoundMuted(state.soundMuted);
    soundBtn.textContent = state.soundMuted ? '🔇 静音' : '🔊 音效';
    soundBtn.setAttribute('aria-pressed', state.soundMuted ? 'true' : 'false');
    if (!state.soundMuted) {
      playToneSequence([659], 'sine', 0.1, 0.08);
    }
  });

  const closeBtn = createCloseIconButton('关闭成绩弹窗', () => {
    if (dialog.open) dialog.close();
  });
  topActions.append(soundBtn, closeBtn);
  hero.appendChild(topActions);

  hero.appendChild(createMascotElement(tierInfo.mascotType));

  const heroInfo = el('div', 'science-modal-hero-info');
  const rankBadge = el('h2', 'science-modal-rank-badge', tierInfo.title);
  rankBadge.id = 'science-result-modal-title';
  heroInfo.appendChild(rankBadge);

  const scoreRow = el('div', 'science-modal-score-row');
  const scoreNum = el('div', 'science-modal-score-num', `${result.score}`);
  scoreNum.appendChild(el('span', 'science-modal-score-unit', '分'));
  const starsWrap = el('div', 'science-modal-stars');
  starsWrap.setAttribute('aria-label', `${tierInfo.stars} / 5 颗星`);
  for (let i = 0; i < 5; i += 1) {
    starsWrap.appendChild(el('span', `science-star${i < tierInfo.stars ? ' is-lit' : ''}`, '★'));
  }
  scoreRow.append(scoreNum, starsWrap);
  heroInfo.appendChild(scoreRow);

  heroInfo.appendChild(el('p', 'science-modal-encourage', tierInfo.message));

  const pillRow = el('div', 'science-unit-stat-row');
  (result.unitStats || []).forEach((st) => {
    const ok = st.correct === st.total;
    pillRow.appendChild(el('span', `science-unit-stat-pill${ok ? ' is-all-ok' : ''}`, `${st.shortTitle} ${st.correct}/${st.total}`));
  });
  heroInfo.appendChild(pillRow);
  hero.appendChild(heroInfo);
  shell.appendChild(hero);

  // 可局部刷新的内容区与底部操作栏
  const body = el('div', 'science-modal-body');
  const footer = el('div', 'science-modal-footer');
  shell.append(body, footer);

  const renderModalContent = ({ keepScroll = false, focusTab = null } = {}) => {
    const prevScrollTop = keepScroll ? body.scrollTop : 0;

    // Body
    const filterBar = el('div', 'science-modal-filter-bar');
    const tabs = el('div', 'science-modal-tabs');
    tabs.setAttribute('role', 'tablist');

    const firstTabLabel = wrongCount === 0 ? '🏆 满分战绩' : `只看错题（${wrongCount}）`;
    const wrongTab = el('button', `seg-btn${state.resultModalFilter === 'wrong' ? ' is-active' : ''}`, firstTabLabel);
    wrongTab.type = 'button';
    wrongTab.dataset.resultTab = 'wrong';
    wrongTab.setAttribute('role', 'tab');
    wrongTab.setAttribute('aria-selected', state.resultModalFilter === 'wrong' ? 'true' : 'false');
    wrongTab.addEventListener('click', () => {
      state.resultModalFilter = 'wrong';
      renderModalContent({ keepScroll: false, focusTab: 'wrong' });
    });

    const allTab = el('button', `seg-btn${state.resultModalFilter === 'all' ? ' is-active' : ''}`, `查看全部答案（${result.total}）`);
    allTab.type = 'button';
    allTab.dataset.resultTab = 'all';
    allTab.setAttribute('role', 'tab');
    allTab.setAttribute('aria-selected', state.resultModalFilter === 'all' ? 'true' : 'false');
    allTab.addEventListener('click', () => {
      state.resultModalFilter = 'all';
      renderModalContent({ keepScroll: false, focusTab: 'all' });
    });
    tabs.append(wrongTab, allTab);
    filterBar.appendChild(tabs);

    if (state.lastSaveToast) {
      filterBar.appendChild(el('span', 'science-modal-save-toast', state.lastSaveToast));
    }

    const bodyNodes = [filterBar];

    if (state.resultModalFilter === 'wrong' && wrongCount === 0) {
      const perfectCard = el('div', 'science-perfect-card');
      perfectCard.appendChild(el('div', 'science-perfect-emoji', '🎉'));
      perfectCard.appendChild(el('h3', '', '全对太厉害了！'));
      perfectCard.appendChild(el('p', '', '本次模拟 0 道错题，保持这份超棒的手感！'));
      const viewAllBtn = el('button', 'btn btn-secondary btn-sm', '查看全部答案与解析');
      viewAllBtn.type = 'button';
      viewAllBtn.addEventListener('click', () => {
        state.resultModalFilter = 'all';
        renderModalContent({ keepScroll: false, focusTab: 'all' });
      });
      perfectCard.appendChild(viewAllBtn);
      bodyNodes.push(perfectCard);
    } else {
      const list = el('div', 'science-modal-answer-list');
      (paper.questions || []).forEach((q, idx) => {
        const detail = detailById.get(q.id);
        if (!detail) return;
        if (state.resultModalFilter === 'wrong' && detail.isCorrect) return;

        const card = el('div', `science-modal-answer-card ${detail.isCorrect ? 'is-correct' : 'is-wrong'}`);
        const head = el('div', 'science-modal-ans-head');
        const meta = el('div', 'science-q-meta');
        meta.append(
          el('span', 'science-q-num', `第 ${idx + 1} 题`),
          el('span', 'science-q-type', q.type === 'choice' ? '选择题' : '填空题'),
          el('span', 'science-q-kp', q.kp)
        );
        head.appendChild(meta);

        const headRight = el('div', 'science-q-head-right');
        const statusText = detail.isCorrect ? '✓ 答对了' : (!detail.userAnswer ? '○ 未作答' : '✗ 需订正');
        headRight.appendChild(el('span', `science-q-verdict ${detail.isCorrect ? 'is-ok' : 'is-err'}`, statusText));

        if (!detail.isCorrect && canSaveMistakes) {
          const alreadySaved = isScienceQuestionSaved(storeRef, child, q);
          const saveOneBtn = el(
            'button',
            `science-save-one-btn${alreadySaved ? ' is-saved' : ''}`,
            alreadySaved ? '✓ 已收入错题本' : '+ 收入错题本'
          );
          saveOneBtn.type = 'button';
          saveOneBtn.disabled = alreadySaved;
          if (!alreadySaved) {
            saveOneBtn.addEventListener('click', () => {
              const res = saveScienceMistake(storeRef, child, paper, q, detail);
              if (res.saved) {
                onMistakesChangedCallback();
                state.lastSaveToast = `已将第 ${idx + 1} 题收入错题本`;
                showToastCallback(`已将第 ${idx + 1} 题收入错题本`);
              } else if (res.duplicate) {
                state.lastSaveToast = `第 ${idx + 1} 题已在错题本中`;
              }
              syncPaperInlineSaveButtons(child);
              renderModalContent({ keepScroll: true });
            });
          }
          headRight.appendChild(saveOneBtn);
        }

        head.appendChild(headRight);
        card.appendChild(head);
        card.appendChild(el('div', 'science-modal-ans-stem', q.stem));

        const compare = el('div', 'science-modal-compare');
        compare.append(
          el('div', `science-modal-compare-item ${detail.isCorrect ? 'is-ok' : 'is-wrong'}`, `你的作答：${formatUserAnswerDisplay(q, detail)}`),
          el('div', 'science-modal-compare-item is-ref', `参考答案：${formatQuestionAnswerDisplay(q)}`)
        );
        card.appendChild(compare);
        card.appendChild(el('div', 'science-modal-ans-exp', `解析：${q.explanation}`));
        list.appendChild(card);
      });
      bodyNodes.push(list);
    }

    body.replaceChildren(...bodyNodes);
    if (keepScroll) {
      body.scrollTop = prevScrollTop;
    } else {
      body.scrollTop = 0;
    }
    if (focusTab) {
      const targetTab = tabs.querySelector(`[data-result-tab="${focusTab}"]`);
      if (targetTab) targetTab.focus({ preventScroll: true });
    }

    // Footer（右对齐：次级在左，主按钮在右）
    const footerNodes = [];
    const backBtn = el('button', wrongCount > 0 ? 'btn btn-ghost' : 'btn btn-primary', '返回卷面查看');
    backBtn.type = 'button';
    backBtn.addEventListener('click', () => {
      if (dialog.open) dialog.close();
    });
    footerNodes.push(backBtn);

    if (wrongCount > 0 && canSaveMistakes) {
      const unsavedCount = (paper.questions || []).filter((q) => {
        const detail = detailById.get(q.id);
        return detail && !detail.isCorrect && !isScienceQuestionSaved(storeRef, child, q);
      }).length;
      const saveAllBtn = el(
        'button',
        'btn btn-secondary',
        unsavedCount > 0 ? `全部错题收入错题本（剩余 ${unsavedCount} 题）` : '✓ 错题已全部收入错题本'
      );
      saveAllBtn.type = 'button';
      saveAllBtn.disabled = unsavedCount === 0;
      if (unsavedCount > 0) {
        saveAllBtn.addEventListener('click', () => {
          const { added, skipped } = saveAllWrongToMistakes(paper, result, child);
          const msg = `已收入 ${added} 道错题${skipped ? `（跳过 ${skipped} 道已存在）` : ''}`;
          state.lastSaveToast = msg;
          showToastCallback(msg);
          syncPaperInlineSaveButtons(child);
          renderModalContent({ keepScroll: true });
        });
      }
      footerNodes.push(saveAllBtn);
    }

    if (wrongCount > 0) {
      const retryBtn = el('button', 'btn btn-primary', `一键重练错题（${wrongCount}）`);
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => {
        if (dialog.open) dialog.close();
        launchPaper({ grade: paper.grade, questionIds: result.wrongIds });
      });
      footerNodes.push(retryBtn);
    }

    footer.replaceChildren(...footerNodes);
  };

  renderModalContent({ keepScroll: false });
  dialog.replaceChildren(shell);
  if (!dialog.open && typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
  if (playSound) {
    playEncouragementSound(tierInfo.tier);
  }
}

async function handleSubmitPaper(paper, activeChild, { skipUnansweredCheck = false } = {}) {
  if (!paper) return;
  const child = getEffectiveChild(activeChild);
  if (state.gradeResult) {
    openScienceResultModal(paper, state.gradeResult, child, { playSound: false });
    return;
  }

  const unanswered = paper.questions.length - countAnswered();
  if (!skipUnansweredCheck && unanswered > 0 && confirmDialogCallback) {
    const confirmed = await confirmDialogCallback({
      title: '还有题目未作答',
      message: `还有 ${unanswered} 道题没有作答，未答题将按错题统计，确认现在交卷吗？`,
      cancelText: '回去补答',
      okText: '确认交卷',
      okVariant: 'primary'
    });
    if (!confirmed) return;
  }

  const result = gradeSciencePaper(paper, state.userAnswers);
  state.gradeResult = result;
  appendChildHistory(child, {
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
  state.resultModalFilter = 'wrong';
  state.lastSaveToast = '';
  rerender();
  openScienceResultModal(paper, result, child, { playSound: true });
}

// ==================== 对外生命周期接口 ====================

export function initScienceModule(arg) {
  if (typeof arg === 'function') {
    getActiveChildCallback = arg;
    return;
  }
  if (arg && typeof arg === 'object') {
    if ('store' in arg) storeRef = arg.store || null;
    if (typeof arg.getActiveChild === 'function') getActiveChildCallback = arg.getActiveChild;
    if (typeof arg.confirmDialog === 'function') confirmDialogCallback = arg.confirmDialog;
    if (typeof arg.onMistakesChanged === 'function') onMistakesChangedCallback = arg.onMistakesChanged;
    if (typeof arg.showToast === 'function') showToastCallback = arg.showToast;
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
  state.selectedGrade = resolved.grade;
  state.unitConfig = {
    unitIds: getUnitList(resolved.grade).map((u) => u.id),
    typeFilter: 'both',
    count: 15,
    order: 'unit_order'
  };
  state.compConfig = {
    typeFilter: 'both',
    count: 20
  };
  state.currentPaper = null;
  state.userAnswers = {};
  state.gradeResult = null;
  state.resultModalFilter = 'wrong';
  state.lastSaveToast = '';
  const firstUnit = getUnitList(resolved.grade)[0];
  state.expandedUnits = firstUnit ? new Set([firstUnit.id]) : new Set();
  if (typeof document !== 'undefined') {
    const cfgDlg = document.getElementById('dialog-science-config');
    if (cfgDlg && cfgDlg.open) cfgDlg.close();
    const resDlg = document.getElementById('dialog-science-result');
    if (resDlg && resDlg.open) resDlg.close();
    const unansDlg = document.getElementById('dialog-science-unanswered');
    if (unansDlg && unansDlg.open) unansDlg.close();
    closeScienceMoreMenus();
    document.body.classList.remove('is-science-exam-fullscreen');
  }
}

function getEffectiveChild(activeChild) {
  return activeChild || getActiveChildCallback() || null;
}

function rerender() {
  renderSciencePage(getActiveChildCallback());
}

function launchPaper(options = {}) {
  const fallbackMode = state.unitConfig.order === 'random' ? 'random' : 'unit_order';
  const mode = options.mode ?? fallbackMode;
  const targetGrade = options.grade === '3上' || options.grade === '4上' ? options.grade : state.selectedGrade;
  state.currentPaper = generateSciencePaper({
    grade: targetGrade,
    mode,
    unitId: options.unitId ?? 'all',
    unitIds: options.unitIds ?? (mode === 'comprehensive' ? null : state.unitConfig.unitIds),
    order: options.order ?? (mode === 'comprehensive' ? 'comprehensive' : state.unitConfig.order),
    typeFilter: options.typeFilter ?? (mode === 'comprehensive' ? state.compConfig.typeFilter : state.unitConfig.typeFilter),
    count: options.count ?? (mode === 'comprehensive' ? state.compConfig.count : state.unitConfig.count),
    questionIds: options.questionIds || null
  });
  state.userAnswers = {};
  state.gradeResult = null;
  state.resultModalFilter = 'wrong';
  state.lastSaveToast = '';
  state.activeSubtab = 'exam';
  rerender();
}

// ==================== 出题配置弹窗 ====================

function openScienceConfigModal(configKind = 'unit', preset = {}) {
  const dialog = typeof document !== 'undefined' ? document.getElementById('dialog-science-config') : null;
  if (!dialog) return;

  const isUnit = configKind === 'unit';
  const units = getUnitList(state.selectedGrade);
  const unitOrderMap = new Map(units.map((u) => [u.id, u.order]));
  const allUnitIds = units.map((u) => u.id);
  const gradeLabel = SCIENCE_GRADE_LABELS[state.selectedGrade] || state.selectedGrade;
  const gradeQuestions = SCIENCE_QUESTIONS.filter((q) => q.grade === state.selectedGrade);

  const normalizeIds = (ids) => {
    const valid = new Set(allUnitIds);
    const seen = new Set();
    return ids
      .filter((id) => valid.has(id) && !seen.has(id) && (seen.add(id), true))
      .sort((a, b) => (unitOrderMap.get(a) || 0) - (unitOrderMap.get(b) || 0));
  };

  let initialUnitIds = [];
  if (isUnit) {
    if (Array.isArray(preset.unitIds) && preset.unitIds.length > 0) {
      initialUnitIds = normalizeIds(preset.unitIds);
    } else if (Array.isArray(state.unitConfig.unitIds) && state.unitConfig.unitIds.length > 0) {
      initialUnitIds = normalizeIds(state.unitConfig.unitIds);
    }
    if (initialUnitIds.length === 0) {
      initialUnitIds = allUnitIds.slice();
    }
  }

  const draft = isUnit
    ? {
        unitIds: initialUnitIds,
        typeFilter: preset.typeFilter || state.unitConfig.typeFilter || 'both',
        count: preset.count ?? state.unitConfig.count ?? 15,
        order: preset.order || state.unitConfig.order || 'unit_order'
      }
    : {
        typeFilter: preset.typeFilter || state.compConfig.typeFilter || 'both',
        count: preset.count ?? state.compConfig.count ?? 20
      };

  const getFilteredPool = () => (
    draft.typeFilter === 'both'
      ? gradeQuestions
      : gradeQuestions.filter((q) => q.type === draft.typeFilter)
  );

  const hasUnfinishedAnswers = Boolean(state.currentPaper && !state.gradeResult && countAnswered() > 0);

  const renderModal = (preserveScroll = false) => {
    const prevBody = dialog.querySelector('.science-cfg-body');
    const prevScrollTop = preserveScroll && prevBody ? prevBody.scrollTop : 0;
    const prevFocusKey = preserveScroll && document.activeElement && dialog.contains(document.activeElement)
      ? document.activeElement.getAttribute('data-cfg-key')
      : null;

    const typePool = getFilteredPool();
    const unitAvailMap = new Map();
    for (const u of units) unitAvailMap.set(u.id, 0);
    for (const q of typePool) {
      unitAvailMap.set(q.unitId, (unitAvailMap.get(q.unitId) || 0) + 1);
    }

    const availableCount = isUnit
      ? draft.unitIds.reduce((sum, id) => sum + (unitAvailMap.get(id) || 0), 0)
      : typePool.length;
    const countExceedsPool = availableCount > 0 && draft.count !== 'all' && Number(draft.count) > availableCount;
    const effectiveCount = countExceedsPool ? 'all' : draft.count;
    const actualCount = effectiveCount === 'all'
      ? availableCount
      : Math.min(Number(effectiveCount), availableCount);

    const shell = el('div', 'science-cfg-shell');

    // Header
    const head = el('div', 'science-cfg-head');
    const headText = el('div', 'science-cfg-head-text');
    const titleEl = el('h2', 'science-cfg-title', isUnit ? '📚 按单元复习设置' : '🎯 综合复习设置');
    titleEl.id = 'science-config-modal-title';
    const subEl = el(
      'p',
      'science-cfg-sub',
      isUnit ? `${gradeLabel} · 自由勾选单元、题型、题量与出题顺序` : `${gradeLabel} · 全册均衡模拟期末试卷`
    );
    headText.append(titleEl, subEl);

    const closeBtn = createCloseIconButton('关闭设置弹窗', () => {
      if (dialog.open) dialog.close();
    });
    closeBtn.dataset.cfgKey = 'close';
    head.append(headText, closeBtn);
    shell.appendChild(head);

    // Body
    const body = el('div', 'science-cfg-body');

    const renderCountPills = (presets) => {
      const countPills = el('div', 'science-pill-group');
      presets.forEach((v) => {
        const isAll = v === 'all';
        const isDisabled = availableCount === 0 || (!isAll && v > availableCount);
        const isActive = availableCount > 0 && String(effectiveCount) === String(v) && !isDisabled;
        const label = isAll
          ? (availableCount > 0 ? `全部（${availableCount} 题）` : '全部')
          : `${v} 题`;
        const btn = el('button', `science-pill-btn${isActive ? ' is-active' : ''}`, label);
        btn.type = 'button';
        btn.dataset.cfgKey = `count-${v}`;
        btn.disabled = isDisabled;
        if (isDisabled && !isAll && availableCount > 0) {
          btn.title = `当前所选范围仅 ${availableCount} 题`;
        }
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          draft.count = v;
          renderModal(true);
        });
        countPills.appendChild(btn);
      });
      return countPills;
    };

    if (isUnit) {
      // 1. 选择单元
      const unitSec = el('div', 'science-cfg-section');
      const unitLabelRow = el('div', 'science-cfg-label-row');
      unitLabelRow.appendChild(
        el('span', 'science-cfg-label', `选择单元（已选 ${draft.unitIds.length} / ${units.length}）`)
      );
      const quickUnitBtns = el('div', 'science-cfg-quick-links');
      const selectAllBtn = el('button', 'science-cfg-text-btn', '全选');
      selectAllBtn.type = 'button';
      selectAllBtn.id = 'btn-science-cfg-select-all';
      selectAllBtn.dataset.cfgKey = 'select-all';
      selectAllBtn.disabled = draft.unitIds.length === units.length;
      selectAllBtn.addEventListener('click', () => {
        draft.unitIds = allUnitIds.slice();
        renderModal(true);
      });
      const clearAllBtn = el('button', 'science-cfg-text-btn', '清空');
      clearAllBtn.type = 'button';
      clearAllBtn.id = 'btn-science-cfg-clear-all';
      clearAllBtn.dataset.cfgKey = 'clear-all';
      clearAllBtn.disabled = draft.unitIds.length === 0;
      clearAllBtn.addEventListener('click', () => {
        draft.unitIds = [];
        renderModal(true);
      });
      quickUnitBtns.append(selectAllBtn, clearAllBtn);
      unitLabelRow.appendChild(quickUnitBtns);
      unitSec.appendChild(unitLabelRow);

      const grid = el('div', 'science-unit-check-grid');
      const selectedSet = new Set(draft.unitIds);
      units.forEach((u) => {
        const isChecked = selectedSet.has(u.id);
        const uAvail = unitAvailMap.get(u.id) || 0;
        const item = el('label', `science-unit-check-item${isChecked ? ' is-checked' : ''}`);
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'science-unit-checkbox';
        checkbox.dataset.cfgKey = `unit-${u.id}`;
        checkbox.checked = isChecked;
        checkbox.value = u.id;
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            if (!selectedSet.has(u.id)) {
              draft.unitIds = normalizeIds([...draft.unitIds, u.id]);
            }
          } else {
            draft.unitIds = draft.unitIds.filter((id) => id !== u.id);
          }
          renderModal(true);
        });
        const nameSpan = el('span', 'science-unit-check-name', u.title);
        const countSpan = el('span', 'science-unit-count', `${uAvail} 题`);
        item.append(checkbox, nameSpan, countSpan);
        grid.appendChild(item);
      });
      unitSec.appendChild(grid);
      body.appendChild(unitSec);

      // 2. 题型
      const typeSec = el('div', 'science-cfg-section');
      const typeLabelRow = el('div', 'science-cfg-label-row');
      typeLabelRow.appendChild(el('span', 'science-cfg-label', '题型'));
      const availBadge = el(
        'span',
        `science-cfg-avail-badge${availableCount === 0 ? ' is-empty' : ''}`,
        availableCount === 0 ? '当前范围共 0 题' : `当前范围共 ${availableCount} 题`
      );
      availBadge.id = 'science-cfg-avail-badge';
      typeLabelRow.appendChild(availBadge);
      typeSec.appendChild(typeLabelRow);

      const typePills = el('div', 'science-pill-group');
      [
        { v: 'both', t: '选择 + 填空' },
        { v: 'choice', t: '仅选择题' },
        { v: 'blank', t: '仅填空题' }
      ].forEach((it) => {
        const btn = el('button', `science-pill-btn${draft.typeFilter === it.v ? ' is-active' : ''}`, it.t);
        btn.type = 'button';
        btn.dataset.cfgKey = `type-${it.v}`;
        btn.addEventListener('click', () => {
          draft.typeFilter = it.v;
          renderModal(true);
        });
        typePills.appendChild(btn);
      });
      typeSec.appendChild(typePills);
      body.appendChild(typeSec);

      // 3. 题量
      const countSec = el('div', 'science-cfg-section');
      countSec.appendChild(el('span', 'science-cfg-label', '题量'));
      countSec.appendChild(renderCountPills([10, 15, 20, 'all']));
      if (countExceedsPool) {
        countSec.appendChild(
          el('p', 'science-cfg-hint is-emphasis', `当前所选范围仅 ${availableCount} 题，将自动出全部 ${availableCount} 题`)
        );
      }
      body.appendChild(countSec);

      // 4. 出题顺序
      const isMultiUnits = draft.unitIds.length > 1;
      const orderSec = el('div', 'science-cfg-section');
      orderSec.appendChild(el('span', 'science-cfg-label', '出题顺序'));
      const orderPills = el('div', 'science-pill-group');
      [
        { v: 'unit_order', t: isMultiUnits ? '按单元顺序' : '按题型顺序' },
        { v: 'random', t: '随机打乱' }
      ].forEach((it) => {
        const btn = el('button', `science-pill-btn${draft.order === it.v ? ' is-active' : ''}`, it.t);
        btn.type = 'button';
        btn.dataset.cfgKey = `order-${it.v}`;
        btn.addEventListener('click', () => {
          draft.order = it.v;
          renderModal(true);
        });
        orderPills.appendChild(btn);
      });
      orderSec.appendChild(orderPills);
      const isBalancedSubset = isMultiUnits && actualCount > 0 && actualCount < availableCount;
      const orderDesc = draft.order === 'random'
        ? `打乱题目顺序随机抽测${isBalancedSubset ? '，各已选单元均衡抽题' : ''}`
        : isMultiUnits
          ? `按单元先后分组排列，每单元内先选择后填空${isBalancedSubset ? '；各已选单元均衡抽题' : ''}`
          : '先选择题、后填空题，按知识点顺序排列';
      orderSec.appendChild(el('p', 'science-cfg-hint', orderDesc));
      body.appendChild(orderSec);
    } else {
      // 综合复习
      const infoBox = el(
        'div',
        'science-cfg-info-box',
        `模拟期末均衡覆盖全册 5 个主单元与专项学习，先选择题后填空题；当前范围共 ${availableCount} 题`
      );
      body.appendChild(infoBox);

      // 1. 题量
      const countSec = el('div', 'science-cfg-section');
      countSec.appendChild(el('span', 'science-cfg-label', '题量'));
      countSec.appendChild(renderCountPills([15, 20, 30, 'all']));
      if (countExceedsPool) {
        countSec.appendChild(
          el('p', 'science-cfg-hint is-emphasis', `当前所选范围仅 ${availableCount} 题，将自动出全部 ${availableCount} 题`)
        );
      }
      body.appendChild(countSec);

      // 2. 题型
      const typeSec = el('div', 'science-cfg-section');
      const typeLabelRow = el('div', 'science-cfg-label-row');
      typeLabelRow.appendChild(el('span', 'science-cfg-label', '题型'));
      const availBadge = el(
        'span',
        `science-cfg-avail-badge${availableCount === 0 ? ' is-empty' : ''}`,
        `当前范围共 ${availableCount} 题`
      );
      availBadge.id = 'science-cfg-avail-badge';
      typeLabelRow.appendChild(availBadge);
      typeSec.appendChild(typeLabelRow);

      const typePills = el('div', 'science-pill-group');
      [
        { v: 'both', t: '选择 + 填空' },
        { v: 'choice', t: '仅选择题' },
        { v: 'blank', t: '仅填空题' }
      ].forEach((it) => {
        const btn = el('button', `science-pill-btn${draft.typeFilter === it.v ? ' is-active' : ''}`, it.t);
        btn.type = 'button';
        btn.dataset.cfgKey = `type-${it.v}`;
        btn.addEventListener('click', () => {
          draft.typeFilter = it.v;
          renderModal(true);
        });
        typePills.appendChild(btn);
      });
      typeSec.appendChild(typePills);
      body.appendChild(typeSec);
    }

    // 未提交作答轻提示
    if (hasUnfinishedAnswers) {
      const notice = el('div', 'science-cfg-notice', '⚠️ 生成新卷将替换当前未提交的作答');
      notice.setAttribute('role', 'note');
      body.appendChild(notice);
    }

    shell.appendChild(body);

    // Footer
    const footer = el('div', 'science-cfg-footer');
    const cancelBtn = el('button', 'btn btn-secondary', '取消');
    cancelBtn.type = 'button';
    cancelBtn.dataset.cfgKey = 'cancel';
    cancelBtn.addEventListener('click', () => {
      if (dialog.open) dialog.close();
    });

    const isBlocked = (isUnit && draft.unitIds.length === 0) || actualCount === 0;
    const confirmLabel = (isUnit && draft.unitIds.length === 0)
      ? '请先选择至少 1 个单元'
      : actualCount === 0
        ? '当前范围暂无题目'
        : `开始出题（共 ${actualCount} 题）`;
    const confirmBtn = el('button', 'btn btn-primary', confirmLabel);
    confirmBtn.type = 'button';
    confirmBtn.id = 'btn-science-cfg-confirm';
    confirmBtn.dataset.cfgKey = 'confirm';
    confirmBtn.disabled = isBlocked;
    confirmBtn.addEventListener('click', () => {
      if (isBlocked) return;
      if (isUnit) {
        state.unitConfig = {
          unitIds: draft.unitIds.slice(),
          typeFilter: draft.typeFilter,
          count: effectiveCount,
          order: draft.order
        };
        if (dialog.open) dialog.close();
        launchPaper({
          mode: draft.order === 'random' ? 'random' : 'unit_order',
          unitIds: draft.unitIds.slice(),
          order: draft.order,
          typeFilter: draft.typeFilter,
          count: effectiveCount
        });
      } else {
        state.compConfig = {
          typeFilter: draft.typeFilter,
          count: effectiveCount
        };
        if (dialog.open) dialog.close();
        launchPaper({
          mode: 'comprehensive',
          typeFilter: draft.typeFilter,
          count: effectiveCount
        });
      }
      showToastCallback(`已生成新试卷（共 ${actualCount} 题）`);
    });

    footer.append(cancelBtn, confirmBtn);
    shell.appendChild(footer);

    dialog.replaceChildren(shell);
    if (preserveScroll) {
      body.scrollTop = prevScrollTop;
    }
    if (prevFocusKey) {
      const targetEl = dialog.querySelector(`[data-cfg-key="${prevFocusKey}"]`);
      if (targetEl && !targetEl.disabled) {
        targetEl.focus({ preventScroll: true });
      }
    }
  };

  renderModal(false);
  if (!dialog.open && typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
}

// ==================== 子视图渲染 ====================

function renderExamSubtab(activeChild) {
  ensureMoreMenuGlobalListeners();
  const wrap = el('div', 'science-exam-wrap');
  const child = getEffectiveChild(activeChild);
  const unitMap = getUnitMap(state.selectedGrade);

  // 1. 仅在未出卷时显示双模式入口栏 + 轻量特性条，避免做题期间误触
  if (!state.currentPaper) {
    const entryBar = el('div', 'science-entry-bar');

    const unitEntryBtn = el('button', 'science-entry-card is-unit');
    unitEntryBtn.type = 'button';
    unitEntryBtn.id = 'btn-science-open-unit-config';
    const unitTop = el('div', 'science-entry-top');
    const unitIcon = el('span', 'science-entry-icon', '📚');
    unitIcon.setAttribute('aria-hidden', 'true');
    unitTop.append(unitIcon, el('span', 'science-entry-tag', '精准查漏'));

    const unitText = el('div', 'science-entry-text');
    unitText.append(
      el('strong', 'science-entry-title', '按单元复习'),
      el('span', 'science-entry-desc', '自选 1 个或多个单元，自由搭配题型、题量与出题顺序')
    );

    const unitFooter = el('div', 'science-entry-footer');
    const unitArrow = el('span', 'science-entry-arrow', '→');
    unitArrow.setAttribute('aria-hidden', 'true');
    unitFooter.append(el('span', 'science-entry-cta', '开始组卷'), unitArrow);

    unitEntryBtn.append(unitTop, unitText, unitFooter);
    unitEntryBtn.addEventListener('click', () => openScienceConfigModal('unit'));

    const compEntryBtn = el('button', 'science-entry-card is-comp');
    compEntryBtn.type = 'button';
    compEntryBtn.id = 'btn-science-open-comp-config';
    const compTop = el('div', 'science-entry-top');
    const compIcon = el('span', 'science-entry-icon', '🎯');
    compIcon.setAttribute('aria-hidden', 'true');
    compTop.append(compIcon, el('span', 'science-entry-tag is-amber', '期末仿真'));

    const compText = el('div', 'science-entry-text');
    compText.append(
      el('strong', 'science-entry-title', '综合复习'),
      el('span', 'science-entry-desc', '覆盖全册知识点，均衡模拟期末试卷，支持自选题量与题型')
    );

    const compFooter = el('div', 'science-entry-footer');
    const compArrow = el('span', 'science-entry-arrow', '→');
    compArrow.setAttribute('aria-hidden', 'true');
    compFooter.append(el('span', 'science-entry-cta', '生成模拟卷'), compArrow);

    compEntryBtn.append(compTop, compText, compFooter);
    compEntryBtn.addEventListener('click', () => openScienceConfigModal('comprehensive'));

    entryBar.append(unitEntryBtn, compEntryBtn);
    wrap.appendChild(entryBar);

    const featureStrip = el('div', 'science-feature-strip');
    [
      '无需联网或配置 AI，打开即练',
      '交卷自动判分，错题一目了然',
      '支持 A4 排版打印纸质练习卷'
    ].forEach((txt) => {
      const item = el('div', 'science-feature-item');
      item.append(el('span', 'science-feature-dot'), el('span', '', txt));
      featureStrip.appendChild(item);
    });
    wrap.appendChild(featureStrip);
    return wrap;
  }

  // 2. 试卷区域（自动进入专注全屏）
  const paper = state.currentPaper;
  const isGraded = Boolean(state.gradeResult);
  const answeredCount = countAnswered();
  const totalCount = paper.questions.length;
  const isComplete = totalCount > 0 && answeredCount === totalCount;
  const regenInfo = canRegeneratePaper(paper);
  const canSaveMistakes = Boolean(storeRef && child?._id);

  const handleRegenerateClick = async () => {
    if (!regenInfo.ok) return;
    if (!isGraded && countAnswered() > 0 && confirmDialogCallback) {
      const ok = await confirmDialogCallback({
        title: '更换新试卷',
        message: '当前已有未提交的作答，换一套新卷后将清空已答内容，确定继续吗？',
        cancelText: '继续答题',
        okText: '确认换卷',
        okVariant: 'primary'
      });
      if (!ok) return;
    }
    if (paper.mode === 'comprehensive') {
      launchPaper({
        grade: paper.grade,
        mode: 'comprehensive',
        typeFilter: paper.typeFilter,
        count: paper.requestedCount ?? paper.questions.length
      });
    } else {
      launchPaper({
        grade: paper.grade,
        mode: paper.mode,
        unitIds: paper.unitIds,
        order: paper.order,
        typeFilter: paper.typeFilter,
        count: paper.requestedCount ?? paper.questions.length
      });
    }
    showToastCallback('已为你换好一套新卷');
  };

  const handleResetClick = async ({ skipConfirm = false } = {}) => {
    if (!skipConfirm && !isGraded && countAnswered() > 0 && confirmDialogCallback) {
      const ok = await confirmDialogCallback({
        title: '清空当前作答',
        message: `当前已作答 ${countAnswered()} 题，清空后无法恢复，确定重新开始吗？`,
        cancelText: '继续答题',
        okText: '确认清空',
        okVariant: 'danger'
      });
      if (!ok) return;
    }
    state.userAnswers = {};
    state.gradeResult = null;
    state.resultModalFilter = 'wrong';
    state.lastSaveToast = '';
    rerender();
    showToastCallback(skipConfirm ? '已重置本卷，可以重新作答' : '已清空作答，可以重新开始');
  };

  const paperCard = el('div', 'card science-paper-card is-fullscreen');

  // 试卷顶栏（精简防误触）
  const paperBar = el('div', 'science-paper-bar');
  const paperTitleWrap = el('div', 'science-paper-title-wrap');
  const backModesBtn = el('button', 'science-exit-btn');
  backModesBtn.type = 'button';
  backModesBtn.id = 'btn-science-back-to-modes';
  backModesBtn.setAttribute('aria-label', '退出答题');
  backModesBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg><span>退出答题</span>';
  backModesBtn.addEventListener('click', async () => {
    if (!isGraded && countAnswered() > 0 && confirmDialogCallback) {
      const ok = await confirmDialogCallback({
        title: '退出当前答题',
        message: `当前已作答 ${countAnswered()} 题尚未提交，退出后将清空作答并返回模式选择，确定退出吗？`,
        cancelText: '继续答题',
        okText: '确认退出',
        okVariant: 'danger'
      });
      if (!ok) return;
    }
    state.currentPaper = null;
    state.userAnswers = {};
    state.gradeResult = null;
    state.resultModalFilter = 'wrong';
    state.lastSaveToast = '';
    rerender();
  });
  paperTitleWrap.appendChild(backModesBtn);
  paperTitleWrap.appendChild(el('h3', 'science-paper-title', paper.title));

  const progressBadge = el('span', 'science-progress-badge');
  progressBadge.id = 'science-progress-badge';
  if (isGraded) {
    const toneClass = state.gradeResult.score >= 90 ? 'is-great' : state.gradeResult.score >= 70 ? 'is-good' : 'is-warn';
    progressBadge.className = `science-progress-badge is-graded ${toneClass}`;
    progressBadge.textContent = `已批改 · ${state.gradeResult.score} 分`;
  } else {
    progressBadge.textContent = `已答 ${answeredCount} / ${totalCount}`;
    if (isComplete) progressBadge.classList.add('is-complete');
  }
  paperTitleWrap.appendChild(progressBadge);
  paperBar.appendChild(paperTitleWrap);

  const paperActions = el('div', 'science-paper-actions');
  if (!isGraded) {
    const submitBtn = el('button', 'btn btn-primary btn-sm', '提交批改');
    submitBtn.type = 'button';
    submitBtn.id = 'btn-science-submit';
    submitBtn.addEventListener('click', () => requestSubmitPaper(paper, child));
    paperActions.appendChild(submitBtn);
  } else {
    const viewScoreBtn = el('button', 'btn btn-primary btn-sm', '🎉 查看成绩单');
    viewScoreBtn.type = 'button';
    viewScoreBtn.id = 'btn-science-view-score';
    viewScoreBtn.addEventListener('click', () => {
      openScienceResultModal(paper, state.gradeResult, child, { playSound: false });
    });
    paperActions.appendChild(viewScoreBtn);
  }

  // 辅助操作收进「更多 ⋯」下拉菜单，避免答题时误触
  const moreWrap = el('div', 'science-more-wrap');
  const moreBtn = el('button', 'btn btn-secondary btn-sm science-more-btn', '更多 ⋯');
  moreBtn.type = 'button';
  moreBtn.id = 'btn-science-more';
  moreBtn.setAttribute('aria-expanded', 'false');
  moreBtn.setAttribute('aria-haspopup', 'menu');

  const moreMenu = el('div', 'science-more-menu');
  moreMenu.id = 'science-more-menu';
  moreMenu.setAttribute('role', 'menu');
  moreMenu.hidden = true;

  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = moreMenu.hidden;
    closeScienceMoreMenus();
    moreMenu.hidden = !willOpen;
    moreBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  });

  const makeMenuItem = (label, onClick, { id = '', disabled = false, title = '' } = {}) => {
    const item = el('button', 'science-more-item', label);
    item.type = 'button';
    if (id) item.id = id;
    item.disabled = disabled;
    if (title) item.title = title;
    item.setAttribute('role', 'menuitem');
    item.addEventListener('click', () => {
      if (item.disabled) return;
      closeScienceMoreMenus();
      onClick();
    });
    return item;
  };

  if (paper.mode !== 'retry') {
    const regenItem = makeMenuItem('换一套卷', handleRegenerateClick, {
      id: 'science-more-regen',
      disabled: !regenInfo.ok,
      title: !regenInfo.ok ? regenInfo.reason : ''
    });
    moreMenu.appendChild(regenItem);
  }

  const resetItem = isGraded
    ? makeMenuItem('重做本卷', () => handleResetClick({ skipConfirm: true }), {
        id: 'science-more-reset'
      })
    : makeMenuItem('清空重做', () => handleResetClick({ skipConfirm: false }), {
        id: 'science-more-reset',
        disabled: answeredCount === 0,
        title: answeredCount === 0 ? '尚未作答' : '清空本卷所有作答重新开始'
      });

  const printItem = makeMenuItem('打印空白试卷', () => printSciencePaper(paper, child, false));
  const printAnsItem = makeMenuItem('打印含答案与解析', () => printSciencePaper(paper, child, true));

  const menuDivider = el('div', 'science-more-divider');
  menuDivider.setAttribute('role', 'separator');

  moreMenu.append(resetItem, menuDivider, printItem, printAnsItem);
  moreWrap.append(moreBtn, moreMenu);

  paperActions.appendChild(moreWrap);
  paperBar.appendChild(paperActions);
  paperCard.appendChild(paperBar);

  // 全屏主体：左题干滚动区 + 右固定答题卡（移动端顶部横向条）
  const examBody = el('div', 'science-exam-body');
  const examMain = el('div', 'science-exam-main');

  // 批改结果横幅
  const detailById = new Map();
  if (isGraded) {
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

    const bannerActions = el('div', 'science-result-banner-actions');
    const openModalBtn = el('button', 'btn btn-secondary btn-sm', '🎉 查看成绩单');
    openModalBtn.type = 'button';
    openModalBtn.id = 'btn-science-open-result-modal';
    openModalBtn.addEventListener('click', () => {
      openScienceResultModal(paper, state.gradeResult, child, { playSound: false });
    });
    bannerActions.appendChild(openModalBtn);

    if (r.wrongIds.length > 0) {
      const retryBtn = el('button', 'btn btn-primary btn-sm', `一键重练错题（${r.wrongIds.length}）`);
      retryBtn.type = 'button';
      retryBtn.id = 'btn-science-retry-wrong';
      retryBtn.addEventListener('click', () => {
        launchPaper({ grade: paper.grade, questionIds: r.wrongIds });
      });
      bannerActions.appendChild(retryBtn);
    }
    banner.appendChild(bannerActions);
    examMain.appendChild(banner);
  }

  // 题目列表
  const listEl = el('div', 'science-question-list');
  const distinctUnitsInPaper = new Set(paper.questions.map((q) => q.unitId)).size;
  const showUnitHeaders = paper.mode === 'unit_order' && distinctUnitsInPaper > 1;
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
    qCard.id = `science-q-card-${idx}`;

    const qHead = el('div', 'science-q-head');
    const qMeta = el('div', 'science-q-meta');
    qMeta.append(
      el('span', 'science-q-num', `第 ${idx + 1} 题`),
      el('span', 'science-q-type', q.type === 'choice' ? '选择题' : '填空题'),
      el('span', 'science-q-kp', q.kp)
    );
    qHead.appendChild(qMeta);
    if (detail) {
      const headRight = el('div', 'science-q-head-right');
      const statusText = detail.isCorrect ? '✓ 正确' : (!detail.userAnswer ? '○ 未作答' : '✗ 有误');
      headRight.appendChild(el('span', `science-q-verdict ${detail.isCorrect ? 'is-ok' : 'is-err'}`, statusText));
      if (!detail.isCorrect && canSaveMistakes) {
        const alreadySaved = isScienceQuestionSaved(storeRef, child, q);
        const saveOneBtn = el(
          'button',
          `science-save-one-btn${alreadySaved ? ' is-saved' : ''}`,
          alreadySaved ? '✓ 已收入错题本' : '+ 收入错题本'
        );
        saveOneBtn.type = 'button';
        saveOneBtn.dataset.paperSaveQid = q.id;
        saveOneBtn.disabled = alreadySaved;
        saveOneBtn.addEventListener('click', () => {
          if (saveOneBtn.disabled) return;
          const res = saveScienceMistake(storeRef, child, paper, q, detail);
          if (res.saved) {
            onMistakesChangedCallback();
            showToastCallback(`已将第 ${idx + 1} 题收入错题本`);
          } else if (res.duplicate) {
            showToastCallback(`第 ${idx + 1} 题已在错题本中`);
          }
          syncPaperInlineSaveButtons(child);
        });
        headRight.appendChild(saveOneBtn);
      }
      qHead.appendChild(headRight);
    }
    qCard.appendChild(qHead);

    qCard.appendChild(el('div', 'science-q-stem', q.stem));

    if (q.type === 'choice') {
      const optsWrap = el('div', 'science-options-grid');
      optsWrap.setAttribute('role', 'radiogroup');
      optsWrap.setAttribute('aria-label', `第 ${idx + 1} 题选项`);
      const optButtons = [];
      q.options.forEach((optText, oi) => {
        const letter = OPTION_LETTERS[oi];
        const btn = el('button', 'science-opt-btn');
        btn.type = 'button';
        btn.dataset.letter = letter;
        btn.setAttribute('role', 'radio');
        const selected = String(state.userAnswers[q.id] || '').toUpperCase() === letter;
        btn.setAttribute('aria-checked', selected ? 'true' : 'false');
        if (selected) btn.classList.add('is-selected');
        if (detail) {
          if (letter === q.answer) btn.classList.add('is-answer');
          else if (selected && !detail.isCorrect) btn.classList.add('is-wrong-pick');
        }
        btn.disabled = isGraded;
        btn.append(
          el('span', 'science-opt-letter', letter),
          el('span', 'science-opt-text', optText)
        );
        btn.addEventListener('click', () => {
          if (isGraded) return;
          state.userAnswers[q.id] = letter;
          optButtons.forEach((b) => {
            const isSel = b.dataset.letter === letter;
            b.classList.toggle('is-selected', isSel);
            b.setAttribute('aria-checked', isSel ? 'true' : 'false');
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
      input.value = state.userAnswers[q.id] || '';
      input.dataset.qid = q.id;
      input.disabled = isGraded;
      input.setAttribute('aria-label', `第 ${idx + 1} 题填空答案`);
      input.addEventListener('input', (e) => {
        if (isGraded) return;
        state.userAnswers[q.id] = e.target.value;
        updateProgressBadge();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const curIdx = blankInputs.indexOf(input);
          if (curIdx >= 0 && curIdx + 1 < blankInputs.length) {
            blankInputs[curIdx + 1].focus();
          } else {
            input.blur();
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

  blankInputs.forEach((input, i) => {
    if (isGraded) {
      input.placeholder = '未作答';
    } else if (i + 1 < blankInputs.length) {
      input.placeholder = '请输入填空答案（按回车跳下一空）';
    } else {
      input.placeholder = '请输入填空答案';
    }
  });

  examMain.appendChild(listEl);

  // 底部操作栏（区分作答态 / 阅卷态）
  const bottomBar = el('div', 'science-bottom-actions');
  if (!isGraded) {
    const submitBottomBtn = el(
      'button',
      'btn btn-primary',
      isComplete ? '全部答完，提交批改查看解析' : `提交批改查看解析（已答 ${answeredCount} / ${totalCount}）`
    );
    submitBottomBtn.type = 'button';
    submitBottomBtn.id = 'btn-science-submit-bottom';
    submitBottomBtn.addEventListener('click', () => requestSubmitPaper(paper, child));
    bottomBar.appendChild(submitBottomBtn);
  } else {
    const openModalBottomBtn = el('button', 'btn btn-secondary', '🎉 查看成绩单');
    openModalBottomBtn.type = 'button';
    openModalBottomBtn.addEventListener('click', () => {
      openScienceResultModal(paper, state.gradeResult, child, { playSound: false });
    });
    bottomBar.appendChild(openModalBottomBtn);

    const wrongLen = state.gradeResult.wrongIds.length;
    if (wrongLen > 0) {
      const retryBottomBtn = el('button', 'btn btn-primary', `一键重练错题（${wrongLen}）`);
      retryBottomBtn.type = 'button';
      retryBottomBtn.addEventListener('click', () => {
        launchPaper({ grade: paper.grade, questionIds: state.gradeResult.wrongIds });
      });
      bottomBar.appendChild(retryBottomBtn);
    }

    if (regenInfo.ok) {
      const regenBottomBtn = el('button', wrongLen === 0 ? 'btn btn-primary' : 'btn btn-secondary', '换一套新卷');
      regenBottomBtn.type = 'button';
      regenBottomBtn.addEventListener('click', handleRegenerateClick);
      bottomBar.appendChild(regenBottomBtn);
    }
  }
  examMain.appendChild(bottomBar);

  // 答题卡（显示已答 / 未答，批改后显示正确 / 错误）
  const sheet = el('aside', 'science-answer-sheet');
  sheet.setAttribute('aria-label', '答题卡');
  const sheetHead = el('div', 'science-sheet-head');
  sheetHead.appendChild(el('strong', 'science-sheet-title', '答题卡'));
  const sheetSummary = el(
    'span',
    'science-sheet-summary',
    isGraded
      ? `正确 ${state.gradeResult.correctCount} · 错误 ${state.gradeResult.total - state.gradeResult.correctCount}`
      : `已答 ${answeredCount} · 未答 ${totalCount - answeredCount}`
  );
  sheetSummary.id = 'science-sheet-summary';
  sheetHead.appendChild(sheetSummary);
  sheet.appendChild(sheetHead);

  const legend = el('div', 'science-sheet-legend');
  if (isGraded) {
    legend.append(
      el('span', 'legend-dot is-correct', '正确'),
      el('span', 'legend-dot is-wrong', '错误')
    );
  } else {
    legend.append(
      el('span', 'legend-dot is-answered', '已答'),
      el('span', 'legend-dot is-unanswered', '未答')
    );
  }
  sheet.appendChild(legend);

  const sheetGrid = el('div', 'science-sheet-grid');
  paper.questions.forEach((q, idx) => {
    const detail = detailById.get(q.id);
    const cls = ['science-sheet-btn'];
    if (detail) {
      cls.push(detail.isCorrect ? 'is-correct' : 'is-wrong');
    } else if (isQuestionAnswered(q)) {
      cls.push('is-answered');
    } else {
      cls.push('is-unanswered');
    }
    const numBtn = el('button', cls.join(' '), String(idx + 1));
    numBtn.type = 'button';
    numBtn.id = `science-sheet-btn-${idx}`;
    numBtn.setAttribute('aria-label', `第 ${idx + 1} 题`);
    numBtn.addEventListener('click', () => jumpToScienceQuestion(idx));
    sheetGrid.appendChild(numBtn);
  });
  sheet.appendChild(sheetGrid);

  examBody.append(examMain, sheet);
  paperCard.appendChild(examBody);

  wrap.appendChild(paperCard);
  return wrap;
}

function renderKeypointsSubtab() {
  const wrap = el('div', 'science-kp-wrap');
  const units = getUnitList(state.selectedGrade);

  const toolbar = el('div', 'science-kp-toolbar');
  const jumpWrap = el('div', 'science-kp-jump-wrap');
  jumpWrap.appendChild(el('span', 'science-kp-jump-label', '快速定位：'));
  const jumpRow = el('div', 'science-pill-group');
  units.forEach((u) => {
    const pillText = u.isSpecial ? u.title : `第${u.order}单元 · ${u.shortTitle}`;
    const isExpanded = state.expandedUnits.has(u.id);
    const chip = el('button', `science-pill-btn${isExpanded ? ' is-active' : ''}`, pillText);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      state.expandedUnits.add(u.id);
      rerender();
      requestAnimationFrame(() => {
        const target = document.getElementById(`sci-unit-${u.id}`);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    jumpRow.appendChild(chip);
  });
  jumpWrap.appendChild(jumpRow);
  toolbar.appendChild(jumpWrap);

  const toggleBtns = el('div', 'science-kp-toggle-btns');
  const expandAll = el('button', 'btn btn-ghost btn-xs', '全部展开');
  expandAll.type = 'button';
  expandAll.id = 'btn-science-kp-expand-all';
  expandAll.disabled = state.expandedUnits.size === units.length;
  expandAll.addEventListener('click', () => {
    units.forEach((u) => state.expandedUnits.add(u.id));
    rerender();
  });
  const collapseAll = el('button', 'btn btn-ghost btn-xs', '全部收起');
  collapseAll.type = 'button';
  collapseAll.id = 'btn-science-kp-collapse-all';
  collapseAll.disabled = state.expandedUnits.size === 0;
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
      openScienceConfigModal('unit', { unitIds: [u.id] });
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
    clearBtn.id = 'btn-science-clear-history';
    clearBtn.addEventListener('click', async () => {
      if (confirmDialogCallback) {
        const ok = await confirmDialogCallback({
          title: '清空答题记录',
          message: '将清空当前孩子的全部科学模拟答题记录，清空后无法恢复，确认继续吗？',
          cancelText: '取消',
          okText: '确认清空',
          okVariant: 'danger'
        });
        if (!ok) return;
      }
      clearChildHistory(activeChild);
      rerender();
      showToastCallback('已清空答题记录');
    });
    head.appendChild(clearBtn);
  }
  wrap.appendChild(head);

  if (history.length === 0) {
    const empty = el('div', 'card science-empty-card');
    empty.appendChild(el('h3', 'science-empty-title', '暂无答题记录'));
    empty.appendChild(el('p', 'science-empty-desc', '完成一套模拟试卷并点击“提交批改”后，成绩与错题记录会自动保存在这里。'));
    const goExamBtn = el('button', 'btn btn-primary btn-sm science-empty-cta', '去模拟组卷');
    goExamBtn.type = 'button';
    goExamBtn.addEventListener('click', () => {
      state.activeSubtab = 'exam';
      rerender();
    });
    empty.appendChild(goExamBtn);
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
    const actionSlot = el('div', 'science-history-action-slot');
    if (Array.isArray(rec.wrongIds) && rec.wrongIds.length > 0) {
      const retryBtn = el('button', 'btn btn-secondary btn-xs', `重练错题(${rec.wrongIds.length})`);
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', async () => {
        if (state.currentPaper && !state.gradeResult && countAnswered() > 0 && confirmDialogCallback) {
          const ok = await confirmDialogCallback({
            title: '切换为错题重练卷',
            message: '当前试卷还有未提交的作答，切换后将清空已答内容，确认继续吗？',
            cancelText: '继续答题',
            okText: '确认切换',
            okVariant: 'primary'
          });
          if (!ok) return;
        }
        launchPaper({ grade: rec.grade, questionIds: rec.wrongIds });
      });
      actionSlot.appendChild(retryBtn);
    } else {
      actionSlot.appendChild(el('span', 'science-history-perfect-pill', '✓ 全对'));
    }
    right.appendChild(actionSlot);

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
  state.selectedGrade = resolved.grade;

  const root = el('div', 'science-page');

  // 顶部标题与年级匹配栏
  const hero = el('header', 'page-header science-page-header');
  const titleGroup = el('div', 'science-title-group');
  const heading = el('h1', 'page-title', '科学模拟');
  heading.id = 'science-heading';
  titleGroup.appendChild(heading);

  const matchBadge = el('span', 'science-match-badge');
  const gradeLabel = SCIENCE_GRADE_LABELS[state.selectedGrade] || state.selectedGrade;
  if (resolved.supported) {
    matchBadge.textContent = gradeLabel;
  } else {
    matchBadge.textContent = `预览 · ${gradeLabel}`;
  }
  titleGroup.appendChild(matchBadge);
  hero.appendChild(titleGroup);
  hero.appendChild(el('span', 'science-offline-hint', '离线题库已就绪 · 自动判分可打印'));
  root.appendChild(hero);

  // 三段子页签
  const historyCount = getChildHistory(child).length;
  const subtabs = el('div', 'science-subtabs');
  subtabs.setAttribute('role', 'tablist');
  [
    { id: 'exam', label: '模拟组卷' },
    { id: 'keypoints', label: '考点速记' },
    { id: 'history', label: historyCount > 0 ? `答题记录 (${historyCount})` : '答题记录' }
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
  const isFullscreen = state.activeSubtab === 'exam' && Boolean(state.currentPaper);
  document.body.classList.toggle('is-science-exam-fullscreen', isFullscreen);
}
