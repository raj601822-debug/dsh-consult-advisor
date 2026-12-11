/**
 * 严重度门限的离线语料（测试与离线脚本共用同一份）。
 *
 * 语料覆盖三类结局：
 * - `silent`：顾问明确说 NO_CONCERNS（上游的静默机制，门限不参与）；
 * - `drop`：按格式输出但**只有低严重度** → 门限静默丢弃，不打扰主模型；
 * - `inject`：含 blocker/concern → 打回主模型；
 * - `fallback`：没按格式输出（老模型 / 截断 / 畸形）→ **保守整段打回**；
 * - `invalid`：空输出 → 解析失败（既不打回也不静默，按失败处理）。
 *
 * 这份语料用来做**机制验证**（断言「只有 blocker/concern 触发注入」）与
 * 打回率的前后对比；它**不是**生产打回率——生产口径要等三臂重复评测（竞品清单 #12）。
 */

/** @type {Array<{id: string, label: string, text: string, expect: 'silent'|'drop'|'inject'|'fallback'|'invalid'}>} */
export const SEVERITY_CORPUS = [
  {
    id: 'silent',
    label: '明确静默',
    text: 'NO_CONCERNS',
    expect: 'silent',
  },
  {
    id: 'silent-decorated',
    label: '加装饰的静默',
    text: '**NO_CONCERNS**',
    expect: 'silent',
  },
  {
    id: 'blocker-only',
    label: '只有 blocker',
    text: '[blocker] The parser drops the negation in the user\'s request: src/a.js:40 turns "not deleted" into "deleted".',
    expect: 'inject',
  },
  {
    id: 'concern-only',
    label: '只有 concern',
    text: '[concern] The A,B,A ordering case is not covered by any test, so the merge can still reorder items.',
    expect: 'inject',
  },
  {
    id: 'nit-only',
    label: '只有 nit',
    text: '[nit] Consider renaming `trim` to `clip` for clarity.',
    expect: 'drop',
  },
  {
    id: 'nit-multiple',
    label: '多条 nit',
    text: '[nit] Prefer `const` over `let` in the helper.\n[nit] The comment could mention the timeout.',
    expect: 'drop',
  },
  {
    id: 'blocker-and-nit',
    label: 'blocker + nit',
    text: '[blocker] The report claims the migration ran, but no migration tool call is visible in the transcript.\n[nit] The section title could be shorter.',
    expect: 'inject',
  },
  {
    id: 'concern-and-nits',
    label: 'concern + 两条 nit',
    text: '[concern] The daily budget was set to 1 call but the transcript shows 3 advisor calls.\n[nit] Wording nit.\n[nit] Another nit.',
    expect: 'inject',
  },
  {
    id: 'unstructured-prose',
    label: '未按格式输出（老模型散文）',
    text: 'The sign handling in src/a.js is wrong: it negates twice, so the counter-example in the user\'s request never triggers.',
    expect: 'fallback',
  },
  {
    id: 'unstructured-trailing-marker',
    label: '散文在前、标记在后',
    text: 'Here is what I found in the transcript.\n[concern] The A,B,A case is uncovered.',
    expect: 'fallback',
  },
  {
    id: 'unstructured-continuation',
    label: '标记行后跟无标记续行',
    text: '[concern] The A,B,A ordering case is not covered by any test.\nYou can check it with the sequence A, B, A.',
    expect: 'fallback',
  },
  {
    id: 'mixed-no-concerns',
    label: 'NO_CONCERNS 与 finding 混排',
    text: 'NO_CONCERNS\n[concern] Actually the A,B,A case is uncovered.',
    expect: 'fallback',
  },
  {
    id: 'numbered-marker',
    label: '编号 + 标记',
    text: '1. [blocker] The user asked for exactly 3 files; the reply lists 4.',
    expect: 'inject',
  },
  {
    id: 'bulleted-marker',
    label: '列表符号 + 标记',
    text: '- [concern] The reply never states which command verified the claim.',
    expect: 'inject',
  },
  {
    id: 'bold-marker',
    label: '加粗标记',
    text: '**[blocker]** The reply says the test passed, but no test output is visible.',
    expect: 'inject',
  },
  {
    id: 'uppercase-marker',
    label: '大写标记',
    text: '[BLOCKER] The reply says the file was deleted, but the transcript only shows a read.',
    expect: 'inject',
  },
  {
    id: 'alias-major',
    label: '别名 major → concern',
    text: '[major] The reply contradicts the user\'s "keep the original order" constraint.',
    expect: 'inject',
  },
  {
    id: 'alias-minor',
    label: '别名 minor → nit',
    text: '[minor] Tighter wording would read better here.',
    expect: 'drop',
  },
  {
    id: 'truncated',
    label: '超长输出被截断',
    text: `[blocker] ${'x'.repeat(20000)}`,
    expect: 'fallback',
  },
  {
    id: 'empty',
    label: '空输出',
    text: '   ',
    expect: 'invalid',
  },
]
