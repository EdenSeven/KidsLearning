const store = require('../../utils/cloud-store.js');

const DONUT_COLORS = [
  '#007AFF',
  '#FF9500',
  '#FF3B30',
  '#34C759',
  '#AF52DE',
  '#5AC8FA',
  '#FF2D55'
];

const SUBJECT_RING_COLORS = {
  sub_math: '#007AFF',
  sub_chinese: '#FF9500',
  sub_english: '#34C759'
};

Page({
  data: {
    currentChild: null,
    subjects: [],
    subjectOptions: [{ _id: 'all', name: '全部学科' }],
    selectedSubjectIndex: 0,
    selectedSubjectId: 'all',

    kpi: {
      pending: 0,
      mastered: 0,
      masteryRate: 0,
      stubborn: 0
    },

    progress: {
      totalMastered: 0,
      stubbornMastered: 0,
      todayMastered: 0,
      todayReviewed: 0,
      streakDays: 0
    },
    barDays: [],

    subjectCards: [],
    knowledgeList: [],
    reasonList: [],
    reasonTotal: 0,
    donutBg: 'conic-gradient(#E5E5EA 0% 100%)'
  },

  onShow() {
    this.loadReportData();
  },

  async loadReportData() {
    try {
      const [subjects, children, currentChildId] = await Promise.all([
        store.getSubjects(),
        store.getChildren(),
        store.getCurrentChildId()
      ]);

      const subjectList = Array.isArray(subjects) ? subjects : [];
      const subjectOptions = [{ _id: 'all', name: '全部学科' }].concat(subjectList);
      let subjectIdx = subjectOptions.findIndex((s) => s._id === this.data.selectedSubjectId);
      if (subjectIdx < 0) subjectIdx = 0;
      const selectedSubjectId = subjectOptions[subjectIdx]._id;

      const childList = Array.isArray(children) ? children : [];
      let currentChild = childList.find((c) => c._id === currentChildId) || childList[0] || null;
      if (currentChild && currentChild._id !== currentChildId) {
        await store.setCurrentChildId(currentChild._id);
      }

      this.setData({
        currentChild,
        subjects: subjectList,
        subjectOptions,
        selectedSubjectIndex: subjectIdx,
        selectedSubjectId
      });

      if (!currentChild) return;

      await this.refreshMetrics(currentChild._id, selectedSubjectId, subjectList);
    } catch (err) {
      console.error('load reports failed:', err);
      wx.showToast({ title: '加载报表失败', icon: 'none' });
    }
  },

  async refreshMetrics(childId, subjectId, subjectList) {
    const subjectsMap = {};
    (subjectList || []).forEach((s) => {
      subjectsMap[s._id] = s.name;
    });

    const [stats, allStats, progress] = await Promise.all([
      store.getDashboardStats({ childId, subjectId }),
      subjectId === 'all' ? Promise.resolve(null) : store.getDashboardStats({ childId, subjectId: 'all' }),
      store.getChildProgressSummary(childId)
    ]);

    const pendingArr = Array.isArray(stats && stats.pending) ? stats.pending : [];
    const masteredArr = Array.isArray(stats && stats.mastered) ? stats.mastered : [];
    const pendingCount = Array.isArray(stats && stats.pending) ? pendingArr.length : Number((stats && stats.pending) || 0);
    const masteredCount = Array.isArray(stats && stats.mastered) ? masteredArr.length : Number((stats && stats.mastered) || 0);
    const totalCount = pendingCount + masteredCount;
    const masteryRate = totalCount > 0 ? Math.round((masteredCount / totalCount) * 100) : 0;

    let stubbornCount = 0;
    if (pendingArr.length > 0) {
      stubbornCount = pendingArr.filter((m) => Number(m.review_count || 0) >= 2).length;
    } else if (stats && typeof stats.stubborn === 'number') {
      stubbornCount = stats.stubborn;
    } else if (stats && typeof stats.stubbornCount === 'number') {
      stubbornCount = stats.stubbornCount;
    }

    // 7 日堆叠柱状图
    const prog = progress || {
      totalMastered: masteredCount,
      stubbornMastered: 0,
      todayMastered: 0,
      todayReviewed: 0,
      streakDays: 0,
      last7Days: []
    };
    const rawDays = Array.isArray(prog.last7Days) ? prog.last7Days : [];
    const maxDayTotal = rawDays.reduce((max, d) => {
      const t = Number(d.mastered || 0) + Number(d.reviewed || 0);
      return t > max ? t : max;
    }, 1);

    const barDays = rawDays.map((d, idx) => {
      const m = Number(d.mastered || 0);
      const r = Number(d.reviewed || 0);
      const total = m + r;
      const maxH = 124;
      const masteredPx = m > 0 ? Math.max(12, Math.round((m / maxDayTotal) * maxH)) : 0;
      const reviewedPx = r > 0 ? Math.max(12, Math.round((r / maxDayTotal) * maxH)) : 0;
      return {
        key: d.key || String(idx),
        label: d.label || '',
        mastered: m,
        reviewed: r,
        total,
        masteredPx,
        reviewedPx,
        isToday: d.label === '今天' || idx === rawDays.length - 1
      };
    });

    // 各学科掌握情况（始终基于全学科统计）
    const baseStats = allStats || stats || {};
    const rawSubjectStats = Array.isArray(baseStats.subjectStats) ? baseStats.subjectStats : [];
    let subjectCards = [];
    if (rawSubjectStats.length > 0) {
      subjectCards = rawSubjectStats.map((item, idx) => {
        const sid = item.subject_id || item._id || item.id;
        const name = item.name || item.subject_name || subjectsMap[sid] || '学科';
        const p = Number(item.pending || 0);
        const m = Number(item.mastered || 0);
        const tot = p + m;
        const rate = typeof item.rate === 'number'
          ? item.rate
          : (typeof item.masteryRate === 'number' ? item.masteryRate : (tot > 0 ? Math.round((m / tot) * 100) : 0));
        const color = SUBJECT_RING_COLORS[sid] || DONUT_COLORS[idx % DONUT_COLORS.length];
        return {
          _id: sid,
          name,
          pending: p,
          mastered: m,
          rate,
          ringBg: `conic-gradient(${color} 0% ${rate}%, #E5E5EA ${rate}% 100%)`
        };
      });
    } else {
      const allPending = Array.isArray(baseStats.pending) ? baseStats.pending : [];
      const allMastered = Array.isArray(baseStats.mastered) ? baseStats.mastered : [];
      subjectCards = (subjectList || []).map((subj, idx) => {
        const p = allPending.filter((x) => x.subject_id === subj._id).length;
        const m = allMastered.filter((x) => x.subject_id === subj._id).length;
        const tot = p + m;
        const rate = tot > 0 ? Math.round((m / tot) * 100) : 0;
        const color = SUBJECT_RING_COLORS[subj._id] || DONUT_COLORS[idx % DONUT_COLORS.length];
        return {
          _id: subj._id,
          name: subj.name,
          pending: p,
          mastered: m,
          rate,
          ringBg: `conic-gradient(${color} 0% ${rate}%, #E5E5EA ${rate}% 100%)`
        };
      });
    }

    // 薄弱知识点排行
    const rawKp = Array.isArray(stats && stats.knowledgeStats) ? stats.knowledgeStats : [];
    const maxKpCount = rawKp.length > 0 ? Math.max(1, Number(rawKp[0].count || 1)) : 1;
    const knowledgeList = rawKp.slice(0, 10).map((item, idx) => {
      const cnt = Number(item.count || 0);
      return {
        key: `${item.subject_id || 'all'}_${item.knowledge_point || idx}`,
        subject_id: item.subject_id || '',
        subjectName: subjectsMap[item.subject_id] || '',
        knowledge_point: item.knowledge_point || '综合知识点',
        count: cnt,
        barPct: Math.max(12, Math.round((cnt / maxKpCount) * 100))
      };
    });

    // 错因分布圆环图
    const rawReasons = Array.isArray(stats && stats.reasonStats) ? stats.reasonStats : [];
    const reasonTotal = rawReasons.reduce((sum, r) => sum + Number(r.count || 0), 0);
    let accPct = 0;
    const segments = [];
    const reasonList = rawReasons.map((item, idx) => {
      const color = DONUT_COLORS[idx % DONUT_COLORS.length];
      const count = Number(item.count || 0);
      const exactPct = reasonTotal > 0 ? (count / reasonTotal) * 100 : 0;
      const start = accPct;
      const end = idx === rawReasons.length - 1 ? 100 : Math.min(100, accPct + exactPct);
      accPct = end;
      segments.push(`${color} ${start.toFixed(1)}% ${end.toFixed(1)}%`);
      return {
        reason: item.reason || '其他',
        count,
        percent: typeof item.percent === 'number' ? item.percent : Math.round(exactPct),
        color
      };
    });

    const donutBg = segments.length > 0
      ? `conic-gradient(${segments.join(', ')})`
      : 'conic-gradient(#E5E5EA 0% 100%)';

    this.setData({
      kpi: {
        pending: pendingCount,
        mastered: masteredCount,
        masteryRate,
        stubborn: stubbornCount
      },
      progress: {
        totalMastered: Number(prog.totalMastered || 0),
        stubbornMastered: Number(prog.stubbornMastered || 0),
        todayMastered: Number(prog.todayMastered || 0),
        todayReviewed: Number(prog.todayReviewed || 0),
        streakDays: Number(prog.streakDays || 0)
      },
      barDays,
      subjectCards,
      knowledgeList,
      reasonList,
      reasonTotal,
      donutBg
    });
  },

  async onSubjectChange(e) {
    const idx = Number(e.detail.value || 0);
    const chosen = this.data.subjectOptions[idx] || { _id: 'all', name: '全部学科' };
    this.setData({
      selectedSubjectIndex: idx,
      selectedSubjectId: chosen._id
    });
    if (this.data.currentChild) {
      await this.refreshMetrics(this.data.currentChild._id, chosen._id, this.data.subjects);
    }
  },

  async onTapSubjectCard(e) {
    const sid = e.currentTarget.dataset.id;
    const nextId = this.data.selectedSubjectId === sid ? 'all' : sid;
    const idx = Math.max(0, this.data.subjectOptions.findIndex((s) => s._id === nextId));
    this.setData({
      selectedSubjectIndex: idx,
      selectedSubjectId: nextId
    });
    if (this.data.currentChild) {
      await this.refreshMetrics(this.data.currentChild._id, nextId, this.data.subjects);
    }
  },

  onTapKnowledge(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const item = this.data.knowledgeList[idx];
    if (!item) return;

    const app = getApp();
    if (app && app.globalData) {
      app.globalData.mistakeFilter = {
        subjectId: item.subject_id || (this.data.selectedSubjectId !== 'all' ? this.data.selectedSubjectId : ''),
        knowledgePoint: item.knowledge_point,
        status: 'pending',
        label: `知识点：${item.knowledge_point}`
      };
    }

    wx.switchTab({ url: '/pages/mistakes/index' });
  },

  onTapReason(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const item = this.data.reasonList[idx];
    if (!item) return;

    const app = getApp();
    if (app && app.globalData) {
      app.globalData.mistakeFilter = {
        subjectId: this.data.selectedSubjectId !== 'all' ? this.data.selectedSubjectId : '',
        reason: item.reason,
        label: `错因：${item.reason}`
      };
    }

    wx.switchTab({ url: '/pages/mistakes/index' });
  },

  goSettings() {
    wx.navigateTo({ url: '/pages/settings/index' });
  }
});
