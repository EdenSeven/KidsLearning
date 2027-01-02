// 可配置 AI 服务引擎：支持直连 OpenAI 兼容大模型 API 与本地免 Key 演示模式

import { store } from './store.js?v=115';

// GitHub Pages 等纯静态站点无法在浏览器里直连第三方大模型 API：
// 带 Authorization 的请求必然触发 CORS 预检，而多数大模型网关不返回 Access-Control-Allow-Origin。
// 项目自带的 /api/ai-proxy（server/index.js、dev-server.js）即为解决此问题，
// 在「系统设置 → 数据备份与云端同步」填入服务端地址即可启用。
const CORS_PROXY_HINT = '静态站点（如 GitHub Pages）无法在浏览器里直连大模型 API（CORS 限制）。请在「系统设置 → 数据备份与云端同步」填写服务端接口地址并用家庭口令解锁，或切换到「云端托管代理模式 / 本地演示模式」。';
const AUTH_HINT = '服务端 AI 代理需要家庭口令：请在「系统设置 → 数据备份与云端同步」填写口令并解锁后重试。';

function proxyAiRequest(apiBase, { targetUrl, method = 'POST', apiKey, payload, signal } = {}) {
  return fetch(`${apiBase}/api/ai-proxy`, {
    method: 'POST',
    credentials: 'include',
    headers: store._apiHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ targetUrl, method, apiKey, payload }),
    ...(signal ? { signal } : {})
  });
}

export const AI_PRESETS = {
  dashscope: {
    label: '阿里云百炼（通义千问）',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-vl-max', 'qwen-plus', 'qwen-max'],
    note: '国内直连、支持视觉识图与 JSON 模式，性价比高。'
  },
  deepseek: {
    label: 'DeepSeek 官方',
    apiUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    note: '推理分析强；注意 DeepSeek 官方接口暂不支持图片输入。'
  },
  ark: {
    label: '火山引擎（豆包）',
    apiUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-1-5-vision-pro-32k', 'doubao-1-5-pro-32k'],
    note: '需在控制台填写对应推理接入点 Endpoint ID 或模型名。'
  },
  xiaomi: {
    label: '小米 MiMo',
    apiUrl: 'https://api.xiaomimimo.com/v1',
    models: ['mimo-v2.6-pro', 'mimo-v2.6-flash', 'mimo-v2.5-pro'],
    note: '支持小米开放平台按量 Key（sk-）；Token Plan 套餐请将 URL 改为 https://token-plan-cn.xiaomimimo.com/v1。'
  },
  hunyuan: {
    label: '腾讯混元',
    apiUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    models: ['hunyuan-vision', 'hunyuan-turbos-latest'],
    note: '腾讯云混元 OpenAI 兼容接口，支持视觉识图（hunyuan-vision）与高速推理（hunyuan-turbos-latest）。'
  },
  tokenhub: {
    label: '腾讯 TokenHub（混元 MaaS）',
    apiUrl: 'https://tokenhub.tencentmaas.com/v1',
    models: ['hy4-flash'],
    note: '腾讯云 MaaS 汇聚接口；hy4-flash 等推理模型会先输出思考链，本项目已自动加大输出预算并支持截断重试。模型名以控制台实际可用列表为准。'
  },
  openai: {
    label: 'OpenAI / 兼容中转站',
    apiUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o'],
    note: '支持标准 OpenAI Chat Completions 与视觉格式。'
  }
};

function extractJsonObject(rawText) {
  const cleaned = String(rawText || '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error('模型未返回有效 JSON 结构');
  }
  const slice = candidate.slice(firstBrace, lastBrace + 1);
  try {
    return JSON.parse(slice);
  } catch {
    const repaired = slice
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/[\u0000-\u001F]+/g, (ch) => (ch === '\n' || ch === '\r' || ch === '\t' ? ' ' : ''));
    try {
      return JSON.parse(repaired);
    } catch (err) {
      throw new Error(`模型返回的 JSON 格式有误（${err.message}），请重试或切换更稳定的推理模型`);
    }
  }
}

// 推理模型（混元 hy4-flash、DeepSeek reasoner 等）会先输出 reasoning_content 思考链，再输出正文 content。
// max_tokens 太小会让它把预算全花在思考上：finish_reason === 'length'、content 为空字符串，
// 此时即便请求成功也拿不到任何结构化结果。结构化 JSON 任务统一抬高预算，若仍被截断再自动加重试一次。
const MIN_JSON_OUTPUT_TOKENS = 6000;
const MAX_OUTPUT_TOKENS = 12000;
const REASONING_EMPTY_HINT = '推理模型把输出预算全部用于思考，未生成正文。已自动加大预算重试仍未成功，建议换用非思考模型（如 qwen-plus / hunyuan-turbos-latest）或缩小裁剪范围后重试';

