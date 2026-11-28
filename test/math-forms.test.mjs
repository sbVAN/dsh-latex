/**
 * 用**前端真实的语法栈**验证 normalizeMarkdown 的效果。
 *
 * 前端 MarkdownText 用的是 micromark + gfm + math + KaTeX，
 * 所以这里必须用同一套东西判定，正则猜不出来（我们已经被正则坑过三次）。
 *
 * 依赖是可选的：没装就打印 SKIP 而不是失败，避免把仓库变成必须有 node_modules 才能跑。
 * 需要真实跑：
 *   npm i --no-save micromark-extension-math mdast-util-from-markdown mdast-util-math \
 *         micromark-extension-gfm mdast-util-gfm katex
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeMarkdown, hasMathHazard } from '../lib/normalize.js'

let fromMarkdown, math, mathFromMarkdown, gfm, gfmFromMarkdown, katex
let available = true
try {
  const fromMarkdownMod = await import('mdast-util-from-markdown')
  const mathExtMod = await import('micromark-extension-math')
  const mathMdastMod = await import('mdast-util-math')
  const gfmExtMod = await import('micromark-extension-gfm')
  const gfmMdastMod = await import('mdast-util-gfm')
  const katexMod = await import('katex')
  fromMarkdown = fromMarkdownMod.fromMarkdown
  math = mathExtMod.math
  mathFromMarkdown = mathMdastMod.mathFromMarkdown
  gfm = gfmExtMod.gfm
  gfmFromMarkdown = gfmMdastMod.gfmFromMarkdown
  katex = katexMod.default ?? katexMod
  if (typeof katex?.renderToString !== 'function') available = false
} catch {
  available = false
  console.log('SKIP: 未安装解析器依赖，跳过真实语法校验')
}

/**
 * 解析一段 Markdown，返回每个公式节点的 KaTeX 渲染结果与表格列宽。
 * @param {string} md
 */
function inspect(md) {
  const tree = fromMarkdown(md, {
    extensions: [gfm(), math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  })
  const nodes = []
  const tables = []
  const walk = (node) => {
    if (node.type === 'math' || node.type === 'inlineMath') {
      let error = null
      try {
        katex.renderToString(node.value, { displayMode: node.type === 'math', throwOnError: true })
      } catch (e) {
        error = String(e.message)
      }
      nodes.push({ kind: node.type, value: node.value, error })
      return
    }
    if (node.type === 'table') {
      tables.push(node.children.map(row => row.children.length))
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return { nodes, tables }
}

/** 把所有公式节点挖掉后，残留文本里还有 $ 就说明有未解析的公式。 */
function leftoverText(md) {
  const tree = fromMarkdown(md, {
    extensions: [gfm(), math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  })
  let leftover = ''
  const walk = (node) => {
    if (node.type === 'math' || node.type === 'inlineMath') return
    if (node.type === 'text' || node.type === 'inlineCode') leftover += node.value
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return leftover
}

const cases = [
  {
    name: '闭 $$ 贴在内容末尾（本次真实失败）',
    input: [
      '$$\\operatorname{Res}=\\lim_{z\\to0}\\frac{z^4}{(1-\\cos z)^2}',
      '=\\lim_{z\\to0}\\left[\\frac{4}{z}\\right].$$',
      '第一项 $\\to 4$',
    ].join('\n'),
  },
  {
    name: '单行 $$...$$ 会被降级为行内，需要展开',
    input: ['前文', '', '$$a+b=c$$', '', '后文'].join('\n'),
  },
  {
    name: '行内公式内侧空格 $= $',
    input: '写成 $\\sum a_nz^n$ 乘某个多项式 $= $ 已知级数',
  },
  {
    name: '行内公式内侧空格 $ x $',
    input: '也就是 $ E=mc^2 $ 这个式子',
  },
  {
    name: '表格内裸竖线',
    input: ['| 条件 | 值 |', '|---|---|', '| $|z|<1$ | 1 |'].join('\n'),
  },
  {
    name: '节点开头是裸公式体 + 后文（真实 msg1）',
    input: [
      '\\frac{\\partial}{\\partial x}\\Big(\\frac{\\partial u}{\\partial p}\\Big)=\\frac{\\partial^2 u}{\\partial x\\partial p}.$$',
      '',
      '**第 3 步**：',
      '$$\\frac{\\partial^2 u}{\\partial x\\partial q}=\\frac{\\partial}{\\partial q}\\Big(\\frac{\\partial u}{\\partial x}\\Big).$$',
    ].join('\n'),
  },
  {
    name: '被吞掉开环境的残缺块（真实错误节点文本）',
    input: [
      '[u,vw]&=\\Sigma\\left(\\frac{\\partial u}{\\partial q}\\right)\\\\',
      '&=v[u,w]+w[u,v].',
      '\\end{aligned}$$',
      '',
      '依据：普通乘积求导法则，$v,w$ 线性。',
    ].join('\n'),
  },
  {
    name: '开 $$ 与内容同行（本次真实失败之二）',
    input: ['$$\\begin{aligned}', '1(1)&\\quad x=1\\\\', '\\end{aligned}$$'].join('\n'),
  },
  {
    name: '已经正确的多行 display 公式',
    input: ['$$', 'x=1', '=y', '$$'].join('\n'),
  },
  {
    name: '正确的行内公式不应被改动',
    input: '质能关系 $E=mc^2$ 与 $\\lvert z\\rvert<1$',
  },
]

for (const c of cases) {
  test('规范化后无 KaTeX 错误：' + c.name, { skip: !available }, () => {
    const output = normalizeMarkdown(c.input)
    const { nodes, tables } = inspect(output)

    const broken = nodes.filter(n => n.error !== null)
    assert.equal(broken.length, 0, '仍有 KaTeX 错误: ' + JSON.stringify(broken.map(b => b.value.slice(0, 60))))

    const leftover = leftoverText(output)
    assert.ok(!leftover.includes('$'), '仍有未解析的 $ 残留: ' + JSON.stringify(leftover.slice(0, 80)))

    for (const width of tables) {
      assert.equal(new Set(width).size, 1, '表格列数不一致: ' + JSON.stringify(width))
    }
  })
}

test('幂等：规范化两次结果相同', () => {
  for (const c of cases) {
    const once = normalizeMarkdown(c.input)
    const twice = normalizeMarkdown(once)
    assert.equal(twice, once, '规范化不幂等: ' + c.name)
  }
})

test('正确的输入不被改动', () => {
  const clean = '质能关系 $E=mc^2$ 与\n\n$$\nx=1\n$$\n\n结束'
  assert.equal(normalizeMarkdown(clean), clean)
})

test('hasMathHazard 只对有隐患的文本返回 true', () => {
  assert.equal(hasMathHazard('正常文字 $E=mc^2$ 没问题'), false)
  assert.equal(hasMathHazard('这里有 $= $ 空格'), true)
  assert.equal(hasMathHazard('单行 $$a+b$$ 需要展开'), true)
})
