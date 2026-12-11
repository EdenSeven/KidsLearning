const cloudStore = require('../../utils/cloud-store');
const aiClient = require('../../utils/ai-client');

function readFileAsDataUrl(filePath) {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve(`data:image/jpeg;base64,${res.data}`),
      fail: reject
    });
  });
}

Page({
  data: {
    loading: true,
    paperId: '',
    paper: null,
    questions: [],
    markedCount: 0,
    photos: [],
    aiGrading: false,
    syncing: false
  },

  onLoad(options) {
    const paperId = decodeURIComponent((options && options.id) || '');
    if (!paperId) {
      wx.showToast({ title: '缺少试卷编号', icon: 'none' });
      this.setData({ loading: false });
      return;
    }
    this.setData({ paperId });
    this.loadPaper(paperId);
  },

  async loadPaper(paperId) {
    this.setData({ loading: true });
    try {
      const paper = await cloudStore.getPaperById(paperId);
      if (!paper) {
        wx.showToast({ title: '未找到该试卷', icon: 'none' });
        this.setData({ loading: false });
        return;
      }
      const questions = Array.isArray(paper.questions) ? paper.questions : [];
      this.setData({
        loading: false,
        paper,
        questions,
        markedCount: questions.filter((q) => q.result === 'correct' || q.result === 'wrong').length
      });
    } catch (err) {
      console.error('[paper-grade] loadPaper error:', err);
      this.setData({ loading: false });
      wx.showToast({ title: '加载试卷失败', icon: 'none' });
    }
  },

  onAddPhotos() {
    wx.chooseMedia({
      count: 9,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      success: (res) => {
        const paths = (res.tempFiles || []).map((f) => f.tempFilePath).filter(Boolean);
        if (paths.length > 0) {
          this.setData({ photos: this.data.photos.concat(paths) });
        }
      }
    });
  },

  onPreviewPhoto(e) {
    const src = e.currentTarget.dataset.src;
    if (src) {
      wx.previewImage({ urls: this.data.photos, current: src });
    }
  },

  onRemovePhoto(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const next = this.data.photos.filter((_, i) => i !== idx);
    this.setData({ photos: next });
  },

  onMarkQuestion(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const val = e.currentTarget.dataset.val;
    if (Number.isNaN(idx) || (val !== 'correct' && val !== 'wrong')) return;
    const next = this.data.questions.map((q, i) => (i === idx ? Object.assign({}, q, { result: val }) : q));
    this.setData({
      questions: next,
      markedCount: next.filter((q) => q.result === 'correct' || q.result === 'wrong').length
    });
  },

  async onRunAiGrade() {
    if (this.data.photos.length === 0 || this.data.aiGrading) return;
    this.setData({ aiGrading: true });
    wx.showLoading({ title: `AI 正在批改 ${this.data.photos.length} 页...`, mask: true });
    try {
      const dataUrls = await Promise.all(this.data.photos.map(readFileAsDataUrl));
      const allMistakes = await cloudStore.getMistakes({ childId: this.data.paper.child_id });
      const mMap = new Map(allMistakes.map((m) => [m._id || m.id, m]));
      const paperQuestions = this.data.questions.map((q) => {
        const m = mMap.get(q.mistake_id);
        return {
          mistake_id: q.mistake_id,
          question: (m && (m.question_md || m.question)) || q.question_snippet || '',
          analysis: (m && m.analysis_md) || ''
        };
      });

      const res = await aiClient.gradePaperImage({
        imageDataUrls: dataUrls,
        paperQuestions
      });

      const rMap = new Map((res.results || []).map((r) => [r.mistake_id, r]));
      const next = this.data.questions.map((q) => {
        const r = rMap.get(q.mistake_id);
        if (!r) return q;
        return Object.assign({}, q, {
          result: r.result === 'correct' ? 'correct' : 'wrong',
          student_answer: r.student_answer || '',
          comment: r.comment || ''
        });
      });

      this.setData({
        questions: next,
        markedCount: next.filter((q) => q.result === 'correct' || q.result === 'wrong').length
      });
      wx.hideLoading();
      wx.showToast({ title: 'AI 批改完成，请核对后同步', icon: 'none' });
    } catch (err) {
      wx.hideLoading();
      console.error('[paper-grade] AI grade error:', err);
      wx.showToast({ title: (err && err.message) || 'AI 批改失败', icon: 'none' });
    } finally {
      this.setData({ aiGrading: false });
    }
  },

  async onConfirmSync() {
    if (this.data.markedCount < this.data.questions.length || this.data.syncing) {
      wx.showToast({ title: '请先完成 AI 批改或逐题标记对错', icon: 'none' });
      return;
    }
    this.setData({ syncing: true });
    try {
      const results = this.data.questions.map((q) => ({
        mistake_id: q.mistake_id,
        result: q.result,
        student_answer: q.student_answer || '',
        comment: q.comment || ''
      }));
      const summary = await cloudStore.gradePaper(this.data.paperId, results);
      const tips = [`对 ${summary.correctCount} 题`, `错 ${summary.wrongCount} 题`];
      if (summary.masteredCount > 0) tips.push(`攻克 ${summary.masteredCount} 题`);
      if (summary.consolidatingCount > 0) tips.push(`巩固中 ${summary.consolidatingCount} 题`);
      wx.showToast({ title: `已同步：${tips.join(' · ')}`, icon: 'success', duration: 2200 });
      setTimeout(() => {
        wx.navigateBack();
      }, 800);
    } catch (err) {
      console.error('[paper-grade] sync error:', err);
      wx.showToast({ title: (err && err.message) || '同步失败', icon: 'none' });
    } finally {
      this.setData({ syncing: false });
    }
  }
});
