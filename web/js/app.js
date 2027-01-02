// 主应用控制器：AI 自动识科与知识点分类、深度诊断分析、举一反三与可配置大模型引擎

import { store } from './store.js?v=116';
import {
  renderRichContent,
  richContentToPlainSummary,
  createRichEditor,
  registerRichMediaHandlers
} from './richtext.js';
import {
  renderMathFormulaEl,
  generateFunctionPlotSvg
} from './math-tools.js';
import {
  AI_PRESETS,
  fetchProviderModels,
  testAiConnection,
  recognizeMistakeImage,
  refineMistakeWithAi,
  generateWeaknessDiagnosis,
  generateMoreVariant,
  askMistakeTutor,
  gradePaperImage,
  extractStandardAnswers
} from './ai-service.js?v=116';
import {
  compressImageFile,
  rotateDataUrl90,
  generateDemoExamPhoto,
  cropImageRegion,
  createCropController,
  formatBytes,
  setupScratchpad
} from './image-utils.js';
import {
  initScienceModule,
  renderSciencePage,
  resetScienceStateForChild
} from './science-exam.js?v=116';

const REASON_COLORS = ['#22D3EE', '#3B82F6', '#818CF8', '#C084FC', '#34D399', '#F59E0B'];
const THEME_STORAGE_KEY = 'kids_learning_theme_v1';
const PAGE_TITLES = {
  capture: '拍错题',
  mistakes: '错题本',
  analytics: 'AI 诊断',
  reports: '学情报表',
  science: '科学模拟',
  children: '孩子管理',
  'ai-config': '大模型配置',
  settings: '系统设置',
  detail: '错题详情'
};

const CHILD_STORAGE_KEY = 'kids_mistakes_current_child_v1';

function loadSavedChildId() {
  try {
    return localStorage.getItem(CHILD_STORAGE_KEY) || 'child_01';
  } catch {
    return 'child_01';
  }
}

function saveSelectedChildId(id) {
  try {
    if (id) localStorage.setItem(CHILD_STORAGE_KEY, id);
    else localStorage.removeItem(CHILD_STORAGE_KEY);
  } catch {}
}

const state = {
  activePage: 'mistakes',
  currentChildId: loadSavedChildId(),

  // 错题本页状态
  mistakesSubjectId: 'all',
  mistakesKnowledgePoint: '',
  mistakesSemesterMode: 'current',
  mistakesChapterId: '',
  mistakesReason: '',
  mistakesStatus: 'pending',
  mistakesMoreOpen: false,
  mistakesPaperMode: false,
  mistakesSelectedIds: new Set(),

  // 拍错题页状态（pick -> crop -> review）
  captureStage: 'pick',
  captureImage: null,
  captureDraft: null,
  isRecognizing: false,
  cropDiagramMode: false,

  // AI 诊断页状态
  analyticsSemesterMode: 'current',
  analyticsSubjectId: 'all',
  isDiagnosing: false,
  diagStatus: null,

  // 学情报表页状态
  reportsSemesterMode: 'current',
  reportsSubjectId: 'all',

  // 举一反三 & 打印状态
  practiceSubjectId: 'all',
  practiceSelectedIds: new Set(),
  practiceSelectionInitialized: false,
  printSource: 'practice',
  printMode: 'paper',
  printDiagnosisReport: null,

  // 设置页状态
  settingsSubtab: 'kp',
  manageSubjectId: 'sub_math',

  // 详情页状态
  currentDetailId: null,
  detailReturnPage: 'mistakes',
  focusMode: false,
  detailTab: 'analysis',
  detailAnalysisUnlocked: false,
  detailScratchOpen: false,
  detailAiMessages: [],
  detailQuizPassedForCurrentView: false,
  detailQuizReviewCounted: false
};

let scratchpadCtrl = null;
let cropCtrl = null;
let reviewEditors = null;
let editEditors = null;
let progressToastTimer = null;

function showProgressToast(message) {
  const el = document.getElementById('progress-toast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  el.classList.add('is-visible');
  if (progressToastTimer) clearTimeout(progressToastTimer);
  progressToastTimer = setTimeout(() => {
    el.classList.remove('is-visible');
    el.hidden = true;
  }, 3200);
}

// ==================== 原生 <dialog> 辅助（遵循 dialog & light-dismiss-a-dialog） ====================
function initDialogFallbacks() {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => {
      queueMicrotask(() => {
        dialog.returnValue = '';
      });
    });
  }

  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.getAttribute('data-close-dialog'))?.close();
    });
  });
}

function askConfirm({ title = '确认操作', message, okText = '确认', cancelText = '取消', hideCancel = false, okVariant = 'danger' }) {
  const dialog = document.getElementById('dialog-confirm');
  const okBtn = document.getElementById('confirm-ok-btn');
  const cancelBtn = document.getElementById('confirm-cancel-btn') || dialog.querySelector('button[value="cancel"]');
  document.getElementById('confirm-dialog-title').textContent = title;
  document.getElementById('confirm-dialog-message').textContent = message;
  okBtn.textContent = okText;
  okBtn.className = `btn btn-${okVariant}`;
  if (cancelBtn) {
    cancelBtn.hidden = hideCancel;
    cancelBtn.textContent = cancelText;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      okBtn.removeEventListener('click', onOk);
      cancelBtn?.removeEventListener('click', onCancel);
      dialog.removeEventListener('close', onClose);
      if (dialog.open) dialog.close(result ? 'confirm' : 'cancel');
      resolve(result);
    };
    const onOk = (e) => {
      e.preventDefault();
      finish(true);
    };
    const onCancel = (e) => {
      e.preventDefault();
      finish(false);
    };
    const onClose = () => finish(dialog.returnValue === 'confirm');

    if (dialog.open) dialog.close();
    okBtn.addEventListener('click', onOk);
    cancelBtn?.addEventListener('click', onCancel);
    dialog.addEventListener('close', onClose);
    dialog.returnValue = '';
    dialog.showModal();
  });
}

function showNoticeDialog(message, title = '温馨提示') {
  return askConfirm({
    title,
    message: String(message || ''),
    okText: '知道了',
    hideCancel: true,
    okVariant: 'primary'
  });
}

function askPrompt({
  title = '输入内容',
  message = '请输入',
  defaultValue = '',
  placeholder = '',
  okText = '确认',
  cancelText = '取消'
} = {}) {
  const dialog = document.getElementById('dialog-prompt');
  const form = document.getElementById('form-prompt-dialog');
  const input = document.getElementById('prompt-dialog-input');
  const okBtn = document.getElementById('prompt-ok-btn');
  const cancelBtn = document.getElementById('prompt-cancel-btn');
  if (!dialog || !form || !input || !okBtn || !cancelBtn) {
    return Promise.resolve(null);
  }

  document.getElementById('prompt-dialog-title').textContent = title;
  document.getElementById('prompt-dialog-message').textContent = message;
  input.value = String(defaultValue ?? '');
  input.placeholder = String(placeholder ?? '');
  okBtn.textContent = okText;
  cancelBtn.textContent = cancelText;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      form.removeEventListener('submit', onSubmit);
      cancelBtn.removeEventListener('click', onCancel);
      dialog.removeEventListener('close', onClose);
      if (dialog.open) dialog.close(value !== null ? 'confirm' : 'cancel');
      resolve(value);
    };
    const onSubmit = (e) => {
      e.preventDefault();
      finish(input.value);
    };
    const onCancel = (e) => {
      e.preventDefault();
      finish(null);
    };
    const onClose = () => {
      finish(dialog.returnValue === 'confirm' ? input.value : null);
    };

    if (dialog.open) dialog.close();
    form.addEventListener('submit', onSubmit);
    cancelBtn.addEventListener('click', onCancel);
    dialog.addEventListener('close', onClose);
    dialog.returnValue = '';
    dialog.showModal();
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

function formatDate(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

// ==================== 全局孩子切换 & 页面路由 ====================
function getActiveChild() {
  const children = store.getChildren();
  return children.find((c) => c._id === state.currentChildId) || children[0] || null;
}

function syncGlobalChildSelects() {
  const children = store.getChildren();
  if (!children.some((c) => c._id === state.currentChildId)) {
    state.currentChildId = children[0]?._id || '';
    saveSelectedChildId(state.currentChildId);
  }

  const desktopSel = document.getElementById('global-child-select');
  const mobileSel = document.getElementById('mobile-child-select');

  [desktopSel, mobileSel].forEach((sel) => {
    if (!sel) return;
    sel.replaceChildren();
    for (const c of children) {
      const opt = document.createElement('option');
      opt.value = c._id;
      opt.textContent = `${c.name} · ${c.current_grade}${c.current_semester}`;
      if (c._id === state.currentChildId) opt.selected = true;
      sel.appendChild(opt);
    }
  });

  const activeChild = children.find((c) => c._id === state.currentChildId) || children[0];
  const initial = (activeChild?.name || '宝').slice(0, 1);
  const dAvatar = document.getElementById('desktop-child-avatar');
  const dName = document.getElementById('desktop-child-name');
  const dSub = document.getElementById('desktop-child-sub');
  const mAvatar = document.getElementById('mobile-child-avatar');
  const mName = document.getElementById('mobile-child-name');
  if (dAvatar) dAvatar.textContent = initial;
  if (dName) dName.textContent = activeChild?.name || '选择孩子';
  if (dSub) dSub.textContent = activeChild ? `${activeChild.current_grade}${activeChild.current_semester}` : '';
  if (mAvatar) mAvatar.textContent = initial;
  if (mName) mName.textContent = activeChild?.name || '选择孩子';

  ['desktop-child-menu', 'mobile-child-menu'].forEach((menuId) => {
    const menu = document.getElementById(menuId);
    if (!menu) return;
    menu.replaceChildren();
    for (const c of children) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `child-option-btn${c._id === state.currentChildId ? ' is-active' : ''}`;
      btn.dataset.childId = c._id;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', c._id === state.currentChildId ? 'true' : 'false');

      const av = document.createElement('span');
      av.className = 'child-avatar-dot';
      av.textContent = (c.name || '宝').slice(0, 1);

      const meta = document.createElement('span');
      meta.className = 'child-option-meta';
      const strong = document.createElement('strong');
      strong.textContent = c.name;
      const sub = document.createElement('span');
      sub.textContent = `${c.current_grade}${c.current_semester}`;
      meta.append(strong, sub);

      const chk = document.createElement('span');
      chk.className = 'child-option-check';
      chk.textContent = '✓';

      btn.append(av, meta, chk);
      menu.appendChild(btn);
    }
  });

  const pendingCount = store.getMistakes({
    childId: state.currentChildId,
    semesterMode: 'current',
    subjectId: 'all'
  }).filter((m) => m.status === 'pending').length;
  document.getElementById('nav-badge-pending').textContent = String(pendingCount);
}

function switchPage(pageName) {
  const prevPage = state.activePage;
  state.activePage = pageName;
  document.getElementById('mobile-page-title').textContent = PAGE_TITLES[pageName] || '知错智学';
  document.querySelector('.app-shell')?.classList.toggle('is-detail-fullscreen', pageName === 'detail');
  if (pageName !== 'science') {
    document.body.classList.remove('is-science-exam-fullscreen');
  }

  const navPage = pageName === 'detail' ? state.detailReturnPage || 'mistakes' : pageName;
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.dataset.page === navPage;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });

  document.querySelectorAll('.m-nav-btn').forEach((btn) => {
    const active =
      btn.dataset.page === navPage ||
      (btn.dataset.manageEntry === 'true' && (navPage === 'children' || navPage === 'ai-config' || navPage === 'settings'));
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });

  Object.keys(PAGE_TITLES).forEach((name) => {
    const view = document.getElementById(`page-${name}`);
    if (!view) return;
    const isCurrent = name === pageName;
    view.hidden = !isCurrent;
    view.classList.toggle('is-active', isCurrent);
  });

  renderCurrentPage();
  if (prevPage !== pageName && typeof window !== 'undefined') {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function renderCurrentPage() {
  syncGlobalChildSelects();
  if (state.activePage === 'mistakes') renderMistakesPage();
  if (state.activePage === 'capture') renderCapturePage();
  if (state.activePage === 'analytics') renderAnalyticsPage();
  if (state.activePage === 'reports') renderReportsPage();
  if (state.activePage === 'science') renderSciencePage(getActiveChild());
  if (state.activePage === 'practice') renderPracticePage();
  if (state.activePage === 'children') renderChildrenPage();
  if (state.activePage === 'ai-config') renderAiConfigPanel();
  if (state.activePage === 'settings') renderSettingsPage();
  if (state.activePage === 'detail' && state.currentDetailId) renderDetailView(state.currentDetailId);
}

// ==================== 页面 1: 错题本（多维知识点筛选） ====================
function renderMistakesPage() {
  const subjects = store.getSubjects();
  const subjSel = document.getElementById('mistakes-subject-select');
  subjSel.replaceChildren();
  [{ _id: 'all', name: '全部科目' }, ...subjects].forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s._id;
    opt.textContent = s.name;
    if (s._id === state.mistakesSubjectId) opt.selected = true;
    subjSel.appendChild(opt);
  });

  document.getElementById('mistakes-semester-select').value = state.mistakesSemesterMode;

  const scoped = store.getMistakes({
    childId: state.currentChildId,
    semesterMode: state.mistakesSemesterMode,
    subjectId: state.mistakesSubjectId
  });
  const analyzing = scoped.filter((m) => m.status === 'analyzing');
  const pendingAll = scoped.filter((m) => m.status === 'pending');
  const masteredAll = scoped.filter((m) => m.status === 'mastered');
  const baseForFacets = [...pendingAll, ...masteredAll];

  // 知识点下拉
  const kpCounts = new Map();
  for (const m of baseForFacets) {
    if (m.knowledge_point) {
      kpCounts.set(m.knowledge_point, (kpCounts.get(m.knowledge_point) || 0) + 1);
    }
  }
  const sortedKps = [...kpCounts.entries()].sort((a, b) => b[1] - a[1]);

  const kpSel = document.getElementById('mistakes-kp-select');
  kpSel.replaceChildren();
  const optAllKp = document.createElement('option');
  optAllKp.value = '';
  optAllKp.textContent = '全部知识点';
  kpSel.appendChild(optAllKp);
  for (const [kp, cnt] of sortedKps) {
    const opt = document.createElement('option');
    opt.value = kp;
    opt.textContent = `${kp} (${cnt})`;
    if (kp === state.mistakesKnowledgePoint) opt.selected = true;
    kpSel.appendChild(opt);
  }

  // 错因下拉
  const reasonSel = document.getElementById('mistakes-reason-select');
  reasonSel.replaceChildren();
  const optAllReason = document.createElement('option');
  optAllReason.value = '';
  optAllReason.textContent = '全部错因';
  reasonSel.appendChild(optAllReason);

  const uniqueReasons = new Set();
  for (const m of baseForFacets) {
    if (m.error_reason) uniqueReasons.add(m.error_reason);
  }
  for (const r of uniqueReasons) {
    const opt = document.createElement('option');
    opt.value = r;
    opt.textContent = r;
    if (r === state.mistakesReason) opt.selected = true;
    reasonSel.appendChild(opt);
  }

  // 折叠「更多筛选」面板状态同步
  const morePanel = document.getElementById('mistakes-more-panel');
  const moreBtn = document.getElementById('btn-mistakes-more-filter');
  const moreActiveCount =
    (state.mistakesSemesterMode !== 'current' ? 1 : 0) +
    (state.mistakesReason ? 1 : 0);
  morePanel.hidden = !state.mistakesMoreOpen;
  moreBtn.setAttribute('aria-expanded', String(state.mistakesMoreOpen));
  moreBtn.textContent = moreActiveCount > 0 ? `更多筛选 (${moreActiveCount})` : '更多筛选';

  document.getElementById('count-pending').textContent = String(pendingAll.length);
  document.getElementById('count-mastered').textContent = String(masteredAll.length);
  const papers = store.getPapers(state.currentChildId);
  const countPapersEl = document.getElementById('count-papers');
  if (countPapersEl) countPapersEl.textContent = String(papers.length);
  document.querySelectorAll('#mistakes-status-tabs .u-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.status === state.mistakesStatus);
  });

  renderAnalyzingBanner(analyzing);

  const chip = document.getElementById('active-filter-chip');
  const activeParts = [];
  if (state.mistakesKnowledgePoint) activeParts.push(`知识点：${state.mistakesKnowledgePoint}`);
  if (state.mistakesReason) activeParts.push(`错因：${state.mistakesReason}`);
  if (activeParts.length > 0) {
    chip.hidden = false;
    chip.replaceChildren();
    chip.appendChild(document.createTextNode(`${activeParts.join(' · ')} `));
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.textContent = '×';
    clearBtn.title = '清除筛选';
    clearBtn.addEventListener('click', () => {
      state.mistakesKnowledgePoint = '';
      state.mistakesChapterId = '';
      state.mistakesReason = '';
      renderMistakesPage();
    });
    chip.appendChild(clearBtn);
  } else {
    chip.hidden = true;
    chip.replaceChildren();
  }

  let list = state.mistakesStatus === 'pending' ? pendingAll : masteredAll;
  if (state.mistakesKnowledgePoint) list = list.filter((m) => m.knowledge_point === state.mistakesKnowledgePoint);
  if (state.mistakesChapterId) list = list.filter((m) => m.chapter_id === state.mistakesChapterId);
  if (state.mistakesReason) list = list.filter((m) => m.error_reason === state.mistakesReason);
  state.currentFilteredMistakes = list;

  // 批量组卷模式工具条同步
  const paperBar = document.getElementById('mistakes-paper-bar');
  const paperModeBtn = document.getElementById('btn-mistakes-paper-mode');
  paperBar.hidden = !state.mistakesPaperMode;
  paperModeBtn.classList.toggle('is-active', state.mistakesPaperMode);
  paperModeBtn.textContent = state.mistakesPaperMode ? '退出批量' : '批量 / 组卷';
  const selCnt = state.mistakesSelectedIds.size;
  document.getElementById('mistakes-paper-count').textContent = String(selCnt);
  document.getElementById('mistakes-paper-btn-count').textContent = String(selCnt);
  document.getElementById('btn-mistakes-open-print').disabled = selCnt === 0;
  const batchDelCntEl = document.getElementById('mistakes-batch-del-count');
  const batchDelBtn = document.getElementById('btn-mistakes-batch-delete');
  if (batchDelCntEl) batchDelCntEl.textContent = String(selCnt);
  if (batchDelBtn) batchDelBtn.disabled = selCnt === 0;

  const grid = document.getElementById('mistake-cards-grid');
  grid.replaceChildren();

  if (state.mistakesStatus === 'papers') {
    renderPapersTabList(grid, papers);
    return;
  }

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      state.mistakesStatus === 'pending'
        ? '当前筛选条件下没有待攻克错题，可点击右上角「拍一道错题」录入。'
        : '当前条件下还没有已攻克的错题。';
    grid.appendChild(empty);
    return;
  }

  const subjectsMap = new Map(subjects.map((s) => [s._id, s.name]));
  for (const m of list) {
    const isPaperSelected = state.mistakesPaperMode && state.mistakesSelectedIds.has(m._id);
    const card = document.createElement('article');
    card.className = `mistake-card is-clickable is-compact-apple${isPaperSelected ? ' is-paper-selected' : ''}`;
    card.dataset.subject = subjectsMap.get(m.subject_id) || '';
    card.addEventListener('click', () => {
      if (state.mistakesPaperMode) {
        if (state.mistakesSelectedIds.has(m._id)) state.mistakesSelectedIds.delete(m._id);
        else state.mistakesSelectedIds.add(m._id);
        renderMistakesPage();
        return;
      }
      openDetailDialog(m._id);
    });

    const mainRow = document.createElement('div');
    mainRow.className = 'mistake-card-main-row';

    const summary = document.createElement('p');
    summary.className = 'mistake-card-summary';
    summary.textContent = richContentToPlainSummary(m.question_md);

    mainRow.append(summary);

    if (state.mistakesPaperMode) {
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = `mistake-check-circle is-paper-check${isPaperSelected ? ' is-selected' : ''}`;
      checkBtn.title = isPaperSelected ? '取消选中' : '加入试卷';
      checkBtn.setAttribute('aria-label', checkBtn.title);
      checkBtn.innerHTML = isPaperSelected
        ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
        : '';
      mainRow.append(checkBtn);
    }

    const metaLine = document.createElement('div');
    metaLine.className = 'mistake-card-meta-quiet';
    const subjBadge = document.createElement('span');
    subjBadge.className = 'subj-pill-badge';
    subjBadge.dataset.subj = m.subject_id || '';
    subjBadge.textContent = subjectsMap.get(m.subject_id) || '综合';
    const metaParts = [
      m.knowledge_point || '综合知识点',
      m.error_reason || '',
      m.status === 'pending' && Number(m.correct_streak || 0) > 0 ? `巩固中 ${m.correct_streak}/2` : '',
      formatDate(m.created_at)
    ].filter(Boolean);
    metaLine.append(subjBadge, document.createTextNode(` · ${metaParts.join(' · ')}`));

    card.append(mainRow, metaLine);
    grid.appendChild(card);
  }
}

function renderAnalyzingBanner(analyzingList) {
  const banner = document.getElementById('analyzing-banner');
  if (analyzingList.length === 0) {
    banner.hidden = true;
    banner.replaceChildren();
    return;
  }
  banner.hidden = false;
  banner.replaceChildren();
  const dot = document.createElement('span');
  dot.className = 'pulse-dot';
  banner.append(
    dot,
    document.createTextNode(`AI 正在后台识别 ${analyzingList.length} 道错题的科目、知识点与解析（完成后销毁原图）...`)
  );
}

function renderPapersTabList(grid, papers) {
  if (!papers || papers.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '暂无已组试卷记录。点击右上角「批量 / 组卷」生成并打印 A4 试卷后，会自动保存在这里方便拍照 AI 批改。';
    grid.appendChild(empty);
    return;
  }

  for (const p of papers) {
    const card = document.createElement('article');
    card.className = 'paper-record-card';

    const head = document.createElement('div');
    head.className = 'paper-record-head';
    const info = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'paper-record-title';
    title.textContent = p.title;
    const meta = document.createElement('div');
    meta.className = 'paper-record-meta';
    const correctCnt = (p.results || []).filter((r) => r.is_correct).length;
    const wrongCnt = (p.results || []).filter((r) => !r.is_correct).length;
    meta.textContent = p.status === 'graded'
      ? `共 ${p.mistake_ids.length} 题 · ${formatDate(p.created_at)} 组卷 · 对 ${correctCnt} 错 ${wrongCnt}`
      : `共 ${p.mistake_ids.length} 题 · ${formatDate(p.created_at)} 组卷`;
    info.append(title, meta);

    const badge = document.createElement('span');
    badge.className = `paper-status-badge ${p.status === 'graded' ? 'is-graded' : 'is-pending'}`;
    badge.textContent = p.status === 'graded' ? '已批改' : '待批改';
    head.append(info, badge);

    const actions = document.createElement('div');
    actions.className = 'paper-record-actions';

    const gradeBtn = document.createElement('button');
    gradeBtn.type = 'button';
    gradeBtn.className = 'btn btn-primary btn-xs';
    gradeBtn.textContent = p.status === 'graded' ? '重新批改 / 查看结果' : '📷 拍照 AI 批改 / 录入';
    gradeBtn.addEventListener('click', () => openGradePaperDialog(p._id));

    const reprintBtn = document.createElement('button');
    reprintBtn.type = 'button';
    reprintBtn.className = 'btn btn-secondary btn-xs';
    reprintBtn.textContent = '重打试卷';
    reprintBtn.addEventListener('click', () => {
      state.printMode = 'paper';
      state.printSource = 'mistakes';
      state.mistakesSelectedIds = new Set(p.mistake_ids);
      state.currentPrintPaperSaved = true;
      renderPrintPaper();
      document.getElementById('dialog-print').showModal();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost btn-xs';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      const ok = await showConfirmDialog({ title: '删除试卷记录', message: `确定删除「${p.title}」的组卷记录吗？（不会删除原错题）`, okText: '删除' });
      if (ok) {
        store.deletePaper(p._id);
        renderMistakesPage();
      }
    });

    actions.append(gradeBtn, reprintBtn, delBtn);
    card.append(head, actions);
    grid.appendChild(card);
  }
}

function openGradePaperDialog(paperId) {
  const paper = store.getPaperById(paperId);
  if (!paper) return;
  state.activeGradePaper = paper;
  state.gradePhotos = [];
  state.gradePhotosDirty = false;
  const prevById = new Map((paper.results || []).map((r) => [r.mistake_id, r]));
  state.gradeDraftResults = paper.mistake_ids.map((id) => {
    const prev = prevById.get(id);
    return {
      mistake_id: id,
      is_correct: prev ? Boolean(prev.is_correct) : null,
      student_answer: prev?.student_answer || '',
      ai_comment: prev?.ai_comment || ''
    };
  });

  document.getElementById('grade-dialog-title').textContent = paper.title;
  document.getElementById('grade-paper-meta').textContent = `共 ${paper.mistake_ids.length} 题 · ${formatDate(paper.created_at)} 组卷`;
  document.getElementById('grade-ai-status').textContent = '可添加多页作答照片后点「开始 AI 批改」，或直接在下方手动勾选每题对错。';
  renderGradePhotosStrip();
  renderGradePaperRows();
  document.getElementById('dialog-grade-paper').showModal();
}

