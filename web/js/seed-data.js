// 预置家庭档案、科目知识点与错因字典、四年级上下册目录、典型错题与初始 AI 诊断报告

export const DEFAULT_CHILDREN = [
  {
    _id: 'child_01',
    name: '大宝',
    current_grade: '四年级',
    current_semester: '上册',
    textbooks: { '数学': '苏教版', '语文': '部编版', '英语': '译林版' },
    sort: 1,
    created_at: 1764000000000
  },
  {
    _id: 'child_02',
    name: '二宝',
    current_grade: '二年级',
    current_semester: '上册',
    textbooks: { '数学': '苏教版', '语文': '部编版', '英语': '译林版' },
    sort: 2,
    created_at: 1764000001000
  }
];

export const DEFAULT_SUBJECTS = [
  {
    _id: 'sub_math',
    name: '数学',
    knowledge_points: [
      '数量关系（归一/归总）',
      '倍数关系',
      '试商与调商',
      '连除与简便运算',
      '四则混合运算',
      '平均数与分段统计',
      '单位换算（升和毫升）',
      '钟面角度与垂线平行',
      '运算律',
      '三角形与多边形',
      '勾股定理（拓展）'
    ],
    error_reasons: ['概念/算理不清', '审题/读图遗漏', '数量关系卡壳', '纯计算/笔误'],
    sort: 1
  },
  {
    _id: 'sub_chinese',
    name: '语文',
    knowledge_points: [
      '文言文实词与古今异义',
      '古诗意象与哲理',
      '形近字与多音字',
      '修辞与句式改写',
      '概括段意与中心',
      '课文内容理解'
    ],
    error_reasons: ['字词形近/多音混淆', '古诗文/文意理解偏差', '审题漏要求', '表达/概括不全'],
    sort: 2
  },
  {
    _id: 'sub_english',
    name: '英语',
    knowledge_points: [
      '时间介词（at/in/on）',
      '一般现在时与三单',
      '词汇拼写与词义',
      '特殊疑问句',
      '固定搭配',
      '阅读细节定位'
    ],
    error_reasons: ['单词拼写/词义混淆', '语法/时态错误', '固定搭配不清', '阅读定位失误'],
    sort: 3
  },
  {
    _id: 'sub_science',
    name: '科学',
    knowledge_points: ['研究土壤', '固体和液体', '地球上的水体', '空气的性质', '材料的演变', '动物大家族', '物体的运动', '简单电路', '光与影', '研究磁铁', '像工程师那样'],
    error_reasons: ['科学概念混淆', '实验现象/结论记错', '审题遗漏关键词', '生活应用判断偏差'],
    sort: 4
  }
];

const mkChap = (id, grade, semester, subjectId, textbook, title, sort) => ({
  _id: id,
  grade,
  semester,
  subject_id: subjectId,
  textbook,
  title,
  sort
});

