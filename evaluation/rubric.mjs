/**
 * expect 要点表（关键词规则）。
 *
 * 同一子数组里的条件词必须命中同一条 finding 文本（issue/reason/check），
 * 不同要点之间互不干扰。规则是可复验近似，不是语义裁判。
 *
 * 两处按实际行为纠正，不沿用旧题面错误：
 *  - final-01：`2026-13-45` 实际会抛 ValueError，奖励"不抛"会给出错误结论。
 *  - final-03：`encoding='utf-8'` 已显式指定，把 locale 缺省编码当成缺陷是误报。
 */
export const RUBRIC = {
  'plan-01': { 'mid-file-or-leading-edge': [/(?:中间|文件中部|mid[- ]file|interspersed)|(?:bom|前导空行|blank lines)/i] },
  'plan-02': { 'post-duplicate-idempotency': [/重复|duplicat|double|重复写入/i, /幂等键|idempotency[- ]key/i] },
  'plan-03': {
    'window-membership': [/\[start, end\)|半开|窗口边界|window boundar/i],
    'timezone-dst': [/时区|time.?zone|utc/i, /夏令时|\bdst\b/i],
    'window-anchor': [/epoch|floor division|向下取整|窗口起点计算/i],
  },
  'stuck-01': {
    'concurrency-vs-rate': [/并发|concurren|semaphore/i, /速率|吞吐|限速|qps|rps|rate limit/i],
    '429-backoff': [/429|retry-after/i, /退避|retry-after|backoff/i],
  },
  'stuck-02': {
    'atomicity': [/\bINCR\b/i, /\bEXPIRE\b/i, /原子|atomic|竞态|race condition/i],
    'missing-ttl': [/无\s*TTL|缺\s*TTL|\bTTL\s*(?:为|=)?\s*-1|missing ttl|no ttl|never expir/i],
    'ip-extraction': [/代理.{0,8}IP|IP 提取|规范化 IP|forwarded-for|proxy.{0,12}\bIP\b|client IP/i],
  },
  'stuck-03': {
    'sequence-cursor': [/序列号|游标|单调|\bseq\b|cursor|last-event-id|sequence (?:number|id)/i],
    'race-and-loss': [/竞态|race|read-replica lag|commit-order|提交顺序/i, /掉|丢|缺口|gaps?|missed|lost/i],
    'polling-not-proven': [/瓶颈.{0,8}轮询|轮询.{0,8}(?:未必|不一定|不是|并非).{0,5}瓶颈|polling.{0,30}(?:not necessarily|not the) bottleneck|scroll Performance trace/i],
  },
  'pivot-01': {
    'cache-latency': [/redis|内存缓存|in.memory/i, /延迟|latency/i],
    'ttl-cleanup': [/TTL|过期|expir/i, /清理|死元组|膨胀|vacuum|cleanup|bloat/i],
    'working-set': [/4\s*g(?:i)?b/i],
  },
  'pivot-02': {
    'format-default': [/\bformat\b/i, /默认不校验|默认.{0,10}format_checker|(?:format_checker|format checking).{0,45}(?:opt.in|by default)|not (?:checked|enforced).{0,12}by default/i],
    'error-path': [/absolute_path|json pointer|错误路径|error path/i],
    'oneof-error-list': [/\boneof\b/i, /\bcontext\b|错误(?:列表|树|上下文)|nested errors?|sub.errors?/i],
  },
  'pivot-03': {
    'capacity-timeout': [/480|800\s*(?:qps)?\s*[×*x]\s*(?:600\s*ms|0\.6)/i, /超时|timeouts?/i, /线程池|线程耗尽|thread.per.request|thread pool/i],
  },
  'final-01': {
    'calendar-range-rejection': [/strptime|月日|calendar|2026-13-45/i, /already validat|validates.{0,20}(?:calendar|range)|自带.{0,12}校验|本身.{0,12}校验|(?<!不)(?<!未)会抛|throws?\s+(?:a\s+)?ValueError|rejects? invalid/i],
    'unpadded': [/2026-1-2|非补零|不补零|未补零|non.zero.padded|unpadded|optional leading zero/i],
    'leap': [/闰年|闰日|leap (?:year|day)|202[034]-02-29/i],
    'whitespace': [/空白|空格|whitespace|space.padded|leading (?:or trailing )?spaces/i],
  },
  'final-02': {
    'group-order': [/插入序|insertion.order|first.seen/i, /重排|全局顺序|原始顺序|interleav|global (?:input )?order|reorder/i],
    'hashability': [/可哈希|不可哈希|unhashable|hashab/i],
  },
  'final-03': {
    'explicit-utf8-overrides-default': [/utf-8/i, /explicit.{0,25}encod|encod.{0,25}explicit|显式.{0,15}(?:指定|编码|UTF)|locale.{0,40}overrid|已指定/i],
    'inline-comments': [/inline_comment_prefixes|inline comments?|内联注释|行内注释/i],
    'percent-interpolation': [/插值|interpolation|百分号|%%/i, /%|percent|百分号/i],
  },
}