function updateGradeDialogButtons() {
  const photos = state.gradePhotos || [];
  const results = state.gradeDraftResults || [];
  const startBtn = document.getElementById('btn-start-ai-grade');
  const confirmBtn = document.getElementById('btn-confirm-grade-paper');

  if (startBtn) {
    startBtn.hidden = photos.length === 0;
    startBtn.textContent = state.gradePhotosDirty
      ? `开始 AI 批改 (${photos.length} 页)`
      : `重新 AI 批改 (${photos.length} 页)`;
    startBtn.classList.toggle('btn-primary', Boolean(state.gradePhotosDirty));
    startBtn.classList.toggle('btn-secondary', !state.gradePhotosDirty);
  }

  if (confirmBtn) {
    const hasUngradedPhotos = photos.length > 0 && state.gradePhotosDirty;
    const allMarked = results.length > 0 && results.every((r) => r.is_correct === true || r.is_correct === false);
    confirmBtn.disabled = hasUngradedPhotos || !allMarked;
    if (hasUngradedPhotos) {
      confirmBtn.textContent = '请先点上方「开始 AI 批改」';
    } else if (!allMarked) {
      const doneCnt = results.filter((r) => r.is_correct === true || r.is_correct === false).length;
      confirmBtn.textContent = `请先批改全部题目 (${doneCnt}/${results.length})`;
    } else {
      confirmBtn.textContent = '确认同步批改结果';
    }
  }
}

function renderGradePhotosStrip() {
  const strip = document.getElementById('grade-photos-strip');
  const photos = state.gradePhotos || [];
  updateGradeDialogButtons();
  if (!strip) return;
  strip.replaceChildren();
  strip.hidden = photos.length === 0;
  photos.forEach((dataUrl, idx) => {
    const card = document.createElement('div');
    card.className = 'grade-photo-item';
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = `作答照片第 ${idx + 1} 页`;
    const cap = document.createElement('span');
    cap.className = 'grade-photo-cap';
    cap.textContent = `第 ${idx + 1} 页`;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'grade-photo-remove';
    rm.textContent = '×';
    rm.title = '移除该页';
    rm.addEventListener('click', () => {
      state.gradePhotos.splice(idx, 1);
      state.gradePhotosDirty = state.gradePhotos.length > 0;
      renderGradePhotosStrip();
    });
    card.append(img, cap, rm);
    strip.appendChild(card);
  });
}

function renderGradePaperRows() {
  const box = document.getElementById('grade-paper-list');
  if (!box) return;
  box.replaceChildren();

  (state.gradeDraftResults || []).forEach((item, idx) => {
    const m = store.getMistakeById(item.mistake_id);
    const row = document.createElement('div');
    row.className = 'grade-q-row';

    const main = document.createElement('div');
    main.className = 'grade-q-main';
    const title = document.createElement('div');
    title.className = 'grade-q-title';
    title.textContent = m ? `${idx + 1}. ${richContentToPlainSummary(m.question_md)}` : `${idx + 1}. 题目已删除`;
    main.appendChild(title);

    if (item.student_answer || item.ai_comment) {
      const note = document.createElement('div');
      note.className = 'grade-q-ai-note';
      note.textContent = [item.student_answer ? `作答：${item.student_answer}` : '', item.ai_comment].filter(Boolean).join(' · ');
      main.appendChild(note);
    }

    const toggles = document.createElement('div');
    toggles.className = 'grade-toggle-group';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = `grade-toggle-btn is-correct${item.is_correct === true ? ' is-active' : ''}`;
    okBtn.textContent = '✅ 做对';
    okBtn.addEventListener('click', () => {
      item.is_correct = true;
      renderGradePaperRows();
    });

    const errBtn = document.createElement('button');
    errBtn.type = 'button';
    errBtn.className = `grade-toggle-btn is-wrong${item.is_correct === false ? ' is-active' : ''}`;
    errBtn.textContent = '❌ 做错';
    errBtn.addEventListener('click', () => {
      item.is_correct = false;
      renderGradePaperRows();
    });

    toggles.append(okBtn, errBtn);
    row.append(main, toggles);
    box.appendChild(row);
  });
  updateGradeDialogButtons();
}

async function addGradePaperFiles(fileList) {
  const statusEl = document.getElementById('grade-ai-status');
  const files = [...(fileList || [])].filter((f) => f && f.type.startsWith('image/'));
  if (files.length === 0) return;
  statusEl.textContent = `正在压缩 ${files.length} 页作答照片...`;
  if (!Array.isArray(state.gradePhotos)) state.gradePhotos = [];
  for (const f of files) {
    try {
      const { dataUrl } = await compressImageFile(f);
      state.gradePhotos.push(dataUrl);
    } catch { /* skip broken image */ }
  }
  state.gradePhotosDirty = state.gradePhotos.length > 0;
  renderGradePhotosStrip();
  statusEl.textContent = `已添加 ${state.gradePhotos.length} 页作答照片，请点击「开始 AI 批改」完成自动判卷。`;
}

async function runAiGradeOnPaper() {
  const statusEl = document.getElementById('grade-ai-status');
  const startBtn = document.getElementById('btn-start-ai-grade');
  const paper = state.activeGradePaper;
  const photos = state.gradePhotos || [];
  if (!paper || photos.length === 0) return;
  if (startBtn) startBtn.disabled = true;
  statusEl.textContent = `正在将 ${photos.length} 页作答照片提交 AI 批改，请稍候...`;
  try {
    const questions = (state.gradeDraftResults || []).map((r) => {
      const m = store.getMistakeById(r.mistake_id);
      return {
        mistake_id: r.mistake_id,
        question: m ? richContentToPlainSummary(m.question_md) : '',
        answer: m ? (m.analysis_md || '') : ''
      };
    });
    const resp = await gradePaperImage({
      imageDataUrls: photos,
      paperTitle: paper.title,
      questions
    });
    const list = Array.isArray(resp?.results) ? resp.results : [];
    const byId = new Map(list.map((r) => [r.mistake_id, r]));
    state.gradeDraftResults.forEach((item, idx) => {
      const matched = byId.get(item.mistake_id) || list[idx];
      if (!matched) return;
      item.is_correct = Boolean(matched.is_correct);
      item.student_answer = String(matched.student_answer || '');
      item.ai_comment = String(matched.ai_comment || '');
    });
    state.gradePhotosDirty = false;
    renderGradePhotosStrip();
    renderGradePaperRows();
    statusEl.textContent = 'AI 批改完成！请核对下方每题状态，确认无误后点击「确认同步批改结果」。';
  } catch (err) {
    statusEl.textContent = `AI 批改失败：${err.message}（可在下方直接手动勾选对错）`;
  } finally {
    if (startBtn) startBtn.disabled = false;
  }
}

// ==================== 页面 2: 拍错题（选图 -> 框选区域 -> 核对修改入库） ====================
function setCaptureStage(stage) {
  state.captureStage = stage;
  document.getElementById('capture-stage-pick').hidden = stage !== 'pick';
  document.getElementById('capture-stage-crop').hidden = stage !== 'crop';
  document.getElementById('capture-stage-review').hidden = stage !== 'review';

  // 识别进行中：原图已交给 AI，收起大图与框选工具，整卡切换为居中的识别处理态
  const isRecognizing = stage === 'crop' && state.isRecognizing;
  document.getElementById('capture-stage-crop')?.classList.toggle('is-recognizing', isRecognizing);
  const recogState = document.getElementById('capture-recognizing-state');
  if (recogState) recogState.hidden = !isRecognizing;

  const cancelDiagBtn = document.getElementById('btn-crop-cancel-diagram');
  const submitBtn = document.getElementById('btn-submit-crop');
  if (cancelDiagBtn) cancelDiagBtn.hidden = !state.cropDiagramMode;
  if (submitBtn && !state.isRecognizing) {
    submitBtn.textContent = state.cropDiagramMode ? '插入选中配图到题干' : '识别选中区域';
  }

  const stepOrder = ['pick', 'crop', 'review'];
  const currentIdx = stepOrder.indexOf(stage);
  document.querySelectorAll('#capture-stepper .capture-step-pill').forEach((pill) => {
    const idx = stepOrder.indexOf(pill.dataset.step);
    pill.classList.toggle('is-active', idx === currentIdx);
    pill.classList.toggle('is-done', idx >= 0 && idx < currentIdx);
  });
}

function populateModelProfileSelect(sel) {
  if (!sel) return;
  let cfg = store.getAiConfig();
  const isUserRole = document.body.classList.contains('is-user-role') || store.syncConfig?.role === 'user';

  if (isUserRole && cfg.mode === 'demo' && (cfg.profiles || []).length > 0) {
    const first = cfg.profiles[0];
    const firstModel = (first.models && first.models[0]) || first.textModel || first.visionModel || '';
    cfg = store.selectAiModel(first.id, firstModel) || cfg;
  }

  sel.replaceChildren();

  if (!isUserRole) {
    const demoOpt = document.createElement('option');
    demoOpt.value = 'demo';
    demoOpt.textContent = '本地演示模式';
    if (cfg.mode === 'demo') demoOpt.selected = true;
    sel.appendChild(demoOpt);
  }

  if (state.serverAiConfigured || cfg.mode === 'server') {
    const srvOpt = document.createElement('option');
    srvOpt.value = 'server';
    srvOpt.textContent = '云端托管大模型（免填 Key）';
    if (cfg.mode === 'server') srvOpt.selected = true;
    sel.appendChild(srvOpt);
  }

  for (const p of cfg.profiles || []) {
    const models = p.models?.length ? p.models : [p.textModel || p.visionModel].filter(Boolean);
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = `${p.id}::${m}`;
      opt.textContent = `${p.name} · ${m}`;
      if (cfg.mode === 'api' && cfg.activeProfileId === p.id && (cfg.activeModel === m || (!cfg.activeModel && m === models[0]))) {
        opt.selected = true;
      }
      sel.appendChild(opt);
    }
  }

  if (isUserRole && sel.options.length === 0) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '暂无可用模型（请管理员配置）';
    emptyOpt.disabled = true;
    emptyOpt.selected = true;
    sel.appendChild(emptyOpt);
  }
}

function renderCapturePage() {
  const cfg = store.getAiConfig();
  const aiPill = document.getElementById('capture-ai-pill');
  aiPill.textContent = cfg.mode === 'api' ? '管理模型' : (cfg.mode === 'server' ? '云端托管' : '配置 API');
  populateModelProfileSelect(document.getElementById('capture-model-select'));
  populateModelProfileSelect(document.getElementById('review-model-select'));

  setCaptureStage(state.captureStage);
}

function setCapturedImage(imgInfo) {
  state.cropDiagramMode = false;
  state.captureImage = imgInfo;
  if (!imgInfo) {
    document.getElementById('crop-source-img').removeAttribute('src');
    setCaptureStage('pick');
    return;
  }
  const imgEl = document.getElementById('crop-source-img');
  imgEl.src = imgInfo.dataUrl;
  setCaptureStage('crop');
  if (cropCtrl) cropCtrl.resetDefault();
}

async function handleImageSelected(file) {
  if (!file) return;
  const info = await compressImageFile(file, { maxEdge: 1600, quality: 0.88 });
  setCapturedImage(info);
}

function populateReviewSubFields(subjectId, _grade, _semester, currentKp, _currentChapId, currentReason) {
  const subject = store.getSubjectById(subjectId);
  const kpList = document.getElementById('review-kp-datalist');
  kpList.replaceChildren();
  for (const kp of subject?.knowledge_points || []) {
    const opt = document.createElement('option');
    opt.value = kp;
    kpList.appendChild(opt);
  }
  if (currentKp !== undefined) {
    document.getElementById('review-kp-input').value = currentKp;
  }

  const reasonSel = document.getElementById('review-reason-select');
  reasonSel.replaceChildren();
  for (const r of subject?.error_reasons || []) {
    const opt = document.createElement('option');
    opt.value = r;
    opt.textContent = r;
    if (r === currentReason) opt.selected = true;
    reasonSel.appendChild(opt);
  }
}

function updateReviewCharCount() {
  const editorEl = document.querySelector('#review-question-editor .rte-editor');
  const counter = document.getElementById('review-question-count');
  if (!editorEl || !counter) return;
  const count = (editorEl.textContent || '').replace(/\s/g, '').length;
  counter.textContent = `共 ${count} 字 · 可直接修改`;
}

function openReviewStage({ croppedInfo, result, child, errorMsg = '' }) {
  state.captureDraft = { croppedInfo, result, child };

  document.getElementById('review-crop-thumb').src = croppedInfo.dataUrl;
  document.getElementById('review-crop-size').textContent =
    `${croppedInfo.width}×${croppedInfo.height} · ${formatBytes(croppedInfo.compressedBytes)}`;

  if (errorMsg) {
    document.getElementById('review-stage-title').textContent = 'AI 识别遇到问题，可手动补充后入库';
    document.getElementById('review-stage-sub').textContent = errorMsg;
  } else {
    document.getElementById('review-stage-title').textContent = '核对与修改识别内容';
    document.getElementById('review-stage-sub').textContent = '以下所有分类、题干和解析均可直接修改，确认后再入库。';
  }

  const subjSel = document.getElementById('review-subject-select');
  subjSel.replaceChildren();
  for (const s of store.getSubjects()) {
    const opt = document.createElement('option');
    opt.value = s._id;
    opt.textContent = s.name;
    if (s._id === result.subject_id) opt.selected = true;
    subjSel.appendChild(opt);
  }

  document.getElementById('review-difficulty-select').value = result.difficulty || '中等';
  populateReviewSubFields(
    result.subject_id,
    child.current_grade,
    child.current_semester,
    result.knowledge_point || '',
    result.chapter_id || '',
    result.error_reason || ''
  );

  reviewEditors.question.setValue(result.question_md || '');
  updateReviewCharCount();
  document.getElementById('review-wrong-note').value = result.wrong_note || '';
  const revStdInput = document.getElementById('review-standard-answers');
  if (revStdInput) revStdInput.value = formatStandardAnswersInput(result.standard_answers);

  setCaptureStage('review');
}

async function submitCropForRecognition() {
  if (!state.captureImage || !cropCtrl || state.isRecognizing) return;
  const rect = cropCtrl.getRect();

  if (state.cropDiagramMode) {
    const cropped = await cropImageRegion(state.captureImage.dataUrl, rect, { maxEdge: 640, quality: 0.82 });
    state.cropDiagramMode = false;
    setCaptureStage('review');
    reviewEditors.question.insertHtml(`<p><img class="question-figure-img" src="${cropped.dataUrl}" alt="题目配图"></p><p><br></p>`);
    updateReviewCharCount();
    return;
  }

  const child = store.getChildById(state.currentChildId);
  const subjects = store.getSubjects();
  const chapters = store.getChapters();

  const btn = document.getElementById('btn-submit-crop');
  const recogDetail = document.getElementById('capture-recognizing-detail');
  const recogModel = document.getElementById('capture-recognizing-model');
  const recogElapsed = document.getElementById('capture-recognizing-elapsed');
  const cfg = store.getAiConfig();
  const activeModelName = cfg.mode === 'api' ? (cfg.activeModel || cfg.visionModel || '视觉模型') : (cfg.mode === 'server' ? '云端托管模型' : '演示识图引擎');
  const startMs = Date.now();
  const setStatus = (detail, sec) => {
    if (recogDetail) recogDetail.textContent = detail;
    if (recogElapsed) recogElapsed.textContent = String(sec);
  };

  state.isRecognizing = true;
  setCaptureStage('crop'); // 刷新 is-recognizing 状态：收起大图与框选工具，显示居中处理态
  btn.disabled = true;
  btn.textContent = 'AI 解析中...';
  if (recogModel) recogModel.textContent = activeModelName;
  setStatus('正在压缩裁剪选中区域…', 0);

  let timerId = null;
  try {
    const cropped = await cropImageRegion(state.captureImage.dataUrl, rect, { maxEdge: 1080, quality: 0.86 });
    setStatus('正在识别学科、知识点与题目解析…', 0);
    timerId = setInterval(() => {
      const sec = Math.floor((Date.now() - startMs) / 1000);
      setStatus('正在识别学科、知识点与题目解析…', sec);
    }, 1000);
    const result = await recognizeMistakeImage({
      imageDataUrl: cropped.dataUrl,
      demoSubjectHint: state.captureImage.demoSubject,
      child,
      subjects,
      chapters
    });
    openReviewStage({ croppedInfo: cropped, result, child });
  } catch (err) {
    const fallbackCropped = await cropImageRegion(state.captureImage.dataUrl, rect, { maxEdge: 1080, quality: 0.86 }).catch(
      () => state.captureImage
    );
    const fallbackSubj = subjects[0]._id;
    openReviewStage({
      croppedInfo: fallbackCropped,
      child,
      errorMsg: `接口提示：${err.message}`,
      result: {
        subject_id: fallbackSubj,
        knowledge_point: '待补充知识点',
        chapter_id: '',
        error_reason: store.getSubjectById(fallbackSubj)?.error_reasons?.[0] || '概念/算理不清',
        difficulty: '中等',
        ai_detected: false,
        question_md: '',
        wrong_note: '',
        analysis_md: '',
        variant_question_md: '',
        variant_answer_md: ''
      }
    });
  } finally {
    if (timerId) clearInterval(timerId);
    state.isRecognizing = false;
    setCaptureStage(state.captureStage); // 复原裁剪卡片：收起居中处理态、恢复框选大图与按钮
    btn.disabled = false;
    btn.textContent = '识别选中区域';
  }
}

function saveReviewedCapture(keepSourceForNext = false) {
  const draft = state.captureDraft;
  if (!draft) return;

  // 用最新孩子档案做学期快照：识别过程中若家长改过年级/学期，
  // 旧快照会被错题本的「本学期」筛选挡掉，看起来就像没入库。
  const child = store.getChildById(draft.child._id) || draft.child;
  const saved = store.createMistake({
    child_id: child._id,
    grade_snapshot: child.current_grade,
    semester_snapshot: child.current_semester,
    subject_id: document.getElementById('review-subject-select').value,
    knowledge_point: document.getElementById('review-kp-input').value.trim() || '综合知识点',
    difficulty: document.getElementById('review-difficulty-select').value,
    chapter_id: '',
    chapter_title: '综合',
    error_reason: document.getElementById('review-reason-select').value,
    stuck_tags: Array.isArray(draft.result?.stuck_tags) ? draft.result.stuck_tags : [],
    ai_detected: Boolean(draft.result?.ai_detected),
    question_md: reviewEditors.question.getValue() || '<p>（未填写题干）</p>',
    wrong_note: document.getElementById('review-wrong-note').value.trim(),
    standard_answers: parseStandardAnswersInput(document.getElementById('review-standard-answers')?.value || ''),
    analysis_md: draft.result?.analysis_md || '',
    variant_question_md: draft.result?.variant_question_md || '',
    variant_answer_md: draft.result?.variant_answer_md || ''
  });

  state.captureDraft = null;
  document.getElementById('review-crop-thumb').removeAttribute('src');
  // 草稿绑定的孩子就是本次归档对象：识别期间若切换过孩子，切回错题本才看得到刚入库的题
  state.currentChildId = saved.child_id;
  syncGlobalChildSelects();

  const subjName = store.getSubjectById(saved.subject_id)?.name || '';
  const toast = document.getElementById('capture-toast-bar');
  toast.hidden = false;
  toast.replaceChildren();
  const msg = document.createElement('span');
  msg.textContent = `已入库：${child.name ? `${child.name} · ` : ''}${subjName} · ${saved.knowledge_point}（原图已销毁）。`;
  const goBtn = document.createElement('button');
  goBtn.type = 'button';
  goBtn.className = 'btn btn-secondary btn-xs';
  goBtn.textContent = '去错题本查看';
  goBtn.addEventListener('click', () => {
    // 清空上一次遗留的筛选条件，否则新录入的错题会被旧的知识点/错因/章节筛选挡住
    state.mistakesSubjectId = 'all';
    state.mistakesStatus = 'pending';
    state.mistakesKnowledgePoint = '';
    state.mistakesChapterId = '';
    state.mistakesReason = '';
    state.mistakesSemesterMode = 'current';
    state.mistakesPaperMode = false;
    state.mistakesSelectedIds.clear();
    switchPage('mistakes');
  });
  toast.append(msg, goBtn);

  if (keepSourceForNext && state.captureImage) {
    setCaptureStage('crop');
    if (cropCtrl) cropCtrl.resetDefault();
  } else {
    setCapturedImage(null);
  }
  renderCapturePage();
}

// ==================== 页面 3: AI 诊断分析 ====================
function renderDiagStatusBar() {
  const bar = document.getElementById('ai-diag-status-bar');
  if (!bar) return;
  if (!state.diagStatus) {
    bar.hidden = true;
    bar.className = 'ai-diag-status-bar';
    bar.replaceChildren();
    return;
  }
  bar.hidden = false;
  bar.className = `ai-diag-status-bar is-${state.diagStatus.type}`;
  bar.replaceChildren();
  if (state.diagStatus.type === 'running') {
    const dot = document.createElement('span');
    dot.className = 'pulse-dot';
    bar.append(dot, document.createTextNode(state.diagStatus.text));
  } else {
    bar.textContent = state.diagStatus.text;
  }
}

