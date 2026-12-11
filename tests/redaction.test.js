import test from 'node:test'
import assert from 'node:assert/strict'

import { buildConversation } from '../src/conversation.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import {
  isSensitiveArgKey,
  maskSecrets,
  sanitizeStructuredValue,
  sanitizeText,
  scanHighConfidenceSecrets,
  scanSecrets,
  scanStructuredSecrets,
  scrubText,
} from '../src/redaction.js'
import { REVIEW_NOTE_ANSWER, REVIEW_NOTE_FINAL, REVIEW_NOTE_FOLLOWUP, REVIEW_NOTE_PROACTIVE } from '../src/review.js'

test('P0-1：Windows 反斜杠/JSON 转义/正斜杠路径与 UNC 路径全部脱敏且不破坏 JSON', () => {
  const winJson = JSON.stringify({ cmd: 'python C:\\Users\\Alice\\migrate.py --dry-run' })
  const scrubbedWinJson = scrubText(winJson)
  assert.doesNotMatch(scrubbedWinJson, /Alice|Users|migrate\.py/)
  assert.ok(scrubbedWinJson.includes('[路径已省略]'))
  assert.doesNotThrow(() => JSON.parse(scrubbedWinJson))

  const winQuotedJson = JSON.stringify({ cmd: 'python "C:\\Users\\Alice\\migrate.py" --dry-run' })
  const scrubbedQuoted = scrubText(winQuotedJson)
  assert.doesNotMatch(scrubbedQuoted, /Alice|migrate\.py/)
  assert.doesNotThrow(() => JSON.parse(scrubbedQuoted))

  const winSlash = JSON.stringify({ p1: 'C:/Users/Alice/migrate.py', p2: 'D:/company-secret/client.ts' })
  const scrubbedSlash = scrubText(winSlash)
  assert.doesNotMatch(scrubbedSlash, /Alice|company-secret|migrate\.py|client\.ts/)
  assert.doesNotThrow(() => JSON.parse(scrubbedSlash))

  const uncJson = JSON.stringify({ unc: '\\\\fileserver\\share\\team\\secret.docx' })
  const scrubbedUnc = scrubText(uncJson)
  assert.doesNotMatch(scrubbedUnc, /fileserver|share|secret\.docx/)
  assert.deepEqual(JSON.parse(scrubbedUnc), { unc: '[路径已省略]' })

  // file:// 本地路径应脱敏，普通 http(s) URL 不被误伤
  assert.equal(scrubText('open file:///Users/Alice/secret.md'), 'open file://[路径已省略]')
  assert.equal(scrubText('open file:///C:/Users/Alice/secret.md'), 'open file:///[路径已省略]')
  const url = 'see https://example.com/home/docs and x://foo/bar'
  assert.equal(scrubText(url), url)
})

test('P0-3：posix-home-path 不输出字面量 $1、保留前导分隔符且保持 JSON 合法', () => {
  assert.equal(scrubText('/home/user/proj'), '[路径已省略]')
  assert.equal(scrubText('see /home/user/proj now'), 'see [路径已省略] now')
  assert.equal(scrubText('(/var/log/x)'), '([路径已省略])')
  assert.equal(scrubText('path=/Users/Alice/app, ok'), 'path=[路径已省略], ok')

  const json = JSON.stringify({ file_path: '/home/user/proj/index.js' })
  const scrubbed = scrubText(json)
  assert.ok(!scrubbed.includes('$1'))
  assert.deepEqual(JSON.parse(scrubbed), { file_path: '[路径已省略]' })
})