// 已录入题干可能内嵌 <img src="data:image/...;base64,...">（补裁原卷配图）。
// 纠错必须让模型看到原图，但这串 base64 绝不能当文本塞进 prompt：既撑大输入，
// 又会因输出要求「保留 <img>」逼模型原样回吐数万字符 → finish_reason:'length' →
// 自动翻倍预算重试 → 必然超时。正确口径：文本里只留 [题目配图] 占位符，
// 原图以 OpenAI 兼容 image_url 视觉输入单独传入；输出仍禁止 <img>/base64，
// 由前端两处纠错入口的 figMatch 自动补回。
const INLINE_BASE64_IMG_RE = /<img\b[^>]*\bsrc=["'](data:image\/[^"']+;base64,[^"']+)["'][^>]*>/gi;
function stripInlineBase64Images(html) {
  return String(html || '').replace(INLINE_BASE64_IMG_RE, '[题目配图]');
}
function collectInlineBase64Images(...htmls) {
  const found = [];
  for (const html of htmls) {
    for (const match of String(html || '').matchAll(INLINE_BASE64_IMG_RE)) {
      if (match[1] && !found.includes(match[1])) found.push(match[1]);
    }
  }
  return found;
}
// 单次请求最多附带 3 张图，避免请求体过大拖慢上游推理
const MAX_REFINE_IMAGES = 3;

async function callOpenAICompatible({ apiUrl, apiKey, model, modelType = 'text', messages, jsonMode = false, maxTokens = 1600, timeoutMs = 115000, allowReasoningFallback = false }) {
  const cfg = store.getAiConfig();
  const useProxy = cfg.mode === 'server' || (!apiKey && cfg.mode === 'api' && cfg.activeProfileId && store.syncEnabled);
  const endpoint = `${String(apiUrl || '').replace(/\/+$/, '')}/chat/completions`;
  const cleanKey = String(apiKey || '').trim();
  if (!useProxy) {
    if (!apiUrl || !cleanKey || !model) {
      throw new Error('请先在左侧「大模型配置」填写接口地址、API Key 和模型名称');
    }
    if (/[^\x00-\xff]/.test(cleanKey)) {
      throw new Error('API Key 包含中文或全角特殊字符，请检查是否粘贴了多余文字或标点。');
    }
  }
  const apiBase = store._apiBase();
  const hasProxyBase = /^https?:\/\//i.test(apiBase);
  // max_tokens 只是上限，普通模型不受影响；推理模型需要额外预算才能写完 JSON。
  let budget = jsonMode ? Math.max(maxTokens, MIN_JSON_OUTPUT_TOKENS) : maxTokens;

  const sendOnce = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (useProxy) {
        try {
          return await fetch(`${store._apiBase()}/api/ai/chat`, {
            method: 'POST',
            credentials: 'include',
            headers: store._apiHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ modelType, messages, jsonMode, maxTokens: budget, temperature: 0.3, ...(cfg.mode === 'api' ? { profileId: cfg.activeProfileId, model } : {}) }),
            signal: controller.signal
          });
        } catch (err) {
          if (err?.name === 'AbortError') {
            throw new Error(`云端模型请求超时（>${Math.round(timeoutMs / 1000)}秒），请稍后重试`);
          }
          throw new Error(`云端代理请求失败：${err.message}`);
        }
      }

      const body = {
        model,
        messages,
        temperature: 0.3,
        max_tokens: budget,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
      };
      // 填了外部服务地址就说明已有可用代理：跨域直连注定被 CORS 拦截，直接走代理，
      // 避免先发一次必失败的预检请求、也避免控制台留下一句裸 CORS 报错。
      const direct = () => fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cleanKey}`
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const viaProxy = () => proxyAiRequest(apiBase, {
        targetUrl: endpoint, method: 'POST', apiKey: cleanKey, payload: body, signal: controller.signal
      });

      try {
        return hasProxyBase ? await viaProxy() : await direct();
      } catch (err) {
        if (err?.name === 'AbortError') {
          throw new Error(`请求超时（>${Math.round(timeoutMs / 1000)}秒），建议在「大模型配置」切换更快的模型（如 mimo-v2.6-flash / qwen-plus）`);
        }
        if (hasProxyBase) {
          throw new Error(`服务端 AI 代理请求失败：${err.message}。${CORS_PROXY_HINT}`);
        }
        // 同源部署（_apiBase() === '.'）仍先直连，被 CORS 拦截后回退同源 /api/ai-proxy
        try {
          return await viaProxy();
        } catch {
          throw new Error(CORS_PROXY_HINT);
        }
      }
    } finally {
      clearTimeout(timer);
    }
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await sendOnce();
    if (!useProxy && res.status === 401) {
      throw new Error(AUTH_HINT);
    }
    if (!useProxy && hasProxyBase && (res.status === 404 || res.status === 405)) {
      throw new Error(`服务端未找到 AI 代理接口 /api/ai-proxy（HTTP ${res.status}）。${CORS_PROXY_HINT}`);
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let hint = errText.slice(0, 180);
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.error) hint = String(parsed.error).slice(0, 180);
      } catch { /* 非 JSON 错误页（如 FC 超时）保留原文 */ }
      const hasImagePart = Array.isArray(messages) && messages.some((m) => Array.isArray(m?.content)
        && m.content.some((part) => part?.type === 'image_url'));
      if (hasImagePart && (res.status === 400 || res.status === 422)) {
        hint += '。当前模型可能不支持图片输入，请在「大模型配置」切换视觉模型（如 qwen-vl-max / hunyuan-vision）后重试';
      }
      throw new Error(`API 返回错误 (${res.status})：${hint}`);
    }

    const data = await res.json();
    const choice = data?.choices?.[0] || {};
    const message = choice.message;
    const content = message?.content;
    const reasoning = message?.reasoning_content;
    const truncated = choice.finish_reason === 'length';

    // content 有值且不是「JSON 被截断」才算成功；截断的 JSON 解析必然失败，不如直接重试
    if (content && !(truncated && jsonMode)) return content;
    // 连通性测试允许直接拿思考链当成功结果，不触发重试
    if (allowReasoningFallback && reasoning) return reasoning;
    // 思考链吃光预算 → 自动加大输出上限再试一次
    if (truncated && budget < MAX_OUTPUT_TOKENS) {
      budget = Math.min(budget * 2, MAX_OUTPUT_TOKENS);
      continue;
    }
    if (reasoning) throw new Error(REASONING_EMPTY_HINT);
    throw new Error('模型返回内容为空');
  }
  throw new Error('模型返回内容为空');
}

export async function fetchProviderModels({ apiUrl, apiKey }) {
  if (!apiUrl || !apiKey) {
    throw new Error('请先填写 API Base URL 和 API Key');
  }
  const endpoint = `${apiUrl.replace(/\/+$/, '')}/models`;
  const apiBase = store._apiBase();
  const hasProxyBase = /^https?:\/\//i.test(apiBase);
  const viaProxy = () => proxyAiRequest(apiBase, { targetUrl: endpoint, method: 'GET', apiKey });
  let res;
  try {
    res = hasProxyBase
      ? await viaProxy()
      : await fetch(endpoint, { headers: { Authorization: `Bearer ${apiKey}` } });
  } catch {
    if (hasProxyBase) throw new Error(CORS_PROXY_HINT);
    try {
      res = await viaProxy();
    } catch {
      throw new Error(CORS_PROXY_HINT);
    }
  }
  if (res.status === 401) throw new Error(AUTH_HINT);
  if (!res.ok) {
    throw new Error(`接口返回 ${res.status}，请手动输入模型列表`);
  }
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data.map((item) => item.id).filter(Boolean) : [];
  if (list.length === 0) throw new Error('接口未返回模型列表，请手动填写');
  return list;
}

export async function testAiConnection(cfg) {
  const start = performance.now();
  const reply = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.activeModel || cfg.models?.[0] || cfg.textModel || cfg.visionModel,
    messages: [{ role: 'user', content: '请回复 OK 两个字母即可。' }],
    jsonMode: false,
    maxTokens: 512,
    allowReasoningFallback: true
  });
  const ms = Math.round(performance.now() - start);
  return { ok: true, latencyMs: ms, preview: reply.slice(0, 30) };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickDemoRecognition({ demoSubjectHint, child, subjects, chapters }) {
  const targetSubjName = demoSubjectHint || '数学';

  const subject = subjects.find((s) => s.name === targetSubjName) || subjects[0];
  const scopedChapters = chapters.filter(
    (c) => c.grade === child.current_grade && c.semester === child.current_semester && c.subject_id === subject._id
  );
  const pickChap = (kw) =>
    scopedChapters.find((c) => c.title.includes(kw)) || scopedChapters[0] || { _id: 'chap_custom', title: '综合/跨单元拓展' };

  if (subject.name === '语文') {
    const chap = pickChap('第八');
    return {
      subject_id: subject._id,
      knowledge_point: '课文内容理解',
      chapter_id: chap._id,
      chapter_title: chap.title,
      error_reason: subject.error_reasons[1] || subject.error_reasons[0],
      stuck_tags: ['人物角色混淆', '课文细节记忆偏差'],
      difficulty: '中等',
      ai_detected: true,
      question_md: `根据课文《西门豹治邺》内容填空：\n\n西门豹巧用妙计，假装说河神娶媳妇不满意，惩治了（ ）和（ ），破除了迷信。`,
      wrong_note: '将故事中的反面角色“巫婆”与“官绅”写成了“老百姓”和“官员”。',
      analysis_md: `### 【错因点拨】\n混淆了故事里的受害者与施害者：西门豹惩罚的是装神弄鬼的**巫婆**与欺压百姓的**官绅（头子）**。\n\n### 【正确解答】\n依次填写：**巫婆**、**官绅（头子）**。`,
      variant_question_md: `想一想：西门豹为什么不直接抓人，而要假装去送新娘？`,
      variant_answer_md: `**参考答案**：为了当众揭穿巫婆和官绅骗钱害人的把戏，让老百姓亲眼看清真相，从而彻底破除迷信。`
    };
  }

  if (subject.name === '英语') {
    const chap = pickChap('Unit 1');
    return {
      subject_id: subject._id,
      knowledge_point: '词汇拼写与词义',
      chapter_id: chap._id,
      chapter_title: chap.title,
      error_reason: subject.error_reasons[0],
      stuck_tags: ['字母组合漏拼'],
      difficulty: '基础',
      ai_detected: true,
      question_md: `根据中文提示完成句子：\n\n— What subjects do you like, Bobby?\n— I like _______ (科学) and _______ (体育).`,
      wrong_note: 'Science 漏写了字母 c，拼成了 Sience。',
      analysis_md: `### 【错因点拨】\n\`Science\` 中的 \`sc-\` 组合容易漏拼，记住词根 \`sci-\`（科学）+ \`-ence\`。\n\n### 【正确解答】\n**Science** ；**PE**`,
      variant_question_md: `补全单词并翻译：\`M__s__c\`（音乐）和 \`__rt\`（美术）`,
      variant_answer_md: `**参考答案**：**Music**（音乐）、**Art**（美术）。`
    };
  }

  const chap = pickChap('策略');

  return {
    subject_id: subject._id,
    knowledge_point: '数量关系（归一/归总）',
    chapter_id: chap._id,
    chapter_title: chap.title,
    error_reason: '数量关系卡壳',
    stuck_tags: ['漏乘总价数量', '列表对齐缺失'],
    difficulty: '中等',
    ai_detected: true,
    question_md: `买 \`3\` 个足球和 \`4\` 个篮球一共用去 \`430\` 元，每个足球 \`60\` 元，每个篮球多少元？（先列表整理条件，再列式解答）`,
    wrong_note: '算总价时只减去了 1 个足球的价钱 60 元，漏乘了足球个数 3。',
    analysis_md: `### 【错因点拨】\n先用列表法把数量与单价对齐，就不会漏掉“\`3\` 个足球的总价”。\n\n| 球类 | 数量（个） | 单价（元） |\n| :---: | :---: | :---: |\n| 足球 | 3 | 60 |\n| 篮球 | 4 | ？ |\n\n### 【正确解答步骤】\n1. \`3\` 个足球总价：\`60 × 3 = 180\`（元）\n2. \`4\` 个篮球总价：\`430 - 180 = 250\`（元）\n   *(注：按本题计算为 \`250 ÷ 4 = 62.5\` 元)*`,
    variant_question_md: `买 \`4\` 支钢笔和 \`3\` 本笔记本共用去 \`96\` 元，每支钢笔 \`15\` 元，每本笔记本多少元？`,
    variant_answer_md: `**参考答案**：**12 元**\n\n**点拨**：\`(96 - 15 × 4) ÷ 3 = (96 - 60) ÷ 3 = 36 ÷ 3 = 12\`（元）。`,
    standard_answers: [
      { label: '每个篮球价格', answer: '62.5', unit: '元' }
    ]
  };
}

