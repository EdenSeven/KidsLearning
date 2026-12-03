// 可配置 AI 服务引擎：支持直连 OpenAI 兼容大模型 API 与本地免 Key 演示模式

import { store } from './store.js';

export const AI_PRESETS = {
  dashscope: {
    label: '阿里云百炼（通义千问）',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    visionModel: 'qwen-vl-max',
    textModel: 'qwen-plus',
    note: '国内直连、支持视觉识图与 JSON 模式，性价比高。'
  },
  deepseek: {
    label: 'DeepSeek 官方',
    apiUrl: 'https://api.deepseek.com/v1',
    visionModel: 'deepseek-chat',
    textModel: 'deepseek-chat',
    note: '推理分析强；注意 DeepSeek 官方接口暂不支持图片输入，识图建议配百炼或豆包。'
  },
  ark: {
    label: '火山引擎（豆包）',
    apiUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    visionModel: 'doubao-1-5-vision-pro-32k',
    textModel: 'doubao-1-5-pro-32k',
    note: '需在控制台填写对应推理接入点 Endpoint ID 或模型名。'
  },
  xiaomi: {
    label: '小米 MiMo',
    apiUrl: 'https://api.xiaomimimo.com/v1',
    visionModel: 'mimo-v2.6-pro',
    textModel: 'mimo-v2.6-flash',
    note: '支持小米开放平台按量 Key（sk-）；文本诊断默认用 mimo-v2.6-flash 更快；Token Plan 套餐请将 URL 改为 https://token-plan-cn.xiaomimimo.com/v1。'
  },
  openai: {
    label: 'OpenAI / 兼容中转站',
    apiUrl: 'https://api.openai.com/v1',
    visionModel: 'gpt-4o-mini',
    textModel: 'gpt-4o-mini',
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

async function callOpenAICompatible({ apiUrl, apiKey, model, messages, jsonMode = false, maxTokens = 1600, timeoutMs = 60000 }) {
  if (!apiUrl || !apiKey || !model) {
    throw new Error('请先在左侧「大模型配置」填写接口地址、API Key 和模型名称');
  }
  const endpoint = `${apiUrl.replace(/\/+$/, '')}/chat/completions`;
  const body = {
    model,
    messages,
    temperature: 0.3,
    max_tokens: maxTokens
  };
  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`请求超时（>${Math.round(timeoutMs / 1000)}秒），建议在「大模型配置」切换更快的模型（如 mimo-v2.6-flash / qwen-plus）`);
    }
    throw new Error(`网络请求失败（若遇 CORS 跨域拦截，请改用支持跨域的接口或接入后端代理）：${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`API 返回错误 (${res.status})：${errText.slice(0, 180)}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('模型返回内容为空');
  }
  return content;
}

