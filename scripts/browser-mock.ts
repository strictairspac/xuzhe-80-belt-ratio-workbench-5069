// 浏览器环境最小模拟，必须在导入 store 之前先求值
class MemoryStorage {
  private map = new Map<string, string>()
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null }
  setItem(k: string, v: string) { this.map.set(k, v) }
}
class MockEventTarget {
  private map = new Map<string, Set<(...args: unknown[]) => void>>()
  addEventListener(type: string, fn: (...args: unknown[]) => void) {
    if (!this.map.has(type)) this.map.set(type, new Set())
    this.map.get(type)!.add(fn)
  }
  dispatch(type: string, payload: unknown) {
    for (const fn of this.map.get(type) ?? []) fn(payload)
  }
}
;(globalThis as Record<string, unknown>).localStorage = new MemoryStorage()
;(globalThis as Record<string, unknown>).window = new MockEventTarget()
;(globalThis as Record<string, unknown>).document = new MockEventTarget()
// Node 22 已自带全局 crypto.randomUUID，无需模拟

export {}
