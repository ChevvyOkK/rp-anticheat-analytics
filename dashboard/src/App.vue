<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api, type MinuteRow, type PlayerCard as Card, type Suspicious } from './api';
import EChart from './components/EChart.vue';
import PlayerCard from './components/PlayerCard.vue';
import SuspiciousTable from './components/SuspiciousTable.vue';

const hours = ref(24);
const suspicious = ref<Suspicious[]>([]);
const perMinute = ref<MinuteRow[]>([]);
const selected = ref<number | null>(null);
const card = ref<Card | null>(null);
const error = ref('');
let timer: number | undefined;

async function refresh() {
  try {
    const minutes = Math.min(hours.value * 60, 24 * 60);
    [suspicious.value, perMinute.value] = await Promise.all([
      api.suspicious(hours.value),
      api.perMinute(minutes),
    ]);
    error.value = '';
  } catch (e) {
    error.value = String(e);
  }
}

async function select(characterId: number) {
  selected.value = characterId;
  try {
    card.value = await api.player(characterId);
  } catch (e) {
    error.value = String(e);
  }
}

const eventsOption = computed(() => {
  const types = [...new Set(perMinute.value.map((r) => r.type))];
  const minutes = [...new Set(perMinute.value.map((r) => r.ts))].sort((a, b) => a - b);
  const label = (ts: number) =>
    new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return {
    tooltip: { trigger: 'axis' },
    legend: { textStyle: { color: '#8b98a5' } },
    grid: { left: 50, right: 16, top: 40, bottom: 30 },
    xAxis: { type: 'category', data: minutes.map(label) },
    yAxis: { type: 'value' },
    series: types.map((type) => ({
      name: type,
      type: 'bar',
      stack: 'events',
      data: minutes.map(
        (ts) => perMinute.value.find((r) => r.ts === ts && r.type === type)?.count ?? 0,
      ),
    })),
  };
});

watch(hours, refresh);
onMounted(() => {
  void refresh();
  timer = window.setInterval(refresh, 10_000);
});
onBeforeUnmount(() => window.clearInterval(timer));
</script>

<template>
  <div class="layout">
    <div class="header">
      <h1>Аналитика античита</h1>
      <label class="muted">
        Период:
        <select v-model.number="hours">
          <option :value="1">1 час</option>
          <option :value="6">6 часов</option>
          <option :value="24">24 часа</option>
        </select>
      </label>
    </div>
    <p v-if="error" class="error">{{ error }}</p>

    <section class="panel">
      <h2>События по минутам</h2>
      <EChart :option="eventsOption" />
    </section>

    <section class="panel">
      <h2>Самые подозрительные</h2>
      <SuspiciousTable :rows="suspicious" :selected="selected" @select="select" />
    </section>

    <section v-if="card" class="panel">
      <PlayerCard :card="card" />
    </section>
  </div>
</template>