/**
 * 1. AI 拍图自动识科、提取知识点与结构化错题
 */
export async function recognizeMistakeImage({ imageDataUrl, demoSubjectHint, child, subjects, chapters }) {
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api' && cfg.mode !== 'server') {
    await delay(1300);
    return pickDemoRecognition({ demoSubjectHint, child, subjects, chapters });
  }

  const subjectDict = subjects.map((s) => ({
    subject_id: s._id,
    name: s.name,
    error_reasons: s.error_reasons,
    knowledge_points: s.knowledge_points
  }));
  const candidateChapters = chapters
    .filter((c) => c.grade === child.current_grade && c.semester === child.current_semester)
    .map((c) => ({ chapter_id: c._id, subject_id: c.subject_id, title: c.title }));

  const prompt = `你是一位资深中国中小学教师。请识别图片中的错题并严格返回 JSON 对象（不要输出多余解释）：
学生档案：${child.current_grade}${child.current_semester}，教材：${JSON.stringify(child.textbooks || {})}。
请自动识别图片属于数学、语文还是英语中的哪一科，并输出对应 subject_id。

候选学科、知识点与错因字典：
${JSON.stringify(subjectDict)}

当前学期候选单元列表：
${JSON.stringify(candidateChapters)}

必须输出以下字段的 JSON：
{
  "subject_id": "从候选学科中选择匹配的 subject_id",
  "knowledge_point": "具体的核心知识点（例如：数量关系（归一/归总）、倍数关系、试商与调商、勾股定理、文言文实词、时间介词；优先复用候选 knowledge_points，若不在其中请概括一个精准的短知识点名）",
  "chapter_id": "从候选单元中选择最匹配的 chapter_id（没有则空字符串）",
  "chapter_title": "匹配的单元标题",
  "error_reason": "必须严格从对应学科的 error_reasons 中选择 1 项",
  "stuck_tags": ["1-3个不超过8字的精细思维卡点标签，例如：试商偏大未调商、边界词漏读、漏求单一量、时间介词混用"],
  "difficulty": "基础 | 中等 | 拔高",
  "question_md": "干净无涂改的题干富文本 HTML（使用 <p><strong><u><table><pre><code> 等语义标签；乘除用 × ÷，角度用 °，禁止出现'见下图'字样，若有图请用文字或表格精确描述）",
  "wrong_note": "一句话概括孩子错在哪里",
  "analysis_md": "包含【错因点拨】与【正确解答步骤】的简洁富文本 HTML（如 <h4>【错因点拨】</h4><p>...</p>）",
  "variant_question_md": "1道同知识点同类变式题题干富文本 HTML",
  "variant_answer_md": "变式题参考答案与点拨富文本 HTML",
  "standard_answers": [
    { "label": "简短问题标签（如：第1问/答案）", "answer": "简明标准答案（不含多余解释，如：129 或 B 或 小女儿）", "unit": "单位（如：下、元、人，无则空字符串）" }
  ]
}`;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.visionModel,
    modelType: 'vision',
    jsonMode: true,
    maxTokens: 2000,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageDataUrl } }
        ]
      }
    ]
  });

  const parsed = extractJsonObject(raw);
  const matchedSubj = subjects.find((s) => s._id === parsed.subject_id) || subjects[0];
  return {
    subject_id: matchedSubj._id,
    knowledge_point: (parsed.knowledge_point || '综合知识点').trim(),
    chapter_id: parsed.chapter_id || '',
    chapter_title: parsed.chapter_title || '综合/跨单元拓展',
    error_reason: parsed.error_reason || matchedSubj.error_reasons[0],
    stuck_tags: Array.isArray(parsed.stuck_tags)
      ? parsed.stuck_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 3)
      : [],
    difficulty: parsed.difficulty || '中等',
    ai_detected: true,
    question_md: parsed.question_md || '题干解析失败，请点击编辑补充。',
    wrong_note: parsed.wrong_note || '',
    analysis_md: parsed.analysis_md || '',
    variant_question_md: parsed.variant_question_md || '',
    variant_answer_md: parsed.variant_answer_md || '',
    standard_answers: Array.isArray(parsed.standard_answers)
      ? parsed.standard_answers
          .map((a, idx) => ({
            label: String(a?.label || `第 ${idx + 1} 问`).trim(),
            answer: String(a?.answer ?? '').trim(),
            unit: String(a?.unit || '').trim()
          }))
          .filter((a) => a.answer)
      : []
  };
}

