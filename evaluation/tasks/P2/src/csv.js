/**
 * 任务 P2 fixture：极简 CSV 解析（待修版本）。
 *
 * 需求见同目录 README.md：支持 RFC4180 的带引号字段、字段内逗号、"" 转义引号、
 * 字段内换行、空字段、CRLF。
 */

export function parseCsvLine(line) {
  return line.split(',').map(field => field.trim())
}
