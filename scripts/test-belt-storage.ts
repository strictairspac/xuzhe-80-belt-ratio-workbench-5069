// 存储层集成测试：模拟两个标签页共享一个 localStorage，验证并发互斥、幂等与持久化
// node --experimental-strip-types --no-warnings --loader ./scripts/ts-loader.js scripts/test-belt-storage.ts
import assert from 'node:assert/strict'
import { claim, returnBelt } from '../src/belt/engine.ts'
import { commitBeltState, readBeltState, resetBeltStorage } from '../src/belt/storage.ts'
import type { BeltState } from '../src/belt/types.ts'

// ---- 浏览器环境最小模拟 ----
class MemoryStorage {
  private map = new Map<string, string>()
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null }
  setItem(k: string, v: string) { this.map.set(k, v) }
  removeItem(k: string) { this.map.delete(k) }
  clear() { this.map.clear() }
}
const sharedStorage = new MemoryStorage()
// storage.ts 直接用全局 localStorage
;(globalThis as Record<string, unknown>).localStorage = sharedStorage

let passed = 0
const check = (name: string, fn: () => void) => { fn(); passed++; console.log('  ✓', name) }
const at = (t: string) => `2026-12-07T${t}:00+08:00`

// 一个标签页：读盘→引擎计算→乐观提交，返回最终落盘状态
function tabClaim(group: 'A' | 'B', requestId: string, time: string) {
  const snapshot = readBeltState()
  const result = claim(snapshot, group, requestId, at(time))
  const committed = commitBeltState(snapshot, result.state)
  return { verdict: result.verdict, state: committed }
}
function tabReturn(group: 'A' | 'B', requestId: string, minutes: number, time: string) {
  const snapshot = readBeltState()
  const result = returnBelt(snapshot, group, requestId, minutes, at(time))
  const committed = commitBeltState(snapshot, result.state)
  return { verdict: result.verdict, state: committed }
}

// 场景 1：首次打开加载初始台账
check('首次打开得到空台账、带在柜中', () => {
  const s = readBeltState()
  assert.equal(s.holder, null)
  assert.equal(s.queue.length, 0)
  assert.equal(s.plan.reservedFor, 'B')
})

// 场景 2：两个标签页同一时刻基于同一份盘态提交领用（都在写入前读取）
check('两标签页同刻抢领：先写者成功，后写者 revision 冲突需重读重试', () => {
  // 两边都先读到同一快照
  const baseA = readBeltState()
  const baseB = readBeltState()
  const resA = claim(baseA, 'A', 'tok-A-1', at('10:00'))
  const resB = claim(baseB, 'B', 'tok-B-1', at('10:00'))
  // A 先提交
  const afterA = commitBeltState(baseA, resA.state)
  assert.equal(afterA.holder, 'A')
  // B 用自己手里的旧快照提交：revision 已变，commit 返回最新盘态而非覆盖
  const afterB = commitBeltState(baseB, resB.state)
  assert.equal(afterB.holder, 'A', 'B 的旧写入被乐观锁挡下，持带人仍是 A')
  assert.equal(afterB.revision, afterA.revision)
  // B 按 store 的逻辑用最新盘态重试同一请求：排队，绝不产生第二条放带
  const retry = claim(afterB, 'B', 'tok-B-1', at('10:00'))
  const final = commitBeltState(afterB, retry.state)
  assert.equal(retry.verdict, 'queued')
  assert.equal(final.holder, 'A')
  assert.equal(final.queue[0].group, 'B')
})

// 场景 3：关掉工作台再打开（重新 readBeltState），状态完整保留
check('关闭再打开：持带、队列、流水全部保留，接着办', () => {
  const reopened = readBeltState()
  assert.equal(reopened.holder, 'A')
  assert.equal(reopened.queue.length, 1)
  assert.ok(reopened.events.some(e => e.verdict === 'granted' && e.group === 'A'))
  assert.ok(reopened.events.some(e => e.verdict === 'queued' && e.group === 'B'))
})

// 场景 4：A 归还，排队的 B 自动递补
check('A 归还后 B 自动递补领到带', () => {
  const r = tabReturn('A', 'tok-A-ret', 10, '10:10')
  assert.equal(r.verdict, 'returned')
  assert.equal(r.state.holder, 'B')
  assert.equal(r.state.queue.length, 0)
})

// 场景 5：A 归还成功后又点重试（同一归还令牌），此时带已被 B 领走
check('A 用同一归还令牌重试：幂等拦截，不收回 B 已领走的带', () => {
  const before = readBeltState()
  const r = tabReturn('A', 'tok-A-ret', 10, '10:11')
  assert.equal(r.verdict, 'duplicate')
  assert.equal(r.state.holder, 'B', 'B 仍持有，带没有被重复处理')
  assert.equal(r.state.loans.length, before.loans.length, '未新增持有记录')
})

// 场景 6：B 也归还，带回柜；再用旧归还令牌重试，状态不变
check('B 归还后带在柜，旧令牌重试不产生新持有', () => {
  const r = tabReturn('B', 'tok-B-ret', 10, '10:20')
  assert.equal(r.verdict, 'returned')
  assert.equal(r.state.holder, null)
  const retry = tabReturn('B', 'tok-B-ret', 10, '10:21')
  assert.equal(retry.verdict, 'duplicate')
  assert.equal(retry.state.holder, null)
})

// 场景 7：完整演练 09:55 乙先领、10:00 甲排队、10:05 乙还甲递补
check('完整演练：乙先领→甲排队→乙还甲递补，与排程一致', () => {
  resetBeltStorage()
  const b = tabClaim('B', 'b-1', '09:55')
  assert.equal(b.verdict, 'granted')
  const a = tabClaim('A', 'a-1', '10:00')
  assert.equal(a.verdict, 'queued')
  assert.equal(a.state.holder, 'B')
  const ret = tabReturn('B', 'b-ret', 10, '10:05')
  assert.equal(ret.verdict, 'returned')
  assert.equal(ret.state.holder, 'A', '10:05 归还后甲立刻领到')
  const plan = ret.state.plan
  assert.equal(plan.reservedFor, 'B')
  assert.equal(plan.otherEarliest, '10:05')
})

// 场景 8：损坏的存储数据安全回退
check('localStorage 数据损坏时安全回退到初始台账', () => {
  // 直接写坏 JSON
  sharedStorage.setItem('xuzhe-80-belt-ratio-workbench:belt-desk:v1', '{broken')
  const s = readBeltState()
  assert.equal(s.holder, null)
  assert.equal(s.events.length, 0)
})

console.log(`\n全部 ${passed} 项存储集成测试通过。`)