export async function testAiConnection(cfg) {
  const start = performance.now();
  const reply = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.textModel || cfg.visionModel,
    messages: [{ role: 'user', content: '请回复 OK 两个字母即可。' }],
    jsonMode: false,
    maxTokens: 16
  });
  const ms = Math.round(performance.now() - start);
  return { ok: true, latencyMs: ms, preview: reply.slice(0, 30) };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickDemoRecognition({ demoSubjectHint, child, manualSubjectId, userHint, subjects, chapters }) {
  const targetSubjName =
    manualSubjectId && manualSubjectId !== 'auto'
      ? subjects.find((s) => s._id === manualSubjectId)?.name || '数学'
      : demoSubjectHint || '数学';

  const subject = subjects.find((s) => s.name === targetSubjName) || subjects[0];
  const scopedChapters = chapters.filter(
    (c) => c.grade === child.current_grade && c.semester === child.current_semester && c.subject_id === subject._id
  );
  const pickChap = (kw) =>
    scopedChapters.find((c) => c.title.includes(kw)) || scopedChapters[0] || { _id: 'chap_custom', title: '综合/跨单元拓展' };
  const hintNote = userHint ? `\n\n> 家长提示已参考：${userHint}` : '';

  if (subject.name === '语文') {
    const chap = pickChap('第八');
    return {
      subject_id: subject._id,
      knowledge_point: '课文内容理解',
      chapter_id: chap._id,
      chapter_title: chap.title,
      error_reason: subject.error_reasons[1] || subject.error_reasons[0],
      difficulty: '中等',
      ai_detected: manualSubjectId === 'auto',
      question_md: `根据课文《西门豹治邺》内容填空：\n\n西门豹巧用妙计，假装说河神娶媳妇不满意，惩治了（ ）和（ ），破除了迷信。`,
      wrong_note: '将故事中的反面角色“巫婆”与“官绅”写成了“老百姓”和“官员”。',
      analysis_md: `### 【错因点拨】\n混淆了故事里的受害者与施害者：西门豹惩罚的是装神弄鬼的**巫婆**与欺压百姓的**官绅（头子）**。${hintNote}\n\n### 【正确解答】\n依次填写：**巫婆**、**官绅（头子）**。`,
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
      difficulty: '基础',
      ai_detected: manualSubjectId === 'auto',
      question_md: `根据中文提示完成句子：\n\n— What subjects do you like, Bobby?\n— I like _______ (科学) and _______ (体育).`,
      wrong_note: 'Science 漏写了字母 c，拼成了 Sience。',
      analysis_md: `### 【错因点拨】\n\`Science\` 中的 \`sc-\` 组合容易漏拼，记住词根 \`sci-\`（科学）+ \`-ence\`。${hintNote}\n\n### 【正确解答】\n**Science** ；**PE**`,
      variant_question_md: `补全单词并翻译：\`M__s__c\`（音乐）和 \`__rt\`（美术）`,
      variant_answer_md: `**参考答案**：**Music**（音乐）、**Art**（美术）。`
    };
  }

  // 数学：如提示含“倍数”则识别为倍数关系，否则识别为数量关系
  const isMultiple = (userHint || '').includes('倍');
  const chap = pickChap('策略');
  if (isMultiple) {
    return {
      subject_id: subject._id,
      knowledge_point: '倍数关系',
      chapter_id: chap._id,
      chapter_title: chap.title,
      error_reason: '数量关系卡壳',
      difficulty: '中等',
      ai_detected: manualSubjectId === 'auto',
      question_md: `小红有 \`36\` 张邮票，小明的邮票张数是小红的 \`3\` 倍，小明比小红多多少张邮票？`,
      wrong_note: '直接算成了 36 × 3 = 108 张，忘记最后要减去小红的 36 张。',
      analysis_md: `### 【错因点拨】\n先找准“1 份数”（小红 \`36\` 张），小明是 \`3\` 份，**多出 \`3 - 1 = 2\` 份**。${hintNote}\n\n### 【正确解答步骤】\n\`36 × (3 - 1) = 36 × 2 = 72\`（张）`,
      variant_question_md: `四年级合唱队有男生 \`18\` 人，女生人数是男生的 \`4\` 倍，合唱队一共有多少人？`,
      variant_answer_md: `**参考答案**：**90 人**\n\n**点拨**：一共是 \`1 + 4 = 5\` 份，\`18 × 5 = 90\`（人）。`
    };
  }

  return {
    subject_id: subject._id,
    knowledge_point: '数量关系（归一/归总）',
    chapter_id: chap._id,
    chapter_title: chap.title,
    error_reason: '数量关系卡壳',
    difficulty: '中等',
    ai_detected: manualSubjectId === 'auto',
    question_md: `买 \`3\` 个足球和 \`4\` 个篮球一共用去 \`430\` 元，每个足球 \`60\` 元，每个篮球多少元？（先列表整理条件，再列式解答）`,
    wrong_note: '算总价时只减去了 1 个足球的价钱 60 元，漏乘了足球个数 3。',
    analysis_md: `### 【错因点拨】\n先用列表法把数量与单价对齐，就不会漏掉“\`3\` 个足球的总价”。${hintNote}\n\n| 球类 | 数量（个） | 单价（元） |\n| :---: | :---: | :---: |\n| 足球 | 3 | 60 |\n| 篮球 | 4 | ？ |\n\n### 【正确解答步骤】\n1. \`3\` 个足球总价：\`60 × 3 = 180\`（元）\n2. \`4\` 个篮球总价：\`430 - 180 = 250\`（元）\n   *(注：按本题计算为 \`250 ÷ 4 = 62.5\` 元)*`,
    variant_question_md: `买 \`4\` 支钢笔和 \`3\` 本笔记本共用去 \`96\` 元，每支钢笔 \`15\` 元，每本笔记本多少元？`,
    variant_answer_md: `**参考答案**：**12 元**\n\n**点拨**：\`(96 - 15 × 4) ÷ 3 = (96 - 60) ÷ 3 = 36 ÷ 3 = 12\`（元）。`
  };
}

