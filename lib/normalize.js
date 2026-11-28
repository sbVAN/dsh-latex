/**
 * dsh-latex —— Markdown 公式规范化。
 *
 * 纯字符串处理，零依赖，可以在浏览器半和测试里共用。
 *
 * 每一条规则都由 `test/math-forms.test.mjs` 用**前端真实的语法**
 * （micromark + gfm + math）与 KaTeX 实测过，不是猜的：
 *
 *   $$          开、闭定界符各自独占一行 → 正常 display 公式
 *   $$a+b$$     单行写法会被降级成行内公式，所以统一展开成三行
 *   $$a+b$$     闭定界符贴内容末尾 → KaTeX 报错并把后文吞进公式
 *   $= $        闭 $ 前有空格无法闭合，吞掉后面整段
 *   |$|z|<1$|   表格单元格内的 | 被当列分隔符，整张表解析失败
 */

/** 行内公式：$ 内侧不留空格，空内容直接丢弃定界符。 */
const INLINE_PADDING = /\$([^$\n]{1,400}?)\$/g

/**
 * 把一行里的 `$$...$$`（同一行内成对）展开成三行写法。
 * `$$a+b$$` 在 micromark 里会被解析成 inlineMath（降级），
 * 展开成 `$$\n a+b \n$$` 才是真正的 display 公式。
 * @param {string} line
 * @returns {string[]}
 */
function expandSingleLineDisplay(line) {
  if (!line.includes('$$')) return [line]

  // 整行就是 $$...$$（前后可有空白）
  const exact = /^\s*\$\$([\s\S]+?)\$\$\s*$/.exec(line)
  if (exact !== null) {
    const body = exact[1].trim()
    if (body === '' || body.includes('$$')) return [line]
    return ['$$', body, '$$']
  }

  // 行内嵌了一段 $$...$$：把闭定界符之前补换行，避免它被贴到内容末尾。
  const opened = /^(.*?)\$\$([\s\S]+?)\$\$([\s\S]*)$/.exec(line)
  if (opened === null) return [line]
  const before = opened[1]
  const body = opened[2]
  const after = opened[3]
  const out = []
  if (before.trim() !== '') out.push(before)
  out.push('$$', body.trim(), '$$')
  if (after.trim() !== '') out.push(after)
  return out
}

/**
 * 修正闭 `$$` 贴在内容末尾的行：`...公式$$` → 公式单独一行 + 独立的 `$$`。
 * 这是实测中唯一会让 KaTeX 直接报错并吞掉后文的形态。
 * @param {string[]} lines
 * @returns {string[]}
 */
function splitGluedClosing(lines) {
  const out = []
  for (const line of lines) {
    if (line.trim() === '$$' || !line.includes('$$')) {
      out.push(line)
      continue
    }
    const trimmed = line.trimEnd()
    if (!trimmed.endsWith('$$')) {
      out.push(line)
      continue
    }
    const body = trimmed.slice(0, -2)
    // 只有「本行没有别的 $$ 对」时才当成闭合定界符处理
    if (body.includes('$$')) {
      out.push(line)
      continue
    }
    if (body.trim() === '') {
      out.push(line)
      continue
    }
    out.push(body, '$$')
  }
  return out
}

/**
 * 表格单元格内的裸 `|` 会撞上列分隔符。把 `$...$` 里的 `|` 换成 `\vert`。
 * 已经写成 `\lvert` / `\rvert` 的不动。
 * @param {string} line
 * @returns {string}
 */
function fixTableBars(line) {
  if (!line.trimStart().startsWith('|')) return line
  if (!line.includes('$')) return line
  return line.replace(INLINE_PADDING, (segment, body) => {
    if (!body.includes('|')) return segment
    const fixed = body.replace(/\|/g, '\\vert ')
    return '$' + fixed.trim() + '$'
  })
}

/**
 * 规范化一段 Markdown，使公式能被前端的 KaTeX 正确渲染。
 *
 * 幂等：对已规范的文本再跑一次不会改变结果。
 * @param {string} text
 * @returns {string}
 */
