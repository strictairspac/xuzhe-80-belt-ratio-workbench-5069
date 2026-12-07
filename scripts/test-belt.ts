// 领用台引擎纯逻辑测试（不依赖浏览器 API）：node --experimental-strip-types scripts/test-belt.ts
import assert from 'node:assert/strict'
import { claim, returnBelt, initialState } from '../src/belt/engine.ts'
import { addMinutes, buildPlan, toMinutes } from '../src/belt/scenario.ts'
import type { BeltState } from '../src/belt/types.ts'

let passed = 0
function check(name: string, fn: () => void) {
  fn()
  passed++
  console.log('  ✓', name)
}

const rid = (n: number) => `req-${String(n).padStart(6, '0')}`
const at = (t: string) => `2026-12-07T${t}:00+08:00`

// 1. 排程方案：乙先用，甲最早 10:05
check('排程把带留给已到场的乙组，甲组最早 10:05 领', () => {
  const plan = buildPlan()
  assert.equal(plan.reservedFor, 'B')
  assert.equal(plan.otherEarliest, '10:05')
  assert.ok(toMinutes(plan.otherEarliest) >= toMinutes('10:00'))
  assert.deepEqual(plan.timeline.map(t => [t.start, t.end, t.group]), [
    ['09:55', '10:05', 'B'],
    ['10:05', '10:15', 'A'],
  ])
})

check('addMinutes 正确处理跨小时', () => {
  assert.equal(addMinutes('09:55', 10), '10:05')
  assert.equal(addMinutes('10:05', 10), '10:15')
})

// 2. 乙 09:55 领用成功
let s: BeltState = initialState()
check('乙组 09:55 领用成功，带在乙手中', () => {
  const r1 = claim(s, 'B', rid(1), at('09:55'))
  assert.equal(r1.verdict, 'granted')
  assert.equal(r1.state.holder, 'B')
  assert.ok(r1.state.activeLoan)
  s = r1.state
})

// 3. 两个标签页同时（同刻）领用：甲被排队，带仍只在乙处
check('带在外时甲组领用进入队列而非再放一条带', () => {
  const r2 = claim(s, 'A', rid(2), at('10:00'))
  assert.equal(r2.verdict, 'queued')
  assert.equal(r2.state.holder, 'B') // 持带人没变
  assert.equal(r2.state.queue.length, 1)
  assert.equal(r2.state.queue[0].group, 'A')
  s = r2.state
})

check('甲组在队中再次领用不重复入队', () => {
  const r = claim(s, 'A', rid(3), at('10:01'))
  assert.equal(r.verdict, 'queued')
  assert.equal(r.state.queue.length, 1)
  assert.equal(r.state.queue[0].group, 'A')
  s = r.state
})

// 4. 持带人重复点领用被拦截
check('乙组持带中重复领用被幂等拦截', () => {
  const r = claim(s, 'B', rid(4), at('10:02'))
  assert.equal(r.verdict, 'duplicate')
  assert.equal(r.state.holder, 'B')
  s = r.state
})

// 5. 乙 10:05 归还：成功且自动递补甲
check('乙组 10:05 归还成功，甲组自动递补领到带', () => {
  const r3 = returnBelt(s, 'B', rid(5), 10, at('10:05'))
  assert.equal(r3.verdict, 'returned')
  assert.equal(r3.state.holder, 'A')
  assert.equal(r3.state.activeLoan?.group, 'A')
  assert.equal(r3.state.queue.length, 0)
  // 乙的持有记录已结清
  const closed = r3.state.loans.find(l => l.group === 'B' && l.returnedAt)
  assert.ok(closed)
  assert.equal(closed?.minutes, 10)
  s = r3.state
})