function renderAiDiagnosisBlock(child, scopedMistakes) {
  const cfg = store.getAiConfig();
  const report = store.getLatestAiReport(child._id, state.analyticsSubjectId);
  const tagEl = document.getElementById('ai-diag-model-tag');
  const metaEl = document.getElementById('ai-diag-meta');
  const bodyEl = document.getElementById('ai-diagnosis-body');
  const runBtn = document.getElementById('btn-run-ai-diagnosis');
  const printDiagBtn = document.getElementById('btn-print-diagnosis');

  tagEl.textContent =
    cfg.mode === 'api'
      ? `API · ${cfg.activeModel || cfg.textModel}`
      : (cfg.mode === 'server' ? '云端托管大模型' : '演示 AI 诊断');
  populateModelProfileSelect(document.getElementById('analytics-model-select'));
  runBtn.disabled = state.isDiagnosing;
  runBtn.textContent = state.isDiagnosing ? '分析中...' : '重新诊断';
  if (printDiagBtn) printDiagBtn.hidden = !report;
  renderDiagStatusBar();

  bodyEl.replaceChildren();
  if (!report) {
    const subjName = state.analyticsSubjectId === 'all'
      ? '全部学科'
      : store.getSubjectById(state.analyticsSubjectId)?.name || '当前学科';
    metaEl.textContent = `暂无「${subjName}」诊断报告，点击右侧按钮生成针对性分析。`;
    return;
  }

  const metaParts = [`最近诊断：${formatDate(report.created_at)}`, report.scope_label];
  if (report.stats_meta) {
    const { total_pending: tp, sampled_count: sc } = report.stats_meta;
    metaParts.push(sc < tp ? `全量统计 ${tp} 题 · 分层精析 ${sc} 题` : `全量分析 ${tp} 题`);
  }
  metaEl.textContent = metaParts.join(' · ');

  const pendingCount = scopedMistakes.filter((m) => m.status === 'pending').length;

  // 1. 核心结论区（左侧待攻克徽章 + 右侧结论）
  const summaryBox = document.createElement('div');
  summaryBox.className = 'ai-summary-box';

  const statBadge = document.createElement('div');
  statBadge.className = `ai-stat-badge${pendingCount === 0 ? ' is-clear' : ''}`;
  const statNum = document.createElement('div');
  statNum.className = 'ai-stat-num';
  statNum.textContent = `${pendingCount} 道`;
  const statLbl = document.createElement('div');
  statLbl.className = 'ai-stat-label';
  statLbl.textContent = pendingCount === 0 ? '全部已攻克' : '待攻克错题';
  statBadge.append(statNum, statLbl);

  const summaryText = document.createElement('div');
  summaryText.className = 'ai-summary-text';
  summaryText.textContent = report.summary;

  summaryBox.append(statBadge, summaryText);
  bodyEl.appendChild(summaryBox);

  // 2. 核心薄弱根因（高优先 + 可折叠次要巩固项）
  if (Array.isArray(report.root_causes) && report.root_causes.length > 0) {
    const causes = report.root_causes.slice(0, 4);
    let highCauses = causes.filter((rc) => rc.severity === 'high');
    let secondaryCauses = causes.filter((rc) => rc.severity !== 'high');
    if (highCauses.length === 0) {
      highCauses = causes.slice(0, 2);
      secondaryCauses = causes.slice(2);
    }

    const weakTitle = document.createElement('div');
    weakTitle.className = 'ai-diag-sec-title';
    const weakDot = document.createElement('span');
    weakDot.className = 'ai-diag-sec-dot';
    weakTitle.append(weakDot, document.createTextNode('核心薄弱根因（高优先突破）'));
    bodyEl.appendChild(weakTitle);

    const kpSet = new Set(scopedMistakes.map((m) => m.knowledge_point).filter(Boolean));
    const renderCauseRow = (rc, isSecondary = false) => {
      const row = document.createElement('div');
      row.className = 'ai-cause-item';

      const head = document.createElement('div');
      head.className = 'ai-cause-header';
      const headLeft = document.createElement('div');
      headLeft.className = 'ai-cause-header-left';
      if (!isSecondary) {
        const sev = document.createElement('span');
        sev.className = 'ai-tag-high';
        sev.textContent = '高优先';
        headLeft.appendChild(sev);
      }
      const t = document.createElement('span');
      t.className = 'ai-cause-title';
      t.textContent = rc.title;
      headLeft.appendChild(t);

      const filterBtn = document.createElement('button');
      filterBtn.type = 'button';
      filterBtn.className = 'btn btn-ghost btn-xs';
      filterBtn.textContent = '查看错题 →';
      filterBtn.addEventListener('click', () => {
        state.mistakesSubjectId = state.analyticsSubjectId;
        state.mistakesSemesterMode = state.analyticsSemesterMode;
        state.mistakesKnowledgePoint = rc.knowledge_point && kpSet.has(rc.knowledge_point) ? rc.knowledge_point : '';
        state.mistakesChapterId = '';
        state.mistakesReason = '';
        state.mistakesStatus = 'pending';
        switchPage('mistakes');
      });

      head.append(headLeft, filterBtn);
      row.appendChild(head);

      const detail = document.createElement('div');
      detail.className = 'ai-cause-detail';
      if (rc.cause || rc.adjustment) {
        if (rc.cause) {
          const p = document.createElement('div');
          const lbl = document.createElement('span');
          lbl.className = 'ai-cause-symptom';
          lbl.textContent = '症结：';
          p.append(lbl, document.createTextNode(rc.cause));
          detail.appendChild(p);
        }
        if (rc.adjustment) {
          const p = document.createElement('div');
          const lbl = document.createElement('span');
          lbl.className = 'ai-cause-action';
          lbl.textContent = '微动作：';
          p.append(lbl, document.createTextNode(rc.adjustment));
          detail.appendChild(p);
        }
      } else if (rc.detail) {
        detail.textContent = rc.detail;
      }
      row.appendChild(detail);
      return row;
    };

    const highList = document.createElement('div');
    highList.className = 'ai-cause-list';
    highCauses.forEach((rc) => highList.appendChild(renderCauseRow(rc, false)));
    bodyEl.appendChild(highList);

    if (secondaryCauses.length > 0) {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'ai-toggle-secondary';
      toggleBtn.textContent = `▸ 展开次要巩固项（${secondaryCauses.length} 项）`;

      const secList = document.createElement('div');
      secList.className = 'ai-secondary-list';
      secList.hidden = true;
      secondaryCauses.forEach((rc) => secList.appendChild(renderCauseRow(rc, true)));

      toggleBtn.addEventListener('click', () => {
        const nextHidden = !secList.hidden;
        secList.hidden = nextHidden;
        toggleBtn.textContent = nextHidden
          ? `▸ 展开次要巩固项（${secondaryCauses.length} 项）`
          : '▾ 收起次要巩固项';
      });

      bodyEl.append(toggleBtn, secList);
    }
  }

  // 3. 本周靶向练习清单（可交互任务队列）
  const validTargetIds = (report.target_mistake_ids || []).filter((id) =>
    scopedMistakes.some((m) => m._id === id)
  );
  const idsToShow = validTargetIds.length > 0
    ? validTargetIds
    : scopedMistakes.filter((m) => m.status === 'pending').slice(0, 4).map((m) => m._id);

  const taskItems = Array.isArray(report.tasks) && report.tasks.length > 0
    ? report.tasks
    : (Array.isArray(report.action_plan) && report.action_plan.length > 0
        ? [
            {
              id: 'task_1',
              type: 'redo',
              title: `任务 1：原题重做 · 摸底过关（${Math.max(1, Math.min(2, idsToShow.length))} 道）`,
              chips: scopedMistakes.filter((m) => idsToShow.includes(m._id)).slice(0, 2).map((m, i) => `#${i + 1} ${m.knowledge_point || '错题'}`),
              rule: report.action_plan[0] || '独立重做核心错题并口述思路',
              btn_label: '开始重做 →',
              requires_prev: false
            },
            {
              id: 'task_2',
              type: 'variant',
              title: '任务 2：薄弱项变式巩固 · 专项突破',
              chips: ['同类型变式训练'],
              rule: report.action_plan[1] || '完成对应变式题并核对解题步骤',
              btn_label: '开始练习 →',
              requires_prev: false
            },
            {
              id: 'task_3',
              type: 'verify',
              title: `任务 3：综合混合验收 · 摘帽测试（${Math.max(1, idsToShow.length)} 道）`,
              chips: ['限时独立作答', '回代验算'],
              rule: report.action_plan[report.action_plan.length - 1] || '连续做对 2 次即可自动标记为已攻克',
              btn_label: '开始验收 →',
              requires_prev: true
            }
          ]
        : []);

  if (taskItems.length > 0 || idsToShow.length > 0) {
    const planTitle = document.createElement('div');
    planTitle.className = 'ai-diag-sec-title';
    const planDot = document.createElement('span');
    planDot.className = 'ai-diag-sec-dot is-green';
    planTitle.append(planDot, document.createTextNode(`本周靶向练习清单（共 ${taskItems.length} 项）`));
    bodyEl.appendChild(planTitle);

    const taskListEl = document.createElement('div');
    taskListEl.className = 'ai-task-list';
    bodyEl.appendChild(taskListEl);

    const footerActions = document.createElement('div');
    footerActions.className = 'ai-hero-footer-actions';
    const progressEl = document.createElement('span');
    progressEl.className = 'ai-footer-hint';

    const targetBtn = document.createElement('button');
    targetBtn.type = 'button';
    targetBtn.className = 'btn btn-primary btn-sm';
    targetBtn.textContent = `生成补弱卷 (${idsToShow.length} 题)`;
    targetBtn.addEventListener('click', () => {
      state.printMode = 'paper';
      state.printSource = 'practice';
      state.practiceSubjectId = state.analyticsSubjectId;
      state.practiceSelectedIds = new Set(idsToShow);
      renderPrintPaper();
      document.getElementById('dialog-print').showModal();
    });

    footerActions.append(progressEl, targetBtn);
    bodyEl.appendChild(footerActions);

    taskItems.forEach((task, idx) => {
      const row = document.createElement('div');
      row.className = 'ai-task-row';

      const left = document.createElement('div');
      left.className = 'ai-task-left';

      const stepNum = document.createElement('span');
      stepNum.className = 'ai-task-step-num';
      stepNum.textContent = String(idx + 1);

      const info = document.createElement('div');
      const titleEl = document.createElement('div');
      titleEl.className = 'ai-task-title';
      titleEl.textContent = task.title;
      info.appendChild(titleEl);

      if (Array.isArray(task.chips) && task.chips.length > 0) {
        const metaEl = document.createElement('div');
        metaEl.className = 'ai-task-meta';
        task.chips.forEach((c) => {
          const chip = document.createElement('span');
          chip.className = 'ai-q-chip';
          chip.textContent = c;
          metaEl.appendChild(chip);
        });
        info.appendChild(metaEl);
      }

      if (task.rule) {
        const ruleEl = document.createElement('div');
        ruleEl.className = 'ai-task-rule';
        ruleEl.textContent = task.rule;
        info.appendChild(ruleEl);
      }

      left.append(stepNum, info);

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'ai-task-action-btn';
      actionBtn.textContent = task.btn_label || '开始练习 →';
      actionBtn.addEventListener('click', () => {
        if (task.type === 'redo' && idsToShow[0]) {
          openDetailDialog(idsToShow[0]);
          return;
        }
        if (task.type === 'variant' && idsToShow[0]) {
          openDetailDialog(idsToShow[0]);
          state.detailTab = 'variant';
          syncDetailTabView();
          return;
        }
        state.printMode = 'paper';
        state.printSource = 'practice';
        state.practiceSubjectId = state.analyticsSubjectId;
        state.practiceSelectedIds = new Set(idsToShow);
        renderPrintPaper();
        document.getElementById('dialog-print').showModal();
      });

      row.append(left, actionBtn);
      taskListEl.appendChild(row);
    });

    progressEl.textContent = `已自动匹配 ${idsToShow.length} 道针对性错题（含原题重做与变式巩固）`;
  }
}

async function runAiDiagnosis() {
  if (state.isDiagnosing) return;
  const child = store.getChildById(state.currentChildId);
  const subjects = store.getSubjects();
  const scoped = store.getMistakes({
    childId: state.currentChildId,
    semesterMode: state.analyticsSemesterMode,
    subjectId: state.analyticsSubjectId
  });
  const pendingCount = scoped.filter((m) => m.status === 'pending').length;
  if (pendingCount === 0) {
    showNoticeDialog('当前筛选条件下没有待攻克错题，无需诊断。');
    return;
  }

  const subjName = state.analyticsSubjectId === 'all'
    ? '全部学科'
    : subjects.find((s) => s._id === state.analyticsSubjectId)?.name || '';
  const scopeLabel = `${child.current_grade}${state.analyticsSemesterMode === 'current' ? child.current_semester : '全学期'} · ${subjName}`;

  const cfg = store.getAiConfig();
  const activeModelName = cfg.mode === 'api' ? cfg.textModel : '演示诊断引擎';
  const startMs = Date.now();
  state.isDiagnosing = true;
  state.diagStatus = {
    type: 'running',
    text: `正在调用 ${activeModelName} 分析 ${pendingCount} 道待攻克错题... 已耗时 0s`
  };
  renderAnalyticsPage();

  const timerId = setInterval(() => {
    const sec = Math.floor((Date.now() - startMs) / 1000);
    state.diagStatus = {
      type: 'running',
      text: `正在调用 ${activeModelName} 分析 ${pendingCount} 道待攻克错题... 已耗时 ${sec}s`
    };
    renderDiagStatusBar();
  }, 1000);

  try {
    const report = await generateWeaknessDiagnosis({
      child,
      mistakes: scoped,
      scopeLabel,
      subjectId: state.analyticsSubjectId,
      subjects
    });
    store.saveAiReport(report);
    const sec = ((Date.now() - startMs) / 1000).toFixed(1);
    state.diagStatus = {
      type: 'success',
      text: `✓ 诊断完成（${activeModelName} · 共耗时 ${sec}s）`
    };
  } catch (err) {
    const sec = ((Date.now() - startMs) / 1000).toFixed(1);
    state.diagStatus = {
      type: 'error',
      text: `✕ 诊断失败（耗时 ${sec}s）：${err.message}`
    };
  } finally {
    clearInterval(timerId);
    state.isDiagnosing = false;
    renderAnalyticsPage();
  }
}

function renderRankBars(container, items, emptyText, onSelect) {
  container.replaceChildren();
  if (items.length === 0) {
    const p = document.createElement('p');
    p.className = 'card-sub';
    p.textContent = emptyText;
    container.appendChild(p);
    return;
  }
  const maxCount = items[0].count || 1;
  items.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'weak-unit-item';

    const row = document.createElement('div');
    row.className = 'weak-unit-row';
    const title = document.createElement('span');
    title.textContent = `${idx + 1}. ${item.label}`;
    const count = document.createElement('span');
    count.className = 'weak-unit-count';
    count.textContent = `${item.count} 题`;
    row.append(title, count);

    const track = document.createElement('div');
    track.className = 'weak-progress-track';
    const fill = document.createElement('div');
    fill.className = 'weak-progress-fill';
    fill.style.width = `${Math.max(16, Math.round((item.count / maxCount) * 100))}%`;
    track.appendChild(fill);

    btn.append(row, track);
    btn.addEventListener('click', () => onSelect(item));
    container.appendChild(btn);
  });
}

function renderAnalyticsPage() {
  const subjSel = document.getElementById('analytics-subject-select');
  subjSel.replaceChildren();
  const optAll = document.createElement('option');
  optAll.value = 'all';
  optAll.textContent = '全部学科';
  subjSel.appendChild(optAll);
  for (const s of store.getSubjects()) {
    const opt = document.createElement('option');
    opt.value = s._id;
    opt.textContent = s.name;
    if (s._id === state.analyticsSubjectId) opt.selected = true;
    subjSel.appendChild(opt);
  }
  document.getElementById('analytics-semester-select').value = state.analyticsSemesterMode;

  const child = store.getChildById(state.currentChildId);
  const stats = store.getDashboardStats({
    childId: state.currentChildId,
    semesterMode: state.analyticsSemesterMode,
    subjectId: state.analyticsSubjectId
  });

  const scopedMistakes = store.getMistakes({
    childId: state.currentChildId,
    semesterMode: state.analyticsSemesterMode,
    subjectId: state.analyticsSubjectId
  });

  const totalDone = stats.pending.length + stats.mastered.length;
  const masterRate = totalDone > 0 ? Math.round((stats.mastered.length / totalDone) * 100) : 0;
  document.getElementById('analytics-inline-stats').textContent =
    `待攻克 ${stats.pending.length} · 已攻克 ${stats.mastered.length} · 攻克率 ${masterRate}%`;

  renderAiDiagnosisBlock(child, scopedMistakes);
}

