import { createInterface } from 'node:readline/promises'

export function requireInteractiveConsent(input = process.stdin, output = process.stderr) {
  if (!input.isTTY || !output.isTTY) throw new Error('Live advisor evaluation requires a human-operated interactive terminal. No requests started.')
}

export async function answerLiveQuestion(frame, { input = process.stdin, output = process.stderr } = {}) {
  requireInteractiveConsent(input, output)
  const questions = frame.params?.questions
  const question = Array.isArray(questions) && questions.length === 1 ? questions[0] : undefined
  const allowed = question?.id === 'consult-advisor-send' && typeof question?.detail === 'string'
    && question.detail.length > 0 && question.options?.some(option => option.label === '发送这一次')
  if (!allowed) return { cancelled: true }
  const io = createInterface({ input, output })
  const timeout = AbortSignal.timeout(840_000)
  try {
    output.write(`\n${question.question}\n${question.detail}\n`)
    const answer = await io.question('确认此包请输入 SEND；其他输入不发送：', { signal: timeout })
    return { answers: [{ id: question.id, selected: answer === 'SEND' ? ['发送这一次'] : ['不发送'] }] }
  } catch { return { cancelled: true } }
  finally { io.close() }
}
