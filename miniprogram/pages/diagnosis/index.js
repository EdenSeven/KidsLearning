const store = require('../../utils/cloud-store.js');
const aiClient = require('../../utils/ai-client.js');
const canvasPrint = require('../../utils/canvas-print.js');
const fcClient = require('../../utils/fc-client.js');

function formatDateTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function normalizeRootCauses(report) {
  const list = Array.isArray(report && report.root_causes) ? report.root_causes : [];
  return list.map((item) => {
    const causeText = (item.cause || item.detail || '').trim();
    const adjustmentText = (item.adjustment || '').trim();
    return {
      ...item,
      severity: item.severity === 'high' ? 'high' : 'medium',
      causeText: causeText || '暂无详细根因描述',
      adjustmentText
    };
  });
}

Page({
  data: {
    currentChild: null,
    subjects: [],
    subjectOptions: [{ _id: 'all', name: '全部学科' }],
    selectedSubjectIndex: 0,
    selectedSubjectId: 'all',
    scopeLabel: '全部学科',

    modelOptions: [],
    selectedModelIndex: 0,
    activeModelName: 'AI 模型',

    scopedTotal: 0,
    pendingCount: 0,
    report: null,
    rootCauses: [],
    actionPlan: [],
    reportTimeText: '',

    diagnosing: false,
    elapsedSeconds: 0,
    exporting: false
  },

  _timer: null,

  onShow() {
    this.loadPageData();
  },

  onUnload() {
    this._clearTimer();
  },

  onHide() {
    this._clearTimer();
  },

  _clearTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  async loadPageData() {
    try {
      const [subjects, children, currentChildId, aiConfig] = await Promise.all([
        store.getSubjects(),
        store.getChildren(),
        store.getCurrentChildId(),
        store.getAiConfig()
      ]);

      const subjectList = Array.isArray(subjects) ? subjects : [];
      const subjectOptions = [{ _id: 'all', name: '全部学科' }].concat(subjectList);
      let subjectIdx = subjectOptions.findIndex((s) => s._id === this.data.selectedSubjectId);
      if (subjectIdx < 0) subjectIdx = 0;
      const selectedSubject = subjectOptions[subjectIdx];

      const childList = Array.isArray(children) ? children : [];
      let currentChild = childList.find((c) => c._id === currentChildId) || childList[0] || null;
      if (currentChild && currentChild._id !== currentChildId) {
        await store.setCurrentChildId(currentChild._id);
      }

      const modelOptions = [];
      const profiles = Array.isArray(aiConfig && aiConfig.profiles) ? aiConfig.profiles : [];
      profiles.forEach((prof) => {
        const models = Array.isArray(prof.models) ? prof.models : [];
        models.forEach((m) => {
          modelOptions.push({
            profileId: prof.id,
            modelId: m,
            label: `${prof.name || '模型'} · ${m}`,
            shortLabel: m
          });
        });
      });

      let selectedModelIndex = 0;
      if (modelOptions.length > 0 && aiConfig) {
        const foundIdx = modelOptions.findIndex(
          (item) => item.profileId === aiConfig.activeProfileId && item.modelId === aiConfig.activeModel
        );
        if (foundIdx >= 0) selectedModelIndex = foundIdx;
      }

      const activeModelName = modelOptions[selectedModelIndex]
        ? modelOptions[selectedModelIndex].shortLabel
        : (aiConfig && aiConfig.activeModel) || 'AI 模型';

      this.setData({
        currentChild,
        subjects: subjectList,
        subjectOptions,
        selectedSubjectIndex: subjectIdx,
        selectedSubjectId: selectedSubject._id,
        scopeLabel: selectedSubject.name,
        modelOptions,
        selectedModelIndex,
        activeModelName
      });

      await this.loadScopeReportAndCounts();
    } catch (err) {
      console.error('load diagnosis page failed:', err);
      wx.showToast({ title: '加载诊断数据失败', icon: 'none' });
    }
  },

  async loadScopeReportAndCounts() {
    const { currentChild, selectedSubjectId } = this.data;
    if (!currentChild) {
      this.setData({
        scopedTotal: 0,
        pendingCount: 0,
        report: null,
        rootCauses: [],
        actionPlan: [],
        reportTimeText: ''
      });
      return;
    }

    const [allMistakes, latestReport] = await Promise.all([
      store.getMistakes({
        childId: currentChild._id,
        subjectId: selectedSubjectId
      }),
      store.getLatestAiReport(currentChild._id, selectedSubjectId)
    ]);

    const list = Array.isArray(allMistakes) ? allMistakes : [];
    const pendingList = list.filter((m) => m.status === 'pending');

    this.setData({
      scopedTotal: list.length,
      pendingCount: pendingList.length,
      report: latestReport || null,
      rootCauses: normalizeRootCauses(latestReport),
      actionPlan: Array.isArray(latestReport && latestReport.action_plan) ? latestReport.action_plan : [],
      reportTimeText: latestReport ? formatDateTime(latestReport.created_at) : ''
    });
  },

  async onSubjectChange(e) {
    const idx = Number(e.detail.value || 0);
    const chosen = this.data.subjectOptions[idx] || { _id: 'all', name: '全部学科' };
    this.setData({
      selectedSubjectIndex: idx,
      selectedSubjectId: chosen._id,
      scopeLabel: chosen.name
    });
    await this.loadScopeReportAndCounts();
  },

  async onModelChange(e) {
    const idx = Number(e.detail.value || 0);
    const chosen = this.data.modelOptions[idx];
    if (!chosen) return;
    try {
      await store.selectAiModel(chosen.profileId, chosen.modelId);
      this.setData({
        selectedModelIndex: idx,
        activeModelName: chosen.shortLabel
      });
      wx.showToast({ title: `已切换至 ${chosen.shortLabel}`, icon: 'none' });
    } catch (err) {
      wx.showToast({ title: '切换模型失败', icon: 'none' });
    }
  },

  async onRunDiagnosis() {
    const { currentChild, selectedSubjectId, scopeLabel, subjects, diagnosing } = this.data;
    if (diagnosing || !currentChild) return;

    const scopedMistakes = await store.getMistakes({
      childId: currentChild._id,
      subjectId: selectedSubjectId
    });
    const list = Array.isArray(scopedMistakes) ? scopedMistakes : [];
    const pendingList = list.filter((m) => m.status === 'pending');

    if (pendingList.length === 0) {
      wx.showToast({ title: `「${scopeLabel}」暂无待攻克错题`, icon: 'none' });
      return;
    }

    this._clearTimer();
    this.setData({
      diagnosing: true,
      elapsedSeconds: 0,
      scopedTotal: list.length,
      pendingCount: pendingList.length
    });

    this._timer = setInterval(() => {
      this.setData({ elapsedSeconds: this.data.elapsedSeconds + 1 });
    }, 1000);

    try {
      const generated = await aiClient.generateWeaknessDiagnosis({
        child: currentChild,
        mistakes: list,
        scopeLabel,
        subjectId: selectedSubjectId,
        subjects
      });

      const reportToSave = {
        ...generated,
        child_id: currentChild._id,
        subject_id: selectedSubjectId,
        scope_label: scopeLabel
      };
      const saved = await store.saveAiReport(reportToSave);
      const finalReport = saved || reportToSave;

      this.setData({
        report: finalReport,
        rootCauses: normalizeRootCauses(finalReport),
        actionPlan: Array.isArray(finalReport.action_plan) ? finalReport.action_plan : [],
        reportTimeText: formatDateTime(finalReport.created_at || Date.now())
      });

      wx.showToast({ title: 'AI 诊断完成', icon: 'success' });
    } catch (err) {
      console.error('generateWeaknessDiagnosis error:', err);
      wx.showModal({
        title: '诊断失败',
        content: (err && err.message) || '模型调用失败，请检查设置页大模型配置后重试。',
        showCancel: false
      });
    } finally {
      this._clearTimer();
      this.setData({ diagnosing: false });
    }
  },

  onViewCauseMistakes(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const cause = this.data.rootCauses[idx];
    if (!cause) return;

    const app = getApp();
    if (app && app.globalData) {
      app.globalData.mistakeFilter = {
        subjectId: this.data.selectedSubjectId !== 'all' ? this.data.selectedSubjectId : '',
        knowledgePoint: cause.knowledge_point || '',
        mistakeIds: Array.isArray(cause.mistake_ids) ? cause.mistake_ids : [],
        status: 'pending',
        label: cause.knowledge_point || cause.title || '诊断关联错题'
      };
    }

    wx.switchTab({
      url: '/pages/mistakes/index'
    });
  },

  onExportA4() {
    const { report, currentChild, scopeLabel, exporting } = this.data;
    if (!report || !currentChild || exporting) return;

    this.setData({ exporting: true });
    wx.showLoading({ title: '正在生成 A4 报告...', mask: true });

    const query = wx.createSelectorQuery().in(this);
    query
      .select('#diag-canvas')
      .fields({ node: true, size: true })
      .exec(async (res) => {
        try {
          const canvas = res && res[0] && res[0].node;
          if (!canvas) {
            throw new Error('画布初始化失败，请重试');
          }
          const title = `${currentChild.name} · ${report.scope_label || scopeLabel} AI 学情诊断报告`;
          const tempFilePath = await canvasPrint.exportA4DiagnosisImage({
            canvas,
            title,
            child: currentChild,
            report
          });

          wx.hideLoading();
          this.setData({ exporting: false });

          wx.showActionSheet({
            itemList: ['🖨️ 一键发 Epson 打印机', '预览 A4 诊断报告（长按转发）', '保存到手机相册'],
            success: async (actionRes) => {
              if (actionRes.tapIndex === 0) {
                wx.showLoading({ title: '正在发送到打印机...', mask: true });
                try {
                  const sent = await fcClient.sendEpsonImageFile({
                    filePath: tempFilePath,
                    title: `${(currentChild && currentChild.name) || ''}·AI学情诊断报告`,
                    filename: 'zhicuozhixue-diagnosis.png'
                  });
                  wx.hideLoading();
                  wx.showToast({ title: `已发送到 ${sent.to || 'Epson 打印机'}`, icon: 'success', duration: 2400 });
                } catch (e) {
                  wx.hideLoading();
                  wx.showModal({ title: '发送失败', content: e.message || '请先在网页端设置页配置发件邮箱 SMTP', showCancel: false });
                }
              } else if (actionRes.tapIndex === 1) {
                wx.previewImage({
                  current: tempFilePath,
                  urls: [tempFilePath]
                });
              } else if (actionRes.tapIndex === 2) {
                this._saveImageToAlbum(tempFilePath);
              }
            }
          });
        } catch (err) {
          wx.hideLoading();
          this.setData({ exporting: false });
          wx.showToast({ title: (err && err.message) || '导出失败', icon: 'none' });
        }
      });
  },

  _saveImageToAlbum(filePath) {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.showToast({ title: '已保存到相册', icon: 'success' });
      },
      fail: (err) => {
        if (err && err.errMsg && err.errMsg.indexOf('auth deny') >= 0) {
          wx.showModal({
            title: '需要相册权限',
            content: '请在设置中允许保存到相册，以便使用 Epson 微信云打印。',
            success: (modalRes) => {
              if (modalRes.confirm) {
                wx.openSetting();
              }
            }
          });
        } else {
          wx.previewImage({ current: filePath, urls: [filePath] });
        }
      }
    });
  },

  goSettings() {
    wx.navigateTo({ url: '/pages/settings/index' });
  }
});
