
import { Medicine } from '../types';

/**
 * 病症关键词检索（纯本地，不调用任何 API）
 * - SYMPTOM_GROUPS: 家庭常备药常见病症词表 + 口语/医学同义词
 * - inferSymptoms: 从药品说明书字段本地推断病症标签（零成本）
 * - searchBySymptom: 多字段加权匹配，返回结果与命中原因
 */

export interface SymptomGroup {
  label: string;        // 标准病症标签
  aliases: string[];    // 用户可能输入的口语 / 医学说法
  keywords: string[];   // 药品文本里可能出现的词，用于自动推断标签
}

// 每组 keywords 会同时参与「自动推断标签」和「查询扩展」，因此尽量收录常见表述
export const SYMPTOM_GROUPS: SymptomGroup[] = [
  { label: '发烧/发热', aliases: ['发烧', '发热', '退烧', '高热', '低热', '体温高', '退热'], keywords: ['发热', '发烧', '退热', '退烧', '高热', '解热', '体温过高'] },
  { label: '感冒/流感', aliases: ['感冒', '伤风', '流感', '上呼吸道感染', '着凉'], keywords: ['感冒', '伤风', '流感', '流行性感冒', '上呼吸道感染', '普通感冒'] },
  { label: '咳嗽/咳痰', aliases: ['咳嗽', '咳痰', '化痰', '干咳', '止咳', '有痰'], keywords: ['咳嗽', '咳痰', '化痰', '祛痰', '止咳', '镇咳', '干咳', '痰多'] },
  { label: '咽喉肿痛', aliases: ['嗓子疼', '咽喉痛', '咽炎', '喉咙痛', '扁桃体炎', '声音哑'], keywords: ['咽炎', '咽喉', '咽痛', '喉咙', '扁桃体', '喉炎', '声音嘶哑'] },
  { label: '鼻塞/流涕', aliases: ['鼻塞', '流鼻涕', '鼻炎', '打喷嚏', '鼻痒'], keywords: ['鼻塞', '流涕', '鼻涕', '鼻炎', '喷嚏', '鼻黏膜', '鼻充血'] },
  { label: '头痛/偏头痛', aliases: ['头痛', '头疼', '偏头痛', '头晕'], keywords: ['头痛', '头疼', '偏头痛', '头晕', '镇痛', '止痛', '疼痛', '解热镇痛'] },
  { label: '牙痛/口腔', aliases: ['牙痛', '牙疼', '牙龈', '口腔溃疡', '口疮', '口臭'], keywords: ['牙痛', '牙疼', '牙龈', '口腔溃疡', '口腔炎', '口疮', '牙周'] },
  { label: '肌肉/关节痛', aliases: ['肌肉痛', '关节痛', '腰酸背痛', '扭伤', '跌打损伤', '肩颈痛', '风湿'], keywords: ['肌肉痛', '关节痛', '扭伤', '跌打', '软组织损伤', '腰背痛', '风湿', '镇痛', '止痛', '疼痛', '消肿止痛'] },
  { label: '过敏', aliases: ['过敏', '荨麻疹', '过敏性鼻炎', '花粉症', '起疹子', '抗过敏'], keywords: ['过敏', '荨麻疹', '变态反应', '组胺', '皮疹', '瘙痒'] },
  { label: '皮肤瘙痒/皮炎', aliases: ['皮肤痒', '瘙痒', '湿疹', '皮炎', '皮疹', '蚊虫叮咬'], keywords: ['瘙痒', '湿疹', '皮炎', '皮疹', '蚊虫', '叮咬', '皮肤', '荨麻疹'] },
  { label: '腹泻/拉肚子', aliases: ['腹泻', '拉肚子', '拉稀', '肠胃炎', '止泻'], keywords: ['腹泻', '拉肚子', '止泻', '肠胃炎', '肠炎', '大便次数', '稀便'] },
  { label: '便秘', aliases: ['便秘', '排便困难', '通便'], keywords: ['便秘', '通便', '排便困难', '缓泻'] },
  { label: '胃痛/胃胀', aliases: ['胃痛', '胃疼', '胃胀', '胃酸', '反酸', '烧心', '胃炎'], keywords: ['胃痛', '胃疼', '胃胀', '胃酸', '反酸', '烧心', '胃炎', '胃溃疡', '胃部不适'] },
  { label: '消化不良', aliases: ['消化不良', '积食', '胀气', '没胃口', '食欲不振'], keywords: ['消化不良', '积食', '胀气', '食欲不振', '健胃', '促消化', '腹胀'] },
  { label: '呕吐/晕车', aliases: ['呕吐', '恶心', '晕车', '晕船', '晕机', '反胃'], keywords: ['呕吐', '恶心', '晕车', '晕船', '晕动', '反胃', '止吐'] },
  { label: '高血压', aliases: ['高血压', '血压高', '降压'], keywords: ['高血压', '降压', '血压'] },
  { label: '糖尿病/血糖', aliases: ['糖尿病', '血糖高', '降糖'], keywords: ['糖尿病', '降糖', '血糖', '胰岛素'] },
  { label: '高血脂/心血管', aliases: ['高血脂', '血脂高', '胆固醇', '心绞痛', '冠心病'], keywords: ['高血脂', '血脂', '胆固醇', '心绞痛', '冠心病', '心血管', '抗凝'] },
  { label: '失眠/安神', aliases: ['失眠', '睡不着', '安神', '多梦', '焦虑'], keywords: ['失眠', '安神', '镇静', '助眠', '睡眠', '焦虑', '神经衰弱'] },
  { label: '痛经/经期', aliases: ['痛经', '姨妈痛', '经期', '月经不调'], keywords: ['痛经', '月经', '经期', '经前'] },
  { label: '外伤消毒', aliases: ['消毒', '伤口', '擦伤', '割伤', '创可贴', '止血'], keywords: ['消毒', '伤口', '创面', '擦伤', '割伤', '止血', '杀菌', '碘伏'] },
  { label: '眼部不适', aliases: ['眼疲劳', '结膜炎', '眼睛干', '红眼', '眼痒'], keywords: ['结膜炎', '眼疲劳', '眼干', '眼部', '角膜', '视力疲劳'] },
  { label: '中暑', aliases: ['中暑', '暑热', '头晕乏力'], keywords: ['中暑', '暑热', '祛暑', '解暑'] },
  { label: '真菌/脚气', aliases: ['脚气', '灰指甲', '真菌', '股癣', '体癣'], keywords: ['真菌', '脚气', '足癣', '股癣', '体癣', '灰指甲', '念珠菌'] },
  { label: '痔疮', aliases: ['痔疮', '便血', '肛周'], keywords: ['痔疮', '肛周', '便血', '痔'] },
  { label: '咳嗽哮喘/平喘', aliases: ['哮喘', '气喘', '支气管', '平喘', '喘不上气'], keywords: ['哮喘', '支气管', '平喘', '气喘', '喘息', '支气管痉挛'] },
  { label: '补钙/维矿', aliases: ['补钙', '缺钙', '维生素', '补铁', '补锌', '营养补充'], keywords: ['补钙', '维生素', '缺钙', '钙剂', '补铁', '补锌', '微量元素', '营养补充'] },
  { label: '消炎/感染', aliases: ['消炎', '感染', '抗生素', '发炎', '扁桃体发炎'], keywords: ['感染', '抗菌', '抗生素', '消炎', '炎症', '细菌'] },
  { label: '眩晕/耳鸣', aliases: ['眩晕', '耳鸣', '耳闷'], keywords: ['眩晕', '耳鸣', '梅尼埃'] }
];

