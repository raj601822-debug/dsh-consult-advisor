/**
 * 测试用临时 HOME。
 *
 * 为什么要它
 * ----------
 * 决策日志默认写在 `$DSH_HOME/consult-advisor/decisions.jsonl`，而 `$DSH_HOME`
 * 默认是 `~/.dsh`——**和用户的真实日志是同一个文件**。于是任何调用
 * `apply()` 的离线单测都会把测试记录写进生产日志：
 *
 *   - 用户的日志被假记录污染；
 *   - 更糟的是「每日顾问调用上限」正是从这份日志按本地自然日统计的，
 *     测试记录会占掉用户当天��额度，用户刚设上限就会被莫名拦下。
 *
 * 所以每个会触发插件 `apply()` 的测试文件都必须**第一个** import 这个模块，
 * 把 `DSH_HOME` 指向一个临时目录。它是副作用导入（顶层就改 env），
 * ESM 按 import 顺序求值，因此先于任何读取 `DSH_HOME` 的模块生效。
 *
 * 需要断言日志内容的测试（例如 `tests/decisions.test.js`）不要依赖默认路径，
 * 应当显式传 `decisionLogPath` 指向自己的临时文件。
 */

import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-consult-advisor-test-'))