/**
 * 1. AI 拍图自动识科、提取知识点与结构化错题
 */
export async function recognizeMistakeImage({ imageDataUrl, demoSubjectHint, child, manualSubjectId, userHint, subjects, chapters }) {
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api') {
    await delay(1300);
    return pickDemoRecognition({ demoSubjectHint, child, manualSubjectId, userHint, subjects, chapters });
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

  const manualNote =
    manualSubjectId && manualSubjectId !== 'auto'
      ? `家长已指定学科为 ${subjects.find((s) => s._id === manualSubjectId)?.name} (${manualSubjectId})，请使用该学科。`
      : '请自动识别图片属于数学、语文还是英语中的哪一科，并输出对应 subject_id。';

  const prompt = `你是一位资深中国中小学教师。请识别图片中的错题并严格返回 JSON 对象（不要输出多余解释）：
学生档案：${child.current_grade}${child.current_semester}，教材：${JSON.stringify(child.textbooks || {})}。
${manualNote}
家长补充提示：${userHint || '无'}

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
  "difficulty": "基础 | 中等 | 拔高",
  "question_md": "干净无涂改的题干富文本 HTML（使用 <p><strong><u><table><pre><code> 等语义标签；乘除用 × ÷，角度用 °，禁止出现'见下图'字样，若有图请用文字或表格精确描述）",
  "wrong_note": "一句话概括孩子错在哪里",
  "analysis_md": "包含【错因点拨】与【正确解答步骤】的简洁富文本 HTML（如 <h4>【错因点拨】</h4><p>...</p>）",
  "variant_question_md": "1道同知识点同类变式题题干富文本 HTML",
  "variant_answer_md": "变式题参考答案与点拨富文本 HTML"
}`;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.visionModel,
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
    difficulty: parsed.difficulty || '中等',
    ai_detected: manualSubjectId === 'auto',
    question_md: parsed.question_md || '题干解析失败，请点击编辑补充。',
    wrong_note: parsed.wrong_note || '',
    analysis_md: parsed.analysis_md || '',
    variant_question_md: parsed.variant_question_md || '',
    variant_answer_md: parsed.variant_answer_md || ''
  };
}

/**
 * 2. AI 深度学情诊断：交叉分析错题集，挖掘跨单元薄弱点 + 7 天复习处方 + 靶向推荐题
 */