export async function refineMistakeWithAi({ currentMistake, instruction, imageDataUrl = '', child, subjects, syncVariant = true }) {
  const cleanInstruction = String(instruction || '').trim();
  if (!cleanInstruction) {
    throw new Error('请先输入纠错要求');
  }
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api' && cfg.mode !== 'server') {
    await delay(800);
    const noteSuffix = `已按要求「${cleanInstruction}」重新分析`;
    return {
      ...currentMistake,
      wrong_note: currentMistake.wrong_note || noteSuffix,
      analysis_md: `${currentMistake.analysis_md || ''}<p><strong>【AI 纠错补充】</strong>${noteSuffix}，请结合题目条件核对关键步骤与标准答案。</p>`,
      ...(syncVariant
        ? {
            variant_question_md: currentMistake.variant_question_md || '<p>【巩固变式】请根据修正后的题型条件独立完成同类练习。</p>',
            variant_answer_md: currentMistake.variant_answer_md || '<p>【变式解答】先提取已知量并列出等量关系，再分步计算检验。</p>'
          }
        : {
            variant_question_md: currentMistake.variant_question_md || '',
            variant_answer_md: currentMistake.variant_answer_md || ''
          })
    };
  }

  const subjectDict = (subjects || []).map((s) => ({
    subject_id: s._id,
    name: s.name,
    error_reasons: s.error_reasons
  }));

  const variantRule = syncVariant
    ? '1. 若用户的修改影响了题目条件或答案，请同步更新 standard_answers、analysis_md，并重新生成贴合修正后题意的 variant_question_md / variant_answer_md。'
    : '1. 若用户的修改影响了题目条件或答案，请同步更新 standard_answers 与 analysis_md；本次无需重新生成变式题，variant_question_md 与 variant_answer_md 请原样保留或留空。';

  const prompt = `你是一位资深中国中小学教师。用户对一道错题发现识别、错因或解析有误，请严格按照用户的【纠错要求】修改并重新校验题目、错因、解析、标准答案，返回完整 JSON 对象（不要输出多余解释）。

学生档案：${child?.current_grade || ''}${child?.current_semester || ''}
候选学科与错因字典：
${JSON.stringify(subjectDict)}

题目原图已作为图片输入一并提供，请结合图片核对题干中的数字、选项与图形信息；文本中的 [题目配图] 即对应这些图片。

当前已录入内容：
${JSON.stringify({
  subject_id: currentMistake.subject_id,
  knowledge_point: currentMistake.knowledge_point,
  error_reason: currentMistake.error_reason,
  difficulty: currentMistake.difficulty,
  question_md: stripInlineBase64Images(currentMistake.question_md),
  wrong_note: currentMistake.wrong_note,
  standard_answers: currentMistake.standard_answers,
  analysis_md: stripInlineBase64Images(currentMistake.analysis_md),
  ...(syncVariant
    ? {
        variant_question_md: stripInlineBase64Images(currentMistake.variant_question_md),
        variant_answer_md: stripInlineBase64Images(currentMistake.variant_answer_md)
      }
    : {})
})}

用户的纠错要求：
${cleanInstruction}

输出要求：
${variantRule}
2. 未被要求修改的字段尽量保持原样；题干中若出现 [题目配图] 占位符请原样保留，不要输出任何 <img> 标签、data:image 或 base64 内容（原图由系统自动补回）。
3. 必须严格输出包含以下字段的 JSON：
{
  "subject_id": "匹配的 subject_id",
  "knowledge_point": "知识点名称",
  "error_reason": "从对应学科 error_reasons 中选择 1 项",
  "difficulty": "基础 | 中等 | 拔高",
  "question_md": "修正后的题干富文本 HTML",
  "wrong_note": "修正后的一句话错因概括",
  "analysis_md": "修正后的解析富文本 HTML",
  ${syncVariant ? '"variant_question_md": "同类变式题富文本 HTML",\n  "variant_answer_md": "变式题参考答案富文本 HTML",' : ''}
  "standard_answers": [
    { "label": "简短问题标签", "answer": "简明标准答案", "unit": "单位（无则空字符串）" }
  ]
}`;

  // 已入库错题的详情页「AI 重新分析」没有裁剪草稿，只有题干富文本里的内联配图，
  // 必须从这里把图取出来作为视觉输入，否则模型是在盲改。
  const inlineImages = collectInlineBase64Images(
    currentMistake.question_md,
    currentMistake.analysis_md,
    ...(syncVariant ? [currentMistake.variant_question_md, currentMistake.variant_answer_md] : [])
  );
  const visionImages = [];
  for (const url of [imageDataUrl, ...inlineImages]) {
    if (url && String(url).startsWith('data:image/') && !visionImages.includes(url)) {
      visionImages.push(url);
    }
    if (visionImages.length >= MAX_REFINE_IMAGES) break;
  }

  const useVision = visionImages.length > 0;
  const content = useVision
    ? [
        { type: 'text', text: prompt },
        ...visionImages.map((url) => ({ type: 'image_url', image_url: { url } }))
      ]
    : prompt;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: useVision ? (cfg.visionModel || cfg.textModel) : cfg.textModel,
    modelType: useVision ? 'vision' : 'text',
    jsonMode: true,
    maxTokens: 2400,
    messages: [{ role: 'user', content }]
  });

  const parsed = extractJsonObject(raw);
  const matchedSubj = (subjects || []).find((s) => s._id === parsed.subject_id || s._id === currentMistake.subject_id) || subjects?.[0];
  return {
    subject_id: matchedSubj?._id || currentMistake.subject_id,
    knowledge_point: String(parsed.knowledge_point || currentMistake.knowledge_point || '综合知识点').trim(),
    error_reason: parsed.error_reason || currentMistake.error_reason || matchedSubj?.error_reasons?.[0] || '',
    difficulty: parsed.difficulty || currentMistake.difficulty || '中等',
    question_md: parsed.question_md || currentMistake.question_md || '',
    wrong_note: parsed.wrong_note ?? currentMistake.wrong_note ?? '',
    analysis_md: parsed.analysis_md ?? currentMistake.analysis_md ?? '',
    variant_question_md: parsed.variant_question_md ?? currentMistake.variant_question_md ?? '',
    variant_answer_md: parsed.variant_answer_md ?? currentMistake.variant_answer_md ?? '',
    standard_answers: Array.isArray(parsed.standard_answers)
      ? parsed.standard_answers
          .map((a, idx) => ({
            label: String(a?.label || `第 ${idx + 1} 问`).trim(),
            answer: String(a?.answer ?? '').trim(),
            unit: String(a?.unit || '').trim()
          }))
          .filter((a) => a.answer)
      : (currentMistake.standard_answers || [])
  };
}

/**
 * 从已有错题题干与解析中提取简明标准答案，用于详情页互动自测判分
 */