/** 页面上的快捷病症入口（即使药箱里暂时没有对应药品也显示，便于发现缺口） */
export const QUICK_SYMPTOMS = [
  '发烧', '感冒', '咳嗽', '咽喉痛', '头痛', '牙痛',
  '过敏', '腹泻', '便秘', '胃痛', '消化不良', '外伤消毒',
  '失眠', '高血压', '痛经', '中暑', '哮喘', '补钙'
];

export interface SymptomIndexItem {
  label: string;
  count: number;
}

export interface SymptomMatch {
  medicine: Medicine;
  score: number;
  reasons: string[];
  groups: string[];
}

export interface SearchOptions {
  includeExpired?: boolean;   // 默认 false
  onlyInStock?: boolean;      // 默认 true
}

const normalize = (s: string) => (s || '').toLowerCase()
  .replace(/[,，、;；/|+]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const isExpired = (m: Medicine) =>
  m.expiryDate !== 'permanent' && m.expiryDate !== 'uncertain' && new Date(m.expiryDate) < new Date();

/** 药品的可检索文本（不含禁忌/不良反应，避免把"过敏者禁用"误判成适应症） */
const medText = (m: Medicine) => [
  m.name, m.brand, m.indications, m.ingredients, m.usage,
  m.category, m.subcategory,
  ...(m.customFields || []).map(f => `${f.label} ${f.value}`)
].filter(Boolean).join(' ').toLowerCase();

/** 从说明书字段本地推断病症标签，零 API 成本 */
export function inferSymptoms(med: Medicine): string[] {
  const text = medText(med);
  if (!text) return [];
  return SYMPTOM_GROUPS
    .filter(g => g.keywords.some(k => text.includes(k.toLowerCase())))
    .map(g => g.label);
}

/** 手工标签 + 推断标签（去重） */
export function effectiveSymptoms(med: Medicine): string[] {
  return Array.from(new Set([...(med.symptoms || []), ...inferSymptoms(med)]));
}

/** 统计药箱里各病症标签覆盖的药品数，用于标签云 */
export function getSymptomIndex(medicines: Medicine[]): SymptomIndexItem[] {
  const counter = new Map<string, number>();
  medicines.forEach(m => effectiveSymptoms(m).forEach(label => {
    counter.set(label, (counter.get(label) || 0) + 1);
  }));
  return Array.from(counter.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));
}

