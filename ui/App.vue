<script setup lang="ts">
import { computed, ref, onMounted, defineAsyncComponent } from "vue";
import { ElMessage } from "element-plus";
import {
  Search,
  ShoppingBag,
  UserRound,
  ArrowUpRight,
  Plus,
  X,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Layers3,
  LogOut,
  Trash2,
} from "lucide-vue-next";
const Stats = defineAsyncComponent(() => import("./Stats.vue"));
interface Product {
  id?: number;
  name: string;
  category: string;
  price: number;
  stock: number;
  photo: string;
  spec: string;
  listed: boolean;
  removed?: number;
}
interface Cart extends Product {
  pid: number;
  qty: number;
}
interface Session {
  email: string;
  admin: boolean;
  token: string;
}
const session = ref<Session | null>(
  JSON.parse(sessionStorage.getItem("shop") || "null"),
);
const admin = computed(() => session.value?.admin);
const page = ref(admin.value ? "销售概览" : "商城首页");
const tabs = computed(() =>
  admin.value
    ? ["销售概览", "商品管理", "订单管理", "客户管理"]
    : ["商城首页", "全部商品", "猜你喜欢"],
);
const catalog = ref<Product[]>([]),
  cart = ref<Cart[]>([]),
  scores = ref<{ id: number; score: number; sales: number }[]>([]);
const orders = ref<any[]>([]),
  events = ref<any[]>([]),
  customers = ref<any[]>([]);
const modal = ref(""),
  detail = ref<Product>(),
  draft = ref<Product>(),
  customer = ref<any>();
const query = ref(""),
  category = ref("全部"),
  sort = ref("综合排序"),
  slide = ref(0);
const email = ref(""),
  password = ref(""),
  address = ref(""),
  busy = ref(false);
const hero = computed(
  () => catalog.value[slide.value % Math.min(catalog.value.length, 3)],
);
const categories = computed(() => [
  "全部",
  ...new Set(catalog.value.map((p) => p.category)),
]);
const filtered = computed(() => {
  let result = catalog.value.filter(
    (p) =>
      (category.value === "全部" || category.value === p.category) &&
      (p.name + p.category + p.spec)
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
  );
  if (page.value === "猜你喜欢" && scores.value.length) {
    const ranking = scores.value.map((s) => s.id);
    result.sort((a, b) => ranking.indexOf(a.id!) - ranking.indexOf(b.id!));
  }
  if (sort.value === "最新上架") result.sort((a, b) => b.id! - a.id!);
  else if (sort.value === "热销优先") {
    const sales = new Map(scores.value.map((s) => [s.id, s.sales]));
    result.sort((a, b) => (sales.get(b.id!) || 0) - (sales.get(a.id!) || 0));
  } else if (sort.value !== "综合排序")
    result.sort(
      (a, b) => (a.price - b.price) * (sort.value === "价格升序" ? 1 : -1),
    );
  return result;
});
const total = computed(() =>
  Number(cart.value.reduce((sum, p) => sum + p.qty * p.price, 0).toFixed(2)),
);
const money = (n: number) =>
  "¥" + n.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
const time = (s: string) =>
  new Date(s).toLocaleString("zh-CN", { hour12: false });
