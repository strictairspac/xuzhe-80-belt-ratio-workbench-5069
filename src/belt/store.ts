import { reactive } from '@vue/reactivity'
import { claim as engineClaim, returnBelt as engineReturn, initialState } from './engine'
import { commitBeltState, readBeltState, resetBeltStorage, beltStorageKey } from './storage'
import type { BeltState, ClaimResult, GroupId, ReturnResult } from './types'

const MAX_RETRY = 5

/**
 * 领用台工作区：内存状态与 localStorage 台账保持一致。
 * 两个标签页同时提交时，靠 revision 乐观锁串行化；storage 事件让未操作的标签页即时刷新。
 */
class BeltDesk {
  readonly state = reactive<BeltState>(readBeltState())
  private listeners = new Set<() => void>()

  constructor() {
    // 其他标签页写入后，本标签页重读最新台账
    window.addEventListener('storage', event => {
      if (event.key === beltStorageKey) this.hydrate()
    })
    // 切回本标签页时也校准一次，兜底 storage 事件缺失的极端情况
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.hydrate()
    })
  }

  private hydrate() {
    const latest = readBeltState()
    this.replace(latest)
  }

  private replace(next: BeltState) {
    Object.assign(this.state, next)
    for (const notify of this.listeners) notify()
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** 通用事务：基于最新台账套用纯函数变更，再乐观提交；revision 冲突则重读重试 */
  private transact(apply: (snapshot: BeltState) => { verdict: string; state: BeltState; message: string }) {
    let snapshot = readBeltState()
    for (let attempt = 0; attempt < MAX_RETRY; attempt++) {
      const outcome = apply(snapshot)
      const committed = commitBeltState(snapshot, outcome.state)
      if (committed.revision === outcome.state.revision) {
        this.replace(committed)
        return outcome
      }
      // 被其他标签页抢先写入：以最新台账为基准重试，同一 requestId 仍受幂等保护
      snapshot = committed
    }
    // 持续冲突时安全兜底：不写入，提示稍后重试，绝不产生重复放带
    this.hydrate()
    return { verdict: 'invalid', state: this.state, message: '领用台正忙（多标签页并发），请稍后再点一次，台账未被重复修改。' }
  }

  claim(group: GroupId, requestId: string, at: string): ClaimResult {
    return this.transact(snapshot => engineClaim(snapshot, group, requestId, at)) as ClaimResult
  }

  returnBelt(group: GroupId, requestId: string, minutes: number, at: string): ReturnResult {
    return this.transact(snapshot => engineReturn(snapshot, group, requestId, minutes, at)) as ReturnResult
  }

  reset() {
    this.replace(resetBeltStorage())
  }

  /** 测试或故障恢复用：直接回到初始内存态 */
  clear() {
    this.replace(initialState())
  }
}

export const beltDesk = new BeltDesk()
