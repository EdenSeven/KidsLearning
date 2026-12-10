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

Page({
  data: {
    loading: true,
    mistakeId: '',
    mistake: null,
    subjectName: '未分类',

    activeTab: 'origin', // 'origin' | 'variant' | 'tutor'
    showVariantAnswer: false,
    generatingVariant: false,
    variantModeLabel: '',

    tutorChips: TUTOR_CHIPS,
    tutorInput: '',
    tutorLoading: false,
    tutorMessages: [],

    exportingSticker: false,
    stickerImagePath: ''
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
  },

  async loadDetail(id) {
    this.setData({ loading: true });
    try {
      const [mistake, subjects] = await Promise.all([
        cloudStore.getMistakeById(id),
        cloudStore.getSubjects()
      ]);

      if (!mistake) {
        this.setData({ loading: false, mistake: null });
        return;
      }

      const sid = mistake.subject_id || mistake.subjectId || '';
      const subj = (Array.isArray(subjects) ? subjects : []).find((s) => getId(s) === sid);
      const subjectName = (subj && subj.name) || mistake.subject_name || '未分类';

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
        subjectName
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
  }
});