export async function extractStandardAnswers({ mistake }) {
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api' && cfg.mode !== 'server') {
    await delay(500);
    const text = `${mistake.question_md || ''}\n${mistake.analysis_md || ''}`;
    const eqMatches = [...text.matchAll(/=\s*([0-9]+(?:\.[0-9]+)?)/g)].map((m) => m[1]);
    if (eqMatches.length > 0) {
      return [{ label: '计算结果', answer: eqMatches[eqMatches.length - 1], unit: '' }];
    }
    return [{ label: '参考答案', answer: '待补充', unit: '' }];
  }

  const prompt = `请根据以下错题的题干与标准解析，提取可用于学生自测核对的简明标准答案列表，严格返回 JSON 对象：
{
  "standard_answers": [
    { "label": "小问或空位说明（如：第1问）", "answer": "纯答案值（如：129、A、at）", "unit": "单位（如：下、元，无则空字符串）" }
  ]
}
若本题为纯主观论述题/作文题无法客观比对，请返回 {"standard_answers": []}。

题干：
${toPlainSnippet(mistake.question_md, 600)}

解析：
${toPlainSnippet(mistake.analysis_md, 800)}`;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.textModel,
    modelType: 'text',
    jsonMode: true,
    maxTokens: 500,
    messages: [{ role: 'user', content: prompt }]
  });
  const parsed = extractJsonObject(raw);
  return Array.isArray(parsed.standard_answers)
    ? parsed.standard_answers
        .map((a, idx) => ({
          label: String(a?.label || `第 ${idx + 1} 问`).trim(),
          answer: String(a?.answer ?? '').trim(),
          unit: String(a?.unit || '').trim()
        }))
        .filter((a) => a.answer)
    : [];
}

