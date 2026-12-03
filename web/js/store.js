// Repository 数据仓库层：支持版本迁移、知识点多维分类、AI 模型配置与诊断报告存取

import {
  DEFAULT_CHILDREN,
  DEFAULT_SUBJECTS,
  DEFAULT_CHAPTERS,
  DEFAULT_MISTAKES,
  DEFAULT_AI_REPORTS
} from './seed-data.js';

const STORAGE_KEY = 'kids_learning_mistakes_db_v1';
const SYNC_KEY = 'kids_learning_sync_cfg_v1';
const AI_CFG_KEY = 'kids_learning_ai_cfg_v1';

const clone = (obj) =>
  typeof structuredClone === 'function' ? structuredClone(obj) : JSON.parse(JSON.stringify(obj));

function createInitialDb() {
  return {
    version: 2,
    children: clone(DEFAULT_CHILDREN),
    subjects: clone(DEFAULT_SUBJECTS),
    chapters: clone(DEFAULT_CHAPTERS),
    mistakes: clone(DEFAULT_MISTAKES),
    ai_reports: clone(DEFAULT_AI_REPORTS)
  };
}

function defaultAiConfig() {
  return {
    mode: 'demo', // 'demo' | 'api'
    preset: 'dashscope',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    visionModel: 'qwen-vl-max',
    textModel: 'qwen-plus'
  };
}

class MistakeStore {
  constructor() {
    this.db = this._load();
    this.syncConfig = this._loadJson(SYNC_KEY, {});
    this.aiConfig = { ...defaultAiConfig(), ...this._loadJson(AI_CFG_KEY, {}) };
  }

