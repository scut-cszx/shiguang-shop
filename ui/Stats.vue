<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { init, use, type ECharts } from "echarts/core";
import { LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);
const props = defineProps<{
  orders: any[];
  events: any[];
  customers: any[];
  products: any[];
}>();
const days = ref(30),
  pid = ref(0);
const dates = computed(() =>
  Array.from({ length: days.value }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - days.value + i + 1);
    return d.toLocaleDateString("sv-SE");
  }),
);
const date = (s: string) => new Date(s).toLocaleDateString("sv-SE");
const paid = computed(() =>
  props.orders.filter((o) => o.paid && dates.value.includes(date(o.paid))),
);
const revenue = computed(() =>
  paid.value.reduce((sum, o) => sum + o.amount, 0),
);
const ranks = computed(() => {
  const counts = new Map<number, { name: string; qty: number }>();
  for (const o of paid.value)
    for (const item of o.items) {
      const row = counts.get(item.pid) || { name: item.name, qty: 0 };
      row.qty += item.qty;
      counts.set(item.pid, row);
    }
  return [...counts.values()].sort((a, b) => b.qty - a.qty);
});
const breakdown = computed(() => {
  const categories = new Map(props.products.map((p) => [p.id, p.category]));
  const amounts = new Map<string, number>();
  for (const order of paid.value)
    for (const item of order.items) {
      const category = categories.get(item.pid) || "已删除商品";
      amounts.set(
        category,
        (amounts.get(category) || 0) + item.price * item.qty,
      );
    }
  return [...amounts.entries()].sort((a, b) => b[1] - a[1]);
});
const steps = ["浏览", "加购", "下单", "付款"];
const funnel = computed(() => {
  const progress = new Map<string, number>();
  const users = steps.map(() => new Set<number>());
  // 仅计入所选时间内依次完成各步的顾客，每个阶段按顾客去重。
  for (const e of [...props.events].reverse()) {
    if (
      (pid.value && pid.value !== e.pid) ||
      !dates.value.includes(date(e.created))
    )
      continue;
    const key = e.uid + "-" + e.pid;
    const index = progress.get(key) || 0;
    if (e.kind === steps[index]) {
      users[index].add(e.uid);
      progress.set(key, index + 1);
    }
  }
  return users.map((s) => s.size);
});
const target = ref<HTMLDivElement>();
let chart: ECharts;
function draw() {
  chart.setOption({
    grid: { left: 65, right: 20, top: 20, bottom: 28 },
    tooltip: { trigger: "axis" },
    xAxis: { type: "category", data: dates.value.map((d) => d.slice(5)) },
    yAxis: { type: "value" },
    series: [
      {
        type: "line",
        color: "#dd7900",
        areaStyle: { color: "#ffdb7555" },
        data: dates.value.map((d) =>
          Number(
            paid.value
              .filter((o) => date(o.paid) === d)
              .reduce((sum, o) => sum + o.amount, 0)
              .toFixed(2),
          ),
        ),
      },
    ],
  });
}
const resize = () => chart.resize();
onMounted(() => {
  chart = init(target.value!);
  draw();
  window.addEventListener("resize", resize);
});
watch(paid, draw);
onBeforeUnmount(() => {
  window.removeEventListener("resize", resize);
  chart.dispose();
});
</script>
<template>
  <div class="row heading">
    <h2>销售概览</h2>
    <select v-model="days">
      <option :value="7">近 7 天</option>
      <option :value="30">近 30 天</option>
    </select>
  </div>
  <div class="grid">
    <div
      class="panel"
      v-for="(value, key) in {
        销售额: '¥' + revenue.toFixed(2),
        已付订单: paid.length,
        客户总数: customers.length,
        商品总数: products.length,
      }"
    >
      {{ key }}
      <h2>{{ value }}</h2>
    </div>
  </div>
  <section class="panel">
    <h3>每日销售额（元）</h3>
    <div ref="target" style="height: 220px"></div>
  </section>
  <section class="panel">
    <div class="row">
      <h3>客户转化漏斗</h3>
      <select v-model="pid">
        <option :value="0">全部商品</option>
        <option v-for="p in products" :value="p.id">{{ p.name }}</option>
      </select>
    </div>
    <p>同一商品按发生顺序统计，每步按人数去重。百分比为上一步转化率。</p>
    <div v-for="(n, i) in funnel" class="row line">
      <span>{{ steps[i] }}　{{ n }} 人</span>
      <div class="grow">
        <div
          :style="{
            height: '20px',
            background: '#ffd040',
            width: (100 * n) / (funnel[0] || 1) + '%',
          }"
        ></div>
      </div>
      <b>{{
        i && funnel[i - 1] ? ((100 * n) / funnel[i - 1]).toFixed(1) + "%" : "—"
      }}</b>
    </div>
  </section>
  <section class="panel">
    <h3>商品销量排行</h3>
    <p v-if="!ranks.length">所选时段暂无销售记录</p>
    <div class="row line" v-for="r in ranks">
      {{ r.name }}<b>{{ r.qty }} 件</b>
    </div>
  </section>
  <section class="panel" v-if="breakdown.length">
    <h3>按当前分类统计销售额占比</h3>
    <div class="row line" v-for="[category, amount] in breakdown">
      {{ category
      }}<b
        >¥{{ amount.toFixed(2) }} ·
        {{ ((100 * amount) / revenue).toFixed(1) }}%</b
      >
    </div>
  </section>
</template>
