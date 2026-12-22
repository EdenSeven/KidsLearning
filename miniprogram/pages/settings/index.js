const store = require('../../utils/cloud-store.js');
const aiClient = require('../../utils/ai-client.js');
const fcClient = require('../../utils/fc-client.js');

const GRADE_OPTIONS = [
  '一年级',
  '二年级',
  '三年级',
  '四年级',
  '五年级',
  '六年级',
  '七年级',
  '八年级',
  '九年级'
];

const SEMESTER_OPTIONS = ['上册', '下册'];

const FALLBACK_PRESETS = [
  {
    key: 'dashscope',
    aliases: ['dashscope'],
    label: '通义千问',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-vl-max', 'qwen-plus', 'qwen-max'],
    note: '阿里云百炼 OpenAI 兼容接口，支持视觉识图与深度推理。'
  },
  {
    key: 'deepseek',
    aliases: ['deepseek'],
    label: 'DeepSeek',
    apiUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    note: '推理能力强；官方接口暂不支持直接识图。'
  },
  {
    key: 'ark',
    aliases: ['ark', 'doubao'],
    label: '火山豆包',
    apiUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-1-5-vision-pro-32k', 'doubao-1-5-pro-32k'],
    note: '火山方舟接口，需填写模型名或 Endpoint ID。'
  },
  {
    key: 'mimo',
    aliases: ['mimo', 'xiaomi'],
    label: '小米 MiMo',
    apiUrl: 'https://api.xiaomimimo.com/v1',
    models: ['mimo-v2.6-pro', 'mimo-v2.6-flash'],
    note: '小米 MiMo 开放平台接口，支持按量 Key 或 Token Plan URL。'
  },
  {
    key: 'hunyuan',
    aliases: ['hunyuan'],
    label: '腾讯混元',
    apiUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    models: ['hunyuan-vision', 'hunyuan-turbos-latest'],
    note: '腾讯云混元兼容接口，支持视觉识图与高速推理。'
  },
  {
    key: 'tokenhub',
    aliases: ['tokenhub', 'tencentmaas'],
    label: '腾讯 TokenHub',
    apiUrl: 'https://tokenhub.tencentmaas.com/v1',
    models: ['hy4-flash'],
    note: '腾讯云 MaaS 汇聚接口；hy4-flash 等推理模型会先输出思考链，已自动加大输出预算并支持截断重试。'
  },
  {
    key: 'custom',
    aliases: ['custom', 'openai'],
    label: 'OpenAI 兼容',
    apiUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o'],
    note: '支持标准 OpenAI Chat Completions 及第三方兼容中转站。'
  }
];

function buildPresetChips() {
  const raw = aiClient && aiClient.AI_PRESETS;
  return FALLBACK_PRESETS.map((fallback) => {
    let matched = null;
    let matchedKey = fallback.key;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (let i = 0; i < fallback.aliases.length; i += 1) {
        const alias = fallback.aliases[i];
        if (raw[alias]) {
          matched = raw[alias];
          matchedKey = alias;
          break;
        }
      }
    }
    return {
      key: matchedKey,
      label: fallback.label,
      fullLabel: (matched && matched.label) || fallback.label,
      apiUrl: (matched && matched.apiUrl) || fallback.apiUrl,
      models: Array.isArray(matched && matched.models) ? matched.models : fallback.models,
      note: (matched && matched.note) || fallback.note
    };
  });
}

