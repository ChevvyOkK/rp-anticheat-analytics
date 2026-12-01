<script setup lang="ts">
import { computed } from 'vue';
import type { PlayerCard } from '../api';
import EChart from './EChart.vue';

const props = defineProps<{ card: PlayerCard }>();
const time = (ts: number) => new Date(ts).toLocaleString('ru-RU');

const trackOption = computed(() => ({
  tooltip: { trigger: 'item' },
  grid: { left: 50, right: 16, top: 16, bottom: 30 },
  xAxis: { type: 'value', name: 'x', scale: true },
  yAxis: { type: 'value', name: 'y', scale: true },
  series: [
    {
      type: 'line',
      symbolSize: 4,
      lineStyle: { width: 1, opacity: 0.5 },
      data: props.card.track.map((p) => [p.x, p.y]),
    },
  ],
}));

const balanceOption = computed(() => ({
  tooltip: { trigger: 'axis' },
  grid: { left: 60, right: 16, top: 16, bottom: 30 },
  xAxis: { type: 'time' },
  yAxis: { type: 'value', scale: true },
  series: [
    {
      type: 'line',
      step: 'end',
      showSymbol: false,
      data: props.card.balance.map((b) => [b.ts, b.balance]),
    },
  ],
}));
</script>

<template>
  <h2>
    {{ card.summary.playerName }} <span class="muted">#{{ card.summary.characterId }}</span>
  </h2>
  <p class="muted">
    Событий: {{ card.summary.events }}. Первое: {{ time(card.summary.firstSeen) }}, последнее:
    {{ time(card.summary.lastSeen) }}.
  </p>
  <div class="grid2">
    <div>
      <h2>Траектория (последние точки)</h2>
      <EChart :option="trackOption" />
    </div>
    <div>
      <h2>Баланс</h2>
      <EChart :option="balanceOption" />
    </div>
  </div>
  <h2>Флаги</h2>
  <table>
    <thead>
      <tr>
        <th>Время</th>
        <th>Правило</th>
        <th>Детали</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="flag in card.flags" :key="flag.ts + flag.rule">
        <td class="muted">{{ time(flag.ts) }}</td>
        <td>
          <span class="tag">{{ flag.rule }}</span>
        </td>
        <td class="muted">{{ JSON.stringify(flag.details) }}</td>
      </tr>
    </tbody>
  </table>
</template>
