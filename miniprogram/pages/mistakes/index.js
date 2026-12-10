const cloudStore = require('../../utils/cloud-store');
const fcClient = require('../../utils/fc-client');

const GRADES = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三'];
const SEMESTERS = ['上学期', '下学期'];

function stripMarkdown(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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
    masteredCount: 0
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
          wx.hideTabBar({ animation: false });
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
        wx.showTabBar({ animation: false });
      }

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
        childLabels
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

    const [list, allPending, allMastered] = await Promise.all([
      cloudStore.getMistakes(query),
      cloudStore.getMistakes({ childId, subjectId: subjectParam, status: 'pending' }),
      cloudStore.getMistakes({ childId, subjectId: subjectParam, status: 'mastered' })
    ]);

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
        isStubborn: reviewCount >= 2 && item.status !== 'mastered'
      };
    });

    this.setData({
      mistakes: formatted,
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
        if (!res || !res.authenticated) {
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
    this.setData({ statusTab: tab });
    if (this.data.currentChild) {
      await this.loadMistakes(getId(this.data.currentChild));
    }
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

  onOpenDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/pages/detail/index?id=${encodeURIComponent(id)}` });
  }
});
