/** Editable statement decisions. Amounts, successful settlement and refund evidence remain server-owned. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { BillCondition, BillRule, BillRuleId, BillRow, BillSource } from './types.ts'
import { categoryTypes } from './categories.ts'

const condition = (
  field: BillCondition['field'],
  value: string,
  op: BillCondition['op'] = 'contains',
): BillCondition => ({ field, op, value })
const detail = (v: string) => condition('detail', v)
const exclude = (v: string) => condition('detail', v, 'excludes')
const direction = (v: string) => condition('direction', v, 'equals')
const neutral = '不计收支|不计收支类|其他|中性交易|-|/'
const outgoing = direction('支出|' + neutral)
const incoming = direction('收入|' + neutral)
const bank = condition('method', '银行|储蓄卡|借记卡')
const single = condition('method', '信用卡|花呗|组合|+|＋', 'excludes')
const savings = [condition('source', 'alipay', 'equals'), detail('余额宝')]
function rule(
  id: string,
  name: string,
  priority: number,
  conditions: BillCondition[],
  action: BillRule['action'],
  extra: Partial<BillRule> = {},
): BillRule {
  return {
    id: brandString<BillRuleId>('default.' + id),
    name,
    priority,
    enabled: true,
    any: false,
    conditions,
    action,
    ...extra,
  }
}
function classify(
  id: string,
  name: string,
  priority: number,
  category: string,
  conditions: BillCondition[],
  fromLabel?: string,
) {
  const action = categoryTypes[category]
  if (!action) throw new Error(`Unknown built-in category: ${category}`)
  return rule(id, name, priority, conditions, action, {
    category,
    ...(fromLabel ? { fromLabel } : {}),
  })
}
const categories = [
  ['salary', '工资', '工资|薪资'],
  ['bonus', '奖金', '奖金|补贴'],
  ['freelance', '兼职', '兼职'],
  ['fees', '手续费', '手续费|服务费'],
  ['transportation', '交通出行', '交通|地铁|公交|打车|车票|乘车|高速费|停车费|出租车|滴滴'],
  ['dining', '餐饮', '餐饮|餐厅|外卖|美食|咖啡|饮品|星巴克|餐费'],
  ['healthcare', '医疗', '医疗|医院|药品|药店|诊疗'],
  ['education', '教育', '教育|学费'],
  ['groceries', '日用品', '日用|生活用品|超市'],
  ['travel', '旅行', '旅游|旅行|酒店'],
  ['utilities', '生活缴费', '水电|燃气|物业|宽带|话费|电费|水费'],
  ['rent', '住房', '住房|房租'],
  ['entertainment', '娱乐与订阅', '娱乐|电影|游戏|视频会员|软件订阅|云服务'],
  ['shopping', '购物', '服饰|购物|百货|电商|淘宝|京东'],
] as const
const refundDefaults = {
  refundMarker: '*REFUND_|*T|_',
  refundMerchants: '上海盒马网络科技有限公司|杭州盒马|深圳盒马|南京盒马',
  skipClosedRefunds: true,
}
/** Factory rules are merged by stable identity, never by translated names. */
export const factoryRules: BillRule[] = [
  rule('refund', '原路退款', 100, [detail('退款|退回')], 'refund', refundDefaults),
  rule('refundStatus', '退款状态', 100, [condition('status', '退款|退回')], 'refund', refundDefaults),
  rule(
    'fundSale',
    '基金卖出至余额宝',
    96,
    [
      condition('source', 'alipay', 'equals'),
      condition('counterparty', '蚂蚁财富', 'starts'),
      condition('product', '卖出至余额宝|赎回至余额宝', 'ends'),
      condition('method', '余额宝', 'equals'),
      incoming,
      exclude('手续费|分红|利息|失败'),
    ],
    'transfer',
    { fromLabel: '蚂蚁财富', toLabel: '余额宝' },
  ),
  rule(
    'fundBuy',
    '蚂蚁财富基金买入',
    96,
    [
      condition('source', 'alipay', 'equals'),
      condition('counterparty', '蚂蚁财富', 'starts'),
      condition('originalType', '投资理财', 'equals'),
      condition('product', '基金买入|基金申购|基金定投|基金认购|买入基金'),
      outgoing,
      exclude('手续费|分红|利息|失败|退款|卖出|赎回'),
    ],
    'transfer',
    { fromLabel: '@method', toLabel: '蚂蚁财富' },
  ),
  rule(
    'festival',
    '支付宝五福红包',
    88,
    [
      condition('source', 'alipay', 'equals'),
      condition('counterparty', '支付宝五福的红包|支付宝五福', 'equals'),
      condition('product', '五福'),
      direction('收入'),
    ],
    'income',
    { category: 'other_income', fromLabel: '@wallet' },
  ),
  classify(
    'yield',
    '余额宝收益',
    95,
    'investment',
    [...savings, detail('收益发放|余额宝收益|收益到账|利息|结息'), incoming],
    '余额宝',
  ),
  classify('changeYield', '零钱通收益', 95, 'investment', [detail('零钱通'), detail('收益|利息'), incoming], '零钱通'),
  classify('interest', '利息与分红', 94, 'investment', [detail('收益发放|利息|结息|基金分红|存款收益'), incoming]),
  classify('fees', '手续费支出', 93, 'fees', [detail('手续费|提现服务费'), direction('支出')]),
  rule('in', '余额宝转入', 90, [...savings, outgoing, detail('转入|存入'), exclude('转出|提现')], 'transfer', {
    fromLabel: '@method',
    toLabel: '余额宝',
  }),
  rule('out', '余额宝转出', 90, [...savings, incoming, detail('转出|提现'), exclude('转入')], 'transfer', {
    fromLabel: '余额宝',
    toLabel: '@method',
  }),
  rule(
    'topup',
    '钱包充值',
    90,
    [
      outgoing,
      bank,
      single,
      detail('余额充值|零钱充值|支付宝充值'),
      condition('description', '市民卡|公交卡|校园卡|饭卡|会员|商户|储值|游戏|超市|咖啡|星巴克|理发', 'excludes'),
    ],
    'transfer',
    {
      fromLabel: '@method',
      toLabel: '@wallet',
    },
  ),
  rule(
    'bank',
    '银行卡充值钱包',
    89,
    [
      direction(neutral),
      bank,
      single,
      condition('originalType', '充值', 'equals'),
      condition('description', '市民卡|一卡通|会员|储值|校园|餐卡|食堂|咖啡|星巴克|超市|商户|理发', 'excludes'),
      exclude('话费|游戏|交通|公交|校园|饭卡|会员|储值|流量|市民卡'),
    ],
    'transfer',
    { fromLabel: '@method', toLabel: '@wallet' },
  ),
  rule(
    'withdraw',
    '钱包提现',
    90,
    [incoming, bank, single, detail('余额提现|零钱提现|提现 '), exclude('手续费')],
    'transfer',
    { fromLabel: '@wallet', toLabel: '@method' },
  ),
  classify('transit', '公共交通充值', 86, 'transportation', [
    outgoing,
    condition('description', '市民卡|公共交通|一卡通|交通联合|交通卡|公交卡|地铁卡|乘车码'),
    exclude('校园卡|饭卡'),
    detail('充值|充钱|储值'),
  ]),
  classify('meal', '饭卡充值', 85, 'dining', [
    outgoing,
    detail('充值|储值'),
    condition('description', '饭卡|餐卡|食堂'),
  ]),
  classify('campus', '校园卡充值', 84, 'education', [
    outgoing,
    detail('充值|储值'),
    condition('description', '校园卡'),
  ]),
  classify('utility', '话费与生活充值', 83, 'utilities', [
    outgoing,
    detail('话费|流量充值|手机充值|电费|燃气费|水费|宽带'),
  ]),
  classify('reward', '现金奖励', 82, 'other_income', [
    direction('收入'),
    detail('现金奖励|消费返现|现金红包|平台补贴'),
  ]),
  rule(
    'dingWithdrawal',
    '钉钉红包提现',
    88,
    [
      condition('source', 'alipay', 'equals'),
      condition('counterparty', '钉钉红包|钉钉', 'equals'),
      detail('红包提现'),
      incoming,
    ],
    'income',
    { category: 'other_income', fromLabel: '@wallet', transferIfOwned: '钉钉红包|钉钉余额|钉钉' },
  ),
  classify('giftReceived', '收到红包', 81, 'other_income', [
    direction('收入'),
    detail('收到红包|领取红包|红包领取|红包入账'),
    exclude('提现|退款|退回'),
  ]),
  classify('giftSent', '发出红包', 81, 'other_expense', [
    direction('支出'),
    detail('发出红包|发红包|红包发放'),
    exclude('提现|退款|退回'),
  ]),
  rule(
    'huabeiPayment',
    '花呗还款',
    92,
    [
      condition('source', 'alipay', 'equals'),
      outgoing,
      condition('description', '花呗'),
      detail('还款|还花呗'),
      exclude('手续费|利息|借呗|贷款|逾期'),
    ],
    'transfer',
    { fromLabel: '@method', toLabel: '花呗' },
  ),
  rule(
    'cardPayment',
    '信用卡还款',
    91,
    [outgoing, condition('description', '信用卡|贷记卡'), detail('还款|还信用卡'), exclude('手续费|利息|贷款|逾期')],
    'transfer',
    { fromLabel: '@method', toLabel: '@credit' },
  ),
  classify('powerBank', '充电宝租借', 83, 'utilities', [
    direction('支出'),
    condition('product', '小电充电|充电宝租借|共享充电宝'),
    exclude('还款|退款|押金'),
  ]),
  rule(
    'creditSpend',
    '信用账户消费',
    81,
    [
      direction('支出'),
      condition('originalType', '信用借还', 'equals'),
      condition('method', '花呗|信用卡|贷记卡'),
      exclude('还款|利息|贷款|借呗|转账|提现|押金|分期'),
    ],
    'expense',
  ),
  rule('loan', '借贷还款', 80, [detail('还款|信用借还|借呗|贷款')], 'review'),
  rule('invest', '理财申赎', 79, [detail('理财|基金|余额宝|零钱通|赎回|申购')], 'review'),
  classify('couponGoods', '日用消费抵扣红包卡券', 81, 'groceries', [
    direction('支出'),
    condition('originalType', '日用百货', 'equals'),
    condition('product', '红包卡券'),
    exclude('转账|提现|还款|发红包|红包充值|红包转出'),
  ]),
  rule('external', '个人往来', 78, [detail('红包|转账|AA收款')], 'review'),
  rule(
    'balanceUse',
    '储值卡扣款防重',
    77,
    [condition('method', '公交卡|交通卡|市民卡|校园卡|饭卡|储值卡|会员卡'), exclude('充值|储值')],
    'review',
  ),
  rule(
    'merchant',
    '商户储值消费',
    76,
    [
      outgoing,
      condition('description', '会员|储值|星巴克|超市|理发|商户|游戏|咖啡|餐厅|奶茶|美容|洗车|便利店|购物卡'),
      detail('充值|储值'),
    ],
    'expense',
  ),
  rule(
    'merchantPayment',
    '商户充值付款',
    75,
    [
      direction('支出'),
      detail('充值|储值'),
      condition('counterparty', '支付宝|微信支付|财付通|银行|零钱|余额宝|本人', 'excludes'),
      exclude('提现|还款|转账|理财|基金|钱包|支付宝余额|零钱充值'),
    ],
    'expense',
  ),
  rule('unclear', '未识别充值或提现', 74, [detail('充值|提现')], 'review'),
  ...categories.map(([category, name, words], i) =>
    classify('category.' + category, name, 50 - i, category, [
      direction(categoryTypes[category] === 'income' ? '收入' : '支出'),
      condition('description', words),
    ]),
  ),
  classify('income', '其他收入', 1, 'other_income', [direction('收入')]),
  classify('expense', '其他支出', 1, 'other_expense', [direction('支出')]),
]
/** Merge edited defaults and new rules.
 * @param edits - Persisted changes.
 * @returns Active rules in evaluation order.
 */
