// 知错智学 Mini Program App Shell

App({
  onLaunch() {
    let cloudReady = false;
    if (typeof wx !== 'undefined' && wx.cloud) {
      try {
        const envId = wx.getStorageSync('cloud_env_id') || '';
        wx.cloud.init({
          env: envId,
          traceUser: true
        });
        cloudReady = true;
      } catch (err) {
        console.warn('[知错智学] wx.cloud.init skipped:', err && err.message ? err.message : err);
      }
    }

    const familyCode = wx.getStorageSync('family_code') || '';
    const currentChildId = familyCode ? (wx.getStorageSync(`current_child_id_${familyCode}`) || '') : '';

    this.globalData.cloudReady = cloudReady;
    this.globalData.familyCode = familyCode;
    this.globalData.currentChildId = currentChildId;
  },

  globalData: {
    familyCode: '',
    currentChildId: '',
    mistakeFilter: null,
    cloudReady: false
  }
});