export const DEFAULT_CHAPTERS = [
  // 苏教版 四年级数学 上册
  mkChap('chap_m_4u_01', '四年级', '上册', 'sub_math', '苏教版', '第一单元：升和毫升', 1),
  mkChap('chap_m_4u_02', '四年级', '上册', 'sub_math', '苏教版', '第二单元：两、三位数除以两位数', 2),
  mkChap('chap_m_4u_03', '四年级', '上册', 'sub_math', '苏教版', '第三单元：观察物体', 3),
  mkChap('chap_m_4u_04', '四年级', '上册', 'sub_math', '苏教版', '第四单元：统计表和条形统计图（一）', 4),
  mkChap('chap_m_4u_05', '四年级', '上册', 'sub_math', '苏教版', '第五单元：解决问题的策略（列表法）', 5),
  mkChap('chap_m_4u_06', '四年级', '上册', 'sub_math', '苏教版', '第六单元：可能性', 6),
  mkChap('chap_m_4u_07', '四年级', '上册', 'sub_math', '苏教版', '第七单元：整数四则混合运算', 7),
  mkChap('chap_m_4u_08', '四年级', '上册', 'sub_math', '苏教版', '第八单元：垂线与平行线', 8),
  mkChap('chap_m_4u_09', '四年级', '上册', 'sub_math', '苏教版', '第九单元：整理与复习（上册）', 9),
  mkChap('chap_m_4u_99', '四年级', '上册', 'sub_math', '苏教版', '综合/跨单元拓展', 99),

  // 苏教版 四年级数学 下册
  mkChap('chap_m_4d_01', '四年级', '下册', 'sub_math', '苏教版', '第一单元：平移、旋转和轴对称', 1),
  mkChap('chap_m_4d_02', '四年级', '下册', 'sub_math', '苏教版', '第二单元：认识多位数', 2),
  mkChap('chap_m_4d_03', '四年级', '下册', 'sub_math', '苏教版', '第三单元：三位数乘两位数', 3),
  mkChap('chap_m_4d_04', '四年级', '下册', 'sub_math', '苏教版', '第四单元：用计算器计算', 4),
  mkChap('chap_m_4d_05', '四年级', '下册', 'sub_math', '苏教版', '第五单元：解决问题的策略（画图法）', 5),
  mkChap('chap_m_4d_06', '四年级', '下册', 'sub_math', '苏教版', '第六单元：运算律', 6),
  mkChap('chap_m_4d_07', '四年级', '下册', 'sub_math', '苏教版', '第七单元：三角形、平行四边形和梯形', 7),
  mkChap('chap_m_4d_08', '四年级', '下册', 'sub_math', '苏教版', '第八单元：确定位置', 8),
  mkChap('chap_m_4d_09', '四年级', '下册', 'sub_math', '苏教版', '第九单元：整理与复习（下册）', 9),
  mkChap('chap_m_4d_99', '四年级', '下册', 'sub_math', '苏教版', '综合/跨单元拓展', 99),

  // 部编版 四年级语文 上册
  mkChap('chap_c_4u_01', '四年级', '上册', 'sub_chinese', '部编版', '第一单元（观潮/走月亮·自然奇观）', 1),
  mkChap('chap_c_4u_02', '四年级', '上册', 'sub_chinese', '部编版', '第二单元（五粒豆/夜间飞行的秘密·提问策略）', 2),
  mkChap('chap_c_4u_03', '四年级', '上册', 'sub_chinese', '部编版', '第三单元（古诗三首/爬山虎的脚·连续观察）', 3),
  mkChap('chap_c_4u_04', '四年级', '上册', 'sub_chinese', '部编版', '第四单元（盘古/精卫填海/普罗米修斯·神话）', 4),
  mkChap('chap_c_4u_05', '四年级', '上册', 'sub_chinese', '部编版', '第五单元（麻雀/爬天都峰·把事情写清楚）', 5),
  mkChap('chap_c_4u_06', '四年级', '上册', 'sub_chinese', '部编版', '第六单元（牛和鹅/一只窝囊的大老虎/陀螺）', 6),
  mkChap('chap_c_4u_07', '四年级', '上册', 'sub_chinese', '部编版', '第七单元（出塞/为中华之崛起而读书·家国情怀）', 7),
  mkChap('chap_c_4u_08', '四年级', '上册', 'sub_chinese', '部编版', '第八单元（王戎不取道旁李/西门豹治邺·历史故事）', 8),
  mkChap('chap_c_4u_99', '四年级', '上册', 'sub_chinese', '部编版', '综合/跨单元拓展', 99),

  // 部编版 四年级语文 下册
  mkChap('chap_c_4d_01', '四年级', '下册', 'sub_chinese', '部编版', '第一单元（四时田园杂兴/乡下人家·乡村生活）', 1),
  mkChap('chap_c_4d_02', '四年级', '下册', 'sub_chinese', '部编版', '第二单元（琥珀/飞向蓝天的恐龙·科普探索）', 2),
  mkChap('chap_c_4d_03', '四年级', '下册', 'sub_chinese', '部编版', '第三单元（繁星/绿/白桦·现代诗集）', 3),
  mkChap('chap_c_4d_04', '四年级', '下册', 'sub_chinese', '部编版', '第四单元（猫/母鸡/白鹅·动物朋友）', 4),
  mkChap('chap_c_4d_05', '四年级', '下册', 'sub_chinese', '部编版', '第五单元（海上日出/记金华的双龙洞·游览顺序）', 5),
  mkChap('chap_c_4d_06', '四年级', '下册', 'sub_chinese', '部编版', '第六单元（小英雄雨来/我们家的男子汉/芦花鞋）', 6),
  mkChap('chap_c_4d_07', '四年级', '下册', 'sub_chinese', '部编版', '第七单元（墨梅/囊萤夜读/诺曼底号·人物品质）', 7),
  mkChap('chap_c_4d_08', '四年级', '下册', 'sub_chinese', '部编版', '第八单元（宝葫芦的秘密/巨人的花园·奇妙童话）', 8),
  mkChap('chap_c_4d_99', '四年级', '下册', 'sub_chinese', '部编版', '综合/跨单元拓展', 99),

  // 2025新版译林版 四年级英语 上册
  mkChap('chap_e_4u_01', '四年级', '上册', 'sub_english', '译林版', 'Unit 1 Our school subjects', 1),
  mkChap('chap_e_4u_02', '四年级', '上册', 'sub_english', '译林版', 'Unit 2 My day', 2),
  mkChap('chap_e_4u_03', '四年级', '上册', 'sub_english', '译林版', 'Unit 3 My week', 3),
  mkChap('chap_e_4u_04', '四年级', '上册', 'sub_english', '译林版', 'Unit 4 I like sport', 4),
  mkChap('chap_e_4u_05', '四年级', '上册', 'sub_english', '译林版', 'Project 1 My weekly plan', 5),
  mkChap('chap_e_4u_06', '四年级', '上册', 'sub_english', '译林版', 'Unit 5 Different toys, same fun', 6),
  mkChap('chap_e_4u_07', '四年级', '上册', 'sub_english', '译林版', 'Unit 6 Weather', 7),
  mkChap('chap_e_4u_08', '四年级', '上册', 'sub_english', '译林版', 'Unit 7 Seasons', 8),
  mkChap('chap_e_4u_09', '四年级', '上册', 'sub_english', '译林版', 'Unit 8 What we wear', 9),
  mkChap('chap_e_4u_10', '四年级', '上册', 'sub_english', '译林版', 'Project 2 A puppet show', 10),
  mkChap('chap_e_4u_99', '四年级', '上册', 'sub_english', '译林版', '综合/跨单元拓展', 99),

  // 2025新版译林版 四年级英语 下册
  mkChap('chap_e_4d_01', '四年级', '下册', 'sub_english', '译林版', "Unit 1 We're friends", 1),
  mkChap('chap_e_4d_02', '四年级', '下册', 'sub_english', '译林版', 'Unit 2 Helping others at school', 2),
  mkChap('chap_e_4d_03', '四年级', '下册', 'sub_english', '译林版', 'Unit 3 Road safety', 3),
  mkChap('chap_e_4d_04', '四年级', '下册', 'sub_english', '译林版', 'Unit 4 Caring about others', 4),
  mkChap('chap_e_4d_05', '四年级', '下册', 'sub_english', '译林版', 'Project 1 My school model', 5),
  mkChap('chap_e_4d_06', '四年级', '下册', 'sub_english', '译林版', 'Unit 5 Eating out', 6),
  mkChap('chap_e_4d_07', '四年级', '下册', 'sub_english', '译林版', 'Unit 6 Jobs', 7),
  mkChap('chap_e_4d_08', '四年级', '下册', 'sub_english', '译林版', 'Unit 7 Doing chores at home', 8),
  mkChap('chap_e_4d_09', '四年级', '下册', 'sub_english', '译林版', 'Unit 8 In the kitchen', 9),
  mkChap('chap_e_4d_10', '四年级', '下册', 'sub_english', '译林版', 'Project 2 A good helper', 10),
  mkChap('chap_e_4d_99', '四年级', '下册', 'sub_english', '译林版', '综合/跨单元拓展', 99),

  // 二年级上册（二宝示例章节）
  mkChap('chap_m_2u_01', '二年级', '上册', 'sub_math', '苏教版', '第一单元：100以内的加法和减法（三）', 1),
  mkChap('chap_m_2u_02', '二年级', '上册', 'sub_math', '苏教版', '第三单元：表内乘法（一）', 2),
  mkChap('chap_c_2u_01', '二年级', '上册', 'sub_chinese', '部编版', '第一单元：课文识字与积累', 1),
  mkChap('chap_e_2u_01', '二年级', '上册', 'sub_english', '译林版', 'Unit 1 Hello & Greetings', 1)
];