// ==================== 页面 3.5: 学情报表 ====================
function renderReportsPage() {
  const subjSel = document.getElementById('reports-subject-select');
  subjSel.replaceChildren();
  const optAll = document.createElement('option');
  optAll.value = 'all';
  optAll.textContent = '全部学科';
  subjSel.appendChild(optAll);
  for (const s of store.getSubjects()) {
    const opt = document.createElement('option');
    opt.value = s._id;
    opt.textContent = s.name;
    if (s._id === state.reportsSubjectId) opt.selected = true;
    subjSel.appendChild(opt);
  }
  document.getElementById('reports-semester-select').value = state.reportsSemesterMode;

  const stats = store.getDashboardStats({
    childId: state.currentChildId,
    semesterMode: state.reportsSemesterMode,
    subjectId: state.reportsSubjectId
  });

  const child = store.getChildById(state.currentChildId);
  const totalDone = stats.pending.length + stats.mastered.length;
  const masterRate = totalDone > 0 ? Math.round((stats.mastered.length / totalDone) * 100) : 0;
  const stubbornCount = stats.pending.filter((m) => Number(m.review_count || 0) >= 2).length;
  const semLabel = state.reportsSemesterMode === 'current'
    ? `${child?.current_grade || ''}${child?.current_semester || ''}`
    : '全部学期';
  const subjLabel = state.reportsSubjectId === 'all'
    ? '全部学科'
    : store.getSubjectById(state.reportsSubjectId)?.name || '全部学科';
  document.getElementById('reports-inline-stats').textContent = `${semLabel} · ${subjLabel}`;

  // 1. 顶部 KPI 概览
  const kpiGrid = document.getElementById('reports-kpi-grid');
  kpiGrid.replaceChildren();
  [
    {
      label: '待攻克错题',
      value: `${stats.pending.length}`,
      sub: '需重点复盘',
      tone: 'is-warn',
      icon: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/>'
    },
    {
      label: '已攻克错题',
      value: `${stats.mastered.length}`,
      sub: '已掌握巩固',
      tone: 'is-ok',
      icon: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>'
    },
    {
      label: '总体攻克率',
      value: `${masterRate}%`,
      sub: `共录入 ${totalDone} 题`,
      tone: 'is-accent',
      icon: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>'
    },
    {
      label: '顽固反复题',
      value: `${stubbornCount}`,
      sub: '练习 ≥2 次未攻克',
      tone: stubbornCount > 0 ? 'is-danger' : '',
      icon: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'
    }
  ].forEach((kpi) => {
    const card = document.createElement('div');
    card.className = `card kpi-card ${kpi.tone}`;
    const topRow = document.createElement('div');
    topRow.className = 'kpi-top-row';
    const lbl = document.createElement('div');
    lbl.className = 'kpi-label';
    lbl.textContent = kpi.label;
    const iconBadge = document.createElement('span');
    iconBadge.className = 'kpi-icon-badge';
    iconBadge.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${kpi.icon}</svg>`;
    topRow.append(lbl, iconBadge);

    const val = document.createElement('div');
    val.className = 'kpi-value';
    val.textContent = kpi.value;
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    sub.textContent = kpi.sub;
    card.append(topRow, val, sub);
    kpiGrid.appendChild(card);
  });

  // 1.5 每日进步与攻克足迹
  const progress = store.getChildProgressSummary(state.currentChildId);
  const streakPill = document.getElementById('footprint-streak-pill');
  if (streakPill) {
    streakPill.textContent = progress.streakDays > 0
      ? `🔥 已连续学习 ${progress.streakDays} 天`
      : '今天练一题就开始打卡';
  }
  const footprintBody = document.getElementById('reports-footprint-body');
  if (footprintBody) {
    footprintBody.replaceChildren();

    const summaryCol = document.createElement('div');
    summaryCol.className = 'footprint-summary-col';

    const todayRow = document.createElement('div');
    todayRow.className = 'footprint-stat-line';
    todayRow.innerHTML = `<span class="footprint-dot is-today"></span><span>今日已攻克 <strong>${progress.todayMastered}</strong> 题 · 练习 <strong>${progress.todayReviewed}</strong> 次</span>`;

    const totalRow = document.createElement('div');
    totalRow.className = 'footprint-stat-line';
    const stubbornText = progress.stubbornMastered > 0 ? `（含 ${progress.stubbornMastered} 道多次练习才拿下的顽固题）` : '';
    totalRow.innerHTML = `<span class="footprint-dot is-total"></span><span>累计已攻克 <strong>${progress.totalMastered}</strong> 道难题${stubbornText}</span>`;

    summaryCol.append(todayRow, totalRow);

    const chartWrap = document.createElement('div');
    chartWrap.className = 'footprint-chart-wrap';

    const legendRow = document.createElement('div');
    legendRow.className = 'footprint-chart-legend';
    legendRow.innerHTML = '<span><i class="legend-swatch is-mastered"></i>已攻克</span><span><i class="legend-swatch is-review"></i>练习次数</span>';

    const chartCol = document.createElement('div');
    chartCol.className = 'daily-bars-chart';
    const maxVal = Math.max(1, ...progress.last7Days.map((d) => d.mastered + d.reviewed));

    progress.last7Days.forEach((d) => {
      const col = document.createElement('div');
      col.className = 'daily-bar-col';
      col.title = `${d.label}：攻克 ${d.mastered} 题，练习 ${d.reviewed} 次`;

      const countLbl = document.createElement('span');
      countLbl.className = 'daily-bar-num';
      const total = d.mastered + d.reviewed;
      countLbl.textContent = total > 0 ? String(total) : '';

      const track = document.createElement('div');
      track.className = 'daily-bar-track';

      if (d.reviewed > 0) {
        const revBar = document.createElement('div');
        revBar.className = 'daily-bar-seg is-review';
        revBar.style.height = `${Math.max(12, Math.round((d.reviewed / maxVal) * 100))}%`;
        track.appendChild(revBar);
      }
      if (d.mastered > 0) {
        const mastBar = document.createElement('div');
        mastBar.className = 'daily-bar-seg is-mastered';
        mastBar.style.height = `${Math.max(14, Math.round((d.mastered / maxVal) * 100))}%`;
        track.appendChild(mastBar);
      }

      const dayLbl = document.createElement('span');
      dayLbl.className = 'daily-bar-day';
      dayLbl.textContent = d.label;

      col.append(countLbl, track, dayLbl);
      chartCol.appendChild(col);
    });

    chartWrap.append(legendRow, chartCol);
    footprintBody.append(summaryCol, chartWrap);
  }

  // 1.5 成长勋章墙
  const medalsGrid = document.getElementById('reports-medals-grid');
  const medalsCountEl = document.getElementById('reports-medals-count');
  if (medalsGrid) {
    const progressAll = store.getChildProgressSummary(state.currentChildId);
    const allChildMistakes = store.getMistakes({ childId: state.currentChildId, semesterMode: 'all', subjectId: 'all' });
    const masteredTotal = allChildMistakes.filter((m) => m.status === 'mastered').length;
    const consolidatingCnt = allChildMistakes.filter((m) => m.status === 'pending' && Number(m.correct_streak || 0) >= 1).length;
    const medals = [
      {
        icon: '🌱',
        title: '初露锋芒',
        desc: '首次攻克任意 1 道错题',
        unlocked: masteredTotal >= 1
      },
      {
        icon: '🔥',
        title: '连胜小达人',
        desc: '已有题目进入巩固中或连对攻克',
        unlocked: consolidatingCnt >= 1 || masteredTotal >= 2
      },
      {
        icon: '📅',
        title: '坚持小标兵',
        desc: '累计连续练习达 3 天及以上',
        unlocked: Number(progressAll.streakDays || 0) >= 3
      },
      {
        icon: '🏆',
        title: '错题收割机',
        desc: '累计攻克 5 道及以上错题',
        unlocked: masteredTotal >= 5
      }
    ];
    medalsGrid.replaceChildren();
    let unlockedCount = 0;
    medals.forEach((md) => {
      if (md.unlocked) unlockedCount += 1;
      const item = document.createElement('div');
      item.className = `medal-item ${md.unlocked ? 'is-unlocked' : 'is-locked'}`;
      item.innerHTML = `
        <div class="medal-icon-badge" aria-hidden="true">${md.icon}</div>
        <div>
          <div class="medal-info-title">${md.title}</div>
          <div class="medal-info-desc">${md.desc}</div>
          <span class="medal-status-tag">${md.unlocked ? '已点亮' : '待解锁'}</span>
        </div>
      `;
      medalsGrid.appendChild(item);
    });
    if (medalsCountEl) {
      medalsCountEl.textContent = `已点亮 ${unlockedCount} / ${medals.length} 枚`;
    }
  }

  // 2. 各学科掌握进度（SVG 环形仪表）
  const subjBarsBox = document.getElementById('reports-subject-bars');
  subjBarsBox.replaceChildren();
  const allSemesterMistakes = store.getMistakes({
    childId: state.currentChildId,
    semesterMode: state.reportsSemesterMode,
    subjectId: 'all'
  });
  const subjects = store.getSubjects();
  const hasAny = allSemesterMistakes.length > 0;
  if (!hasAny) {
    const p = document.createElement('p');
    p.className = 'card-sub';
    p.textContent = '当前学期暂无错题统计数据。';
    subjBarsBox.appendChild(p);
  } else {
    const ringsGrid = document.createElement('div');
    ringsGrid.className = 'subject-rings-grid';
    const subjPalette = ['#007AFF', '#34C759', '#AF52DE', '#FF9500', '#06B6D4'];
    const radius = 26;
    const circumference = 2 * Math.PI * radius;

    subjects.forEach((s, idx) => {
      const list = allSemesterMistakes.filter((m) => m.subject_id === s._id);
      if (list.length === 0) return;
      const pending = list.filter((m) => m.status === 'pending').length;
      const mastered = list.filter((m) => m.status === 'mastered').length;
      const rate = Math.round((mastered / list.length) * 100);
      const color = subjPalette[idx % subjPalette.length];
      const dashOffset = circumference * (1 - rate / 100);

      const cardBtn = document.createElement('button');
      cardBtn.type = 'button';
      cardBtn.className = `subject-ring-card ${state.reportsSubjectId === s._id ? 'is-selected' : ''}`;

      const ringWrap = document.createElement('div');
      ringWrap.className = 'subject-ring-wrap';
      ringWrap.innerHTML = `
        <svg width="68" height="68" viewBox="0 0 68 68" aria-hidden="true">
          <circle class="subject-ring-bg" cx="34" cy="34" r="${radius}" stroke-width="6" fill="none"></circle>
          <circle class="subject-ring-fg" cx="34" cy="34" r="${radius}" stroke-width="6" fill="none"
            stroke="${color}" stroke-linecap="round"
            stroke-dasharray="${circumference.toFixed(2)}"
            stroke-dashoffset="${dashOffset.toFixed(2)}"
            transform="rotate(-90 34 34)"></circle>
        </svg>
        <span class="subject-ring-pct">${rate}%</span>
      `;

      const nameEl = document.createElement('div');
      nameEl.className = 'subject-ring-name';
      nameEl.textContent = s.name;

      const statEl = document.createElement('div');
      statEl.className = 'subject-ring-stat';
      statEl.textContent = `待 ${pending} · 已 ${mastered}`;

      cardBtn.append(ringWrap, nameEl, statEl);
      cardBtn.addEventListener('click', () => {
        state.reportsSubjectId = state.reportsSubjectId === s._id ? 'all' : s._id;
        renderReportsPage();
      });
      ringsGrid.appendChild(cardBtn);
    });
    subjBarsBox.appendChild(ringsGrid);
  }

  const subjectsMap = new Map(subjects.map((s) => [s._id, s.name]));

  // 3. 薄弱知识点排行
  const kpBox = document.getElementById('weak-kp-list');
  renderRankBars(
    kpBox,
    stats.knowledgeStats.slice(0, 8).map((k) => ({
      ...k,
      label: `${subjectsMap.get(k.subject_id) || ''} · ${k.knowledge_point}`
    })),
    '暂无待攻克知识点。',
    (k) => {
      state.mistakesSubjectId = state.reportsSubjectId;
      state.mistakesSemesterMode = state.reportsSemesterMode;
      state.mistakesKnowledgePoint = k.knowledge_point;
      state.mistakesChapterId = '';
      state.mistakesReason = '';
      state.mistakesStatus = 'pending';
      switchPage('mistakes');
    }
  );

  // 4. 错因分布（交互式 SVG 环形饼图 + 图例）
  const reasonBox = document.getElementById('reason-dist-chart');
  reasonBox.replaceChildren();
  if (stats.reasonStats.length === 0) {
    const p = document.createElement('p');
    p.className = 'card-sub';
    p.textContent = '暂无错因统计数据。';
    reasonBox.appendChild(p);
  } else {
    const layout = document.createElement('div');
    layout.className = 'reason-donut-layout';

    const totalReasons = stats.reasonStats.reduce((sum, x) => sum + x.count, 0);
    const svgNS = 'http://www.w3.org/2000/svg';
    const donutWrap = document.createElement('div');
    donutWrap.className = 'reason-donut-wrap';

    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 180 180');
    svg.setAttribute('class', 'reason-donut-svg');

    const r = 62;
    const c = 2 * Math.PI * r;
    const bgCircle = document.createElementNS(svgNS, 'circle');
    bgCircle.setAttribute('cx', '90');
    bgCircle.setAttribute('cy', '90');
    bgCircle.setAttribute('r', String(r));
    bgCircle.setAttribute('fill', 'none');
    bgCircle.setAttribute('stroke', 'var(--bg-elevated)');
    bgCircle.setAttribute('stroke-width', '22');
    svg.appendChild(bgCircle);

    const centerBox = document.createElement('div');
    centerBox.className = 'reason-donut-center';
    const centerVal = document.createElement('strong');
    centerVal.textContent = `${totalReasons} 题`;
    const centerLbl = document.createElement('span');
    centerLbl.textContent = '错因总计';
    centerBox.append(centerVal, centerLbl);

    const legend = document.createElement('div');
    legend.className = 'reason-legend-list';

    const slices = [];
    const legendBtns = [];
    let accLen = 0;

    const resetHighlight = () => {
      slices.forEach((s) => s.classList.remove('is-dim', 'is-hover'));
      legendBtns.forEach((b) => b.classList.remove('is-hover'));
      centerVal.textContent = `${totalReasons} 题`;
      centerLbl.textContent = '错因总计';
    };

    const setHighlight = (idx, item) => {
      slices.forEach((s, i) => {
        s.classList.toggle('is-hover', i === idx);
        s.classList.toggle('is-dim', i !== idx);
      });
      legendBtns.forEach((b, i) => b.classList.toggle('is-hover', i === idx));
      centerVal.textContent = `${item.percent}%`;
      centerLbl.textContent = item.reason;
    };

    const goToReason = (reason) => {
      state.mistakesSubjectId = state.reportsSubjectId;
      state.mistakesSemesterMode = state.reportsSemesterMode;
      state.mistakesKnowledgePoint = '';
      state.mistakesChapterId = '';
      state.mistakesReason = reason;
      state.mistakesStatus = 'pending';
      switchPage('mistakes');
    };

    stats.reasonStats.forEach((item, idx) => {
      const color = REASON_COLORS[idx % REASON_COLORS.length];
      const frac = totalReasons > 0 ? item.count / totalReasons : 0;
      const segLen = Math.max(0, frac * c);
      const visibleLen = stats.reasonStats.length > 1 ? Math.max(2, segLen - 2.5) : segLen;

      const slice = document.createElementNS(svgNS, 'circle');
      slice.setAttribute('cx', '90');
      slice.setAttribute('cy', '90');
      slice.setAttribute('r', String(r));
      slice.setAttribute('fill', 'none');
      slice.setAttribute('stroke', color);
      slice.setAttribute('stroke-width', '22');
      slice.setAttribute('stroke-dasharray', `${visibleLen.toFixed(2)} ${c.toFixed(2)}`);
      slice.setAttribute('stroke-dashoffset', (-accLen).toFixed(2));
      slice.setAttribute('transform', 'rotate(-90 90 90)');
      slice.setAttribute('class', 'reason-donut-slice');
      slice.addEventListener('mouseenter', () => setHighlight(idx, item));
      slice.addEventListener('mouseleave', resetHighlight);
      slice.addEventListener('click', () => goToReason(item.reason));
      svg.appendChild(slice);
      slices.push(slice);
      accLen += segLen;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'reason-legend-btn';
      const nw = document.createElement('span');
      nw.className = 'reason-name-wrap';
      const dot = document.createElement('span');
      dot.className = 'reason-dot';
      dot.style.backgroundColor = color;
      const lbl = document.createElement('span');
      lbl.textContent = item.reason;
      nw.append(dot, lbl);

      const pct = document.createElement('strong');
      pct.textContent = `${item.percent}% (${item.count})`;

      btn.append(nw, pct);
      btn.addEventListener('mouseenter', () => setHighlight(idx, item));
      btn.addEventListener('mouseleave', resetHighlight);
      btn.addEventListener('click', () => goToReason(item.reason));
      legend.appendChild(btn);
      legendBtns.push(btn);
    });

    donutWrap.append(svg, centerBox);
    layout.append(donutWrap, legend);
    reasonBox.appendChild(layout);
  }
}

// ==================== 页面 4: 举一反三 ====================
function getPracticePool() {
  return store
    .getMistakes({
      childId: state.currentChildId,
      semesterMode: 'current',
      subjectId: state.practiceSubjectId
    })
    .filter((m) => m.status === 'pending' && m.variant_question_md);
}

function updatePracticeSelectedCount() {
  document.getElementById('practice-selected-count').textContent = String(state.practiceSelectedIds.size);
}

function renderPracticePage() {
  const tabs = document.getElementById('practice-subject-tabs');
  tabs.replaceChildren();
  const subjects = store.getSubjects();
  for (const s of [{ _id: 'all', name: '全部' }, ...subjects]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `u-tab${state.practiceSubjectId === s._id ? ' is-active' : ''}`;
    btn.textContent = s.name;
    btn.addEventListener('click', () => {
      state.practiceSubjectId = s._id;
      renderPracticePage();
    });
    tabs.appendChild(btn);
  }

  const pool = getPracticePool();
  if (!state.practiceSelectionInitialized && state.practiceSelectedIds.size === 0 && pool.length > 0) {
    pool.slice(0, 3).forEach((m) => state.practiceSelectedIds.add(m._id));
    state.practiceSelectionInitialized = true;
  }
  updatePracticeSelectedCount();

  const listBox = document.getElementById('practice-cards-list');
  listBox.replaceChildren();
  if (pool.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '当前学科暂无待攻克的变式练习题。';
    listBox.appendChild(empty);
    return;
  }

  const subjectsMap = new Map(subjects.map((s) => [s._id, s.name]));

  pool.forEach((m, idx) => {
    const card = document.createElement('article');
    card.className = 'practice-card practice-card-simple';

    const head = document.createElement('div');
    head.className = 'practice-card-head';

    const checkLabel = document.createElement('label');
    checkLabel.className = 'practice-check-label';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.practiceSelectedIds.has(m._id);
    cb.addEventListener('change', () => {
      if (cb.checked) state.practiceSelectedIds.add(m._id);
      else state.practiceSelectedIds.delete(m._id);
      updatePracticeSelectedCount();
    });
    checkLabel.append(cb, document.createTextNode(`变式题 ${idx + 1}`));

    const meta = document.createElement('span');
    meta.className = 'practice-meta-text';
    meta.textContent = `${subjectsMap.get(m.subject_id) || ''} · ${m.knowledge_point || m.chapter_title}`;

    head.append(checkLabel, meta);

    const qBody = document.createElement('div');
    qBody.className = 'md-content';
    renderRichContent(qBody, m.variant_question_md);

    const ansDetails = document.createElement('details');
    ansDetails.className = 'detail-accordion answer-accordion';
    const ansSummary = document.createElement('summary');
    ansSummary.className = 'accordion-summary';
    ansSummary.textContent = '查看参考答案与点拨';
    const ansBodyWrap = document.createElement('div');
    ansBodyWrap.className = 'accordion-body';
    const ansMd = document.createElement('div');
    ansMd.className = 'md-content';
    renderRichContent(ansMd, m.variant_answer_md || '暂无答案');
    ansBodyWrap.appendChild(ansMd);
    ansDetails.append(ansSummary, ansBodyWrap);

    const foot = document.createElement('div');
    foot.className = 'practice-card-foot';

    const rightBtns = document.createElement('div');
    rightBtns.className = 'footer-left-actions';

    const viewOrigBtn = document.createElement('button');
    viewOrigBtn.type = 'button';
    viewOrigBtn.className = 'btn btn-ghost btn-xs';
    viewOrigBtn.textContent = '查看原题';
    viewOrigBtn.addEventListener('click', () => openDetailDialog(m._id));

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-primary btn-xs';
    doneBtn.textContent = '已攻克';
    doneBtn.addEventListener('click', () => {
      store.updateMistake(m._id, { status: 'mastered' });
      state.practiceSelectedIds.delete(m._id);
      const p = store.getChildProgressSummary(state.currentChildId);
      showProgressToast(`又攻克 1 道难题！今天已攻克 ${p.todayMastered} 题，累计攻克 ${p.totalMastered} 题`);
      renderCurrentPage();
    });

    rightBtns.append(viewOrigBtn, doneBtn);
    foot.append(rightBtns);

    card.append(head, qBody, ansDetails, foot);
    listBox.appendChild(card);
  });
}

// ==================== 页面 5: 孩子管理 ====================
function renderChildrenPage() {
  const list = document.getElementById('manage-children-list');
  list.replaceChildren();

  for (const c of store.getChildren()) {
    const isCurrent = c._id === state.currentChildId;
    const allChildMistakes = store.getMistakes({
      childId: c._id,
      semesterMode: 'all',
      subjectId: 'all'
    });
    const pendingCnt = allChildMistakes.filter((m) => m.status === 'pending').length;
    const masteredCnt = allChildMistakes.filter((m) => m.status === 'mastered').length;

    const card = document.createElement('article');
    card.className = `child-manage-card${isCurrent ? ' is-current' : ''}`;

    const top = document.createElement('div');
    top.className = 'child-manage-top';
    const titleGroup = document.createElement('div');
    titleGroup.className = 'child-title-group';
    const avatar = document.createElement('span');
    avatar.className = 'child-avatar-circle';
    avatar.textContent = (c.name || '学').slice(0, 1);
    const titleWrap = document.createElement('div');
    titleWrap.className = 'child-manage-title';
    titleWrap.textContent = c.name;
    titleGroup.append(avatar, titleWrap);
    const gradeTag = document.createElement('span');
    gradeTag.className = 'child-grade-tag';
    gradeTag.textContent = `${c.current_grade}${c.current_semester}${isCurrent ? ' · 当前' : ''}`;
    top.append(titleGroup, gradeTag);

    const tb = document.createElement('div');
    tb.className = 'child-textbooks-line';
    tb.textContent = `教材版本：数学 ${c.textbooks?.['数学'] || '-'} · 语文 ${c.textbooks?.['语文'] || '-'} · 英语 ${c.textbooks?.['英语'] || '-'}`;

    const statsLine = document.createElement('div');
    statsLine.className = 'child-stats-pills';
    const pPill = document.createElement('span');
    pPill.className = 'child-stat-pill';
    pPill.textContent = `待攻克 ${pendingCnt} 道`;
    const mPill = document.createElement('span');
    mPill.className = 'child-stat-pill is-mastered';
    mPill.textContent = `🏆 已攻克 ${masteredCnt} 道`;
    statsLine.append(pPill, mPill);

    const actions = document.createElement('div');
    actions.className = 'child-manage-actions';

    if (!isCurrent) {
      const switchBtn = document.createElement('button');
      switchBtn.type = 'button';
      switchBtn.className = 'btn btn-primary btn-xs';
      switchBtn.textContent = '设为当前查看';
      switchBtn.addEventListener('click', () => {
        state.currentChildId = c._id;
        saveSelectedChildId(c._id);
        state.practiceSelectedIds.clear();
        renderCurrentPage();
      });
      actions.appendChild(switchBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-xs';
    editBtn.textContent = '编辑 / 升年级';
    editBtn.addEventListener('click', () => openChildModal(c));
    actions.appendChild(editBtn);

    card.append(top, tb, statsLine, actions);
    list.appendChild(card);
  }
}

function openChildModal(child = null) {
  document.getElementById('child-form-id').value = child?._id || '';
  document.getElementById('child-form-name').value = child?.name || '';
  document.getElementById('child-form-grade').value = child?.current_grade || '四年级';
  document.getElementById('child-form-semester').value = child?.current_semester || '上册';
  document.getElementById('dialog-child').showModal();
}

// ==================== 页面 6: AI 与字典设置 ====================
function renderSettingsPage() {
  if (!['kp', 'backup'].includes(state.settingsSubtab)) {
    state.settingsSubtab = 'kp';
  }
  document.querySelectorAll('#settings-subtabs .u-tab').forEach((tab) => {
    const active = tab.dataset.subtab === state.settingsSubtab;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  ['kp', 'backup'].forEach((name) => {
    document.getElementById(`subtab-${name}`).hidden = name !== state.settingsSubtab;
  });

  renderManageKpAndReasons();

  const sync = store.getSyncConfig();
  document.getElementById('input-fc-url').value = sync.fcUrl || '';
  document.getElementById('input-sync-token').value = sync.token || '';
  updateSyncStatusUi(store.syncStatus);

  const printCfg = store.getPrintConfig();
  const epsonEmailEl = document.getElementById('input-epson-email');
  if (epsonEmailEl) {
    epsonEmailEl.value = printCfg.printerEmail || '';
    document.getElementById('input-smtp-host').value = printCfg.smtpHost || 'smtp.qq.com';
    document.getElementById('input-smtp-port').value = String(printCfg.smtpPort || 465);
    document.getElementById('input-smtp-user').value = printCfg.smtpUser || '';
    document.getElementById('input-smtp-pass').value = printCfg.smtpPass || '';
  }
}

function openAiProfileModal(profile = null) {
  const isEdit = Boolean(profile);
  document.getElementById('ai-profile-dialog-title').textContent = isEdit ? '编辑大模型配置' : '新增大模型配置';
  document.getElementById('ai-preset-section').hidden = isEdit;
  document.getElementById('ai-editing-profile-id').value = profile?.id || '';
  document.getElementById('ai-editing-preset').value = profile?.preset || 'dashscope';
  document.getElementById('ai-profile-name').value = profile?.name || '';
  document.getElementById('ai-api-url').value = profile?.apiUrl || AI_PRESETS.dashscope.apiUrl;
  document.getElementById('ai-api-key').value = profile?.apiKey || '';
  document.getElementById('ai-models-input').value = (profile?.models || AI_PRESETS.dashscope.models).join(', ');
  document.getElementById('ai-preset-note').textContent = isEdit ? '' : AI_PRESETS.dashscope.note;
  document.getElementById('ai-test-result').textContent = '';

  const keyInp = document.getElementById('ai-api-key');
  keyInp.type = 'password';
  document.getElementById('btn-toggle-key-vis').textContent = '显示';
  document.getElementById('dialog-ai-profile').showModal();
}

function renderAiConfigPanel() {
  const cfg = store.getAiConfig();
  document.querySelectorAll('#ai-mode-switch [data-ai-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.aiMode === cfg.mode);
  });

  const listBox = document.getElementById('ai-profiles-list');
  listBox.replaceChildren();
  const profiles = cfg.profiles || [];
  if (profiles.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '暂未配置任何大模型，点击右上角「+ 新增模型」添加。';
    listBox.appendChild(empty);
    return;
  }

  for (const p of profiles) {
    const isActive = cfg.mode === 'api' && cfg.activeProfileId === p.id;
    const card = document.createElement('div');
    card.className = `ai-profile-card${isActive ? ' is-active' : ''}`;

    const main = document.createElement('div');
    main.className = 'ai-profile-main';

    const head = document.createElement('div');
    head.className = 'ai-profile-head';
    const nameEl = document.createElement('strong');
    nameEl.textContent = p.name;
    head.appendChild(nameEl);
    if (isActive) {
      const badge = document.createElement('span');
      badge.className = 'brand-ai-tag';
      badge.textContent = '当前启用';
      head.appendChild(badge);
    }

    const meta = document.createElement('div');
    meta.className = 'ai-profile-meta';
    const maskedKey = p.apiKey ? `${p.apiKey.slice(0, 6)}...${p.apiKey.slice(-4)}` : '未填 Key';
    meta.textContent = `模型：${(p.models || []).join('、') || '-'} · Key：${maskedKey}`;

    const urlLine = document.createElement('div');
    urlLine.className = 'ai-profile-url';
    urlLine.textContent = p.apiUrl || '';

    main.append(head, meta, urlLine);

    const actions = document.createElement('div');
    actions.className = 'ai-profile-actions';

    if (!isActive) {
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'btn btn-primary btn-xs';
      useBtn.textContent = '启用';
      useBtn.addEventListener('click', () => {
        store.selectAiProfile(p.id);
        renderAiConfigPanel();
      });
      actions.appendChild(useBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-xs';
    editBtn.textContent = '编辑';
    editBtn.addEventListener('click', () => openAiProfileModal(p));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger-outline btn-xs';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      const ok = await askConfirm({
        title: '删除模型配置',
        message: `确认删除「${p.name}」吗？`,
        okText: '确认删除'
      });
      if (ok) {
        store.deleteAiProfile(p.id);
        renderAiConfigPanel();
      }
    });

    actions.append(editBtn, delBtn);
    card.append(main, actions);
    listBox.appendChild(card);
  }
}

function renderManageKpAndReasons() {
  const subjects = store.getSubjects();
  if (!subjects.some((s) => s._id === state.manageSubjectId)) {
    state.manageSubjectId = subjects[0]?._id || '';
  }
  const tabs = document.getElementById('manage-subject-tabs');
  tabs.replaceChildren();
  for (const s of subjects) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `subj-pill${s._id === state.manageSubjectId ? ' is-active' : ''}`;
    btn.textContent = s.name;
    btn.addEventListener('click', () => {
      state.manageSubjectId = s._id;
      renderManageKpAndReasons();
    });
    tabs.appendChild(btn);
  }

  document.getElementById('btn-delete-subject').disabled = subjects.length <= 1;
  const activeSubj = store.getSubjectById(state.manageSubjectId);

  // 知识点词库
  const kpBox = document.getElementById('manage-kp-list');
  kpBox.replaceChildren();
  for (const kp of activeSubj?.knowledge_points || []) {
    const chip = document.createElement('span');
    chip.className = 'reason-edit-chip';
    chip.appendChild(document.createTextNode(kp));
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = '×';
    delBtn.title = '删除知识点';
    delBtn.addEventListener('click', () => {
      if (store.removeKnowledgePoint(activeSubj._id, kp)) renderManageKpAndReasons();
    });
    chip.appendChild(delBtn);
    kpBox.appendChild(chip);
  }

  // 错因词库
  const tagBox = document.getElementById('manage-reasons-list');
  tagBox.replaceChildren();
  for (const r of activeSubj?.error_reasons || []) {
    const chip = document.createElement('span');
    chip.className = 'reason-edit-chip';
    chip.appendChild(document.createTextNode(r));
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = '×';
    delBtn.title = '删除错因';
    delBtn.addEventListener('click', () => {
      if (store.removeErrorReason(activeSubj._id, r)) renderManageKpAndReasons();
    });
    chip.appendChild(delBtn);
    tagBox.appendChild(chip);
  }
}

// ==================== 错题详情、专注重做与单题 AI 助手 ====================
function parseStandardAnswersInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  const parts = text.split(/[;\n；]+/).map((s) => s.trim()).filter(Boolean);
  return parts.map((part, idx) => {
    let label = parts.length === 1 ? '参考答案' : `第 ${idx + 1} 问`;
    let valPart = part;
    const colonIdx = part.search(/[:：]/);
    if (colonIdx > 0) {
      label = part.slice(0, colonIdx).trim() || label;
      valPart = part.slice(colonIdx + 1).trim();
    }
    let answer = valPart;
    let unit = '';
    const numUnitMatch = valPart.match(/^(-?\d+(?:\.\d+)?)\s*([^\d\s.,，。]+)$/);
    if (numUnitMatch) {
      answer = numUnitMatch[1];
      unit = numUnitMatch[2];
    }
    return { label, answer, unit };
  }).filter((item) => item.answer);
}

function formatStandardAnswersInput(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  return list.map((item) => {
    const val = `${item.answer || ''}${item.unit ? ` ${item.unit}` : ''}`.trim();
    return item.label && item.label !== '参考答案' ? `${item.label}: ${val}` : val;
  }).filter(Boolean).join('; ');
}

function normalizeAnswerForCompare(raw, unit = '') {
  let s = String(raw || '')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  const u = String(unit || '').trim().toLowerCase().replace(/\s+/g, '');
  if (u && s.endsWith(u)) {
    s = s.slice(0, s.length - u.length).trim();
  }
  return s;
}

function isSingleAnswerMatch(userRaw, expectedItem) {
  const uNorm = normalizeAnswerForCompare(userRaw, expectedItem.unit);
  const eNorm = normalizeAnswerForCompare(expectedItem.answer, expectedItem.unit);
  if (!uNorm || !eNorm) return false;
  if (uNorm === eNorm) return true;
  if (/^-?\d+(?:\.\d+)?$/.test(uNorm) && /^-?\d+(?:\.\d+)?$/.test(eNorm)) {
    return Math.abs(Number(uNorm) - Number(eNorm)) < 1e-9;
  }
  return false;
}

function advanceMistakeStreakOnPass(mistake, { incrementReview = true } = {}) {
  if (!mistake) return { masteredNow: false, streak: 0 };
  const nextReview = Number(mistake.review_count || 0) + (incrementReview ? 1 : 0);
  if (mistake.status === 'mastered') {
    if (incrementReview) store.updateMistake(mistake._id, { review_count: nextReview });
    return { masteredNow: false, streak: Number(mistake.correct_streak || 0) };
  }
  const nextStreak = Number(mistake.correct_streak || 0) + 1;
  if (nextStreak >= 2) {
    store.updateMistake(mistake._id, {
      status: 'mastered',
      correct_streak: nextStreak,
      review_count: nextReview
    });
    return { masteredNow: true, streak: nextStreak };
  }
  store.updateMistake(mistake._id, {
    correct_streak: nextStreak,
    review_count: nextReview
  });
  return { masteredNow: false, streak: nextStreak };
}

function renderDetailMasteryControls(m) {
  if (!m) return;
  const streak = Number(m.correct_streak || 0);
  const reviews = Number(m.review_count || 0);
  const masteryBadge = document.getElementById('detail-mastery-badge');
  if (masteryBadge) {
    let pillClass = 'detail-mastery-pill';
    let pillText = '待巩固 0/2';
    if (m.status === 'mastered') {
      pillClass += ' is-mastered';
      pillText = '🏆 已攻克';
    } else if (streak >= 1) {
      pillClass += ' is-consolidating';
      pillText = `巩固中 ${streak}/2`;
    }
    masteryBadge.replaceChildren();
    const labelSpan = document.createElement('span');
    labelSpan.textContent = '掌握度';
    const pillSpan = document.createElement('span');
    pillSpan.className = pillClass;
    pillSpan.textContent = pillText;
    const revSpan = document.createElement('span');
    revSpan.textContent = `(已复习 ${reviews} 次)`;
    masteryBadge.append(labelSpan, pillSpan, revSpan);
  }

  const statusBtn = document.getElementById('btn-toggle-status');
  if (statusBtn) {
    statusBtn.classList.toggle('is-mastered-done', m.status === 'mastered');
    if (m.status === 'mastered') {
      statusBtn.textContent = '🏆 已攻克（点击移回待攻克）';
    } else if (streak >= 1) {
      statusBtn.textContent = `✓ 再对 1 次即可攻克 (${streak}/2)`;
    } else {
      statusBtn.textContent = '✓ 本次做对，熟练度 +1';
    }
  }
}

function renderDetailQuizBox(mistake) {
  const box = document.getElementById('detail-quiz-box');
  if (!box) return;
  box.replaceChildren();

  const answers = Array.isArray(mistake?.standard_answers) ? mistake.standard_answers : [];
  if (answers.length === 0) {
    const emptyWrap = document.createElement('div');
    emptyWrap.className = 'detail-quiz-empty';
    const text = document.createElement('span');
    text.textContent = '暂无标准答案（补充后可让孩子直接输入判分）';
    const actions = document.createElement('div');
    actions.className = 'detail-quiz-empty-actions';

    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = 'btn btn-secondary btn-xs';
    aiBtn.textContent = '🤖 AI 提取答案';
    aiBtn.addEventListener('click', async () => {
      aiBtn.disabled = true;
      aiBtn.textContent = '提取中...';
      try {
        const extracted = await extractStandardAnswers({ mistake });
        if (extracted.length > 0) {
          store.updateMistake(mistake._id, { standard_answers: extracted });
          renderDetailView(mistake._id);
          showProgressToast(`已提取 ${extracted.length} 项标准答案，孩子可以直接作答核对啦`);
        } else {
          showProgressToast('本题偏主观论述，暂不支持客观自动比对，可点「手动填写」自定义或使用 AI 辅导');
        }
      } catch (err) {
        showNoticeDialog(`提取标准答案失败：${err.message}`, '提取提示');
      } finally {
        aiBtn.disabled = false;
        aiBtn.textContent = '🤖 AI 提取答案';
      }
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-ghost btn-xs';
    editBtn.textContent = '手动填写';
    editBtn.addEventListener('click', openEditMistakeDialog);

    actions.append(aiBtn, editBtn);
    emptyWrap.append(text, actions);
    box.appendChild(emptyWrap);
    return;
  }

  const head = document.createElement('div');
  head.className = 'detail-quiz-head';
  const title = document.createElement('span');
  title.className = 'detail-quiz-title';
  title.textContent = '✏️ 互动自测作答';
  head.appendChild(title);

  const itemsWrap = document.createElement('div');
  itemsWrap.className = 'detail-quiz-items';

  const feedbackEl = document.createElement('div');
  feedbackEl.className = 'detail-quiz-feedback';
  feedbackEl.hidden = true;

  const inputRefs = [];
  const checkAll = () => {
    const emptyIdx = inputRefs.findIndex((r) => !r.input.value.trim());
    if (emptyIdx !== -1) {
      inputRefs[emptyIdx].input.focus();
      feedbackEl.hidden = false;
      feedbackEl.className = 'detail-quiz-feedback is-warn';
      feedbackEl.textContent = '请先把答案填写完整再核对哦！';
      return;
    }

    let allCorrect = true;
    inputRefs.forEach((r) => {
      r.input.classList.remove('is-correct', 'is-wrong');
      r.status.className = 'detail-quiz-status';
      if (isSingleAnswerMatch(r.input.value, r.item)) {
        r.input.classList.add('is-correct');
        r.status.classList.add('is-correct');
        r.status.textContent = '✓ 正确';
      } else {
        allCorrect = false;
        void r.input.offsetWidth;
        r.input.classList.add('is-wrong');
        r.status.classList.add('is-wrong');
        r.status.textContent = '✗ 再想想';
      }
    });

    feedbackEl.hidden = false;
    const shouldIncReview = !state.detailQuizReviewCounted;
    state.detailQuizReviewCounted = true;

    if (allCorrect) {
      feedbackEl.className = 'detail-quiz-feedback is-success';
      state.detailAnalysisUnlocked = true;
      syncDetailSpoilerView();
      const latest = store.getMistakeById(mistake._id);
      if (!state.detailQuizPassedForCurrentView) {
        state.detailQuizPassedForCurrentView = true;
        const res = advanceMistakeStreakOnPass(latest, { incrementReview: shouldIncReview });
        const updated = store.getMistakeById(mistake._id);
        renderDetailMasteryControls(updated);
        syncGlobalChildSelects();
        if (res.masteredNow) {
          showProgressToast('太棒了！全部答对且连续做对 2 次，已正式攻克！');
        } else if (latest?.status !== 'mastered') {
          showProgressToast(`全部答对！熟练度 +1（巩固中 ${res.streak}/2）`);
        }
      } else if (shouldIncReview && latest) {
        store.updateMistake(latest._id, { review_count: Number(latest.review_count || 0) + 1 });
        renderDetailMasteryControls(store.getMistakeById(mistake._id));
        syncGlobalChildSelects();
      }
      feedbackEl.textContent = '🎉 全部答对！已记录本次练习，标准解析已为你解锁。';
    } else {
      feedbackEl.className = 'detail-quiz-feedback is-warn';
      const hintText = mistake.wrong_note ? `提醒避坑：${mistake.wrong_note}` : '请对照原题再仔细算一算或核对关键词，暂未透露答案。';
      feedbackEl.textContent = `💡 还有小题没做对哦（已记录练习 +1）！${hintText}`;
      const latest = store.getMistakeById(mistake._id);
      if (latest) {
        const patch = {};
        if (shouldIncReview) {
          patch.review_count = Number(latest.review_count || 0) + 1;
        }
        if (latest.status === 'pending' && (latest.correct_streak || 0) > 0) {
          patch.correct_streak = 0;
        }
        if (Object.keys(patch).length > 0) {
          store.updateMistake(latest._id, patch);
          renderDetailMasteryControls(store.getMistakeById(mistake._id));
          syncGlobalChildSelects();
        }
      }
    }
  };

  answers.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'detail-quiz-row';

    const label = document.createElement('label');
    label.className = 'detail-quiz-label';
    label.htmlFor = `detail-quiz-input-${idx}`;
    label.textContent = item.label || `第 ${idx + 1} 问`;

    const wrap = document.createElement('div');
    wrap.className = 'detail-quiz-input-wrap';

    const input = document.createElement('input');
    input.type = 'text';
    input.id = `detail-quiz-input-${idx}`;
    input.className = 'detail-quiz-input';
    input.placeholder = '输入答案';
    input.autocomplete = 'off';
    input.addEventListener('input', () => {
      state.detailQuizReviewCounted = false;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        checkAll();
      }
    });

    wrap.appendChild(input);
    if (item.unit) {
      const unitSpan = document.createElement('span');
      unitSpan.className = 'detail-quiz-unit';
      unitSpan.textContent = item.unit;
      wrap.appendChild(unitSpan);
    }

    const status = document.createElement('span');
    status.className = 'detail-quiz-status';
    wrap.appendChild(status);

    row.append(label, wrap);
    itemsWrap.appendChild(row);
    inputRefs.push({ item, input, status });
  });

  const actions = document.createElement('div');
  actions.className = 'detail-quiz-actions';

  const checkBtn = document.createElement('button');
  checkBtn.type = 'button';
  checkBtn.className = 'btn btn-primary btn-sm';
  checkBtn.id = 'btn-detail-check-quiz';
  checkBtn.textContent = '✓ 核对答案';
  checkBtn.addEventListener('click', checkAll);

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn-ghost btn-sm';
  resetBtn.textContent = '清空重填';
  resetBtn.addEventListener('click', () => {
    state.detailQuizReviewCounted = false;
    inputRefs.forEach((r) => {
      r.input.value = '';
      r.input.classList.remove('is-correct', 'is-wrong');
      r.status.className = 'detail-quiz-status';
      r.status.textContent = '';
    });
    feedbackEl.hidden = true;
    inputRefs[0]?.input.focus();
  });

  actions.append(checkBtn, resetBtn);
  box.append(head, itemsWrap, feedbackEl, actions);
}

function syncDetailSpoilerView() {
  const overlay = document.getElementById('detail-spoiler-overlay');
  const content = document.getElementById('detail-analysis-content');
  if (!overlay || !content) return;
  overlay.classList.toggle('is-unlocked', state.detailAnalysisUnlocked);
  content.classList.toggle('is-locked', !state.detailAnalysisUnlocked);
}

function renderDetailAiChat(mistake) {
  const box = document.getElementById('detail-ai-chat-box');
  if (!box) return;
  box.replaceChildren();

  if (!state.detailAiMessages.length && mistake) {
    const kp = mistake.knowledge_point || '这道题';
    const noteHint = mistake.wrong_note ? `上次错因提示：「${mistake.wrong_note}」。` : '';
    state.detailAiMessages.push({
      role: 'ai',
      md: `你好呀！我是你的 AI 辅导小助教。我们先一起看 **${kp}** 这道题。${noteHint}你可以先在左侧独立读题，有卡住的地方随时点下方快捷按钮或直接向我提问！`
    });
  }

  state.detailAiMessages.forEach((msg) => {
    const row = document.createElement('div');
    row.className = `ai-chat-msg ${msg.role === 'user' ? 'is-user' : 'is-ai'}`;
    if (msg.role !== 'user') {
      const avatar = document.createElement('div');
      avatar.className = 'ai-chat-avatar';
      avatar.textContent = 'AI';
      row.appendChild(avatar);
    }
    const bubble = document.createElement('div');
    bubble.className = 'ai-chat-bubble md-content';
    if (msg.role === 'user') {
      bubble.textContent = msg.md;
    } else {
      renderRichContent(bubble, msg.md);
    }
    row.appendChild(bubble);
    box.appendChild(row);
  });

  box.scrollTop = box.scrollHeight;
}

function enhanceDetailQuestionTables() {
  const container = document.getElementById('detail-question-md');
  const hint = document.getElementById('detail-table-mark-hint');
  const counter = document.getElementById('detail-marked-counter');
  const numEl = document.getElementById('detail-marked-num');
  if (!container) return;

  const cells = container.querySelectorAll('table tbody td');
  if (hint) hint.hidden = cells.length === 0;
  if (counter) counter.hidden = true;
  if (numEl) numEl.textContent = '0';

  cells.forEach((td) => {
    td.classList.add('detail-table-cell-interactive');
    td.title = '点击高亮/取消标记';
    td.addEventListener('click', () => {
      td.classList.toggle('detail-table-cell-marked');
      const count = container.querySelectorAll('.detail-table-cell-marked').length;
      if (counter && numEl) {
        counter.hidden = count === 0;
        numEl.textContent = String(count);
      }
    });
  });
}

function syncDetailTabView() {
  const focus = state.focusMode;
  const focusBanner = document.getElementById('detail-focus-banner');
  if (focusBanner) focusBanner.hidden = !focus;

  const scratchBtn = document.getElementById('btn-toggle-scratch');
  if (scratchBtn) {
    scratchBtn.hidden = focus;
    scratchBtn.classList.toggle('is-active', state.detailScratchOpen);
  }
  document.getElementById('scratchpad-section').hidden = !(focus || state.detailScratchOpen);

  document.getElementById('detail-panel-analysis').hidden = state.detailTab !== 'analysis';
  document.getElementById('detail-panel-variant').hidden = state.detailTab !== 'variant';
  document.getElementById('detail-panel-ai').hidden = state.detailTab !== 'ai';

  document.querySelectorAll('#detail-tabs-bar .u-tab').forEach((tab) => {
    const active = tab.dataset.detailTab === state.detailTab;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });
}

function renderDetailView(mistakeId) {
  const m = store.getMistakeById(mistakeId);
  if (!m) {
    switchPage(state.detailReturnPage || 'mistakes');
    return;
  }
  state.currentDetailId = mistakeId;

  const shell = document.getElementById('detail-shell');
  shell.classList.toggle('is-focus-mode', state.focusMode);
  document.getElementById('btn-toggle-focus').setAttribute('aria-pressed', String(state.focusMode));
  document.getElementById('btn-toggle-focus').textContent = state.focusMode ? '退出专注模式' : '🎯 专注重做模式';
  syncDetailTabView();
  syncDetailSpoilerView();

  const subject = store.getSubjectById(m.subject_id);
  document.getElementById('detail-dialog-title').textContent = `${subject?.name || ''} · ${m.knowledge_point || '综合知识点'}`;

  const badgesEl = document.getElementById('detail-badges');
  badgesEl.replaceChildren();
  if (Array.isArray(m.stuck_tags) && m.stuck_tags.length > 0) {
    const stuckChip = document.createElement('span');
    stuckChip.className = 'detail-tag-chip detail-tag-stuck';
    stuckChip.textContent = `🎯 卡点：${m.stuck_tags.join(' / ')}`;
    badgesEl.appendChild(stuckChip);
  }
  [m.error_reason, `${m.grade_snapshot || ''}${m.semester_snapshot || ''}`, m.difficulty || '中等']
    .filter(Boolean)
    .forEach((label) => {
      const chip = document.createElement('span');
      chip.className = 'detail-tag-chip';
      chip.textContent = label;
      badgesEl.appendChild(chip);
    });

  const masteryBadge = document.getElementById('detail-mastery-badge');
  if (masteryBadge) {
    const streak = Number(m.correct_streak || 0);
    const reviews = Number(m.review_count || 0);
    let pillClass = 'detail-mastery-pill';
    let pillText = '待巩固 0/2';
    if (m.status === 'mastered') {
      pillClass += ' is-mastered';
      pillText = '🏆 已攻克';
    } else if (streak >= 1) {
      pillClass += ' is-consolidating';
      pillText = `巩固中 ${streak}/2`;
    }
    masteryBadge.replaceChildren();
    const labelSpan = document.createElement('span');
    labelSpan.textContent = '掌握度';
    const pillSpan = document.createElement('span');
    pillSpan.className = pillClass;
    pillSpan.textContent = pillText;
    const revSpan = document.createElement('span');
    revSpan.textContent = `(已复习 ${reviews} 次)`;
    masteryBadge.append(labelSpan, pillSpan, revSpan);
  }

  renderRichContent(document.getElementById('detail-question-md'), m.question_md);
  enhanceDetailQuestionTables();
  renderDetailQuizBox(m);

  const wrongNoteEl = document.getElementById('detail-wrong-note');
  wrongNoteEl.replaceChildren();
  const noteTitle = document.createElement('div');
  noteTitle.className = 'wrong-note-card-title';
  noteTitle.textContent = '⚠️ 历史错因回顾';
  const noteBody = document.createElement('div');
  noteBody.textContent = m.wrong_note || '暂无备注（可在右上角「⋯」中编辑补充错因）';
  wrongNoteEl.append(noteTitle, noteBody);

  renderRichContent(document.getElementById('detail-analysis-md'), m.analysis_md);
  renderRichContent(document.getElementById('detail-variant-q-md'), m.variant_question_md || '暂无变式题，点击上方按钮让 AI 出一道同类型题吧');
  const ansDetails = document.getElementById('details-variant-answer');
  ansDetails.hidden = !m.variant_answer_md;
  renderRichContent(document.getElementById('detail-variant-a-md'), m.variant_answer_md || '');

  renderDetailAiChat(m);

  const statusBtn = document.getElementById('btn-toggle-status');
  const streak = Number(m.correct_streak || 0);
  statusBtn.classList.toggle('is-mastered-done', m.status === 'mastered');
  if (m.status === 'mastered') {
    statusBtn.textContent = '🏆 已攻克（点击移回待攻克）';
  } else if (streak >= 1) {
    statusBtn.textContent = `✓ 再对 1 次即可攻克 (${streak}/2)`;
  } else {
    statusBtn.textContent = '✓ 本次做对，熟练度 +1';
  }
}

function openDetailDialog(mistakeId) {
  const m = store.getMistakeById(mistakeId);
  if (!m) return;
  if (state.activePage !== 'detail') {
    state.detailReturnPage = state.activePage;
  }
  state.currentDetailId = mistakeId;
  state.focusMode = false;
  state.detailTab = 'analysis';
  state.detailAnalysisUnlocked = false;
  state.detailScratchOpen = false;
  state.detailAiMessages = [];
  state.detailQuizPassedForCurrentView = false;
  state.detailQuizReviewCounted = false;
  document.getElementById('details-variant-answer').open = false;
  document.getElementById('input-ai-ask').value = '';
  const dropdown = document.getElementById('detail-more-dropdown');
  if (dropdown) dropdown.hidden = true;
  if (scratchpadCtrl) scratchpadCtrl.clear();

  switchPage('detail');
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function toggleFocusMode() {
  state.focusMode = !state.focusMode;
  const shell = document.getElementById('detail-shell');
  const btn = document.getElementById('btn-toggle-focus');
  shell.classList.toggle('is-focus-mode', state.focusMode);
  btn.setAttribute('aria-pressed', String(state.focusMode));
  btn.textContent = state.focusMode ? '退出专注模式' : '🎯 专注重做模式';
  syncDetailTabView();
}

async function handleGenerateMoreVariant(difficultyMode) {
  const m = store.getMistakeById(state.currentDetailId);
  if (!m) return;
  const qBox = document.getElementById('detail-variant-q-md');
  const aBox = document.getElementById('detail-variant-a-md');
  const ansDetails = document.getElementById('details-variant-answer');
  const genBtns = document.querySelectorAll('[data-gen-variant]');

  ansDetails.open = false;
  ansDetails.hidden = true;
  aBox.replaceChildren();
  qBox.textContent = `AI 正在命制「${difficultyMode}」变式题...`;
  genBtns.forEach((b) => { b.disabled = true; });

  try {
    const res = await generateMoreVariant({ mistake: m, difficultyMode });
    store.updateMistake(m._id, {
      variant_question_md: res.variant_question_md,
      variant_answer_md: res.variant_answer_md
    });
    renderRichContent(qBox, res.variant_question_md);
    renderRichContent(aBox, res.variant_answer_md || '');
    ansDetails.open = false;
    ansDetails.hidden = !res.variant_answer_md;
  } catch (err) {
    renderRichContent(qBox, m.variant_question_md || '暂无变式题');
    renderRichContent(aBox, m.variant_answer_md || '');
    ansDetails.hidden = !m.variant_answer_md;
    showNoticeDialog(`生成变式题失败：${err.message}`, '生成提示');
  } finally {
    genBtns.forEach((b) => { b.disabled = false; });
  }
}

async function handleDetailAiTutor(promptType, customQuestion = '') {
  const m = store.getMistakeById(state.currentDetailId);
  if (!m) return;
  const labelMap = {
    parent_script: '🗣️ 请生成家长讲题话术',
    simple_explain: '🎈 请用生活比喻讲一遍'
  };
  const userText = customQuestion || labelMap[promptType] || '请辅导这道题';
  state.detailAiMessages.push({ role: 'user', md: userText });
  const thinkingMsg = { role: 'ai', md: 'AI 思考中...' };
  state.detailAiMessages.push(thinkingMsg);
  renderDetailAiChat(m);

  try {
    const md = await askMistakeTutor({ mistake: m, promptType, customQuestion });
    thinkingMsg.md = md;
  } catch (err) {
    thinkingMsg.md = `AI 辅助调用失败：${err.message}`;
  }
  renderDetailAiChat(m);
}

function populateEditModalSubFields(subjectId, _grade, _semester, currentKp, _currentChapId, currentReason) {
  const subject = store.getSubjectById(subjectId);
  const kpList = document.getElementById('edit-kp-datalist');
  kpList.replaceChildren();
  for (const kp of subject?.knowledge_points || []) {
    const opt = document.createElement('option');
    opt.value = kp;
    kpList.appendChild(opt);
  }
  if (currentKp !== undefined) {
    document.getElementById('edit-kp-input').value = currentKp;
  }

  const reasonSel = document.getElementById('edit-reason-select');
  reasonSel.replaceChildren();
  for (const r of subject?.error_reasons || []) {
    const opt = document.createElement('option');
    opt.value = r;
    opt.textContent = r;
    if (r === currentReason) opt.selected = true;
    reasonSel.appendChild(opt);
  }
}

function openEditMistakeDialog() {
  const m = store.getMistakeById(state.currentDetailId);
  if (!m) return;

  const childSel = document.getElementById('edit-child-select');
  childSel.replaceChildren();
  for (const c of store.getChildren()) {
    const opt = document.createElement('option');
    opt.value = c._id;
    opt.textContent = `${c.name}（${c.current_grade || ''}${c.current_semester || ''}）`;
    if (c._id === m.child_id) opt.selected = true;
    childSel.appendChild(opt);
  }

  const child = store.getChildById(m.child_id);
  const gradeSel = document.getElementById('edit-grade-select');
  const gradeVal = m.grade_snapshot || child?.current_grade || '一年级';
  if (![...gradeSel.options].some((o) => o.value === gradeVal)) {
    const extraOpt = document.createElement('option');
    extraOpt.value = gradeVal;
    extraOpt.textContent = gradeVal;
    gradeSel.appendChild(extraOpt);
  }
  gradeSel.value = gradeVal;

  const semSel = document.getElementById('edit-semester-select');
  semSel.value = m.semester_snapshot || child?.current_semester || '上册';

  const subjSel = document.getElementById('edit-subject-select');
  subjSel.replaceChildren();
  for (const s of store.getSubjects()) {
    const opt = document.createElement('option');
    opt.value = s._id;
    opt.textContent = s.name;
    if (s._id === m.subject_id) opt.selected = true;
    subjSel.appendChild(opt);
  }

  document.getElementById('edit-difficulty-select').value = m.difficulty || '中等';
  populateEditModalSubFields(
    m.subject_id,
    m.grade_snapshot,
    m.semester_snapshot,
    m.knowledge_point || '',
    m.chapter_id,
    m.error_reason
  );

  document.getElementById('edit-wrong-note').value = m.wrong_note || '';
  const editStdInput = document.getElementById('edit-standard-answers');
  if (editStdInput) editStdInput.value = formatStandardAnswersInput(m.standard_answers);
  editEditors.question.setValue(m.question_md || '');
  editEditors.analysis.setValue(m.analysis_md || '');

  document.getElementById('dialog-edit-mistake').showModal();
}

let reanalyzeDraftResult = null;
let reanalyzeSourceMistake = null;

function openAiReanalyzeDialog(draftOverride = null) {
  const m = store.getMistakeById(state.currentDetailId);
  if (!m) return;
  reanalyzeSourceMistake = draftOverride ? { ...m, ...draftOverride } : { ...m };
  reanalyzeDraftResult = null;

  const instrEl = document.getElementById('reanalyze-instruction');
  const syncVarEl = document.getElementById('reanalyze-sync-variant');
  const statusEl = document.getElementById('reanalyze-status-text');
  const previewBox = document.getElementById('reanalyze-preview-box');
  const progressBox = document.getElementById('reanalyze-progress-box');
  const applyBtn = document.getElementById('btn-apply-ai-reanalyze');
  const runBtn = document.getElementById('btn-run-ai-reanalyze');

  populateModelProfileSelect(document.getElementById('reanalyze-model-select'));

  if (instrEl) {
    instrEl.value = draftOverride ? '请按修改后的题干重新分析错因、解答步骤与标准答案' : '';
    instrEl.disabled = false;
  }
  if (syncVarEl) {
    syncVarEl.checked = false;
    syncVarEl.disabled = false;
  }
  document.querySelectorAll('#reanalyze-quick-chips .reanalyze-chip').forEach((btn) => {
    btn.disabled = false;
  });
  if (statusEl) statusEl.textContent = '';
  if (previewBox) previewBox.hidden = true;
  if (progressBox) progressBox.hidden = true;
  if (applyBtn) applyBtn.disabled = true;
  if (runBtn) {
    runBtn.disabled = false;
    runBtn.textContent = '✨ 开始 AI 分析';
  }

  document.getElementById('dialog-ai-reanalyze').showModal();
}

// ==================== A4 错题卷 / 诊断报告打印预览 ====================
function renderDiagnosisPrintSheet(preview, child, customTitle) {
  const report = state.printDiagnosisReport || store.getLatestAiReport(child?._id, state.analyticsSubjectId);
  const defaultTitle = `${child?.name || ''} · ${report?.scope_label || '学情'} AI 诊断报告单`;

  const header = document.createElement('div');
  header.className = 'paper-header';
  const h2 = document.createElement('h2');
  h2.textContent = customTitle || defaultTitle;
  const meta = document.createElement('div');
  meta.className = 'paper-meta';
  const genDate = report?.created_at ? formatDate(report.created_at) : new Date().toLocaleDateString();
  const modelText = report?.model_used || 'AI 诊断引擎';
  meta.textContent = `学生：${child?.name || ''}（${child?.current_grade || ''}${child?.current_semester || ''}）  |  诊断日期：${genDate}  |  模型：${modelText}`;
  header.append(h2, meta);
  preview.appendChild(header);

  if (!report) {
    const p = document.createElement('p');
    p.textContent = '暂无可打印的诊断报告，请先执行一次 AI 诊断。';
    preview.appendChild(p);
    return;
  }

  // 1. 学情总评
  const secSummary = document.createElement('div');
  secSummary.className = 'diag-print-section';
  const h3Sum = document.createElement('h3');
  h3Sum.className = 'diag-print-sec-title';
  h3Sum.textContent = '一、学情总评';
  const pSum = document.createElement('p');
  pSum.className = 'diag-print-summary';
  pSum.textContent = report.summary;
  secSummary.append(h3Sum, pSum);
  preview.appendChild(secSummary);

  // 2. 核心薄弱点与调整方案
  if (Array.isArray(report.root_causes) && report.root_causes.length > 0) {
    const secCauses = document.createElement('div');
    secCauses.className = 'diag-print-section';
    const h3Causes = document.createElement('h3');
    h3Causes.className = 'diag-print-sec-title';
    h3Causes.textContent = '二、核心薄弱点与靶向调整方案';
    secCauses.appendChild(h3Causes);

    report.root_causes.forEach((rc, idx) => {
      const box = document.createElement('div');
      box.className = 'diag-print-cause-box';
      const title = document.createElement('div');
      title.className = 'diag-print-cause-title';
      title.textContent = `${idx + 1}. [${rc.severity === 'high' ? '高优先' : '需巩固'}] ${rc.title}`;
      box.appendChild(title);

      if (rc.cause || rc.detail) {
        const pCause = document.createElement('p');
        pCause.className = 'diag-print-line';
        pCause.textContent = `【薄弱根因】${rc.cause || rc.detail}`;
        box.appendChild(pCause);
      }
      if (rc.adjustment) {
        const pAdj = document.createElement('p');
        pAdj.className = 'diag-print-line';
        pAdj.textContent = `【如何调整】${rc.adjustment}`;
        box.appendChild(pAdj);
      }
      secCauses.appendChild(box);
    });
    preview.appendChild(secCauses);
  }

  // 3. 本周靶向调整行动
  if (Array.isArray(report.action_plan) && report.action_plan.length > 0) {
    const secPlan = document.createElement('div');
    secPlan.className = 'diag-print-section';
    const h3Plan = document.createElement('h3');
    h3Plan.className = 'diag-print-sec-title';
    h3Plan.textContent = '三、本周靶向调整行动';
    const ol = document.createElement('ol');
    ol.className = 'diag-print-plan-list';
    for (const step of report.action_plan) {
      const li = document.createElement('li');
      li.textContent = step;
      ol.appendChild(li);
    }
    secPlan.append(h3Plan, ol);
    preview.appendChild(secPlan);
  }

  const signFooter = document.createElement('div');
  signFooter.className = 'diag-print-sign-footer';
  signFooter.textContent = '家长签字：______________    学生复盘日期：______________    本周达成情况：□ 已达成  □ 需加练';
  preview.appendChild(signFooter);
}

function renderPrintPaper() {
  const child = store.getChildById(state.currentChildId);
  const subjectsMap = new Map(store.getSubjects().map((s) => [s._id, s.name]));
  const preview = document.getElementById('print-sheet-preview');
  const titleInput = document.getElementById('input-print-title');
  const paperOpts = document.getElementById('print-paper-only-opts');
  const dialogTitle = document.getElementById('print-dialog-title');
  const customTitle = titleInput?.value.trim();

  preview.replaceChildren();

  if (state.printMode === 'diagnosis') {
    if (paperOpts) paperOpts.hidden = true;
    if (dialogTitle) dialogTitle.textContent = 'A4 学情诊断报告预览';
    if (titleInput) titleInput.placeholder = '自定义报告标题（选填，如：四年级数学期中诊断报告）';
    renderDiagnosisPrintSheet(preview, child, customTitle);
    return;
  }

  if (paperOpts) paperOpts.hidden = false;
  if (dialogTitle) dialogTitle.textContent = 'A4 错题巩固卷预览';
  if (titleInput) titleInput.placeholder = '自定义试卷标题（选填，如：期中前数学复习卷）';

  let items = [];
  let defaultTitle = '';
  if (state.printSource === 'mistakes') {
    const allChild = store.getMistakes({
      childId: state.currentChildId,
      semesterMode: 'all',
      subjectId: 'all'
    });
    items = allChild.filter((m) => state.mistakesSelectedIds.has(m._id));
    const subjLabel = state.mistakesSubjectId === 'all' ? '全科' : subjectsMap.get(state.mistakesSubjectId) || '';
    defaultTitle = `${child?.name || ''} · ${child?.current_grade || ''}${subjLabel}错题重做练习卷`;
  } else {
    const subjLabel = state.practiceSubjectId === 'all' ? '全科' : subjectsMap.get(state.practiceSubjectId) || '';
    const pool = getPracticePool();
    items = state.practiceSelectedIds.size > 0
      ? pool.filter((m) => state.practiceSelectedIds.has(m._id))
      : pool;
    defaultTitle = `${child?.name || ''} · ${child?.current_grade || ''}${subjLabel}错题巩固练习卷`;
  }

  const includeSpace = document.getElementById('opt-print-space').checked;
  const includeVariants = document.getElementById('opt-print-variants').checked;
  const includeAnswers = document.getElementById('opt-print-answers').checked;

  const header = document.createElement('div');
  header.className = 'paper-header';
  const h2 = document.createElement('h2');
  h2.textContent = customTitle || defaultTitle;
  const meta = document.createElement('div');
  meta.className = 'paper-meta';
  meta.textContent = `共 ${items.length} 题  |  日期：${new Date().toLocaleDateString()}  |  姓名：________  得分：________`;
  header.append(h2, meta);
  preview.appendChild(header);

  state.lastPrintPaperMeta = {
    title: customTitle || defaultTitle,
    mistake_ids: items.map((m) => m._id),
    include_variants: includeVariants
  };

  if (items.length === 0) {
    const p = document.createElement('p');
    p.textContent = '请先勾选至少一道题目后再组卷打印。';
    preview.appendChild(p);
  } else {
    items.forEach((m, idx) => {
      const itemEl = document.createElement('div');
      itemEl.className = 'paper-item';

      const head = document.createElement('div');
      head.className = 'paper-item-head';
      head.textContent = `第 ${idx + 1} 题  [${subjectsMap.get(m.subject_id) || ''} · ${m.knowledge_point || m.chapter_title}]`;
      itemEl.appendChild(head);

      const qBox = document.createElement('div');
      qBox.className = 'md-content';
      renderRichContent(qBox, m.question_md);
      itemEl.appendChild(qBox);

      if (includeSpace) {
        const blank = document.createElement('div');
        blank.className = 'paper-blank-space';
        itemEl.appendChild(blank);
      }

      if (includeVariants && m.variant_question_md) {
        const vHead = document.createElement('div');
        vHead.className = 'paper-item-head';
        vHead.style.marginTop = '8px';
        vHead.textContent = `变式巩固（${idx + 1}）：`;
        const vBox = document.createElement('div');
        vBox.className = 'md-content';
        renderRichContent(vBox, m.variant_question_md);
        itemEl.append(vHead, vBox);
        if (includeSpace) {
          const blank2 = document.createElement('div');
          blank2.className = 'paper-blank-space';
          itemEl.appendChild(blank2);
        }
      }

      preview.appendChild(itemEl);
    });

    if (includeAnswers) {
      const ansPage = document.createElement('div');
      ansPage.className = 'paper-answer-page';
      const ansTitle = document.createElement('h3');
      ansTitle.textContent = '参考答案与点拨（家长核对页）';
      ansPage.appendChild(ansTitle);

      items.forEach((m, idx) => {
        const block = document.createElement('div');
        block.className = 'paper-item';
        const label = document.createElement('div');
        label.className = 'paper-item-head';
        label.textContent = `第 ${idx + 1} 题解析：`;
        const ansBody = document.createElement('div');
        ansBody.className = 'md-content';
        renderRichContent(ansBody, m.analysis_md);
        block.append(label, ansBody);
        if (includeVariants && m.variant_answer_md) {
          const hr = document.createElement('hr');
          hr.style.border = 'none';
          hr.style.borderTop = '1px dashed #D1D5DB';
          hr.style.margin = '8px 0';
          const vLabel = document.createElement('div');
          vLabel.className = 'paper-item-head';
          vLabel.textContent = '变式题参考答案：';
          const vAns = document.createElement('div');
          vAns.className = 'md-content';
          renderRichContent(vAns, m.variant_answer_md);
          block.append(hr, vLabel, vAns);
        }
        ansPage.appendChild(block);
      });

      preview.appendChild(ansPage);
    }
  }

  document.getElementById('print-mount').replaceChildren(preview.cloneNode(true));
}

// ==================== 主题与事件绑定 ====================
const THEMES = [
  {
    id: 'light',
    emoji: '🚀',
    label: '活力探索',
    motto: '攻克每道错题，天天进步',
    color: '#F6F8FC',
    svg: '<svg width="24" height="24" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="13" fill="#EFF6FF"/><path d="M16 6c3.8 2.8 5.8 7 5.8 11.4l-2.6 2.2h-6.4l-2.6-2.2C10.2 13 12.2 8.8 16 6z" fill="#3B7BFF"/><circle cx="16" cy="13.5" r="2.3" fill="#FFF"/><path d="M10.2 16.5L7.5 19l2.7 1.4M21.8 16.5L24.5 19l-2.7 1.4" stroke="#2563EB" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 21.5l2 4 2-4" fill="#F59E0B"/></svg>'
  },
  {
    id: 'warm',
    emoji: '🦉',
    label: '暖心书房',
    motto: '猫头鹰陪你认真复盘',
    color: '#FAF7F2',
    svg: '<svg width="24" height="24" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="13" fill="#FEF3C7"/><ellipse cx="16" cy="17.5" rx="8.5" ry="8" fill="#0F766E"/><path d="M9.5 11.5L12 8l2 3M22.5 11.5L20 8l-2 3" stroke="#0F766E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12.8" cy="15.5" r="2.8" fill="#FFF" stroke="#F59E0B" stroke-width="1.4"/><circle cx="19.2" cy="15.5" r="2.8" fill="#FFF" stroke="#F59E0B" stroke-width="1.4"/><circle cx="12.8" cy="15.5" r="1.1" fill="#1F2421"/><circle cx="19.2" cy="15.5" r="1.1" fill="#1F2421"/><path d="M14.8 18.5l1.2 1.8 1.2-1.8z" fill="#F59E0B"/></svg>'
  },
  {
    id: 'mint',
    emoji: '🐸',
    label: '森系薄荷',
    motto: '清新护眼，轻松学数学',
    color: '#F1FBF7',
    svg: '<svg width="24" height="24" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="13" fill="#D1FAE5"/><ellipse cx="16" cy="18.5" rx="9" ry="7" fill="#10B981"/><circle cx="12" cy="12" r="3" fill="#10B981"/><circle cx="20" cy="12" r="3" fill="#10B981"/><circle cx="12" cy="12" r="1.5" fill="#FFF"/><circle cx="20" cy="12" r="1.5" fill="#FFF"/><circle cx="12.3" cy="12" r=".8" fill="#0F2922"/><circle cx="20.3" cy="12" r=".8" fill="#0F2922"/><path d="M12.5 19.5c1.8 1.8 5.2 1.8 7 0" stroke="#FFF" stroke-width="1.8" stroke-linecap="round"/></svg>'
  },
  {
    id: 'dark',
    emoji: '🌙',
    label: '星空夜读',
    motto: '柔和暗夜，专注不刺眼',
    color: '#0F172A',
    svg: '<svg width="24" height="24" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="13" fill="#1E293B"/><path d="M19.5 8.5a7.5 7.5 0 1 0 4 11.2 6 6 0 0 1-4-11.2z" fill="#FBBF24"/><path d="M22 10l.8 1.6 1.7.2-1.2 1.2.3 1.7-1.6-.8-1.5.8.3-1.7-1.2-1.2 1.6-.2z" fill="#60A5FA"/></svg>'
  }
];
const VALID_THEMES = THEMES.map((t) => t.id);

function renderThemeMenus() {
  ['desktop-theme-menu', 'mobile-theme-menu'].forEach((id) => {
    const menu = document.getElementById(id);
    if (!menu) return;
    menu.replaceChildren();
    for (const t of THEMES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-chip';
      btn.dataset.themeChoice = t.id;
      btn.setAttribute('role', 'option');

      const dot = document.createElement('span');
      dot.className = `theme-dot theme-dot-${t.id}`;
      const emoji = document.createElement('span');
      emoji.textContent = t.emoji;
      const label = document.createElement('span');
      label.textContent = t.label;
      const chk = document.createElement('span');
      chk.className = 'theme-chip-check';
      chk.textContent = '✓';

      btn.append(dot, emoji, label, chk);
      menu.appendChild(btn);
    }
  });
}

function getEffectiveTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (VALID_THEMES.includes(saved)) return saved;
  } catch {}
  const meta = document.querySelector('meta[name="color-scheme"]');
  return meta?.content === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme, persist = true) {
  const themeObj = THEMES.find((t) => t.id === theme) || THEMES[0];
  const next = themeObj.id;
  document.documentElement.dataset.theme = next;
  const colorMeta = document.querySelector('meta[name="color-scheme"]');
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (colorMeta) colorMeta.content = next === 'dark' ? 'dark' : 'light';
  if (themeColorMeta) themeColorMeta.content = themeObj.color;

  const dDot = document.getElementById('desktop-theme-dot');
  const dLabel = document.getElementById('desktop-theme-label');
  if (dDot) dDot.className = `theme-dot theme-dot-${next}`;
  if (dLabel) dLabel.textContent = `${themeObj.emoji} ${themeObj.label}`;

  const captureMascot = document.getElementById('capture-theme-mascot');
  if (captureMascot) captureMascot.innerHTML = themeObj.svg.replace('width="24" height="24"', 'width="38" height="38"');
  const topbarIllust = document.getElementById('topbar-theme-illust');
  if (topbarIllust) topbarIllust.innerHTML = themeObj.svg.replace('width="24" height="24"', 'width="26" height="26"');

  document.querySelectorAll('.theme-chip[data-theme-choice]').forEach((btn) => {
    const active = btn.dataset.themeChoice === next;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
  }
}

function bindEvents() {
  initDialogFallbacks();
  initScienceModule({
    store,
    getActiveChild: () => getActiveChild(),
    confirmDialog: (opts) => askConfirm(opts),
    onMistakesChanged: () => syncGlobalChildSelects(),
    showToast: (msg) => showProgressToast(msg)
  });

  const onChildChange = (newId) => {
    state.currentChildId = newId;
    saveSelectedChildId(newId);
    state.mistakesKnowledgePoint = '';
    state.mistakesChapterId = '';
    state.mistakesReason = '';
    state.practiceSelectedIds.clear();
    resetScienceStateForChild(getActiveChild());
    renderCurrentPage();
  };
  document.getElementById('global-child-select').addEventListener('change', (e) => onChildChange(e.target.value));
  document.getElementById('mobile-child-select').addEventListener('change', (e) => onChildChange(e.target.value));

  const setupChildPicker = (pickerId, btnId, menuId) => {
    const picker = document.getElementById(pickerId);
    const btn = document.getElementById(btnId);
    const menu = document.getElementById(menuId);
    if (!picker || !btn || !menu) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      document.querySelectorAll('.child-picker-menu, .theme-popover').forEach((el) => { el.hidden = true; });
      document.querySelectorAll('.child-picker').forEach((el) => el.classList.remove('is-open'));
      menu.hidden = !willOpen;
      picker.classList.toggle('is-open', willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    menu.addEventListener('click', (e) => {
      const opt = e.target.closest('.child-option-btn');
      if (!opt) return;
      menu.hidden = true;
      picker.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      if (opt.dataset.childId) onChildChange(opt.dataset.childId);
    });
  };
  setupChildPicker('desktop-child-picker', 'btn-desktop-child-picker', 'desktop-child-menu');
  setupChildPicker('mobile-child-picker', 'btn-mobile-child-picker', 'mobile-child-menu');

  document.querySelectorAll('.nav-btn, .m-nav-btn, .mobile-manage-subnav .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.page) switchPage(btn.dataset.page);
    });
  });

  // 错题本筛选
  document.getElementById('btn-goto-capture').addEventListener('click', () => switchPage('capture'));
  document.getElementById('mistakes-subject-select').addEventListener('change', (e) => {
    state.mistakesSubjectId = e.target.value;
    state.mistakesKnowledgePoint = '';
    state.mistakesChapterId = '';
    state.mistakesReason = '';
    renderMistakesPage();
  });
  document.getElementById('mistakes-kp-select').addEventListener('change', (e) => {
    state.mistakesKnowledgePoint = e.target.value;
    renderMistakesPage();
  });
  document.getElementById('mistakes-semester-select').addEventListener('change', (e) => {
    state.mistakesSemesterMode = e.target.value;
    state.mistakesChapterId = '';
    renderMistakesPage();
  });
  document.getElementById('mistakes-reason-select').addEventListener('change', (e) => {
    state.mistakesReason = e.target.value;
    renderMistakesPage();
  });
  document.getElementById('btn-mistakes-more-filter').addEventListener('click', () => {
    state.mistakesMoreOpen = !state.mistakesMoreOpen;
    renderMistakesPage();
  });
  document.getElementById('btn-mistakes-paper-mode').addEventListener('click', () => {
    state.mistakesPaperMode = !state.mistakesPaperMode;
    renderMistakesPage();
  });
  document.getElementById('btn-paper-exit').addEventListener('click', () => {
    state.mistakesPaperMode = false;
    renderMistakesPage();
  });
  document.getElementById('btn-paper-select-all').addEventListener('click', () => {
    (state.currentFilteredMistakes || []).forEach((m) => state.mistakesSelectedIds.add(m._id));
    renderMistakesPage();
  });
  document.getElementById('btn-paper-clear').addEventListener('click', () => {
    state.mistakesSelectedIds.clear();
    renderMistakesPage();
  });
  document.getElementById('btn-paper-random-draw').addEventListener('click', () => {
    const pool = [...(state.currentFilteredMistakes || [])];
    const count = parseInt(document.getElementById('paper-draw-count').value, 10) || 8;
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    state.mistakesSelectedIds.clear();
    pool.slice(0, count).forEach((m) => state.mistakesSelectedIds.add(m._id));
    renderMistakesPage();
  });
  document.getElementById('btn-mistakes-batch-delete')?.addEventListener('click', async () => {
    const ids = [...state.mistakesSelectedIds];
    if (ids.length === 0) return;
    const ok = await askConfirm({
      title: '批量删除错题',
      message: `删除后无法恢复，确认删除选中的 ${ids.length} 道错题吗？`,
      okText: `确认删除 (${ids.length})`
    });
    if (!ok) return;
    ids.forEach((id) => {
      state.mistakesSelectedIds.delete(id);
      state.practiceSelectedIds.delete(id);
    });
    const syncPromise = store.deleteMistakes(ids);
    syncGlobalChildSelects();
    renderMistakesPage();
    const res = await syncPromise;
    if (res && res.ok === false && res.error) {
      showNoticeDialog(res.error, '操作提示');
      syncGlobalChildSelects();
      renderMistakesPage();
    }
  });
  document.getElementById('btn-mistakes-open-print').addEventListener('click', () => {
    state.printMode = 'paper';
    state.printSource = 'mistakes';
    renderPrintPaper();
    document.getElementById('dialog-print').showModal();
  });
  document.querySelectorAll('#mistakes-status-tabs .u-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.mistakesStatus = tab.dataset.status;
      renderMistakesPage();
    });
  });

  // 初始化态 3 核对富文本编辑器 & 编辑弹窗富文本编辑器
  reviewEditors = {
    question: createRichEditor({ hostEl: document.getElementById('review-question-editor'), placeholder: '输入或修改原题题干...', minHeight: 170 })
  };
  document.getElementById('review-question-editor').addEventListener('input', updateReviewCharCount);

  editEditors = {
    question: createRichEditor({ hostEl: document.getElementById('edit-question-editor'), placeholder: '输入或修改原题题干...', minHeight: 200 }),
    analysis: createRichEditor({ hostEl: document.getElementById('edit-analysis-editor'), placeholder: '输入或修改错因点拨与正确解答...', minHeight: 200 })
  };

  // 公式 & 函数图录入弹窗
  let formulaConfirmCb = null;
  let plotConfirmCb = null;
  const formulaDlg = document.getElementById('dialog-formula');
  const formulaInput = document.getElementById('input-formula-latex');
  const formulaPreview = document.getElementById('formula-preview-box');
  const updateFormulaPreview = () => {
    const val = formulaInput.value.trim();
    if (!val) {
      formulaPreview.textContent = '预览区';
      return;
    }
    const span = document.createElement('span');
    renderMathFormulaEl(span, val);
    formulaPreview.replaceChildren(span);
  };
  formulaInput.addEventListener('input', updateFormulaPreview);
  document.querySelectorAll('#formula-template-pills [data-tpl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      formulaInput.value = btn.dataset.tpl || '';
      updateFormulaPreview();
      formulaInput.focus();
    });
  });
  document.getElementById('form-formula').addEventListener('submit', (e) => {
    if (e.submitter?.value === 'save' && formulaConfirmCb) {
      formulaConfirmCb(formulaInput.value.trim());
    }
    formulaConfirmCb = null;
  });

  const plotDlg = document.getElementById('dialog-plot');
  const plotExprInput = document.getElementById('input-plot-expr');
  const plotRangeSel = document.getElementById('select-plot-range');
  const plotPreview = document.getElementById('plot-preview-box');
  const updatePlotPreview = () => {
    const r = Number(plotRangeSel.value) || 6;
    try {
      const svg = generateFunctionPlotSvg({
        expr: plotExprInput.value,
        xMin: -r,
        xMax: r,
        yMin: -r,
        yMax: r
      });
      plotPreview.innerHTML = svg;
      plotPreview.dataset.svg = svg;
    } catch (err) {
      plotPreview.textContent = `表达式有误：${err.message}`;
      delete plotPreview.dataset.svg;
    }
  };
  plotExprInput.addEventListener('input', updatePlotPreview);
  plotRangeSel.addEventListener('change', updatePlotPreview);
  document.querySelectorAll('#plot-preset-pills [data-expr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotExprInput.value = btn.dataset.expr || '';
      updatePlotPreview();
    });
  });
  document.getElementById('form-plot').addEventListener('submit', (e) => {
    if (e.submitter?.value === 'save' && plotConfirmCb && plotPreview.dataset.svg) {
      plotConfirmCb(plotPreview.dataset.svg);
    }
    plotConfirmCb = null;
  });

  registerRichMediaHandlers({
    onOpenFormula: ({ initialLatex, onConfirm }) => {
      formulaConfirmCb = onConfirm;
      formulaInput.value = initialLatex || '';
      updateFormulaPreview();
      formulaDlg.showModal();
    },
    onOpenPlot: ({ onConfirm }) => {
      plotConfirmCb = onConfirm;
      updatePlotPreview();
      plotDlg.showModal();
    }
  });

  // 拍错题（选图 -> 框选区域 -> 核对修改入库）
  cropCtrl = createCropController({
    overlayEl: document.getElementById('crop-overlay'),
    boxEl: document.getElementById('crop-box'),
    infoEl: document.getElementById('crop-region-info')
  });

  document.getElementById('btn-goto-ai-config').addEventListener('click', () => {
    switchPage('ai-config');
  });
  const onQuickModelSwitch = (val) => {
    if (val === 'demo' || val === 'server') {
      store.saveAiConfig({ mode: val });
    } else {
      const [pid, ...rest] = val.split('::');
      store.selectAiModel(pid, rest.join('::'));
    }
    renderCurrentPage();
    // 纠错对话框是独立 <dialog>，renderCurrentPage() 只重渲染页面内容区，需单独同步下拉
    populateModelProfileSelect(document.getElementById('reanalyze-model-select'));
  };
  document.getElementById('capture-model-select').addEventListener('change', (e) => onQuickModelSwitch(e.target.value));
  document.getElementById('analytics-model-select').addEventListener('change', (e) => onQuickModelSwitch(e.target.value));
  document.getElementById('reanalyze-model-select').addEventListener('change', (e) => onQuickModelSwitch(e.target.value));
  document.getElementById('review-model-select').addEventListener('change', (e) => onQuickModelSwitch(e.target.value));
  document.getElementById('input-camera').addEventListener('change', (e) => {
    handleImageSelected(e.target.files?.[0]);
    e.target.value = '';
  });
  document.getElementById('input-album').addEventListener('change', (e) => {
    handleImageSelected(e.target.files?.[0]);
    e.target.value = '';
  });
  document.getElementById('btn-demo-photo').addEventListener('click', () => {
    setCapturedImage(generateDemoExamPhoto('random'));
  });
  document.getElementById('btn-crop-all').addEventListener('click', () => cropCtrl?.selectAll());
  document.getElementById('btn-rotate-img').addEventListener('click', async () => {
    if (!state.captureImage) return;
    const rotated = await rotateDataUrl90(state.captureImage.dataUrl);
    state.captureImage = { ...state.captureImage, ...rotated };
    document.getElementById('crop-source-img').src = state.captureImage.dataUrl;
    cropCtrl?.resetDefault();
  });
  document.getElementById('btn-clear-img').addEventListener('click', () => {
    state.cropDiagramMode = false;
    setCapturedImage(null);
  });
  document.getElementById('btn-crop-cancel-diagram').addEventListener('click', () => {
    state.cropDiagramMode = false;
    setCaptureStage('review');
  });
  document.getElementById('btn-submit-crop').addEventListener('click', submitCropForRecognition);

  // 态 3 核对修改事件
  document.getElementById('btn-review-back-crop').addEventListener('click', () => {
    state.cropDiagramMode = false;
    setCaptureStage('crop');
  });
  document.getElementById('btn-recrop-diagram').addEventListener('click', () => {
    if (!state.captureImage) return;
    state.cropDiagramMode = true;
    setCaptureStage('crop');
    cropCtrl?.resetDefault();
  });
  // 原图不再展示，review-crop-thumb 节点仅保留给 openReviewStage / 清空流程做兼容
  document.getElementById('review-subject-select').addEventListener('change', (e) => {
    const child = state.captureDraft?.child || store.getChildById(state.currentChildId);
    populateReviewSubFields(e.target.value, child.current_grade, child.current_semester, undefined, '', '');
  });
  document.getElementById('btn-review-save').addEventListener('click', () => saveReviewedCapture(false));
  document.getElementById('btn-review-save-next').addEventListener('click', () => saveReviewedCapture(true));

  const runReviewAiFix = async () => {
    const inputEl = document.getElementById('input-review-ai-fix');
    const fixBtn = document.getElementById('btn-review-ai-fix');
    const instruction = inputEl?.value.trim() || '';
    if (!instruction) {
      showProgressToast('请先输入纠错要求');
      inputEl?.focus();
      return;
    }
    const child = state.captureDraft?.child || store.getChildById(state.currentChildId);
    const prevQuestionHtml = reviewEditors.question.getValue() || '';
    const currentMistake = {
      subject_id: document.getElementById('review-subject-select').value,
      knowledge_point: document.getElementById('review-kp-input').value.trim(),
      error_reason: document.getElementById('review-reason-select').value,
      difficulty: document.getElementById('review-difficulty-select').value,
      question_md: prevQuestionHtml,
      wrong_note: document.getElementById('review-wrong-note').value.trim(),
      standard_answers: parseStandardAnswersInput(document.getElementById('review-standard-answers')?.value || ''),
      analysis_md: state.captureDraft?.result?.analysis_md || '',
      variant_question_md: state.captureDraft?.result?.variant_question_md || '',
      variant_answer_md: state.captureDraft?.result?.variant_answer_md || ''
    };
    fixBtn.disabled = true;
    fixBtn.textContent = 'AI 修改中...';
    try {
      const updated = await refineMistakeWithAi({
        currentMistake,
        instruction,
        imageDataUrl: state.captureDraft?.croppedInfo?.dataUrl || '',
        child,
        subjects: store.getSubjects()
      });
      if (state.captureDraft) {
        state.captureDraft.result = { ...(state.captureDraft.result || {}), ...updated };
      }
      document.getElementById('review-subject-select').value = updated.subject_id;
      document.getElementById('review-difficulty-select').value = updated.difficulty;
      populateReviewSubFields(
        updated.subject_id,
        child.current_grade,
        child.current_semester,
        updated.knowledge_point,
        '',
        updated.error_reason
      );
      // 保留原有补裁配图 <img>（若 AI 输出中未包含）
      let nextQ = updated.question_md || prevQuestionHtml;
      const figMatch = prevQuestionHtml.match(/<p><img[^>]*class="question-figure-img"[^>]*><\/p>/i);
      if (figMatch && !/question-figure-img/i.test(nextQ)) {
        nextQ += figMatch[0];
      }
      reviewEditors.question.setValue(nextQ);
      updateReviewCharCount();
      document.getElementById('review-wrong-note').value = updated.wrong_note || '';
      const revStdInput = document.getElementById('review-standard-answers');
      if (revStdInput) revStdInput.value = formatStandardAnswersInput(updated.standard_answers);
      inputEl.value = '';
      showProgressToast('AI 已按纠错要求更新题目与解析，请核对后入库');
    } catch (err) {
      showNoticeDialog(`AI 批改失败：${err.message}`, '批改提示');
    } finally {
      fixBtn.disabled = false;
      fixBtn.textContent = '发送纠错';
    }
  };
  document.getElementById('btn-review-ai-fix')?.addEventListener('click', runReviewAiFix);
  document.getElementById('input-review-ai-fix')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runReviewAiFix();
    }
  });

  const dropzone = document.getElementById('capture-stage-pick');
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) {
      handleImageSelected(file);
    }
  });

  // 退出录入统一处理（框选底部与核对页头共用）
  document.querySelectorAll('.js-capture-exit').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cropDiagramMode = false;
      setCapturedImage(null);
      state.captureDraft = null;
      setCaptureStage('pick');
      switchPage('mistakes');
    });
  });
  document.getElementById('btn-run-ai-diagnosis').addEventListener('click', runAiDiagnosis);
  document.getElementById('btn-print-diagnosis').addEventListener('click', () => {
    const report = store.getLatestAiReport(state.currentChildId, state.analyticsSubjectId);
    if (!report) return;
    state.printMode = 'diagnosis';
    state.printDiagnosisReport = report;
    document.getElementById('input-print-title').value = '';
    renderPrintPaper();
    document.getElementById('dialog-print').showModal();
  });
  document.getElementById('analytics-semester-select').addEventListener('change', (e) => {
    state.analyticsSemesterMode = e.target.value;
    renderAnalyticsPage();
  });
  document.getElementById('analytics-subject-select').addEventListener('change', (e) => {
    state.analyticsSubjectId = e.target.value;
    renderAnalyticsPage();
  });

  // 学情报表页
  document.getElementById('reports-semester-select').addEventListener('change', (e) => {
    state.reportsSemesterMode = e.target.value;
    renderReportsPage();
  });
  document.getElementById('reports-subject-select').addEventListener('change', (e) => {
    state.reportsSubjectId = e.target.value;
    renderReportsPage();
  });

  // 举一反三（已精简独立页，仅保留防御性绑定）
  document.getElementById('btn-practice-select-all')?.addEventListener('click', () => {
    state.practiceSelectionInitialized = true;
    getPracticePool().forEach((m) => state.practiceSelectedIds.add(m._id));
    renderPracticePage();
  });
  document.getElementById('btn-practice-clear-sel')?.addEventListener('click', () => {
    state.practiceSelectionInitialized = true;
    state.practiceSelectedIds.clear();
    renderPracticePage();
  });
  document.getElementById('btn-open-print')?.addEventListener('click', () => {
    state.printMode = 'paper';
    state.printSource = 'practice';
    renderPrintPaper();
    document.getElementById('dialog-print').showModal();
  });
  document.getElementById('input-print-title').addEventListener('input', renderPrintPaper);
  ['opt-print-space', 'opt-print-variants', 'opt-print-answers'].forEach((id) => {
    document.getElementById(id).addEventListener('change', renderPrintPaper);
  });
  document.getElementById('btn-do-print').addEventListener('click', () => {
    if (state.printMode === 'paper' && state.lastPrintPaperMeta?.mistake_ids?.length > 0 && !state.currentPrintPaperSaved) {
      store.addPaper({
        child_id: state.currentChildId,
        ...state.lastPrintPaperMeta
      });
      state.currentPrintPaperSaved = true;
      renderMistakesPage();
    }
    window.print();
  });

  async function renderPreviewDomToA4PngAttachments(previewEl, baseFilename) {
    const pageW = 1240;
    const pageH = 1754;
    const padX = 84;
    const padY = 88;
    const maxW = pageW - padX * 2;
    const lineH = 38;
    const pages = [];

    let canvas = document.createElement('canvas');
    canvas.width = pageW;
    canvas.height = pageH;
    let ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageW, pageH);
    let y = padY;

    const newPage = () => {
      pages.push({
        filename: `${baseFilename}-p${pages.length + 1}.png`,
        mimeType: 'image/png',
        base64: canvas.toDataURL('image/png').split(',')[1]
      });
      canvas = document.createElement('canvas');
      canvas.width = pageW;
      canvas.height = pageH;
      ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pageW, pageH);
      y = padY;
    };

    const ensureSpace = (needed) => {
      if (y + needed > pageH - padY) newPage();
    };

    const wrapLines = (text, width, font) => {
      ctx.font = font;
      const out = [];
      for (const para of String(text || '').split(/\r?\n/)) {
        if (!para.trim()) {
          out.push('');
          continue;
        }
        let cur = '';
        for (const ch of para) {
          const next = cur + ch;
          if (ctx.measureText(next).width > width && cur) {
            out.push(cur);
            cur = ch;
          } else {
            cur = next;
          }
        }
        if (cur) out.push(cur);
      }
      return out;
    };

    const drawTextBlock = (text, { font = '24px "PingFang SC", "Microsoft YaHei", sans-serif', color = '#111827', align = 'left', indent = 0, gapAfter = 10, lh = lineH } = {}) => {
      const lines = wrapLines(text, maxW - indent, font);
      ctx.fillStyle = color;
      ctx.font = font;
      for (const line of lines) {
        ensureSpace(lh);
        if (align === 'center') {
          const w = ctx.measureText(line).width;
          ctx.fillText(line, Math.max(padX, (pageW - w) / 2), y + lh * 0.72);
        } else {
          ctx.fillText(line, padX + indent, y + lh * 0.72);
        }
        y += lh;
      }
      y += gapAfter;
    };

    const drawTable = (tableEl) => {
      const rows = [...tableEl.querySelectorAll('tr')];
      if (!rows.length) return;
      const colCount = Math.max(...rows.map((r) => r.children.length), 1);
      const colW = maxW / colCount;
      const cellPad = 10;
      const cellLh = 32;

      for (const tr of rows) {
        const cells = [...tr.children];
        const cellLines = cells.map((cell) =>
          wrapLines(cell.textContent || '', colW - cellPad * 2, '22px "PingFang SC", "Microsoft YaHei", sans-serif')
        );
        const maxLines = Math.max(...cellLines.map((l) => Math.max(l.length, 1)), 1);
        const rowH = maxLines * cellLh + cellPad * 2;
        ensureSpace(rowH);

        for (let c = 0; c < colCount; c++) {
          const cell = cells[c];
          const x = padX + c * colW;
          const isTh = cell && cell.tagName === 'TH';
          if (isTh) {
            ctx.fillStyle = '#f3f4f6';
            ctx.fillRect(x, y, colW, rowH);
          }
          ctx.strokeStyle = '#6b7280';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x, y, colW, rowH);

          const lines = cellLines[c] || [];
          ctx.fillStyle = '#111827';
          ctx.font = isTh
            ? 'bold 22px "PingFang SC", "Microsoft YaHei", sans-serif'
            : '22px "PingFang SC", "Microsoft YaHei", sans-serif';
          lines.forEach((ln, li) => {
            const tw = ctx.measureText(ln).width;
            ctx.fillText(ln, x + Math.max(cellPad, (colW - tw) / 2), y + cellPad + li * cellLh + 23);
          });
        }
        y += rowH;
      }
      y += 16;
    };

    const drawImg = async (imgEl) => {
      const src = imgEl.getAttribute('src') || '';
      if (!src.startsWith('data:')) return;
      try {
        const im = await new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = src;
        });
        const scale = Math.min(1, maxW / (im.naturalWidth || maxW), 420 / (im.naturalHeight || 420));
        const dw = Math.round((im.naturalWidth || 300) * scale);
        const dh = Math.round((im.naturalHeight || 200) * scale);
        ensureSpace(dh + 16);
        ctx.drawImage(im, padX, y, dw, dh);
        y += dh + 16;
      } catch {}
    };

    const walk = async (node) => {
      if (!node) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.textContent?.trim();
        if (t) drawTextBlock(t, { gapAfter: 6 });
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const cls = node.classList;
      const tag = node.tagName;

      if (cls?.contains('paper-answer-page')) {
        if (y > padY + 20) newPage();
        for (const ch of node.children) await walk(ch);
        return;
      }
      if (cls?.contains('paper-header')) {
        const h2 = node.querySelector('h2');
        const meta = node.querySelector('.paper-meta');
        if (h2) drawTextBlock(h2.textContent, { font: 'bold 34px "PingFang SC", "Microsoft YaHei", sans-serif', align: 'center', gapAfter: 8, lh: 46 });
        if (meta) drawTextBlock(meta.textContent, { font: '22px "PingFang SC", "Microsoft YaHei", sans-serif', color: '#4b5563', align: 'center', gapAfter: 14, lh: 32 });
        ensureSpace(16);
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(pageW - padX, y);
        ctx.stroke();
        y += 24;
        return;
      }
      if (cls?.contains('paper-item')) {
        ensureSpace(80);
        for (const ch of node.children) await walk(ch);
        y += 22;
        return;
      }
      if (cls?.contains('paper-item-head')) {
        drawTextBlock(node.textContent, { font: 'bold 25px "PingFang SC", "Microsoft YaHei", sans-serif', gapAfter: 8, lh: 36 });
        return;
      }
      if (cls?.contains('paper-blank-space')) {
        const blankH = 140;
        ensureSpace(blankH + 16);
        y += blankH;
        ctx.save();
        ctx.setLineDash([8, 6]);
        ctx.strokeStyle = '#d1d5db';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(pageW - padX, y);
        ctx.stroke();
        ctx.restore();
        y += 18;
        return;
      }
      if (tag === 'TABLE') {
        drawTable(node);
        return;
      }
      if (tag === 'IMG') {
        await drawImg(node);
        return;
      }
      if (tag === 'H2' || tag === 'H3' || tag === 'H4') {
        drawTextBlock(node.textContent, { font: 'bold 26px "PingFang SC", "Microsoft YaHei", sans-serif', gapAfter: 10, lh: 38 });
        return;
      }
      if (tag === 'LI') {
        drawTextBlock(`• ${node.textContent}`, { indent: 18, gapAfter: 6 });
        return;
      }
      if (tag === 'P' && !node.querySelector('table, img')) {
        drawTextBlock(node.textContent, { gapAfter: 10 });
        return;
      }
      for (const ch of node.childNodes) {
        await walk(ch);
      }
    };

    for (const ch of previewEl.childNodes) {
      await walk(ch);
    }

    pages.push({
      filename: pages.length === 0 ? `${baseFilename}.png` : `${baseFilename}-p${pages.length + 1}.png`,
      mimeType: 'image/png',
      base64: canvas.toDataURL('image/png').split(',')[1]
    });
    if (pages.length > 1) {
      pages.forEach((p, idx) => { p.filename = `${baseFilename}-p${idx + 1}.png`; });
    }
    return pages;
  }

  async function renderElementToA4PngAttachments(previewEl, title, baseFilename) {
    const a4W = 794;
    const a4H = 1123;
    const scale = 1.6;
    try {
      const measureHost = document.createElement('div');
      measureHost.style.cssText = `position:fixed;left:-99999px;top:0;width:${a4W}px;padding:36px 42px;box-sizing:border-box;background:#fff;color:#111;font-family:"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.65;`;
      const clone = previewEl.cloneNode(true);
      clone.removeAttribute('id');
      clone.style.cssText = 'width:100%;margin:0;padding:0;background:#fff;color:#111;';
      clone.querySelectorAll('img').forEach((img) => {
        const src = img.getAttribute('src') || '';
        if (src && !src.startsWith('data:')) {
          img.remove();
        }
      });
      measureHost.appendChild(clone);
      document.body.appendChild(measureHost);
      const totalH = Math.max(a4H, measureHost.scrollHeight + 24);
      const serialized = new XMLSerializer().serializeToString(clone);
      measureHost.remove();

      const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" width="${a4W}" height="${totalH}">
        <foreignObject width="100%" height="100%">
          <div xmlns="http://www.w3.org/1999/xhtml" style="width:${a4W}px;min-height:${totalH}px;padding:36px 42px;box-sizing:border-box;background:#fff;color:#111;font-family:'PingFang SC','Microsoft YaHei',sans-serif;line-height:1.65;">
            <style>
              *{box-sizing:border-box;}
              .paper-header{text-align:center;border-bottom:2px solid #111827;padding-bottom:10px;margin-bottom:20px;}
              .paper-header h2{margin:0 0 6px;font-size:19px;color:#111827;}
              .paper-meta{font-size:12.5px;color:#4b5563;}
              .paper-item{margin-bottom:22px;}
              .paper-item-head{font-weight:700;font-size:14px;margin-bottom:8px;color:#111827;}
              .paper-blank-space{height:96px;border-bottom:1px dashed #9ca3af;margin-top:10px;}
              .paper-answer-page{margin-top:28px;padding-top:18px;border-top:1.5px dashed #6b7280;}
              .md-content p{margin:6px 0;}
              .md-content ul,.md-content ol{margin:6px 0;padding-left:22px;}
              .md-table-wrap{margin:10px 0;}
              table{border-collapse:collapse;width:100%;margin:8px 0;}
              th,td{border:1px solid #6b7280;padding:6px 8px;text-align:center;font-size:13px;}
              th{background:#f3f4f6;font-weight:600;}
              h2,h3,h4{margin:10px 0 6px;}
              img{max-width:100%;height:auto;display:block;margin:6px 0;}
              .diag-print-section{margin-bottom:18px;}
              .diag-print-sec-title{font-size:15px;font-weight:700;border-left:4px solid #2563eb;padding-left:8px;margin:12px 0 8px;}
            </style>
            ${serialized}
          </div>
        </foreignObject>
      </svg>`;

      const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgStr)}`;
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = svgUrl;
      });

      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = Math.round(a4W * scale);
      fullCanvas.height = Math.round(totalH * scale);
      const fctx = fullCanvas.getContext('2d');
      fctx.fillStyle = '#ffffff';
      fctx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
      fctx.scale(scale, scale);
      fctx.drawImage(img, 0, 0);

      // Verify foreignObject actually painted visible content (not an all-white blank canvas)
      const sampleData = fctx.getImageData(0, 0, fullCanvas.width, Math.min(fullCanvas.height, Math.round(a4H * scale))).data;
      let hasInk = false;
      for (let i = 0; i < sampleData.length; i += 64) {
        if (sampleData[i] < 245 || sampleData[i + 1] < 245 || sampleData[i + 2] < 245) {
          hasInk = true;
          break;
        }
      }
      if (!hasInk) {
        throw new Error('SVG foreignObject rendered blank');
      }

      const pagePxH = Math.round(a4H * scale);
      const pageCount = Math.max(1, Math.ceil(fullCanvas.height / pagePxH));
      const pages = [];
      for (let p = 0; p < pageCount; p++) {
        const sy = p * pagePxH;
        const sh = Math.min(pagePxH, fullCanvas.height - sy);
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = fullCanvas.width;
        pageCanvas.height = pagePxH;
        const pctx = pageCanvas.getContext('2d');
        pctx.fillStyle = '#ffffff';
        pctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        pctx.drawImage(fullCanvas, 0, sy, fullCanvas.width, sh, 0, 0, fullCanvas.width, sh);
        const dataUrl = pageCanvas.toDataURL('image/png');
        pages.push({
          filename: pageCount === 1 ? `${baseFilename}.png` : `${baseFilename}-p${p + 1}.png`,
          mimeType: 'image/png',
          base64: dataUrl.split(',')[1]
        });
      }
      return pages;
    } catch {
      return await renderPreviewDomToA4PngAttachments(previewEl, baseFilename);
    }
  }

  function renderEpsonTestPagePngBase64() {
    const canvas = document.createElement('canvas');
    canvas.width = 1240;
    canvas.height = 1754;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 4;
    ctx.strokeRect(72, 72, canvas.width - 144, canvas.height - 144);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 46px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('知错智学 · Epson 云打印测试页', 120, 190);

    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(120, 230);
    ctx.lineTo(canvas.width - 120, 230);
    ctx.stroke();

    ctx.fillStyle = '#374151';
    ctx.font = '30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('如果你看到这张纸，说明家庭云打印通道已配置成功！', 120, 310);
    ctx.fillText(`发送时间：${new Date().toLocaleString('zh-CN')}`, 120, 380);
    ctx.fillText('支持格式：A4 错题巩固卷、AI 诊断报告（自动分页 PNG）', 120, 450);

    return canvas.toDataURL('image/png').split(',')[1];
  }

  document.getElementById('btn-send-epson-print')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-send-epson-print');
    if (state.printMode === 'paper' && state.lastPrintPaperMeta?.mistake_ids?.length > 0 && !state.currentPrintPaperSaved) {
      store.addPaper({
        child_id: state.currentChildId,
        ...state.lastPrintPaperMeta
      });
      state.currentPrintPaperSaved = true;
      renderMistakesPage();
    }
    const preview = document.getElementById('print-sheet-preview');
    const title = document.getElementById('input-print-title').value.trim() || '知错智学 A4 巩固卷';
    const safeBase = 'worksheet';

    btn.disabled = true;
    btn.textContent = '正在生成打印页...';
    try {
      const attachments = await renderElementToA4PngAttachments(preview, title, safeBase);
      btn.textContent = '正在发送...';
      const res = await store.sendEpsonPrint({
        title,
        attachments,
        textBody: ' '
      });
      showProgressToast(`已发送到 Epson 打印机（${res.to}，共 ${attachments.length} 页），请留意打印机出纸！`);
    } catch (err) {
      showNoticeDialog(`发送 Epson 打印失败：${err.message}`, '打印提示');
    } finally {
      btn.disabled = false;
      btn.textContent = '🖨️ 一键发 Epson 打印';
    }
  });

  document.getElementById('btn-save-epson')?.addEventListener('click', async () => {
    const passInput = document.getElementById('input-smtp-pass').value.trim();
    const prev = store.getPrintConfig();
    store.savePrintConfig({
      printerEmail: document.getElementById('input-epson-email').value.trim() || 'anm2075g8yec88@print.rpt.epson.com.cn',
      smtpHost: document.getElementById('input-smtp-host').value.trim() || 'smtp.qq.com',
      smtpPort: Number(document.getElementById('input-smtp-port').value) || 465,
      smtpUser: document.getElementById('input-smtp-user').value.trim(),
      smtpPass: passInput || prev.smtpPass || ''
    });
    if (store.syncEnabled) {
      await store.pushToCloud();
    }
    showProgressToast('Epson 云打印配置已保存并同步');
  });

  document.getElementById('btn-test-epson')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-test-epson');
    btn.disabled = true;
    btn.textContent = '发送测试页中...';
    try {
      const attachmentBase64 = renderEpsonTestPagePngBase64();
      const res = await store.sendEpsonPrint({
        title: '知错智学 · Epson 云打印测试页',
        attachmentBase64,
        filename: 'epson-test.png',
        mimeType: 'image/png',
        textBody: ' ',
        printerEmail: document.getElementById('input-epson-email').value.trim()
      });
      showProgressToast(`测试页已发送至 ${res.to}，请查看打印机！`);
    } catch (err) {
      showNoticeDialog(`测试发送失败：${err.message}`, '打印提示');
    } finally {
      btn.disabled = false;
      btn.textContent = '发送测试页到打印机';
    }
  });
  document.getElementById('dialog-print')?.addEventListener('close', () => {
    state.currentPrintPaperSaved = false;
  });

  ['input-grade-camera', 'input-grade-album'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = '';
      if (files.length === 0 || !state.activeGradePaper) return;
      await addGradePaperFiles(files);
    });
  });

  document.getElementById('btn-start-ai-grade')?.addEventListener('click', () => {
    runAiGradeOnPaper();
  });

  document.getElementById('btn-confirm-grade-paper')?.addEventListener('click', () => {
    if (!state.activeGradePaper) return;
    const res = store.gradePaper(state.activeGradePaper._id, state.gradeDraftResults || []);
    document.getElementById('dialog-grade-paper').close();
    if (res) {
      showProgressToast(`已同步批改：做对 ${res.correctCount} 题（${res.masteredCount} 题连对2次已攻克），做错 ${res.wrongCount} 题`);
    }
    renderCurrentPage();
  });

  // 详情页、草稿板与单题 AI 助手
  scratchpadCtrl = setupScratchpad(document.getElementById('scratchpad-canvas'));
  document.getElementById('btn-detail-back').addEventListener('click', () => {
    switchPage(state.detailReturnPage || 'mistakes');
  });
  document.getElementById('btn-toggle-focus').addEventListener('click', toggleFocusMode);
  document.getElementById('btn-exit-focus-banner').addEventListener('click', toggleFocusMode);
  document.getElementById('btn-toggle-scratch').addEventListener('click', () => {
    state.detailScratchOpen = !state.detailScratchOpen;
    syncDetailTabView();
  });
  document.getElementById('btn-unlock-analysis').addEventListener('click', () => {
    state.detailAnalysisUnlocked = true;
    syncDetailSpoilerView();
  });
  document.getElementById('btn-lock-analysis').addEventListener('click', () => {
    state.detailAnalysisUnlocked = false;
    syncDetailSpoilerView();
  });

  const detailMoreBtn = document.getElementById('btn-detail-more');
  const detailMoreDropdown = document.getElementById('detail-more-dropdown');
  detailMoreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const nextHidden = !detailMoreDropdown.hidden;
    detailMoreDropdown.hidden = nextHidden;
    detailMoreBtn.setAttribute('aria-expanded', String(!nextHidden));
  });
  document.addEventListener('click', (e) => {
    if (!detailMoreDropdown.hidden && !detailMoreDropdown.contains(e.target) && e.target !== detailMoreBtn) {
      detailMoreDropdown.hidden = true;
      detailMoreBtn.setAttribute('aria-expanded', 'false');
    }
  });
  document.querySelectorAll('#detail-tabs-bar .u-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.detailTab = tab.dataset.detailTab || 'analysis';
      syncDetailTabView();
    });
  });
  document.querySelectorAll('.scratch-controls [data-pen]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.scratch-controls [data-pen]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      scratchpadCtrl.setMode(btn.dataset.pen);
    });
  });
  document.getElementById('btn-clear-scratch').addEventListener('click', () => scratchpadCtrl.clear());

  document.querySelectorAll('[data-gen-variant]').forEach((btn) => {
    btn.addEventListener('click', () => handleGenerateMoreVariant(btn.dataset.genVariant));
  });
  document.getElementById('btn-ai-parent-script').addEventListener('click', () => handleDetailAiTutor('parent_script'));
  document.getElementById('btn-ai-simple-explain').addEventListener('click', () => handleDetailAiTutor('simple_explain'));
  document.getElementById('form-ai-ask').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-ai-ask');
    const q = input.value.trim();
    if (!q) return;
    handleDetailAiTutor('custom', q);
    input.value = '';
  });

  document.getElementById('btn-not-mastered').addEventListener('click', () => {
    const m = store.getMistakeById(state.currentDetailId);
    if (!m) return;
    store.updateMistake(m._id, {
      review_count: (m.review_count || 0) + 1,
      correct_streak: 0
    });
    if (state.focusMode) toggleFocusMode();
    state.detailTab = 'variant';
    renderDetailView(m._id);
    renderCurrentPage();
    showProgressToast('已记录练习 +1，为你切换到「举一反三」巩固变式题！');
  });

  document.getElementById('btn-toggle-status').addEventListener('click', () => {
    const m = store.getMistakeById(state.currentDetailId);
    if (!m) return;
    if (m.status === 'mastered') {
      store.updateMistake(m._id, { status: 'pending', correct_streak: 0 });
      renderDetailView(m._id);
      renderCurrentPage();
      showProgressToast('已移回待攻克列表，可继续巩固练习');
      return;
    }
    const nextStreak = Number(m.correct_streak || 0) + 1;
    const nextReview = Number(m.review_count || 0) + 1;
    if (nextStreak >= 2) {
      store.updateMistake(m._id, {
        status: 'mastered',
        correct_streak: nextStreak,
        review_count: nextReview
      });
      state.detailAnalysisUnlocked = true;
      renderDetailView(m._id);
      renderCurrentPage();
      const p = store.getChildProgressSummary(state.currentChildId);
      showProgressToast(`太棒了！连续做对 2 次，已正式攻克（累计攻克 ${p.totalMastered} 题）`);
    } else {
      store.updateMistake(m._id, {
        correct_streak: nextStreak,
        review_count: nextReview
      });
      renderDetailView(m._id);
      renderCurrentPage();
      showProgressToast('本次做对（巩固中 1/2）！再做对 1 次即可正式攻克');
    }
  });

  document.getElementById('btn-delete-mistake').addEventListener('click', async () => {
    const ok = await askConfirm({
      title: '删除错题',
      message: '删除后无法恢复，确认删除这道错题吗？',
      okText: '确认删除'
    });
    if (ok && state.currentDetailId) {
      const targetId = state.currentDetailId;
      state.mistakesSelectedIds.delete(targetId);
      state.practiceSelectedIds.delete(targetId);
      const syncPromise = store.deleteMistake(targetId);
      switchPage(state.detailReturnPage || 'mistakes');
      const res = await syncPromise;
      if (res && res.ok === false && res.error) {
        showNoticeDialog(res.error, '操作提示');
        renderCurrentPage();
      }
    }
  });

  document.getElementById('btn-edit-mistake').addEventListener('click', () => {
    detailMoreDropdown.hidden = true;
    detailMoreBtn.setAttribute('aria-expanded', 'false');
    openEditMistakeDialog();
  });
  document.getElementById('btn-ai-reanalyze-mistake')?.addEventListener('click', () => {
    openAiReanalyzeDialog();
  });
  document.getElementById('btn-edit-open-ai-reanalyze')?.addEventListener('click', () => {
    const draftOverride = {
      subject_id: document.getElementById('edit-subject-select').value,
      knowledge_point: document.getElementById('edit-kp-input').value.trim(),
      difficulty: document.getElementById('edit-difficulty-select').value,
      error_reason: document.getElementById('edit-reason-select').value,
      wrong_note: document.getElementById('edit-wrong-note').value.trim(),
      standard_answers: parseStandardAnswersInput(document.getElementById('edit-standard-answers')?.value || ''),
      question_md: editEditors.question.getValue() || '',
      analysis_md: editEditors.analysis.getValue() || ''
    };
    document.getElementById('dialog-edit-mistake').close();
    openAiReanalyzeDialog(draftOverride);
  });
  document.getElementById('reanalyze-quick-chips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-prompt]');
    if (!chip) return;
    const instrEl = document.getElementById('reanalyze-instruction');
    if (instrEl) {
      instrEl.value = chip.dataset.prompt || '';
      instrEl.focus();
    }
  });
  document.getElementById('btn-run-ai-reanalyze')?.addEventListener('click', async () => {
    const instrEl = document.getElementById('reanalyze-instruction');
    const syncVarEl = document.getElementById('reanalyze-sync-variant');
    const statusEl = document.getElementById('reanalyze-status-text');
    const previewBox = document.getElementById('reanalyze-preview-box');
    const applyBtn = document.getElementById('btn-apply-ai-reanalyze');
    const runBtn = document.getElementById('btn-run-ai-reanalyze');
    const instruction = instrEl?.value.trim() || '';
    if (!instruction) {
      if (statusEl) statusEl.textContent = '请先输入纠错要求或点击上方快捷指令';
      instrEl?.focus();
      return;
    }
    if (!reanalyzeSourceMistake) return;

    const syncVariant = Boolean(syncVarEl?.checked);
    const child = store.getChildById(reanalyzeSourceMistake.child_id) || getActiveChild();
    const chipBtns = document.querySelectorAll('#reanalyze-quick-chips .reanalyze-chip');
    const progressBox = document.getElementById('reanalyze-progress-box');
    const progressStage = document.getElementById('reanalyze-progress-stage');
    const progressTime = document.getElementById('reanalyze-progress-time');
    const progressFill = document.getElementById('reanalyze-progress-fill');

    runBtn.disabled = true;
    runBtn.textContent = 'AI 分析中...';
    if (instrEl) instrEl.disabled = true;
    if (syncVarEl) syncVarEl.disabled = true;
    chipBtns.forEach((btn) => { btn.disabled = true; });
    if (applyBtn) applyBtn.disabled = true;
    if (statusEl) statusEl.textContent = '';
    if (previewBox) previewBox.hidden = true;

    let elapsed = 0;
    const stages = [
      { at: 0, pct: 18, text: '1/3 正在读取题干与错因上下文...' },
      { at: 2, pct: 48, text: '2/3 AI 正在推演解题步骤与核对标准答案...' },
      { at: 6, pct: 76, text: syncVariant ? '3/3 正在生成解析与举一反三变式题...' : '3/3 正在整理结构化纠错结果...' },
      { at: 14, pct: 90, text: '仍在深度校验细节，请稍候...' }
    ];
    const renderProgress = () => {
      const current = [...stages].reverse().find((s) => elapsed >= s.at) || stages[0];
      if (progressStage) progressStage.textContent = current.text;
      if (progressTime) progressTime.textContent = `已耗时 ${elapsed}s`;
      if (progressFill) progressFill.style.width = `${current.pct}%`;
    };
    if (progressBox) progressBox.hidden = false;
    renderProgress();
    const progressTimer = setInterval(() => {
      elapsed += 1;
      renderProgress();
    }, 1000);

    try {
      const updated = await refineMistakeWithAi({
        currentMistake: reanalyzeSourceMistake,
        instruction,
        child,
        subjects: store.getSubjects(),
        syncVariant
      });
      // 若原题干含有补裁配图且 AI 未返回，保留原图
      let nextQ = updated.question_md || reanalyzeSourceMistake.question_md || '';
      const figMatch = String(reanalyzeSourceMistake.question_md || '').match(/<p><img[^>]*class="question-figure-img"[^>]*><\/p>/i);
      if (figMatch && !/question-figure-img/i.test(nextQ)) {
        nextQ += figMatch[0];
      }
      updated.question_md = nextQ;
      reanalyzeDraftResult = { updated, syncVariant };

      const subjName = store.getSubjectById(updated.subject_id)?.name || '未分类';
      const stdText = formatStandardAnswersInput(updated.standard_answers) || '（无）';
      const metaEl = document.getElementById('reanalyze-preview-meta');
      if (metaEl) {
        metaEl.replaceChildren();
        const items = [
          `学科：${subjName}`,
          `知识点：${updated.knowledge_point || '综合知识点'}`,
          `错因归类：${updated.error_reason || '待补充'}`,
          `难度：${updated.difficulty || '中等'}`,
          `一句话错因：${updated.wrong_note || '（无）'}`,
          `标准答案：${stdText}`
        ];
        items.forEach((txt) => {
          const span = document.createElement('span');
          span.className = 'reanalyze-meta-pill';
          span.textContent = txt;
          metaEl.appendChild(span);
        });
      }
      renderRichContent(document.getElementById('reanalyze-preview-question'), updated.question_md || '');
      renderRichContent(document.getElementById('reanalyze-preview-analysis'), updated.analysis_md || '');

      const varWrap = document.getElementById('reanalyze-preview-variant-wrap');
      if (varWrap) {
        if (syncVariant && updated.variant_question_md) {
          varWrap.hidden = false;
          renderRichContent(document.getElementById('reanalyze-preview-variant'), updated.variant_question_md);
        } else {
          varWrap.hidden = true;
        }
      }

      if (previewBox) previewBox.hidden = false;
      if (applyBtn) applyBtn.disabled = false;
      if (statusEl) statusEl.textContent = '分析完成，确认无误后点击「应用并保存」';
    } catch (err) {
      if (statusEl) statusEl.textContent = `分析失败：${err?.message || '请检查模型配置'}`;
    } finally {
      clearInterval(progressTimer);
      if (progressFill) progressFill.style.width = '100%';
      if (progressBox) progressBox.hidden = true;
      runBtn.disabled = false;
      runBtn.textContent = '✨ 重新分析';
      if (instrEl) instrEl.disabled = false;
      if (syncVarEl) syncVarEl.disabled = false;
      chipBtns.forEach((btn) => { btn.disabled = false; });
    }
  });
  document.getElementById('btn-apply-ai-reanalyze')?.addEventListener('click', () => {
    if (!reanalyzeDraftResult || !state.currentDetailId) return;
    const { updated, syncVariant } = reanalyzeDraftResult;
    const patch = {
      subject_id: updated.subject_id,
      knowledge_point: updated.knowledge_point,
      error_reason: updated.error_reason,
      difficulty: updated.difficulty,
      question_md: updated.question_md,
      wrong_note: updated.wrong_note,
      analysis_md: updated.analysis_md,
      standard_answers: updated.standard_answers || []
    };
    if (syncVariant) {
      patch.variant_question_md = updated.variant_question_md || '';
      patch.variant_answer_md = updated.variant_answer_md || '';
    }
    store.updateMistake(state.currentDetailId, patch);
    document.getElementById('dialog-ai-reanalyze').close();
    openDetailDialog(state.currentDetailId);
    renderCurrentPage();
    showProgressToast('已应用 AI 纠错并保存（复习进度已保留）');
  });
  document.getElementById('edit-child-select').addEventListener('change', (e) => {
    const targetChild = store.getChildById(e.target.value);
    if (!targetChild) return;
    if (targetChild.current_grade) {
      document.getElementById('edit-grade-select').value = targetChild.current_grade;
    }
    if (targetChild.current_semester) {
      document.getElementById('edit-semester-select').value = targetChild.current_semester;
    }
  });
  document.getElementById('edit-subject-select').addEventListener('change', (e) => {
    const m = store.getMistakeById(state.currentDetailId);
    if (!m) return;
    populateEditModalSubFields(e.target.value, m.grade_snapshot, m.semester_snapshot, undefined, '', '');
  });
  document.getElementById('form-edit-mistake').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return;
    store.updateMistake(state.currentDetailId, {
      child_id: document.getElementById('edit-child-select').value,
      grade_snapshot: document.getElementById('edit-grade-select').value,
      semester_snapshot: document.getElementById('edit-semester-select').value,
      subject_id: document.getElementById('edit-subject-select').value,
      knowledge_point: document.getElementById('edit-kp-input').value.trim(),
      difficulty: document.getElementById('edit-difficulty-select').value,
      error_reason: document.getElementById('edit-reason-select').value,
      wrong_note: document.getElementById('edit-wrong-note').value.trim(),
      standard_answers: parseStandardAnswersInput(document.getElementById('edit-standard-answers')?.value || ''),
      question_md: editEditors.question.getValue() || '<p>（未填写题干）</p>',
      analysis_md: editEditors.analysis.getValue() || ''
    });
    openDetailDialog(state.currentDetailId);
    renderCurrentPage();
  });

  // 孩子管理
  document.getElementById('btn-add-child').addEventListener('click', () => openChildModal(null));
  document.getElementById('form-child').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return;
    const saved = store.upsertChild({
      _id: document.getElementById('child-form-id').value || undefined,
      name: document.getElementById('child-form-name').value.trim(),
      current_grade: document.getElementById('child-form-grade').value,
      current_semester: document.getElementById('child-form-semester').value
    });
    state.currentChildId = saved._id;
    renderCurrentPage();
  });

  // 设置页子页签
  document.querySelectorAll('#settings-subtabs .u-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.settingsSubtab = tab.dataset.subtab;
      renderSettingsPage();
    });
  });

  // AI 模型与 API 配置事件（新增与编辑分离）
  document.querySelectorAll('#ai-mode-switch [data-ai-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.saveAiConfig({ mode: btn.dataset.aiMode });
      renderAiConfigPanel();
    });
  });
  document.getElementById('btn-add-ai-profile').addEventListener('click', () => openAiProfileModal(null));
  document.querySelectorAll('#ai-preset-pills [data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.preset;
      const preset = AI_PRESETS[key];
      if (!preset) return;
      document.getElementById('ai-editing-preset').value = key;
      document.getElementById('ai-profile-name').value = preset.label;
      document.getElementById('ai-api-url').value = preset.apiUrl;
      document.getElementById('ai-models-input').value = (preset.models || []).join(', ');
      document.getElementById('ai-preset-note').textContent = preset.note || '';
    });
  });
  document.getElementById('btn-fetch-models').addEventListener('click', async () => {
    const resEl = document.getElementById('ai-test-result');
    resEl.textContent = '正在从接口拉取可用模型...';
    try {
      const list = await fetchProviderModels({
        apiUrl: document.getElementById('ai-api-url').value.trim(),
        apiKey: document.getElementById('ai-api-key').value.trim()
      });
      document.getElementById('ai-models-input').value = list.join(', ');
      resEl.textContent = `已拉取 ${list.length} 个模型，保存后即可在页面下拉选择。`;
    } catch (err) {
      resEl.textContent = `拉取失败：${err.message}`;
    }
  });
  document.getElementById('btn-toggle-key-vis').addEventListener('click', () => {
    const inp = document.getElementById('ai-api-key');
    const btn = document.getElementById('btn-toggle-key-vis');
    const isPwd = inp.type === 'password';
    inp.type = isPwd ? 'text' : 'password';
    btn.textContent = isPwd ? '隐藏' : '显示';
  });
  document.getElementById('form-ai-profile').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return;
    const editingId = document.getElementById('ai-editing-profile-id').value;
    const payload = {
      name: document.getElementById('ai-profile-name').value.trim(),
      preset: document.getElementById('ai-editing-preset').value || 'custom',
      apiUrl: document.getElementById('ai-api-url').value.trim(),
      apiKey: document.getElementById('ai-api-key').value.trim(),
      models: document.getElementById('ai-models-input').value
    };
    if (editingId) {
      store.updateAiProfile(editingId, payload);
    } else {
      store.addAiProfile(payload);
    }
    renderAiConfigPanel();
  });
  document.getElementById('btn-test-ai-conn').addEventListener('click', async () => {
    const modelsText = document.getElementById('ai-models-input').value;
    const firstModel = modelsText.split(/[\n,，]+/).map((s) => s.trim()).filter(Boolean)[0] || '';
    const draftCfg = {
      mode: 'api',
      apiUrl: document.getElementById('ai-api-url').value.trim(),
      apiKey: document.getElementById('ai-api-key').value.trim(),
      activeModel: firstModel
    };
    const resEl = document.getElementById('ai-test-result');
    resEl.textContent = `正在测试 ${firstModel || '模型'} 连通性...`;
    try {
      const res = await testAiConnection(draftCfg);
      resEl.textContent = `连接成功（耗时 ${res.latencyMs}ms，模型响应：${res.preview}）`;
    } catch (err) {
      resEl.textContent = `连接失败：${err.message}`;
    }
  });

  // 学科、知识点与错因字典
  document.getElementById('form-add-subject').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-new-subject');
    const created = store.addSubject(input.value);
    if (!created) {
      showNoticeDialog('学科名称不能为空或与现有学科重复。');
      return;
    }
    input.value = '';
    state.manageSubjectId = created._id;
    renderManageKpAndReasons();
  });
  document.getElementById('btn-rename-subject').addEventListener('click', async () => {
    const active = store.getSubjectById(state.manageSubjectId);
    if (!active) return;
    const nextName = await askPrompt({
      title: '重命名学科',
      message: '请输入新的学科名称：',
      defaultValue: active.name,
      placeholder: '如：科学、信息科技',
      okText: '保存名称'
    });
    if (nextName === null) return;
    if (!store.renameSubject(active._id, nextName)) {
      showNoticeDialog('名称不能为空或与其他学科重名。');
      return;
    }
    renderManageKpAndReasons();
    showProgressToast('已更新学科名称');
  });
  document.getElementById('btn-delete-subject').addEventListener('click', async () => {
    const active = store.getSubjectById(state.manageSubjectId);
    if (!active) return;
    const ok = await askConfirm({
      title: '删除学科',
      message: `确认删除学科「${active.name}」吗？其下维护的知识点和错因标签也会一并移除。`,
      okText: '确认删除'
    });
    if (!ok) return;
    const res = store.deleteSubject(active._id);
    if (!res.ok) {
      showNoticeDialog(res.reason);
      return;
    }
    state.manageSubjectId = store.getSubjects()[0]?._id || '';
    renderManageKpAndReasons();
  });

  document.getElementById('form-add-kp').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-new-kp');
    if (store.addKnowledgePoint(state.manageSubjectId, input.value)) {
      input.value = '';
      renderManageKpAndReasons();
    }
  });
  document.getElementById('form-add-reason').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-new-reason');
    if (store.addErrorReason(state.manageSubjectId, input.value)) {
      input.value = '';
      renderManageKpAndReasons();
    }
  });

  // 备份与同步
  document.getElementById('btn-save-sync').addEventListener('click', async () => {
    const fcUrl = document.getElementById('input-fc-url').value.trim();
    const token = document.getElementById('input-sync-token').value.trim();
    store.saveSyncConfig({ fcUrl, token });
    try {
      if (token) {
        await store.loginWithToken(token);
      }
      const session = await store.checkAuthSession();
      if (session.available && session.authenticated) {
        applyAuthUi(session);
      }
      const res = await store.pullFromCloud();
      if (res.ok) {
        renderCurrentPage();
        showNoticeDialog('云端同步连接成功，已同步最新数据。', '连接成功');
      } else {
        showNoticeDialog(`连接提示：${res.error || '请检查接口地址与口令是否正确'}`, '连接提示');
      }
    } catch (err) {
      showNoticeDialog(`口令校验失败：${err.message}`, '连接提示');
    }
  });
  document.getElementById('btn-sync-pull')?.addEventListener('click', async () => {
    const res = await store.pullFromCloud();
    if (res.ok) {
      renderCurrentPage();
      showNoticeDialog('已从云端拉取最新数据。', '同步完成');
    } else {
      showNoticeDialog(res.error || '拉取失败，请检查云端连接或登录状态。', '同步提示');
    }
  });
  document.getElementById('btn-sync-push')?.addEventListener('click', async () => {
    const res = await store.pushToCloud({ force: true });
    if (res.ok) {
      showNoticeDialog('已推送本机数据到云端。', '同步完成');
    } else {
      showNoticeDialog(res.error || '推送失败，请检查云端连接或权限。', '同步提示');
    }
  });
  document.getElementById('form-family-unlock')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tokenInput = document.getElementById('input-lock-token');
    const errEl = document.getElementById('lock-error-msg');
    const submitBtn = document.getElementById('btn-unlock-family');
    const token = tokenInput.value.trim();
    if (!token) return;
    errEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '解锁中...';
    try {
      const loginRes = await store.loginWithToken(token);
      tokenInput.value = '';
      const session = await store.checkAuthSession();
      applyAuthUi({
        authenticated: true,
        role: loginRes.role || session.role || 'user',
        authRequired: true,
        aiConfigured: Boolean(session.aiConfigured)
      });
      await store.pullFromCloud();
      switchPage('mistakes');
    } catch (err) {
      errEl.textContent = err.message || '口令错误';
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '解锁进入';
    }
  });
  const doManualSync = async () => {
    const res = await store.pullFromCloud();
    if (res?.ok) {
      renderCurrentPage();
    }
  };
  document.getElementById('btn-sync-now')?.addEventListener('click', doManualSync);
  document.getElementById('btn-sync-mobile')?.addEventListener('click', doManualSync);
  let lastAutoPull = Date.now();
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !store.syncEnabled) return;
    if (Date.now() - lastAutoPull < 20000) return;
    lastAutoPull = Date.now();
    await doManualSync();
  });

  document.getElementById('btn-lock-app')?.addEventListener('click', async () => {
    await store.logoutSession();
    applyAuthUi({ authenticated: false, role: null, authRequired: true, aiConfigured: state.serverAiConfigured });
  });
  document.getElementById('btn-export-json').addEventListener('click', () => {
    const blob = new Blob([store.exportAll()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `知错智学备份_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });
  document.getElementById('input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      store.importAll(text);
      renderCurrentPage();
      showNoticeDialog('数据导入恢复成功。', '导入完成');
    } catch (err) {
      showNoticeDialog(`导入失败：${err.message}`, '导入提示');
    }
    e.target.value = '';
  });
  document.getElementById('btn-reset-demo').addEventListener('click', async () => {
    const ok = await askConfirm({
      title: '重置演示数据',
      message: '将清空本机修改并恢复初始四年级演示数据，确认继续吗？',
      okText: '确认重置'
    });
    if (ok) {
      store.resetDemo();
      state.practiceSelectedIds.clear();
      renderCurrentPage();
    }
  });

  // 多主题选择（可扩展列表）
  renderThemeMenus();
  const setupThemeMenu = (btnId, menuId) => {
    const btn = document.getElementById(btnId);
    const menu = document.getElementById(menuId);
    if (!btn || !menu) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      document.querySelectorAll('.child-picker-menu, .theme-popover').forEach((el) => { el.hidden = true; });
      document.querySelectorAll('.child-picker').forEach((el) => el.classList.remove('is-open'));
      menu.hidden = !willOpen;
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    menu.addEventListener('click', (e) => {
      const chip = e.target.closest('.theme-chip[data-theme-choice]');
      if (!chip) return;
      applyTheme(chip.dataset.themeChoice, true);
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    });
  };
  setupThemeMenu('btn-theme-desktop', 'desktop-theme-menu');
  setupThemeMenu('btn-theme-mobile', 'mobile-theme-menu');

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.theme-picker-wrap') && !e.target.closest('.child-picker')) {
      document.querySelectorAll('.child-picker-menu, .theme-popover').forEach((el) => { el.hidden = true; });
      document.querySelectorAll('.child-picker').forEach((el) => el.classList.remove('is-open'));
    }
  });
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      applyTheme(e.newValue || 'light', false);
    }
  });
}

function registerServiceWorker() {
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!isLocal && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function updateSyncStatusUi(statusObj) {
  const dot = document.getElementById('nav-sync-dot');
  const textEl = document.getElementById('nav-sync-text');
  const settingsStatus = document.getElementById('settings-sync-status');
  if (dot) {
    dot.className = 'sync-dot';
    if (statusObj.status === 'synced') dot.classList.add('is-synced');
    else if (statusObj.status === 'syncing') dot.classList.add('is-syncing');
    else if (statusObj.status === 'error' || statusObj.status === 'conflict') dot.classList.add('is-error');
  }
  if (textEl) {
    textEl.textContent = statusObj.message || '仅本地存储';
  }
  if (settingsStatus) {
    const revText = statusObj.rev ? `（云端版本 v${statusObj.rev}）` : '';
    settingsStatus.textContent = `当前同步状态：${statusObj.message || '仅本地存储'}${revText}`;
  }
  // 同步失败必须让用户看见：以前只有侧栏小字，失败回滚后还显示「已入库」
  if ((statusObj.status === 'error' || statusObj.status === 'conflict') && statusObj.message) {
    showProgressToast(`同步失败：${statusObj.message}`);
  }
}

function applyAuthUi({ authenticated, role, authRequired, aiConfigured }) {
  state.serverAiConfigured = Boolean(aiConfigured);
  const lockScreen = document.getElementById('family-lock-screen');
  const appShell = document.querySelector('.app-shell');
  const rolePill = document.getElementById('nav-role-pill');
  const syncNowBtn = document.getElementById('btn-sync-now');
  const lockBtn = document.getElementById('btn-lock-app');

  const locked = Boolean(authRequired && !authenticated);
  if (lockScreen) lockScreen.hidden = !locked;
  if (appShell) appShell.classList.toggle('is-locked', locked);
  document.body.classList.toggle('is-user-role', authenticated && role === 'user');

  if (rolePill) {
    rolePill.hidden = !authenticated || !authRequired;
    rolePill.textContent = role === 'user' ? '普通成员' : '管理员';
  }
  if (syncNowBtn) {
    syncNowBtn.hidden = !authenticated || !authRequired;
  }
  const syncMobileBtn = document.getElementById('btn-sync-mobile');
  if (syncMobileBtn) syncMobileBtn.hidden = !authenticated || !authRequired;
  if (lockBtn) {
    lockBtn.hidden = !authenticated || !authRequired;
  }

  // 若服务端已配置 AI Key 且本机尚未配置自定义模型，自动启用云端托管代理模式
  if (authenticated) {
    const aiCfg = store.getAiConfig();
    if (aiConfigured && aiCfg.mode === 'demo' && (!aiCfg.profiles || aiCfg.profiles.length === 0)) {
      store.saveAiConfig({ mode: 'server' });
    } else if (role === 'user' && aiCfg.mode === 'demo' && (aiCfg.profiles || []).length > 0) {
      const first = aiCfg.profiles[0];
      const firstModel = (first.models && first.models[0]) || first.textModel || first.visionModel || '';
      store.selectAiModel(first.id, firstModel);
    }
  }
}

function wmoWeatherLabel(code) {
  if (code === 0) return { icon: '☀️', text: '晴' };
  if (code <= 3) return { icon: '⛅', text: '多云' };
  if (code <= 48) return { icon: '🌫️', text: '雾' };
  if (code <= 67 || (code >= 80 && code <= 82)) return { icon: '🌧️', text: '雨' };
  if (code <= 77 || (code >= 85 && code <= 86)) return { icon: '❄️', text: '雪' };
  if (code >= 95) return { icon: '⛈️', text: '雷阵雨' };
  return { icon: '🌤️', text: '晴间多云' };
}

function updateTopbarClock() {
  const clockEl = document.getElementById('topbar-clock');
  const greetEl = document.getElementById('topbar-greeting');
  if (!clockEl && !greetEl) return;
  const now = new Date();
  const h = now.getHours();
  const greet = h < 9 ? '早安' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
  if (greetEl) greetEl.textContent = `${greet}，今天也要元气满满哦`;
  if (clockEl) {
    const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const pad = (n) => String(n).padStart(2, '0');
    clockEl.textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${weeks[now.getDay()]} ${pad(h)}:${pad(now.getMinutes())}`;
  }
}

async function initTopbarClockAndWeather() {
  updateTopbarClock();
  setInterval(updateTopbarClock, 30000);

  const weatherEl = document.getElementById('topbar-weather-pill');
  if (!weatherEl) return;

  const WEATHER_CACHE_KEY = 'kids_learning_weather_v2';
  const GEO_CACHE_KEY = 'kids_learning_geo_v1';
  const showWeather = (label) => {
    if (!label) return;
    weatherEl.textContent = label;
    weatherEl.title = '点击使用浏览器精确定位刷新天气';
    weatherEl.style.cursor = 'pointer';
    weatherEl.hidden = false;
  };

  const fetchWeatherByCoords = async (lat, lon) => {
    const wCtrl = new AbortController();
    const wTimer = setTimeout(() => wCtrl.abort(), 4000);
    const wRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current_weather=true`,
      { signal: wCtrl.signal }
    );
    clearTimeout(wTimer);
    if (!wRes.ok) return null;
    const wJson = await wRes.json();
    const cw = wJson.current_weather;
    if (!cw || typeof cw.temperature !== 'number') return null;
    const desc = wmoWeatherLabel(Number(cw.weathercode));
    const label = `${desc.icon} ${Math.round(cw.temperature)}°C`;
    showWeather(label);
    try {
      localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ label, ts: Date.now() }));
    } catch {}
    return label;
  };

  weatherEl.addEventListener('click', () => {
    if (!('geolocation' in navigator)) return;
    weatherEl.textContent = '定位中...';
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        try { localStorage.setItem(GEO_CACHE_KEY, JSON.stringify({ lat, lon })); } catch {}
        await fetchWeatherByCoords(lat, lon).catch(() => {});
      },
      () => {
        try {
          const cached = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
          if (cached?.label) showWeather(cached.label);
        } catch {}
      },
      { timeout: 6000, maximumAge: 600000 }
    );
  });

  try {
    const cached = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
    if (cached && cached.label && Date.now() - Number(cached.ts || 0) < 30 * 60 * 1000) {
      showWeather(cached.label);
      return;
    }
  } catch {}

  try {
    const savedGeo = JSON.parse(localStorage.getItem(GEO_CACHE_KEY) || 'null');
    if (savedGeo && Number.isFinite(Number(savedGeo.lat)) && Number.isFinite(Number(savedGeo.lon))) {
      await fetchWeatherByCoords(Number(savedGeo.lat), Number(savedGeo.lon));
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const geoRes = await fetch('https://get.geojs.io/v1/ip/geo.json', { signal: ctrl.signal });
    clearTimeout(timer);
    if (!geoRes.ok) return;
    const geo = await geoRes.json();
    const lat = Number(geo.latitude);
    const lon = Number(geo.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    await fetchWeatherByCoords(lat, lon);
  } catch {
    // 离线或接口受限时静默降级，仅显示日期时间
  }
}

async function bootstrapApp() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fcParam = (params.get('fc') || '').trim().replace(/\/+$/, '');
    if (fcParam && /^https?:\/\//i.test(fcParam)) {
      store.saveSyncConfig({ fcUrl: fcParam });
      params.delete('fc');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextUrl);
    }
  } catch { /* ignore URL param errors */ }

  applyTheme(getEffectiveTheme(), false);
  initTopbarClockAndWeather();
  store.onSyncStatus(updateSyncStatusUi);
  bindEvents();
  registerServiceWorker();

  const session = await store.checkAuthSession();
  if (!session.available) {
    applyAuthUi({ authenticated: true, role: 'admin', authRequired: false, aiConfigured: false });
    switchPage('mistakes');
    return;
  }

  applyAuthUi(session);
  if (session.authenticated) {
    await store.pullFromCloud();
    switchPage('mistakes');
  }
}

bootstrapApp();