/** 把用户输入的词映射到病症组，并扩展成可匹配词集合 */
function expandToken(token: string): { group: SymptomGroup | null; words: string[] } {
  const group = SYMPTOM_GROUPS.find(g =>
    g.aliases.some(a => {
      const la = a.toLowerCase();
      return la === token || (token.length >= 2 && (token.includes(la) || la.includes(token)));
    })
  );
  const words = group
    ? Array.from(new Set([...group.aliases, ...group.keywords, group.label].map(w => w.toLowerCase())))
    : [token];
  return { group, words };
}

/** 词集合是否命中文本，返回第一个命中的词（用于展示原因） */
function firstHit(text: string, words: string[]): string | null {
  for (const w of words) {
    if (w && text.includes(w)) return w;
  }
  return null;
}

/**
 * 按病症关键词检索药箱。
 * 多关键词时按「命中词数」优先，其次按字段权重总分排序。
 */
export function searchBySymptom(
  medicines: Medicine[],
  query: string,
  options: SearchOptions = {}
): SymptomMatch[] {
  const { includeExpired = false, onlyInStock = true } = options;
  const tokens = normalize(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return [];

  const expanded = tokens.map(t => ({ token: t, ...expandToken(t) }));
  const pool = medicines.filter(m =>
    (includeExpired || !isExpired(m)) && (!onlyInStock || (m.stock || 0) > 0)
  );

  const results: SymptomMatch[] = [];
  for (const m of pool) {
    const tags = effectiveSymptoms(m);
    const manualTags = m.symptoms || [];
    const tagText = tags.join(' ').toLowerCase();
    const fields: { label: string; text: string; weight: number }[] = [
      { label: '病症标签', text: tagText, weight: 100 },
      { label: '适应症', text: (m.indications || '').toLowerCase(), weight: 45 },
      { label: '药品名称', text: (m.name || '').toLowerCase(), weight: 30 },
      { label: '分类', text: `${m.category || ''} ${m.subcategory || ''}`.toLowerCase(), weight: 20 },
      { label: '品牌', text: (m.brand || '').toLowerCase(), weight: 12 },
      { label: '自定义信息', text: (m.customFields || []).map(f => `${f.label} ${f.value}`).join(' ').toLowerCase(), weight: 12 },
      { label: '成份/用法', text: `${m.ingredients || ''} ${m.usage || ''}`.toLowerCase(), weight: 6 }
    ];

    let score = 0;
    let matchedTokens = 0;
    const reasons: string[] = [];
    const groups: string[] = [];

    for (const e of expanded) {
      let tokenScore = 0;
      const tokenReasons: string[] = [];
      for (const f of fields) {
        const hit = firstHit(f.text, e.words);
        if (!hit) continue;
        tokenScore += f.weight;
        if (f.label === '病症标签' && manualTags.length === 0) {
          tokenReasons.push(`说明书推断：${hit}`);
        } else {
          tokenReasons.push(`${f.label}含"${hit}"`);
        }
      }
      if (tokenScore > 0) {
        matchedTokens++;
        score += tokenScore;
        reasons.push(...tokenReasons.slice(0, 2));
        if (e.group && !groups.includes(e.group.label)) groups.push(e.group.label);
      }
    }

    if (score > 0) {
      results.push({
        medicine: m,
        score: score + matchedTokens * 60 + (expanded.length > 1 ? (matchedTokens / expanded.length) * 80 : 0),
        reasons: Array.from(new Set(reasons)).slice(0, 3),
        groups
      });
    }
  }

  return results.sort((a, b) =>
    b.score - a.score ||
    new Date(a.medicine.expiryDate).getTime() - new Date(b.medicine.expiryDate).getTime()
  );
}

/** 把逗号 / 顿号 / 空格分隔的输入拆成标签数组并去重 */
export function parseSymptomTags(input: string): string[] {
  return Array.from(new Set(
    normalize(input).split(' ').map(s => s.trim()).filter(Boolean)
  ));
}

/** 供批量补标签使用：合并手工标签与推断标签 */
export function mergeSymptoms(med: Medicine): string[] {
  return effectiveSymptoms(med);
}
