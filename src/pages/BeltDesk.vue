<script setup lang="ts">
import { computed, ref } from 'vue'
import { beltDesk } from '../belt/store'
import { BELT, GROUP_SCENARIOS, scenarioOf } from '../belt/scenario'
import type { ClaimVerdict, GroupId, LedgerEvent, ReturnVerdict } from '../belt/types'
import SectionHead from '../components/SectionHead.vue'

const desk = beltDesk
const state = desk.state

// 每个小组各自持有最近一次操作令牌：点「重试」沿用同一令牌，演示幂等
const lastClaimToken: Record<GroupId, string> = { A: '', B: '' }
const lastReturnToken: Record<GroupId, string> = { A: '', B: '' }
const feedback = ref('')
const feedbackTone = ref<'good' | 'warn'>('good')

const nowLabel = () => new Date().toLocaleTimeString('zh-CN', { hour12: false })

function announce(message: string, ok: boolean) {
  feedback.value = message
  feedbackTone.value = ok ? 'good' : 'warn'
}

function doClaim(group: GroupId, reuse = false) {
  const token = reuse && lastClaimToken[group] ? lastClaimToken[group] : crypto.randomUUID()
  lastClaimToken[group] = token
  const result = desk.claim(group, token, new Date().toISOString())
  const ok = result.verdict === 'granted'
  announce(`[${nowLabel()}] ${scenarioOf(group).name}领用 · ${result.message}`, ok)
}

function doReturn(group: GroupId, reuse = false) {
  const token = reuse && lastReturnToken[group] ? lastReturnToken[group] : crypto.randomUUID()
  lastReturnToken[group] = token
  const result = desk.returnBelt(group, token, scenarioOf(group).durationMinutes, new Date().toISOString())
  const ok = result.verdict === 'returned'
  announce(`[${nowLabel()}] ${scenarioOf(group).name}归还 · ${result.message}`, ok)
}

function resetAll() {
  desk.reset()
  lastClaimToken.A = ''; lastClaimToken.B = ''
  lastReturnToken.A = ''; lastReturnToken.B = ''
  feedback.value = ''
}

const queuePosition = (group: GroupId) => {
  const idx = state.queue.findIndex(item => item.group === group)
  return idx >= 0 ? idx + 1 : null
}

const groupStatus = (group: GroupId) => {
  if (state.holder === group) return { label: '持带使用中', tone: 'good' as const }
  const pos = queuePosition(group)
  if (pos) return { label: `排队第 ${pos} 位`, tone: 'warn' as const }
  return { label: '候场', tone: 'neutral' as const }
}

const verdictText: Record<ClaimVerdict | ReturnVerdict, string> = {
  granted: '已领用', queued: '已排队', conflict: '排队冲突', duplicate: '重复已拦截',
  invalid: '未受理', returned: '已归还', not_holder: '非持带人被拒',
}

const verdictTone = (v: LedgerEvent['verdict']) =>
  v === 'granted' || v === 'returned' ? 'good' : v === 'duplicate' || v === 'not_holder' || v === 'conflict' ? 'warn' : 'neutral'

const plan = computed(() => state.plan)
const eventTime = (iso: string) => new Date(iso).toLocaleTimeString('zh-CN', { hour12: false })
</script>

<template>
  <main>
    <SectionHead title="皮带领用台" hint="柜中仅有一条 100 齿带，两组合格轮组串行领用；可在两个标签页同时打开本页操作。">
      <AppButton @click="resetAll">重置台账</AppButton>
    </SectionHead>

    <!-- 排程结论：带留给谁、另一组最早几点 -->
    <section class="panel plan-panel">
      <h2>领带顺序（老师决策）</h2>
      <div class="plan-verdict">
        <div class="verdict-card">
          <span class="verdict-kicker">现在带留给</span>
          <strong class="verdict-main">{{ scenarioOf(plan.reservedFor).name }}</strong>
          <small>09:55 已到场，先领用少等待</small>
        </div>
        <div class="verdict-arrow" aria-hidden="true">→</div>
        <div class="verdict-card">
          <span class="verdict-kicker">另一组（甲组）最早可领</span>
          <strong class="verdict-main">{{ plan.otherEarliest }}</strong>
          <small>乙 10:05 归还后自动递补，10:15 用完</small>
        </div>
      </div>
      <ol class="reason-list">
        <li v-for="(reason, i) in plan.reasons" :key="i">{{ reason }}</li>
      </ol>
      <div class="timeline">
        <div v-for="slot in plan.timeline" :key="slot.group + slot.start" class="timeline-slot" :class="'g' + slot.group">
          <span class="timeline-time">{{ slot.start }} – {{ slot.end }}</span>
          <strong>{{ scenarioOf(slot.group).name }} · {{ slot.label }}</strong>
        </div>
      </div>
    </section>

    <!-- 皮带实时状态 -->
    <section class="panel belt-status">
      <div class="belt-title">
        <h2>{{ BELT.label }}</h2>
        <StatusPill :tone="state.holder ? 'warn' : 'good'">
          {{ state.holder ? scenarioOf(state.holder).name + '持有中' : '在柜中可领' }}
        </StatusPill>
      </div>
      <div class="group-grid">
        <article v-for="g in GROUP_SCENARIOS" :key="g.id" class="group-card" :class="'g' + g.id">
          <header>
            <h3>{{ g.name }}轮组</h3>
            <StatusPill :tone="groupStatus(g.id).tone">{{ groupStatus(g.id).label }}</StatusPill>
          </header>
          <p class="group-meta">{{ g.wheel }}</p>
          <ul class="meta-list">
            <li>到场：{{ g.arrivalLabel }}</li>
            <li>预约：{{ g.appointment ?? '无预约' }}</li>
            <li>用时：{{ g.durationMinutes }} 分钟 · 用完就还</li>
          </ul>
          <div class="group-actions">
            <AppButton primary :disabled="state.holder === g.id" @click="doClaim(g.id)">领用</AppButton>
            <AppButton :disabled="state.holder !== g.id" @click="doReturn(g.id)">归还</AppButton>
          </div>
          <div class="group-actions retry-row">
            <AppButton @click="doClaim(g.id, true)">重试上次领用</AppButton>
            <AppButton @click="doReturn(g.id, true)">重试上次归还</AppButton>
          </div>
        </article>
      </div>
      <p v-if="feedback" class="feedback" :class="feedbackTone" role="alert">{{ feedback }}</p>
      <p class="storage-note">台账实时写入浏览器 localStorage，关掉工作台再打开仍接着办；两个标签页同时点领用，一条带只会交给一组。</p>
    </section>

    <!-- 事件流水 -->
    <section class="panel">
      <h2>领用流水（逐笔可复盘）</h2>
      <div class="table-scroll">
        <table>
          <thead><tr><th>#</th><th>时刻</th><th>小组</th><th>操作</th><th>结论</th><th>说明</th></tr></thead>
          <tbody>
            <tr v-for="e in state.events" :key="e.seq">
              <td>{{ e.seq }}</td>
              <td class="mono">{{ eventTime(e.at) }}</td>
              <td>{{ scenarioOf(e.group).name }}</td>
              <td>{{ e.kind === 'claim' ? '领用' : '归还' }}</td>
              <td><StatusPill :tone="verdictTone(e.verdict)">{{ verdictText[e.verdict] }}</StatusPill></td>
              <td class="detail-cell">{{ e.detail }}</td>
            </tr>
            <tr v-if="!state.events.length"><td colspan="6" class="empty-row">暂无操作，点击上方「领用」开始演练。</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </main>
</template>
