import type { GroupScenario, SchedulingPlan } from './types'

// 柜里仅有的那条 100 齿带
export const BELT = { teeth: 100, label: '100 齿同步带（柜内仅一条）' }

// 两组合格轮组的预约与到场情形
export const GROUP_SCENARIOS: GroupScenario[] = [
  {
    id: 'A',
    name: '甲组',
    arrival: '预约 10:00 演示，到点才来',
    arrivalLabel: '10:00 到场（准点）',
    appointment: '10:00',
    durationMinutes: 10,
    wheel: '甲组合格轮组（24 / 48 齿，5 mm 节距）',
  },
  {
    id: 'B',
    name: '乙组',
    arrival: '09:55 已到场等候',
    arrivalLabel: '09:55 到场（早到 5 分钟）',
    appointment: null,
    durationMinutes: 10,
    wheel: '乙组合格轮组（5 mm 节距，共用 100 齿带）',
  },
]

export const scenarioOf = (id: 'A' | 'B') => GROUP_SCENARIOS.find(item => item.id === id)!

/** 把 HH:MM 加上分钟数，返回 HH:MM（支持跨小时） */
export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number)
  const total = h * 60 + m + minutes
  const hh = Math.floor(total / 60) % 24
  const mm = total % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/** 以分钟数比较两个 HH:MM */
export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/**
 * 排领带顺序：
 * - 乙组 09:55 已到、无预约，先用可让已到的小组少等；
 * - 甲组 10:00 才到且预约 10:00 演示，乙 09:55–10:05 用完归还，不影响甲准点开讲；
 * - 两组各 10 分钟、用完就还，串行不重叠。
 */
export function buildPlan(): SchedulingPlan {
  const b = scenarioOf('B')
  const a = scenarioOf('A')
  const bStart = '09:55'
  const bEnd = addMinutes(bStart, b.durationMinutes) // 10:05
  const aStart = a.appointment! // 10:00 到场
  // 甲组虽 10:00 到场，但带 10:05 才归还，最早 10:05 领用，10:15 结束
  const aEarliest = bEnd
  const aEnd = addMinutes(aEarliest, a.durationMinutes)

  return {
    reservedFor: 'B',
    otherEarliest: aEarliest,
    reasons: [
      '乙组 09:55 已到场，甲组 10:00 才到；先让已到场的乙组领用，等待时间最短。',
      `乙组 09:55 领用、用 ${b.durationMinutes} 分钟，${bEnd} 准时归还。`,
      `甲组预约 10:00 演示但 10:00 才到场，届时带尚在乙组手中；乙 ${bEnd} 归还后甲组立刻领用，${aEnd} 完成，演示顺延在归还之后开讲，不与乙组争抢。`,
      '柜中仅有一条 100 齿带，任何时刻只交给一组，另一组排队等待，归还后才轮到。',
    ],
    timeline: [
      { start: bStart, end: bEnd, group: 'B', label: '乙组持带试用' },
      { start: aEarliest, end: aEnd, group: 'A', label: '甲组领用演示' },
    ],
  }
}
