const cloudStore = require('../../utils/cloud-store');
const aiClient = require('../../utils/ai-client');

const DIFFICULTIES = ['基础', '中等', '拔高'];
const STAGES = ['pick', 'crop', 'review'];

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

    // AI model picker
    modelChoices: [], // [{ profileId, modelId, label }]
    modelLabels: [],
    modelIndex: 0,
    hasAiModel: false,

    // Image & crop state
    imagePath: '',
    cropReady: false,
    cropBoxPx: { left: 0, top: 0, width: 0, height: 0 },
    recognizing: false,
    elapsedSeconds: 0,
    statusModel: '',

    // 分步流程（与 Web 端 pick -> crop -> review 口径一致），每步只渲染一块内容
    stage: 'pick',
    stageIdx: 0,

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
    aiFixPrompt: '',
    refining: false,
    saving: false
  },

  _timer: null,
  _cropNorm: { x: 0.05, y: 0.08, w: 0.9, h: 0.84 },
  _imgLayout: null,
  _touchStart: null,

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

  /** 切换分步阶段，同时维护 stepper 的 is-active / is-done 状态 */
  _setStage(stage) {
    if (!STAGES.includes(stage)) return;
    this.setData({ stage, stageIdx: STAGES.indexOf(stage), showReview: stage === 'review' });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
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

  _syncCropBoxPx() {
    const layout = this._imgLayout;
    if (!layout) return;
    const n = this._cropNorm;
    this.setData({
      cropReady: true,
      cropBoxPx: {
        left: Math.round(layout.left + n.x * layout.width),
        top: Math.round(layout.top + n.y * layout.height),
        width: Math.max(24, Math.round(n.w * layout.width)),
        height: Math.max(24, Math.round(n.h * layout.height))
      }
    });
  },

  onImageLoad(e) {
    const natW = Number(e.detail && e.detail.width) || 0;
    const natH = Number(e.detail && e.detail.height) || 0;
    if (!natW || !natH) return;
    wx.createSelectorQuery().in(this).select('#mp-crop-stage').boundingClientRect((rect) => {
      if (!rect || !rect.width || !rect.height) return;
      const scale = Math.min(rect.width / natW, rect.height / natH);
      const dispW = natW * scale;
      const dispH = natH * scale;
      this._imgLayout = {
        left: (rect.width - dispW) / 2,
        top: (rect.height - dispH) / 2,
        width: dispW,
        height: dispH,
        natW,
        natH
      };
      this._syncCropBoxPx();
    }).exec();
  },

  onCropTouchStart(e) {
    const touch = e.touches && e.touches[0];
    if (!touch || !this._imgLayout) return;
    const mode = (e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.mode) || 'move';
    this._touchStart = {
      x: touch.clientX,
      y: touch.clientY,
      mode,
      norm: { ...this._cropNorm }
    };
  },

  onCropTouchMove(e) {
    const touch = e.touches && e.touches[0];
    const start = this._touchStart;
    const layout = this._imgLayout;
    if (!touch || !start || !layout) return;

    const dx = (touch.clientX - start.x) / layout.width;
    const dy = (touch.clientY - start.y) / layout.height;
    const minW = 0.12;
    const minH = 0.10;
    let { x, y, w, h } = start.norm;

    if (start.mode === 'move') {
      x = Math.max(0, Math.min(1 - w, x + dx));
      y = Math.max(0, Math.min(1 - h, y + dy));
    } else {
      let x2 = x + w;
      let y2 = y + h;
      if (start.mode.includes('w')) {
        x = Math.max(0, Math.min(x2 - minW, x + dx));
      }
      if (start.mode.includes('e')) {
        x2 = Math.min(1, Math.max(x + minW, x2 + dx));
      }
      if (start.mode.includes('n')) {
        y = Math.max(0, Math.min(y2 - minH, y + dy));
      }
      if (start.mode.includes('s')) {
        y2 = Math.min(1, Math.max(y + minH, y2 + dy));
      }
      w = x2 - x;
      h = y2 - y;
    }

    this._cropNorm = { x, y, w, h };
    this._syncCropBoxPx();
  },

  onCropTouchEnd() {
    this._touchStart = null;
  },

  onSelectFullImage() {
    this._cropNorm = { x: 0, y: 0, w: 1, h: 1 };
    this._syncCropBoxPx();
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
          this._cropNorm = { x: 0.05, y: 0.08, w: 0.9, h: 0.84 };
          this._imgLayout = null;
          this.setData({ imagePath: file.tempFilePath, cropReady: false });
          this._setStage('crop');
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
    this._imgLayout = null;
    this.setData({ imagePath: '', cropReady: false });
    this._setStage('pick');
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

  async _prepareCroppedBase64(imagePath) {
    const layout = this._imgLayout;
    const norm = this._cropNorm || { x: 0, y: 0, w: 1, h: 1 };
    if (layout && layout.natW && layout.natH && typeof wx.createOffscreenCanvas === 'function') {
      try {
        const sx = Math.max(0, Math.round(norm.x * layout.natW));
        const sy = Math.max(0, Math.round(norm.y * layout.natH));
        const sw = Math.max(10, Math.min(layout.natW - sx, Math.round(norm.w * layout.natW)));
        const sh = Math.max(10, Math.min(layout.natH - sy, Math.round(norm.h * layout.natH)));
        const maxEdge = 1200;
        const scale = Math.min(1, maxEdge / Math.max(sw, sh));
        const outW = Math.max(1, Math.round(sw * scale));
        const outH = Math.max(1, Math.round(sh * scale));

        const canvas = wx.createOffscreenCanvas({ type: '2d', width: outW, height: outH });
        const ctx = canvas.getContext('2d');
        const img = canvas.createImage();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = imagePath;
        });
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        if (dataUrl && dataUrl.includes(',')) {
          return dataUrl.split(',')[1];
        }
      } catch (e) {
        console.warn('[capture] offscreen crop fallback:', e);
      }
    }

    const fs = wx.getFileSystemManager();
    return fs.readFileSync(imagePath, 'base64');
  },

  async onRecognize() {
    if (!this.data.imagePath) {
      wx.showToast({ title: '请先拍照或选择错题图片', icon: 'none' });
      return;
    }
    if (this.data.recognizing) return;

    const { subjects, currentChild, imagePath, modelChoices, modelIndex } = this.data;
    const activeChoice = modelChoices[modelIndex];
    const modelLabel = activeChoice ? activeChoice.modelId : 'AI 模型';

    this.setData({
      recognizing: true,
      elapsedSeconds: 0,
      statusModel: modelLabel
    });
    this.clearTimer();
    this._timer = setInterval(() => {
      const next = this.data.elapsedSeconds + 1;
      this.setData({ elapsedSeconds: next });
    }, 1000);

    try {
      const imageBase64 = await this._prepareCroppedBase64(imagePath);
      const result = await aiClient.recognizeMistakeImage({
        imageBase64,
        grade: (currentChild && (currentChild.grade || currentChild.current_grade)) || '',
        semester: (currentChild && (currentChild.semester || currentChild.current_semester)) || ''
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
        stage: 'review',
        stageIdx: 2,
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
      wx.pageScrollTo({ scrollTop: 0, duration: 200 });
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
            this._setStage('review');
          }
        }
      });
    } finally {
      this.clearTimer();
      this.setData({ recognizing: false });
    }
  },

  onOpenManualReview() {
    this._setStage('review');
  },

  /** 步骤条：只允许回退到已完成的阶段，避免跳过识别直接进核对 */
  onStepTap(e) {
    const target = e.currentTarget.dataset.stage;
    const idx = STAGES.indexOf(target);
    if (idx < 0 || idx > this.data.stageIdx) return;
    if (this.data.recognizing) return;
    if (idx === this.data.stageIdx) return;
    // 手动录入（无原图）时不允许回到空框选页，直接退回选图
    if (target === 'crop' && !this.data.imagePath) {
      this._setStage('pick');
      return;
    }
    this._setStage(target);
  },

  /** 核对页返回框选（保留已填写的表单内容） */
  onBackToCrop() {
    if (this.data.recognizing) return;
    this._setStage('crop');
  },

  /** 核对页放弃本次录入，回到选图 */
  onBackToPick() {
    if (this.data.recognizing) return;
    this._imgLayout = null;
    this.setData({ imagePath: '', cropReady: false, aiFixPrompt: '' });
    this._setStage('pick');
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

  onAiFixInput(e) {
    this.setData({ aiFixPrompt: e.detail.value });
  },

  async onAiFix() {
    if (this.data.refining) return;
    const instruction = String(this.data.aiFixPrompt || '').trim();
    if (!instruction) {
      wx.showToast({ title: '请先输入纠错要求', icon: 'none' });
      return;
    }
    const { form, currentChild, subjects, imagePath } = this.data;
    this.setData({ refining: true });
    try {
      let imageBase64 = '';
      if (imagePath) {
        imageBase64 = await this._prepareCroppedBase64(imagePath).catch(() => '');
      }
      const updated = await aiClient.refineMistakeWithAi({
        currentMistake: form,
        instruction,
        imageBase64,
        grade: (currentChild && (currentChild.grade || currentChild.current_grade)) || '',
        semester: (currentChild && (currentChild.semester || currentChild.current_semester)) || ''
      });
      const subjIdx = Math.max(0, subjects.findIndex((s) => getId(s) === updated.subject_id));
      const diffIdx = Math.max(0, DIFFICULTIES.indexOf(updated.difficulty || '中等'));
      this.setData({
        formSubjectIndex: subjIdx,
        difficultyIndex: diffIdx,
        aiFixPrompt: '',
        form: {
          subject_id: updated.subject_id,
          knowledge_point: updated.knowledge_point,
          error_reason: updated.error_reason,
          difficulty: DIFFICULTIES[diffIdx],
          question_md: updated.question_md,
          wrong_note: updated.wrong_note,
          analysis_md: updated.analysis_md,
          variant_question_md: updated.variant_question_md,
          variant_answer_md: updated.variant_answer_md
        }
      });
      wx.showToast({ title: '已按要求修正，请核对', icon: 'success' });
    } catch (err) {
      console.error('[capture] onAiFix error:', err);
      wx.showToast({ title: (err && err.message) || 'AI 纠错失败', icon: 'none' });
    } finally {
      this.setData({ refining: false });
    }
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
        stage: 'pick',
        stageIdx: 0,
        showReview: false,
        aiFixPrompt: '',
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
