/**
 * dsh-latex —— 浏览器半。
 *
 * 前端（@deepseek-ai/dsh-client-ui-primitives 的 MarkdownText）本来就支持
 * `$...$` / `$$...$$` / \(...\) / \[...\] 和 ```math 代码块，唯一不渲染的是
 * ```latex / ```tex 代码块。这一半做四件小事：
 *
 *   1. 排版增强：宽公式横向滚动、KaTeX 报错不再是刺眼的裸红字；
 *   2. 代码块兜底：把 .md-code-block 里标记为 latex / tex 的公式，复用前端
 *      自己的 MarkdownText 渲染成真公式（默认折叠源码，可一键展开）；
 *   3. 复制：公式的复制走 KaTeX 自带的 MathML 注释
 *      （`<annotation encoding="application/x-tex">`）里的原始源码，
 *      块级公式右上角有 hover 按钮，选中公式按 Ctrl+C 也会得到干净源码，
 *      而不是渲染后那堆带换行的 span 文本；
 *   4. 复制：latex 代码块兜底预览的工具条同样复制原始源码。
 *
 * 不打包 KaTeX：统一基座里的 `@deepseek-ai/dsh-client-ui-primitives` 已经带着
 * 它，import 同一个模块既省体积又保证与全站排版一致。
 *
 * 代码块的 DOM 形如：
 *   div.md-code-block
 *     div[data-code-block-banner] > span（语言标签）/ 按钮
 *     pre.shiki.css-variables > code > span.line × n
 * 注意：语言只写在头部标签文本里，pre/code 上没有 language-* 类名，
 * 所以选择器必须以 .md-code-block 为锚点，源码按 span.line 拼接。
 */