function logout() {
  sessionStorage.removeItem("shop");
  session.value = null;
  location.reload();
}
async function api(path: string, method = "GET", body?: unknown) {
  const headers: Record<string, string> = {};
  if (session.value) headers.Authorization = "Bearer " + session.value.token;
  const upload = body instanceof FormData;
  if (!upload) headers["Content-Type"] = "application/json";
  const response = await fetch("/api/" + path, {
    method,
    headers,
    body: upload ? body : JSON.stringify(body),
  });
  if (response.status === 401 && session.value) logout();
  const data = await response.text();
  const result = data ? JSON.parse(data) : null;
  if (!response.ok) throw Error(result?.message || "操作失败，请刷新后重试");
  return result;
}
async function run(task: () => Promise<void>) {
  if (busy.value) {
    ElMessage.info("正在更新，请稍后再试");
    return;
  }
  busy.value = true;
  try {
    await task();
  } catch (e) {
    ElMessage.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}
async function refresh() {
  if (admin.value) {
    [catalog.value, orders.value, customers.value, events.value] =
      await Promise.all([
        api("admin/products"),
        api("admin/orders"),
        api("admin/customers"),
        api("admin/events"),
      ]);
  } else if (session.value) {
    [catalog.value, scores.value, cart.value, orders.value] = await Promise.all(
      [api("products"), api("scores"), api("cart"), api("orders")],
    );
  } else {
    [catalog.value, scores.value] = await Promise.all([
      api("products"),
      api("scores"),
    ]);
  }
}
onMounted(() => run(refresh));
function navigate(tab: string) {
  page.value = tab;
  modal.value = "";
  query.value = "";
  category.value = "全部";
  sort.value = "综合排序";
  window.scrollTo(0, 0);
  run(refresh);
}
function authorize() {
  if (session.value) return true;
  modal.value = "登录";
  return false;
}
async function login() {
  const body = { email: email.value.trim(), password: password.value };
  if (modal.value === "注册") await api("register", "POST", body);
  session.value = await api("login", "POST", body);
  sessionStorage.setItem("shop", JSON.stringify(session.value));
  password.value = "";
  modal.value = "";
  page.value = admin.value ? "销售概览" : "商城首页";
  await refresh();
}
let pendingView = Promise.resolve();
function openProduct(p: Product) {
  detail.value = p;
  modal.value = "商品详情";
  if (session.value) {
    // 浏览记录独立于页面刷新。按点击顺序写入，避免加购先于浏览到达服务端。
    pendingView = pendingView.then(async () => {
      try {
        await api("view/" + p.id, "POST");
      } catch {
        ElMessage.warning("浏览记录同步失败");
      }
    });
  }
}
async function change(pid: number, qty: number) {
  if (!authorize()) return;
  await pendingView;
  await api("cart/" + pid, "PUT", { qty });
  cart.value = await api("cart");
  if (modal.value !== "购物车") {
    modal.value = "";
    ElMessage.success("已加入购物车");
  }
}
function add(p: Product) {
  run(() =>
    change(p.id!, (cart.value.find((row) => row.pid === p.id)?.qty || 0) + 1),
  );
}
async function checkout() {
  await api("orders", "POST", { address: address.value, amount: total.value });
  address.value = "";
  modal.value = "";
  page.value = "我的订单";
  await refresh();
}
async function transition(id: string, action: string) {
  await api(
    (admin.value ? "admin/" : "") + "orders/" + id + "/" + action,
    "POST",
  );
  await refresh();
  ElMessage.success("订单状态已更新");
}
function edit(p?: Product) {
  draft.value = p
    ? { ...p }
    : {
        name: "",
        category: "",
        price: 1,
        stock: 1,
        spec: "",
        listed: true,
        photo: "",
      };
  modal.value = p ? "编辑商品" : "新增商品";
}
async function upload(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const form = new FormData();
  form.append("file", file);
  draft.value!.photo = (await api("admin/upload", "POST", form)).photo;
}
async function save() {
  await api("admin/products", "POST", draft.value);
  modal.value = "";
  await refresh();
}
async function remove(p: Product) {
  if (confirm("确认删除 " + p.name + "？")) {
    await api("admin/products/" + p.id, "DELETE");
    await refresh();
  }
}
async function closeAccount() {
  if (confirm("注销后将无法再登录此账号，确认注销？")) {
    await api("account", "DELETE");
    logout();
  }
}
</script>
<template>
  <header>
    <div class="wrap bar">
      <button class="brand" @click="navigate(tabs[0])">
        <Layers3 :size="31" stroke-width="2.6" />拾光集
      </button>
      <nav>
        <button
          v-for="t in tabs"
          :class="{ active: page === t }"
          @click="navigate(t)"
        >
          {{ t }}
        </button>
      </nav>
      <div class="actions">
        <label v-if="!admin" class="search"
          ><Search :size="18" /><input
            placeholder="搜索商品"
            v-model="query"
            @input="
              page = '全部商品';
              category = '全部';
            "
        /></label>
        <button
          v-if="!admin"
          class="bag"
          aria-label="购物车"
          @click="authorize() && (modal = '购物车')"
        >
          <ShoppingBag :size="22" /><b v-if="cart.length">{{
            cart.reduce((n, p) => n + p.qty, 0)
          }}</b>
        </button>
        <button class="account" @click="modal = session ? '我的账号' : '登录'">
          <UserRound :size="18" />{{
            admin ? "销售员" : session ? "我的" : "登录"
          }}
        </button>
      </div>
    </div>
  </header>
  <main class="wrap">
    <section
      v-if="page === '商城首页' && hero"
      class="hero"
      :class="{ yellow: hero.photo === '/photos/1.jpg' }"
    >
      <img :src="hero.photo" alt="" />
      <div class="copy">
        <small>拾光精选　/　{{ hero.category }}</small>
        <h1>
          {{ hero.photo === "/photos/1.jpg" ? "听见每一处细节" : hero.name }}
        </h1>
        <p>
          {{
            hero.photo === "/photos/1.jpg"
              ? hero.name + "　·　主动降噪"
              : hero.spec
          }}
        </p>
        <button class="primary" @click="openProduct(hero)">
          查看商品<ArrowUpRight :size="18" />
        </button>
      </div>
      <div class="dots">
        <button
          v-for="(_, i) in catalog.slice(0, 3)"
          :aria-label="'第' + (i + 1) + '张'"
          :class="{ selected: i === slide % Math.min(catalog.length, 3) }"
          @click="slide = i"
        ></button>
      </div>
      <div class="arrows" v-if="catalog.length > 1">
        <button
          aria-label="上一张"
          @click="
            slide =
              (slide + Math.min(3, catalog.length) - 1) %
              Math.min(3, catalog.length)
          "
        >
          <ChevronLeft /></button
        ><button aria-label="下一张" @click="slide++"><ChevronRight /></button>
      </div>
    </section>
    <template
      v-if="['商城首页', '全部商品', '猜你喜欢', '商品管理'].includes(page)"
    >
      <div class="row heading">
        <h2>{{ page === "商城首页" ? "精选好物" : page }}</h2>
        <button v-if="admin" class="primary" @click="edit()">
          <Plus />新增商品
        </button>
        <button v-else-if="page === '商城首页'" @click="navigate('全部商品')">
          查看全部 <ArrowRight :size="17" />
        </button>
        <select v-else v-model="sort">
          <option>综合排序</option>
          <option>最新上架</option>
          <option>热销优先</option>
          <option>价格升序</option>
          <option>价格降序</option>
        </select>
      </div>
      <div class="chips">
        <button
          v-for="c in categories"
          :class="{ chosen: category === c }"
          @click="category = c"
        >
          {{ c }}
        </button>
      </div>
      <p v-if="page === '猜你喜欢'">
        {{
          scores[0]?.score
            ? "根据你近 30 天的浏览、加购和购买记录推荐"
            : "按商品付款热度排序，登录并浏览商品可获得个性化推荐"
        }}
      </p>
      <div class="grid">
        <article v-for="p in filtered" :key="p.id">
          <button class="picture" @click="admin ? edit(p) : openProduct(p)">
            <img :src="p.photo" :alt="p.name" /><small
              v-if="!p.listed || !p.stock"
              >{{ !p.listed ? "已下架" : "售罄" }}</small
            >
          </button>
          <div class="info">
            <button class="name" @click="admin ? edit(p) : openProduct(p)">
              {{ p.name }}
            </button>
            <p>{{ p.spec }}</p>
            <div class="row">
              <strong>{{ money(p.price) }}</strong>
              <template v-if="admin"
                ><span>库存 {{ p.stock }}</span
                ><button @click="edit(p)">编辑</button
                ><button aria-label="删除商品" @click="run(() => remove(p))">
                  <Trash2 :size="17" /></button
              ></template>
              <button
                v-else
                class="add"
                :disabled="busy || !p.stock"
                aria-label="加入购物车"
                @click="add(p)"
              >
                <Plus :size="20" />
              </button>
            </div>
          </div>
        </article>
      </div>
      <p v-if="!filtered.length && !busy" class="empty">暂无匹配商品</p>
    </template>
    <Stats
      v-if="admin && page === '销售概览'"
      :orders="orders"
      :events="events"
      :customers="customers"
      :products="catalog"
    />
    <template v-if="page.includes('订单')">
      <div class="row heading">
        <h2>{{ page }}</h2>
        <button :disabled="busy" @click="run(refresh)">刷新订单</button>
      </div>
      <p class="empty" v-if="!orders.length">暂无订单</p>
      <section class="panel" v-for="o in orders" :key="o.id">
        <div class="row">
          <small>{{ time(o.created) }} · {{ o.id }}</small
          ><b>{{ o.state }}</b>
        </div>
        <p>{{ o.email }}　{{ o.address }}</p>
        <div class="row line" v-for="item in o.items">
          <span>{{ item.name }} × {{ item.qty }}</span
          >{{ money(item.price * item.qty) }}
        </div>
        <p v-for="n in o.notices">邮件 · {{ n.message }}（{{ n.status }}）</p>
        <div class="row">
          <strong>合计 {{ money(o.amount) }}</strong>
          <div class="actions" v-if="!admin && o.state === '待付款'">
            <button
              :disabled="busy"
              @click="run(() => transition(o.id, 'cancel'))"
            >
              取消订单</button
            ><button
              class="primary"
              :disabled="busy"
              @click="run(() => transition(o.id, 'pay'))"
            >
              模拟付款
            </button>
          </div>
          <button
            class="primary"
            v-if="admin && o.state === '待发货'"
            :disabled="busy"
            @click="run(() => transition(o.id, 'ship'))"
          >
            确认发货
          </button>
          <button
            class="primary"
            v-if="!admin && o.state === '待收货'"
            :disabled="busy"
            @click="run(() => transition(o.id, 'receive'))"
          >
            确认收货
          </button>
        </div>
      </section>
    </template>
    <template v-if="admin && page === '客户管理'">
      <h2>客户管理</h2>
      <section v-for="c in customers" class="panel row">
        <b>{{ c.email }}</b><span
          >{{ c.active ? "正常" : "已注销" }} · {{ c.purchases }} 笔付款 ·
          {{ money(c.spent) }}</span
        ><button
          @click="
            customer = c;
            modal = '客户记录';
          "
        >
          查看记录 <ArrowRight :size="16" />
        </button>
      </section>
    </template>
  </main>
  <dialog v-if="modal" open @click.self="modal = ''" @keydown.esc="modal = ''">
    <section class="sheet">
      <div class="row">
        <h2>{{ modal }}</h2>
        <button aria-label="关闭" @click="modal = ''"><X /></button>
      </div>
      <form
        v-if="['登录', '注册'].includes(modal)"
        @submit.prevent="run(login)"
      >
        <label
          >邮箱<input
            type="email"
            v-model="email"
            required
            autocomplete="username"
        /></label>
        <label
          >密码<input
            type="password"
            placeholder="至少 8 位"
            required
            minlength="8"
            v-model="password"
        /></label>
        <button class="primary" :disabled="busy">{{ modal }}</button>
        <button
          type="button"
          @click="modal = modal === '登录' ? '注册' : '登录'"
        >
          {{ modal === "登录" ? "注册新账号" : "已有账号，前往登录" }}
        </button>
      </form>
      <template v-if="modal === '我的账号'"
        ><p>{{ session?.email }}</p>
        <div class="stack">
          <button v-if="!admin" class="primary" @click="navigate('我的订单')">
            我的订单
          </button>
          <button @click="logout"><LogOut :size="17" />退出登录</button>
          <button v-if="!admin" class="muted" @click="run(closeAccount)">
            注销账号
          </button>
        </div></template
      >
      <template v-if="modal === '商品详情' && detail">
        <img class="cover" :src="detail.photo" alt="" />
        <h3>{{ detail.name }}</h3>
        <p>{{ detail.spec }}</p>
        <div class="row">
          <strong>{{ money(detail.price) }}</strong>库存 {{ detail.stock
          }}<button
            class="primary"
            :disabled="busy || !detail.stock"
            @click="add(detail)"
          >
            {{ busy ? "正在更新…" : "加入购物车" }}
          </button>
        </div>
      </template>
      <template v-if="modal === '购物车'">
        <p v-if="!cart.length">购物车还是空的</p>
        <div v-for="c in cart" class="line row">
          <img class="thumb" :src="c.photo" alt="" />
          <div class="grow">
            {{ c.name }}
            <p>
              {{ money(c.price) }} {{ c.removed || !c.listed ? "已下架" : "" }}
            </p>
          </div>
          <button @click="run(() => change(c.pid, c.qty - 1))">−</button
          >{{ c.qty
          }}<button @click="run(() => change(c.pid, c.qty + 1))">+</button>
          <button aria-label="移除" @click="run(() => change(c.pid, 0))">
            <Trash2 :size="16" />
          </button>
        </div>
        <form v-if="cart.length" @submit.prevent="run(checkout)">
          <label
            >收货信息<textarea
              required
              maxlength="300"
              v-model="address"
              placeholder="收件人、电话及详细地址"
            ></textarea>
          </label>
          <button class="primary" :disabled="busy">
            提交订单 · {{ money(total) }}
          </button>
        </form>
      </template>
      <form v-if="modal.endsWith('商品') && draft" @submit.prevent="run(save)">
        <label
          >商品名称<input v-model="draft.name" required maxlength="80"
        /></label>
        <label
          >分类<input v-model="draft.category" required maxlength="30"
        /></label>
        <label>规格<input v-model="draft.spec" maxlength="500" /></label>
        <div class="row">
          <label
            >价格<input
              type="number"
              step="0.01"
              min="0.01"
              required
              v-model.number="draft.price" /></label
          ><label
            >库存<input
              type="number"
              min="0"
              required
              v-model.number="draft.stock"
          /></label>
        </div>
        <label
          >商品图片（最多 2 MB）<input
            type="file"
            accept="image/jpeg,image/png"
            @change="run(() => upload($event))"
        /></label>
        <img v-if="draft.photo" class="thumb" :src="draft.photo" alt="" />
        <label><input type="checkbox" v-model="draft.listed" /> 上架销售</label>
        <button :disabled="busy" class="primary">保存</button>
      </form>
      <template v-if="modal === '客户记录'"
        ><h3>{{ customer.email }}</h3>
        <div
          v-for="e in events.filter((e) => e.uid === customer.id)"
          class="line"
        >
          {{ time(e.created) }} · {{ e.kind }} · {{ e.name }}
        </div>
        <h3>购买记录</h3>
        <div
          v-for="o in orders.filter((o) => o.uid === customer.id && o.paid)"
          class="line"
        >
          {{ time(o.paid) }} · {{ money(o.amount) }}
          <p v-for="i in o.items">{{ i.name }} × {{ i.qty }}</p>
        </div></template
      >
    </section>
  </dialog>
</template>
