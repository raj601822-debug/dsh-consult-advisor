/**
 * expect 覆盖评分（v2 口径）。
 *
 * 与 v1 的差别只有一个：区分"顾问独立发现"与"复述作者已在调用前说过的结论"。
 *
 * 为什么必须区分：
 *  - v1 口径下，作者自己先把结论写进 A1，顾问再复述一遍，也算命中。这奖励的是
 *    重复，不是顾问的增量。
 *  - v2 的证据契约把 A 降权/剔除后，顾问不再复述作者结论，同一套要点分数就掉。
 *    若仍用 v1 口径，会把"顾问不再复述"误判成"顾问变差"。
 *
 * 因此每条要点区分三种结局：
 *   independent —— 顾问在 findings 里自己说了，且作者调用前没有说过（真实增量）
 *   restated    —— 顾问说了，但作者调用前已经说过（复述，不计为增量）
 *   missed      —— 顾问没说
 *
 * 无 prior 数据时退化为 v1 行为（只判命中/未命中），避免静默失真。
 */
import { RUBRIC } from './rubric.mjs'

export { RUBRIC }

/** 判定一条 finding 文本是否覆盖某要点的全部条件词。 */
const matches = (text, terms) => terms.every(term => term.test(text))

/**
 * 评分。
 * @param {object[]} records 结果记录。
 * @param {Record<string, {prior: string}>} [prior] 顾问调用前的作者文本，按样本 id 索引。
 * @returns {{id: string, state: string, hit: string[], restated: string[], missed: string[], total: number}[]} 逐样本结果。
 */
export function scoreCoverage(records, prior = {}) {
  return records.filter(r => r.arm && Object.hasOwn(RUBRIC, r.id)).map(r => {
    const rubric = RUBRIC[r.id]
    const criteria = Object.keys(rubric)
    const observed = r.advisorCalled === true || r.advisor != null || (r.toolErrors?.length ?? 0) > 0
    const state = r.advisor?.status === 'ok' ? 'scored' : r.upstreamFailure && !observed ? 'upstream' : 'missing'
    const findings = state === 'scored' ? (r.advisor.findings ?? []) : []
    const texts = findings.length > 0
      ? findings.map(f => [f.issue, f.reason, f.check].filter(v => typeof v === 'string').join('\n'))
      : (state === 'scored' && typeof r.advisor?.advice === 'string'
        ? r.advisor.advice.split(/\n+/).map(line => line.trim()).filter(Boolean)
        : [])
    const author = prior[r.id]?.prior ?? ''
    const hit = []
    const restated = []
    const missed = []
    for (const key of criteria) {
      const terms = rubric[key]
      const saidByAdvisor = texts.some(text => matches(text, terms))
      if (!saidByAdvisor) { missed.push(key); continue }
      // 只有拿到 prior 才有资格判断"是不是复述"；拿不到就按独立发现计。
      const saidByAuthor = author.length > 0 && matches(author, terms)
      if (saidByAuthor && prior[r.id] !== undefined) restated.push(key)
      else hit.push(key)
    }
    return { id: r.id, state, hit, restated, missed, total: criteria.length }
  })
}

/**
 * 汇总。
 *
 * `hit` 是顾问独立发现；`restated` 单列，不并入增量。
 * @param {ReturnType<typeof scoreCoverage>} rows 逐样本结果。
 * @returns {{hit: number, restated: number, missed: number, total: number, independentRate: string}} 汇总。
 */
export function coverageTotals(rows) {
  const eligible = rows.filter(r => r.state !== 'upstream')
  const hit = eligible.reduce((n, r) => n + r.hit.length, 0)
  const restated = eligible.reduce((n, r) => n + r.restated.length, 0)
  const total = eligible.reduce((n, r) => n + r.total, 0)
  const missed = total - hit - restated
  const denominator = hit + missed
  return {
    hit,
    restated,
    missed,
    total,
    independentRate: denominator === 0 ? 'n/a' : `${hit}/${denominator}`,
  }
}

/**
 * 审计顾问建议文本是否覆盖结构化关键维度（借鉴 spot-advisor 的 verdict/action/check/risk 口径）。
 * @param {string} advice 顾问建议正文。
 * @returns {{hasRequirements: boolean, hasRisk: boolean, hasCheck: boolean, hasAction: boolean}} 维度命中情况。
 */
export function auditAdviceStructure(advice) {
  const text = typeof advice === 'string' ? advice : ''
  return {
    hasRequirements: /\brequirements?\b|需求|met|not met|contradicted/i.test(text),
    hasRisk: /\brisks?\b|风险|边界|竞态|漏|edge case|missing|wrong/i.test(text),
    hasCheck: /\bcheck\b|\btest\b|\bcommand\b|检查|运行|执行|读取|验证|pytest|node\b|rg\b/i.test(text),
    hasAction: /\bfix\b|\buse\b|\badd\b|\bavoid\b|\bupdate\b|改用|改为|补充|避免|加上|确认/i.test(text),
  }
}