  _loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  _migrateIfNeeded(parsed) {
    let changed = false;
    const defaultSubjMap = new Map(DEFAULT_SUBJECTS.map((s) => [s._id, s]));

    if (!Array.isArray(parsed.ai_reports)) {
      parsed.ai_reports = clone(DEFAULT_AI_REPORTS);
      changed = true;
    }

    for (const s of parsed.subjects || []) {
      if (!Array.isArray(s.knowledge_points) || s.knowledge_points.length === 0) {
        const def = defaultSubjMap.get(s._id);
        s.knowledge_points = def ? [...def.knowledge_points] : ['综合知识点'];
        changed = true;
      }
    }

    for (const m of parsed.mistakes || []) {
      if (!m.knowledge_point) {
        m.knowledge_point = m.chapter_title ? m.chapter_title.replace(/^第.+?单元[：:]?\s*/, '') : '综合知识点';
        changed = true;
      }
      if (!m.difficulty) {
        m.difficulty = '中等';
        changed = true;
      }
    }

    if ((parsed.version || 1) < 2) {
      parsed.version = 2;
      changed = true;
    }

    if (changed) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
    }
    return parsed;
  }

  _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const init = createInitialDb();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(init));
        return init;
      }
      const parsed = JSON.parse(raw);
      if (!parsed.children || !parsed.subjects || !parsed.chapters || !parsed.mistakes) {
        throw new Error('Invalid local store shape');
      }
      return this._migrateIfNeeded(parsed);
    } catch {
      const init = createInitialDb();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(init));
      return init;
    }
  }

  _save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.db));
  }

  // ==================== AI 与云端配置 ====================
  getAiConfig() {
    return { ...this.aiConfig };
  }

  saveAiConfig(cfg) {
    this.aiConfig = {
      ...defaultAiConfig(),
      ...this.aiConfig,
      ...cfg,
      apiUrl: (cfg.apiUrl ?? this.aiConfig.apiUrl ?? '').trim().replace(/\/+$/, ''),
      apiKey: (cfg.apiKey ?? this.aiConfig.apiKey ?? '').trim(),
      visionModel: (cfg.visionModel ?? this.aiConfig.visionModel ?? '').trim(),
      textModel: (cfg.textModel ?? this.aiConfig.textModel ?? '').trim()
    };
    localStorage.setItem(AI_CFG_KEY, JSON.stringify(this.aiConfig));
    return this.getAiConfig();
  }

  saveSyncConfig(cfg) {
    this.syncConfig = {
      fcUrl: (cfg.fcUrl || '').trim(),
      userToken: (cfg.userToken || '').trim(),
      adminToken: (cfg.adminToken || '').trim(),
      familyToken: (cfg.adminToken || cfg.userToken || cfg.familyToken || '').trim()
    };
    localStorage.setItem(SYNC_KEY, JSON.stringify(this.syncConfig));
  }

  getSyncConfig() {
    return { ...this.syncConfig };
  }

  resetDemo() {
    this.db = createInitialDb();
    this._save();
  }

  exportAll() {
    return JSON.stringify(this.db, null, 2);
  }

  importAll(jsonText) {
    const data = JSON.parse(jsonText);
    if (!Array.isArray(data.children) || !Array.isArray(data.subjects) || !Array.isArray(data.chapters) || !Array.isArray(data.mistakes)) {
      throw new Error('JSON 文件缺少 children / subjects / chapters / mistakes 字段');
    }
    this.db = this._migrateIfNeeded(data);
    this._save();
  }

  // ==================== 孩子档案 ====================
  getChildren() {
    return [...this.db.children].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }

  getChildById(id) {
    return this.db.children.find((c) => c._id === id) || this.db.children[0] || null;
  }

  upsertChild(child) {
    if (child._id) {
      const idx = this.db.children.findIndex((c) => c._id === child._id);
      if (idx !== -1) {
        this.db.children[idx] = { ...this.db.children[idx], ...child };
        this._save();
        return this.db.children[idx];
      }
    }
    const created = {
      _id: `child_${Date.now().toString(36)}`,
      name: child.name,
      current_grade: child.current_grade || '四年级',
      current_semester: child.current_semester || '上册',
      textbooks: child.textbooks || { '数学': '苏教版', '语文': '部编版', '英语': '译林版' },
      sort: this.db.children.length + 1,
      created_at: Date.now()
    };
    this.db.children.push(created);
    this._save();
    return created;
  }

  // ==================== 科目、知识点词库与错因字典 ====================
  getSubjects() {
    return [...this.db.subjects].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }

  getSubjectById(id) {
    return this.db.subjects.find((s) => s._id === id) || null;
  }

  addSubject(name) {
    const val = (name || '').trim();
    if (!val) return null;
    if (this.db.subjects.some((s) => s.name === val)) return null;
    const maxSort = this.db.subjects.reduce((m, s) => Math.max(m, s.sort || 0), 0);
    const subj = {
      _id: `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: val,
      sort: maxSort + 1,
      knowledge_points: ['综合知识点'],
      error_reasons: ['概念/算理不清', '审题/读图遗漏', '计算/笔误']
    };
    this.db.subjects.push(subj);
    this._save();
    return subj;
  }

  renameSubject(subjectId, newName) {
    const subj = this.getSubjectById(subjectId);
    const val = (newName || '').trim();
    if (!subj || !val) return false;
    if (this.db.subjects.some((s) => s._id !== subjectId && s.name === val)) return false;
    subj.name = val;
    this._save();
    return true;
  }

  deleteSubject(subjectId) {
    if (this.db.subjects.length <= 1) {
      return { ok: false, reason: '至少需要保留一个学科。' };
    }
    const usedCount = this.db.mistakes.filter((m) => m.subject_id === subjectId).length;
    if (usedCount > 0) {
      return { ok: false, reason: `该学科下还有 ${usedCount} 道错题记录，请先删除或改分其他学科后再删除。` };
    }
    this.db.subjects = this.db.subjects.filter((s) => s._id !== subjectId);
    this.db.chapters = this.db.chapters.filter((c) => c.subject_id !== subjectId);
    this._save();
    return { ok: true };
  }

  addKnowledgePoint(subjectId, kp) {
    const subj = this.getSubjectById(subjectId);
    const val = (kp || '').trim();
    if (!subj || !val) return false;
    if (!Array.isArray(subj.knowledge_points)) subj.knowledge_points = [];
    if (subj.knowledge_points.includes(val)) return false;
    subj.knowledge_points.push(val);
    this._save();
    return true;
  }

  ensureKnowledgePoint(subjectId, kp) {
    const subj = this.getSubjectById(subjectId);
    const val = (kp || '').trim();
    if (!subj || !val) return;
    if (!Array.isArray(subj.knowledge_points)) subj.knowledge_points = [];
    if (!subj.knowledge_points.includes(val)) {
      subj.knowledge_points.push(val);
      this._save();
    }
  }

  removeKnowledgePoint(subjectId, kp) {
    const subj = this.getSubjectById(subjectId);
    if (!subj || !Array.isArray(subj.knowledge_points) || subj.knowledge_points.length <= 1) return false;
    subj.knowledge_points = subj.knowledge_points.filter((item) => item !== kp);
    this._save();
    return true;
  }

  addErrorReason(subjectId, reason) {
    const subj = this.getSubjectById(subjectId);
    const val = reason.trim();
    if (!subj || !val || subj.error_reasons.includes(val)) return false;
    subj.error_reasons.push(val);
    this._save();
    return true;
  }

  removeErrorReason(subjectId, reason) {
    const subj = this.getSubjectById(subjectId);
    if (!subj || subj.error_reasons.length <= 1) return false;
    subj.error_reasons = subj.error_reasons.filter((r) => r !== reason);
    this._save();
    return true;
  }

  // ==================== 单元目录 ====================
  getChapters({ grade, semester, subjectId } = {}) {
    return this.db.chapters
      .filter((c) => {
        if (grade && c.grade !== grade) return false;
        if (semester && c.semester !== semester) return false;
        if (subjectId && c.subject_id !== subjectId) return false;
        return true;
      })
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }

  addChapter({ grade, semester, subjectId, textbook, title }) {
    const cleanTitle = title.trim();
    if (!cleanTitle) return null;
    const existing = this.getChapters({ grade, semester, subjectId });
    if (existing.some((c) => c.title === cleanTitle)) return null;

    const maxSort = existing.reduce((m, c) => (c.sort < 90 && c.sort > m ? c.sort : m), 0);
    const created = {
      _id: `chap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      grade,
      semester,
      subject_id: subjectId,
      textbook: textbook || '',
      title: cleanTitle,
      sort: maxSort + 1
    };
    this.db.chapters.push(created);
    this._save();
    return created;
  }

  batchAddChapters({ grade, semester, subjectId, textbook, linesText }) {
    const lines = linesText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    let added = 0;
    for (const line of lines) {
      if (this.addChapter({ grade, semester, subjectId, textbook, title: line })) {
        added += 1;
      }
    }
    return added;
  }

  deleteChapter(chapterId) {
    this.db.chapters = this.db.chapters.filter((c) => c._id !== chapterId);
    this._save();
  }

  moveChapter(chapterId, direction) {
    const target = this.db.chapters.find((c) => c._id === chapterId);
    if (!target) return;
    const siblings = this.getChapters({
      grade: target.grade,
      semester: target.semester,
      subjectId: target.subject_id
    });
    const idx = siblings.findIndex((c) => c._id === chapterId);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;

    const other = siblings[swapIdx];
    const tmp = target.sort;
    target.sort = other.sort;
    other.sort = tmp;
    this._save();
  }

  // ==================== 错题主表查询与多维聚合统计 ====================
  getMistakes({ childId, semesterMode = 'current', subjectId = 'all' } = {}) {
    const child = this.getChildById(childId);
    return this.db.mistakes
      .filter((m) => {
        if (childId && m.child_id !== childId) return false;
        if (semesterMode === 'current' && child) {
          if (m.grade_snapshot !== child.current_grade || m.semester_snapshot !== child.current_semester) {
            return false;
          }
        }
        if (subjectId && subjectId !== 'all' && m.subject_id !== subjectId) return false;
        return true;
      })
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }

  getMistakeById(id) {
    return this.db.mistakes.find((m) => m._id === id) || null;
  }

  getDashboardStats(filter) {
    const scoped = this.getMistakes(filter);
    const analyzing = scoped.filter((m) => m.status === 'analyzing');
    const pending = scoped.filter((m) => m.status === 'pending');
    const mastered = scoped.filter((m) => m.status === 'mastered');

    // 薄弱知识点统计（按待攻克数）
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
    const knowledgeStats = [...kpMap.values()].sort((a, b) => b.count - a.count);

    // 薄弱单元统计（按待攻克数）
    const unitMap = new Map();
    for (const m of pending) {
      const key = m.chapter_id || m.chapter_title;
      if (!unitMap.has(key)) {
        unitMap.set(key, {
          chapter_id: m.chapter_id,
          chapter_title: m.chapter_title || '未归类单元',
          subject_id: m.subject_id,
          count: 0
        });
      }
      unitMap.get(key).count += 1;
    }
    const topUnits = [...unitMap.values()].sort((a, b) => b.count - a.count);

    // 错因分布
    const reasonSource = pending.length > 0 ? pending : mastered;
    const reasonMap = new Map();
    for (const m of reasonSource) {
      const key = m.error_reason || '其他';
      reasonMap.set(key, (reasonMap.get(key) || 0) + 1);
    }
    const totalReasons = reasonSource.length || 1;
    const reasonStats = [...reasonMap.entries()]
      .map(([reason, count]) => ({
        reason,
        count,
        percent: Math.round((count / totalReasons) * 100)
      }))
      .sort((a, b) => b.count - a.count);

    return {
      analyzing,
      pending,
      mastered,
      knowledgeStats,
      topUnits,
      reasonStats
    };
  }

  createAnalyzingPlaceholder({ childId, subjectId = 'auto', userHint }) {
    const child = this.getChildById(childId);
    const id = `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      _id: id,
      child_id: child._id,
      grade_snapshot: child.current_grade,
      semester_snapshot: child.current_semester,
      subject_id: subjectId === 'auto' ? 'sub_math' : subjectId,
      knowledge_point: 'AI 识科归类中...',
      chapter_id: '',
      chapter_title: '识别中...',
      error_reason: '识别中',
      difficulty: '中等',
      ai_detected: subjectId === 'auto',
      question_md: '正在调用 AI 视觉大模型识别学科、知识点与题目内容，识别后原图即刻销毁...',
      wrong_note: '',
      analysis_md: '',
      variant_question_md: '',
      variant_answer_md: '',
      status: 'analyzing',
      review_count: 0,
      user_hint: userHint || '',
      created_at: Date.now()
    };
    this.db.mistakes.unshift(record);
    this._save();
    return record;
  }

  createMistake(data) {
    const child = this.getChildById(data.child_id);
    const record = {
      _id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      child_id: child?._id || data.child_id,
      grade_snapshot: data.grade_snapshot || child?.current_grade || '四年级',
      semester_snapshot: data.semester_snapshot || child?.current_semester || '上册',
      subject_id: data.subject_id || 'sub_math',
      knowledge_point: (data.knowledge_point || '综合知识点').trim(),
      chapter_id: data.chapter_id || '',
      chapter_title: data.chapter_title || '综合/跨单元拓展',
      error_reason: data.error_reason || '概念/算理不清',
      difficulty: data.difficulty || '中等',
      ai_detected: Boolean(data.ai_detected),
      question_md: data.question_md || '',
      wrong_note: data.wrong_note || '',
      analysis_md: data.analysis_md || '',
      variant_question_md: data.variant_question_md || '',
      variant_answer_md: data.variant_answer_md || '',
      status: 'pending',
      review_count: 0,
      user_hint: data.user_hint || '',
      created_at: Date.now()
    };
    if (record.subject_id && record.knowledge_point) {
      this.ensureKnowledgePoint(record.subject_id, record.knowledge_point);
    }
    this.db.mistakes.unshift(record);
    this._save();
    return record;
  }

  updateMistake(id, patch) {
    const idx = this.db.mistakes.findIndex((m) => m._id === id);
    if (idx === -1) return null;
    this.db.mistakes[idx] = { ...this.db.mistakes[idx], ...patch };
    if (patch.subject_id && patch.knowledge_point) {
      this.ensureKnowledgePoint(patch.subject_id, patch.knowledge_point);
    }
    this._save();
    return this.db.mistakes[idx];
  }

  deleteMistake(id) {
    this.db.mistakes = this.db.mistakes.filter((m) => m._id !== id);
    this._save();
  }

  // ==================== AI 深度诊断报告 ====================
  getLatestAiReport(childId) {
    return (this.db.ai_reports || [])
      .filter((r) => r.child_id === childId)
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))[0] || null;
  }

  saveAiReport(report) {
    if (!Array.isArray(this.db.ai_reports)) this.db.ai_reports = [];
    const saved = {
      _id: `rep_${Date.now().toString(36)}`,
      created_at: Date.now(),
      ...report
    };
    this.db.ai_reports.unshift(saved);
    if (this.db.ai_reports.length > 20) {
      this.db.ai_reports = this.db.ai_reports.slice(0, 20);
    }
    this._save();
    return saved;
  }
}

export const store = new MistakeStore();
