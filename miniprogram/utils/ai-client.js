// 知错智学 - AI 服务客户端（通过阿里云 FC 后端 /api/ai-proxy 或 /api/ai/chat 转发）

const cloudStore = require('./cloud-store.js');
const fcClient = require('./fc-client.js');

const AI_PRESETS = {
  dashscope: {
    key: 'dashscope',
    label: '阿里云百炼（通义千问）',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-vl-max', 'qwen-plus', 'qwen-max'],
    note: '国内直连、支持视觉识图与 JSON 模式，性价比高。'
  },
  deepseek: {
    key: 'deepseek',
    label: 'DeepSeek 官方',
    apiUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    note: '推理分析强；注意 DeepSeek 官方接口暂不支持图片输入。'
  },
  ark: {
    key: 'ark',
    label: '火山引擎（豆包）',
    apiUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-1-5-vision-pro-32k', 'doubao-1-5-pro-32k'],
    note: '需在控制台填写对应推理接入点 Endpoint ID 或模型名。'
  },
  mimo: {
    key: 'mimo',
    label: '小米 MiMo',
    apiUrl: 'https://api.xiaomimimo.com/v1',
    models: ['mimo-v2.6-pro', 'mimo-v2.6-flash', 'mimo-v2.5-pro'],
    note: '支持小米开放平台按量 Key（sk-）；Token Plan 套餐请将 URL 改为 https://token-plan-cn.xiaomimimo.com/v1。'
  },
  hunyuan: {
    key: 'hunyuan',
    label: '腾讯混元',
    apiUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    models: ['hunyuan-vision', 'hunyuan-turbos-latest'],
    note: '腾讯云混元 OpenAI 兼容接口，支持视觉识图与高速推理。'
  },
  tokenhub: {
    key: 'tokenhub',
    label: '腾讯 TokenHub（混元 MaaS）',
    apiUrl: 'https://tokenhub.tencentmaas.com/v1',
    models: ['hy4-flash'],
    note: '腾讯云 MaaS 汇聚接口；hy4-flash 等推理模型会先输出思考链，本项目已自动加大输出预算并支持截断重试。模型名以控制台实际可用列表为准。'
  },
  custom: {
    key: 'custom',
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
  } catch (e) {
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

/**
 * 统一 AI 转发入口。
 * - 默认：走 FC 的 /api/ai-proxy 透传（小程序本地保存的模型 Key 由服务端代发，绕开合法域名限制）。
 * - 服务端托管 Key：走 FC 的 /api/ai/chat，小程序完全不接触 API Key（需管理员先在云端保存模型配置）。
 * 两者都返回上游大模型原始 JSON，与旧云函数 aiProxy 的 result.data 口径一致。
 */
async function callAiProxy(payload) {
  if (!fcClient.isConfigured()) {
    throw new Error('尚未配置云端服务，请到「设置 → 云端服务」填写服务地址与家庭口令');
  }
  const p = payload || {};
  const isChat = !p.action || p.action === 'chat';

  if (isChat && (fcClient.getServerAi() || !p.apiKey)) {
    const cfg = await cloudStore.getAiConfig();
    const profileId = p.profileId || (cfg && cfg.activeProfileId) || '';
    if (!profileId && !fcClient.getServerAi()) {
      throw new Error('服务端托管模式需要先由管理员在云端保存一份模型配置（含 API Key）');
    }
    return fcClient.aiChat({
      profileId,
      model: p.model,
      modelType: p.modelType || 'text',
      messages: p.messages,
      maxTokens: p.maxTokens,
      jsonMode: p.jsonMode
    });
  }

  return fcClient.aiProxy(p);
}

// 推理模型（混元 hy4-flash、DeepSeek reasoner 等）先输出 reasoning_content 再输出正文 content。
// max_tokens 太小时思考链会吃光预算：finish_reason === 'length'、content 为空，请求成功却拿不到结果。
// 结构化 JSON 任务统一抬高预算，若仍被截断再自动加重试一次（与 Web 端口径一致）。
const MIN_JSON_OUTPUT_TOKENS = 6000;
const MAX_OUTPUT_TOKENS = 12000;
const REASONING_EMPTY_HINT = '推理模型把输出预算全部用于思考，未生成正文。已自动加大预算重试仍未成功，建议换用非思考模型（如 qwen-plus / hunyuan-turbos-latest）或缩小裁剪范围后重试';

async function callChatCompletion({ apiUrl, apiKey, profileId, model, modelType = 'text', messages, jsonMode = false, maxTokens = 1600, allowReasoningFallback = false }) {
  const serverManaged = fcClient.getServerAi();
  const canUseCloudProfile = fcClient.isConfigured() && Boolean(profileId);
  if (!model || (!serverManaged && !canUseCloudProfile && (!apiUrl || !apiKey))) {
    throw new Error('请先在「家庭与设置」配置大模型 API 地址、API Key 和模型名称');
  }
  // max_tokens 只是上限，普通模型不受影响；推理模型需要额外预算才能写完 JSON。
  let budget = jsonMode ? Math.max(maxTokens, MIN_JSON_OUTPUT_TOKENS) : maxTokens;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const data = await callAiProxy({
      action: 'chat',
      profileId: profileId || '',
      apiUrl: String(apiUrl || '').trim().replace(/\/+$/, ''),
      apiKey: String(apiKey || '').trim(),
      model: String(model).trim(),
      modelType,
      messages,
      maxTokens: budget,
      jsonMode
    });

    const choice = (data && data.choices && data.choices[0]) || {};
    const message = choice.message;
    const content = message && message.content;
    const reasoning = message && message.reasoning_content;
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

async function getActiveCredentials() {
  const cfg = await cloudStore.getAiConfig();
  const serverManaged = fcClient.getServerAi();
  const canUseCloudProfile = fcClient.isConfigured() && Boolean(cfg.activeProfileId);
  if (!cfg.activeModel || (!serverManaged && !canUseCloudProfile && (!cfg.apiUrl || !cfg.apiKey))) {
    throw new Error('尚未配置可用的大模型，请前往「家庭与设置」新增并启用模型配置');
  }
  return cfg;
}

// 拍照批改模块（旧版移植）使用的配置获取函数：未配置时返回 configured:false 走演示模式，
// 不抛错。现行口径以 getActiveCredentials 为准，这里补一层兼容，避免调用未定义函数。
async function resolveEffectiveAiConfig() {
  try {
    const cfg = await getActiveCredentials();
    return Object.assign({}, cfg, { configured: true });
  } catch (e) {
    return { configured: false };
  }
}

/**
 * 测试模型配置连通性
 */
async function testAiConnection(profile) {
  const p = profile || {};
  const model =
    p.activeModel ||
    p.model ||
    (Array.isArray(p.models) ? p.models[0] : String(p.models || '').split(/[\n,，]+/)[0].trim());
  const start = Date.now();
  const reply = await callChatCompletion({
    apiUrl: p.apiUrl,
    apiKey: p.apiKey,
    model,
    messages: [{ role: 'user', content: '请回复 OK 两个字母即可。' }],
    jsonMode: false,
    maxTokens: 256,
    allowReasoningFallback: true
  });
  const latencyMs = Date.now() - start;
  return {
    ok: true,
    latencyMs,
    preview: String(reply).slice(0, 40)
  };
}

/**
 * 自动拉取供应商模型列表
 */
async function fetchProviderModels(profile) {
  const p = profile || {};
  if (!p.apiUrl || !p.apiKey) {
    throw new Error('请先填写 API Base URL 和 API Key');
  }
  const data = await callAiProxy({
    action: 'models',
    apiUrl: String(p.apiUrl).trim().replace(/\/+$/, ''),
    apiKey: String(p.apiKey).trim()
  });
  const list = Array.isArray(data && data.data)
    ? data.data.map((item) => item && item.id).filter(Boolean)
    : [];
  if (list.length === 0) {
    throw new Error('接口未返回模型列表，请手动填写');
  }
  return list;
}

/**
 * 1. AI 拍图自动识科、提取知识点与结构化错题
 */
async function recognizeMistakeImage({ imageBase64, grade, semester }) {
  const cfg = await getActiveCredentials();
  const subjects = await cloudStore.getSubjects();
  const subjectDict = subjects.map((s) => ({
    subject_id: s._id,
    name: s.name,
    error_reasons: s.error_reasons,
    knowledge_points: s.knowledge_points
  }));

  const imageUrl = String(imageBase64 || '').startsWith('data:image/')
    ? imageBase64
    : `data:image/jpeg;base64,${imageBase64}`;

  const prompt = `你是一位资深中国中小学教师。请识别图片中的错题并严格返回 JSON 对象（不要输出多余解释）：
学生档案：${grade || '四年级'}${semester || '上册'}。
请自动识别图片属于数学、语文还是英语中的哪一科，并输出对应 subject_id。

候选学科、知识点与错因字典：
${JSON.stringify(subjectDict)}

必须输出以下字段的 JSON：
{
  "subject_id": "从候选学科中选择匹配的 subject_id",
  "knowledge_point": "具体的核心知识点（例如：数量关系（归一/归总）、倍数关系、试商与调商、文言文实词、时间介词；优先复用候选 knowledge_points，若不在其中请概括一个精准的短知识点名）",
  "chapter_title": "匹配的单元或专题名称（可选）",
  "error_reason": "必须严格从对应学科的 error_reasons 中选择 1 项",
  "stuck_tags": ["1-3个不超过8字的精细思维卡点标签，例如：试商偏大未调商、边界词漏读、漏求单一量、时间介词混用"],
  "difficulty": "基础 | 中等 | 拔高",
  "question_md": "干净无涂改的纯文本题干（乘除用 × ÷，角度用 °，禁止出现'见下图'字样，若有图请用文字精确描述，不要输出 HTML 标签）",
  "wrong_note": "一句话概括孩子错在哪里",
  "analysis_md": "包含【错因点拨】与【正确解答步骤】的简洁纯文本解析（分点换行，不要输出 HTML 标签）",
  "variant_question_md": "1道同知识点同类变式题纯文本题干",
  "variant_answer_md": "变式题参考答案与点拨纯文本"
}`;

  const raw = await callChatCompletion({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    profileId: cfg.activeProfileId,
    model: cfg.activeModel,
    modelType: 'vision',
    jsonMode: true,
    maxTokens: 2000,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageUrl } }
        ]
      }
    ]
  });

  const parsed = extractJsonObject(raw);
  const matchedSubj =
    subjects.find((s) => s._id === parsed.subject_id || s.name === parsed.subject_id) ||
    subjects[0];

  return {
    subject_id: matchedSubj._id,
    subject_name: matchedSubj.name,
    knowledge_point: String(parsed.knowledge_point || '综合知识点').trim(),
    chapter_id: parsed.chapter_id || '',
    chapter_title: parsed.chapter_title || '综合/跨单元拓展',
    error_reason: parsed.error_reason || (matchedSubj.error_reasons && matchedSubj.error_reasons[0]) || '概念/算理不清',
    stuck_tags: Array.isArray(parsed.stuck_tags)
      ? parsed.stuck_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 3)
      : [],
    difficulty: parsed.difficulty || '中等',
    ai_detected: true,
    question_md: parsed.question_md || '题干解析失败，请点击编辑补充。',
    wrong_note: parsed.wrong_note || '',
    analysis_md: parsed.analysis_md || '',
    variant_question_md: parsed.variant_question_md || '',
    variant_answer_md: parsed.variant_answer_md || ''
  };
}