function parseModelsText(text) {
  const parts = String(text || '')
    .split(/[\n,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

Page({
  data: {
    // 云端服务（阿里云 FC）
    fcBaseUrl: '',
    fcToken: '',
    fcServerAi: false,
    fcShowToken: false,
    fcConnected: false,
    fcRole: '',
    // 纯本地模式无权限概念，全部可配；已连接云端时仅管理员可改系统配置（与 Web 端 is-user-role 口径一致）
    canManage: true,
    fcStatus: '未连接 · 纯本地模式',
    fcStorage: '',
    fcAiConfigured: false,
    fcTesting: false,
    fcSaving: false,

    familyCode: '',
    familyCodeInput: '',

    children: [],
    currentChildId: '',
    showChildForm: false,
    gradeOptions: GRADE_OPTIONS,
    semesterOptions: SEMESTER_OPTIONS,
    childForm: {
      name: '',
      gradeIndex: 3,
      semesterIndex: 0
    },

    profiles: [],
    activeProfileId: '',
    activeModel: '',
    presetChips: [],
    presetNote: '',

    showProfileForm: false,
    editingProfileId: '',
    showApiKey: false,
    fetchingModels: false,
    testingConnection: false,
    savingProfile: false,
    profileForm: {
      preset: 'dashscope',
      name: '',
      apiUrl: '',
      apiKey: '',
      modelsText: ''
    }
  },

  onLoad() {
    this.setData({ presetChips: buildPresetChips() });
  },

  onShow() {
    this.loadAllSettings();
  },

  async loadAllSettings() {
    try {
      const [familyCode, children, currentChildId, aiConfig] = await Promise.all([
        store.getFamilyCode(),
        store.getChildren(),
        store.getCurrentChildId(),
        store.getAiConfig()
      ]);

      const childList = Array.isArray(children) ? children : [];
      const activeCid = currentChildId || (childList[0] ? childList[0]._id : '');
      const profiles = Array.isArray(aiConfig && aiConfig.profiles) ? aiConfig.profiles : [];

      const connected = fcClient.isConfigured();
      const role = fcClient.getRole();
      this.setData({
        familyCode: familyCode || '',
        familyCodeInput: familyCode || '',
        children: childList,
        currentChildId: activeCid,
        profiles,
        activeProfileId: (aiConfig && aiConfig.activeProfileId) || '',
        activeModel: (aiConfig && aiConfig.activeModel) || '',
        fcBaseUrl: fcClient.getBaseUrl(),
        fcToken: fcClient.getToken(),
        fcServerAi: fcClient.getServerAi(),
        fcConnected: connected,
        fcRole: role,
        canManage: !connected || role === 'admin',
        fcStatus: connected
          ? (role === 'admin' ? '已连接 · 管理员' : '已连接 · 普通成员')
          : '未连接 · 纯本地模式'
      });
    } catch (err) {
      console.error('load settings failed:', err);
      wx.showToast({ title: '加载设置失败', icon: 'none' });
    }
  },

  // ==================== Section 0: 云端服务（阿里云 FC） ====================
  onFcUrlInput(e) {
    this.setData({ fcBaseUrl: e.detail.value });
  },

  onFcTokenInput(e) {
    this.setData({ fcToken: e.detail.value });
  },

  toggleFcToken() {
    this.setData({ fcShowToken: !this.data.fcShowToken });
  },

  onToggleFcServerAi(e) {
    this.setData({ fcServerAi: Boolean(e.detail.value) });
  },

  async onTestFcConnection() {
    const baseUrl = String(this.data.fcBaseUrl || '').trim();
    const token = String(this.data.fcToken || '').trim();
    if (!baseUrl || !token) {
      wx.showToast({ title: '请先填写服务地址和家庭口令', icon: 'none' });
      return;
    }
    this.setData({ fcTesting: true });
    wx.showLoading({ title: '正在连接云端...' });
    try {
      const res = await fcClient.checkConnection({ baseUrl, token });
      wx.hideLoading();
      const roleText = res.role === 'admin' ? '管理员（可改系统配置）' : '普通成员（仅错题业务数据）';
      const storageText = res.storage === 'oss' ? 'OSS 私有存储（多端同步可用）' : '本地磁盘（FC 单实例，重启可能丢数据）';
      wx.showModal({
        title: '连接成功',
        content: `角色：${roleText}\n云端存储：${storageText}\n服务端托管大模型：${res.aiConfigured ? '已配置' : '未配置'}`,
        showCancel: false
      });
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: '连接失败',
        content: (err && err.message) || '请检查服务地址与家庭口令',
        showCancel: false
      });
    } finally {
      this.setData({ fcTesting: false });
    }
  },

  async onSaveFcConfig() {
    const baseUrl = String(this.data.fcBaseUrl || '').trim();
    const token = String(this.data.fcToken || '').trim();
    if (!baseUrl) {
      wx.showToast({ title: '请填写云端服务地址', icon: 'none' });
      return;
    }
    if (!token) {
      wx.showToast({ title: '请填写家庭口令', icon: 'none' });
      return;
    }
    this.setData({ fcSaving: true });
    wx.showLoading({ title: '正在保存并同步...' });
    try {
      const res = await fcClient.checkConnection({ baseUrl, token });
      fcClient.setBaseUrl(baseUrl);
      fcClient.setToken(token);
      fcClient.setRole(res.role);
      fcClient.setServerAi(this.data.fcServerAi);

      const app = getApp();
      if (app && app.globalData) {
        app.globalData.cloudReady = true;
        app.globalData.fcBaseUrl = fcClient.getBaseUrl();
        app.globalData.fcRole = res.role;
      }

      let pulled = false;
      try {
        pulled = await store.syncFromCloud(true);
      } catch (e) {}

      this.setData({
        fcConnected: true,
        fcRole: res.role,
        canManage: res.role === 'admin',
        fcStorage: res.storage,
        fcAiConfigured: res.aiConfigured,
        fcStatus: res.role === 'admin' ? '已连接 · 管理员' : '已连接 · 普通成员'
      });
      wx.hideLoading();
      wx.showToast({ title: pulled ? '已连接并同步' : '已保存（离线）', icon: 'success' });
      await this.loadAllSettings();
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: '保存失败',
        content: (err && err.message) || '无法连接云端服务，请检查配置',
        showCancel: false
      });
    } finally {
      this.setData({ fcSaving: false });
    }
  },

  async onSyncFcNow() {
    if (!fcClient.isConfigured()) {
      wx.showToast({ title: '请先保存云端服务配置', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '正在同步...' });
    try {
      await store.syncFromCloud(true);
      wx.hideLoading();
      wx.showToast({ title: '已拉取云端最新数据', icon: 'success' });
      await this.loadAllSettings();
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: '同步失败',
        content: (err && err.message) || '请检查网络与家庭口令',
        showCancel: false
      });
    }
  },

  onClearFcConfig() {
    wx.showModal({
      title: '断开云端服务',
      content: '将清除本机保存的服务地址与家庭口令，小程序回到纯本地模式（本机错题数据不会被删除）。',
      confirmColor: '#FF3B30',
      success: (res) => {
        if (!res.confirm) return;
        fcClient.disconnect();
        fcClient.setServerAi(false);
        try {
          const app = getApp();
          if (app && app.globalData) {
            app.globalData.cloudReady = false;
            app.globalData.fcBaseUrl = '';
            app.globalData.fcRole = '';
          }
        } catch (e) {}
        this.setData({
          fcBaseUrl: '',
          fcToken: '',
          fcServerAi: false,
          fcConnected: false,
          fcRole: '',
          canManage: true,
          fcStatus: '未连接 · 纯本地模式'
        });
        wx.showToast({ title: '已断开', icon: 'success' });
      }
    });
  },

  // ==================== Section 1: 家庭共享空间 ====================
  onCopyFamilyCode() {
    if (!this.data.familyCode) return;
    wx.setClipboardData({
      data: this.data.familyCode,
      success: () => {
        wx.showToast({ title: '家庭口令已复制', icon: 'success' });
      }
    });
  },

  onFamilyCodeInput(e) {
    this.setData({ familyCodeInput: e.detail.value });
  },

  async onSaveFamilyCode() {
    const code = String(this.data.familyCodeInput || '').trim();
    if (!code) {
      wx.showToast({ title: '请输入有效的家庭口令', icon: 'none' });
      return;
    }
    try {
      await store.setFamilyCode(code);
      const app = getApp();
      if (app && app.globalData) {
        app.globalData.familyCode = code;
      }
      wx.showToast({ title: '已切换家庭空间', icon: 'success' });
      await this.loadAllSettings();
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '切换失败', icon: 'none' });
    }
  },

  // ==================== Section 2: 孩子档案管理 ====================
  toggleChildForm() {
    this.setData({ showChildForm: !this.data.showChildForm });
  },

  onChildNameInput(e) {
    this.setData({ 'childForm.name': e.detail.value });
  },

  onGradeChange(e) {
    this.setData({ 'childForm.gradeIndex': Number(e.detail.value || 0) });
  },

  onSemesterChange(e) {
    this.setData({ 'childForm.semesterIndex': Number(e.detail.value || 0) });
  },

  async onAddChild() {
    const { name, gradeIndex, semesterIndex } = this.data.childForm;
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      wx.showToast({ title: '请输入孩子姓名或昵称', icon: 'none' });
      return;
    }

    try {
      const created = await store.addChild({
        name: cleanName,
        grade: GRADE_OPTIONS[gradeIndex] || '四年级',
        semester: SEMESTER_OPTIONS[semesterIndex] || '上册'
      });
      if (created && created._id) {
        await store.setCurrentChildId(created._id);
        const app = getApp();
        if (app && app.globalData) {
          app.globalData.currentChildId = created._id;
        }
      }
      this.setData({
        showChildForm: false,
        'childForm.name': ''
      });
      wx.showToast({ title: '已添加孩子档案', icon: 'success' });
      await this.loadAllSettings();
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '添加失败', icon: 'none' });
    }
  },

  async onSwitchChild(e) {
    const id = e.currentTarget.dataset.id;
    if (!id || id === this.data.currentChildId) return;
    try {
      await store.setCurrentChildId(id);
      const app = getApp();
      if (app && app.globalData) {
        app.globalData.currentChildId = id;
      }
      this.setData({ currentChildId: id });
      wx.showToast({ title: '已切换当前孩子', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: '切换失败', icon: 'none' });
    }
  },

  onDeleteChild(e) {
    const { id, name } = e.currentTarget.dataset;
    if (!id) return;
    wx.showModal({
      title: '删除孩子档案',
      content: `确定删除「${name || '该孩子'}」的档案吗？删除后相关错题将无法在当前列表查看。`,
      confirmColor: '#FF3B30',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await store.deleteChild(id);
          wx.showToast({ title: '已删除', icon: 'success' });
          await this.loadAllSettings();
        } catch (err) {
          wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
        }
      }
    });
  },

  // ==================== Section 3: 云端共享大模型配置 ====================
  async onSelectModel(e) {
    const { profileId, modelId } = e.currentTarget.dataset;
    if (!profileId || !modelId) return;
    try {
      await store.selectAiModel(profileId, modelId);
      this.setData({
        activeProfileId: profileId,
        activeModel: modelId
      });
      wx.showToast({ title: `已启用 ${modelId}`, icon: 'none' });
    } catch (err) {
      wx.showToast({ title: '切换模型失败', icon: 'none' });
    }
  },

  onOpenNewProfileForm() {
    const firstPreset = this.data.presetChips[0] || FALLBACK_PRESETS[0];
    this.setData({
      showProfileForm: true,
      editingProfileId: '',
      showApiKey: false,
      presetNote: firstPreset.note || '',
      profileForm: {
        preset: firstPreset.key,
        name: firstPreset.label,
        apiUrl: firstPreset.apiUrl,
        apiKey: '',
        modelsText: (firstPreset.models || []).join(', ')
      }
    });
  },

  onEditProfile(e) {
    const id = e.currentTarget.dataset.id;
    const target = this.data.profiles.find((p) => p.id === id);
    if (!target) return;
    const presetObj = this.data.presetChips.find((c) => c.key === target.preset);
    this.setData({
      showProfileForm: true,
      editingProfileId: target.id,
      showApiKey: false,
      presetNote: (presetObj && presetObj.note) || '',
      profileForm: {
        preset: target.preset || 'custom',
        name: target.name || '',
        apiUrl: target.apiUrl || '',
        apiKey: target.apiKey || '',
        modelsText: Array.isArray(target.models) ? target.models.join(', ') : ''
      }
    });
  },

  onCancelProfileForm() {
    this.setData({
      showProfileForm: false,
      editingProfileId: ''
    });
  },

  onDeleteProfile(e) {
    const { id, name } = e.currentTarget.dataset;
    if (!id) return;
    wx.showModal({
      title: '删除模型配置',
      content: `确定删除大模型配置「${name || '未命名配置'}」吗？`,
      confirmColor: '#FF3B30',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await store.deleteAiProfile(id);
          if (this.data.editingProfileId === id) {
            this.setData({ showProfileForm: false, editingProfileId: '' });
          }
          wx.showToast({ title: '已删除配置', icon: 'success' });
          await this.loadAllSettings();
        } catch (err) {
          wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
        }
      }
    });
  },

  onSelectPreset(e) {
    const key = e.currentTarget.dataset.key;
    const preset = this.data.presetChips.find((p) => p.key === key);
    if (!preset) return;
    this.setData({
      presetNote: preset.note || '',
      'profileForm.preset': preset.key,
      'profileForm.name': this.data.editingProfileId ? this.data.profileForm.name : preset.label,
      'profileForm.apiUrl': preset.apiUrl,
      'profileForm.modelsText': (preset.models || []).join(', ')
    });
  },

  onProfileFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    this.setData({ [`profileForm.${field}`]: e.detail.value });
  },

  toggleShowApiKey() {
    this.setData({ showApiKey: !this.data.showApiKey });
  },

  async onFetchModels() {
    if (this.data.fetchingModels) return;
    const { apiUrl, apiKey } = this.data.profileForm;
    if (!String(apiUrl || '').trim() || !String(apiKey || '').trim()) {
      wx.showToast({ title: '请先填写 API Base URL 和 API Key', icon: 'none' });
      return;
    }

    this.setData({ fetchingModels: true });
    wx.showLoading({ title: '正在拉取模型...' });
    try {
      const list = await aiClient.fetchProviderModels({
        apiUrl: apiUrl.trim(),
        apiKey: apiKey.trim()
      });
      const models = Array.isArray(list) ? list : [];
      if (models.length === 0) {
        throw new Error('接口未返回可用模型，请手动填写');
      }
      this.setData({ 'profileForm.modelsText': models.slice(0, 30).join(', ') });
      wx.showToast({ title: `已获取 ${models.length} 个模型`, icon: 'success' });
    } catch (err) {
      wx.showModal({
        title: '获取模型失败',
        content: (err && err.message) || '请检查 API 地址与 Key，或手动输入模型名。',
        showCancel: false
      });
    } finally {
      wx.hideLoading();
      this.setData({ fetchingModels: false });
    }
  },

  async onTestConnection() {
    if (this.data.testingConnection) return;
    const { apiUrl, apiKey, modelsText } = this.data.profileForm;
    const models = parseModelsText(modelsText);
    if (!String(apiUrl || '').trim() || !String(apiKey || '').trim() || models.length === 0) {
      wx.showToast({ title: '请先填全 URL、Key 和至少一个模型', icon: 'none' });
      return;
    }

    this.setData({ testingConnection: true });
    wx.showLoading({ title: '正在测试连通性...' });
    try {
      const res = await aiClient.testAiConnection({
        apiUrl: apiUrl.trim(),
        apiKey: apiKey.trim(),
        models,
        activeModel: models[0]
      });
      const latency = res && (res.latencyMs || res.ms);
      const msText = latency ? `（耗时 ${latency}ms）` : '';
      wx.showModal({
        title: '连通性测试成功',
        content: `模型 ${models[0]} 响应正常${msText}。`,
        showCancel: false
      });
    } catch (err) {
      wx.showModal({
        title: '连通性测试失败',
        content: (err && err.message) || '无法连接到模型接口，请检查配置与云函数部署。',
        showCancel: false
      });
    } finally {
      wx.hideLoading();
      this.setData({ testingConnection: false });
    }
  },

  async onSaveProfile() {
    if (this.data.savingProfile) return;
    const { preset, name, apiUrl, apiKey, modelsText } = this.data.profileForm;
    const cleanUrl = String(apiUrl || '').trim();
    const cleanKey = String(apiKey || '').trim();
    const models = parseModelsText(modelsText);

    if (!cleanUrl || !cleanKey) {
      wx.showToast({ title: '请填写 API Base URL 和 API Key', icon: 'none' });
      return;
    }
    if (models.length === 0) {
      wx.showToast({ title: '请至少填写一个模型名称', icon: 'none' });
      return;
    }

    this.setData({ savingProfile: true });
    try {
      const payload = {
        preset: preset || 'custom',
        name: String(name || '').trim() || '自定义模型配置',
        apiUrl: cleanUrl,
        apiKey: cleanKey,
        models
      };
      if (this.data.editingProfileId) {
        payload.id = this.data.editingProfileId;
      }
      await store.saveAiProfile(payload);
      this.setData({
        showProfileForm: false,
        editingProfileId: ''
      });
      wx.showToast({ title: '模型配置已保存', icon: 'success' });
      await this.loadAllSettings();
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '保存失败', icon: 'none' });
    } finally {
      this.setData({ savingProfile: false });
    }
  }
});
