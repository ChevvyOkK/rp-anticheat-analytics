<script setup lang="ts">
import type { Suspicious } from '../api';

defineProps<{ rows: Suspicious[]; selected: number | null }>();
defineEmits<{ select: [characterId: number] }>();

const time = (ts: number) => new Date(ts).toLocaleString('ru-RU');
</script>

<template>
  <p v-if="rows.length === 0" class="muted">Флагов за выбранный период нет.</p>
  <table v-else>
    <thead>
      <tr>
        <th>Игрок</th>
        <th>Флаги</th>
        <th>Правила</th>
        <th>Последний</th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="row in rows"
        :key="row.characterId"
        class="row"
        :class="{ active: row.characterId === selected }"
        @click="$emit('select', row.characterId)"
      >
        <td>
          {{ row.playerName }} <span class="muted">#{{ row.characterId }}</span>
        </td>
        <td>{{ row.flags }}</td>
        <td>
          <span v-for="rule in row.rules" :key="rule" class="tag">{{ rule }}</span>
        </td>
        <td class="muted">{{ time(row.lastFlag) }}</td>
      </tr>
    </tbody>
  </table>
</template>
