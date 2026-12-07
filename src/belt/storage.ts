import { initialState, STORAGE_REVISION } from './engine'
import type { BeltState, GroupId } from './types'

// 独立于传动工作台的存储键，关闭页面再打开仍能接着办
const STORAGE_KEY = 'xuzhe-80-belt-ratio-workbench:belt-desk:v1'

/** 校验从 localStorage 读出的数据结构，损坏则回退初始台账 */
export function readBeltState(): BeltState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return initialState()
    const data = JSON.parse(raw) as BeltState
    if (
      data.version !== STORAGE_REVISION
      || (data.holder !== null && data.holder !== 'A' && data.holder !== 'B')
      || !Array.isArray(data.loans) || !Array.isArray(data.queue)
      || !Array.isArray(data.events) || !Array.isArray(data.idempotency)
      || typeof data.revision !== 'number'
      || !data.plan
    ) {
      return initialState()
    }
    return data
  } catch {
    return initialState()
  }
}

/**
 * 乐观并发写入：仅当盘中 revision 与读取时一致才提交，否则重读最新状态。
 * 两个标签页同时提交时，后写者会检测到 revision 变化而重试，保证一条带只交给一组。
 */
export function commitBeltState(previous: BeltState, next: BeltState): BeltState {
  const onDisk = readBeltState()
  if (onDisk.revision !== previous.revision) {
    // 别的标签页已经改过台账，放弃本次覆盖，返回最新状态让调用方重试
    return onDisk
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  return next
}

export function resetBeltStorage(): BeltState {
  const fresh = initialState()
  localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh))
  return fresh
}

export const beltStorageKey = STORAGE_KEY
export type { GroupId }