window.__ModuleLoader__.load({
  id: 'dsh-latex',
  factory: (require) => {
    const module = { exports: {} }

    // 统一基座里的共享模块：任何一个缺失都只降级，绝不让整个页面 boot 失败。
    const OPTIONAL_ERRORS = {}
    const optional = (specifier) => {
      try {
        return require(specifier)
      } catch (error) {
        // 记录真实原因：之前直接 return null，导致 canRender:false 无法定位
        OPTIONAL_ERRORS[specifier] = String(error?.message ?? error)
        return null
      }
    }
    const React = optional('react')
    const ReactDomClient = optional('react-dom/client')
    const primitives = optional('@deepseek-ai/dsh-client-ui-primitives')
    const createRoot = typeof ReactDomClient?.createRoot === 'function' ? ReactDomClient.createRoot : null

    /**
     * MarkdownText 是 React.memo(...) 的产物，类型是 object 而不是 function；
     * 之前用 typeof === 'function' 判断，导致 canRender 永远为 false —— 这是
     * 修复从未执行、状态里一直显示 canRender:false 的真正原因。
     * memo 组件带有 $$typeof 标记，用它判断才正确。
     */
    const MARKDOWN_TEXT = primitives?.MarkdownText
    const isRenderableComponent = (value) => {
      if (typeof value === 'function') return true
      // React.memo / forwardRef 组件是对象，但一定带 $$typeof 标记；
      // 不接受任意对象，否则会把 absent 的导出误判为可用。
      return value !== null && typeof value === 'object' && typeof value.$$typeof === 'symbol'
    }

    const canRender = React !== null && createRoot !== null && isRenderableComponent(MARKDOWN_TEXT)

    /** 只处理这两种语言标记；`math` 由前端自己渲染，不重复插手。 */
    const LATEX_LANGS = new Set(['latex', 'tex'])

    const CSS = [
      /* ---- KaTeX 排版增强 ---- */
      '.katex-display{position:relative;max-width:100%;overflow-x:auto;overflow-y:hidden;padding-bottom:2px;scrollbar-width:thin;}',
      '.katex-display::-webkit-scrollbar{height:6px;}',
      '.katex-display::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2,#c9c9c9);border-radius:3px;}',
      '.katex-display::-webkit-scrollbar-track{background:transparent;}',
      '.katex-display>.katex{white-space:nowrap;}',
      /* 块级公式右上角的「复制 LaTeX」：hover 才出现，不打扰阅读 */
      '.dsh-latex-copy{position:absolute;top:2px;right:2px;opacity:0;pointer-events:none;',
      'transition:opacity .15s ease;appearance:none;border:1px solid var(--dsw-alias-border-l1,#dcdcdc);',
      'background:var(--dsw-alias-bg-overlay,rgba(255,255,255,.94));color:var(--dsw-alias-label-secondary,#8a8a8a);',
      'border-radius:6px;padding:0 8px;font-size:12px;line-height:20px;cursor:pointer;',
      'box-shadow:0 1px 4px rgba(0,0,0,.12);}',
      '.katex-display:hover>.dsh-latex-copy,.dsh-latex-copy:focus-visible{opacity:1;pointer-events:auto;}',
      '.dsh-latex-copy[data-state="ok"]{color:var(--dsw-alias-state-success-primary,#1a7f37);border-color:currentColor;}',
      /* KaTeX 解析失败：中性色，不铺红板。
         KaTeX 给错误节点带了内联 style="color:#cc0000"，内联优先级高于类，
         所以这里必须用 !important 才盖得住，否则永远是红的。 */
      '.katex-error{display:inline-block;max-width:100%;overflow-x:auto;vertical-align:baseline;',
      'padding:1px 6px;border-radius:6px;font-size:.92em;font-family:var(--dsw-font-mono,ui-monospace,monospace);',
      'color:var(--dsw-alias-label-secondary,#6b7280)!important;',
      'background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06))!important;',
      'border:1px solid var(--dsw-alias-border-l1,#dcdcdc)!important;}',
      /* 解析失败的块：只保留单行摘要，点击才展开原文。
         之前 3 行 clamp 仍会占掉半屏，这里收到 1 行。 */
      '.katex-error.dsh-latex-error-long{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;',
      'overflow:hidden;cursor:pointer;max-height:1.9em;white-space:normal;',
      'color:var(--dsw-alias-label-secondary,#6b7280)!important;',
      'background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06))!important;',
      'border-color:var(--dsw-alias-border-l1,#dcdcdc)!important;}',
      '.katex-error.dsh-latex-error-open{display:block;-webkit-line-clamp:unset;max-height:24em;overflow:auto;cursor:zoom-out;white-space:pre-wrap;}',
      /* ---- latex 代码块兜底 ---- */
      '.dsh-latex-host{margin:10px 0;display:flex;flex-direction:column;gap:6px;}',
      '.dsh-latex-preview{border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:10px;',
      'background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.05));padding:10px 14px;overflow-x:auto;}',
      '.dsh-latex-preview .katex-display{margin:0;}',
      '.dsh-latex-repaired{margin:8px 0;}',
      '.dsh-latex-plain{margin:0;padding:8px 12px;border-radius:10px;white-space:pre-wrap;',
      'font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:.92em;',
      'color:var(--dsw-alias-label-secondary,#6b7280);',
      'background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06));',
      'border:1px solid var(--dsw-alias-border-l1,#dcdcdc);overflow-x:auto;}',
      '.dsh-latex-repaired::before{content:"修复后内容（原文已折叠）";display:block;font-size:12px;',
      'line-height:18px;color:var(--dsw-alias-label-secondary,#8a8a8a);margin-bottom:4px;}',
      '.dsh-latex-bar{display:flex;align-items:center;gap:10px;font-size:12px;line-height:18px;',
      'color:var(--dsw-alias-label-secondary,#8a8a8a);}',
      '.dsh-latex-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,#dcdcdc);background:transparent;',
      'color:inherit;border-radius:6px;padding:1px 8px;font:inherit;cursor:pointer;transition:background .15s ease;}',
      '.dsh-latex-btn:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));}',
      '.dsh-latex-btn[data-state="ok"]{color:var(--dsw-alias-state-success-primary,#1a7f37);border-color:currentColor;}',
      '.dsh-latex-note{opacity:.85;}',
      '.dsh-latex-source-hidden{display:none!important;}',
    ].join('')

    /** 自检状态：挂在 window 上，控制台可查。 */
    // 每次加载都重建，不复用旧对象：否则页面里会残留上一个版本的诊断值，
    // 让人误以为是当前行为（踩过一次：lastError 一直是旧版的 "canRender=false"）。
    const STATUS = window.__dshLatexStatus = {
      version: '0.4.4', lastErrorTextLength: -1,
      loaded: false, applied: false, canRender: null, scans: 0,
      errorsSeen: 0, errorsRepaired: 0, lastError: null, applyError: null,
      bootstrapped: false, requireErrors: {},
    }
    STATUS.loaded = true
    STATUS.canRender = canRender
    STATUS.requireErrors = OPTIONAL_ERRORS

    /**
     * DOM 层启动：注入样式 + 安装观察器。
     *
     * apply 未被调用时（实测出现过 applied:false），这里仍要工作，
     * 所以它在 factory 里就执行一次；apply 再调用时是幂等的。
     */
    function bootstrap() {
      if (STATUS.bootstrapped) return
      if (typeof document === 'undefined' || document.body === null) return
      STATUS.bootstrapped = true
      try { injectStyle() } catch (error) { STATUS.lastError = 'injectStyle: ' + error.message }
      try { installCopyHook(null) } catch (error) { STATUS.lastError = 'installCopyHook: ' + error.message }
      try {
        const observer = new MutationObserver(schedule)
        observer.observe(document.body, { childList: true, subtree: true, characterData: true })
        // 兜底轮询：某些渲染路径不产生可观察变更
        setInterval(() => {
          try { decorateErrors() } catch { /* 单次扫描失败忽略 */ }
        }, 2500)
        STATUS.observing = true
      } catch (error) {
        STATUS.lastError = 'observer: ' + error.message
      }
      schedule()
    }

    /** 幂等注入样式表。 */
    function injectStyle() {
      if (document.querySelector('style[data-plugin="dsh-latex"]') !== null) return
      const style = document.createElement('style')
      style.dataset.plugin = 'dsh-latex'
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /**
     * 读代码块的语言标记：只存在于头部标签里。
     * 高亮可用时是原始 lang（latex / tex），否则是通用「代码」文案。
     */
    function readLang(block) {
      const banner = block.querySelector('[data-code-block-banner]')
      if (banner !== null) {
        const first = banner.querySelector('span')
        const text = (first?.textContent ?? '').trim().toLowerCase()
        if (text !== '') return text
      }
      const pre = block.querySelector('pre')
      const fromData = pre?.getAttribute('data-language') ?? pre?.getAttribute('data-lang')
      return typeof fromData === 'string' ? fromData.toLowerCase() : ''
    }

    /**
     * 取源码。shiki 的 span.line 之间没有换行文本节点，pre.textContent 会
     * 把多行公式粘成一行，所以优先按行拼接；plain 路径没有 line 节点时回退。
     */
    function readSource(block) {
      const pre = block.querySelector('pre')
      if (pre === null) return ''
      const lines = pre.querySelectorAll('span.line')
      const raw = lines.length > 0
        ? Array.from(lines, line => line.textContent ?? '').join('\n')
        : (pre.querySelector('code') ?? pre).textContent ?? ''
      return String(raw).replace(/\r\n/g, '\n').replace(/\n+$/, '')
    }

    /** 源码里若自带 $$，包一层之前先转义，避免把外层定界符闭合掉。 */
    function wrapMath(source) {
      return '$$\n' + source.replace(/\$\$/g, '\\$\\$') + '\n$$'
    }

    function unmountQuietly(root) {
      try { root.unmount() } catch { /* 已卸载或未挂载 */ }
    }

    /**
     * 每个 .md-code-block 一条记录：DOM 宿主、React root、上一次源码。
     * 用 Map 而不是 WeakMap，因为需要枚举来做孤儿清理。
     */
    const entries = new Map()
    /** 自动修复出来的预览容器：host 元素 -> { root }，用于卸载与孤儿清理。 */
    const repairs = new Map()
    let timer = null

    function renderPreview(entry) {
      entry.root.render(React.createElement(MARKDOWN_TEXT, {
        text: wrapMath(entry.source),
        streaming: false,
      }))
    }

    /** 原生 DOM 做工具条：不经过 React，重渲染也不会丢按钮。 */
    function buildBar(entry) {
      const bar = document.createElement('div')
      bar.className = 'dsh-latex-bar'

      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = 'dsh-latex-btn'
      toggle.textContent = '显示源码'
      toggle.addEventListener('click', () => {
        const hidden = entry.block.classList.toggle('dsh-latex-source-hidden')
        toggle.textContent = hidden ? '显示源码' : '隐藏源码'
      })

      const copy = document.createElement('button')
      copy.type = 'button'
      copy.className = 'dsh-latex-btn'
      copy.textContent = '复制 LaTeX'
      copy.addEventListener('click', () => {
        const clipboard = navigator.clipboard
        if (!clipboard?.writeText) return
        void clipboard.writeText(entry.source).then(() => {
          copy.textContent = '已复制'
          copy.dataset.state = 'ok'
          setTimeout(() => {
            copy.textContent = '复制 LaTeX'
            delete copy.dataset.state
          }, 1500)
        }).catch(() => { /* 剪贴板被拒绝时保持原样 */ })
      })

      const note = document.createElement('span')
      note.className = 'dsh-latex-note'
      note.textContent = '已按公式渲染'

      bar.append(toggle, copy, note)
      return bar
    }

    /**
     * 取 KaTeX 公式的原始 LaTeX 源码。
     * KaTeX 的 HTML 输出里带 MathML，`<annotation encoding="application/x-tex">`
     * 保存着渲染前的原文——这正是「选中复制会得到一堆换行」时该拿的东西。
     * @param {Element | null | undefined} node
     * @returns {string | null}
     */
    function texSourceOf(node) {
      if (node === null || node === undefined) return null
      // 传进来的可能是 `.katex` 本身、它内部的一个文本节点父元素，
      // 也可能是包着 `.katex` 的 `.katex-display`——三种都要能找到公式。
      const katex = typeof node.matches === 'function' && node.matches('.katex')
        ? node
        : (node.closest?.('.katex') ?? node.querySelector?.('.katex') ?? null)
      if (katex === null) return null
      const annotation = katex.querySelector('annotation[encoding="application/x-tex"]')
      if (annotation === null) return null
      const text = annotation.textContent
      return typeof text === 'string' && text.trim() !== '' ? text.trim() : null
    }

    /**
     * 给每个块级公式挂一个 hover 出现的「复制 LaTeX」。
     * 幂等：按钮已存在就跳过；React 重渲染冲掉后下一轮扫描会补挂。
     */
    function decorateDisplayMath() {
      const displays = document.querySelectorAll('.katex-display')
      for (const display of displays) {
        // 代码块兜底预览里已经有自己的复制按钮，不重复挂。
        if (display.closest('.dsh-latex-preview') !== null) continue
        if (display.querySelector(':scope > .dsh-latex-copy') !== null) continue
        const source = texSourceOf(display)
        if (source === null) continue

        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'dsh-latex-copy'
        button.textContent = '复制 LaTeX'
        button.title = '复制这段公式的 LaTeX 源码'
        button.addEventListener('click', (event) => {
          event.stopPropagation()
          const clipboard = navigator.clipboard
          if (!clipboard?.writeText) return
          void clipboard.writeText(source).then(() => {
            button.textContent = '已复制'
            button.dataset.state = 'ok'
            setTimeout(() => {
              button.textContent = '复制 LaTeX'
              delete button.dataset.state
            }, 1500)
          }).catch(() => { /* 剪贴板被拒绝时保持原样 */ })
        })
        display.appendChild(button)
      }
    }

    /**
     * 整段文字被当成公式解析失败时，KaTeX 会把全文塞进一个 `.katex-error`，
     * 配上错误底色就是一整屏红板。超过阈值的折成 3 行、点击展开；
     * 短错误保持原来的小徽标。只加 class、不改文本，React 重渲染也不会丢源码。
     */
    /** 单页最多修复这么多块，防止任何未知路径造成无限插入。 */
    const REPAIR_LIMIT = 24
    /** 已经尝试过的错误节点；保证同一节点只处理一次。 */
    const attempted = new WeakSet()
    /** 同一段文本最多尝试几次，防止 React 反复重建节点造成无限插入。 */
    const REPAIR_ATTEMPTS_PER_TEXT = 2
    /** 文本内容 → 已尝试次数。 */
    const textAttempts = new Map()

    function decorateErrors() {
      const errors = document.querySelectorAll('.katex-error')
      STATUS.scans += 1
      STATUS.errorsSeen = errors.length
      for (const error of errors) {
        // 逐条追踪：分支太多，任何一个 continue 都会让 errorsRepaired 停在 0
        STATUS.loopEntered = (STATUS.loopEntered ?? 0) + 1
        if (error.classList.contains('dsh-latex-error-open')) {
          STATUS.lastError = 'skip: has open class'
          continue
        }
        const text = error.textContent ?? ''
        STATUS.lastErrorTextLength = text.length
        // 不再按长度跳过：短错误同样是坏公式，也必须修复。
        if (text.trim() === '') {
          STATUS.lastError = 'skip: empty text (len=' + text.length + ')'
          continue
        }
        if (!error.classList.contains('dsh-latex-error-long')) {
          error.classList.add('dsh-latex-error-long')
          error.title = '公式没解析成功 · 点击展开原文'
        }
        // 自动修复，但每个错误节点只修一次：
        //   · attempted 是 WeakSet，同一节点第二次进来直接跳过；
        //   · 同一段文本最多尝试 REPAIR_ATTEMPTS_PER_TEXT 次（防 React 反复
        //     重建节点导致的无限插入，那是之前卡死的原因）。
        // 这样既保证新对话开箱可读，失败也不会循环。
        if (attempted.has(error)) continue
        attempted.add(error)

        try { repairError(error) } catch (cause) {
          STATUS.lastError = 'auto-repair: ' + String(cause?.message ?? cause)
        }
        if (error.dataset.dshLatexErrorClick === '1') continue
        error.dataset.dshLatexErrorClick = '1'
        error.addEventListener('click', () => {
          const open = error.classList.toggle('dsh-latex-error-open')
          error.title = open ? '点击收起' : '公式没解析成功 · 点击展开原文'
        })
      }
    }

    /**
     * 抢救一个「整段被当成公式」的失败块。
     *
     * 常见形态是模型把闭 `$$` 贴在公式末尾：解析器从行首的 `$$` 开始，
     * 一直吞到下一个行首 `$$`，于是错误文本 = 公式体 + `$$` + 正文。
     * 这里按第一个 `$$` 切开：前半当块级公式、后半当 Markdown 重新渲染。
     * 文本里没有 `$$` 时退化成代码块展示，至少不会再炸一次。
     *
     * @param {Element} error
     */

    // ---- 以下来自 lib/normalize.js（客户端 bundle 不能 import，故内联）----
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
    function normalizeMarkdown(text) {
      if (typeof text !== 'string' || text === '') return ''

      // 0a. 先抢救「开定界符连环境名一起被吞掉」的残缺块（孤立 \end{env}）
      let working = repairSwallowedEnvironment(text)
      // 0b. 再处理「节点开头是一段裸公式体」（丢了开定界符）
      working = repairMissingOpeningDelimiter(working)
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
    function hasMathHazard(text) {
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
    function splitGluedOpening(lines) {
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
    /**
     * 修复「节点开头是一段没有开定界符的公式体」的残缺块。
     *
     * 实测形态：错误节点从公式体中段开始，后面才出现第一个 `$$`：
     *
     *     \frac{\partial}{\partial x}\Big(...)=...$$
     *     **第 3 步** ...
     *
     * 这个 `$$` 本是上一段的**闭合**定界符，但因为没有开头，解析器把它当成
     * **开启**定界符，于是把后面整段正文都吞进公式里 —— 于是满屏不渲染。
     *
     * 修法：开头若不像 `$$` 起始、但内容明显是公式（含 TeX 命令），
     * 就在最前面补一个 `$$`，让第一个 `$$` 恢复成闭合定界符。
     *
     * @param {string} text 渲染失败节点的原文
     * @returns {string} 补全后的 Markdown
     */
    function repairMissingOpeningDelimiter(text) {
      if (typeof text !== 'string' || text === '') return text
      const trimmed = text.trimStart()
      if (trimmed.startsWith('$$')) return text
      if (trimmed.startsWith('$') && !trimmed.startsWith('$$')) return text

      // 第一个 `$$` 必须存在，且它前面这一段确实像公式
      const cut = text.indexOf('$$')
      if (cut <= 0) return text
      const head = text.slice(0, cut)
      if (head.trim() === '') return text
      // 像公式的判据：含 TeX 命令，且不含成片中文（成片中文说明是正文）
      const hasTex = /\\[a-zA-Z]{2,}/.test(head)
      const cjk = (head.match(/[\u4e00-\u9fff]/g) ?? []).length
      if (!hasTex || cjk > 12) return text

      const indent = text.slice(0, text.length - trimmed.length)
      const body = head.replace(/\s+$/, '')
      // 公式体里有裸 `&` / `\\` 说明它本来是 aligned 环境的内容：
      // 开环境被吞掉了，这里补回 \`\\begin{aligned}\`。
      const needsEnv = /(^|[^\\])&/.test(body) || /\\\\\s*$/m.test(body)
      const wrapped = needsEnv && !text.includes('\\begin{aligned}')
        ? '\\begin{aligned}\n' + body + '\n\\end{aligned}'
        : body
      return indent + '$$\n' + wrapped + '\n$$' + text.slice(cut + 2)
    }

    function repairSwallowedEnvironment(text) {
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

        // 节点开头往往是一段「丢掉开定界符的公式体」，它后面紧跟原来的 `$$`。
        // 只包到那个 `$$` 之前；不能把整段都包进环境，否则后面的正文会被一起吞掉。
        const tailAt = text.indexOf('$$')
        const bodyEnd = tailAt >= 0 && tailAt < at ? tailAt : at
        let body = text.slice(0, bodyEnd).trimEnd()
        // 去掉公式体末尾的句点/逗号后再判断是否为空
        if (body === '') continue

        let rest
        if (tailAt >= 0 && tailAt < at) {
          // 跳过原 `$$`，剩下的（若还有孤立 `\end{env}$$`）继续交给下一轮
          rest = text.slice(tailAt + 2)
          const closing = rest.indexOf(close)
          if (closing >= 0 && rest.indexOf(open) < 0) rest = rest.slice(closing + close.length)
          if (rest.startsWith('$$')) rest = rest.slice(2)
        } else {
          rest = text.slice(at + close.length)
          if (rest.startsWith('$$')) rest = rest.slice(2)
        }
        rest = rest.replace(/^\s*\n/, '').trim()

        const block = '$$\n' + open + '\n' + body + '\n' + close + '\n$$'
        return rest === '' ? block : block + '\n\n' + rest
      }

      return text
    }


    function repairError(error) {
      if (STATUS.errorsRepaired >= REPAIR_LIMIT) {
        STATUS.lastError = 'skip: repair limit reached'
        return
      }
      // 每个提前返回都必须留痕：之前静默 return，导致 errorsRepaired:0 却
      // lastError:null，无法判断是哪一道门挡住的。
      // 标记只说明「尝试过」，不说明「成功了」。之前一旦标记就永久跳过，
      // 于是第一次尝试失败（那时 canRender 还是 false）就再也没被重试过 ——
      // 这正是 errorsRepaired 一直停在 0 的原因。
      // 只修一次：标记即完成。重复尝试会不断插入节点，把页面拖死。
      if (error.dataset.dshLatexRepaired === '1') {
        STATUS.lastError = 'skip: already repaired'
        return
      }
      if (error.closest('.dsh-latex-repaired') !== null) { STATUS.lastError = 'skip: inside repaired'; return }
      const raw = error.textContent ?? ''
      STATUS.lastErrorTextLength = raw.length
      if (raw.trim() === '') { STATUS.lastError = 'skip: empty text'; return }

      // 同一段文本的尝试次数上限：防 React 重建节点导致无限插入
      const key = raw.length + ':' + raw.slice(0, 64)
      const tries = (textAttempts.get(key) ?? 0) + 1
      if (tries > REPAIR_ATTEMPTS_PER_TEXT) {
        STATUS.lastError = 'skip: text attempted ' + (tries - 1) + 'x'
        return
      }
      textAttempts.set(key, tries)

      // 统一交给 normalizeMarkdown：它覆盖了实测到的全部失败形态
      // （开/闭 $$ 位置、单行降级、$ 内侧空格、表格裸竖线、环境被吞）。
      const fixed = normalizeMarkdown(raw)

      const host = document.createElement('div')
      host.className = 'dsh-latex-repaired'
      const preview = document.createElement('div')
      preview.className = 'dsh-latex-preview'
      host.append(preview)

      // 先把容器接进文档，再 createRoot：React 18 对游离容器渲染时
      // 行为不可靠（实测会同步抛错，从而掉进下面的兜底分支）。
      error.dataset.dshLatexRepaired = '1'
      error.classList.add('dsh-latex-source-hidden')
      error.after(host)

      if (canRender) {
        try {
          const root = createRoot(preview)
          repairs.set(host, { root })
          root.render(React.createElement(MARKDOWN_TEXT, { text: fixed, streaming: false }))
          STATUS.errorsRepaired += 1
          STATUS.usedPlainFallback = false
          return
        } catch (cause) {
          STATUS.lastError = 'render: ' + String(cause?.message ?? cause)
        }
      }

      // 兜底：**不再把原始 LaTeX 塞进 <pre>**——那正是用户看到的
      // 「一大串代码」。改为把公式体剥掉标记后按行排成可读的行内文本，
      // 并明确标注这是未排版的降级显示。
      try {
        const text = degradedText(fixed)
        const pre = document.createElement('pre')
        pre.className = 'dsh-latex-plain'
        pre.textContent = text
        preview.append(pre)
        STATUS.errorsRepaired += 1
        STATUS.usedPlainFallback = true
      } catch (cause) {
        STATUS.lastError = 'fallback: ' + String(cause?.message ?? cause)
        // 连兜底都失败：撤掉容器，回到折叠的错误块（至少只占一行）
        host.remove()
        error.classList.remove('dsh-latex-source-hidden')
        error.dataset.dshLatexRepaired = '0'
      }
    }

    /**
     * 降级显示：把 LaTeX 标记压成接近自然阅读的文本。
     * 目标是「能读」，不是「能排版」——排版由 React 路径负责。
     * @param {string} markdown
     * @returns {string}
     */
    function degradedText(markdown) {
      return markdown
        // 去掉块级定界符行
        .replace(/^\s*\$\$\s*$/gm, '')
        // 去掉成对 $$...$$ 
        .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
        // 去掉行内 $...$
        .replace(/\$([^$\n]+)\$/g, '$1')
        // 常见 TeX 排版命令变成可读符号
        .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
        .replace(/\\dfrac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
        .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
        .replace(/\\lvert|\\rvert|\\vert/g, '|')
        .replace(/\\left|\\right/g, '')
        .replace(/\\partial/g, '∂')
        .replace(/\\alpha/g, 'α').replace(/\\beta/g, 'β')
        .replace(/\\gamma/g, 'γ').replace(/\\delta/g, 'δ')
        .replace(/\\lambda/g, 'λ').replace(/\\mu/g, 'μ')
        .replace(/\\pi/g, 'π').replace(/\\sigma/g, 'σ')
        .replace(/\\Sigma/g, 'Σ').replace(/\\infty/g, '∞')
        .replace(/\\cdot/g, '·').replace(/\\times/g, '×')
        .replace(/\\ne/g, '≠').replace(/\\le/g, '≤').replace(/\\ge/g, '≥')
        .replace(/\\in/g, '∈').replace(/\\sum/g, 'Σ')
        .replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}/g, '')
        .replace(/\\[a-zA-Z]+/g, '')
        .replace(/[{}]/g, '')
        .replace(/\\/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    }

    /**
     * 选中渲染后的公式再 Ctrl+C 时，把剪贴板换成原始 LaTeX。
     * 选区必须完整落在同一个 `.katex` 里才接管，跨公式/跨正文的复制保持原生行为。
     * @param {{ effect?: (fn: () => () => void) => void }} ctx
     */
    function installCopyHook(ctx) {
      if (window.__dshLatexCopyHook !== undefined) return
      const handler = (event) => {
        try {
          const selection = document.getSelection()
          if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return
          const from = selection.anchorNode
          const to = selection.focusNode
          if (from === null || to === null) return
          const fromElement = from.nodeType === 1 ? from : from.parentElement
          const toElement = to.nodeType === 1 ? to : to.parentElement
          const fromKatex = fromElement?.closest?.('.katex')
          const toKatex = toElement?.closest?.('.katex')
          if (fromKatex === undefined || fromKatex === null || fromKatex !== toKatex) return
          const source = texSourceOf(fromKatex)
          if (source === null) return
          event.clipboardData?.setData('text/plain', source)
          event.preventDefault()
        } catch {
          // 选区结构异常时交回浏览器默认行为
        }
      }
      document.addEventListener('copy', handler, true)
      window.__dshLatexCopyHook = handler
      if (typeof ctx?.effect === 'function') {
        ctx.effect(() => () => {
          document.removeEventListener('copy', handler, true)
          delete window.__dshLatexCopyHook
        })
      }
    }

    function processBlock(block) {
      const lang = readLang(block)
      if (!LATEX_LANGS.has(lang)) return

      const source = readSource(block)
      if (source.trim() === '') return

      const existing = entries.get(block)
      if (existing) {
        if (existing.source !== source) {
          existing.source = source
          renderPreview(existing)
        }
        return
      }

      const host = document.createElement('div')
      host.className = 'dsh-latex-host'
      const preview = document.createElement('div')
      preview.className = 'dsh-latex-preview'
      host.append(preview)

      const entry = { block, host, source, root: createRoot(preview) }
      entries.set(block, entry)
      renderPreview(entry)
      host.append(buildBar(entry))

      // 插在原代码块之后，并默认折叠源码。
      block.after(host)
      block.classList.add('dsh-latex-source-hidden')
    }

    /** 全量扫描；批量处理比逐个观察便宜，300ms 防抖足以避开流式的每个 token。 */
    function flush() {
      timer = null

      // 纯 DOM 装饰不依赖 React 模块（primitives / react-dom），要放在
      // canRender 判断之前：即使前端换了实现导致 canRender 为 false，
      // 解析失败的整段红字也必须被折叠、被染成中性色。
      try { decorateErrors() } catch { /* 单个节点异常不影响其他 */ }
      try { decorateDisplayMath() } catch { /* 同上 */ }

      if (!canRender) return
      try {
        for (const [block, entry] of entries) {
          if (!block.isConnected || !entry.host.isConnected) {
            unmountQuietly(entry.root)
            entries.delete(block)
          }
        }
        for (const [host, entry] of repairs) {
          if (!host.isConnected) {
            unmountQuietly(entry.root)
            repairs.delete(host)
          }
        }

        const blocks = document.querySelectorAll('.md-code-block')
        for (const block of blocks) processBlock(block)
      } catch {
        // 代码块兜底失败不影响页面其余部分
      }
    }

    function schedule() {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(flush, 300)
    }

    /**
     * 自检：把「浏览器半真的跑起来了」通过 Host RPC 记到
     * $DSH_HOME/cache/dsh-latex/client-mounted.json，方便排查加载问题。
     * apply 时连接通道可能还没就绪，所以失败后退避重试几次；仍失败就静默。
     */
    function report(connection) {
      let attempt = 0
      const ping = () => {
        attempt += 1
        try {
          const result = connection.rpc.call('/dsh-latex', 'ping', {
            href: String(location.href),
            userAgent: String(navigator.userAgent),
          })
          void Promise.resolve(result).then(reply => {
            if (reply?.ok === false && attempt < 5) setTimeout(ping, 1000 * attempt)
          }).catch(() => {
            if (attempt < 5) setTimeout(ping, 1000 * attempt)
          })
        } catch {
          if (attempt < 5) setTimeout(ping, 1000 * attempt)
        }
      }
      ping()
    }

    function apply(ctx) {
      STATUS.applied = true
      try {
        bootstrap()
        installCopyHook(ctx)
        // connection 只用于自检回写。注意：不能用 ctx.connection 直接读，
        // 未在 inject 中声明的服务这样访问会抛 "cannot get property ... without inject"；
        // 只能用 ctx.get() 可选获取。
        let connection
        try {
          connection = typeof ctx?.get === 'function' ? ctx.get('connection') : undefined
        } catch { connection = undefined }
        if (connection?.rpc !== undefined) report(connection)
      } catch (error) {
        STATUS.applyError = String(error?.message ?? error)
      }
      if (!canRender || document.body === null) return

      schedule()
    }

    // 与同版本能正常激活的插件（dsh-claude-style）保持一致的导出形状：
    // 带 __esModule 标记，并显式给出 apply。空 inject 表示不等待任何服务。
    module.exports.__esModule = true
    module.exports.inject = []
    module.exports.apply = apply
    module.exports.default = module.exports

    // 关键：apply 在某些组合下不会被调用（实测 applied:false 持续存在）。
    // DOM 层不依赖 React 与 slots，因此在 factory 返回前就启动，
    // 保证「样式 + 错误块修复」无论如何都生效。
    try { bootstrap() } catch (error) { STATUS.lastError = 'bootstrap: ' + error.message }

    return module.exports
  },
})