export function activeRules(edits: BillRule[]): BillRule[] {
  return [...new Map([...factoryRules, ...edits].map(r => [r.id, r])).values()]
    .filter(r => r.enabled)
    .sort((a, b) => b.priority - a.priority)
}
function matches(row: BillRow, source: BillSource, c: BillCondition) {
  const field = c.field
  const raw =
    field === 'source'
      ? source
      : field === 'detail'
        ? [row.originalType, row.product].join(' ')
        : field === 'description'
          ? [row.originalType, row.counterparty, row.product, row.note].filter(Boolean).join(' ')
          : field === 'amount' || field === 'currency'
            ? row.transaction[field]
            : row[field]
  if (raw == null || raw === '') return false
  if (field === 'amount' && c.op === 'equals') return c.value.split('|').some(v => Number(v) === raw)
  if (c.op === 'between') {
    const [lo, hi] = c.value.split('|').map(Number)
    return lo !== undefined && hi !== undefined && Number(raw) >= lo && Number(raw) <= hi
  }
  const text = String(raw).normalize('NFKC').toLowerCase()
  const values = c.value.split('|').map(v => v.trim().normalize('NFKC').toLowerCase())
  if (c.op === 'excludes') return values.every(v => !text.includes(v))
  return values.some(v =>
    c.op === 'equals'
      ? text === v
      : c.op === 'starts'
        ? text.startsWith(v)
        : c.op === 'ends'
          ? text.endsWith(v)
          : text.includes(v),
  )
}
/** Classify a valid provider row before account resolution.
 * @param row - Newly parsed facts, owned by this preview.
 * @param source - Provider of the statement.
 * @param rules - Enabled rules ordered by descending priority.
 */
