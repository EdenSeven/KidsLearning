// 知错智学 Mini Program App Shell
// 后端为阿里云函数计算 FC（自定义域名 + 双口令），不再依赖微信云开发。
// 未配置服务地址时，utils/cloud-store.js 自动降级为纯本地存储模式。

const fcClient = require('./utils/fc-client.js');

App({
  onLaunch() {
    const familyCode = wx.getStorageSync('family_code') || '';
    const currentChildId = familyCode
      ? (wx.getStorageSync(`current_child_id_${familyCode}`) || '')
      : '';

    this.globalData.familyCode = familyCode;
    this.globalData.currentChildId = currentChildId;
    this.globalData.cloudReady = fcClient.isConfigured();
    this.globalData.fcBaseUrl = fcClient.getBaseUrl();
    this.globalData.fcRole = fcClient.getRole();

    const needsAuth = !familyCode || (Boolean(this.globalData.fcBaseUrl) && !fcClient.getToken());
    if (needsAuth && typeof wx.hideTabBar === 'function') {
      wx.hideTabBar({ animation: false, fail: () => {} });
    }
  },

  globalData: {
    familyCode: '',
    currentChildId: '',
    mistakeFilter: null,
    // cloudReady 保留字段名以兼容旧代码，含义变为「FC 云端已配置」
    cloudReady: false,
    fcBaseUrl: '',
    fcRole: ''
  }
});