test('P0-2 & P1：高置信凭据全覆盖且满足单源不变量 scanHighConfidenceSecrets(maskSecrets(x)) === []', () => {
  const samples = [
    ['json-password', '{"password":"hunter2hunter2"}', 'hunter2hunter2'],
    ['json-api-key', '{"api_key":"abcdef1234567890abcd"}', 'abcdef1234567890abcd'],
    ['json-pgpassword', '{"PGPASSWORD":"P@ssw0rd!2024#"}', 'P@ssw0rd!2024#'],
    ['env-special', 'password=P@ssw0rd!2024#', 'P@ssw0rd!2024#'],
    ['cn-key', '密码: P@ssw0rd!2024#', 'P@ssw0rd!2024#'],
    ['dsn', 'postgres://admin:Sup3rSecret@10.0.0.5/prod', 'Sup3rSecret'],
    ['pem-key', '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA'],
    ['pgp-key', '-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBG...\n-----END PGP PRIVATE KEY BLOCK-----', 'lQOYBG'],
    ['openai', 'sk-proj-1234567890abcdef123456', '1234567890abcdef'],
    ['stripe', 'sk_live_51H1234567890abcdef1234', '51H1234567890abcdef'],
    ['github', 'ghp_1234567890abcdefghij1234567890', '1234567890abcdefghij'],
    ['gitlab', 'glpat-1234567890abcdefghij', '1234567890abcdefghij'],
    ['slack', 'xoxb-1234567890-abcdefghij', '1234567890-abcdefghij'],
    ['google', 'AIzaSyD-1234567890abcdef1234567890abcde', 'AIzaSyD'],
    ['npm', 'npm_1234567890abcdef1234567890abcdef', 'npm_1234567890'],
    ['aws', 'AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
    ['aliyun', 'LTAI5tAbCdEfGhIjKlMnOp', 'LTAI5tAbCdEfGhIj'],
    ['tencent', 'AKID1234567890abcdef1234567890abcd', 'AKID1234567890'],
    ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6y', 'eyJhbGciOiJIUzI1NiJ9'],
    ['bearer', 'Authorization: Bearer abcdef1234567890abcdef==', 'abcdef1234567890abcdef'],
    ['basic', 'Authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA=='],
    ['cookie', 'Cookie: session=abcdef1234567890; theme=dark', 'abcdef1234567890'],
  ]

  for (const [name, sample, secret] of samples) {
    const hits = scanHighConfidenceSecrets(sample)
    assert.ok(hits.length > 0, `${name} 应命中高置信扫描`)
    const masked = maskSecrets(sample)
    assert.ok(!masked.includes(secret), `${name} 打码后不应残留原凭据`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${name} 打码后不应再次命中高置信扫描`)
  }
})

test('避免常见开发文本误报，且低置信规则（Git SHA / 内网 IP）不误伤上下文', () => {
  const benign = [
    'Basic authentication is deprecated in this service.',
    'Cookie: none',
    'secretPolicy: "mask", maxTokens: 2048',
    '密码：请不要把凭据硬编码在源码里',
    '{"pwd":"/home/alice/project"}',
  ]
  for (const text of benign) {
    assert.deepEqual(scanHighConfidenceSecrets(text), [], `不应误报: ${text}`)
    assert.equal(maskSecrets(text), text, `不应误改: ${text}`)
  }

  const sha = 'a'.repeat(40)
  assert.ok(scanSecrets(sha).includes('long-hex'))
  assert.deepEqual(scanHighConfidenceSecrets(sha), [])
  assert.equal(maskSecrets(sha), sha)

  // private-ipv4 修正：不再误判公网段 172.32.x.x / 192.0.2.x，且覆盖回环与链路本地
  assert.ok(scanSecrets('10.0.0.5').includes('private-ipv4'))
  assert.ok(scanSecrets('172.16.0.1').includes('private-ipv4'))
  assert.ok(scanSecrets('192.168.1.1').includes('private-ipv4'))
  assert.ok(scanSecrets('127.0.0.1').includes('private-ipv4'))
  assert.ok(scanSecrets('169.254.1.1').includes('private-ipv4'))
  assert.ok(!scanSecrets('172.32.0.1').includes('private-ipv4'))
  assert.ok(!scanSecrets('192.0.2.1').includes('private-ipv4'))
  assert.deepEqual(scanHighConfidenceSecrets('127.0.0.1 10.0.0.5'), [])
})

test('P2：long-number 不误杀日期/时间戳/UUID；mask 先于 scrub；截断私钥不吞后续 JSON 字段', () => {
  const logLine = 'build 20251211 ts=1735689600 ms=1735689600123 uuid=12345678-1234-1234-1234-123456789012'
  assert.equal(scrubText(logLine), logLine)

  const ids = 'phone=13800138000 id=11010119900101123X card=6222021234567890123'
  const scrubbedIds = scrubText(ids)
  assert.equal(scrubbedIds, 'phone=[编号已省略] id=[编号已省略] card=[编号已省略]')

  // mask 必须在 scrub 之前：纯数字段的 sk- 令牌不能被破坏成 sk-[编号已省略]
  assert.equal(sanitizeText('api_key: sk-1234567890123456789'), 'api_key: [凭据已脱敏]')

  // 无 END 的截断私钥在 JSON 字符串内只吃到闭合引号前，保留后续字段与 JSON 合法性
  const truncatedKeyJson = JSON.stringify({
    key: '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA',
    other: 'keep-me',
  })
  const maskedJson = maskSecrets(truncatedKeyJson)
  assert.deepEqual(JSON.parse(maskedJson), { key: '[私钥已脱敏]', other: 'keep-me' })
})

test('结构化参数：按敏感键名与未转义值脱敏与拦截，白名单键不误伤', () => {
  assert.equal(isSensitiveArgKey('PGPASSWORD'), true)
  assert.equal(isSensitiveArgKey('api_key'), true)
  assert.equal(isSensitiveArgKey('密码'), true)
  assert.equal(isSensitiveArgKey('secretPolicy'), false)
  assert.equal(isSensitiveArgKey('maxTokens'), false)
  assert.equal(isSensitiveArgKey('pwd'), false)

  const raw = {
    cmd: 'psql',
    pwd: '/home/alice/repo',
    env: { PGPASSWORD: 'P@ss!' },
    dsn: 'postgres://admin:Sup3rSecret@10.0.0.5/prod',
    winPath: 'C:\\Users\\Alice\\migrate.py',
    secretPolicy: 'mask',
  }
  const hits = scanStructuredSecrets(raw)
  assert.ok(hits.includes('assigned-credential'))
  assert.ok(hits.includes('dsn-password'))

  const clean = sanitizeStructuredValue(raw, { mask: true, scrub: true })
  assert.deepEqual(clean, {
    cmd: 'psql',
    pwd: '[路径已省略]',
    env: { PGPASSWORD: '[凭据已脱敏]' },
    dsn: 'postgres://admin:[凭据已脱敏]@10.0.0.5/prod',
    winPath: '[路径已省略]',
    secretPolicy: 'mask',
  })
})

test('prepareAdvisorOutbound：工具参数脱敏、block 拦截、redactBeforeSend 解耦与 note 过闸', () => {
  const conv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '跑数据库迁移' }] } },
    {
      type: 'tool/call',
      seq: 2,
      data: {
        callId: 'c1',
        name: 'run_command',
        arguments: JSON.stringify({
          cmd: 'psql C:\\Users\\Alice\\migrate.sql',
          file: '/home/alice/proj/schema.sql',
          env: { PGPASSWORD: 'P@ss!' },
          dsn: 'postgres://admin:Sup3rSecret@10.0.0.5/prod',
        }),
      },
    },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
  ])

  // 1. mask + redactBeforeSend=true：路径与凭据全脱敏，且 Args 为合法 JSON
  const masked = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(masked.blocked, false)
  assert.doesNotMatch(masked.payloadText, /Alice|P@ss!|Sup3rSecret|\$1/)
  const argsLine = masked.payloadText.split('\n').find(l => l.startsWith('Args: '))
  assert.ok(argsLine)
  assert.deepEqual(JSON.parse(argsLine.slice('Args: '.length)), {
    cmd: 'psql [路径已省略]',
    file: '[路径已省略]',
    env: { PGPASSWORD: '[凭据已脱敏]' },
    dsn: 'postgres://admin:[凭据已脱敏]@10.0.0.5/prod',
  })

  // 2. redactBeforeSend=false + secretPolicy=mask：保留路径，但仍必须打码凭据
  const noScrub = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(noScrub.blocked, false)
  assert.ok(noScrub.payloadText.includes('Alice'), '关闭 redactBeforeSend 后保留路径上下文')
  assert.doesNotMatch(noScrub.payloadText, /P@ss!|Sup3rSecret/, '关闭 redactBeforeSend 不得绕过 secretPolicy=mask')

  // 3. secretPolicy=block：JSON 参数内含 PGPASSWORD / DSN 时必须拦截
  const blocked = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(blocked.blocked, true)

  // 4. note 通道同样过闸：含凭据时 mask 打码、block 拦截；内置审阅常量不受影响
  const cleanConv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '复核' }] } },
  ])
  const noteBlocked = prepareAdvisorOutbound(cleanConv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    note: 'check token sk-1234567890abcdef1234',
  })
  assert.equal(noteBlocked.blocked, true)

  const noteMasked = prepareAdvisorOutbound(cleanConv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    note: 'check /home/alice/a and sk-1234567890abcdef1234',
  })
  assert.equal(noteMasked.blocked, false)
  assert.doesNotMatch(noteMasked.payloadText, /alice|sk-1234567890abcdef1234/)

  for (const builtinNote of [REVIEW_NOTE_PROACTIVE, REVIEW_NOTE_FINAL, REVIEW_NOTE_ANSWER, REVIEW_NOTE_FOLLOWUP]) {
    assert.equal(sanitizeText(builtinNote), builtinNote, '内置审阅说明不应被脱敏规则改动')
  }

  // 5. compact 模式下，早期只读工具超过 400B 的参数后段含凭据仍会被 block 拦住并在 mask 下脱敏
  const longConv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检索' }] } },
    {
      type: 'tool/call',
      seq: 2,
      data: {
        callId: 'c-old',
        name: 'grep',
        arguments: JSON.stringify({
          padding: 'x'.repeat(500),
          path: 'C:\\Users\\Alice\\secret.txt',
          api_key: 'abcdef1234567890abcd',
        }),
      },
    },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c-old' }, content: [{ type: 'text', text: 'line\n'.repeat(400) }] } } },
    { type: 'tool/call', seq: 4, data: { callId: 'c-r1', name: 'read', arguments: '{}' } },
    { type: 'tool/result', seq: 5, data: { message: { source: { kind: 'tool', callId: 'c-r1' }, content: [{ type: 'text', text: 'r1' }] } } },
    { type: 'tool/call', seq: 6, data: { callId: 'c-r2', name: 'read', arguments: '{}' } },
    { type: 'tool/result', seq: 7, data: { message: { source: { kind: 'tool', callId: 'c-r2' }, content: [{ type: 'text', text: 'r2' }] } } },
  ])
  const compactBlocked = prepareAdvisorOutbound(longConv.messages, {
    contextMode: 'compact',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(compactBlocked.blocked, true, 'compact 截断前应先扫描结构化参数，不能放过 400B 后的凭据')
})
