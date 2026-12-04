/**
 * 与 VOC skill `classify_review` 同一套规则：本地一次扫完，不逐条调用模型。
 * 命中顺序与 skill 的 CLASS_RULES 一致，先命中先返回。
 */

export type SkillClass = {
  l1Id: string;
  l2Id: string;
  safety: boolean;
  severity: number;
  owner: string;
};

const NO_REASON: SkillClass = {
  l1Id: 'l1_other',
  l2Id: 'l2_no_reason',
  safety: false,
  severity: 1,
  owner: 'ops',
};

const DEFAULT_EFFICACY: SkillClass = {
  l1Id: 'l1_product_experience',
  l2Id: 'l2_efficacy',
  safety: false,
  severity: 3,
  owner: 'product',
};

const RULES: Array<{ hit: SkillClass; patterns: string[] }> = [
  {
    hit: { l1Id: 'l1_packaging', l2Id: 'l2_seal_defect', safety: false, severity: 4, owner: 'product' },
    patterns: ['leak', 'leaking', 'leaked', 'spill', '漏液', '漏粉', '溢出'],
  },
  {
    hit: { l1Id: 'l1_packaging', l2Id: 'l2_component_fail', safety: false, severity: 4, owner: 'product' },
    patterns: [
      'twister',
      '\\btwist\\b',
      'won.?t twist',
      'can.?t twist',
      'couldn.?t twist',
      'doesn.?t twist',
      'doesn.?t turn',
      'would not go up',
      'won.?t go up',
      'defect',
      'un ?function',
      'pump',
      'nozzle',
      'clog',
      '旋钮',
      '转不动',
      '推不出',
      '按不出',
      'dispenser',
      'won.?t come out',
      'doesn.?t come out',
      'can.?t come out',
      'can.?t get .{0,20}out',
    ],
  },
  {
    hit: { l1Id: 'l1_packaging', l2Id: 'l2_physical_damage', safety: false, severity: 4, owner: 'product' },
    patterns: [
      'crack',
      'cracked',
      'shatter',
      '碎',
      '开裂',
      '破损',
      'smashed',
      'came (broken|damaged)',
      'arrived (broken|damaged)',
      'broken cap',
      'broken lid',
    ],
  },
  {
    hit: { l1Id: 'l1_packaging', l2Id: 'l2_pack_craft', safety: false, severity: 3, owner: 'product' },
    patterns: [
      '印刷',
      '毛刺',
      'foreign (object|matter)',
      '异物',
      'fabric is super thin',
      'see through',
      'looks cheap',
    ],
  },
  {
    hit: { l1Id: 'l1_product_experience', l2Id: 'l2_safety', safety: true, severity: 5, owner: 'product' },
    patterns: [
      'allerg',
      'irritat',
      'sting',
      'burn',
      'burning',
      'break ?outs?',
      'breakout',
      'pimple',
      'rash',
      'redness',
      'peel',
      '过敏',
      '红肿',
      '刺痛',
      '灼烧',
      '长痘',
      '爆痘',
      '起皮',
      '\\braw\\b',
      'itchy',
      'itch',
      'broke me out',
      '(gave me|cause[ds]?|got|getting|caused me) .{0,20}acne',
      'made my .{0,30}worse',
      'sensitive skin',
    ],
  },
  {
    hit: { l1Id: 'l1_product_experience', l2Id: 'l2_stability', safety: false, severity: 4, owner: 'product' },
    patterns: ['oxid', 'yellowing', 'brownish', 'separat', '分层', '变质', '氧化', '变黄', '变橘'],
  },
  {
    hit: { l1Id: 'l1_product_experience', l2Id: 'l2_sensory', safety: false, severity: 3, owner: 'product' },
    patterns: [
      'cak(e|ey|ing)',
      'too dry',
      'drying',
      'sticky',
      'too thick',
      'heavy',
      'grainy',
      'gritty',
      'clump',
      'patchy',
      'crease',
      '刺鼻',
      'bad smell',
      'weird smell',
      'pungent',
      '太粘',
      '太干',
      '厚重',
      '卡粉',
      '结块',
      '颗粒',
      '拔干',
      'flak',
      'chalky',
      'greasy',
      'ashy',
    ],
  },
  {
    hit: { l1Id: 'l1_product_experience', l2Id: 'l2_efficacy', safety: false, severity: 3, owner: 'product' },
    patterns: [
      'not long lasting',
      'doesn.?t last',
      'does not last',
      'came off',
      'wear off',
      'wore off',
      'fall out',
      'faded',
      'not pigment',
      'no pigment',
      'not enough pigment',
      'sheer',
      'doesn.?t stay',
      'does not stay',
      'won.?t stay',
      'not stay',
      'no effect',
      'didn.?t work',
      'does not work',
      'no difference',
      'didn.?t do (anything|much)',
      'doesn.?t do (anything|much)',
      'doesn.?t really do',
      '不持久',
      '不显色',
      '没效果',
      '没有效果',
      '无效',
      '掉色',
      '沾杯',
      'transfer',
      'pura mentira',
      'no me hizo',
      'nada que ver',
      'no es lo',
      'horrible',
      '\\blie\\b',
      'does not stay on',
      'flaked off',
      'within \\d+ ?hrs?',
      'black ?heads?',
      'pores?',
      'false advertisement',
      'false advertising',
      'not as advertised',
      'not as described',
      'overhyped',
      '\\bhype\\b',
      'waste of money',
    ],
  },
  {
    hit: { l1Id: 'l1_product_experience', l2Id: 'l2_poor_quality', safety: false, severity: 3, owner: 'product' },
    patterns: ['poor quality', 'low quality', 'bad quality', 'cheap quality', '质量差'],
  },
  {
    hit: { l1Id: 'l1_logistics', l2Id: 'l2_wrong_missing', safety: false, severity: 4, owner: 'logistics' },
    patterns: [
      'wrong (color|shade|item|product|order)',
      'received (the )?wrong',
      'missing',
      'only received one',
      '2 pack',
      '错发',
      '漏发',
      'sent me (the )?wrong',
      'chose another color but',
      'not the (one|shade|color) .{0,10}chose',
    ],
  },
  {
    hit: { l1Id: 'l1_logistics', l2Id: 'l2_delivery_fail', safety: false, severity: 4, owner: 'logistics' },
    patterns: [
      'never received',
      'not received',
      'didn.?t receive',
      'did not receive',
      'never got',
      '未收到',
      '没收到',
      '包裹丢失',
    ],
  },
  {
    hit: { l1Id: 'l1_logistics', l2Id: 'l2_shipping_delay', safety: false, severity: 3, owner: 'logistics' },
    patterns: [
      'took (too )?(long|forever|weeks|months)',
      'delay',
      'slow shipping',
      'shipping.*(slow|late)',
      'still waiting',
      '延误',
      '太慢',
      'weeks? to (arrive|get)',
    ],
  },
  {
    hit: { l1Id: 'l1_logistics', l2Id: 'l2_arrive_damaged', safety: false, severity: 4, owner: 'logistics' },
    patterns: [
      'arrived broken',
      'arrived damaged',
      'damaged in (transit|shipping|mail)',
      'broken on arrival',
    ],
  },
  {
    hit: { l1Id: 'l1_cs', l2Id: 'l2_cs_response', safety: false, severity: 3, owner: 'cs' },
    patterns: ['no reply', 'no response', 'customer service.*(slow|ignore|never)', '无人回复'],
  },
  {
    hit: { l1Id: 'l1_cs', l2Id: 'l2_cs_attitude', safety: false, severity: 3, owner: 'cs' },
    patterns: ['\\brude\\b', '态度', '推诿'],
  },
  {
    hit: { l1Id: 'l1_cs', l2Id: 'l2_cs_expertise', safety: false, severity: 3, owner: 'cs' },
    patterns: ['unhelpful', 'didn.?t help'],
  },
  {
    hit: { l1Id: 'l1_cs', l2Id: 'l2_cs_after_sales', safety: false, severity: 3, owner: 'cs' },
    patterns: ['refund', 'return policy', '售后', '退款被拒'],
  },
  {
    hit: { l1Id: 'l1_other', l2Id: 'l2_vs_claim', safety: false, severity: 3, owner: 'ops' },
    patterns: [
      'false advertisement',
      'false advertising',
      'not as advertised',
      'mislead',
      'social media',
      'influencer',
      'promoci',
      'prometen',
      '宣传不符',
    ],
  },
  {
    hit: { l1Id: 'l1_other', l2Id: 'l2_expectation', safety: false, severity: 2, owner: 'ops' },
    patterns: [
      'wrong shade',
      'shade.*(not|wrong|dark|light|orange|yellow)',
      'color.*(not|wrong|different|match)',
      'doesn.?t match (the )?(picture|photo|image)',
      'not what (it )?looks',
      '色号',
      '色差',
      'not for me',
      'didn.?t like',
      'too dark',
      'too light',
      'too orange',
    ],
  },
  {
    hit: { l1Id: 'l1_other', l2Id: 'l2_price_promo', safety: false, severity: 2, owner: 'ops' },
    patterns: ['overpriced', 'not worth', '赠品', '差价'],
  },
];

const COMPILED = RULES.map((rule) => ({
  hit: rule.hit,
  regs: rule.patterns.map((p) => new RegExp(p, 'i')),
}));

const TINY = new Set(['very', 'bad', 'no', 'ok', 'n/a', 'na', 'none']);

function normText(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\u00a0/g, ' ')
    .trim();
}

export function classifyBySkillRules(text: string): SkillClass {
  const t = normText(text);
  if (!t) return NO_REASON;
  const low = t.toLowerCase();
  for (const rule of COMPILED) {
    for (const re of rule.regs) {
      if (re.test(low)) return rule.hit;
    }
  }
  if (t.length <= 3 || TINY.has(low)) return NO_REASON;
  return DEFAULT_EFFICACY;
}