function toPlainSnippet(raw, maxLen = 80) {
  const text = String(raw || '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' [图形] ')
    .replace(/<img[^>]*>/gi, ' [图片] ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

function buildDiagnosisAnalytics(mistakes, subjectsMap) {
  const activeList = mistakes.filter((m) => m.status === 'pending');
  const masteredCount = mistakes.length - activeList.length;
  const now = Date.now();
  const dayMs = 86400000;

  const subjectStatsMap = new Map();
  const kpStatsMap = new Map();
  const stuckTagStatsMap = new Map();
  const reasonCounts = new Map();
  const difficultyCounts = new Map();
  let stubbornCount = 0;
  let recent7dCount = 0;
  let taggedPendingCount = 0;

  for (const m of mistakes) {
    const subjName = subjectsMap.get(m.subject_id) || '未知学科';
    if (!subjectStatsMap.has(subjName)) {
      subjectStatsMap.set(subjName, { subject: subjName, pending: 0, mastered: 0 });
    }
    const sStat = subjectStatsMap.get(subjName);
    if (m.status === 'pending') sStat.pending += 1;
    else sStat.mastered += 1;

    const kp = m.knowledge_point || '综合知识点';
    if (!kpStatsMap.has(kp)) {
      kpStatsMap.set(kp, {
        knowledge_point: kp,
        subject: subjName,
        pending: 0,
        mastered: 0,
        stubborn_count: 0,
        review_sum: 0,
        reasons: new Map()
      });
    }
    const kStat = kpStatsMap.get(kp);
    if (m.status === 'pending') {
      kStat.pending += 1;
      const rc = Number(m.review_count || 0);
      kStat.review_sum += rc;
      if (rc >= 1) {
        kStat.stubborn_count += 1;
        stubbornCount += 1;
      }
      const reason = m.error_reason || '未分类';
      kStat.reasons.set(reason, (kStat.reasons.get(reason) || 0) + 1);
      reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1);

      const tags = Array.isArray(m.stuck_tags) ? m.stuck_tags.filter(Boolean) : [];
      if (tags.length > 0) {
        taggedPendingCount += 1;
        for (const tag of tags) {
          if (!stuckTagStatsMap.has(tag)) {
            stuckTagStatsMap.set(tag, {
              tag,
              count: 0,
              stubborn_count: 0,
              knowledge_points: new Set()
            });
          }
          const tStat = stuckTagStatsMap.get(tag);
          tStat.count += 1;
          if (rc >= 1) tStat.stubborn_count += 1;
          tStat.knowledge_points.add(kp);
        }
      }

      const diff = m.difficulty || '中等';
      difficultyCounts.set(diff, (difficultyCounts.get(diff) || 0) + 1);

      if (m.created_at && now - new Date(m.created_at).getTime() <= 7 * dayMs) {
        recent7dCount += 1;
      }
    } else {
      kStat.mastered += 1;
    }
  }

  const kpRanking = [...kpStatsMap.values()]
    .filter((k) => k.pending > 0)
    .sort((a, b) => b.pending - a.pending || b.stubborn_count - a.stubborn_count)
    .map((k) => ({
      knowledge_point: k.knowledge_point,
      subject: k.subject,
      pending: k.pending,
      mastered: k.mastered,
      stubborn_count: k.stubborn_count,
      avg_review_count: Number((k.review_sum / k.pending).toFixed(1)),
      top_reasons: [...k.reasons.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([r, c]) => `${r}(${c})`)
    }));

  const stuckTagRanking = [...stuckTagStatsMap.values()]
    .sort((a, b) => b.count - a.count || b.stubborn_count - a.stubborn_count)
    .slice(0, 15)
    .map((t) => ({
      tag: t.tag,
      count: t.count,
      stubborn_count: t.stubborn_count,
      knowledge_points: [...t.knowledge_points].slice(0, 3)
    }));

  const reasonDistribution = [...reasonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => ({
      reason,
      count,
      pct: activeList.length ? Math.round((count / activeList.length) * 100) : 0
    }));

  return {
    overview: {
      total_scoped: mistakes.length,
      total_pending: activeList.length,
      total_mastered: masteredCount,
      mastery_rate: mistakes.length ? `${Math.round((masteredCount / mistakes.length) * 100)}%` : '0%',
      stubborn_pending: stubbornCount,
      recent_7d_pending: recent7dCount,
      tagged_pending_count: taggedPendingCount
    },
    subject_breakdown: [...subjectStatsMap.values()].map((s) => ({
      ...s,
      mastery_rate: s.pending + s.mastered ? `${Math.round((s.mastered / (s.pending + s.mastered)) * 100)}%` : '0%'
    })),
    top_stuck_tags: stuckTagRanking,
    top_weak_knowledge_points: kpRanking.slice(0, 15),
    error_reason_distribution: reasonDistribution,
    difficulty_distribution: Object.fromEntries(difficultyCounts)
  };
}

function selectRepresentativeMistakes(activeList, topWeakKps, topStuckTags, subjectsMap, maxSamples = 36) {
  const sortPriority = (a, b) =>
    Number(b.review_count || 0) - Number(a.review_count || 0) ||
    new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();

  let selected = [];
  if (activeList.length <= maxSamples) {
    selected = [...activeList].sort(sortPriority);
  } else {
    const pickedIds = new Set();
    const byKp = new Map();
    const byTag = new Map();
    for (const m of activeList) {
      const kp = m.knowledge_point || '综合知识点';
      if (!byKp.has(kp)) byKp.set(kp, []);
      byKp.get(kp).push(m);
      for (const tag of Array.isArray(m.stuck_tags) ? m.stuck_tags : []) {
        if (!byTag.has(tag)) byTag.set(tag, []);
        byTag.get(tag).push(m);
      }
    }
    for (const arr of byKp.values()) arr.sort(sortPriority);
    for (const arr of byTag.values()) arr.sort(sortPriority);

    // 1. 先覆盖高频思维卡点标签（Top 8 卡点各至少抽 1 题）
    for (const tagInfo of (topStuckTags || []).slice(0, 8)) {
      if (selected.length >= maxSamples) break;
      const pool = byTag.get(tagInfo.tag) || [];
      const pick = pool.find((m) => !pickedIds.has(m._id));
      if (pick) {
        pickedIds.add(pick._id);
        selected.push(pick);
      }
    }

    // 2. 再按高频薄弱知识点分层抽样（覆盖前 10 个薄弱知识点）
    const totalPending = activeList.length;
    for (const kpInfo of topWeakKps.slice(0, 10)) {
      if (selected.length >= maxSamples) break;
      const pool = byKp.get(kpInfo.knowledge_point) || [];
      const quota = Math.min(pool.length, Math.max(2, Math.round((kpInfo.pending / totalPending) * maxSamples)));
      let added = 0;
      for (let i = 0; i < pool.length && added < quota && selected.length < maxSamples; i += 1) {
        if (!pickedIds.has(pool[i]._id)) {
          pickedIds.add(pool[i]._id);
          selected.push(pool[i]);
          added += 1;
        }
      }
    }

    // 3. 剩余名额按“反复出错次数 + 最近录入”补齐
    const rest = [...activeList].filter((m) => !pickedIds.has(m._id)).sort(sortPriority);
    for (const m of rest) {
      if (selected.length >= maxSamples) break;
      pickedIds.add(m._id);
      selected.push(m);
    }
  }

  return selected.map((m) => ({
    id: m._id,
    subject: subjectsMap.get(m.subject_id) || '',
    knowledge_point: m.knowledge_point || '综合知识点',
    chapter: m.chapter_title || '',
    error_reason: m.error_reason || '',
    stuck_tags: Array.isArray(m.stuck_tags) ? m.stuck_tags : [],
    difficulty: m.difficulty || '中等',
    review_count: Number(m.review_count || 0),
    wrong_note: m.wrong_note || '',
    question_snippet: toPlainSnippet(m.question_md, 80)
  }));
}

/**
 * 2. AI 深度学情诊断：入库卡点标签全量聚合 + 分层代表性抽样（Plan C + Plan A）
 */
export async function generateWeaknessDiagnosis({ child, mistakes, scopeLabel, subjectId = 'all', subjects }) {
  const cfg = store.getAiConfig();
  const subjectsMap = new Map(subjects.map((s) => [s._id, s.name]));
  const normalizedSubjectId = subjectId || 'all';
  const isSingleSubject = normalizedSubjectId !== 'all';
  const targetSubjectName = isSingleSubject ? (subjectsMap.get(normalizedSubjectId) || '该学科') : '全学科';
  const activeList = mistakes.filter((m) => m.status === 'pending');
  const activeIdSet = new Set(activeList.map((m) => m._id));
  const fullStats = buildDiagnosisAnalytics(mistakes, subjectsMap);
  const sampledItems = selectRepresentativeMistakes(
    activeList,
    fullStats.top_weak_knowledge_points,
    fullStats.top_stuck_tags,
    subjectsMap,
    36
  );
  const statsMeta = {
    total_scoped: mistakes.length,
    total_pending: activeList.length,
    total_mastered: fullStats.overview.total_mastered,
    sampled_count: sampledItems.length
  };

  if (cfg.mode !== 'api' && cfg.mode !== 'server') {
    await delay(1100);
    const kpGroups = new Map();
    for (const m of activeList) {
      const kp = m.knowledge_point || '综合知识点';
      if (!kpGroups.has(kp)) kpGroups.set(kp, []);
      kpGroups.get(kp).push(m);
    }

    const rootCauses = fullStats.top_weak_knowledge_points.slice(0, 3).map((kpInfo, idx) => {
      const items = kpGroups.get(kpInfo.knowledge_point) || [];
      const notes = items.map((x) => x.wrong_note).filter(Boolean).slice(0, 2).join('；');
      const cause = `主要失分集中在「${kpInfo.top_reasons.join('、') || '基础概念'}」${kpInfo.stubborn_count ? `，其中 ${kpInfo.stubborn_count} 题多次练习仍未攻克` : ''}${notes ? `（典型错因：${notes}）` : ''}。`;
      const adjustment = `每天安排 10 分钟专项复盘：先让孩子用笔圈出题干关键条件并口述「已知什么、求什么」，再重做该知识点错题；做对后口头讲清解题步骤才算过关。`;
      return {
        title: `${kpInfo.knowledge_point}（${kpInfo.subject} · ${kpInfo.pending} 题待攻克）`,
        severity: idx === 0 ? 'high' : 'medium',
        knowledge_point: kpInfo.knowledge_point,
        cause,
        adjustment,
        detail: `${cause} 调整建议：${adjustment}`,
        mistake_ids: items.map((x) => x._id)
      };
    });

    const targetIds = sampledItems.slice(0, 4).map((m) => m.id);
    const topKpNames = fullStats.top_weak_knowledge_points.slice(0, 3).map((k) => k.knowledge_point).join('、') || '基础巩固';
    const topTagNames = fullStats.top_stuck_tags.slice(0, 3).map((t) => t.tag).join('、');
    const firstKp = fullStats.top_weak_knowledge_points[0]?.knowledge_point || '核心薄弱点';
    const secondKp = fullStats.top_weak_knowledge_points[1]?.knowledge_point || '审题与计算';
    const redoChips = sampledItems.slice(0, 2).map((m, i) => `#${i + 1} ${m.knowledge_point || '错题'}`);

    return {
      child_id: child._id,
      subject_id: normalizedSubjectId,
      scope_label: scopeLabel,
      model_used: '演示诊断引擎（可在设置页绑定真实 API）',
      stats_meta: statsMeta,
      summary: `${child.name}在「${scopeLabel}」共录入 ${mistakes.length} 题（待攻克 ${activeList.length} 题，已攻克率 ${fullStats.overview.mastery_rate}），核心薄弱点集中在：${topKpNames}${topTagNames ? `；高频微观卡点为：${topTagNames}` : ''}。`,
      root_causes: rootCauses,
      tasks: [
        {
          id: 'task_1',
          type: 'redo',
          title: `任务 1：原题重做 · 摸底过关（${Math.max(1, Math.min(2, targetIds.length))} 道）`,
          chips: redoChips.length ? redoChips : [firstKp],
          rule: '过关标准：独立审题作答并口述思路，全对即可进入变式巩固',
          btn_label: '开始重做 →',
          requires_prev: false
        },
        {
          id: 'task_2',
          type: 'variant',
          title: '任务 2：薄弱项变式巩固 · 专项突破（4 道）',
          chips: [`${firstKp} ×2`, `${secondKp} ×2`],
          rule: '过关标准：圈画关键词或列清步骤，正确率 ≥ 75%',
          btn_label: '开始练习 →',
          requires_prev: false
        },
        {
          id: 'task_3',
          type: 'verify',
          title: `任务 3：综合混合验收 · 摘帽测试（${Math.max(2, targetIds.length)} 道）`,
          chips: ['限时独立作答', '回代验算'],
          rule: '过关标准：连续做对 2 次，自动将薄弱题标记为【已攻克】',
          btn_label: '开始验收 →',
          requires_prev: true
        }
      ],
      action_plan: [
        `第 1-2 天：重点攻克「${firstKp}」，要求孩子口述解题思路后再动笔。`,
        `第 3-4 天：集中训练「${secondKp}」，做题时用笔圈出关键数量词或边界词。`,
        `第 5-6 天：完成对应变式题巩固，并让孩子反过来给家长讲一遍。`,
        `第 7 天：一键导出下方 ${targetIds.length} 道「AI 靶向补弱卷」进行限时复测。`
      ],
      target_mistake_ids: targetIds
    };
  }

  const scopeFocusInstruction = isSingleSubject
    ? `- 本次为【${targetSubjectName}单科深度诊断】：请聚焦「${targetSubjectName}」内部各单元/知识点、题型与思维习惯的薄弱点，不要泛谈其他学科。`
    : `- 本次为【全学科综合诊断】：先点明学科短板，再提炼跨学科或重点学科的共性薄弱根因。`;

  const prompt = `你是一位资深家庭学业诊断专家。请根据学生「${child.name}（${child.current_grade}${child.current_semester}）」在「${scopeLabel}」范围的【全量学情统计】与【分层抽样典型错题】，进行严谨、有数据支撑的深度诊断，并严格返回 JSON 对象：

1. 全量学情统计（基于全部 ${mistakes.length} 道错题精确统计，其中待攻克 ${activeList.length} 道）：
${JSON.stringify(fullStats)}

2. 分层抽样典型待攻克错题（从 ${activeList.length} 道待攻克中按高频薄弱知识点、顽固反复错题与近期错题分层抽取 ${sampledItems.length} 道）：
${JSON.stringify(sampledItems)}

诊断要求：
${scopeFocusInstruction}
- 优先依据【全量学情统计】中的 top_stuck_tags（入库时预提取的微观思维卡点）与 top_weak_knowledge_points 识别深层瓶颈（历史未打标签的错题则结合 error_reason 与 question_snippet 综合判断）。
- summary 必须基于【全量学情统计】的真实数量和比例定性（不要只看抽样数量），点明最核心的 1-2 个薄弱点与短板。
- root_causes 提炼 3-4 个核心薄弱点，每条必须明确拆分两个字段：
  1) cause（薄弱点与根因）：结合具体题型、知识点、stuck_tags 和 wrong_note，讲清“到底薄弱在哪里、为什么反复错”；
  2) adjustment（如何调整）：给出家长和孩子可直接落地的具体调整做法（如每天练几分钟、怎么审题标记、用什么方法检验、达到什么标准算过关），不要空喊口号；
  knowledge_point 尽量对应统计中真实存在的知识点名称。
- mistake_ids 和 target_mistake_ids 必须从上面抽样错题的 id 中选取。

返回 JSON 格式：
{
  "summary": "120字以内的全量学情定性，引用真实题数/攻克率并点明深层薄弱点",
  "root_causes": [
    {
      "title": "薄弱知识点或共性问题标题",
      "severity": "high | medium",
      "knowledge_point": "对应的具体知识点名称（跨知识点问题可填最主要的一个）",
      "cause": "薄弱点与深层根因剖析（具体到知识点、题型与思维卡点）",
      "adjustment": "具体可执行的调整方法与每日训练/辅导动作",
      "mistake_ids": ["关联的错题 id 数组"]
    }
  ],
  "tasks": [
    {
      "id": "task_1",
      "type": "redo",
      "title": "任务 1：原题重做 · 摸底过关（2 道）",
      "chips": ["#1 知识点短签", "#2 知识点短签"],
      "rule": "过关标准：独立审题并口述思路，全对解锁变式巩固",
      "btn_label": "开始重做 →",
      "requires_prev": false
    },
    {
      "id": "task_2",
      "type": "variant",
      "title": "任务 2：薄弱项变式巩固 · 专项突破（4 道）",
      "chips": ["薄弱点A ×2", "薄弱点B ×2"],
      "rule": "过关标准：写清关键步骤或标注，正确率 ≥ 75%",
      "btn_label": "开始练习 →",
      "requires_prev": false
    },
    {
      "id": "task_3",
      "type": "verify",
      "title": "任务 3：综合混合验收 · 摘帽测试（4 道）",
      "chips": ["限时作答", "回代验算"],
      "rule": "过关标准：连续做对 2 次，自动将薄弱题标记为【已攻克】",
      "btn_label": "开始验收 →",
      "requires_prev": true
    }
  ],
  "action_plan": ["第1-2天...", "第3-4天...", "第5-6天...", "第7天..."],
  "target_mistake_ids": ["最值得优先重做并组卷的 4-6 个错题 id"]
}`;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.textModel,
    jsonMode: true,
    maxTokens: 2400,
    messages: [{ role: 'user', content: prompt }]
  });

  const parsed = extractJsonObject(raw);
  const validTargets = (Array.isArray(parsed.target_mistake_ids) ? parsed.target_mistake_ids : [])
    .filter((id) => activeIdSet.has(id));
  const fallbackTargets = sampledItems.map((m) => m.id).filter((id) => !validTargets.includes(id));
  const finalTargets = [...validTargets, ...fallbackTargets].slice(0, Math.min(6, activeList.length));

  const normalizedCauses = (Array.isArray(parsed.root_causes) ? parsed.root_causes : []).map((rc) => ({
    ...rc,
    cause: rc.cause || rc.detail || '',
    adjustment: rc.adjustment || '',
    mistake_ids: (Array.isArray(rc.mistake_ids) ? rc.mistake_ids : []).filter((id) => activeIdSet.has(id))
  }));

  const normalizedTasks = Array.isArray(parsed.tasks) && parsed.tasks.length > 0
    ? parsed.tasks.slice(0, 4).map((t, i) => ({
        id: String(t?.id || `task_${i + 1}`),
        type: String(t?.type || (i === 0 ? 'redo' : i === 1 ? 'variant' : 'verify')),
        title: String(t?.title || `任务 ${i + 1}`),
        chips: Array.isArray(t?.chips) ? t.chips.map((c) => String(c)).slice(0, 4) : [],
        rule: String(t?.rule || ''),
        btn_label: String(t?.btn_label || (i === 0 ? '开始重做 →' : '开始练习 →')),
        requires_prev: Boolean(t?.requires_prev)
      }))
    : [];

  return {
    child_id: child._id,
    subject_id: normalizedSubjectId,
    scope_label: scopeLabel,
    model_used: cfg.mode === 'server' ? '云端托管大模型' : cfg.textModel,
    stats_meta: statsMeta,
    summary: parsed.summary || '已完成诊断分析。',
    root_causes: normalizedCauses,
    tasks: normalizedTasks,
    action_plan: Array.isArray(parsed.action_plan) ? parsed.action_plan : [],
    target_mistake_ids: finalTargets
  };
}

