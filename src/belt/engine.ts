import type {
  BeltState, ClaimResult, ClaimVerdict, GroupId, IdempotentRecord,
  LedgerEvent, Loan, ReturnResult, ReturnVerdict,
} from './types'
import { buildPlan, scenarioOf } from './scenario'

export const STORAGE_REVISION = 1

export function initialState(): BeltState {
  return {
    version: 1,
    revision: 1,
    holder: null,
    activeLoan: null,
    loans: [],
    queue: [],
    events: [],
    idempotency: [],
    plan: buildPlan(),
  }
}

const isGroup = (value: unknown): value is GroupId => value === 'A' || value === 'B'

const claimVerdictLabel: Record<ClaimVerdict, string> = {
  granted: '已领用', queued: '已排队', conflict: '排队冲突', duplicate: '重复请求已拦截', invalid: '请求无效',
}
const returnVerdictLabel: Record<ReturnVerdict, string> = {
  returned: '已归还', not_holder: '非持带人归还被拒', duplicate: '重复请求已拦截', invalid: '请求无效',
}

const idemMatch = (state: BeltState, requestId: string, kind: 'claim' | 'return') =>
  state.idempotency.find(item => item.requestId === requestId && item.kind === kind)

function withEvent(
  state: BeltState,
  kind: LedgerEvent['kind'],
  group: GroupId,
  requestId: string,
  verdict: ClaimVerdict | ReturnVerdict,
  detail: string,
  at: string,
): BeltState {
  const seq = state.events.length ? state.events[0].seq + 1 : 1
  const event: LedgerEvent = { seq, at, kind, group, requestId, verdict, detail }
  return { ...state, revision: state.revision + 1, events: [event, ...state.events] }
}

function withIdempotency(state: BeltState, record: IdempotentRecord): BeltState {
  return { ...state, idempotency: [record, ...state.idempotency] }
}

const shortId = (requestId: string) => requestId.slice(0, 8)

/**
 * 领用申请。同一 requestId 重试只返回首次结论，绝不重复放带。
 * 皮带在柜：按队列 FIFO 放行；皮带在外：登记排队，归还后自动递补。
 */
export function claim(prev: BeltState, group: GroupId, requestId: string, at: string): ClaimResult {
  if (!isGroup(group)) {
    return { verdict: 'invalid', state: prev, message: '小组标识无效，领用未受理。' }
  }

  const seen = idemMatch(prev, requestId, 'claim')
  if (seen) {
    const state = withEvent(
      prev, 'claim', group, requestId, 'duplicate',
      `重试拦截：令牌 ${shortId(requestId)} 的领用已处理过（原结论：${claimVerdictLabel[seen.verdict as ClaimVerdict]}），不重复放出皮带。`,
      at,
    )
    return { verdict: 'duplicate', state, message: '这条领用请求已处理过，未重复放出皮带。' }
  }

  const groupName = scenarioOf(group).name

  // 本组已持带：再次点领用不产生第二笔
  if (prev.holder === group) {
    let state = withIdempotency(prev, { requestId, kind: 'claim', verdict: 'duplicate', at })
    state = withEvent(state, 'claim', group, requestId, 'duplicate', `${groupName}已持有皮带，重复领用被拦截。`, at)
    return { verdict: 'duplicate', state, message: `${groupName}已持有皮带，无需重复领用。` }
  }

  // 皮带在另一组手中：登记排队
  if (prev.holder !== null) {
    const holderName = scenarioOf(prev.holder).name
    const alreadyQueued = prev.queue.some(item => item.group === group)
    const queue = alreadyQueued ? prev.queue : [...prev.queue, { group, requestId, queuedAt: at }]
    let state: BeltState = { ...prev, queue }
    state = withIdempotency(state, { requestId, kind: 'claim', verdict: 'queued', at })
    const position = queue.findIndex(item => item.group === group) + 1
    state = withEvent(
      state, 'claim', group, requestId, 'queued',
      `皮带在${holderName}手中，${groupName}排入第 ${position} 位，归还后自动递补。`, at,
    )
    return { verdict: 'queued', state, message: `皮带在${holderName}手中，${groupName}已排队（第 ${position} 位），归还后自动轮到。` }
  }

  // 皮带在柜：队列非空时只有队首可领，保证先申请先得
  const head = prev.queue[0]
  if (head && head.group !== group) {
    const alreadyQueued = prev.queue.some(item => item.group === group)
    const queue = alreadyQueued ? prev.queue : [...prev.queue, { group, requestId, queuedAt: at }]
    let state: BeltState = { ...prev, queue }
    state = withIdempotency(state, { requestId, kind: 'claim', verdict: 'conflict', at })
    const position = queue.findIndex(item => item.group === group) + 1
    state = withEvent(
      state, 'claim', group, requestId, 'conflict',
      `${scenarioOf(head.group).name}排在前面，${groupName}在第 ${position} 位等待，不能越队领用。`, at,
    )
    return { verdict: 'conflict', state, message: `${scenarioOf(head.group).name}排队在先，${groupName}请在第 ${position} 位等候。` }
  }

  // 放行：生成持有记录，移出本组队列项
  const loan: Loan = { group, requestId, grantedAt: at }
  let state: BeltState = {
    ...prev,
    holder: group,
    activeLoan: loan,
    loans: [loan, ...prev.loans],
    queue: prev.queue.filter(item => item.group !== group),
  }
  state = withIdempotency(state, { requestId, kind: 'claim', verdict: 'granted', at })
  state = withEvent(state, 'claim', group, requestId, 'granted', `柜中 100 齿带已交给${groupName}，开始计时。`, at)
  return { verdict: 'granted', state, message: `${groupName}领用成功，100 齿带已交到本组，用完请及时归还。` }
}