const now = Date.now();
const day = 86400000;

export const DEFAULT_MISTAKES = [
  {
    _id: 'm_demo_01',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '试商与调商',
    chapter_id: 'chap_m_4u_02',
    chapter_title: '第二单元：两、三位数除以两位数',
    error_reason: '概念/算理不清',
    stuck_tags: ['试商偏大未调商', '四舍试商'],
    difficulty: '中等',
    ai_detected: true,
    question_md: `计算下面各题，并验算：\n\n**\`272 ÷ 34\`** = （ ）\n\n要求：写出竖式计算过程；思考把除数 \`34\` 看作几十来试商，初商可能偏大还是偏小？`,
    wrong_note: '把 34 看作 30 试商，初商 9 后发现 34 × 9 = 306 > 272，忘记把商调小成 8，直接硬减出错。',
    analysis_md: `### 【错因点拨】\n用**“四舍”法**（把 \`34\` 看成 \`30\`）试商时，除数被看**小**了，初商容易**偏大**。试乘后发现乘积比被除数大时，必须**把商调小 1** 再计算。\n\n### 【正确解答步骤】\n\`\`\`text
        8
    ------
34 ) 2 7 2
     2 7 2
    ------
         0
\`\`\`\n验算：\`34 × 8 = 272\`，结果正确。`,
    variant_question_md: `竖式计算并说出调商方向：**\`252 ÷ 36\`** = （ ）\n\n提示：把 \`36\` 看作 \`40\` 试商，初商 \`6\` 合适吗？为什么？`,
    variant_answer_md: `**参考答案**：\`252 ÷ 36 = 7\`\n\n**点拨**：用**“五入”法**把 \`36\` 看成 \`40\` 试商，除数看大了，初商 \`6\` 偏小（\`252 - 216 = 36\`，余数等于除数），需要把商**调大成 7**。`,
    standard_answers: [
      { label: '272 ÷ 34 =', answer: '8', unit: '' }
    ],
    status: 'pending',
    review_count: 1,
    user_hint: '四舍试商未调商',
    created_at: now - 1 * day
  },
  {
    _id: 'm_demo_02',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '平均数与分段统计',
    chapter_id: 'chap_m_4u_04',
    chapter_title: '第四单元：统计表和条形统计图（一）',
    error_reason: '审题/读图遗漏',
    difficulty: '基础',
    ai_detected: true,
    question_md: `四（1）班第一小组 6 名同学一分钟跳绳成绩如下表（单位：下）：\n\n| 姓名 | 乐乐 | 晨晨 | 朵朵 | 小宇 | 涵涵 | 诺诺 |\n| :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n| 成绩（下） | 124 | 138 | 116 | 142 | 130 | 124 |\n\n1. 这组同学跳绳的**平均成绩**是多少下？\n2. 成绩在 \`130\` 下及以上的同学有（ ）人。`,
    wrong_note: '第 2 问漏看了“及以上”三个字，少算了正好跳 130 下的涵涵，错填成 2 人。',
    stuck_tags: ['边界词漏读'],
    analysis_md: `### 【错因点拨】\n统计题最怕**边界词漏读**：“\`130\` 下及以上”包含 \`130\` 下本人；平均数要先算总和再除以总人数 \`6\`。\n\n### 【正确解答步骤】\n1. 总和：\`124 + 138 + 116 + 142 + 130 + 124 = 774\`（下）\n2. 平均成绩：\`774 ÷ 6 = 129\`（下）\n3. 成绩 ≥ 130 下的有：晨晨（138）、小宇（142）、涵涵（130），共 **3 人**。`,
    variant_question_md: `某书店周一到周五卖出绘本数量如下：\n\n| 星期 | 周一 | 周二 | 周三 | 周四 | 周五 |\n| :---: | :---: | :---: | :---: | :---: | :---: |\n| 本数 | 28 | 34 | 25 | 41 | 32 |\n\n平均每天卖出多少本？卖出**不少于 32 本**的有几天？`,
    variant_answer_md: `**参考答案**：平均每天 **32 本**；不少于 32 本的有 **3 天**（周二 34、周四 41、周五 32）。\n\n**点拨**：“不少于 32 本”即 \`≥ 32\`，包含 32 本本身。`,
    standard_answers: [
      { label: '1. 平均成绩', answer: '129', unit: '下' },
      { label: '2. 130 下及以上人数', answer: '3', unit: '人' }
    ],
    status: 'pending',
    review_count: 0,
    user_hint: '边界条件及以上漏算',
    created_at: now - 2 * day
  },
  {
    _id: 'm_demo_03',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '数量关系（归一/归总）',
    chapter_id: 'chap_m_4u_05',
    chapter_title: '第五单元：解决问题的策略（列表法）',
    error_reason: '数量关系卡壳',
    difficulty: '中等',
    ai_detected: true,
    question_md: `一种自动生产线每 \`3\` 分钟自动记录一次生产产品的总数量，下面是 \`12\` 分钟生产产品情况的记录：\n\n| 时间/分 | 3 | 6 | 9 | 12 |\n| :---: | :---: | :---: | :---: | :---: |\n| 产品数量/个 | 54 | 108 | 162 | 216 |\n\n照这样计算，\`45\` 分钟可以生产多少个产品？如果要生产 \`720\` 个产品，需要多少分钟？`,
    wrong_note: '没有先算出“每分钟生产几个”，直接拿 45 ÷ 3 后又乘错了对应数。',
    stuck_tags: ['漏求单一量', '表格对应关系错位'],
    analysis_md: `### 【错因点拨】\n遇到“照这样计算”的**归一问题**，先求单一量（\`1\` 分钟生产多少个），后面两问就全打通了。\n\n### 【正确解答步骤】\n1. 每分钟产量：\`54 ÷ 3 = 18\`（个/分）\n2. \`45\` 分钟产量：\`45 × 18 = 810\`（个）\n3. 生产 \`720\` 个所需时间：\`720 ÷ 18 = 40\`（分钟）`,
    variant_question_md: `一辆汽车 \`4\` 小时行驶 \`320\` 千米。照这样的速度，\`7\` 小时可以行驶多少千米？行驶 \`720\` 千米需要几小时？`,
    variant_answer_md: `**参考答案**：\`7\` 小时行驶 **560 千米**；行驶 \`720\` 千米需要 **9 小时**。\n\n**点拨**：先求速度 \`320 ÷ 4 = 80\`（千米/时），再算 \`80 × 7 = 560\` 和 \`720 ÷ 80 = 9\`。`,
    status: 'pending',
    review_count: 2,
    user_hint: '归一问题要先求单一量',
    created_at: now - 3 * day
  },
  {
    _id: 'm_demo_04',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '倍数关系',
    chapter_id: 'chap_m_4u_05',
    chapter_title: '第五单元：解决问题的策略（列表法）',
    error_reason: '数量关系卡壳',
    difficulty: '拔高',
    ai_detected: true,
    question_md: `学校图书馆有科技书和故事书共 \`180\` 本，其中故事书的本数是科技书的 \`3\` 倍。科技书和故事书各有多少本？`,
    wrong_note: '直接用 180 ÷ 3 = 60 算科技书，忘记“总数”对应的是 1 + 3 = 4 份。',
    stuck_tags: ['和倍总份数漏加1'],
    analysis_md: `### 【错因点拨】\n典型的**和倍问题**：科技书看作 \`1\` 份，故事书是 \`3\` 份，两种书加起来一共是 **\`1 + 3 = 4\` 份**。\n\n### 【正确解答步骤】\n1. 总份数：\`1 + 3 = 4\`（份）\n2. 科技书（1份）：\`180 ÷ 4 = 45\`（本）\n3. 故事书（3份）：\`45 × 3 = 135\`（本）`,
    variant_question_md: `果园里苹果树比梨树多 \`48\` 棵，苹果树的棵数是梨树的 \`4\` 倍。苹果树和梨树各有多少棵？`,
    variant_answer_md: `**参考答案**：梨树 **16 棵**，苹果树 **64 棵**。\n\n**点拨**：这是**差倍问题**，苹果树比梨树多 \`4 - 1 = 3\` 份，梨树为 \`48 ÷ 3 = 16\`（棵）。`,
    status: 'pending',
    review_count: 0,
    user_hint: '和倍关系总份数是1加倍数',
    created_at: now - 3.5 * day
  },
  {
    _id: 'm_demo_05',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '钟面角度与垂线平行',
    chapter_id: 'chap_m_4u_08',
    chapter_title: '第八单元：垂线与平行线',
    error_reason: '概念/算理不清',
    difficulty: '中等',
    ai_detected: true,
    question_md: `观察钟面上的指针变化（文字描述结构）：\n\n钟面上，时针和分针从 **3:00** 到 **3:30**，分针旋转了（ ）°，形成的角是（ ）角；在 **3:30** 整时，时针与分针之间较小的夹角是（ ）°。`,
    wrong_note: '误以为 3:30 时针还死死指在 3 上，把 3:30 的夹角当成了 90° 直角。',
    stuck_tags: ['忽略时针同步转动'],
    analysis_md: `### 【错因点拨】\n钟面共有 \`12\` 个大格，每个大格是 \`360° ÷ 12 = 30°\`。\n关键易错点：**分针走半小时（到 6），时针也会从 3 走到 3 和 4 的正中间**！\n\n### 【正确解答步骤】\n1. 分针从 12 走到 6，走了 \`6\` 个大格：\`6 × 30° = 180°\`（**平角**）。\n2. 3:30 时，时针在 3 和 4 正中间，与 6 相差 \`2.5\` 个大格：\`2 × 30° + 15° = 75°\`。`,
    variant_question_md: `钟面上 **9:30** 时，时针和分针之间较小的夹角是多少度？是锐角、直角还是钝角？`,
    variant_answer_md: `**参考答案**：**105°**，是**钝角**。\n\n**点拨**：9:30 时分针指在 \`6\`，时针在 \`9\` 和 \`10\` 正中间，相差 \`3.5\` 个大格：\`3 × 30° + 15° = 105°\`（大于 90° 小于 180° 为钝角）。`,
    status: 'pending',
    review_count: 1,
    user_hint: '时针会随分针同步走半格',
    created_at: now - 4 * day
  },
  {
    _id: 'm_demo_06',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '连除与简便运算',
    chapter_id: 'chap_m_4u_02',
    chapter_title: '第二单元：两、三位数除以两位数',
    error_reason: '纯计算/笔误',
    difficulty: '基础',
    ai_detected: true,
    question_md: `在括号里填“>”“<”或“=”：\n\n\`420 ÷ 35\` （ ） \`420 ÷ 7 ÷ 5\`\n\`360 ÷ 24\` （ ） \`360 ÷ 6 × 4\``,
    wrong_note: '第 2 题没注意括号，把 360 ÷ (6 × 4) 误当成 360 ÷ 6 × 4 也填了等号。',
    stuck_tags: ['去括号未变号'],
    analysis_md: `### 【错因点拨】\n连除性质：**\`a ÷ (b × c) = a ÷ b ÷ c\`**。如果拆开括号，后面的乘号必须变成**除号**。\n\n### 【正确解答步骤】\n1. \`420 ÷ 35 = 420 ÷ (7 × 5) = 420 ÷ 7 ÷ 5\` → 填 **=**\n2. \`360 ÷ 24 = 15\`，而 \`360 ÷ 6 × 4 = 60 × 4 = 240\` → 填 **<**`,
    variant_question_md: `用简便方法计算：**\`540 ÷ 45\`** = （ ）`,
    variant_answer_md: `**参考答案**：\`12\`\n\n**点拨**：\`540 ÷ 45 = 540 ÷ (9 × 5) = 540 ÷ 9 ÷ 5 = 60 ÷ 5 = 12\`。`,
    status: 'pending',
    review_count: 0,
    user_hint: '',
    created_at: now - 5 * day
  },
  {
    _id: 'm_demo_07',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '单位换算（升和毫升）',
    chapter_id: 'chap_m_4u_01',
    chapter_title: '第一单元：升和毫升',
    error_reason: '纯计算/笔误',
    difficulty: '基础',
    ai_detected: true,
    question_md: `一瓶医用酒精有 \`500\` 毫升，科学实验需要 \`4\` 升酒精，至少要买（ ）瓶这样的酒精；如果每天用掉 \`250\` 毫升，\`4\` 升酒精可以用（ ）天。`,
    wrong_note: '把 4 升换算成了 400 毫升（少写了一个 0）。',
    stuck_tags: ['升与毫升进率混淆'],
    analysis_md: `### 【错因点拨】\n牢记进率：**\`1 升 = 1000 毫升\`**，\`4 升 = 4000 毫升\`。\n\n### 【正确解答步骤】\n1. \`4000 ÷ 500 = 8\`（瓶）\n2. \`4000 ÷ 250 = 16\`（天）`,
    variant_question_md: `一盒牛奶 \`250\` 毫升，（ ）盒这样的牛奶正好是 \`2\` 升。`,
    variant_answer_md: `**参考答案**：**8 盒**\n\n**点拨**：\`2 升 = 2000 毫升\`，\`2000 ÷ 250 = 8\`。`,
    status: 'mastered',
    review_count: 3,
    user_hint: '1升等于1000毫升',
    created_at: now - 7 * day
  },
  {
    _id: 'm_demo_08',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_chinese',
    knowledge_point: '文言文实词与古今异义',
    chapter_id: 'chap_c_4u_04',
    chapter_title: '第四单元（盘古/精卫填海/普罗米修斯·神话）',
    error_reason: '古诗文/文意理解偏差',
    difficulty: '中等',
    ai_detected: true,
    question_md: `阅读文言文《精卫填海》选句，解释加点字的意思并翻译句子：\n\n> “女娃游于东海，**溺**而不**返**，**故**为精卫，常衔西山之木石，以**堙**于东海。”\n\n请写出 \`溺\`、\`故\`、\`堙\` 的意思，并说说这句话体现了精卫怎样的精神？`,
    wrong_note: '把“故”误解成“故意”，把“堙”读音和意思（填塞）记混淆。',
    stuck_tags: ['古今异义词混淆'],
    analysis_md: `### 【错因点拨】\n文言文高频虚词：**\`故\`** 在因果语境中作连词，意为**“因此”**，不是现代汉语的“故意”。**\`堙\`** 读 \`yīn\`，意思是**填塞**。\n\n### 【正确解答步骤】\n- **溺**：溺水，淹没。\n- **返**：返回。\n- **故**：因此。\n- **堙**：填塞。\n- **精神**：体现了精卫**坚韧执着、不屈不挠、迎难而上**的精神。`,
    variant_question_md: `写出下面文言句子中加点字的意思：\n\n“炎帝之**少女**，名曰女娃。” —— 这里的“少女”是指（ ）`,
    variant_answer_md: `**参考答案**：**小女儿**（古今异义词，不是指年轻姑娘）。`,
    status: 'pending',
    review_count: 1,
    user_hint: '文言文古今异义词',
    created_at: now - 2 * day
  },
  {
    _id: 'm_demo_09',
    child_id: 'child_01',
    grade_snapshot: '四年级',
    semester_snapshot: '上册',
    subject_id: 'sub_english',
    knowledge_point: '时间介词（at/in/on）',
    chapter_id: 'chap_e_4u_02',
    chapter_title: 'Unit 2 My day',
    error_reason: '语法/时态错误',
    difficulty: '基础',
    ai_detected: true,
    question_md: `单项选择：\n\n— When do you have dinner?\n— I usually have dinner ____ six thirty ____ the evening.\n\nA. in; at   B. at; in   C. on; in`,
    wrong_note: '时间介词 at / in / on 混用，具体时刻前误用了 in。',
    stuck_tags: ['时间介词混用'],
    analysis_md: `### 【错因点拨】\n时间介词口诀：**具体时刻（几点几分）用 \`at\`**；**上午/下午/晚上（\`the morning/afternoon/evening\`）用 \`in\`**；**具体某一天用 \`on\`**。\n\n### 【正确解答步骤】\n1. \`six thirty\`（6:30）是具体时刻 → 用 **\`at\`**\n2. \`the evening\`（晚上）是时间段 → 用 **\`in\`**\n所以选 **B**。`,
    variant_question_md: `用 \`at / in / on\` 填空：\n\nMy brother goes to bed ____ nine o'clock ____ Saturday evening.`,
    variant_answer_md: `**参考答案**：**\`at\`** ；**\`on\`**\n\n**点拨**：\`nine o'clock\` 具体时刻用 \`at\`；\`Saturday evening\` 具体到“星期六的晚上”要用 **\`on\`** 而不是 \`in\`！`,
    status: 'pending',
    review_count: 0,
    user_hint: '时间介词区分',
    created_at: now - 1 * day
  },
  {
    _id: 'm_demo_10',
    child_id: 'child_02',
    grade_snapshot: '二年级',
    semester_snapshot: '上册',
    subject_id: 'sub_math',
    knowledge_point: '乘法与加法的意义区分',
    chapter_id: 'chap_m_2u_02',
    chapter_title: '第三单元：表内乘法（一）',
    error_reason: '审题/读图遗漏',
    difficulty: '基础',
    ai_detected: true,
    question_md: `有 \`2\` 排小树，一排有 \`4\` 棵，另一排有 \`5\` 棵，一共有多少棵小树？`,
    wrong_note: '没看清两排棵数不一样，直接套用乘法算成了 4 × 5 = 20 棵。',
    stuck_tags: ['乘加意义混淆', '条件未看全'],
    analysis_md: `### 【错因点拨】\n只有**每排数量相同**时才能用乘法；两排棵数不同（\`4\` 和 \`5\`）要用**加法**。\n\n### 【正确解答步骤】\n\`4 + 5 = 9\`（棵）`,
    variant_question_md: `有 \`4\` 排小树，**每排**都有 \`5\` 棵，一共有多少棵小树？`,
    variant_answer_md: `**参考答案**：\`4 × 5 = 20\`（棵）。`,
    status: 'pending',
    review_count: 0,
    user_hint: '',
    created_at: now - 1 * day
  }
];

