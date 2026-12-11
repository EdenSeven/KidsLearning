// 知错智学 - 阿里云 FC 整包云同步 + 本地缓存双模数据仓库
// 空白启动原则：仅预置基础学科词典，零示例孩子、零示例错题

const fcClient = require('./fc-client.js');

const DEFAULT_SUBJECTS = [
  {
    _id: 'sub_math',
    name: '数学',
    knowledge_points: [
      '数量关系（归一/归总）',
      '倍数关系',
      '试商与调商',
      '连除与简便运算',
      '四则混合运算',
      '平均数与分段统计',
      '单位换算（升和毫升）',
      '钟面角度与垂线平行',
      '运算律',
      '三角形与多边形',
      '勾股定理（拓展）'
    ],
    error_reasons: ['概念/算理不清', '审题/读图遗漏', '数量关系卡壳', '纯计算/笔误'],
    sort: 1
  },
  {
    _id: 'sub_chinese',
    name: '语文',
    knowledge_points: [
      '文言文实词与古今异义',
      '古诗意象与哲理',
      '形近字与多音字',
      '修辞与句式改写',
      '概括段意与中心',
      '课文内容理解'
    ],
    error_reasons: ['字词形近/多音混淆', '古诗文/文意理解偏差', '审题漏要求', '表达/概括不全'],
    sort: 2
  },
  {
    _id: 'sub_english',
    name: '英语',
    knowledge_points: [
      '时间介词（at/in/on）',
      '一般现在时与三单',
      '词汇拼写与词义',
      '特殊疑问句',
      '固定搭配',
      '阅读细节定位'
    ],
    error_reasons: ['单词拼写/词义混淆', '语法/时态错误', '固定搭配不清', '阅读定位失误'],
    sort: 3
  }
];

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function parseModelsList(input) {
  if (Array.isArray(input)) {
    return Array.from(new Set(input.map((s) => String(s || '').trim()).filter(Boolean)));
  }
  return Array.from(
    new Set(
      String(input || '')
        .split(/[\n,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function todayKey(ts) {
  const d = new Date(ts || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultAiConfig() {
  return {
    activeProfileId: '',
    activeModel: '',
    profiles: [],
    preset: 'dashscope',
    apiUrl: '',
    apiKey: '',
    visionModel: '',
    textModel: ''
  };
}

function normalizeAiConfig(raw) {
  const cfg = Object.assign({}, defaultAiConfig(), raw || {});
  cfg.profiles = Array.isArray(cfg.profiles)
    ? cfg.profiles.map((p) => ({
        id: p.id || genId('prof'),
        name: String(p.name || '未命名配置').trim(),
        preset: p.preset || 'custom',
        apiUrl: String(p.apiUrl || '').trim().replace(/\/+$/, ''),
        apiKey: String(p.apiKey || '').trim(),
        models: parseModelsList(p.models)
      }))
    : [];

  let activeProf = cfg.profiles.find((p) => p.id === cfg.activeProfileId) || cfg.profiles[0] || null;
  if (activeProf) {
    cfg.activeProfileId = activeProf.id;
    const chosenModel =
      cfg.activeModel && activeProf.models.includes(cfg.activeModel)
        ? cfg.activeModel
        : activeProf.models[0] || '';
    cfg.activeModel = chosenModel;
    cfg.preset = activeProf.preset;
    cfg.apiUrl = activeProf.apiUrl;
    cfg.apiKey = activeProf.apiKey;
    cfg.visionModel = chosenModel;
    cfg.textModel = chosenModel;
  } else {
    cfg.activeProfileId = '';
    cfg.activeModel = '';
    cfg.apiUrl = '';
    cfg.apiKey = '';
    cfg.visionModel = '';
    cfg.textModel = '';
  }
  return cfg;
}

// ==================== 本地缓存与 CloudBase 适配 ====================

function getStorage(key, fallback) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      const val = wx.getStorageSync(key);
      if (val !== '' && val !== undefined && val !== null) {
        return val;
      }
    }
  } catch (e) {}
  return fallback;
}

function setStorage(key, value) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
      wx.setStorageSync(key, value);
    }
  } catch (e) {}
}

function getLocalScopeKey(collection) {
  // 已连接 FC 时云端是单一家庭库，本地缓存统一落到 _fc，
  // 避免切换 family_code 后用空缓存把云端整包数据覆盖清空。
  const scope = fcClient.isConfigured() ? '_fc' : (getFamilyCode() || '_local');
  return `zczx_${scope}_${collection}`;
}

function readLocalList(collection) {
  const val = getStorage(getLocalScopeKey(collection), []);
  return Array.isArray(val) ? val : [];
}

function writeLocalList(collection, list) {
  setStorage(getLocalScopeKey(collection), Array.isArray(list) ? list : []);
}

// ==================== FC 云端整包同步适配 ====================
// FC 后端（server/index.js）以 /api/state 读写整包 db.json，字段与 Web 端 store.js 一致：
//   children / subjects / chapters / mistakes / ai_reports / papers / daily_progress / ai_config
// 小程序端仍按「本地集合缓存」组织数据，这里负责两端结构映射 + rev 乐观锁 + 409 合并重试。

const PULL_TTL_MS = 3000;
let lastPullAt = 0;
let lastRemoteDb = null;
let pulling = null;

function normalizeDb(raw) {
  const db = raw && typeof raw === 'object' ? raw : {};
  return {
    version: Number(db.version || 2),
    children: Array.isArray(db.children) ? db.children : [],
    subjects: Array.isArray(db.subjects) ? db.subjects : [],
    chapters: Array.isArray(db.chapters) ? db.chapters : [],
    mistakes: Array.isArray(db.mistakes) ? db.mistakes : [],
    ai_reports: Array.isArray(db.ai_reports) ? db.ai_reports : [],
    papers: Array.isArray(db.papers) ? db.papers : [],
    daily_progress:
      db.daily_progress && typeof db.daily_progress === 'object' ? db.daily_progress : {},
    ai_config: db.ai_config && typeof db.ai_config === 'object' ? db.ai_config : null,
    __raw: db
  };
}

// 服务端对普通成员（USER_TOKEN）返回 ai_config 时会清空 apiKey 防泄漏，
// 直接覆盖本地会把管理员在这台手机上保存的 Key 洗掉，这里按 id 合并保留。
function mergeAiConfig(remoteCfg, localCfg) {
  if (!remoteCfg) return localCfg;
  if (!localCfg) return remoteCfg;
  const merged = Object.assign({}, localCfg, remoteCfg);
  const localProfiles = Array.isArray(localCfg.profiles) ? localCfg.profiles : [];
  const remoteProfiles = Array.isArray(remoteCfg.profiles) ? remoteCfg.profiles : [];
  if (remoteProfiles.length > 0) {
    merged.profiles = remoteProfiles.map((p) => {
      const hit = localProfiles.find((x) => x && x.id === p.id);
      return hit && hit.apiKey && !p.apiKey ? Object.assign({}, p, { apiKey: hit.apiKey }) : p;
    });
  } else if (localProfiles.length > 0) {
    merged.profiles = localProfiles;
  }
  if (localCfg.apiKey && !merged.apiKey) merged.apiKey = localCfg.apiKey;
  return merged;
}

function applyDbToLocal(db) {
  writeLocalList('subjects', db.subjects);
  writeLocalList('children', db.children);
  writeLocalList('mistakes', db.mistakes);
  writeLocalList('ai_reports', db.ai_reports);
  setStorage(getLocalScopeKey('daily_progress'), db.daily_progress);
  setStorage(
    getLocalScopeKey('ai_config'),
    mergeAiConfig(db.ai_config, getStorage(getLocalScopeKey('ai_config'), null))
  );
  // 小程序不管理章节词库与试卷，仅原样缓存，推送时回写避免清掉 Web 端数据
  setStorage(getLocalScopeKey('chapters'), db.chapters);
  setStorage(getLocalScopeKey('papers'), db.papers);
}

function collectDbFromLocal(remote) {
  const base = remote && typeof remote === 'object' ? Object.assign({}, remote) : {};
  base.version = Number(base.version || 2);
  base.children = readLocalList('children');
  base.subjects = readLocalList('subjects');
  base.mistakes = readLocalList('mistakes');
  base.ai_reports = readLocalList('ai_reports');
  base.daily_progress = getStorage(getLocalScopeKey('daily_progress'), {}) || {};
  const aiCfg = getStorage(getLocalScopeKey('ai_config'), null);
  if (aiCfg) base.ai_config = aiCfg;
  // chapters / papers 保留云端原值（Object.assign 已带入），小程序不覆盖
  return base;
}

function mergeById(remoteArr, localArr) {
  const map = new Map();
  for (const item of Array.isArray(remoteArr) ? remoteArr : []) {
    if (item && item._id) map.set(item._id, item);
  }
  const ts = (o) => Number((o && (o.updated_at || o.created_at)) || 0);
  for (const item of Array.isArray(localArr) ? localArr : []) {
    if (!item || !item._id) continue;
    const other = map.get(item._id);
    if (!other || ts(item) > ts(other)) map.set(item._id, item);
  }
  return Array.from(map.values());
}

/** 首次连接 FC 时，把旧本地空间（family_code / _local）的缓存搬到 _fc，避免"连上云端后旧数据不见" */
function migrateLegacyLocalCache() {
  const legacy = getFamilyCode() || '_local';
  const names = ['subjects', 'children', 'mistakes', 'ai_reports', 'daily_progress', 'ai_config', 'chapters', 'papers'];
  for (const name of names) {
    const oldKey = `zczx_${legacy}_${name}`;
    const newKey = getLocalScopeKey(name);
    if (oldKey === newKey) continue;
    const oldVal = getStorage(oldKey, null);
    const newVal = getStorage(newKey, null);
    const isEmpty =
      newVal === null || newVal === '' ||
      (Array.isArray(newVal) && newVal.length === 0) ||
      (!Array.isArray(newVal) && newVal && typeof newVal === 'object' && Object.keys(newVal).length === 0);
    if (isEmpty && oldVal !== null && oldVal !== '') setStorage(newKey, oldVal);
  }
}

/** 读操作前置：把云端整包数据同步进本地缓存（3 秒内复用，避免列表页频繁打网络） */
async function pullFromFc(force) {
  if (!fcClient.isConfigured()) return false;
  const now = Date.now();
  if (!force && lastRemoteDb && now - lastPullAt < PULL_TTL_MS) return true;
  if (pulling) return pulling;
  pulling = (async () => {
    try {
      const state = await fcClient.getState();
      let db = normalizeDb(state.data);
      if (!state.data) {
        // 云端首次为空：把本机数据（含刚迁移的旧缓存）初始化推上云，与 Web 端首次行为一致
        const initDb = collectDbFromLocal(db.__raw);
        await fcClient.putState(initDb, state.rev);
        db = normalizeDb(initDb);
      }
      lastRemoteDb = db.__raw;
      applyDbToLocal(db);
      lastPullAt = Date.now();
      return true;
    } catch (err) {
      // 离线时静默降级为本地缓存，不阻塞页面渲染
      console.warn('[知错智学] 云端拉取失败，使用本地缓存：', err && err.message ? err.message : err);
      return false;
    } finally {
      pulling = null;
    }
  })();
  return pulling;
}

/** 写操作后置：把本地各集合打包成整包 db 推送到云端；409 时按 _id 合并后重试一次 */
async function pushToFc() {
  if (!fcClient.isConfigured()) return { ok: false, skipped: true };
  try {
    let remote = lastRemoteDb;
    let rev = fcClient.getRev();
    if (!remote) {
      const state = await fcClient.getState();
      remote = state.data;
      rev = state.rev;
    }
    const db = collectDbFromLocal(remote);
    let res = await fcClient.putState(db, rev);
    if (res.conflict) {
      const current = normalizeDb(res.data);
      for (const key of ['children', 'subjects', 'mistakes', 'ai_reports']) {
        db[key] = mergeById(current[key], db[key]);
      }
      res = await fcClient.putState(db, res.currentRev);
      if (res.conflict) return { ok: false, conflict: true };
      lastRemoteDb = db;
    } else {
      lastRemoteDb = db;
    }
    lastPullAt = Date.now();
    return { ok: true, rev: res.rev };
  } catch (err) {
    // 云端失败绝不阻塞本地录入：调用方已经写好了本地缓存
    console.warn('[知错智学] 云端同步失败（数据已保留在本机）：', err && err.message ? err.message : err);
    return { ok: false, error: err };
  }
}

// ==================== 家庭空间与当前孩子 ====================

function getFamilyCode() {
  const code = String(getStorage('family_code', '') || '').trim();
  return code;
}

async function setFamilyCode(code) {
  const clean = String(code || '').trim();
  setStorage('family_code', clean);
  try {
    if (typeof getApp === 'function') {
      const app = getApp();
      if (app && app.globalData) {
        app.globalData.familyCode = clean;
        app.globalData.currentChildId = clean ? (getStorage(`current_child_id_${clean}`, '') || '') : '';
      }
    }
  } catch (e) {}

  // FC 模式下云端为单一家庭库（与 Web 端共享），不再需要 familyInit 云函数；
  // family_code 仍保留，仅用于本机缓存分区，方便离线时多空间隔离。
  return clean;
}

function getCurrentChildId() {
  const fc = getFamilyCode();
  const key = fc ? `current_child_id_${fc}` : 'current_child_id__local';
  return String(getStorage(key, '') || '').trim();
}

function setCurrentChildId(id) {
  const clean = String(id || '').trim();
  const fc = getFamilyCode();
  const key = fc ? `current_child_id_${fc}` : 'current_child_id__local';
  setStorage(key, clean);
  try {
    if (typeof getApp === 'function') {
      const app = getApp();
      if (app && app.globalData) {
        app.globalData.currentChildId = clean;
      }
    }
  } catch (e) {}
  return clean;
}

// ==================== 学科字典 ====================

async function getSubjects() {
  await pullFromFc();
  const local = readLocalList('subjects');
  if (local.length > 0) {
    return clone(local).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }
  return clone(DEFAULT_SUBJECTS);
}

// ==================== 孩子档案（空白启动，零示例孩子） ====================

function normalizeChild(doc) {
  const grade = doc.grade || doc.current_grade || '四年级';
  const semester = doc.semester || doc.current_semester || '上册';
  return Object.assign({}, doc, {
    grade,
    semester,
    current_grade: grade,
    current_semester: semester,
    textbooks: doc.textbooks || { 数学: '苏教版', 语文: '部编版', 英语: '译林版' }
  });
}

async function getChildren() {
  await pullFromFc();
  return readLocalList('children')
    .map(normalizeChild)
    .sort((a, b) => (a.sort || 0) - (b.sort || 0));
}

async function addChild(input) {
  const data = input || {};
  const fc = getFamilyCode();
  const list = await getChildren();
  const grade = String(data.grade || data.current_grade || '四年级').trim();
  const semester = String(data.semester || data.current_semester || '上册').trim();
  const created = normalizeChild({
    _id: genId('child'),
    family_code: fc,
    name: String(data.name || '宝贝').trim(),
    grade,
    semester,
    current_grade: grade,
    current_semester: semester,
    textbooks: data.textbooks || { 数学: '苏教版', 语文: '部编版', 英语: '译林版' },
    sort: list.length + 1,
    created_at: Date.now()
  });

  const next = list.concat([created]);
  writeLocalList('children', next);

  if (!getCurrentChildId()) {
    setCurrentChildId(created._id);
  }

  await pushToFc();
  return created;
}

async function updateChild(id, patch) {
  const fc = getFamilyCode();
  const list = await getChildren();
  const idx = list.findIndex((c) => c._id === id);
  if (idx === -1) return null;

  const p = Object.assign({}, patch || {});
  if (p.grade && !p.current_grade) p.current_grade = p.grade;
  if (p.current_grade && !p.grade) p.grade = p.current_grade;
  if (p.semester && !p.current_semester) p.current_semester = p.semester;
  if (p.current_semester && !p.semester) p.semester = p.current_semester;

  const updated = normalizeChild(Object.assign({}, list[idx], p, { updated_at: Date.now() }));
  list[idx] = updated;
  writeLocalList('children', list);

  await pushToFc();
  return updated;
}

async function deleteChild(id) {
  const fc = getFamilyCode();
  const list = await getChildren();
  const next = list.filter((c) => c._id !== id);
  writeLocalList('children', next);

  if (getCurrentChildId() === id) {
    setCurrentChildId(next[0] ? next[0]._id : '');
  }

  await pushToFc();
  return { ok: true };
}

// ==================== 错题主表 ====================

async function loadAllMistakes() {
  await pullFromFc();
  return readLocalList('mistakes').sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

async function getMistakes(filter) {
  const opts = filter || {};
  const all = await loadAllMistakes();
  return all
    .filter((m) => {
      if (opts.childId && m.child_id !== opts.childId) return false;
      if (opts.subjectId && opts.subjectId !== 'all' && m.subject_id !== opts.subjectId) return false;
      if (opts.status && opts.status !== 'all' && m.status !== opts.status) return false;
      if (opts.knowledgePoint && m.knowledge_point !== opts.knowledgePoint) return false;
      if (opts.reason && m.error_reason !== opts.reason) return false;
      return true;
    })
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

async function getMistakeById(id) {
  if (!id) return null;
  await pullFromFc();
  const all = readLocalList('mistakes');
  return all.find((m) => m._id === id) || null;
}

async function addMistake(data) {
  const input = data || {};
  const fc = getFamilyCode();
  const childId = input.child_id || getCurrentChildId();
  const now = Date.now();
  const record = {
    _id: genId('m'),
    family_code: fc,
    child_id: childId,
    subject_id: input.subject_id || 'sub_math',
    knowledge_point: String(input.knowledge_point || '综合知识点').trim(),
    chapter_id: input.chapter_id || '',
    chapter_title: input.chapter_title || '',
    error_reason: String(input.error_reason || '概念/算理不清').trim(),
    stuck_tags: Array.isArray(input.stuck_tags)
      ? input.stuck_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 3)
      : [],
    difficulty: input.difficulty || '中等',
    ai_detected: Boolean(input.ai_detected),
    question_md: input.question_md || '',
    wrong_note: input.wrong_note || '',
    analysis_md: input.analysis_md || '',
    variant_question_md: input.variant_question_md || '',
    variant_answer_md: input.variant_answer_md || '',
    status: input.status || 'pending',
    review_count: Number(input.review_count || 0),
    user_hint: input.user_hint || '',
    created_at: now,
    updated_at: now
  };

  const all = await loadAllMistakes();
  all.unshift(record);
  writeLocalList('mistakes', all);

  await pushToFc();
  return record;
}

// ==================== 每日进步足迹 ====================

async function loadChildDailyProgress(childId) {
  await pullFromFc();
  const localAll = getStorage(getLocalScopeKey('daily_progress'), {}) || {};
  return localAll[childId] || {};
}

async function recordDailyProgress(childId, deltas) {
  if (!childId) return;
  const masteredDelta = Number((deltas && deltas.masteredDelta) || 0);
  const reviewedDelta = Number((deltas && deltas.reviewedDelta) || 0);
  if (!masteredDelta && !reviewedDelta) return;

  const fc = getFamilyCode();
  const dateKey = todayKey();
  const localAll = getStorage(getLocalScopeKey('daily_progress'), {}) || {};
  if (!localAll[childId]) localAll[childId] = {};
  const prev = localAll[childId][dateKey] || { mastered: 0, reviewed: 0 };
  const nextEntry = {
    mastered: Math.max(0, Number(prev.mastered || 0) + masteredDelta),
    reviewed: Math.max(0, Number(prev.reviewed || 0) + reviewedDelta)
  };
  localAll[childId][dateKey] = nextEntry;
  setStorage(getLocalScopeKey('daily_progress'), localAll);

  // 云端同步由调用方（updateMistake）统一 pushToFc，避免一次操作产生两次 PUT
}

async function updateMistake(id, patch) {
  const fc = getFamilyCode();
  const all = await loadAllMistakes();
  const idx = all.findIndex((m) => m._id === id);
  if (idx === -1) return null;

  const prev = all[idx];
  const p = Object.assign({}, patch || {});
  const next = Object.assign({}, prev, p, { updated_at: Date.now() });

  let masteredDelta = 0;
  let reviewedDelta = 0;
  if (prev.status !== 'mastered' && p.status === 'mastered') {
    next.mastered_at = Date.now();
    masteredDelta = 1;
  }
  if (typeof p.review_count === 'number' && p.review_count > Number(prev.review_count || 0)) {
    reviewedDelta = p.review_count - Number(prev.review_count || 0);
  }

  all[idx] = next;
  writeLocalList('mistakes', all);

  if (masteredDelta > 0 || reviewedDelta > 0) {
    await recordDailyProgress(prev.child_id, { masteredDelta, reviewedDelta });
  }

  await pushToFc();
  return next;
}

async function deleteMistake(id) {
  const fc = getFamilyCode();
  const all = await loadAllMistakes();
  const next = all.filter((m) => m._id !== id);
  writeLocalList('mistakes', next);

  await pushToFc();
  return { ok: true };
}

// ==================== AI 深度诊断报告 ====================

async function getLatestAiReport(childId, subjectId) {
  const targetSubj = subjectId || 'all';
  await pullFromFc();
  const local = readLocalList('ai_reports');
  const matched = local
    .filter((r) => r.child_id === childId && (r.subject_id || 'all') === targetSubj)
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  return matched[0] || null;
}

async function saveAiReport(report) {
  const fc = getFamilyCode();
  const targetSubj = (report && report.subject_id) || 'all';
  const saved = Object.assign(
    {
      _id: genId('rep'),
      family_code: fc,
      created_at: Date.now()
    },
    report || {},
    {
      family_code: fc,
      subject_id: targetSubj
    }
  );

  const local = readLocalList('ai_reports').filter(
    (r) => !(r.child_id === saved.child_id && (r.subject_id || 'all') === targetSubj)
  );
  local.unshift(saved);
  writeLocalList('ai_reports', local.slice(0, 30));

  await pushToFc();
  return saved;
}

// ==================== 学情统计与进步摘要 ====================

async function getChildProgressSummary(childId) {
  const allChild = await getMistakes({ childId });
  const masteredList = allChild.filter((m) => m.status === 'mastered');
  const totalMastered = masteredList.length;
  const stubbornMastered = masteredList.filter((m) => Number(m.review_count || 0) >= 2).length;

  const childDaily = await loadChildDailyProgress(childId);
  const tKey = todayKey();
  const todayEntry = childDaily[tKey] || { mastered: 0, reviewed: 0 };

  let streakDays = 0;
  const now = new Date();
  const hasActivity = (k) => {
    const e = childDaily[k];
    return Boolean(e && (Number(e.mastered || 0) > 0 || Number(e.reviewed || 0) > 0));
  };
  const startOffset = hasActivity(tKey) ? 0 : 1;
  for (let i = startOffset; i < 60; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = todayKey(d.getTime());
    if (hasActivity(key)) {
      streakDays += 1;
    } else {
      break;
    }
  }

  const last7Days = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = todayKey(d.getTime());
    const e = childDaily[key] || { mastered: 0, reviewed: 0 };
    last7Days.push({
      key,
      label: i === 0 ? '今天' : `${d.getMonth() + 1}/${d.getDate()}`,
      mastered: Number(e.mastered || 0),
      reviewed: Number(e.reviewed || 0)
    });
  }

  return {
    totalMastered,
    stubbornMastered,
    todayMastered: Number(todayEntry.mastered || 0),
    todayReviewed: Number(todayEntry.reviewed || 0),
    streakDays,
    last7Days
  };
}

async function getDashboardStats(opts) {
  const filter = opts || {};
  const [subjects, allChildMistakes] = await Promise.all([
    getSubjects(),
    getMistakes({ childId: filter.childId })
  ]);

  const scoped =
    filter.subjectId && filter.subjectId !== 'all'
      ? allChildMistakes.filter((m) => m.subject_id === filter.subjectId)
      : allChildMistakes;

  const pending = scoped.filter((m) => m.status === 'pending');
  const mastered = scoped.filter((m) => m.status === 'mastered');

  // 薄弱知识点排行（按待攻克数）
  const kpMap = new Map();
  for (const m of pending) {
    const kp = m.knowledge_point || '未分类知识点';
    const key = `${m.subject_id}::${kp}`;
    if (!kpMap.has(key)) {
      kpMap.set(key, {
        subject_id: m.subject_id,
        knowledge_point: kp,
        count: 0
      });
    }
    kpMap.get(key).count += 1;
  }
  const knowledgeStats = Array.from(kpMap.values()).sort((a, b) => b.count - a.count);

  // 错因分布
  const reasonSource = pending.length > 0 ? pending : mastered;
  const reasonMap = new Map();
  for (const m of reasonSource) {
    const key = m.error_reason || '其他';
    reasonMap.set(key, (reasonMap.get(key) || 0) + 1);
  }
  const totalReasons = reasonSource.length || 1;
  const reasonStats = Array.from(reasonMap.entries())
    .map(([reason, count]) => ({
      reason,
      count,
      percent: Math.round((count / totalReasons) * 100)
    }))
    .sort((a, b) => b.count - a.count);

  // 各学科掌握情况
  const subjectStats = subjects.map((s) => {
    const list = allChildMistakes.filter((m) => m.subject_id === s._id);
    const pCount = list.filter((m) => m.status === 'pending').length;
    const mCount = list.filter((m) => m.status === 'mastered').length;
    const total = pCount + mCount;
    const masteryRate = total > 0 ? Math.round((mCount / total) * 100) : 0;
    return {
      subject_id: s._id,
      name: s.name,
      pending: pCount,
      mastered: mCount,
      total,
      masteryRate
    };
  });

  return {
    pending,
    mastered,
    knowledgeStats,
    reasonStats,
    subjectStats
  };
}

// ==================== 云端家庭共享 AI 模型配置 ====================

async function persistAiConfig(nextCfg) {
  const normalized = normalizeAiConfig(nextCfg);
  setStorage(getLocalScopeKey('ai_config'), normalized);
  // 注意：普通成员（USER_TOKEN）写入时服务端会以云端值覆盖 ai_config，
  // 管理模型配置需使用管理员口令（ADMIN_TOKEN）。
  await pushToFc();
  return normalized;
}

async function getAiConfig() {
  await pullFromFc();
  const local = getStorage(getLocalScopeKey('ai_config'), null);
  return normalizeAiConfig(local);
}

async function saveAiProfile(profile) {
  const p = profile || {};
  const cfg = await getAiConfig();
  const profiles = clone(cfg.profiles || []);
  const models = parseModelsList(p.models);
  const existingIdx = p.id ? profiles.findIndex((item) => item.id === p.id) : -1;

  let saved;
  if (existingIdx !== -1) {
    saved = {
      id: profiles[existingIdx].id,
      name: String(p.name || profiles[existingIdx].name || '模型配置').trim(),
      preset: p.preset || profiles[existingIdx].preset || 'custom',
      apiUrl: String(p.apiUrl || profiles[existingIdx].apiUrl || '').trim().replace(/\/+$/, ''),
      apiKey: String(p.apiKey !== undefined ? p.apiKey : profiles[existingIdx].apiKey || '').trim(),
      models: models.length > 0 ? models : profiles[existingIdx].models
    };
    profiles[existingIdx] = saved;
  } else {
    saved = {
      id: p.id || genId('prof'),
      name: String(p.name || `模型配置 ${profiles.length + 1}`).trim(),
      preset: p.preset || 'dashscope',
      apiUrl: String(p.apiUrl || '').trim().replace(/\/+$/, ''),
      apiKey: String(p.apiKey || '').trim(),
      models
    };
    profiles.push(saved);
  }

  const shouldActivate =
    !cfg.activeProfileId ||
    cfg.activeProfileId === saved.id ||
    existingIdx === -1;

  const next = Object.assign({}, cfg, {
    profiles,
    activeProfileId: shouldActivate ? saved.id : cfg.activeProfileId,
    activeModel: shouldActivate
      ? (saved.models.includes(cfg.activeModel) ? cfg.activeModel : saved.models[0] || '')
      : cfg.activeModel
  });

  return persistAiConfig(next);
}

async function deleteAiProfile(id) {
  const cfg = await getAiConfig();
  const profiles = (cfg.profiles || []).filter((p) => p.id !== id);
  const nextActive = profiles[0] || null;
  const next = Object.assign({}, cfg, {
    profiles,
    activeProfileId: nextActive ? nextActive.id : '',
    activeModel: nextActive && nextActive.models[0] ? nextActive.models[0] : ''
  });
  return persistAiConfig(next);
}

async function selectAiModel(profileId, modelId) {
  const cfg = await getAiConfig();
  const target = (cfg.profiles || []).find((p) => p.id === profileId);
  if (!target) return cfg;
  const chosen = modelId && target.models.includes(modelId) ? modelId : (target.models[0] || '');
  const next = Object.assign({}, cfg, {
    activeProfileId: target.id,
    activeModel: chosen
  });
  return persistAiConfig(next);
}

// ==================== 组卷记录与批改回流 ====================
// 组卷模块由旧 CloudBase 版移植，沿用了一组旧版本地 API；FC 版已更名为下列函数，
// 这里补一层兼容别名，避免调用未定义函数导致页面 bootstrap 抛错。
function getId(item) {
  return (item && (item._id || item.id)) || '';
}
function readCollection(collection) {
  return readLocalList(collection);
}
function writeCollection(collection, list) {
  writeLocalList(collection, list);
}
async function syncAfterLocalWrite() {
  await pushToFc();
}

async function getPapers(childId) {
  await pullFromFc();
  const list = readCollection('papers');
  return list
    .filter((p) => !childId || p.child_id === childId)
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

async function getPaperById(paperId) {
  await pullFromFc();
  return readCollection('papers').find((p) => getId(p) === paperId) || null;
}

async function addPaper({ child_id, title, mistake_ids = [], include_variants = false }) {
  await pullFromFc();
  const papers = readCollection('papers');
  const mistakes = readCollection('mistakes');
  const questions = (mistake_ids || []).map((mid, idx) => {
    const m = mistakes.find((item) => getId(item) === mid);
    return {
      order: idx + 1,
      mistake_id: mid,
      knowledge_point: (m && m.knowledge_point) || '综合知识点',
      subject_id: (m && m.subject_id) || 'sub_math',
      question_snippet: String((m && (m.question_md || m.question)) || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120),
      result: null,
      student_answer: '',
      comment: ''
    };
  });
  const record = {
    _id: `paper_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    child_id,
    title: title || '错题重做练习卷',
    mistake_ids: [...(mistake_ids || [])],
    include_variants: Boolean(include_variants),
    questions,
    status: 'pending',
    graded_at: null,
    created_at: Date.now()
  };
  writeCollection('papers', [record, ...papers]);
  await syncAfterLocalWrite();
  return record;
}

async function gradePaper(paperId, results = []) {
  await pullFromFc();
  const papers = readCollection('papers');
  const pIdx = papers.findIndex((p) => getId(p) === paperId);
  if (pIdx === -1) return null;
  const paper = { ...papers[pIdx] };

  const resultMap = new Map((results || []).map((r) => [r.mistake_id, r]));
  let correctCount = 0;
  let wrongCount = 0;
  let masteredCount = 0;
  let consolidatingCount = 0;

  const mistakes = readCollection('mistakes');
  let mistakesChanged = false;

  const updatedQuestions = (paper.questions || []).map((q) => {
    const r = resultMap.get(q.mistake_id);
    if (!r || (r.result !== 'correct' && r.result !== 'wrong')) return q;
    const isCorrect = r.result === 'correct';
    if (isCorrect) correctCount += 1;
    else wrongCount += 1;

    const mIdx = mistakes.findIndex((m) => getId(m) === q.mistake_id);
    if (mIdx !== -1) {
      const m = mistakes[mIdx];
      const nextReview = Number(m.review_count || 0) + 1;
      const prevStreak = Number(m.correct_streak || 0);
      const nextStreak = isCorrect ? prevStreak + 1 : 0;
      const shouldMaster = isCorrect && nextStreak >= 2;
      const nextStatus = isCorrect ? (shouldMaster ? 'mastered' : m.status) : 'pending';
      const patch = {
        review_count: nextReview,
        correct_streak: nextStreak,
        status: nextStatus
      };
      if (m.status !== 'mastered' && nextStatus === 'mastered') {
        patch.mastered_at = Date.now();
        masteredCount += 1;
      } else if (isCorrect && nextStatus === 'pending') {
        consolidatingCount += 1;
      }
      if (!isCorrect && r.comment) {
        patch.wrong_note = `${m.wrong_note ? `${m.wrong_note}；` : ''}复测未过：${r.comment}`;
      }
      mistakes[mIdx] = { ...m, ...patch };
      mistakesChanged = true;
    }

    return {
      ...q,
      result: r.result,
      student_answer: r.student_answer || q.student_answer || '',
      comment: r.comment || q.comment || ''
    };
  });

  if (mistakesChanged) {
    writeCollection('mistakes', mistakes);
  }

  paper.questions = updatedQuestions;
  paper.status = 'graded';
  paper.graded_at = Date.now();
  papers[pIdx] = paper;
  writeCollection('papers', papers);
  await syncAfterLocalWrite();

  return { paper, correctCount, wrongCount, masteredCount, consolidatingCount };
}

async function deletePaper(paperId) {
  await pullFromFc();
  const papers = readCollection('papers').filter((p) => getId(p) !== paperId);
  writeCollection('papers', papers);
  await syncAfterLocalWrite();
}

module.exports = {
  DEFAULT_SUBJECTS,
  getFamilyCode,
  setFamilyCode,
  getCurrentChildId,
  setCurrentChildId,
  getSubjects,
  getChildren,
  addChild,
  updateChild,
  deleteChild,
  getMistakes,
  getMistakeById,
  addMistake,
  updateMistake,
  deleteMistake,
  getLatestAiReport,
  saveAiReport,
  getPapers,
  getPaperById,
  addPaper,
  gradePaper,
  deletePaper,
  getChildProgressSummary,
  getDashboardStats,
  getAiConfig,
  saveAiProfile,
  deleteAiProfile,
  selectAiModel,
  // 供设置页「立即同步」使用：先迁移旧本地缓存，再强制拉取
  syncFromCloud: async (force) => {
    migrateLegacyLocalCache();
    return pullFromFc(force !== false);
  },
  syncToCloud: () => pushToFc()
};