// ==================== 全量学情聚合 + 分层代表性抽样 ====================

function toPlainSnippet(raw, maxLen) {
  const limit = maxLen || 80;
  const text = String(raw || '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' [图形] ')
    .replace(/<img[^>]*>/gi, ' [图片] ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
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

  const kpRanking = Array.from(kpStatsMap.values())
    .filter((k) => k.pending > 0)
    .sort((a, b) => b.pending - a.pending || b.stubborn_count - a.stubborn_count)
    .map((k) => ({
      knowledge_point: k.knowledge_point,
      subject: k.subject,
      pending: k.pending,
      mastered: k.mastered,
      stubborn_count: k.stubborn_count,
      avg_review_count: Number((k.review_sum / k.pending).toFixed(1)),
      top_reasons: Array.from(k.reasons.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([r, c]) => `${r}(${c})`)
    }));

  const stuckTagRanking = Array.from(stuckTagStatsMap.values())
    .sort((a, b) => b.count - a.count || b.stubborn_count - a.stubborn_count)
    .slice(0, 15)
    .map((t) => ({
      tag: t.tag,
      count: t.count,
      stubborn_count: t.stubborn_count,
      knowledge_points: Array.from(t.knowledge_points).slice(0, 3)
    }));

  const reasonDistribution = Array.from(reasonCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => ({
      reason,
      count,
      pct: activeList.length ? Math.round((count / activeList.length) * 100) : 0
    }));

  const difficultyObj = {};
  difficultyCounts.forEach((v, k) => {
    difficultyObj[k] = v;
  });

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
    subject_breakdown: Array.from(subjectStatsMap.values()).map((s) => ({
      subject: s.subject,
      pending: s.pending,
      mastered: s.mastered,
      mastery_rate: s.pending + s.mastered ? `${Math.round((s.mastered / (s.pending + s.mastered)) * 100)}%` : '0%'
    })),
    top_stuck_tags: stuckTagRanking,
    top_weak_knowledge_points: kpRanking.slice(0, 15),
    error_reason_distribution: reasonDistribution,
    difficulty_distribution: difficultyObj
  };
}

function selectRepresentativeMistakes(activeList, topWeakKps, topStuckTags, subjectsMap, maxSamples) {
  const cap = maxSamples || 36;
  const sortPriority = (a, b) =>
    Number(b.review_count || 0) - Number(a.review_count || 0) ||
    new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();

  let selected = [];
  if (activeList.length <= cap) {
    selected = activeList.slice().sort(sortPriority);
  } else {
    const pickedIds = new Set();
    const byKp = new Map();
    const byTag = new Map();
    for (const m of activeList) {
      const kp = m.knowledge_point || '综合知识点';
      if (!byKp.has(kp)) byKp.set(kp, []);
      byKp.get(kp).push(m);
      const tags = Array.isArray(m.stuck_tags) ? m.stuck_tags : [];
      for (const tag of tags) {
        if (!byTag.has(tag)) byTag.set(tag, []);
        byTag.get(tag).push(m);
      }
    }
    byKp.forEach((arr) => arr.sort(sortPriority));
    byTag.forEach((arr) => arr.sort(sortPriority));

    for (const tagInfo of (topStuckTags || []).slice(0, 8)) {
      if (selected.length >= cap) break;
      const pool = byTag.get(tagInfo.tag) || [];
      const pick = pool.find((m) => !pickedIds.has(m._id));
      if (pick) {
        pickedIds.add(pick._id);
        selected.push(pick);
      }
    }

    const totalPending = activeList.length;
    for (const kpInfo of topWeakKps.slice(0, 10)) {
      if (selected.length >= cap) break;
      const pool = byKp.get(kpInfo.knowledge_point) || [];
      const quota = Math.min(pool.length, Math.max(2, Math.round((kpInfo.pending / totalPending) * cap)));
      let added = 0;
      for (let i = 0; i < pool.length && added < quota && selected.length < cap; i += 1) {
        if (!pickedIds.has(pool[i]._id)) {
          pickedIds.add(pool[i]._id);
          selected.push(pool[i]);
          added += 1;
        }
      }
    }

    const rest = activeList.filter((m) => !pickedIds.has(m._id)).sort(sortPriority);
    for (const m of rest) {
      if (selected.length >= cap) break;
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
 * 2. AI 深度学情诊断
 */
async function generateWeaknessDiagnosis({ child, mistakes, scopeLabel, subjectId = 'all', subjects }) {
  const cfg = await getActiveCredentials();
  const subjList = Array.isArray(subjects) && subjects.length > 0 ? subjects : await cloudStore.getSubjects();
  const subjectsMap = new Map(subjList.map((s) => [s._id, s.name]));
  const normalizedSubjectId = subjectId || 'all';
  const isSingleSubject = normalizedSubjectId !== 'all';
  const targetSubjectName = isSingleSubject ? (subjectsMap.get(normalizedSubjectId) || '该学科') : '全学科';
  const list = Array.isArray(mistakes) ? mistakes : [];
  const activeList = list.filter((m) => m.status === 'pending');
  const activeIdSet = new Set(activeList.map((m) => m._id));

  const fullStats = buildDiagnosisAnalytics(list, subjectsMap);
  const sampledItems = selectRepresentativeMistakes(
    activeList,
    fullStats.top_weak_knowledge_points,
    fullStats.top_stuck_tags,
    subjectsMap,
    36
  );

  const statsMeta = {
    total_scoped: list.length,
    total_pending: activeList.length,
    total_mastered: fullStats.overview.total_mastered,
    sampled_count: sampledItems.length
  };

  const scopeFocusInstruction = isSingleSubject
    ? `- 本次为【${targetSubjectName}单科深度诊断】：请聚焦「${targetSubjectName}」内部各单元/知识点、题型与思维习惯的薄弱点，不要泛谈其他学科。`
    : '- 本次为【全学科综合诊断】：先点明学科短板，再提炼跨学科或重点学科的共性薄弱根因。';

  const childGrade = (child && (child.grade || child.current_grade)) || '';
  const childSemester = (child && (child.semester || child.current_semester)) || '';
  const childName = (child && child.name) || '孩子';
  const label = scopeLabel || targetSubjectName;

  const prompt = `你是一位资深家庭学业诊断专家。请根据学生「${childName}（${childGrade}${childSemester}）」在「${label}」范围的【全量学情统计】与【分层抽样典型错题】，进行严谨、有数据支撑的深度诊断，并严格返回 JSON 对象：

1. 全量学情统计（基于全部 ${list.length} 道错题精确统计，其中待攻克 ${activeList.length} 道）：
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
  "action_plan": ["第1-2天...", "第3-4天...", "第5-6天...", "第7天..."],
  "target_mistake_ids": ["最值得优先重做并组卷的 4-6 个错题 id"]
}`;

  const raw = await callChatCompletion({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    profileId: cfg.activeProfileId,
    model: cfg.activeModel,
    jsonMode: true,
    maxTokens: 2400,
    messages: [{ role: 'user', content: prompt }]
  });

  const parsed = extractJsonObject(raw);
  const validTargets = (Array.isArray(parsed.target_mistake_ids) ? parsed.target_mistake_ids : []).filter(
    (id) => activeIdSet.has(id)
  );
  const fallbackTargets = sampledItems.map((m) => m.id).filter((id) => !validTargets.includes(id));
  const finalTargets = validTargets.concat(fallbackTargets).slice(0, Math.min(6, activeList.length));

  const normalizedCauses = (Array.isArray(parsed.root_causes) ? parsed.root_causes : []).map((rc) => ({
    title: rc.title || rc.knowledge_point || '薄弱点分析',
    severity: rc.severity === 'high' ? 'high' : 'medium',
    knowledge_point: rc.knowledge_point || '',
    cause: rc.cause || rc.detail || '',
    adjustment: rc.adjustment || '',
    mistake_ids: (Array.isArray(rc.mistake_ids) ? rc.mistake_ids : []).filter((id) => activeIdSet.has(id))
  }));

  return {
    child_id: child ? child._id : '',
    subject_id: normalizedSubjectId,
    scope_label: label,
    model_used: cfg.activeModel,
    stats_meta: statsMeta,
    summary: parsed.summary || '已完成诊断分析。',
    root_causes: normalizedCauses,
    action_plan: Array.isArray(parsed.action_plan) ? parsed.action_plan : [],
    target_mistake_ids: finalTargets
  };
}

/**
 * 3. 单题 AI 辅助：按指定难度再出一道同类变式题
 */
async function generateMoreVariant({ mistake, difficultyMode = '同级变式' }) {
  const cfg = await getActiveCredentials();
  const prompt = `你是一位中小学命题老师。请围绕以下错题的核心知识点「${mistake.knowledge_point || '核心知识点'}」，按「${difficultyMode}」难度重新命制 1 道全新变式题（不要与原题或旧变式雷同），并严格返回 JSON：
原题：${mistake.question_md || ''}
旧变式：${mistake.variant_question_md || ''}

JSON 格式：
{
  "variant_question_md": "新变式题纯文本题干（小学/初中生可读，乘除用 × ÷，不要输出 HTML 标签）",
  "variant_answer_md": "参考答案与一步步点拨纯文本（不要输出 HTML 标签）"
}`;

  const raw = await callChatCompletion({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    profileId: cfg.activeProfileId,
    model: cfg.activeModel,
    jsonMode: true,
    maxTokens: 1200,
    messages: [{ role: 'user', content: prompt }]
  });
  const parsed = extractJsonObject(raw);
  return {
    variant_question_md: parsed.variant_question_md || '',
    variant_answer_md: parsed.variant_answer_md || ''
  };
}

/**
 * 4. 单题 AI 讲题助手
 */
async function askMistakeTutor({ mistake, mode = 'custom', promptType, customQuestion = '' }) {
  const cfg = await getActiveCredentials();
  const effectiveMode = mode || promptType || 'custom';
  let userPrompt = String(customQuestion || '').trim();

  if (effectiveMode === 'parent_script' || effectiveMode === 'step_by_step' || effectiveMode === '分步引导') {
    userPrompt =
      '请用温暖且有启发性的方法，给我生成 3 步“家长引导孩子自己想通这道题”的分步引导话术（苏格拉底式提问，不要一上来直接告诉孩子答案）。';
  } else if (effectiveMode === 'simple_explain' || effectiveMode === 'simple' || effectiveMode === '换种通俗讲法') {
    userPrompt = '请用一个小学生一听就懂的生活比喻，把这道题的底层逻辑和防踩坑口诀用大白话讲一遍。';
  } else if (effectiveMode === 'key_point' || effectiveMode === '讲清关键易错点') {
    userPrompt = '请直击要害，讲清楚这道题最容易踩坑的 2-3 个关键易错点，并给出一个好记的检查口诀。';
  } else if (!userPrompt) {
    userPrompt = '请耐心讲解这道题的解题思路和关键易错点。';
  }

  const messages = [
    {
      role: 'system',
      content: `你是一位耐心的中小学辅导老师，正在协助家长辅导孩子订正错题。请用清晰简洁的纯文本分点回复（不要输出 HTML 标签）。
当前错题知识点：${mistake.knowledge_point || ''}
错题题干：${mistake.question_md || ''}
孩子错误情况：${mistake.wrong_note || ''}
正确解析：${mistake.analysis_md || ''}`
    },
    { role: 'user', content: userPrompt }
  ];

  return callChatCompletion({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    profileId: cfg.activeProfileId,
    model: cfg.activeModel,
    jsonMode: false,
    maxTokens: 1000,
    messages
  });
}

/**
 * 5. 拍照批改已组试卷（支持多页图片，匹配每题对错）
 */
async function gradePaperImage({ imageDataUrl, imageDataUrls, paperQuestions }) {
  const images = Array.isArray(imageDataUrls) && imageDataUrls.length > 0
    ? imageDataUrls.filter(Boolean)
    : (imageDataUrl ? [imageDataUrl] : []);
  if (images.length === 0) {
    throw new Error('请至少拍摄或选择 1 张试卷照片');
  }

  const cfg = await resolveEffectiveAiConfig();
  if (!cfg.configured) {
    await new Promise((r) => setTimeout(r, 900));
    return {
      results: (paperQuestions || []).map((q, idx) => ({
        mistake_id: q.mistake_id,
        result: idx % 2 === 0 ? 'correct' : 'wrong',
        student_answer: idx % 2 === 0 ? `演示识别（共${images.length}页）：作答正确` : `演示识别（共${images.length}页）：步骤有误`,
        comment: idx % 2 === 0 ? '演示模式判定做对，连续做对 2 次将自动攻克。' : '演示模式判定仍需巩固（请在设置页接入真实视觉大模型）。'
      }))
    };
  }

  const qListText = (paperQuestions || [])
    .map((q, idx) => `第 ${idx + 1} 题（ID: ${q.mistake_id}）：\n题干：${toPlainSnippet(q.question, 240)}\n参考答案/解析：${toPlainSnippet(q.analysis, 260)}`)
    .join('\n\n');

  const prompt = `你是一位严谨的批改老师。孩子刚刚重做了下方试卷中的错题，我按顺序上传了 ${images.length} 页孩子写完的纸质试卷拍照图片（所有题目可能分散在不同页上）。请逐页仔细辨认手写答案与计算过程，对照每道题的题干与参考解析，判断每道题孩子是做对了还是做错了（或未作答）。

试卷题目清单：
${qListText}

严格返回 JSON 对象（不要输出多余文字）：
{
  "results": [
    {
      "mistake_id": "对应上面清单中的 ID",
      "result": "correct 或 wrong",
      "student_answer": "孩子在纸上写的答案简述",
      "comment": "简短批改评语（指出对了哪里或错在哪里，未作答也请注明）"
    }
  ]
}`;

  const raw = await callChatCompletion({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    profileId: cfg.activeProfileId,
    model: cfg.activeModel,
    jsonMode: true,
    maxTokens: 1800,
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

  const parsed = extractJsonObject(raw);
  return {
    results: Array.isArray(parsed.results) ? parsed.results : []
  };
}

// 同 Web 端：题干里内嵌的 <img src="data:image/...;base64,..."> 不能当文本进纠错 prompt，
// 否则模型要原样回吐数万字符 base64，必然 length 截断 + 加倍预算重试 → 超时。
// 但纠错必须看图：文本换成 [题目配图] 占位符，原图改以 image_url 视觉输入传入。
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
const MAX_REFINE_IMAGES = 3;

async function refineMistakeWithAi({ currentMistake, instruction, imageBase64 = '', grade = '', semester = '', syncVariant = true }) {
  const cleanInstruction = String(instruction || '').trim();
  if (!cleanInstruction) {
    throw new Error('请先输入纠错要求');
  }
  const cfg = await getActiveCredentials();
  const subjects = await cloudStore.getSubjects();
  const subjectDict = subjects.map((s) => ({
    subject_id: s._id || s.id,
    name: s.name,
    error_reasons: s.error_reasons
  }));

  const variantRule = syncVariant
    ? '1. 若修改影响了题目条件或答案，请同步更新 analysis_md、standard_answers，并重新生成 variant_question_md / variant_answer_md。'
    : '1. 若修改影响了题目条件或答案，请同步更新 analysis_md 与 standard_answers；本次无需重新生成变式题。';

  const prompt = `你是一位资深中国中小学教师。用户对一道错题发现识别、错因或解析有误，请严格按照用户的【纠错要求】修改并重新校验题目、错因、解析与标准答案，返回完整 JSON 对象（不要输出多余解释）。

学生档案：${grade || '四年级'}${semester || '上册'}
候选学科与错因字典：
${JSON.stringify(subjectDict)}

题目原图已作为图片输入一并提供，请结合图片核对题干中的数字、选项与图形信息。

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
2. 必须严格输出包含以下字段的 JSON（纯文本，不要输出 HTML 标签）：
{
  "subject_id": "匹配的 subject_id",
  "knowledge_point": "知识点名称",
  "error_reason": "从对应学科 error_reasons 中选择 1 项",
  "difficulty": "基础 | 中等 | 拔高",
  "question_md": "修正后的纯文本题干",
  "wrong_note": "修正后的一句话错因概括",
  "analysis_md": "修正后的纯文本解析",
  ${syncVariant ? '"variant_question_md": "同类变式题纯文本题干",\n  "variant_answer_md": "变式题参考答案纯文本",' : ''}
  "standard_answers": [
    { "label": "简短问题标签", "answer": "简明标准答案", "unit": "单位（无则空字符串）" }
  ]
}`;

  // 对齐 Web 端：优先用调用方传入的裁剪图，再从已录入富文本里补出内联配图，
  // 保证详情页「AI 重新分析」这类没有裁剪草稿的场景也能让模型看到题目原图。
  const inlineImages = collectInlineBase64Images(
    currentMistake.question_md,
    currentMistake.analysis_md,
    ...(syncVariant ? [currentMistake.variant_question_md, currentMistake.variant_answer_md] : [])
  );
  const candidates = [imageBase64, ...inlineImages].filter(Boolean).map((url) =>
    String(url).startsWith('data:image/') ? url : `data:image/jpeg;base64,${url}`);
  const visionImages = [];
  for (const url of candidates) {
    if (!visionImages.includes(url)) visionImages.push(url);
    if (visionImages.length >= MAX_REFINE_IMAGES) break;
  }
  const hasImg = visionImages.length > 0;
  const content = hasImg
    ? [
        { type: 'text', text: prompt },
        ...visionImages.map((url) => ({ type: 'image_url', image_url: { url } }))
      ]
    : prompt;

  const raw = await callChatCompletion({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    profileId: cfg.activeProfileId,
    model: cfg.activeModel,
    modelType: hasImg ? 'vision' : 'text',
    jsonMode: true,
    maxTokens: 2200,
    messages: [{ role: 'user', content }]
  });

  const parsed = extractJsonObject(raw);
  const matchedSubj = subjects.find((s) => (s._id || s.id) === parsed.subject_id || (s._id || s.id) === currentMistake.subject_id) || subjects[0];
  return {
    subject_id: (matchedSubj && (matchedSubj._id || matchedSubj.id)) || currentMistake.subject_id,
    knowledge_point: String(parsed.knowledge_point || currentMistake.knowledge_point || '综合知识点').trim(),
    error_reason: parsed.error_reason || currentMistake.error_reason || (matchedSubj && matchedSubj.error_reasons && matchedSubj.error_reasons[0]) || '',
    difficulty: parsed.difficulty || currentMistake.difficulty || '中等',
    question_md: parsed.question_md || currentMistake.question_md || '',
    wrong_note: parsed.wrong_note !== undefined ? parsed.wrong_note : (currentMistake.wrong_note || ''),
    analysis_md: parsed.analysis_md !== undefined ? parsed.analysis_md : (currentMistake.analysis_md || ''),
    variant_question_md: syncVariant && parsed.variant_question_md !== undefined ? parsed.variant_question_md : (currentMistake.variant_question_md || ''),
    variant_answer_md: syncVariant && parsed.variant_answer_md !== undefined ? parsed.variant_answer_md : (currentMistake.variant_answer_md || ''),
    standard_answers: Array.isArray(parsed.standard_answers)
      ? parsed.standard_answers
          .map((a, idx) => ({
            label: String((a && a.label) || `第 ${idx + 1} 问`).trim(),
            answer: String((a && a.answer) !== undefined ? a.answer : '').trim(),
            unit: String((a && a.unit) || '').trim()
          }))
          .filter((a) => a.answer)
      : (currentMistake.standard_answers || [])
  };
}

module.exports = {
  AI_PRESETS,
  extractJsonObject,
  buildDiagnosisAnalytics,
  selectRepresentativeMistakes,
  testAiConnection,
  fetchProviderModels,
  recognizeMistakeImage,
  refineMistakeWithAi,
  generateWeaknessDiagnosis,
  generateMoreVariant,
  askMistakeTutor,
  gradePaperImage
};