export function normalizeMarkdown(text) {
  if (typeof text !== 'string' || text === '') return ''

  // 0. 先抢救「开定界符连环境名一起被吞掉」的残缺块
  let working = repairSwallowedEnvironment(text)
  let lines = working.replace(/\r\n/g, '\n').split('\n')

  // 1. 表格单元格里的竖线
  lines = lines.map(fixTableBars)

  // 2. 单行 $$...$$ 展开成 display 写法
  lines = lines.flatMap(expandSingleLineDisplay)

  // 3. 开 $$ 与内容同行 → 拆开（否则开定界符失效）
  lines = splitGluedOpening(lines)

  // 4. 闭 $$ 贴内容末尾 → 拆行
  lines = splitGluedClosing(lines)

  let result = lines.join('\n')

  // 5. 行内公式内侧空格：$ x$ / $x $ / $= $ 都会导致无法闭合
  result = result.replace(INLINE_PADDING, (segment, body) => {
    const trimmed = body.trim()
    if (trimmed === '') return ''
    return '$' + trimmed + '$'
  })

  return result
}

/**
 * 判断文本里是否还有明显的公式隐患（用于决定是否需要修复重渲染）。
 * @param {string} text
 * @returns {boolean}
 */
export function hasMathHazard(text) {
  if (typeof text !== 'string') return false
  const normalized = normalizeMarkdown(text)
  return normalized !== text.replace(/\r\n/g, '\n')
}

/**
 * 开 `$$` 与内容挤在同一行（`$$\begin{aligned}` 这类）会让开定界符失效：
 * 实测下公式内容变得残缺、闭 `$$` 反而被当成正文，KaTeX 直接报错。
 * 把这种行的 `$$` 拆到独立一行。
 * @param {string[]} lines
 * @returns {string[]}
 */
export function splitGluedOpening(lines) {
  const out = []
  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!trimmed.startsWith('$$') || trimmed.startsWith('$$$$')) {
      out.push(line)
      continue
    }
    const indent = line.slice(0, line.length - trimmed.length)
    const rest = trimmed.slice(2)
    if (rest.trim() === '') {
      // 已经是 `$$` 独占一行
      out.push(line)
      continue
    }
    // `$$内容...` → `$$` 独立一行 + 内容
    if (rest.includes('$$')) {
      // 同一行还有另一个 `$$`，交给 expandSingleLineDisplay 处理
      out.push(line)
      continue
    }
    out.push(indent + '$$', indent + rest)
  }
  return out
}

/** KaTeX 认识的多行环境。 */
const MATH_ENVIRONMENTS = ['aligned', 'align', 'gathered', 'cases', 'matrix', 'pmatrix', 'bmatrix', 'vmatrix', 'array', 'split']

/**
 * 修复「开定界符连同行内环境名一起被解析器吃掉」的残缺公式。
 *
 * 实测失败形态：模型写
 *
 *     $$\begin{aligned}
 *     [u,vw]&=...\\
 *     \end{aligned}$$
 *
 * 解析器把 `$$\begin{aligned}` 当成开栅栏吞掉，节点内容只剩 `[u,vw]&=...`
 * 加一个孤立的 `\end{aligned}$$`，`&` 裸露 → KaTeX 报错、后文被卷进来。
 *
 * 恢复方式：文本里出现 `\end{env}` 却没有配对的 `\begin{env}` 时，
 * 补回 `\begin{env}` 并用三行 `$$` 包起来；否则原样返回。
 *
 * @param {string} text 渲染失败节点的原文
 * @returns {string} 补全后的 Markdown
 */
export function repairSwallowedEnvironment(text) {
  if (typeof text !== 'string' || text === '') return text

  for (const env of MATH_ENVIRONMENTS) {
    const close = '\\end{' + env + '}'
    const open = '\\begin{' + env + '}'
    const at = text.indexOf(close)
    if (at < 0) continue
    // 只有「闭合在前面、开头在后面」才是被吃掉的开环境；
    // 文本里存在合法的 begin/end 配对时不能动它。
    const opened = text.lastIndexOf(open, at)
    if (opened >= 0) continue

    const body = text.slice(0, at).trimEnd()
    if (body === '') continue

    let rest = text.slice(at + close.length)
    // 紧随其后的 `$$` 是原来的闭定界符，去掉它再统一补齐。
    if (rest.startsWith('$$')) rest = rest.slice(2)
    rest = rest.replace(/^\s*\n/, '').trim()

    const block = '$$\n' + open + '\n' + body + '\n' + close + '\n$$'
    return rest === '' ? block : block + '\n\n' + rest
  }

  return text
}
