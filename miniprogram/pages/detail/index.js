const cloudStore = require('../../utils/cloud-store');
const aiClient = require('../../utils/ai-client');
const canvasPrint = require('../../utils/canvas-print');
const richText = require('../../utils/rich-text');

function getId(item) {
  return (item && (item._id || item.id)) || '';
}

function resolveTempPath(res) {
  if (typeof res === 'string') return res;
  if (res && res.tempFilePath) return res.tempFilePath;
  return '';
}

const TUTOR_CHIPS = [
  { mode: 'simple', label: '换种通俗讲法' },
  { mode: 'key_point', label: '讲清关键易错点' },
  { mode: 'step_by_step', label: '分步引导' }
];

function formatStandardAnswers(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  return list
    .map((item) => {
      const ans = String((item && item.answer) || '').trim();
      if (!ans) return '';
      const unit = String((item && item.unit) || '').trim();
      const label = String((item && item.label) || '').trim();
      const val = unit && !ans.endsWith(unit) ? `${ans} ${unit}` : ans;
      return label && list.length > 1 ? `${label}: ${val}` : val;
    })
    .filter(Boolean)
    .join('; ');
}

function parseStandardAnswers(raw) {
  const str = String(raw || '').trim();
  if (!str) return [];
  return str
    .split(/[;；\n]+/)
    .map((seg, idx) => {
      const s = seg.trim();
      if (!s) return null;
      const colonIdx = s.search(/[:：]/);
      if (colonIdx > 0 && colonIdx < 16) {
        return {
          label: s.slice(0, colonIdx).trim(),
          answer: s.slice(colonIdx + 1).trim(),
          unit: ''
        };
      }
      return { label: `第 ${idx + 1} 问`, answer: s, unit: '' };
    })
    .filter((item) => item && item.answer);
}

