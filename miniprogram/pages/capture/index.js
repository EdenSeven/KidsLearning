const cloudStore = require('../../utils/cloud-store');
const aiClient = require('../../utils/ai-client');

const DIFFICULTIES = ['基础', '中等', '拔高'];

function getId(item) {
  return (item && (item._id || item.id)) || '';
}

Page({
  data: {
    ready: false,
    needSetup: false,
    setupHint: '',

    currentChild: null,
    subjects: [],

    userHint: '',

    // AI model picker
    modelChoices: [], // [{ profileId, modelId, label }]
    modelLabels: [],
    modelIndex: 0,
    hasAiModel: false,

    // Image state
    imagePath: '',
    recognizing: false,
    elapsedSeconds: 0,
    statusText: '',

    // Editable review form
    showReview: false,
    formSubjectNames: [],
    formSubjectIndex: 0,
    difficulties: DIFFICULTIES,
    difficultyIndex: 1,
    form: {
      subject_id: '',
      knowledge_point: '',
      error_reason: '',
      difficulty: '中等',
      question_md: '',
      wrong_note: '',
      analysis_md: '',
      variant_question_md: '',
      variant_answer_md: ''
    },
    saving: false
  },

  _timer: null,

  onShow() {
    this.loadContext();
  },

  onUnload() {
    this.clearTimer();
  },

  clearTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  async loadContext() {
    try {
      const familyCode = await cloudStore.getFamilyCode();
      if (!familyCode) {
        this.setData({
          ready: true,
          needSetup: true,
          setupHint: '请先在「错题本」加入家庭空间并添加孩子档案。'
        });
        return;
      }

      const [subjects, children, savedChildId, aiConfig] = await Promise.all([
        cloudStore.getSubjects(),
        cloudStore.getChildren(),
        cloudStore.getCurrentChildId(),
        cloudStore.getAiConfig()
      ]);

      const safeChildren = Array.isArray(children) ? children : [];
      if (safeChildren.length === 0) {
        this.setData({
          ready: true,
          needSetup: true,
          setupHint: '请先在「错题本」添加第一位孩子档案，再开始拍错题。'
        });
        return;
      }

      const currentChild =
        safeChildren.find((c) => getId(c) === savedChildId) || safeChildren[0];
      const safeSubjects = Array.isArray(subjects) ? subjects : [];
      const formSubjectNames = safeSubjects.map((s) => s.name);

      // Build flattened AI model choices from aiConfig
      const profiles = (aiConfig && Array.isArray(aiConfig.profiles)) ? aiConfig.profiles : [];
      const modelChoices = [];
      profiles.forEach((p) => {
        const pid = getId(p);
        const models = Array.isArray(p.models) ? p.models : [];
        models.forEach((m) => {
          if (!m) return;
          modelChoices.push({
            profileId: pid,
            modelId: m,
            label: `${p.name || '模型配置'} · ${m}`
          });
        });
      });

      const activeProfileId = (aiConfig && aiConfig.activeProfileId) || '';
      const activeModelId = (aiConfig && (aiConfig.activeModelId || aiConfig.activeModel)) || '';
      let modelIndex = modelChoices.findIndex(
        (c) => c.profileId === activeProfileId && c.modelId === activeModelId
      );
      if (modelIndex < 0) modelIndex = 0;

      const defaultSubjectId = this.data.form.subject_id || (safeSubjects[0] ? getId(safeSubjects[0]) : '');

      this.setData({
        ready: true,
        needSetup: false,
        currentChild,
        subjects: safeSubjects,
        formSubjectNames,
        modelChoices,
        modelLabels: modelChoices.map((c) => c.label),
        modelIndex,
        hasAiModel: modelChoices.length > 0,
        'form.subject_id': defaultSubjectId
      });
    } catch (err) {
      console.error('[capture] loadContext error:', err);
      this.setData({ ready: true });
      wx.showToast({ title: '初始化失败，请重试', icon: 'none' });
    }
  },

  onGoMistakes() {
    wx.switchTab({ url: '/pages/mistakes/index' });
  },

  onGoSettings() {
    wx.navigateTo({ url: '/pages/settings/index' });
  },

  onChooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        if (file && file.tempFilePath) {
          this.setData({ imagePath: file.tempFilePath });
        }
      },
      fail: (err) => {
        if (err && err.errMsg && err.errMsg.includes('cancel')) return;
        wx.showToast({ title: '选择图片失败', icon: 'none' });
      }
    });
  },

  onPreviewImage() {
    if (!this.data.imagePath) return;
    wx.previewImage({ urls: [this.data.imagePath] });
  },

  onClearImage() {
    this.setData({ imagePath: '' });
  },

  onUserHintInput(e) {
    this.setData({ userHint: e.detail.value });
  },

  async onModelPickerChange(e) {
    const idx = Number(e.detail.value) || 0;
    const choice = this.data.modelChoices[idx];
    if (!choice) return;
    this.setData({ modelIndex: idx });
    try {
      await cloudStore.selectAiModel(choice.profileId, choice.modelId);
    } catch (err) {
      console.error('[capture] selectAiModel error:', err);
    }
  },

  async onRecognize() {
    if (!this.data.imagePath) {
      wx.showToast({ title: '请先拍照或选择错题图片', icon: 'none' });
      return;
    }
    if (this.data.recognizing) return;

    const { subjects, currentChild, userHint, imagePath, modelChoices, modelIndex } = this.data;
    const activeChoice = modelChoices[modelIndex];
    const modelLabel = activeChoice ? activeChoice.modelId : 'AI 模型';

    let imageBase64 = '';
    try {
      const fs = wx.getFileSystemManager();
      imageBase64 = fs.readFileSync(imagePath, 'base64');
    } catch (err) {
      console.error('[capture] readFileSync error:', err);
      wx.showToast({ title: '读取图片失败，请重选', icon: 'none' });
      return;
    }

    this.setData({
      recognizing: true,
      elapsedSeconds: 0,
      statusText: `正在调用 ${modelLabel} 识别题目与解析... 已耗时 0s`
    });
    this.clearTimer();
    this._timer = setInterval(() => {
      const next = this.data.elapsedSeconds + 1;
      this.setData({
        elapsedSeconds: next,
        statusText: `正在调用 ${modelLabel} 识别题目与解析... 已耗时 ${next}s`
      });
    }, 1000);

    try {
      const result = await aiClient.recognizeMistakeImage({
        imageBase64,
        grade: (currentChild && (currentChild.grade || currentChild.current_grade)) || '',
        semester: (currentChild && (currentChild.semester || currentChild.current_semester)) || '',
        userHint: String(userHint || '').trim()
      });

      // Match subject purely from AI recognition result
      let matchedIndex = 0;
      if (result && (result.subject_id || result.subject_name || result.subject)) {
        const target = result.subject_id || result.subject_name || result.subject;
        const idx = subjects.findIndex(
          (s) => getId(s) === target || s.name === target || (typeof target === 'string' && target.includes(s.name))
        );
        if (idx >= 0) matchedIndex = idx;
      }

      const matchedSubject = subjects[matchedIndex];
      const diff = (result && result.difficulty) || '中等';
      const diffIdx = Math.max(0, DIFFICULTIES.indexOf(diff));

      this.setData({
        showReview: true,
        formSubjectIndex: matchedIndex,
        difficultyIndex: diffIdx,
        form: {
          subject_id: matchedSubject ? getId(matchedSubject) : '',
          knowledge_point: (result && result.knowledge_point) || '',
          error_reason: (result && result.error_reason) || '',
          difficulty: DIFFICULTIES[diffIdx],
          question_md: (result && result.question_md) || '',
          wrong_note: (result && result.wrong_note) || '',
          analysis_md: (result && result.analysis_md) || '',
          variant_question_md: (result && result.variant_question_md) || '',
          variant_answer_md: (result && result.variant_answer_md) || ''
        }
      });
      wx.showToast({ title: '识别完成，可核对保存', icon: 'success' });
    } catch (err) {
      console.error('[capture] recognize error:', err);
      wx.showModal({
        title: 'AI 识别未成功',
        content: (err && err.message) || '请检查「家庭与设置」中的 AI 模型配置及 API Key。',
        confirmText: '去检查配置',
        cancelText: '手动录入',
        success: (r) => {
          if (r.confirm) {
            this.onGoSettings();
          } else {
            this.setData({ showReview: true });
          }
        }
      });
    } finally {
      this.clearTimer();
      this.setData({ recognizing: false, statusText: '' });
    }
  },

  onOpenManualReview() {
    this.setData({ showReview: true });
  },

  // --- Review form editing ---
  onFormSubjectChange(e) {
    const idx = Number(e.detail.value) || 0;
    const subj = this.data.subjects[idx];
    this.setData({
      formSubjectIndex: idx,
      'form.subject_id': subj ? getId(subj) : ''
    });
  },

  onDifficultyChange(e) {
    const idx = Number(e.detail.value) || 0;
    this.setData({
      difficultyIndex: idx,
      'form.difficulty': DIFFICULTIES[idx]
    });
  },

  onFormInput(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    this.setData({ [`form.${field}`]: e.detail.value });
  },

  async onSaveMistake() {
    if (this.data.saving) return;
    const { form, currentChild, subjects, formSubjectIndex } = this.data;
    if (!String(form.question_md || '').trim()) {
      wx.showToast({ title: '请填写原题内容', icon: 'none' });
      return;
    }

    const subj = subjects[formSubjectIndex] || subjects[0];
    const subjectId = form.subject_id || (subj ? getId(subj) : '');

    this.setData({ saving: true });
    try {
      await cloudStore.addMistake({
        child_id: getId(currentChild),
        subject_id: subjectId,
        knowledge_point: String(form.knowledge_point || '').trim() || '综合知识点',
        error_reason: String(form.error_reason || '').trim() || '审题不细致',
        difficulty: form.difficulty || '中等',
        question_md: String(form.question_md || '').trim(),
        wrong_note: String(form.wrong_note || '').trim(),
        analysis_md: String(form.analysis_md || '').trim(),
        variant_question_md: String(form.variant_question_md || '').trim(),
        variant_answer_md: String(form.variant_answer_md || '').trim(),
        status: 'pending',
        review_count: 0
      });

      wx.showToast({ title: '已保存到错题本', icon: 'success' });
      this.setData({
        imagePath: '',
        userHint: '',
        showReview: false,
        form: {
          subject_id: subjectId,
          knowledge_point: '',
          error_reason: '',
          difficulty: '中等',
          question_md: '',
          wrong_note: '',
          analysis_md: '',
          variant_question_md: '',
          variant_answer_md: ''
        }
      });
      setTimeout(() => {
        wx.switchTab({ url: '/pages/mistakes/index' });
      }, 600);
    } catch (err) {
      console.error('[capture] addMistake error:', err);
      wx.showToast({ title: (err && err.message) || '保存失败', icon: 'none' });
    } finally {
      this.setData({ saving: false });
    }
  }
});
