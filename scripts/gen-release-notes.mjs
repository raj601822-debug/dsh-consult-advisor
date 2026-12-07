#!/usr/bin/env node
/**
 * Generate bilingual GitHub Release notes in one call.
 * Usage: node scripts/gen-release-notes.mjs > RELEASE_NOTES.md
 */

import { execFileSync } from 'node:child_process'

const repo = 'raj601822-debug/dsh-consult-advisor'
const current = process.argv[2] || 'v0.4.2'

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim()
}

function gh(args) {
  return run('gh', args)
}

const tags = gh(['release', 'list', '--repo', repo, '--limit', '100', '--json', 'tagName', '--jq', '.[].tagName'])
  .split('\n')
  .filter(Boolean)

const currentIndex = tags.indexOf(current)
if (currentIndex < 0) throw new Error(`tag ${current} is not a published release`)
const previous = tags[currentIndex + 1]

// Get commit subjects through the GitHub API so the script does not depend on local git state.
const compare = previous
  ? JSON.parse(gh(['api', `repos/${repo}/compare/${previous}...${current}`, '--jq', '[.commits[] | {sha: .sha[0:7], message: .commit.message}]']))
  : JSON.parse(gh(['api', `repos/${repo}/commits`, '--paginate', '--jq', `[.[] | {sha: .sha[0:7], message: .commit.message}]`]))
const commits = compare.map(({ sha, message }) => `${sha} ${String(message).split('\n')[0]}`)

const notes = `## 简体中文

- **最新版本**：\`${current}\`
- **上一个版本**：${previous ? `\`${previous}\`` : '无（首次发布）'}
- **变更**：${commits.length} 个提交

${commits.map((line) => `- ${line}`).join('\n')}

完整差异：${previous ? `https://github.com/${repo}/compare/${previous}...${current}` : `https://github.com/${repo}/commits/${current}`}

---

## English

- **Latest version**: \`${current}\`
- **Previous version**: ${previous ? `\`${previous}\`` : 'none (initial release)'}
- **Changes**: ${commits.length} commits

${commits.map((line) => `- ${line}`).join('\n')}

Full diff: ${previous ? `https://github.com/${repo}/compare/${previous}...${current}` : `https://github.com/${repo}/commits/${current}`}
`

process.stdout.write(notes)