Page({
  data: {
    loading: true,
    mistakeId: '',
    mistake: null,
    subjectName: '未分类',
    children: [],
    childLabels: [],
    childName: '',

    activeTab: 'origin', // 'origin' | 'variant' | 'tutor'
    showVariantAnswer: false,
    generatingVariant: false,
    variantModeLabel: '',

    tutorChips: TUTOR_CHIPS,
    tutorInput: '',
    tutorLoading: false,
    tutorMessages: [],

    exportingSticker: false,
    stickerImagePath: '',

    showEditModal: false,
    editChildIndex: 0,
    editForm: {
      child_id: '',
      knowledge_point: '',
      error_reason: '',
      wrong_note: '',
      question_md: '',
      analysis_md: '',
      standard_answers_text: ''
    },

    showReanalyzeModal: false,
    reanalyzeInstruction: '',
    reanalyzeSyncVariant: false,
    reanalyzeLoading: false,
    reanalyzeStageText: '',
    reanalyzeElapsedSec: 0,
    reanalyzeProgressPct: 0,
    reanalyzePreview: null,
    reanalyzeSource: null,

    // 纠错模型切换（与 capture 页同一份云端配置口径）
    modelChoices: [], // [{ profileId, modelId, label }]
    modelLabels: [],
    modelIndex: 0,
    hasAiModel: false
  },

  onUnload() {
    this.stopReanalyzeProgress();
  },

  onLoad(options) {
    const id = decodeURIComponent((options && options.id) || '');
    if (!id) {
      wx.showToast({ title: '缺少错题编号', icon: 'none' });
      this.setData({ loading: false });
      return;
    }
    this.setData({ mistakeId: id });
    this.loadDetail(id);
    this._loadModelChoices();
  },

  async _loadModelChoices() {
    try {
      const cfg = await cloudStore.getAiConfig();
      const profiles = (cfg && Array.isArray(cfg.profiles)) ? cfg.profiles : [];
      const choices = [];
      profiles.forEach((p) => {
        const pid = getId(p);
        const models = Array.isArray(p.models) ? p.models : [];
        models.forEach((m) => {
          if (m) choices.push({ profileId: pid, modelId: m, label: `${p.name || '模型配置'} · ${m}` });
        });
      });
      const activeProfileId = (cfg && cfg.activeProfileId) || '';
      const activeModelId = (cfg && (cfg.activeModelId || cfg.activeModel)) || '';
      let idx = choices.findIndex((c) => c.profileId === activeProfileId && c.modelId === activeModelId);
      if (idx < 0) idx = 0;
      this.setData({
        modelChoices: choices,
        modelLabels: choices.map((c) => c.label),
        modelIndex: idx,
        hasAiModel: choices.length > 0
      });
    } catch (err) {
      console.error('[detail] load model choices error:', err);
    }
  },

  async onModelPickerChange(e) {
    const idx = Number(e.detail.value) || 0;
    const choice = this.data.modelChoices[idx];
    if (!choice) return;
    this.setData({ modelIndex: idx });
    try {
      await cloudStore.selectAiModel(choice.profileId, choice.modelId);
    } catch (err) {
      wx.showToast({ title: '切换模型失败', icon: 'none' });
    }
  },

  async loadDetail(id) {
    this.setData({ loading: true });
    try {
      const [mistake, subjects, children] = await Promise.all([
        cloudStore.getMistakeById(id),
        cloudStore.getSubjects(),
        cloudStore.getChildren()
      ]);

      if (!mistake) {
        this.setData({ loading: false, mistake: null });
        return;
      }

      const sid = mistake.subject_id || mistake.subjectId || '';
      const subj = (Array.isArray(subjects) ? subjects : []).find((s) => getId(s) === sid);
      const subjectName = (subj && subj.name) || mistake.subject_name || '未分类';

      const safeChildren = Array.isArray(children) ? children : [];
      const childLabels = safeChildren.map((c) => {
        const grade = c.grade || c.current_grade || '';
        const semester = c.semester || c.current_semester || '';
        return `${c.name}${grade ? ` · ${grade}${semester}` : ''}`;
      });
      const matchedChild = safeChildren.find((c) => getId(c) === mistake.child_id);
      const childName = (matchedChild && matchedChild.name) || '';

      this.setData({
        loading: false,
        mistake: {
          ...mistake,
          review_count: Number(mistake.review_count || 0),
          questionHtml: richText.toRichHtml(mistake.question_md || '暂无原题内容'),
          analysisHtml: richText.toRichHtml(mistake.analysis_md || '暂无解析'),
          variantQuestionHtml: richText.toRichHtml(mistake.variant_question_md || ''),
          variantAnswerHtml: richText.toRichHtml(mistake.variant_answer_md || '')
        },
        subjectName,
        children: safeChildren,
        childLabels,
        childName
      });
    } catch (err) {
      console.error('[detail] loadDetail error:', err);
      this.setData({ loading: false });
      wx.showToast({ title: '加载错题失败', icon: 'none' });
    }
  },

  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab && tab !== this.data.activeTab) {
      this.setData({ activeTab: tab });
    }
  },

  // --- Core study actions ---
  async onReviewPlus() {
    const { mistake, mistakeId } = this.data;
    if (!mistake) return;
    const nextCount = Number(mistake.review_count || 0) + 1;
    try {
      const updated = await cloudStore.updateMistake(mistakeId, { review_count: nextCount });
      this.setData({
        mistake: {
          ...mistake,
          ...(updated || {}),
          review_count: nextCount
        }
      });

      const childId = mistake.child_id || (await cloudStore.getCurrentChildId());
      let todayReviewed = 1;
      try {
        const summary = await cloudStore.getChildProgressSummary(childId);
        if (summary && typeof summary.todayReviewed === 'number') {
          todayReviewed = Math.max(1, summary.todayReviewed);
        }
      } catch (e) {
        // ignore summary fallback
      }
      wx.showToast({
        title: `练过 +1！今日已练习 ${todayReviewed} 次`,
        icon: 'none',
        duration: 2200
      });
    } catch (err) {
      console.error('[detail] review +1 error:', err);
      wx.showToast({ title: '记录失败，请重试', icon: 'none' });
    }
  },

  async onToggleMastered() {
    const { mistake, mistakeId } = this.data;
    if (!mistake) return;
    const willMaster = mistake.status !== 'mastered';
    const nextStatus = willMaster ? 'mastered' : 'pending';

    try {
      const updated = await cloudStore.updateMistake(mistakeId, { status: nextStatus });
      this.setData({
        mistake: {
          ...mistake,
          ...(updated || {}),
          status: nextStatus
        }
      });

      if (willMaster) {
        const childId = mistake.child_id || (await cloudStore.getCurrentChildId());
        let totalMastered = 1;
        try {
          const summary = await cloudStore.getChildProgressSummary(childId);
          if (summary && typeof summary.totalMastered === 'number') {
            totalMastered = Math.max(1, summary.totalMastered);
          }
        } catch (e) {
          // ignore
        }
        wx.showToast({
          title: `太棒了！累计已攻克 ${totalMastered} 道难题`,
          icon: 'none',
          duration: 2400
        });
      } else {
        wx.showToast({ title: '已移回待攻克', icon: 'none' });
      }
    } catch (err) {
      console.error('[detail] toggle status error:', err);
      wx.showToast({ title: '更新状态失败', icon: 'none' });
    }
  },

  onDeleteMistake() {
    const { mistakeId } = this.data;
    if (!mistakeId) return;
    wx.showModal({
      title: '删除错题',
      content: '删除后无法恢复，确定要删除这道错题吗？',
      confirmColor: '#FF3B30',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await cloudStore.deleteMistake(mistakeId);
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => {
            wx.navigateBack();
          }, 500);
        } catch (err) {
          console.error('[detail] delete error:', err);
          wx.showToast({ title: '删除失败', icon: 'none' });
        }
      }
    });
  },

  // --- Variant tab ---
  onToggleVariantAnswer() {
    this.setData({ showVariantAnswer: !this.data.showVariantAnswer });
  },

  async onGenerateVariant(e) {
    const mode = e.currentTarget.dataset.mode || 'same';
    const labelMap = { easy: '基础题', same: '同难度新题', hard: '拔高题' };
    if (this.data.generatingVariant || !this.data.mistake) return;

    this.setData({
      generatingVariant: true,
      variantModeLabel: labelMap[mode] || '变式题'
    });
    try {
      const res = await aiClient.generateMoreVariant({
        mistake: this.data.mistake,
        difficultyMode: mode
      });
      const nextQ = (res && (res.variant_question_md || res.question_md || res.question)) || '';
      const nextA = (res && (res.variant_answer_md || res.answer_md || res.answer)) || '';
      if (!nextQ) {
        throw new Error('AI 未返回有效变式题，请重试');
      }

      await cloudStore.updateMistake(this.data.mistakeId, {
        variant_question_md: nextQ,
        variant_answer_md: nextA
      });

      this.setData({
        showVariantAnswer: false,
        'mistake.variant_question_md': nextQ,
        'mistake.variant_answer_md': nextA,
        'mistake.variantQuestionHtml': richText.toRichHtml(nextQ),
        'mistake.variantAnswerHtml': richText.toRichHtml(nextA)
      });
      wx.showToast({ title: `已生成${labelMap[mode] || '新变式题'}`, icon: 'success' });
    } catch (err) {
      console.error('[detail] generateMoreVariant error:', err);
      wx.showToast({ title: (err && err.message) || '生成失败，请检查 AI 配置', icon: 'none' });
    } finally {
      this.setData({ generatingVariant: false, variantModeLabel: '' });
    }
  },

  // --- AI Tutor tab ---
  onTutorInput(e) {
    this.setData({ tutorInput: e.detail.value });
  },

  onAskChip(e) {
    const mode = e.currentTarget.dataset.mode;
    const label = e.currentTarget.dataset.label;
    this.runTutor({ mode, displayQuestion: label, customQuestion: '' });
  },

  onAskCustom() {
    const text = String(this.data.tutorInput || '').trim();
    if (!text) {
      wx.showToast({ title: '请输入想问 AI 老师的问题', icon: 'none' });
      return;
    }
    this.setData({ tutorInput: '' });
    this.runTutor({ mode: 'custom', displayQuestion: text, customQuestion: text });
  },

  async runTutor({ mode, displayQuestion, customQuestion }) {
    if (this.data.tutorLoading || !this.data.mistake) return;
    const messages = this.data.tutorMessages.concat([
      { role: 'user', text: displayQuestion }
    ]);
    this.setData({ tutorMessages: messages, tutorLoading: true });

    try {
      const reply = await aiClient.askMistakeTutor({
        mistake: this.data.mistake,
        mode,
        customQuestion
      });
      const replyText =
        typeof reply === 'string'
          ? reply
          : (reply && (reply.reply || reply.content || reply.text)) || 'AI 老师暂时没有回答，请重试。';

      this.setData({
        tutorMessages: messages.concat([{ role: 'ai', text: replyText, html: richText.toRichHtml(replyText) }])
      });
    } catch (err) {
      console.error('[detail] askMistakeTutor error:', err);
      this.setData({
        tutorMessages: messages.concat([
          { role: 'ai', text: `讲解失败：${(err && err.message) || '请检查 AI 模型配置'}` }
        ])
      });
    } finally {
      this.setData({ tutorLoading: false });
    }
  },

  // --- 58mm Thermal Sticker Canvas Export ---
  getCanvasNode(selector) {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .in(this)
        .select(selector)
        .fields({ node: true, size: true })
        .exec((res) => {
          const item = res && res[0];
          if (item && item.node) {
            resolve(item.node);
          } else {
            reject(new Error('未找到画布节点'));
          }
        });
    });
  },

  async onExportSticker() {
    if (this.data.exportingSticker || !this.data.mistake) return;
    this.setData({ exportingSticker: true });
    wx.showLoading({ title: '生成 58mm 贴图中...' });

    try {
      const canvas = await this.getCanvasNode('#sticker-canvas');
      const result = await canvasPrint.export58mmStickerImage({
        canvas,
        mistake: this.data.mistake,
        subjectName: this.data.subjectName
      });
      const tempFilePath = resolveTempPath(result);
      if (!tempFilePath) {
        throw new Error('导出图片路径为空');
      }

      this.setData({ stickerImagePath: tempFilePath });
      wx.hideLoading();

      wx.showActionSheet({
        itemList: ['预览贴图（长按发给热敏打印机）', '保存到手机相册'],
        success: (res) => {
          if (res.tapIndex === 0) {
            wx.previewImage({ urls: [tempFilePath] });
          } else if (res.tapIndex === 1) {
            this.saveImageToAlbum(tempFilePath);
          }
        },
        fail: () => {
          wx.previewImage({ urls: [tempFilePath] });
        }
      });
    } catch (err) {
      wx.hideLoading();
      console.error('[detail] export58mmStickerImage error:', err);
      wx.showToast({ title: (err && err.message) || '导出贴图失败', icon: 'none' });
    } finally {
      this.setData({ exportingSticker: false });
    }
  },

  saveImageToAlbum(filePath) {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.showToast({ title: '已保存到相册，可前往热敏打印 App 打印', icon: 'none', duration: 2400 });
      },
      fail: (err) => {
        if (err && err.errMsg && err.errMsg.includes('auth')) {
          wx.showModal({
            title: '需要相册权限',
            content: '请允许保存图片到相册，以便通过蓝牙热敏打印机打印贴图。',
            confirmText: '去授权',
            success: (r) => {
              if (r.confirm) wx.openSetting();
            }
          });
        } else {
          wx.showToast({ title: '保存失败，可先预览再长按保存', icon: 'none' });
        }
      }
    });
  },

  onStopPropagation() {},

  onOpenEditModal() {
    const m = this.data.mistake;
    if (!m) return;
    const children = this.data.children || [];
    const foundChildIdx = children.findIndex((c) => getId(c) === m.child_id);
    const editChildIndex = foundChildIdx >= 0 ? foundChildIdx : 0;
    const selectedChildId = foundChildIdx >= 0 ? getId(children[foundChildIdx]) : (m.child_id || '');
    this.setData({
      showEditModal: true,
      editChildIndex,
      editForm: {
        child_id: selectedChildId,
        knowledge_point: m.knowledge_point || '',
        error_reason: m.error_reason || '',
        wrong_note: m.wrong_note || '',
        question_md: m.question_md || '',
        analysis_md: m.analysis_md || '',
        standard_answers_text: formatStandardAnswers(m.standard_answers)
      }
    });
  },

  onEditChildChange(e) {
    const idx = Number(e.detail.value || 0);
    const picked = (this.data.children || [])[idx];
    if (!picked) return;
    this.setData({
      editChildIndex: idx,
      'editForm.child_id': getId(picked)
    });
  },

  onCloseEditModal() {
    this.setData({ showEditModal: false });
  },

  onEditFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    if (!field) return;
    this.setData({ [`editForm.${field}`]: e.detail.value });
  },

  async onSaveEditModal() {
    const m = this.data.mistake;
    if (!m) return;
    const f = this.data.editForm;
    const patch = {
      knowledge_point: String(f.knowledge_point || '').trim() || '综合知识点',
      error_reason: String(f.error_reason || '').trim(),
      wrong_note: String(f.wrong_note || '').trim(),
      question_md: String(f.question_md || '').trim() || '（未填写题干）',
      analysis_md: String(f.analysis_md || '').trim(),
      standard_answers: parseStandardAnswers(f.standard_answers_text)
    };
    if (f.child_id) {
      patch.child_id = f.child_id;
    }
    try {
      await cloudStore.updateMistake(this.data.mistakeId, patch);
      this.setData({ showEditModal: false });
      await this.loadDetail(this.data.mistakeId);
      wx.showToast({ title: '已保存修改', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '保存失败', icon: 'none' });
    }
  },

  onEditOpenReanalyze() {
    const m = this.data.mistake;
    if (!m) return;
    const f = this.data.editForm;
    const draft = {
      ...m,
      child_id: f.child_id || m.child_id,
      knowledge_point: String(f.knowledge_point || '').trim() || m.knowledge_point,
      error_reason: String(f.error_reason || '').trim() || m.error_reason,
      wrong_note: String(f.wrong_note || '').trim(),
      question_md: String(f.question_md || '').trim() || m.question_md,
      analysis_md: String(f.analysis_md || '').trim(),
      standard_answers: parseStandardAnswers(f.standard_answers_text)
    };
    this.setData({
      showEditModal: false,
      showReanalyzeModal: true,
      reanalyzeSource: draft,
      reanalyzeInstruction: '请按修改后的题干重新分析错因、解答步骤与标准答案',
      reanalyzeSyncVariant: false,
      reanalyzePreview: null
    });
  },

  onOpenReanalyzeModal() {
    const m = this.data.mistake;
    if (!m) return;
    this._loadModelChoices();
    this.setData({
      showReanalyzeModal: true,
      reanalyzeSource: { ...m },
      reanalyzeInstruction: '',
      reanalyzeSyncVariant: false,
      reanalyzePreview: null
    });
  },

  onCloseReanalyzeModal() {
    this.stopReanalyzeProgress();
    this.setData({ showReanalyzeModal: false });
  },

  stopReanalyzeProgress() {
    if (this._reanalyzeTimer) {
      clearInterval(this._reanalyzeTimer);
      this._reanalyzeTimer = null;
    }
  },

  onPickReanalyzeChip(e) {
    if (this.data.reanalyzeLoading) return;
    const prompt = e.currentTarget.dataset.prompt || '';
    if (!prompt) return;
    this.setData({ reanalyzeInstruction: prompt });
  },

  onReanalyzeInput(e) {
    if (this.data.reanalyzeLoading) return;
    this.setData({ reanalyzeInstruction: e.detail.value });
  },

  onToggleReanalyzeSyncVariant(e) {
    if (this.data.reanalyzeLoading) return;
    this.setData({ reanalyzeSyncVariant: Boolean(e.detail.value) });
  },

  async onRunAiReanalyze() {
    if (this.data.reanalyzeLoading) return;
    const instruction = String(this.data.reanalyzeInstruction || '').trim();
    if (!instruction) {
      wx.showToast({ title: '请先输入纠错要求', icon: 'none' });
      return;
    }
    const source = this.data.reanalyzeSource || this.data.mistake;
    if (!source) return;

    const syncVariant = this.data.reanalyzeSyncVariant;
    let elapsed = 0;
    const stages = [
      { at: 0, pct: 18, text: '1/3 正在读取题干与错因上下文...' },
      { at: 2, pct: 48, text: '2/3 AI 正在推演解题步骤与核对答案...' },
      { at: 6, pct: 76, text: syncVariant ? '3/3 正在生成解析与变式题...' : '3/3 正在整理结构化纠错结果...' },
      { at: 14, pct: 90, text: '仍在深度校验细节，请稍候...' }
    ];
    const applyStage = () => {
      let current = stages[0];
      for (let i = stages.length - 1; i >= 0; i -= 1) {
        if (elapsed >= stages[i].at) {
          current = stages[i];
          break;
        }
      }
      this.setData({
        reanalyzeElapsedSec: elapsed,
        reanalyzeProgressPct: current.pct,
        reanalyzeStageText: current.text
      });
    };

    this.stopReanalyzeProgress();
    this.setData({ reanalyzeLoading: true, reanalyzePreview: null });
    applyStage();
    this._reanalyzeTimer = setInterval(() => {
      elapsed += 1;
      applyStage();
    }, 1000);

    try {
      const updated = await aiClient.refineMistakeWithAi({
        currentMistake: source,
        instruction,
        grade: source.grade_snapshot || '',
        semester: source.semester_snapshot || '',
        syncVariant
      });
      this.setData({ reanalyzePreview: updated });
    } catch (err) {
      wx.showToast({ title: (err && err.message) || 'AI 分析失败', icon: 'none' });
    } finally {
      this.stopReanalyzeProgress();
      this.setData({ reanalyzeLoading: false });
    }
  },

  async onApplyAiReanalyze() {
    const preview = this.data.reanalyzePreview;
    if (!preview || !this.data.mistakeId) return;
    const patch = {
      subject_id: preview.subject_id,
      knowledge_point: preview.knowledge_point,
      error_reason: preview.error_reason,
      difficulty: preview.difficulty,
      question_md: preview.question_md,
      wrong_note: preview.wrong_note,
      analysis_md: preview.analysis_md,
      standard_answers: preview.standard_answers || []
    };
    if (this.data.reanalyzeSyncVariant) {
      patch.variant_question_md = preview.variant_question_md || '';
      patch.variant_answer_md = preview.variant_answer_md || '';
    }
    try {
      await cloudStore.updateMistake(this.data.mistakeId, patch);
      this.setData({ showReanalyzeModal: false, reanalyzePreview: null });
      await this.loadDetail(this.data.mistakeId);
      wx.showToast({ title: '已应用并保留复习进度', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '保存失败', icon: 'none' });
    }
  }
});
