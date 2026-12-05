// 知错智学 - CloudBase 云数据库 + 本地缓存双模数据仓库
// 空白启动原则：仅预置基础学科词典，零示例孩子、零示例错题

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
  const fc = getFamilyCode() || '_local';
  return `zczx_${fc}_${collection}`;
}

function readLocalList(collection) {
  const val = getStorage(getLocalScopeKey(collection), []);
  return Array.isArray(val) ? val : [];
}

function writeLocalList(collection, list) {
  setStorage(getLocalScopeKey(collection), Array.isArray(list) ? list : []);
}

function getCloudDb() {
  try {
    if (typeof wx !== 'undefined' && wx.cloud && typeof wx.cloud.database === 'function') {
      return wx.cloud.database();
    }
  } catch (e) {}
  return null;
}

async function fetchAllCloudDocs(collectionName, whereObj, orderField, orderDir) {
  const db = getCloudDb();
  if (!db) return null;
  const col = db.collection(collectionName);
  const all = [];
  const batchSize = 20;
  const maxBatches = 25;

  for (let i = 0; i < maxBatches; i += 1) {
    let query = col.where(whereObj || {});
    if (orderField) {
      query = query.orderBy(orderField, orderDir || 'desc');
    }
    const res = await query.skip(i * batchSize).limit(batchSize).get();
    const batch = Array.isArray(res && res.data) ? res.data : [];
    all.push(...batch);
    if (batch.length < batchSize) break;
  }
  return all;
}

async function tryCloudCall(fn) {
  const db = getCloudDb();
  if (!db) return { ok: false, skipped: true };
  try {
    const data = await fn(db);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err };
  }
}

function stripSystemFields(obj) {
  const copy = Object.assign({}, obj);
  delete copy._id;
  delete copy._openid;
  return copy;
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

  if (clean && typeof wx !== 'undefined' && wx.cloud && typeof wx.cloud.callFunction === 'function') {
    try {
      await wx.cloud.callFunction({
        name: 'familyInit',
        data: { familyCode: clean }
      });
    } catch (err) {
      // 未部署云函数或未绑定云环境时静默降级为本地模式
    }
  }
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
  const fc = getFamilyCode();
  if (fc) {
    const cloud = await tryCloudCall(() => fetchAllCloudDocs('subjects', { family_code: fc }, 'sort', 'asc'));
    if (cloud.ok && Array.isArray(cloud.data) && cloud.data.length > 0) {
      writeLocalList('subjects', cloud.data);
      return clone(cloud.data).sort((a, b) => (a.sort || 0) - (b.sort || 0));
    }
  }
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
  const fc = getFamilyCode();
  if (fc) {
    const cloud = await tryCloudCall(() => fetchAllCloudDocs('children', { family_code: fc }, 'sort', 'asc'));
    if (cloud.ok && Array.isArray(cloud.data)) {
      const list = cloud.data.map(normalizeChild);
      writeLocalList('children', list);
      return list;
    }
  }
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

  if (fc) {
    await tryCloudCall((db) => db.collection('children').add({ data: created }));
  }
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

  if (fc) {
    await tryCloudCall((db) =>
      db.collection('children').doc(id).update({ data: stripSystemFields(updated) })
    );
  }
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

  if (fc) {
    await tryCloudCall((db) => db.collection('children').doc(id).remove());
  }
  return { ok: true };
}

// ==================== 错题主表 ====================

async function loadAllMistakes() {
  const fc = getFamilyCode();
  if (fc) {
    const cloud = await tryCloudCall(() => fetchAllCloudDocs('mistakes', { family_code: fc }, 'created_at', 'desc'));
    if (cloud.ok && Array.isArray(cloud.data)) {
      writeLocalList('mistakes', cloud.data);
      return cloud.data;
    }
  }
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
  const fc = getFamilyCode();
  if (fc) {
    const cloud = await tryCloudCall((db) => db.collection('mistakes').doc(id).get());
    if (cloud.ok && cloud.data && cloud.data.data) {
      return cloud.data.data;
    }
  }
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

  if (fc) {
    await tryCloudCall((db) => db.collection('mistakes').add({ data: record }));
  }
  return record;
}

// ==================== 每日进步足迹 ====================

