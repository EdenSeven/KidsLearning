const cloudStore = require('../../utils/cloud-store');
const canvasPrint = require('../../utils/canvas-print');
const richText = require('../../utils/rich-text');
const fcClient = require('../../utils/fc-client');

function getId(item) {
  return (item && (item._id || item.id)) || '';
}

function resolveTempPath(res) {
  if (typeof res === 'string') return res;
  if (res && res.tempFilePath) return res.tempFilePath;
  return '';
}

Page({
  data: {
    loading: true,
    currentChild: null,
    subjects: [],
    subjectsMap: {},
    selectedSubjectId: 'all',

    items: [], // pending mistakes with variant_question_md
    selectedMap: {}, // { [id]: true }
    selectedCount: 0,
    allSelected: false,

    includeVariants: true,
    includeAnswers: true,
    exporting: false,
    lastPaperPath: ''
  },

  onShow() {
    this.loadPracticeData();
  },

  async onPullDownRefresh() {
    await this.loadPracticeData();
    wx.stopPullDownRefresh();
  },

  async loadPracticeData() {
    this.setData({ loading: true });
    try {
      const [subjects, children, savedChildId] = await Promise.all([
        cloudStore.getSubjects(),
        cloudStore.getChildren(),
        cloudStore.getCurrentChildId()
      ]);

      const safeSubjects = Array.isArray(subjects) ? subjects : [];
      const subjectsMap = {};
      safeSubjects.forEach((s) => {
        const sid = getId(s);
        if (sid) subjectsMap[sid] = s;
      });

      const safeChildren = Array.isArray(children) ? children : [];
      const currentChild =
        safeChildren.find((c) => getId(c) === savedChildId) || safeChildren[0] || null;

      this.setData({
        subjects: safeSubjects,
        subjectsMap,
        currentChild
      });

      if (!currentChild) {
        this.setData({
          items: [],
          selectedMap: {},
          selectedCount: 0,
          allSelected: false,
          loading: false
        });
        return;
      }

      await this.loadPendingVariants(getId(currentChild), subjectsMap);
    } catch (err) {
      console.error('[practice] loadPracticeData error:', err);
      wx.showToast({ title: '加载练习题失败', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadPendingVariants(childId, subjectsMapArg) {
    const subjectsMap = subjectsMapArg || this.data.subjectsMap || {};
    const { selectedSubjectId } = this.data;
    const subjectParam = selectedSubjectId === 'all' ? undefined : selectedSubjectId;

    const list = await cloudStore.getMistakes({
      childId,
      subjectId: subjectParam,
      status: 'pending'
    });

    const filtered = (Array.isArray(list) ? list : [])
      .filter((m) => String(m.variant_question_md || '').trim().length > 0)
      .map((m) => {
        const sid = m.subject_id || m.subjectId || '';
        const subj = subjectsMap[sid];
        return {
          ...m,
          _key: getId(m),
          subjectName: (subj && subj.name) || m.subject_name || '未分类',
          variantQuestionHtml: richText.toRichHtml(m.variant_question_md || ''),
          variantAnswerHtml: richText.toRichHtml(m.variant_answer_md || ''),
          showAnswer: false
        };
      });

    // Preserve previous selection where still present; default select all on first load
    const nextSelectedMap = {};
    filtered.forEach((item) => {
      nextSelectedMap[item._key] = true;
    });

    this.setData({
      items: filtered,
      selectedMap: nextSelectedMap,
      selectedCount: filtered.length,
      allSelected: filtered.length > 0
    });
  },

  async onSelectSubject(e) {
    const sid = e.currentTarget.dataset.id || 'all';
    if (sid === this.data.selectedSubjectId) return;
    this.setData({ selectedSubjectId: sid });
    if (this.data.currentChild) {
      await this.loadPendingVariants(getId(this.data.currentChild));
    }
  },

  onToggleItem(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const selectedMap = { ...this.data.selectedMap };
    selectedMap[id] = !selectedMap[id];
    const selectedCount = this.data.items.filter((i) => selectedMap[i._key]).length;
    this.setData({
      selectedMap,
      selectedCount,
      allSelected: this.data.items.length > 0 && selectedCount === this.data.items.length
    });
  },

  onToggleSelectAll() {
    const nextAll = !this.data.allSelected;
    const selectedMap = {};
    this.data.items.forEach((item) => {
      selectedMap[item._key] = nextAll;
    });
    this.setData({
      selectedMap,
      selectedCount: nextAll ? this.data.items.length : 0,
      allSelected: nextAll
    });
  },

  onToggleAnswer(e) {
    const idx = Number(e.currentTarget.dataset.index);
    if (Number.isNaN(idx) || !this.data.items[idx]) return;
    const key = `items[${idx}].showAnswer`;
    this.setData({ [key]: !this.data.items[idx].showAnswer });
  },

  onToggleIncludeVariants() {
    this.setData({ includeVariants: !this.data.includeVariants });
  },

  onToggleIncludeAnswers() {
    this.setData({ includeAnswers: !this.data.includeAnswers });
  },

  onOpenDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/pages/detail/index?id=${encodeURIComponent(id)}` });
  },

  async onQuickMaster(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    try {
      await cloudStore.updateMistake(id, { status: 'mastered' });
      const childId = getId(this.data.currentChild);
      let totalMastered = 1;
      try {
        const summary = await cloudStore.getChildProgressSummary(childId);
        if (summary && typeof summary.totalMastered === 'number') {
          totalMastered = Math.max(1, summary.totalMastered);
        }
      } catch (err) {
        // ignore fallback
      }
      wx.showToast({
        title: `太棒了！累计已攻克 ${totalMastered} 道难题`,
        icon: 'none',
        duration: 2400
      });

      // Remove mastered item from list
      const nextItems = this.data.items.filter((i) => i._key !== id);
      const nextSelectedMap = { ...this.data.selectedMap };
      delete nextSelectedMap[id];
      const nextCount = nextItems.filter((i) => nextSelectedMap[i._key]).length;
      this.setData({
        items: nextItems,
        selectedMap: nextSelectedMap,
        selectedCount: nextCount,
        allSelected: nextItems.length > 0 && nextCount === nextItems.length
      });
    } catch (err) {
      console.error('[practice] quickMaster error:', err);
      wx.showToast({ title: '操作失败，请重试', icon: 'none' });
    }
  },

  // --- A4 Paper Canvas Export (Epson 云打印) ---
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
            reject(new Error('未找到 A4 画布节点'));
          }
        });
    });
  },

  async onExportA4Paper() {
    if (this.data.exporting) return;
    const selectedItems = this.data.items.filter((i) => this.data.selectedMap[i._key]);
    if (selectedItems.length === 0) {
      wx.showToast({ title: '请先勾选至少 1 道题目', icon: 'none' });
      return;
    }

    this.setData({ exporting: true });
    wx.showLoading({ title: '正在排版 A4 补弱卷...' });

    try {
      const canvas = await this.getCanvasNode('#paper-canvas');
      const subj =
        this.data.selectedSubjectId !== 'all'
          ? this.data.subjectsMap[this.data.selectedSubjectId]
          : null;
      const title = `知错智学 · ${subj ? subj.name : '全科'}补弱专练卷`;
      const subjectNamesMap = {};
      Object.keys(this.data.subjectsMap || {}).forEach((sid) => {
        const s = this.data.subjectsMap[sid];
        subjectNamesMap[sid] = (s && s.name) || String(s || '');
      });

      const result = await canvasPrint.exportA4PaperImage({
        canvas,
        title,
        child: this.data.currentChild,
        items: selectedItems,
        subjectsMap: subjectNamesMap,
        includeVariants: this.data.includeVariants,
        includeAnswers: this.data.includeAnswers
      });

      const tempFilePath = resolveTempPath(result);
      if (!tempFilePath) {
        throw new Error('生成 A4 试卷图片失败');
      }

      this.setData({ lastPaperPath: tempFilePath });
      wx.hideLoading();

      wx.showActionSheet({
        itemList: ['🖨️ 一键发 Epson 打印机', '预览 A4 补弱卷（长按转发）', '保存到手机相册'],
        success: async (res) => {
          if (res.tapIndex === 0) {
            wx.showLoading({ title: '正在发送到打印机...', mask: true });
            try {
              const sent = await fcClient.sendEpsonImageFile({
                filePath: tempFilePath,
                title,
                filename: 'zhicuozhixue-practice.png'
              });
              wx.hideLoading();
              wx.showToast({ title: `已发送到 ${sent.to || 'Epson 打印机'}`, icon: 'success', duration: 2400 });
            } catch (e) {
              wx.hideLoading();
              wx.showModal({ title: '发送失败', content: e.message || '请先在网页端设置页配置发件邮箱 SMTP', showCancel: false });
            }
          } else if (res.tapIndex === 1) {
            wx.previewImage({ urls: [tempFilePath] });
          } else if (res.tapIndex === 2) {
            this.saveImageToAlbum(tempFilePath);
          }
        },
        fail: () => {
          wx.previewImage({ urls: [tempFilePath] });
        }
      });
    } catch (err) {
      wx.hideLoading();
      console.error('[practice] exportA4PaperImage error:', err);
      wx.showToast({ title: (err && err.message) || '导出 A4 补弱卷失败', icon: 'none' });
    } finally {
      this.setData({ exporting: false });
    }
  },

  saveImageToAlbum(filePath) {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.showToast({ title: '已保存到相册，可在 Epson 微信云打印中打印', icon: 'none', duration: 2400 });
      },
      fail: (err) => {
        if (err && err.errMsg && err.errMsg.includes('auth')) {
          wx.showModal({
            title: '需要相册权限',
            content: '请允许保存图片到相册，以便将 A4 补弱卷发送至 Epson 云打印。',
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