/**
 * 归还申请。非持带人归还一律拒绝；归还成功后队首自动递补为下一持带人。
 * 同一 requestId 重试只返回首次结论——即使带已被下一组领走，也不会再动账。
 */
export function returnBelt(
  prev: BeltState,
  group: GroupId,
  requestId: string,
  minutes: number,
  at: string,
): ReturnResult {
  if (!isGroup(group)) {
    return { verdict: 'invalid', state: prev, message: '小组标识无效，归还未受理。' }
  }

  const seen = idemMatch(prev, requestId, 'return')
  if (seen) {
    const state = withEvent(
      prev, 'return', group, requestId, 'duplicate',
      `重试拦截：令牌 ${shortId(requestId)} 的归还已处理过（原结论：${returnVerdictLabel[seen.verdict as ReturnVerdict]}），不重复记账、不影响当前持带人。`,
      at,
    )
    return { verdict: 'duplicate', state, message: '这笔归还已处理过，重试未重复放出或收回皮带。' }
  }

  const groupName = scenarioOf(group).name

  if (prev.holder !== group) {
    let state = withIdempotency(prev, { requestId, kind: 'return', verdict: 'not_holder', at })
    const holderText = prev.holder ? `${scenarioOf(prev.holder).name}持有中` : '皮带在柜中'
    state = withEvent(state, 'return', group, requestId, 'not_holder', `${groupName}不是当前持带人（${holderText}），归还被拒。`, at)
    return { verdict: 'not_holder', state, message: `${groupName}当前没有持有皮带（${holderText}），不能归还。` }
  }

  // 正常归还：结清 activeLoan
  const closedLoan: Loan = { ...prev.activeLoan!, returnedAt: at, minutes }
  let state: BeltState = {
    ...prev,
    holder: null,
    activeLoan: null,
    loans: prev.loans.map(loan => (loan === prev.activeLoan ? closedLoan : loan)),
  }
  state = withIdempotency(state, { requestId, kind: 'return', verdict: 'returned', at })
  state = withEvent(state, 'return', group, requestId, 'returned', `${groupName}归还成功（用时 ${minutes} 分钟），皮带回到柜中。`, at)

  // 自动递补队首：下一组无需再抢，归还后立即轮到
  const next = state.queue[0]
  if (next) {
    const loan: Loan = { group: next.group, requestId: next.requestId, grantedAt: at }
    state = {
      ...state,
      holder: next.group,
      activeLoan: loan,
      loans: [loan, ...state.loans],
      queue: state.queue.slice(1),
    }
    state = withIdempotency(state, { requestId: next.requestId, kind: 'claim', verdict: 'granted', at })
    state = withEvent(
      state, 'claim', next.group, next.requestId, 'granted',
      `${groupName}已归还，排队的${scenarioOf(next.group).name}自动递补，皮带交给${scenarioOf(next.group).name}。`, at,
    )
    return {
      verdict: 'returned',
      state,
      message: `${groupName}已归还，${scenarioOf(next.group).name}排队在先已自动领用；本组再点归还不会重复放带。`,
    }
  }

  return { verdict: 'returned', state, message: `${groupName}归还成功，皮带已回到柜中，可随时领用。` }
}
