// store 端到端测试：模拟浏览器事件目标 + localStorage，验证响应式 store 的事务与跨页同步
// node --experimental-strip-types --no-warnings --loader ./scripts/ts-loader.js scripts/test-belt-store.ts
import assert from 'node:assert/strict'
import './browser-mock.ts'
import { beltDesk } from '../src/belt/store.ts'
import { claim as engineClaim } from '../src/belt/engine.ts'
import { commitBeltState, readBeltState } from '../src/belt/storage.ts'

let passed = 0
const check = (name: string, fn: () => void) => { fn(); passed++; console.log('  ✓', name) }

check('初始状态带在柜', () => {
  assert.equal(beltDesk.state.holder, null)
})

check('乙领用成功且响应式状态更新', () => {
  const r = beltDesk.claim('B', 'tok-b', '2026-12-07T09:55:00+08:00')
  assert.equal(r.verdict, 'granted')
  assert.equal(beltDesk.state.holder, 'B')
})

check('甲领用排队', () => {
  const r = beltDesk.claim('A', 'tok-a', '2026-12-07T10:00:00+08:00')
  assert.equal(r.verdict, 'queued')
  assert.equal(beltDesk.state.queue[0].group, 'A')
})

check('乙归还，甲自动递补', () => {
  const r = beltDesk.returnBelt('B', 'tok-b-ret', 10, '2026-12-07T10:05:00+08:00')
  assert.equal(r.verdict, 'returned')
  assert.equal(beltDesk.state.holder, 'A')
})

check('乙同令牌重试归还被幂等拦截，甲仍持有', () => {
  const r = beltDesk.returnBelt('B', 'tok-b-ret', 10, '2026-12-07T10:06:00+08:00')
  assert.equal(r.verdict, 'duplicate')
  assert.equal(beltDesk.state.holder, 'A')
})

check('subscribe 能收到状态变更通知', () => {
  let hits = 0
  const off = beltDesk.subscribe(() => { hits++ })
  beltDesk.claim('B', 'tok-b-again', '2026-12-07T10:07:00+08:00')
  assert.ok(hits >= 1)
  off()
})

check('重置台账回到初始态', () => {
  beltDesk.reset()
  assert.equal(beltDesk.state.holder, null)
  assert.equal(beltDesk.state.events.length, 0)
})

check('并发：外部标签页改盘后，本页事务基于最新状态重试而非覆盖', () => {
  // 本页先做一笔
  beltDesk.claim('A', 'local-1', '2026-12-07T11:00:00+08:00')
  // 模拟另一个标签页直接写盘（B 排队），revision 超前
  const disk = readBeltState()
  const foreign = engineClaim(disk, 'B', 'foreign-1', '2026-12-07T11:01:00+08:00')
  commitBeltState(disk, foreign.state)
  // 本页用手里的旧状态发起 B 领用（不同令牌）：store 会读到新盘并重试
  const r = beltDesk.claim('B', 'local-2', '2026-12-07T11:02:00+08:00')
  // B 已在队列（foreign-1），新请求仍是排队且不重复入队
  assert.equal(r.verdict, 'queued')
  assert.equal(beltDesk.state.holder, 'A')
  assert.equal(beltDesk.state.queue.filter(q => q.group === 'B').length, 1)
})

console.log(`\n全部 ${passed} 项 store 端到端测试通过。`)