async function loadChildDailyProgress(childId) {
  const fc = getFamilyCode();
  if (fc && childId) {
    const cloud = await tryCloudCall(() =>
      fetchAllCloudDocs('daily_progress', { family_code: fc, child_id: childId })
    );
    if (cloud.ok && Array.isArray(cloud.data)) {
      const map = {};
      for (const item of cloud.data) {
        if (item.date_key) {
          map[item.date_key] = {
            mastered: Number(item.mastered || 0),
            reviewed: Number(item.reviewed || 0)
          };
        }
      }
      const localAll = getStorage(getLocalScopeKey('daily_progress'), {}) || {};
      localAll[childId] = map;
      setStorage(getLocalScopeKey('daily_progress'), localAll);
      return map;
    }
  }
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

  if (fc) {
    const docId = `dp_${fc}_${childId}_${dateKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    await tryCloudCall(async (db) => {
      const col = db.collection('daily_progress');
      const existing = await col.where({ family_code: fc, child_id: childId, date_key: dateKey }).get();
      const hit = existing && Array.isArray(existing.data) && existing.data[0];
      if (hit) {
        await col.doc(hit._id).update({
          data: {
            mastered: Math.max(0, Number(hit.mastered || 0) + masteredDelta),
            reviewed: Math.max(0, Number(hit.reviewed || 0) + reviewedDelta),
            updated_at: Date.now()
          }
        });
      } else {
        await col.add({
          data: {
            _id: docId,
            family_code: fc,
            child_id: childId,
            date_key: dateKey,
            mastered: Math.max(0, masteredDelta),
            reviewed: Math.max(0, reviewedDelta),
            updated_at: Date.now()
          }
        });
      }
    });
  }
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

  if (fc) {
    await tryCloudCall((db) =>
      db.collection('mistakes').doc(id).update({ data: stripSystemFields(next) })
    );
  }

  if (masteredDelta > 0 || reviewedDelta > 0) {
    await recordDailyProgress(prev.child_id, { masteredDelta, reviewedDelta });
  }

  return next;
}

async function deleteMistake(id) {
  const fc = getFamilyCode();
  const all = await loadAllMistakes();
  const next = all.filter((m) => m._id !== id);
  writeLocalList('mistakes', next);

  if (fc) {
    await tryCloudCall((db) => db.collection('mistakes').doc(id).remove());
  }
  return { ok: true };
}

// ==================== AI 深度诊断报告 ====================

async function getLatestAiReport(childId, subjectId) {
  const targetSubj = subjectId || 'all';
  const fc = getFamilyCode();
  if (fc && childId) {
    const cloud = await tryCloudCall(() =>
      fetchAllCloudDocs(
        'ai_reports',
        { family_code: fc, child_id: childId, subject_id: targetSubj },
        'created_at',
        'desc'
      )
    );
    if (cloud.ok && Array.isArray(cloud.data)) {
      if (cloud.data.length > 0) {
        return cloud.data[0];
      }
      return null;
    }
  }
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

  if (fc) {
    await tryCloudCall(async (db) => {
      const col = db.collection('ai_reports');
      const existing = await col
        .where({ family_code: fc, child_id: saved.child_id, subject_id: targetSubj })
        .get();
      const docs = (existing && existing.data) || [];
      for (const d of docs) {
        await col.doc(d._id).remove();
      }
      await col.add({ data: saved });
    });
  }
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

  const fc = getFamilyCode();
  if (fc) {
    await tryCloudCall(async (db) => {
      const col = db.collection('families');
      const existing = await col.where({ family_code: fc }).get();
      const hit = existing && Array.isArray(existing.data) && existing.data[0];
      if (hit) {
        await col.doc(hit._id).update({
          data: {
            ai_config: normalized,
            updated_at: Date.now()
          }
        });
      } else {
        await col.add({
          data: {
            family_code: fc,
            ai_config: normalized,
            created_at: Date.now(),
            updated_at: Date.now()
          }
        });
      }
    });
  }
  return normalized;
}

async function getAiConfig() {
  const fc = getFamilyCode();
  if (fc) {
    const cloud = await tryCloudCall((db) =>
      db.collection('families').where({ family_code: fc }).get()
    );
    if (cloud.ok && cloud.data && Array.isArray(cloud.data.data) && cloud.data.data[0]) {
      const fam = cloud.data.data[0];
      if (fam.ai_config) {
        const normalized = normalizeAiConfig(fam.ai_config);
        setStorage(getLocalScopeKey('ai_config'), normalized);
        return normalized;
      }
    }
  }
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
  getChildProgressSummary,
  getDashboardStats,
  getAiConfig,
  saveAiProfile,
  deleteAiProfile,
  selectAiModel
};