export async function generateWeaknessDiagnosis({ child, mistakes, scopeLabel, subjects }) {
  const cfg = store.getAiConfig();
  const subjectsMap = new Map(subjects.map((s) => [s._id, s.name]));
  const activeList = mistakes.filter((m) => m.status === 'pending');

  if (cfg.mode !== 'api') {
    await delay(1100);
    // 基于当前真实筛选出的待攻克错题动态聚合诊断结论
    const kpGroups = new Map();
    for (const m of activeList) {
      const kp = m.knowledge_point || '综合知识点';
      if (!kpGroups.has(kp)) kpGroups.set(kp, []);
      kpGroups.get(kp).push(m);
    }
    const sortedKp = [...kpGroups.entries()].sort((a, b) => b[1].length - a[1].length);

    const rootCauses = sortedKp.slice(0, 3).map(([kp, items], idx) => ({
      title: `${kp}（${subjectsMap.get(items[0].subject_id) || ''} · 关联 ${items.length} 道错题）`,
      severity: idx === 0 ? 'high' : 'medium',
      knowledge_point: kp,
      detail: `主要失分集中在「${items[0].error_reason}」：${items.map((x) => x.wrong_note).filter(Boolean).slice(0, 2).join('；') || '建议先拆解概念与已知条件再作答。'}`,
      mistake_ids: items.map((x) => x._id)
    }));

    const targetIds = activeList.slice(0, 4).map((m) => m._id);
    const topKpNames = sortedKp.slice(0, 3).map(([kp]) => kp).join('、') || '基础巩固';

    return {
      child_id: child._id,
      scope_label: scopeLabel,
      model_used: '演示诊断引擎（可在设置页绑定真实 API）',
      summary: `${child.name}在「${scopeLabel}」共有 ${activeList.length} 道待攻克错题，核心薄弱知识点集中在：${topKpNames}。建议先突破高频知识点，再做变式验收。`,
      root_causes: rootCauses,
      action_plan: [
        `第 1-2 天：重点攻克「${sortedKp[0]?.[0] || '核心薄弱点'}」，要求孩子口述解题思路后再动笔。`,
        `第 3-4 天：集中训练「${sortedKp[1]?.[0] || '审题与计算'}」，做题时用笔圈出关键数量词或边界词。`,
        `第 5-6 天：在「举一反三」页完成对应变式题，并让孩子反过来给家长讲一遍。`,
        `第 7 天：一键导出下方 ${targetIds.length} 道「AI 靶向补弱卷」进行限时复测。`
      ],
      target_mistake_ids: targetIds
    };
  }

  const compactItems = activeList.slice(0, 30).map((m) => ({
    id: m._id,
    subject: subjectsMap.get(m.subject_id) || '',
    knowledge_point: m.knowledge_point,
    chapter: m.chapter_title,
    error_reason: m.error_reason,
    difficulty: m.difficulty,
    wrong_note: m.wrong_note
  }));

  const prompt = `你是一位资深家庭学业诊断专家。请根据学生「${child.name}（${child.current_grade}${child.current_semester}）」在「${scopeLabel}」范围的待攻克错题摘要，深度分析跨单元的共性薄弱知识点，并严格返回 JSON 对象：

错题列表：
${JSON.stringify(compactItems)}

返回 JSON 格式：
{
  "summary": "100字以内的总体学情定性，点明最突出的 1-2 个深层薄弱点",
  "root_causes": [
    {
      "title": "薄弱知识点或共性问题标题",
      "severity": "high | medium",
      "knowledge_point": "对应的具体知识点名称",
      "detail": "跨单元共性原因剖析与家长辅导建议",
      "mistake_ids": ["关联的错题 id 数组"]
    }
  ],
  "action_plan": ["第1-2天...", "第3-4天...", "第5-6天...", "第7天..."],
  "target_mistake_ids": ["最值得优先重做并组卷的 3-5 个错题 id"]
}`;

  const raw = await callOpenAICompatible({
    apiUrl: cfg.apiUrl,
    apiKey: cfg.apiKey,
    model: cfg.textModel,
    jsonMode: true,
    maxTokens: 1800,
    messages: [{ role: 'user', content: prompt }]
  });

  const parsed = extractJsonObject(raw);
  return {
    child_id: child._id,
    scope_label: scopeLabel,
    model_used: cfg.textModel,
    summary: parsed.summary || '已完成诊断分析。',
    root_causes: Array.isArray(parsed.root_causes) ? parsed.root_causes : [],
    action_plan: Array.isArray(parsed.action_plan) ? parsed.action_plan : [],
    target_mistake_ids: Array.isArray(parsed.target_mistake_ids) ? parsed.target_mistake_ids : []
  };
}

/**
 * 3. 单题 AI 辅助：按指定难度再出一道同类变式题
 */
export async function generateMoreVariant({ mistake, difficultyMode = '同级变式' }) {
  const cfg = store.getAiConfig();
  if (cfg.mode !== 'api') {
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
  if (cfg.mode !== 'api') {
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
