/**
 * 评测诊断日志写入器（仅在 `CONSULT_ADVISOR_DIAG === '1'` 时落盘）。
 *
 * 只写结构化元数据（tag + JSON），绝不写入对话正文、用户文本或密钥，
 * 供 `evaluation/arms.mjs` 与探针区分「发起 / 契约丢弃 / 闸门拦截 / 成功送达」。
 *
 * 必须同步落盘：若用动态 `import('node:fs')` 异步写，调用方 `void writeDiag(...)`
 * 后紧接着触发 `turn/end` 时，宿主评测脚本会在微任务尚未落盘前读走并删掉临时文件。
 */

import { appendFileSync } from 'node:fs'

/**
 * 同步写入一条诊断记录；未开启 `CONSULT_ADVISOR_DIAG=1` 时零开销返回。
 * @param {string} tag 事件标签。
 * @param {object} data 结构化元数据。
 */
export function writeDiag(tag, data) {
  if (process.env.CONSULT_ADVISOR_DIAG !== '1') return
  try {
    appendFileSync(
      process.env.CONSULT_ADVISOR_DIAG_FILE ?? 'route-diag.log',
      `${new Date().toISOString()} ${tag} ${JSON.stringify(data)}\n`,
    )
  } catch { /* 诊断失败不影响主流程 */ }
}