/**
 * 3. 单题 AI 辅助：按指定难度再出一道同类变式题
 */
export async function generateMoreVariant({ mistake, difficultyMode = '同级变式' }) {
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api' && cfg.mode !== 'server') {
    await delay(900);
    const kp = mistake.knowledge_point || '核心知识点';
    if (difficultyMode === '基础巩固') {
      return {
        variant_question_md: `【AI 基础巩固 · ${kp}】\n\n把原题关键条件拆分练习：\n请先列出已知条件，再分步计算：小华买了 \`2\` 支同样的钢笔花了 \`24\` 元，买 \`5\` 支这样的钢笔需要多少元？`,
        variant_answer_md: `**参考答案**：\`60\` 元\n\n**点拨**：先求单价 \`24 ÷ 2 = 12\`（元），再算 \`12 × 5 = 60\`（元）。`
      };
    }
    if (difficultyMode === '拔高拓展') {
      return {
        variant_question_md: `【AI 拔高拓展 · ${kp}】\n\n甲、乙两筐苹果共 \`96\` 千克，如果从甲筐拿出 \`8\` 千克放入乙筐，两筐就正好一样重。原来甲筐比乙筐多多少千克？甲、乙原来各有多少千克？`,
        variant_answer_md: `**参考答案**：原来甲筐比乙筐多 **16 千克**；甲筐原有 **56 千克**，乙筐原有 **40 千克**。\n\n**点拨**：“移多补少”移动 \`8\` 千克才相等，说明差额是 \`8 × 2 = 16\` 千克，再按和差问题求解。`
      };
    }
    return {
      variant_question_md: `【AI 新生成 · ${kp}】\n\n围绕「${kp}」的同级变式练习：\n某车间 \`5\` 小时加工零件 \`150\` 个。照这样的效率，再加工 \`3\` 小时，一共可以加工多少个零件？`,
      variant_answer_md: `**参考答案**：**240 个**\n\n**点拨**：注意“再加工 3 小时”即总时间是 \`5 + 3 = 8\` 小时，\`(150 ÷ 5) × 8 = 240\`（个）。`
    };
  }

  const prompt = `你是一位中小学命题老师。请围绕以下错题的核心知识点「${mistake.knowledge_point}」，按「${difficultyMode}」难度重新命制 1 道全新变式题（不要与原题或旧变式雷同），并严格返回 JSON：
原题：${mistake.question_md}
旧变式：${mistake.variant_question_md}

JSON 格式：
{
  "variant_question_md": "新变式题题干富文本 HTML（小学/初中生可读，乘除用 × ÷）",
  "variant_answer_md": "参考答案与一步步点拨富文本 HTML"
}`;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.textModel,
    jsonMode: true,
    maxTokens: 1200,
    messages: [{ role: 'user', content: prompt }]
  });
  return extractJsonObject(raw);
}

