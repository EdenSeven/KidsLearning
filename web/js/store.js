// Repository 数据仓库层：支持版本迁移、知识点多维分类、AI 模型配置与诊断报告存取

import {
  DEFAULT_CHILDREN,
  DEFAULT_SUBJECTS,
  DEFAULT_CHAPTERS,
  DEFAULT_MISTAKES,
  DEFAULT_AI_REPORTS
} from './seed-data.js?v=111';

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
    ai_reports: clone(DEFAULT_AI_REPORTS),
    science_history: []
  };
}

function parseModelsList(input) {
  if (Array.isArray(input)) {
    return [...new Set(input.map((s) => String(s || '').trim()).filter(Boolean))];
  }
  return [...new Set(String(input || '').split(/[\n,，]+/).map((s) => s.trim()).filter(Boolean))];
}

function defaultAiConfig() {
  return {
    mode: 'demo', // 'demo' | 'api'
    preset: 'dashscope',
    activeProfileId: '',
    activeModel: '',
    profiles: [],
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    visionModel: 'qwen-vl-max',
    textModel: 'qwen-plus'
  };
}

class MistakeStore {
  constructor() {
    this.db = this._load();
    this.syncConfig = {
      fcUrl: '',
      token: '',
      role: null,
      rev: 0,
      updated_at: null,
      ...this._loadJson(SYNC_KEY, {})
    };
    this.syncEnabled = false;
    this.syncListeners = new Set();
    this._syncTimer = null;
    this.syncStatus = { status: 'idle', message: '仅本地存储', rev: this.syncConfig.rev || 0, updated_at: this.syncConfig.updated_at || null };
    const rawAi = this._loadJson(AI_CFG_KEY, {});
    this.aiConfig = { ...defaultAiConfig(), ...rawAi };
    if (!Array.isArray(this.aiConfig.profiles)) {
      this.aiConfig.profiles = [];
    }
    this.aiConfig.profiles = this.aiConfig.profiles.map((p) => ({
      ...p,
      models: parseModelsList(p.models?.length ? p.models : [p.visionModel, p.textModel])
    }));
    if (this.aiConfig.profiles.length === 0 && (rawAi.apiKey || rawAi.apiUrl)) {
      const models = parseModelsList([rawAi.visionModel, rawAi.textModel, 'qwen-vl-max', 'qwen-plus']);
      const p = {
        id: 'prof_default',
        name: rawAi.profileName || '默认模型配置',
        preset: rawAi.preset || 'dashscope',
        apiUrl: rawAi.apiUrl || defaultAiConfig().apiUrl,
        apiKey: rawAi.apiKey || '',
        models
      };
      this.aiConfig.profiles.push(p);
      this.aiConfig.activeProfileId = p.id;
      this.aiConfig.activeModel = models[0] || '';
    }
    const activeProf = this.aiConfig.profiles.find((p) => p.id === this.aiConfig.activeProfileId);
    if (activeProf && (!this.aiConfig.activeModel || !activeProf.models.includes(this.aiConfig.activeModel))) {
      this.aiConfig.activeModel = activeProf.models[0] || '';
      this.aiConfig.visionModel = this.aiConfig.activeModel;
      this.aiConfig.textModel = this.aiConfig.activeModel;
    }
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
    if (!Array.isArray(parsed.papers)) {
      parsed.papers = [];
      changed = true;
    }
    if (!Array.isArray(parsed.science_history)) {
      parsed.science_history = [];
      try {
        const legacyRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('kids_science_history_v1') : null;
        if (legacyRaw) {
          const legacyMap = JSON.parse(legacyRaw);
          if (legacyMap && typeof legacyMap === 'object') {
            for (const [childId, entries] of Object.entries(legacyMap)) {
              if (!Array.isArray(entries)) continue;
              for (const e of entries) {
                if (!e || typeof e !== 'object') continue;
                const ts = Number(e.ts || Date.now());
                parsed.science_history.push({
                  _id: e.id || `sh_${e.ts || Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  child_id: childId === '__default__' ? '' : childId,
                  ts,
                  created_at: ts,
                  updated_at: ts,
                  grade: e.grade,
                  mode: e.mode,
                  title: e.title,
                  total: Number(e.total || 0),
                  correctCount: Number(e.correctCount || 0),
                  score: Number(e.score || 0),
                  wrongIds: Array.isArray(e.wrongIds) ? [...e.wrongIds] : []
                });
              }
            }
          }
        }
      } catch {}
      changed = true;
    }
    if (
      Array.isArray(parsed.subjects) &&
      !parsed.subjects.some((s) => s && (s._id === 'sub_science' || s.name === '科学')) &&
      (
        (parsed.mistakes || []).some((m) => m && m.subject_id === 'sub_science') ||
        (parsed.subjects.length === 3 && parsed.subjects.every((s) => s && ['sub_math', 'sub_chinese', 'sub_english'].includes(s._id)))
      )
    ) {
      const sciDef = defaultSubjMap.get('sub_science');
      if (sciDef) {
        parsed.subjects.push(clone(sciDef));
        changed = true;
      }
    }

    for (const s of parsed.subjects || []) {
      if (!Array.isArray(s.knowledge_points) || s.knowledge_points.length === 0) {
        const def = defaultSubjMap.get(s._id);
        s.knowledge_points = def ? [...def.knowledge_points] : ['综合知识点'];
        changed = true;
      }
    }

    const defaultMistakeMap = new Map(DEFAULT_MISTAKES.map((dm) => [dm._id, dm]));
    for (const m of parsed.mistakes || []) {
      if (!m.knowledge_point) {
        m.knowledge_point = m.chapter_title ? m.chapter_title.replace(/^第.+?单元[：:]?\s*/, '') : '综合知识点';
        changed = true;
      }
      if (!m.difficulty) {
        m.difficulty = '中等';
        changed = true;
      }
      if (!Array.isArray(m.stuck_tags)) {
        m.stuck_tags = [];
        changed = true;
      }
      if (!Array.isArray(m.standard_answers)) {
        const dm = defaultMistakeMap.get(m._id);
        m.standard_answers = Array.isArray(dm?.standard_answers) ? clone(dm.standard_answers) : [];
        changed = true;
      }
    }

    if (!parsed.daily_progress || typeof parsed.daily_progress !== 'object') {
      parsed.daily_progress = {};
      changed = true;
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

  _save({ skipCloudSync = false } = {}) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.db));
    if (!skipCloudSync && this.syncEnabled) {
      this.scheduleCloudSync();
    }
  }

  // ==================== 云端同步与家庭门禁 ====================
  onSyncStatus(listener) {
    this.syncListeners.add(listener);
    listener(this.syncStatus);
    return () => this.syncListeners.delete(listener);
  }

  _emitSyncStatus(patch) {
    this.syncStatus = { ...this.syncStatus, ...patch };
    for (const fn of this.syncListeners) {
      try {
        fn(this.syncStatus);
      } catch {}
    }
  }

  getSyncConfig() {
    return { ...this.syncConfig };
  }

  getPrintConfig() {
    const base = {
      printerEmail: 'anm2075g8yec88@print.rpt.epson.com.cn',
      smtpHost: 'smtp.qq.com',
      smtpPort: 465,
      smtpUser: '',
      smtpPass: ''
    };
    return { ...base, ...(this.db?.print_config || {}) };
  }

  savePrintConfig(patch) {
    const next = { ...this.getPrintConfig(), ...(patch || {}) };
    this.db.print_config = next;
    this._save();
    return next;
  }

  async sendEpsonPrint({ title, attachmentBase64, attachments, filename, mimeType, printerEmail, textBody } = {}) {
    const base = this.syncConfig.fcUrl ? this.syncConfig.fcUrl.replace(/\/+$/, '') : '';
    const headers = { 'Content-Type': 'application/json' };
    if (this.syncConfig.token) {
      headers['X-Family-Token'] = this.syncConfig.token;
    }
    const res = await fetch(`${base}/api/print/epson`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({
        title,
        attachmentBase64,
        attachments,
        filename,
        mimeType,
        printerEmail: printerEmail || this.getPrintConfig().printerEmail,
        textBody
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `发送失败 (HTTP ${res.status})`);
    }
    return data;
  }

  saveSyncConfig(patch) {
    this.syncConfig = {
      ...this.syncConfig,
      ...patch,
      fcUrl: (patch.fcUrl ?? this.syncConfig.fcUrl ?? '').trim().replace(/\/+$/, '')
    };
    localStorage.setItem(SYNC_KEY, JSON.stringify(this.syncConfig));
    return this.getSyncConfig();
  }

  _apiBase() {
    return this.syncConfig.fcUrl ? this.syncConfig.fcUrl.replace(/\/+$/, '') : '.';
  }

  _apiHeaders(extra = {}) {
    const headers = { ...extra };
    if (this.syncConfig.token && !/[^\x00-\xff]/.test(this.syncConfig.token)) {
      headers['X-Family-Token'] = this.syncConfig.token;
    }
    return headers;
  }

  async checkAuthSession() {
    try {
      const res = await fetch(`${this._apiBase()}/api/auth/me`, {
        method: 'GET',
        credentials: 'include',
        headers: this._apiHeaders()
      });
      if (!res.ok) return { available: false };
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return { available: false };
      const data = await res.json();
      if (data.authenticated) {
        this.syncEnabled = true;
        this.saveSyncConfig({ role: data.role || 'admin' });
      } else {
        this.syncEnabled = false;
      }
      return { available: true, ...data };
    } catch {
      return { available: false };
    }
  }

  async loginWithToken(token) {
    const cleanToken = String(token || '').trim();
    if (/[^\x00-\xff]/.test(cleanToken)) {
      throw new Error('家庭口令只能包含英文、数字和英文符号，请勿包含中文或全角字符');
    }
    const res = await fetch(`${this._apiBase()}/api/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: cleanToken })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || '口令验证失败');
    }
    this.syncEnabled = true;
    // 同源下由 HttpOnly Cookie 维持会话；仅在填写了外部 FC 地址时保留 token 供请求头鉴权
    this.saveSyncConfig({
      role: data.role || 'user',
      token: this.syncConfig.fcUrl ? cleanToken : ''
    });
    return data;
  }

  async logoutSession() {
    this.syncEnabled = false;
    clearTimeout(this._syncTimer);
    try {
      await fetch(`${this._apiBase()}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: this._apiHeaders()
      });
    } catch {}
    this.saveSyncConfig({ role: null, token: '' });
    this._emitSyncStatus({ status: 'idle', message: '已锁定' });
  }

  // 拉取云端数据时保护「本机已入库但尚未成功同步」的新错题，避免被云端旧版本整体覆盖。
  // 判定：云端不存在该 _id，且 created_at 晚于云端最后更新时间（即本次入库产生的新记录）。
  _mergeLocalOnlyMistakes(cloudData, cloudUpdatedAt) {
    const cloudMistakes = Array.isArray(cloudData?.mistakes) ? cloudData.mistakes : [];
    const localMistakes = Array.isArray(this.db?.mistakes) ? this.db.mistakes : [];
    if (cloudMistakes.length === 0 && localMistakes.length === 0) return cloudData;
    const cloudIds = new Set(cloudMistakes.map((m) => m && m._id).filter(Boolean));
    const syncedAt = Number(cloudUpdatedAt || this.syncConfig.updated_at || 0);
    const kept = localMistakes.filter(
      (m) => m && m._id && !cloudIds.has(m._id) && Number(m.created_at || 0) > syncedAt
    );
    if (kept.length === 0) return cloudData;
    return { ...cloudData, mistakes: [...kept, ...cloudMistakes] };
  }

  async pullFromCloud() {
    this._emitSyncStatus({ status: 'syncing', message: '正在从云端拉取...' });
    try {
      const res = await fetch(`${this._apiBase()}/api/state`, {
        method: 'GET',
        credentials: 'include',
        headers: this._apiHeaders()
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        this.syncEnabled = false;
        this._emitSyncStatus({ status: 'offline', message: '会话已过期，请重新解锁' });
        return { ok: false, unauthorized: true };
      }
      if (!res.ok) {
        throw new Error(json.error || `拉取失败 (${res.status})`);
      }

      if (!json.data) {
        if (this.syncConfig.role === 'user') {
          this._emitSyncStatus({ status: 'synced', message: '云端暂无数据（请先用管理员口令初始化）' });
          return { ok: true, empty: true };
        }
        // 云端首次为空时，由管理员将当前本地数据初始化推送到云端
        return await this.pushToCloud({ force: true });
      }

      const cloudData = this._migrateIfNeeded(json.data);
      const mergedData = this._mergeLocalOnlyMistakes(cloudData, json.updated_at);
      const keptLocalCount = (mergedData.mistakes?.length || 0) - (cloudData.mistakes?.length || 0);
      this.db = mergedData;
      if (this.db.ai_config && typeof this.db.ai_config === 'object') {
        this.aiConfig = { ...defaultAiConfig(), ...this.db.ai_config };
        if (this.syncConfig.role === 'user' && this.aiConfig.mode === 'demo' && this.aiConfig.profiles?.length > 0) {
          const p = this.aiConfig.profiles[0];
          const m = (p.models && p.models[0]) || p.textModel || p.visionModel || '';
          this.aiConfig = {
            ...this.aiConfig,
            mode: 'api',
            activeProfileId: p.id,
            activeModel: m,
            preset: p.preset,
            apiUrl: p.apiUrl,
            apiKey: p.apiKey,
            visionModel: m,
            textModel: m
          };
        }
        localStorage.setItem(AI_CFG_KEY, JSON.stringify(this.aiConfig));
      } else if (this.syncConfig.role === 'admin' && !this.db.ai_config && this.aiConfig.profiles?.length > 0) {
        this.db.ai_config = clone(this.aiConfig);
      }
      this._save({ skipCloudSync: true });
      this.saveSyncConfig({ rev: json.rev || 1, updated_at: json.updated_at || Date.now() });
      if (keptLocalCount > 0) this.scheduleCloudSync(); // 把保留下来的本机新错题补推到云端
      this._emitSyncStatus({
        status: keptLocalCount > 0 ? 'syncing' : 'synced',
        message: keptLocalCount > 0
          ? `已保留本机 ${keptLocalCount} 道新错题，正在补传云端`
          : '已同步云端最新数据',
        rev: json.rev || 1,
        updated_at: json.updated_at || Date.now()
      });
      return { ok: true, rev: json.rev, keptLocalCount };
    } catch (err) {
      this._emitSyncStatus({ status: 'error', message: err.message || '云端拉取失败' });
      return { ok: false, error: err.message };
    }
  }

  // 多人同时修改时：拉取云端最新数据，按 _id 合并本地新增/修改后再推送，避免本地新录入的错题丢失
  async _mergeAndPush() {
    this._emitSyncStatus({ status: 'syncing', message: '检测到多端修改，正在合并...' });
    try {
      const res = await fetch(`${this._apiBase()}/api/state`, {
        method: 'GET',
        credentials: 'include',
        headers: this._apiHeaders()
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.data) {
        this._emitSyncStatus({ status: 'conflict', message: '云端有新版本，请稍后重试同步' });
        return { ok: false, conflict: true };
      }
      const remote = this._migrateIfNeeded(json.data);
      const local = this.db;
      const ts = (o) => Number(o?.updated_at || o?.created_at || 0) || 0;
      for (const key of ['children', 'subjects', 'chapters', 'mistakes', 'ai_reports', 'papers', 'science_history']) {
        if (!Array.isArray(remote[key])) remote[key] = [];
        if (!Array.isArray(local[key])) continue;
        const byId = new Map(remote[key].map((x) => [x._id, x]));
        for (const item of local[key]) {
          if (!item || !item._id) continue;
          const other = byId.get(item._id);
          if (!other || ts(item) > ts(other)) byId.set(item._id, item);
        }
        remote[key] = [...byId.values()];
      }
      this.db = remote;
      this._save({ skipCloudSync: true });
      this.saveSyncConfig({ rev: json.rev || 1, updated_at: json.updated_at || Date.now() });
      return await this.pushToCloud({ _retried: true });
    } catch (err) {
      this._emitSyncStatus({ status: 'error', message: err.message || '合并同步失败' });
      return { ok: false, error: err.message };
    }
  }

  async pushToCloud({ force = false, _retried = false } = {}) {
    this._emitSyncStatus({ status: 'syncing', message: '正在同步到云端...' });
    if (this.syncConfig.role !== 'user' && this.aiConfig) {
      this.db.ai_config = clone(this.aiConfig);
    }
    try {
      const res = await fetch(`${this._apiBase()}/api/state`, {
        method: 'PUT',
        credentials: 'include',
        headers: this._apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          expectedRev: force ? undefined : (this.syncConfig.rev || undefined),
          data: this.db
        })
      });
      const json = await res.json().catch(() => ({}));

      if (res.status === 409) {
        if (!_retried) return await this._mergeAndPush();
        this._emitSyncStatus({ status: 'conflict', message: '云端有新版本，请稍后重试同步' });
        return { ok: false, conflict: true, serverRev: json.currentRev };
      }
      if (res.status === 403) {
        // 普通口令写入被拒时绝不能再 pull 云端旧数据覆盖本地：
        // 否则刚入库的错题会被静默回滚，UI 却已经提示「已入库」。
        this._emitSyncStatus({
          status: 'error',
          message: json.error || '当前口令无权同步此修改，数据已保留在本机'
        });
        return { ok: false, forbidden: true, error: json.error };
      }
      if (res.status === 401) {
        this.syncEnabled = false;
        this._emitSyncStatus({ status: 'offline', message: '会话已过期，请重新解锁' });
        return { ok: false, unauthorized: true };
      }
      if (!res.ok) {
        throw new Error(json.error || `同步失败 (${res.status})`);
      }

      this.saveSyncConfig({ rev: json.rev, updated_at: json.updated_at });
      this._emitSyncStatus({
        status: 'synced',
        message: '已同步到云端',
        rev: json.rev,
        updated_at: json.updated_at
      });
      return { ok: true, rev: json.rev };
    } catch (err) {
      this._emitSyncStatus({ status: 'error', message: err.message || '云端同步失败' });
      return { ok: false, error: err.message };
    }
  }

  scheduleCloudSync() {
    clearTimeout(this._syncTimer);
    this._emitSyncStatus({ status: 'syncing', message: '待同步...' });
    this._syncTimer = setTimeout(() => {
      this.pushToCloud();
    }, 800);
  }

  // ==================== AI 与云端配置 ====================
  _persistAiConfig({ skipCloudSync = false } = {}) {
    localStorage.setItem(AI_CFG_KEY, JSON.stringify(this.aiConfig));
    if (this.syncConfig.role !== 'user') {
      this.db.ai_config = clone(this.aiConfig);
      this._save({ skipCloudSync });
    }
  }

  getAiConfig() {
    return {
      ...this.aiConfig,
      profiles: clone(this.aiConfig.profiles || [])
    };
  }

  saveAiConfig(cfg) {
    const next = {
      ...defaultAiConfig(),
      ...this.aiConfig,
      ...cfg,
      apiUrl: (cfg.apiUrl ?? this.aiConfig.apiUrl ?? '').trim().replace(/\/+$/, ''),
      apiKey: (cfg.apiKey ?? this.aiConfig.apiKey ?? '').trim(),
      visionModel: (cfg.visionModel ?? this.aiConfig.visionModel ?? '').trim(),
      textModel: (cfg.textModel ?? this.aiConfig.textModel ?? '').trim()
    };

    const profiles = clone(next.profiles || []);
    const profileName = (cfg.profileName || '').trim();
    if (next.mode === 'api' || cfg.apiUrl !== undefined || cfg.apiKey !== undefined || profileName) {
      let idx = profiles.findIndex((p) => p.id === next.activeProfileId);
      if (idx === -1) {
        const id = `prof_${Date.now().toString(36)}`;
        profiles.push({
          id,
          name: profileName || '默认模型',
          preset: next.preset || 'custom',
          apiUrl: next.apiUrl,
          apiKey: next.apiKey,
          visionModel: next.visionModel,
          textModel: next.textModel
        });
        next.activeProfileId = id;
      } else {
        profiles[idx] = {
          ...profiles[idx],
          name: profileName || profiles[idx].name || '默认模型',
          preset: next.preset ?? profiles[idx].preset,
          apiUrl: next.apiUrl,
          apiKey: next.apiKey,
          visionModel: next.visionModel,
          textModel: next.textModel
        };
      }
      next.profiles = profiles;
    }

    this.aiConfig = next;
    this._persistAiConfig({ skipCloudSync: this.syncConfig.role === 'user' });
    return this.getAiConfig();
  }

  addAiProfile(profile = {}) {
    const profiles = clone(this.aiConfig.profiles || []);
    const models = parseModelsList(profile.models);
    const firstModel = models[0] || '';
    const p = {
      id: `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`,
      name: (profile.name || `模型配置 ${profiles.length + 1}`).trim(),
      preset: profile.preset || 'dashscope',
      apiUrl: (profile.apiUrl || defaultAiConfig().apiUrl).trim().replace(/\/+$/, ''),
      apiKey: (profile.apiKey || '').trim(),
      models
    };
    profiles.push(p);
    this.aiConfig = {
      ...this.aiConfig,
      mode: 'api',
      profiles,
      activeProfileId: p.id,
      activeModel: firstModel,
      preset: p.preset,
      apiUrl: p.apiUrl,
      apiKey: p.apiKey,
      visionModel: firstModel,
      textModel: firstModel
    };
    this._persistAiConfig();
    return p;
  }

  updateAiProfile(id, profile = {}) {
    const profiles = clone(this.aiConfig.profiles || []);
    const idx = profiles.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    const models = profile.models !== undefined ? parseModelsList(profile.models) : profiles[idx].models;
    const updated = {
      ...profiles[idx],
      name: (profile.name ?? profiles[idx].name ?? '').trim() || profiles[idx].name,
      preset: profile.preset ?? profiles[idx].preset,
      apiUrl: (profile.apiUrl ?? profiles[idx].apiUrl ?? '').trim().replace(/\/+$/, ''),
      apiKey: (profile.apiKey ?? profiles[idx].apiKey ?? '').trim(),
      models
    };
    profiles[idx] = updated;
    const isActive = this.aiConfig.activeProfileId === id;
    const activeModel = isActive
      ? (models.includes(this.aiConfig.activeModel) ? this.aiConfig.activeModel : models[0] || '')
      : this.aiConfig.activeModel;
    this.aiConfig = {
      ...this.aiConfig,
      profiles,
      activeModel,
      ...(isActive
        ? {
            preset: updated.preset,
            apiUrl: updated.apiUrl,
            apiKey: updated.apiKey,
            visionModel: activeModel,
            textModel: activeModel
          }
        : {})
    };
    this._persistAiConfig();
    return updated;
  }

  selectAiModel(profileId, modelId = '') {
    const profiles = this.aiConfig.profiles || [];
    const target = profiles.find((p) => p.id === profileId);
    if (!target) return null;
    const chosen = modelId && target.models.includes(modelId) ? modelId : (target.models[0] || '');
    this.aiConfig = {
      ...this.aiConfig,
      mode: 'api',
      activeProfileId: target.id,
      activeModel: chosen,
      preset: target.preset,
      apiUrl: target.apiUrl,
      apiKey: target.apiKey,
      visionModel: chosen,
      textModel: chosen
    };
    this._persistAiConfig({ skipCloudSync: this.syncConfig.role === 'user' });
    return this.getAiConfig();
  }

  selectAiProfile(id) {
    return this.selectAiModel(id, '');
  }

  deleteAiProfile(id) {
    const profiles = (this.aiConfig.profiles || []).filter((p) => p.id !== id);
    const nextActive = profiles[0] || null;
    const firstModel = nextActive?.models?.[0] || '';
    this.aiConfig = {
      ...this.aiConfig,
      profiles,
      activeProfileId: nextActive ? nextActive.id : '',
      activeModel: firstModel,
      ...(nextActive
        ? {
            preset: nextActive.preset,
            apiUrl: nextActive.apiUrl,
            apiKey: nextActive.apiKey,
            visionModel: firstModel,
            textModel: firstModel
          }
        : {})
    };
    this._persistAiConfig();
    return this.getAiConfig();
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

  ensureScienceSubject() {
    const existing = this.db.subjects.find((s) => s._id === 'sub_science' || s.name === '科学');
    if (existing) return existing;
    const def = DEFAULT_SUBJECTS.find((s) => s._id === 'sub_science');
    const maxSort = this.db.subjects.reduce((m, s) => Math.max(m, s.sort || 0), 0);
    const subj = {
      _id: 'sub_science',
      name: '科学',
      sort: maxSort + 1,
      knowledge_points: def ? [...def.knowledge_points] : ['研究土壤', '固体和液体', '地球上的水体', '空气的性质', '材料的演变', '动物大家族', '物体的运动', '简单电路', '光与影', '研究磁铁', '像工程师那样'],
      error_reasons: def ? [...def.error_reasons] : ['科学概念混淆', '实验现象/结论记错', '审题遗漏关键词', '生活应用判断偏差']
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

  createAnalyzingPlaceholder({ childId, subjectId = 'auto' }) {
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
      stuck_tags: [],
      difficulty: '中等',
      ai_detected: subjectId === 'auto',
      question_md: '正在调用 AI 视觉大模型识别学科、知识点与题目内容，识别后原图即刻销毁...',
      wrong_note: '',
      analysis_md: '',
      variant_question_md: '',
      variant_answer_md: '',
      status: 'analyzing',
      review_count: 0,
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
      stuck_tags: Array.isArray(data.stuck_tags)
        ? data.stuck_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 3)
        : [],
      difficulty: data.difficulty || '中等',
      ai_detected: Boolean(data.ai_detected),
      question_md: data.question_md || '',
      wrong_note: data.wrong_note || '',
      analysis_md: data.analysis_md || '',
      variant_question_md: data.variant_question_md || '',
      variant_answer_md: data.variant_answer_md || '',
      standard_answers: Array.isArray(data.standard_answers)
        ? data.standard_answers
            .map((a, idx) => ({
              label: String(a?.label || `第 ${idx + 1} 问`).trim(),
              answer: String(a?.answer ?? '').trim(),
              unit: String(a?.unit || '').trim()
            }))
            .filter((a) => a.answer)
        : [],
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

  _todayKey(ts = Date.now()) {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  _recordDailyProgress(childId, { masteredDelta = 0, reviewedDelta = 0 }) {
    if (!childId) return;
    if (!this.db.daily_progress || typeof this.db.daily_progress !== 'object') {
      this.db.daily_progress = {};
    }
    if (!this.db.daily_progress[childId]) {
      this.db.daily_progress[childId] = {};
    }
    const key = this._todayKey();
    const entry = this.db.daily_progress[childId][key] || { mastered: 0, reviewed: 0 };
    entry.mastered = Math.max(0, (entry.mastered || 0) + masteredDelta);
    entry.reviewed = Math.max(0, (entry.reviewed || 0) + reviewedDelta);
    this.db.daily_progress[childId][key] = entry;
  }

  getChildProgressSummary(childId) {
    const allChild = (this.db.mistakes || []).filter((m) => m.child_id === childId);
    const masteredList = allChild.filter((m) => m.status === 'mastered');
    const totalMastered = masteredList.length;
    const stubbornMastered = masteredList.filter((m) => Number(m.review_count || 0) >= 2).length;

    const childDaily = (this.db.daily_progress && this.db.daily_progress[childId]) || {};
    const todayKey = this._todayKey();
    const todayEntry = childDaily[todayKey] || { mastered: 0, reviewed: 0 };

    // 计算连续学习天数（从今天起往回看；若今天未练但昨天有，也允许从昨天继续算，保证体验友好）
    let streakDays = 0;
    const now = new Date();
    const hasActivity = (k) => {
      const e = childDaily[k];
      return Boolean(e && ((e.mastered || 0) > 0 || (e.reviewed || 0) > 0));
    };
    const startOffset = hasActivity(todayKey) ? 0 : 1;
    for (let i = startOffset; i < 60; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = this._todayKey(d.getTime());
      if (hasActivity(key)) {
        streakDays += 1;
      } else {
        break;
      }
    }

    const last7Days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = this._todayKey(d.getTime());
      const e = childDaily[key] || { mastered: 0, reviewed: 0 };
      last7Days.push({
        key,
        label: i === 0 ? '今天' : `${d.getMonth() + 1}/${d.getDate()}`,
        mastered: e.mastered || 0,
        reviewed: e.reviewed || 0
      });
    }

    return {
      totalMastered,
      stubbornMastered,
      todayMastered: todayEntry.mastered || 0,
      todayReviewed: todayEntry.reviewed || 0,
      streakDays,
      last7Days
    };
  }

  updateMistake(id, patch) {
    const idx = this.db.mistakes.findIndex((m) => m._id === id);
    if (idx === -1) return null;
    const prev = this.db.mistakes[idx];
    const next = { ...prev, ...patch };
    if (prev.status !== 'mastered' && patch.status === 'mastered') {
      next.mastered_at = Date.now();
      this._recordDailyProgress(prev.child_id, { masteredDelta: 1 });
    }
    if (typeof patch.review_count === 'number' && patch.review_count > (prev.review_count || 0)) {
      this._recordDailyProgress(prev.child_id, { reviewedDelta: patch.review_count - (prev.review_count || 0) });
    }
    this.db.mistakes[idx] = next;
    if (patch.subject_id && patch.knowledge_point) {
      this.ensureKnowledgePoint(patch.subject_id, patch.knowledge_point);
    }
    this._save();
    return this.db.mistakes[idx];
  }

  async deleteMistake(id) {
    return this.deleteMistakes([id]);
  }

  async deleteMistakes(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
    if (idSet.size === 0) return { ok: true };
    this.db.mistakes = this.db.mistakes.filter((m) => !idSet.has(m._id));
    if (this.syncEnabled) {
      clearTimeout(this._syncTimer);
      this._save({ skipCloudSync: true });
      return await this.pushToCloud();
    }
    this._save();
    return { ok: true };
  }

  // ==================== AI 深度诊断报告 ====================
  getLatestAiReport(childId, subjectId = 'all') {
    const targetSubj = subjectId || 'all';
    return (this.db.ai_reports || [])
      .filter((r) => r.child_id === childId && (r.subject_id || 'all') === targetSubj)
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))[0] || null;
  }

  saveAiReport(report) {
    if (!Array.isArray(this.db.ai_reports)) this.db.ai_reports = [];
    const targetSubj = report.subject_id || 'all';
    const saved = {
      _id: `rep_${Date.now().toString(36)}`,
      created_at: Date.now(),
      ...report,
      subject_id: targetSubj
    };
    this.db.ai_reports = [
      saved,
      ...this.db.ai_reports.filter((r) => !(r.child_id === saved.child_id && (r.subject_id || 'all') === targetSubj))
    ];
    if (this.db.ai_reports.length > 30) {
      this.db.ai_reports = this.db.ai_reports.slice(0, 30);
    }
    this._save();
    return saved;
  }

  updateAiReportTaskDone(reportId, taskDone) {
    const idx = (this.db.ai_reports || []).findIndex((r) => r._id === reportId);
    if (idx === -1) return null;
    this.db.ai_reports[idx] = {
      ...this.db.ai_reports[idx],
      task_done: { ...(this.db.ai_reports[idx].task_done || {}), ...taskDone }
    };
    this._save();
    return this.db.ai_reports[idx];
  }

  // ==================== 组卷记录与批改回流 ====================
  getPapers(childId) {
    return (this.db.papers || [])
      .filter((p) => !childId || p.child_id === childId)
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }

  getPaperById(paperId) {
    return (this.db.papers || []).find((p) => p._id === paperId) || null;
  }

  addPaper({ child_id, title, mistake_ids = [], include_variants = false }) {
    if (!Array.isArray(this.db.papers)) this.db.papers = [];
    const paper = {
      _id: `pap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      child_id,
      title: (title || '错题巩固练习卷').trim(),
      mistake_ids: [...new Set(mistake_ids)].filter(Boolean),
      include_variants: Boolean(include_variants),
      status: 'pending',
      results: [],
      created_at: Date.now(),
      updated_at: Date.now(),
      graded_at: null
    };
    this.db.papers = [paper, ...this.db.papers].slice(0, 50);
    this._save();
    return paper;
  }

  gradePaper(paperId, results = []) {
    const idx = (this.db.papers || []).findIndex((p) => p._id === paperId);
    if (idx === -1) return null;
    const paper = this.db.papers[idx];
    let correctCount = 0;
    let masteredCount = 0;
    let wrongCount = 0;

    for (const r of results) {
      const m = this.getMistakeById(r.mistake_id);
      if (!m) continue;
      const nextReview = Number(m.review_count || 0) + 1;
      if (r.is_correct) {
        correctCount += 1;
        const nextStreak = Number(m.correct_streak || 0) + 1;
        const reachedMastery = nextStreak >= 2;
        if (reachedMastery) masteredCount += 1;
        this.updateMistake(m._id, {
          status: reachedMastery ? 'mastered' : 'pending',
          review_count: nextReview,
          correct_streak: nextStreak
        });
        if (!reachedMastery) {
          this._recordDailyProgress(paper.child_id, { reviewedDelta: 1 });
        }
      } else {
        wrongCount += 1;
        const notePatch = r.ai_comment ? { wrong_reason_note: r.ai_comment } : {};
        this.updateMistake(m._id, {
          status: 'pending',
          review_count: nextReview,
          correct_streak: 0,
          ...notePatch
        });
        this._recordDailyProgress(paper.child_id, { reviewedDelta: 1 });
      }
    }

    const updated = {
      ...paper,
      status: 'graded',
      graded_at: Date.now(),
      updated_at: Date.now(),
      results: clone(results)
    };
    this.db.papers[idx] = updated;
    this._save();
    return { paper: updated, correctCount, masteredCount, wrongCount };
  }

  deletePaper(paperId) {
    if (!Array.isArray(this.db.papers)) return;
    this.db.papers = this.db.papers.filter((p) => p._id !== paperId);
    this._save();
  }

  // ==================== 科学模拟练习历史（云端同步） ====================
  getScienceHistory(childId) {
    const cid = childId || '';
    return (this.db.science_history || [])
      .filter((r) => r && r.child_id === cid && r.deleted !== true)
      .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
  }

  addScienceHistory(entry = {}) {
    if (!Array.isArray(this.db.science_history)) this.db.science_history = [];
    const ts = Number(entry.ts || Date.now());
    const record = {
      _id: entry._id || `sh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      child_id: entry.child_id || '',
      ts,
      created_at: ts,
      updated_at: ts,
      grade: entry.grade,
      mode: entry.mode,
      title: entry.title,
      total: Number(entry.total || 0),
      correctCount: Number(entry.correctCount || 0),
      score: Number(entry.score || 0),
      wrongIds: Array.isArray(entry.wrongIds) ? [...entry.wrongIds] : []
    };
    this.db.science_history.unshift(record);
    const keepForChild = new Set(
      this.db.science_history
        .filter((r) => r && r.child_id === record.child_id)
        .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))
        .slice(0, 30)
    );
    this.db.science_history = this.db.science_history.filter(
      (r) => r && (r.child_id !== record.child_id || keepForChild.has(r))
    );
    this._save();
    return record;
  }

  clearScienceHistory(childId) {
    const cid = childId || '';
    if (!Array.isArray(this.db.science_history)) this.db.science_history = [];
    this.db.science_history = this.db.science_history.filter((r) => r && r.child_id !== cid);
    this._save();
  }
}

export const store = new MistakeStore();
