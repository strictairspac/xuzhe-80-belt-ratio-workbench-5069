// 皮带领用台领域模型：柜中仅有一条 100 齿带，两组轮组共用、串行领用。

export type GroupId = 'A' | 'B'

/** 一次领用申请的处理结论 */
export type ClaimVerdict = 'granted' | 'queued' | 'conflict' | 'duplicate' | 'invalid'

/** 一次归还申请的处理结论 */
export type ReturnVerdict = 'returned' | 'not_holder' | 'duplicate' | 'invalid'

/** 排队位次 */
export type QueueEntry = {
  group: GroupId
  /** 排队申请的操作令牌（同组再次点领用沿用同一令牌，保证幂等） */
  requestId: string
  queuedAt: string
}

/** 已发生的一次持有（领用→归还）记录 */
export type Loan = {
  group: GroupId
  requestId: string
  grantedAt: string
  returnedAt?: string
  /** 本次使用时长（分钟），归还时登记 */
  minutes?: number
}

/** 台账中的逐笔事件，关闭工作台再打开仍可复盘 */
export type LedgerEvent = {
  seq: number
  at: string
  kind: 'claim' | 'return'
  group: GroupId
  requestId: string
  verdict: ClaimVerdict | ReturnVerdict
  detail: string
}

/** 幂等操作记录：同一 requestId+操作 只生效一次 */
export type IdempotentRecord = {
  requestId: string
  kind: 'claim' | 'return'
  verdict: ClaimVerdict | ReturnVerdict
  at: string
}

/** 领用台持久化状态（整体写入 localStorage，事务以一次读写为边界） */
export type BeltState = {
  /** 数据版本，便于后续迁移 */
  version: 1
  /** 乐观并发版本号，每次提交自增；跨标签页写入前校验，防止旧状态覆盖新状态 */
  revision: number
  /** 当前持有带的小组；null 表示带在柜中可领 */
  holder: GroupId | null
  /** 当前生效的持有记录（未归还时存在） */
  activeLoan: Loan | null
  /** 历史持有记录（含已归还），新的在前 */
  loans: Loan[]
  /** 等待队列，按申请先后排列 */
  queue: QueueEntry[]
  /** 逐笔事件，seq 单调递增 */
  events: LedgerEvent[]
  /** 幂等键处理结果 */
  idempotency: IdempotentRecord[]
  /** 调度方案：留给谁、另一组最早可领时间 */
  plan: SchedulingPlan
}

export type GroupScenario = {
  id: GroupId
  name: string
  /** 预约/到场说明 */
  arrival: string
  arrivalLabel: string
  /** 预约演示时间（HH:MM），无预约则为空 */
  appointment: string | null
  /** 使用时长（分钟） */
  durationMinutes: number
  /** 轮组描述 */
  wheel: string
}

export type SchedulingPlan = {
  /** 优先留给的小组 */
  reservedFor: GroupId
  /** 另一组最早可领的时刻（HH:MM） */
  otherEarliest: string
  /** 方案说明，逐条解释排程依据 */
  reasons: string[]
  /** 计划时间线 */
  timeline: { start: string; end: string; group: GroupId; label: string }[]
}

export type ClaimResult = {
  verdict: ClaimVerdict
  state: BeltState
  message: string
}

export type ReturnResult = {
  verdict: ReturnVerdict
  state: BeltState
  message: string
}