/**
 * 4. 单题 AI 助手：生成家长引导讲题话术 / 生活比喻 / 自由追问
 */
export async function askMistakeTutor({ mistake, promptType = 'custom', customQuestion = '' }) {
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api' && cfg.mode !== 'server') {
    await delay(850);
    const kp = mistake.knowledge_point || '这道题';
    if (promptType === 'parent_script') {
      return `### 家长引导讲题 3 步话术（不直接报答案）\n\n1. **先问已知条件（停顿等孩子说）**：“宝贝，我们先不急着列算式，你用自己的话告诉爸爸/妈妈，这道「${kp}」的题里哪两个数字是有直接关系的？”\n2. **针对易错点提问**：“刚刚错在「${mistake.wrong_note || mistake.error_reason}」，如果咱们把其中关键的一份先画成一个小方块，那剩下的应该占几个小方块呢？”\n3. **让孩子反向验算**：“算出来以后，把结果代回原题读一遍，看看和题目给的总数/条件对不对得上？”`;
    }
    if (promptType === 'simple_explain') {
      return `### 生活化大白话讲解\n\n可以把「${kp}」想象成去超市买东西：\n- **先算 1 份多少钱**（就像先看清 1 瓶水几块钱），再去乘要买的瓶数；\n- 如果题目说谁是谁的 3 倍，就像哥哥手里有 3 袋糖、弟弟有 1 袋糖，两人合起来其实是 **4 袋**，千万别只用总数除以 3 哦！`;
    }
    return `### AI 辅导解答\n\n针对你的追问「${customQuestion}」：\n这道题卡壳的核心是 **${kp}**（${mistake.error_reason}）。建议陪孩子先在下方草稿演算板上把**题目中的每句话拆成短句或画线段图**，确认每一步单位和份数后再动手算，出错率会立刻下降。`;
  }

  let userPrompt = customQuestion;
  if (promptType === 'parent_script') {
    userPrompt = '请用温暖且有启发性的方法，给我生成 3 步“家长引导孩子自己想通这道题”的对话话术（苏格拉底式提问，不要一上来直接告诉孩子答案）。';
  } else if (promptType === 'simple_explain') {
    userPrompt = '请用一个小学生一听就懂的生活比喻，把这道题的底层逻辑和防踩坑口诀讲一遍。';
  }

  const messages = [
    {
      role: 'system',
      content: `你是一位耐心的中小学辅导老师，正在协助家长辅导孩子订正错题。
当前错题知识点：${mistake.knowledge_point}
错题题干：${mistake.question_md}
孩子错误情况：${mistake.wrong_note}
正确解析：${mistake.analysis_md}`
    },
    { role: 'user', content: userPrompt }
  ];

  return callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.textModel,
    jsonMode: false,
    maxTokens: 1000,
    messages
  });
}

/**
 * 5. 组卷拍照 AI 批改：支持多页试卷照片，对照原卷题干与参考答案逐题判断对错
 */
export async function gradePaperImage({ imageDataUrl, imageDataUrls, paperTitle, questions = [] }) {
  const images = Array.isArray(imageDataUrls) && imageDataUrls.length > 0
    ? imageDataUrls
    : (imageDataUrl ? [imageDataUrl] : []);
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api' && cfg.mode !== 'server') {
    await delay(1000);
    return {
      results: questions.map((q, idx) => ({
        index: idx + 1,
        mistake_id: q.mistake_id,
        is_correct: idx % 2 === 0,
        student_answer: idx % 2 === 0 ? `演示识别（共${images.length}页）：作答正确` : `演示识别（共${images.length}页）：答案有偏差`,
        ai_comment: idx % 2 === 0 ? '步骤清晰，结果正确' : '思路偏差，建议再核对一次条件'
      }))
    };
  }

  const refList = questions
    .map((q, idx) => `第 ${idx + 1} 题（ID: ${q.mistake_id}）：\n题干：${q.question}\n参考答案/解析：${q.answer || '请自行根据题干判断'}`)
    .join('\n\n');

  const prompt = `你是一名耐心的中小学阅卷老师。家长打印了试卷「${paperTitle || '错题巩固练习卷'}」，孩子在纸上写完后共拍摄上传了 ${images.length} 页作答照片。
请综合全部 ${images.length} 页照片，仔细辨认孩子每道题的作答过程与最终答案，对照下方参考题目与答案，逐题判断对错。

【本卷题目与参考答案】
${refList}

请严格返回如下 JSON 格式（不要输出多余解释）：
{
  "results": [
    {
      "index": 1,
      "mistake_id": "对应的ID",
      "is_correct": true,
      "student_answer": "孩子在纸上写的答案简述",
      "ai_comment": "15字以内的批改评语或错因提示"
    }
  ]
}
注意：如果所有页面中某道题空白未作答或明显算错，is_correct 为 false；若无法辨认，也先给 false 并注明“未看清，请家长核对”。`;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.visionModel || cfg.textModel,
    modelType: 'vision',
    jsonMode: true,
    maxTokens: 1800,
    timeoutMs: 90000,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          ...images.map((url) => ({ type: 'image_url', image_url: { url } }))
        ]
      }
    ]
  });
  return extractJsonObject(raw);
}
