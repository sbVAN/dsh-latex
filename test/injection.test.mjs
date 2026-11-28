import assert from 'node:assert/strict'
import test from 'node:test'

const { looksLikeMath, hasMathMarkup } = await import('../lib/prompt.js')

test('解题类首句能触发注入（之前全部漏掉）', () => {
  for (const text of [
    '完成红勾题目',
    '完成红圈题目',
    '/universal-problem-playbook',
    '这几道题怎么做',
    '帮我看看第3题',
    '求解',
  ]) {
    assert.ok(looksLikeMath(text), '应触发: ' + text)
  }
})

test('无关对话不触发（避免污染普通会话）', () => {
  for (const text of [
    '现在的工作流是什么样的',
    '检查CA证书漏洞',
    '创建一个插件',
    'https://github.com/x/y',
  ]) {
    assert.ok(!looksLikeMath(text), '不应触发: ' + text)
  }
})

test('hasMathMarkup 只认真正的公式标记', () => {
  assert.ok(hasMathMarkup('结论 $\\frac{a}{b}$'))
  assert.ok(hasMathMarkup('$$x=1$$'))
  assert.ok(hasMathMarkup('$$\\begin{aligned}'))
  assert.ok(!hasMathMarkup('环境变量 $PATH 和 $HOME'))
  assert.ok(!hasMathMarkup('普通文字，没有公式'))
})

test('会话事件能识别助手写出的公式', () => {
  // 模拟助手回答，含公式 → 应触发
  const reply = '由定义 $[u,v]=\\sum_\\alpha \\frac{\\partial u}{\\partial q}$ 可得。'
  assert.ok(hasMathMarkup(reply))
})
