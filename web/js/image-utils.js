// 浏览器端图片等比压缩（<=1080px JPEG）、模拟试卷生成及草稿演算板控制器

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 将 File 或 Blob 压缩为宽度/高度不超过 maxEdge 的 JPEG DataURL
 */
export function compressImageFile(file, { maxEdge = 1080, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('解析图片失败'));
      img.onload = () => {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const estimatedBytes = Math.round(((dataUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4);

        resolve({
          dataUrl,
          width: targetW,
          height: targetH,
          originalBytes: file.size || estimatedBytes,
          compressedBytes: estimatedBytes
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 将现有 DataURL 顺时针旋转 90 度
 */
export function rotateDataUrl90(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('旋转失败'));
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.height;
      canvas.height = img.width;
      const ctx = canvas.getContext('2d');
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      const rotated = canvas.toDataURL('image/jpeg', 0.85);
      const estimatedBytes = Math.round(((rotated.length - 'data:image/jpeg;base64,'.length) * 3) / 4);
      resolve({
        dataUrl: rotated,
        width: canvas.width,
        height: canvas.height,
        compressedBytes: estimatedBytes
      });
    };
    img.src = dataUrl;
  });
}

/**
 * 生成一张逼真的“手写批改红叉试卷图”，便于在无摄像头的桌面端体验完整拍错题流程
 */
export function generateDemoExamPhoto(subjectName = '数学') {
  const pool = ['数学', '语文', '英语'];
  const pickedSubject = subjectName === 'random'
    ? pool[Math.floor(Math.random() * pool.length)]
    : subjectName;
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');

  // 纸张底色与淡淡横线
  ctx.fillStyle = '#FCFBF7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#EAE6DA';
  ctx.lineWidth = 1;
  for (let y = 90; y < 600; y += 44) {
    ctx.beginPath();
    ctx.moveTo(40, y);
    ctx.lineTo(920, y);
    ctx.stroke();
  }

  ctx.fillStyle = '#1F2937';
  ctx.font = 'bold 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`四年级${pickedSubject}单元测试卷（模拟拍照样例）`, 56, 62);

  ctx.font = '24px "PingFang SC", "Microsoft YaHei", sans-serif';
  if (pickedSubject === '语文') {
    ctx.fillText('3. 根据课文《西门豹治邺》填空：', 56, 134);
    ctx.fillText('   西门豹巧用妙计，假装说河神娶媳妇不满意，惩治了', 56, 178);
    ctx.fillText('   （ ）和（ ），破除了迷信。', 56, 222);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillText('老百姓   官员', 110, 222);
  } else if (pickedSubject === '英语') {
    ctx.fillText('4. Read and complete (看图/语境完成句子):', 56, 134);
    ctx.fillText('   — What subjects do you like, Bobby?', 56, 178);
    ctx.fillText('   — I like _______ (科学) and _______ (体育).', 56, 222);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillText('Sience                   PE', 190, 222);
  } else {
    ctx.fillText('5. 买 3 个足球和 4 个篮球一共用去 430 元，每个足球', 56, 134);
    ctx.fillText('   60 元，每个篮球多少元？（列表整理条件并解答）', 56, 178);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillText('解：430 - 60 = 370（元）   370 ÷ 4 = ... 算错了', 76, 270);
  }

  // 老师红笔批改圈与红叉
  ctx.strokeStyle = '#E11D48';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(260, 250, 120, 42, -0.05, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(760, 200);
  ctx.lineTo(830, 270);
  ctx.moveTo(830, 200);
  ctx.lineTo(760, 270);
  ctx.stroke();

  ctx.fillStyle = '#E11D48';
  ctx.font = 'bold 26px "PingFang SC", sans-serif';
  ctx.fillText('- 5分', 845, 250);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const estimatedBytes = Math.round(((dataUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4);
  return {
    dataUrl,
    demoSubject: pickedSubject,
    width: canvas.width,
    height: canvas.height,
    originalBytes: estimatedBytes * 6, // 模拟原手机照片 6 倍大小
    compressedBytes: estimatedBytes
  };
}

/**
 * 绑定孩子专注重做模式的草稿演算板（支持鼠标/触控/Apple Pencil）
 */
export function setupScratchpad(canvas) {
  const ctx = canvas.getContext('2d');
  let drawing = false;
  let mode = 'pen'; // 'pen' | 'red' | 'eraser'

  function getPoint(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    drawing = true;
    canvas.setPointerCapture(e.pointerId);
    const p = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = getPoint(e);
    if (mode === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = 18;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      const isLight = document.querySelector('meta[name="color-scheme"]')?.content === 'light';
      ctx.strokeStyle = mode === 'red' ? '#FB7185' : (isLight ? '#111827' : '#F8FAFC');
      ctx.lineWidth = 2.6;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  });

  const stop = () => {
    drawing = false;
    ctx.beginPath();
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);

  return {
    setMode(nextMode) {
      mode = nextMode;
    },
    clear() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  };
}


/**
 * 按归一化矩形 { x, y, w, h } (0~1) 从原图裁剪并压缩输出
 */
export function cropImageRegion(dataUrl, rectNorm, { maxEdge = 1080, quality = 0.86 } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('裁剪图片加载失败'));
    img.onload = () => {
      const sx = Math.max(0, Math.round(rectNorm.x * img.width));
      const sy = Math.max(0, Math.round(rectNorm.y * img.height));
      const sw = Math.max(16, Math.round(rectNorm.w * img.width));
      const sh = Math.max(16, Math.round(rectNorm.h * img.height));

      const scale = Math.min(1, maxEdge / Math.max(sw, sh));
      const dw = Math.max(1, Math.round(sw * scale));
      const dh = Math.max(1, Math.round(sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = dw;
      canvas.height = dh;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, dw, dh);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

      const croppedUrl = canvas.toDataURL('image/jpeg', quality);
      const compressedBytes = Math.round(((croppedUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4);
      resolve({
        dataUrl: croppedUrl,
        width: dw,
        height: dh,
        compressedBytes
      });
    };
    img.src = dataUrl;
  });
}

/**
 * 交互式区域框选控制器（支持拖动选框、四角手柄缩放、空白处拖拽新建选框）
 */
export function createCropController({ overlayEl, boxEl, infoEl }) {
  let rect = { x: 0.06, y: 0.14, w: 0.88, h: 0.56 };
  let action = null; // 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'draw'
  let startX = 0;
  let startY = 0;
  let startRect = null;
  let drawStarted = false;
  const MIN = 0.08;
  const EDGE_PX = 12;
  const DRAG_THRESHOLD_PX = 4;

  function render() {
    boxEl.style.left = `${(rect.x * 100).toFixed(2)}%`;
    boxEl.style.top = `${(rect.y * 100).toFixed(2)}%`;
    boxEl.style.width = `${(rect.w * 100).toFixed(2)}%`;
    boxEl.style.height = `${(rect.h * 100).toFixed(2)}%`;
    if (infoEl) {
      infoEl.textContent = `已框选区域 ${Math.round(rect.w * 100)}% × ${Math.round(rect.h * 100)}%`;
    }
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function toNorm(e) {
    const r = overlayEl.getBoundingClientRect();
    if (!r.width || !r.height) return { nx: 0, ny: 0 };
    return {
      nx: clamp((e.clientX - r.left) / r.width, 0, 1),
      ny: clamp((e.clientY - r.top) / r.height, 0, 1)
    };
  }

  // 四角把手贴边时可能被 overflow 裁掉一部分，或用户点在把手外侧几像素；
  // 这些位置统一按「最近的角」判为缩放，避免退化成「重选区域」。
  function nearestCorner(nx, ny) {
    const r = overlayEl.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const px = nx * r.width;
    const py = ny * r.height;
    const dLeft = Math.abs(px - rect.x * r.width);
    const dRight = Math.abs(px - (rect.x + rect.w) * r.width);
    const dTop = Math.abs(py - rect.y * r.height);
    const dBottom = Math.abs(py - (rect.y + rect.h) * r.height);
    if (Math.min(dLeft, dRight) > EDGE_PX || Math.min(dTop, dBottom) > EDGE_PX) return null;
    return (dTop <= dBottom ? 'n' : 's') + (dLeft <= dRight ? 'w' : 'e');
  }

  overlayEl.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('[data-handle]')?.dataset.handle;
    const insideBox = e.target.closest('#crop-box');
    const { nx, ny } = toNorm(e);
    startX = nx;
    startY = ny;
    startRect = { ...rect };
    drawStarted = false;

    if (handle) {
      action = handle;
    } else {
      const corner = nearestCorner(nx, ny);
      if (corner) action = corner;
      else if (insideBox) action = 'move';
      else action = 'draw';
    }
    // 纯点击不在 down 时改写选框：等真正拖动超过阈值才画新框，
    // 否则误触一下就会把原框缩成小点（看起来像「重选区域」）。
    overlayEl.setPointerCapture(e.pointerId);
  });

  overlayEl.addEventListener('pointermove', (e) => {
    if (!action || !startRect) return;
    const { nx, ny } = toNorm(e);
    const dx = nx - startX;
    const dy = ny - startY;

    if (action === 'draw' && !drawStarted) {
      const r = overlayEl.getBoundingClientRect();
      if (Math.hypot(dx * r.width, dy * r.height) < DRAG_THRESHOLD_PX) return;
      drawStarted = true;
    }

    if (action === 'move') {
      rect.x = clamp(startRect.x + dx, 0, 1 - startRect.w);
      rect.y = clamp(startRect.y + dy, 0, 1 - startRect.h);
    } else if (action === 'draw') {
      const x1 = Math.min(startX, nx);
      const y1 = Math.min(startY, ny);
      const x2 = Math.max(startX, nx);
      const y2 = Math.max(startY, ny);
      rect = {
        x: x1,
        y: y1,
        w: Math.max(0.02, x2 - x1),
        h: Math.max(0.02, y2 - y1)
      };
    } else {
      let { x, y, w, h } = startRect;
      const right = x + w;
      const bottom = y + h;
      if (action.includes('w')) {
        const nextX = clamp(nx, 0, right - MIN);
        w = right - nextX;
        x = nextX;
      }
      if (action.includes('e')) {
        w = clamp(nx - x, MIN, 1 - x);
      }
      if (action.includes('n')) {
        const nextY = clamp(ny, 0, bottom - MIN);
        h = bottom - nextY;
        y = nextY;
      }
      if (action.includes('s')) {
        h = clamp(ny - y, MIN, 1 - y);
      }
      rect = { x, y, w, h };
    }
    render();
  });

  const endDrag = () => {
    if (!action) return;
    if (action === 'draw' && drawStarted && (rect.w < MIN || rect.h < MIN)) {
      // 误触空白处时恢复为默认或最小可用框
      rect = {
        x: clamp(rect.x, 0, 1 - Math.max(rect.w, 0.3)),
        y: clamp(rect.y, 0, 1 - Math.max(rect.h, 0.2)),
        w: Math.max(rect.w, 0.3),
        h: Math.max(rect.h, 0.2)
      };
      render();
    }
    action = null;
    startRect = null;
    drawStarted = false;
  };

  overlayEl.addEventListener('pointerup', endDrag);
  overlayEl.addEventListener('pointercancel', endDrag);

  render();

  return {
    getRect() {
      return { ...rect };
    },
    selectAll() {
      rect = { x: 0, y: 0, w: 1, h: 1 };
      render();
    },
    resetDefault() {
      rect = { x: 0.06, y: 0.14, w: 0.88, h: 0.56 };
      render();
    }
  };
}