export function classifyBill(row: BillRow, source: BillSource, rules: BillRule[]): void {
  if (row.state === 'invalid' || row.state === 'duplicate') return
  const hits = rules.filter(r =>
    r.any ? r.conditions.some(c => matches(row, source, c)) : r.conditions.every(c => matches(row, source, c)),
  )
  const primary = hits.find(r => r.action !== 'assign')
  const winners = new Set<BillRule>()
  const resolution = { conflict: false }
  function pick(field: (r: BillRule) => string | undefined) {
    const first = hits.find(r => field(r))
    if (!first) return
    for (const r of hits) {
      if (r.priority < first.priority) break
      if (!field(r)) continue
      winners.add(r)
      if (field(first) !== field(r)) resolution.conflict = true
    }
    return first
  }
  pick(r => (r.action === 'assign' ? undefined : r.action))
  const compatible = (r: BillRule) => r.action === 'assign' || r.action === primary?.action
  const origin = pick(r => (compatible(r) ? r.origin || r.fromLabel : undefined))
  const target = pick(r => (compatible(r) && primary?.action === 'transfer' ? r.target || r.toLabel : undefined))
  const category = pick(r => (compatible(r) ? r.category : undefined))
  const tag = pick(r => (compatible(r) ? r.tag : undefined))
  row.matched = [...winners].map(r => r.id)
  row.state = 'review'
  row.reason = 'special'
  if (resolution.conflict) {
    row.reason = 'ruleConflict'
    return
  }
  if (!primary) {
    if (winners.size) row.reason = 'assignmentOnly'
    return
  }
  if (primary.action === 'ignore') {
    row.ignored = true
    row.reason = 'ignored'
    return
  }
  if (primary.action === 'review') {
    row.reason =
      primary.id === 'default.loan'
        ? 'repaymentReview'
        : primary.id === 'default.invest'
          ? 'investmentReview'
          : primary.id === 'default.external' && /转账/.test([row.originalType, row.product].join(' '))
            ? 'externalTransfer'
            : 'ruleReview'
    return
  }
  const accepted = primary.acceptedStatus?.split('|').some(s => s.trim() === row.status)
  const refund = /退款|退回/.test([row.originalType, row.product, row.status].join(' '))
  if (primary.action === 'refund') {
    const marker = source === 'alipay' ? primary.refundMarker : undefined
    const prefix = row.externalId.match(/^\d+/)?.[0]
    const suffix = row.externalId.slice(prefix?.length ?? 0)
    const embedded =
      prefix &&
      marker?.split('|').some((value) => {
        const token = value.trim()
        return (
          suffix.startsWith(token) &&
          suffix.length > token.length &&
          (token === '_' ? !suffix.includes('*') : !suffix.slice(token.length).includes(token))
        )
      })
        ? prefix
        : undefined
    const explicit = row.original && !/^[-/]$/.test(row.original) ? row.original : undefined
    const original = explicit ?? embedded
    if (explicit && embedded && explicit !== embedded) {
      row.reason = 'refundMismatch'
      return
    }
    if (!original || row.direction === '支出') {
      row.reason = 'unlinkedRefund'
      return
    }
    if (
      !accepted &&
      !/退款成功|已退款|退回成功/.test(row.status) &&
      !(embedded && refund && /交易成功|已到账/.test(row.status))
    ) {
      row.reason = 'uncertainStatus'
      return
    }
    if (primary.skipClosedRefunds && source === 'alipay') row.skipClosedRefunds = true
    if (primary.refundMerchants && source === 'alipay') row.refundMerchants = primary.refundMerchants
    row.refundOf = source + ':' + original
    return
  }
  if (refund && !accepted) {
    row.reason = 'unlinkedRefund'
    return
  }
  if (
    !accepted &&
    !/成功|已存入|已到账|已转账|已支付|已收款|已发放|已入账|已完成|收益发放|已收入/.test(row.status) &&
    !(primary.category === 'investment' && /收益发放/.test(row.product ?? '') && /^(?:-|\/|)$/.test(row.status))
  ) {
    row.reason = 'uncertainStatus'
    return
  }
  const tx = row.transaction
  const endpoint = (label?: string) => {
    const wallet = source === 'wechat' ? '微信零钱' : '支付宝余额'
    if (label === '@wallet') return wallet
    if (label === '@credit') {
      const text = [row.counterparty, row.product, row.note].join(' ').normalize('NFKC')
      const cards = [...text.matchAll(/(?:[\u4e00-\u9fa5]{1,10}银行)(?:信用卡|贷记卡)\s*(?:\(|尾号)?(\d{4})(?!\d)\)?/g)]
      const names = new Set(
        cards.map(m => m[0].replace(/^.*(?:还款至|还款|还信用卡|转入)/, '').replace(/贷记卡/, '信用卡')),
      )
      return names.size === 1 ? [...names][0] : undefined
    }
    if (label !== '@method') return label
    const m = row.method ?? ''
    if (/组合|[+＋]/.test(m) || (primary.action === 'transfer' && /信用卡|贷记卡|花呗/.test(m))) return
    return m && !/^[-/]$/.test(m) ? m : undefined
  }
  if (origin?.origin) row.accountId = origin.origin
  else if (origin?.fromLabel) {
    const name = endpoint(origin.fromLabel)
    if (name) row.originLabel = name
  }
  if (tag?.tag) tx.tags = [...new Set([...(tx.tags ?? []), tag.tag])]
  if (primary.action === 'transfer') {
    row.internal = true
    if (!origin && row.method && !/信用卡|花呗|组合|[+＋]/.test(row.method)) row.originLabel = row.method
    if (target?.target) row.destination = target.target
    else {
      const name = endpoint(target?.toLabel)
      if (name) row.destinationLabel = name
    }
    if (!(row.accountId || row.originLabel) || !(row.destination || row.destinationLabel)) {
      row.reason = target?.toLabel === '@credit' && !row.destinationLabel ? 'creditReview' : 'missingEndpoint'
      return
    }
  } else if (primary.action === 'income' || primary.action === 'expense') {
    if (primary.action === 'income' && primary.transferIfOwned) row.transferIfOwned = primary.transferIfOwned
    tx.type = primary.action
    tx.category = category?.category ?? 'other_' + tx.type
    if (categoryTypes[tx.category] && categoryTypes[tx.category] !== tx.type) {
      row.reason = 'ruleConflict'
      return
    }
  }
  row.state = 'ready'
  row.reason = ''
}
