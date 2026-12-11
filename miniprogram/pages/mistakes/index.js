const cloudStore = require('../../utils/cloud-store');
const fcClient = require('../../utils/fc-client');
const richText = require('../../utils/rich-text');
const canvasPrint = require('../../utils/canvas-print');

const GRADES = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三'];
const SEMESTERS = ['上学期', '下学期'];

function stripMarkdown(md) {
  return richText.toPlainText(md);
}

function getId(item) {
  return (item && (item._id || item.id)) || '';
}

Page({
  data: {
    loading: true,
    familyCode: '',
    familyInput: '',
    savingFamily: false,

    children: [],
    childIndex: 0,
    currentChild: null,
    childLabels: [],

    newChildName: '',
    grades: GRADES,
    gradeIndex: 2,
    semesters: SEMESTERS,
    semesterIndex: 0,
    savingChild: false,

    subjects: [],
    subjectsMap: {},
    selectedSubjectId: 'all',
    statusTab: 'pending', // 'pending' | 'mastered'
    activeFilter: null, // { knowledgePoint, reason, label }

    mistakes: [],
    pendingCount: 0,
    masteredCount: 0,
    papersCount: 0,
    papers: [],
    paperMode: false,
    selectedPaperMap: {},
    selectedPaperCount: 0,
    allPaperSelected: false,
    generatingPaper: false
  },

  onLoad() {
    this.bootstrap();
  },

  onShow() {
    this.consumeGlobalFilter();
    this.bootstrap();
  },

  async onPullDownRefresh() {
    await this.bootstrap();
    wx.stopPullDownRefresh();
  },

  consumeGlobalFilter() {
    const app = getApp();
    const filter = app && app.globalData && app.globalData.mistakeFilter;
    if (!filter) return;

    const patch = {};
    if (filter.subjectId) {
      patch.selectedSubjectId = filter.subjectId;
    }
    if (filter.status === 'pending' || filter.status === 'mastered') {
      patch.statusTab = filter.status;
    }
    if (filter.knowledgePoint || filter.reason) {
      const parts = [];
      if (filter.knowledgePoint) parts.push(`知识点：${filter.knowledgePoint}`);
      if (filter.reason) parts.push(`错因：${filter.reason}`);
      patch.activeFilter = {
        knowledgePoint: filter.knowledgePoint || '',
        reason: filter.reason || '',
        label: filter.label || parts.join(' · ')
      };
    } else if (filter.clearExtra) {
      patch.activeFilter = null;
    }

    if (Object.keys(patch).length > 0) {
      this.setData(patch);
    }
    app.globalData.mistakeFilter = null;
  },

  async bootstrap() {
    this.setData({ loading: true });
    try {
      const familyCode = (await cloudStore.getFamilyCode()) || '';
      const fcBaseUrl = fcClient.getBaseUrl();
      const hasFcToken = Boolean(fcClient.getToken());
      const needsAuth = !familyCode || (Boolean(fcBaseUrl) && !hasFcToken);
      if (needsAuth) {
        if (typeof wx.hideTabBar === 'function') {
          wx.hideTabBar({ animation: false, fail: () => {} });
        }
        this.setData({
          loading: false,
          familyCode: '',
          children: [],
          mistakes: []
        });
        return;
      }
      if (typeof wx.showTabBar === 'function') {
        wx.showTabBar({ animation: false, fail: () => {} });
      }

      const [subjects, children, savedChildId, papersList] = await Promise.all([
        cloudStore.getSubjects(),
        cloudStore.getChildren(),
        cloudStore.getCurrentChildId(),
        cloudStore.getPapers()
      ]);

      const safeSubjects = Array.isArray(subjects) ? subjects : [];
      const subjectsMap = {};
      safeSubjects.forEach((s) => {
        const sid = getId(s);
        if (sid) subjectsMap[sid] = s;
      });

      const safeChildren = Array.isArray(children) ? children : [];
      let childIndex = 0;
      if (safeChildren.length > 0) {
        const foundIdx = safeChildren.findIndex((c) => getId(c) === savedChildId);
        childIndex = foundIdx >= 0 ? foundIdx : 0;
        const activeId = getId(safeChildren[childIndex]);
        if (activeId && activeId !== savedChildId) {
          await cloudStore.setCurrentChildId(activeId);
        }
      }

      const currentChild = safeChildren[childIndex] || null;
      const childLabels = safeChildren.map((c) => {
        const grade = c.grade || c.current_grade || '';
        const semester = c.semester || c.current_semester || '';
        return `${c.name}${grade ? ` · ${grade}${semester}` : ''}`;
      });

      this.setData({
        familyCode,
        subjects: safeSubjects,
        subjectsMap,
        children: safeChildren,
        childIndex,
        currentChild,
        childLabels,
        papersCount: Array.isArray(papersList)
          ? papersList.filter((p) => !currentChild || p.child_id === getId(currentChild)).length
          : 0
      });

      if (currentChild) {
        await this.loadMistakes(getId(currentChild), subjectsMap);
      } else {
        this.setData({ mistakes: [], pendingCount: 0, masteredCount: 0 });
      }
    } catch (err) {
      console.error('[mistakes] bootstrap error:', err);
      wx.showToast({ title: '加载失败，请下拉重试', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadMistakes(childId, subjectsMapArg) {
    const subjectsMap = subjectsMapArg || this.data.subjectsMap || {};
    const { selectedSubjectId, statusTab, activeFilter } = this.data;
    const subjectParam = selectedSubjectId === 'all' ? undefined : selectedSubjectId;

    const [allPending, allMastered, rawPapers] = await Promise.all([
      cloudStore.getMistakes({ childId, subjectId: subjectParam, status: 'pending' }),
      cloudStore.getMistakes({ childId, subjectId: subjectParam, status: 'mastered' }),
      cloudStore.getPapers(childId)
    ]);

    const formatPaper = (p) => {
      const qs = Array.isArray(p.questions) ? p.questions : [];
      const correct = qs.filter((q) => q.result === 'correct').length;
      const wrong = qs.filter((q) => q.result === 'wrong').length;
      const d = p.created_at ? new Date(p.created_at) : null;
      const dateStr = d ? `${d.getMonth() + 1}月${d.getDate()}日` : '';
      return {
        ...p,
        _key: getId(p),
        statusLabel: p.status === 'graded' ? `已批改 · 对${correct}错${wrong}` : '待批改',
        metaText: `共 ${qs.length} 题${dateStr ? ` · ${dateStr} 组卷` : ''}${p.include_variants ? ' · 含变式题' : ''}`
      };
    };

    const papers = (Array.isArray(rawPapers) ? rawPapers : []).map(formatPaper);

    if (statusTab === 'papers') {
      this.setData({
        papers,
        papersCount: papers.length,
        pendingCount: Array.isArray(allPending) ? allPending.length : 0,
        masteredCount: Array.isArray(allMastered) ? allMastered.length : 0
      });
      return;
    }

    const query = {
      childId,
      subjectId: subjectParam,
      status: statusTab
    };
    if (activeFilter && activeFilter.knowledgePoint) {
      query.knowledgePoint = activeFilter.knowledgePoint;
    }
    if (activeFilter && activeFilter.reason) {
      query.reason = activeFilter.reason;
    }

    const list = await cloudStore.getMistakes(query);

    const formatted = (Array.isArray(list) ? list : []).map((item) => {
      const sid = item.subject_id || item.subjectId || '';
      const subj = subjectsMap[sid];
      const reviewCount = Number(item.review_count || 0);
      return {
        ...item,
        _key: getId(item),
        subjectName: (subj && subj.name) || item.subject_name || '未分类',
        previewText: stripMarkdown(item.question_md || item.question || '（无题目内容）'),
        reviewCount,
        correct_streak: Number(item.correct_streak || 0),
        isStubborn: reviewCount >= 2 && item.status !== 'mastered'
      };
    });

    this.setData({
      mistakes: formatted,
      papers,
      papersCount: papers.length,
      pendingCount: Array.isArray(allPending) ? allPending.length : 0,
      masteredCount: Array.isArray(allMastered) ? allMastered.length : 0
    });
  },

  // --- Family onboarding ---
  onFamilyInput(e) {
    this.setData({ familyInput: e.detail.value });
  },

  async onSaveFamilyCode() {
    const code = String(this.data.familyInput || '').trim();
    if (!code || code.length < 3) {
      wx.showToast({ title: '请输入至少 3 位家庭口令', icon: 'none' });
      return;
    }
    this.setData({ savingFamily: true });
    try {
      const baseUrl = fcClient.getBaseUrl();
      if (baseUrl) {
        const res = await fcClient.checkConnection({ baseUrl, token: code });
        if (!res || !res.ok) {
          throw new Error('家庭口令不正确，请核对后重试');
        }
        fcClient.setBaseUrl(baseUrl);
        fcClient.setToken(code);
        fcClient.setRole(res.role || 'user');
      }
      await cloudStore.setFamilyCode(code);
      const app = getApp();
      if (app && app.globalData) {
        app.globalData.familyCode = code;
        app.globalData.cloudReady = fcClient.isConfigured();
        app.globalData.fcRole = fcClient.getRole();
      }
      if (typeof wx.showTabBar === 'function') {
        wx.showTabBar({ animation: true });
      }
      wx.showToast({ title: '已加入家庭空间', icon: 'success' });
      await this.bootstrap();
    } catch (err) {
      console.error('[mistakes] setFamilyCode error:', err);
      wx.showToast({ title: (err && err.message) || '保存失败', icon: 'none' });
    } finally {
      this.setData({ savingFamily: false });
    }
  },

  // --- First child onboarding ---
  onNewChildNameInput(e) {
    this.setData({ newChildName: e.detail.value });
  },

  onGradeChange(e) {
    this.setData({ gradeIndex: Number(e.detail.value) || 0 });
  },

  onSemesterChange(e) {
    this.setData({ semesterIndex: Number(e.detail.value) || 0 });
  },

  async onCreateFirstChild() {
    const name = String(this.data.newChildName || '').trim();
    if (!name) {
      wx.showToast({ title: '请填写孩子昵称', icon: 'none' });
      return;
    }
    const grade = this.data.grades[this.data.gradeIndex];
    const semester = this.data.semesters[this.data.semesterIndex];

    this.setData({ savingChild: true });
    try {
      const created = await cloudStore.addChild({ name, grade, semester });
      const createdId = getId(created);
      if (createdId) {
        await cloudStore.setCurrentChildId(createdId);
      }
      this.setData({ newChildName: '' });
      wx.showToast({ title: `欢迎 ${name}！`, icon: 'success' });
      await this.bootstrap();
    } catch (err) {
      console.error('[mistakes] addChild error:', err);
      wx.showToast({ title: (err && err.message) || '创建档案失败', icon: 'none' });
    } finally {
      this.setData({ savingChild: false });
    }
  },

  // --- Top bar & filters ---
  async onChildSwitch(e) {
    const idx = Number(e.detail.value) || 0;
    const child = this.data.children[idx];
    if (!child) return;
    const childId = getId(child);
    await cloudStore.setCurrentChildId(childId);
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.currentChildId = childId;
    }
    this.setData({
      childIndex: idx,
      currentChild: child,
      activeFilter: null
    });
    await this.loadMistakes(childId);
  },

  async onSelectSubject(e) {
    const sid = e.currentTarget.dataset.id || 'all';
    if (sid === this.data.selectedSubjectId) return;
    this.setData({ selectedSubjectId: sid });
    if (this.data.currentChild) {
      await this.loadMistakes(getId(this.data.currentChild));
    }
  },

  async onSwitchStatus(e) {
    const tab = e.currentTarget.dataset.status;
    if (!tab || tab === this.data.statusTab) return;
    this.setData({ statusTab: tab, paperMode: false, selectedPaperMap: {}, selectedPaperCount: 0, allPaperSelected: false });
    if (this.data.currentChild) {
      await this.loadMistakes(getId(this.data.currentChild));
    }
  },

  // --- 错题本直接勾选组卷 & 已组试卷操作 ---
  onTogglePaperMode() {
    const next = !this.data.paperMode;
    this.setData({
      paperMode: next,
      selectedPaperMap: {},
      selectedPaperCount: 0,
      allPaperSelected: false
    });
  },

  onTogglePaperSelect(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const map = Object.assign({}, this.data.selectedPaperMap);
    map[id] = !map[id];
    const count = this.data.mistakes.filter((m) => map[m._key]).length;
    this.setData({
      selectedPaperMap: map,
      selectedPaperCount: count,
      allPaperSelected: this.data.mistakes.length > 0 && count === this.data.mistakes.length
    });
  },

  onToggleSelectAllPaper() {
    const nextAll = !this.data.allPaperSelected;
    const map = {};
    if (nextAll) {
      this.data.mistakes.forEach((m) => { map[m._key] = true; });
    }
    this.setData({
      selectedPaperMap: map,
      selectedPaperCount: nextAll ? this.data.mistakes.length : 0,
      allPaperSelected: nextAll
    });
  },

  getPaperCanvasNode() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#mistakes-paper-canvas')
        .fields({ node: true, size: true })
        .exec((res) => {
          const item = res && res[0];
          if (item && item.node) resolve(item.node);
          else reject(new Error('未找到试卷画布节点'));
        });
    });
  },

  async exportPaperA4ByItems(title, items) {
    wx.showLoading({ title: '正在排版 A4 试卷...', mask: true });
    try {
      const canvas = await this.getPaperCanvasNode();
      const result = await canvasPrint.exportA4PaperImage({
        canvas,
        title,
        child: this.data.currentChild,
        items,
        subjectsMap: this.data.subjectsMap,
        includeVariants: false,
        includeAnswers: false
      });
      wx.hideLoading();
      const tempFilePath = typeof result === 'string' ? result : (result && result.tempFilePath);
      if (!tempFilePath) throw new Error('生成 A4 试卷图片失败');
      wx.showActionSheet({
        itemList: ['🖨️ 一键发 Epson 打印机', '预览 A4 试卷（长按转发/打印）', '保存到手机相册'],
        success: async (res) => {
          if (res.tapIndex === 0) {
            wx.showLoading({ title: '正在发送到打印机...', mask: true });
            try {
              const sent = await fcClient.sendEpsonImageFile({
                filePath: tempFilePath,
                title,
                filename: `${title}.png`
              });
              wx.hideLoading();
              wx.showToast({ title: `已发送到 ${sent.to || 'Epson 打印机'}`, icon: 'success', duration: 2400 });
            } catch (e) {
              wx.hideLoading();
              wx.showModal({ title: '发送失败', content: e.message || '请先在网页端设置页配置发件邮箱 SMTP', showCancel: false });
            }
          } else if (res.tapIndex === 1) {
            wx.previewImage({ urls: [tempFilePath], current: tempFilePath });
          } else if (res.tapIndex === 2) {
            wx.saveImageToPhotosAlbum({
              filePath: tempFilePath,
              success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
              fail: () => wx.showToast({ title: '请授权相册权限后重试', icon: 'none' })
            });
          }
        }
      });
    } catch (err) {
      wx.hideLoading();
      wx.showToast({ title: (err && err.message) || '导出失败', icon: 'none' });
    }
  },

  async onGenerateMistakesPaper() {
    const selected = this.data.mistakes.filter((m) => this.data.selectedPaperMap[m._key]);
    if (selected.length === 0 || this.data.generatingPaper) return;
    const child = this.data.currentChild;
    const subj = this.data.selectedSubjectId === 'all'
      ? '全科'
      : ((this.data.subjectsMap[this.data.selectedSubjectId] && this.data.subjectsMap[this.data.selectedSubjectId].name) || '错题');
    const title = `${(child && child.name) || ''}·${subj}错题重做练习卷`;

    this.setData({ generatingPaper: true });
    try {
      await cloudStore.addPaper({
        child_id: getId(child),
        title,
        mistake_ids: selected.map((m) => m._key),
        include_variants: false
      });
      this.setData({
        paperMode: false,
        selectedPaperMap: {},
        selectedPaperCount: 0,
        allPaperSelected: false,
        statusTab: 'papers'
      });
      await this.loadMistakes(getId(child));
      wx.showToast({ title: '已保存到「已组试卷」', icon: 'success' });
      await this.exportPaperA4ByItems(title, selected);
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '组卷失败', icon: 'none' });
    } finally {
      this.setData({ generatingPaper: false });
    }
  },

  async onExportExistingPaper(e) {
    const paperId = e.currentTarget.dataset.id;
    const paper = await cloudStore.getPaperById(paperId);
    if (!paper) return;
    const allMistakes = await cloudStore.getMistakes({ childId: paper.child_id });
    const mMap = new Map(allMistakes.map((m) => [getId(m), m]));
    const items = (paper.mistake_ids || []).map((id) => mMap.get(id)).filter(Boolean);
    if (items.length === 0) {
      wx.showToast({ title: '该试卷关联错题已被删除', icon: 'none' });
      return;
    }
    await this.exportPaperA4ByItems(paper.title, items);
  },

  onOpenGradePaper(e) {
    const paperId = e.currentTarget.dataset.id;
    if (!paperId) return;
    wx.navigateTo({ url: `/pages/paper-grade/index?id=${encodeURIComponent(paperId)}` });
  },

  async onDeletePaper(e) {
    const paperId = e.currentTarget.dataset.id;
    if (!paperId) return;
    wx.showModal({
      title: '删除试卷',
      content: '确认删除这份组卷记录吗？（不会删除原错题）',
      success: async (res) => {
        if (!res.confirm) return;
        await cloudStore.deletePaper(paperId);
        if (this.data.currentChild) {
          await this.loadMistakes(getId(this.data.currentChild));
        }
        wx.showToast({ title: '已删除', icon: 'success' });
      }
    });
  },

  async onClearActiveFilter() {
    this.setData({ activeFilter: null });
    if (this.data.currentChild) {
      await this.loadMistakes(getId(this.data.currentChild));
    }
  },

  // --- Navigation ---
  onGoPractice() {
    wx.navigateTo({ url: '/pages/practice/index' });
  },

  onGoSettings() {
    wx.navigateTo({ url: '/pages/settings/index' });
  },

  onGoCapture() {
    wx.switchTab({ url: '/pages/capture/index' });
  },

  onCardTap(e) {
    if (this.data.paperMode) {
      this.onTogglePaperSelect(e);
    } else {
      this.onOpenDetail(e);
    }
  },

  onOpenDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/pages/detail/index?id=${encodeURIComponent(id)}` });
  }
});