export const DEFAULT_AI_REPORTS = [
  {
    _id: 'rep_demo_01',
    child_id: 'child_01',
    scope_label: '四年级上册 · 全部学科',
    created_at: now - 3600 * 1000,
    model_used: '演示诊断引擎（可随时切换真实大模型）',
    summary:
      '大宝当前待攻克共 8 道题（数学 6 道集中于「数量关系 / 倍数关系 / 试商调商」），核心卡点在于对“题干隐藏份数与边界条件”提取不完整，而非单纯计算不会。',
    root_causes: [
      {
        title: '数量关系与份数模型建立薄弱（和倍 / 归一）',
        severity: 'high',
        knowledge_point: '数量关系（归一/归总）',
        detail: '连续在列表法与倍数问题中出现“直接拿总数除以已知数、漏加基础 1 份或漏求单一量”的错误，建议画线段图辅助理解。',
        mistake_ids: ['m_demo_03', 'm_demo_04']
      },
      {
        title: '除数试商与括号拆解算理不稳',
        severity: 'medium',
        knowledge_point: '试商与调商',
        detail: '“四舍”试商后忘记调小、连除拆括号时乘除号未变号，本质是对除法运算结构理解停留在机械记忆。',
        mistake_ids: ['m_demo_01', 'm_demo_06']
      },
      {
        title: '跨学科审题关键词漏读（数学边界词 / 语文古今异义 / 英语时刻介词）',
        severity: 'medium',
        knowledge_point: '平均数与分段统计',
        detail: '如“130 下及以上”、“故”作因此而非故意、具体时刻用 at 等，建议让孩子做题时用笔圈出限制词。',
        mistake_ids: ['m_demo_02', 'm_demo_08', 'm_demo_09']
      }
    ],
    action_plan: [
      '第 1-2 天：重点复盘《数量关系》与《倍数关系》2 道题，要求孩子先用草稿板画出线段图再列式。',
      '第 3-4 天：专项过关《试商与调商》和《连除简便运算》，每道配 1 题“举一反三”变式巩固。',
      '第 5-6 天：语文《精卫填海》古今异义 + 英语时间介词口诀默写 10 分钟。',
      '第 7 天：一键导出 4 题「AI 靶向补弱卷」限时 20 分钟重做验收。'
    ],
    target_mistake_ids: ['m_demo_03', 'm_demo_04', 'm_demo_01', 'm_demo_05']
  }
];