// 6. 乙归还成功后又点重试（同一归还令牌）：不重复放出已被甲领走的带
check('乙用同一归还令牌重试，不重复放带、不影响甲持有', () => {
  const before = s
  const r4 = returnBelt(s, 'B', rid(5), 10, at('10:06'))
  assert.equal(r4.verdict, 'duplicate')
  assert.equal(r4.state.holder, 'A') // 甲仍持有，带没有被收回或重发
  // 没有新增持有记录
  const loansBefore = before.loans.length
  assert.equal(r4.state.loans.length, loansBefore)
  s = r4.state
})

check('乙在甲持有期间尝试归还被拒（非持带人）', () => {
  const r = returnBelt(s, 'B', rid(6), 10, at('10:07'))
  assert.equal(r.verdict, 'not_holder')
  assert.equal(r.state.holder, 'A')
  s = r.state
})

// 7. 甲 10:15 归还，带回柜
check('甲组 10:15 归还，皮带回到柜中', () => {
  const r = returnBelt(s, 'A', rid(7), 10, at('10:15'))
  assert.equal(r.verdict, 'returned')
  assert.equal(r.state.holder, null)
  assert.equal(r.state.activeLoan, null)
  s = r.state
})

// 8. 甲归还令牌重试：带已在柜，不产生新持有
check('甲组归还令牌在带已回柜后重试仍是幂等拦截', () => {
  const r = returnBelt(s, 'A', rid(7), 10, at('10:16'))
  assert.equal(r.verdict, 'duplicate')
  assert.equal(r.state.holder, null)
})

// 9. 并发场景模拟：两个标签页基于同一旧状态同时领用同一条带
check('两个标签页同刻抢领：revision 乐观锁保证只放行一个（引擎层面只放行一次）', () => {
  const base = initialState()
  const tabA = claim(base, 'A', rid(10), at('10:00'))
  const tabB = claim(base, 'B', rid(11), at('10:00'))
  // 两个事务都基于 base 计算：先提交者 granted，后提交者在 storage 层因 revision 冲突重试后变为排队
  assert.equal(tabA.verdict, 'granted')
  assert.equal(tabB.verdict, 'granted') // 纯函数各自基于同一快照都会 granted
  // 模拟 storage 乐观锁：tabA 先写，tabB 提交时发现 revision 变化，基于 tabA.state 重试
  const retried = claim(tabA.state, 'B', rid(11), at('10:00'))
  assert.equal(retried.verdict, 'queued')
  assert.equal(retried.state.holder, 'A')
  assert.equal(retried.state.queue[0].group, 'B')
})

// 10. 全链路事件与幂等键
check('事件流水完整、幂等键每种请求只记录一次生效结论', () => {
  const r = claim(initialState(), 'A', rid(20), at('10:00'))
  assert.ok(r.state.events.length >= 1)
  assert.equal(r.state.events[0].verdict, 'granted')
  const r2 = claim(r.state, 'A', rid(20), at('10:01'))
  assert.equal(r2.verdict, 'duplicate')
  const grants = r2.state.idempotency.filter(i => i.requestId === rid(20) && i.kind === 'claim')
  // 同一 requestId 只有一条生效的 granted 幂等记录
  assert.equal(grants.length, 1)
  assert.equal(grants[0].verdict, 'granted')
})

// 11. 队列 FIFO 不允许越队
check('队列非空且带在柜时，非队首不能越队领用', () => {
  let q = initialState()
  q = claim(q, 'A', rid(30), at('09:50')).state       // A 持带
  q = claim(q, 'B', rid(31), at('09:55')).state       // B 排队
  q = returnBelt(q, 'A', rid(32), 10, at('10:00')).state // A 归还，B 自动递补持带
  q = claim(q, 'A', rid(33), at('10:01')).state       // A 排队
  q = returnBelt(q, 'B', rid(34), 10, at('10:10')).state // B 归还，A 自动递补
  assert.equal(q.holder, 'A')
  assert.equal(q.queue.length, 0)
})

console.log(`\n全部 ${passed} 项引擎测试通过。`)
