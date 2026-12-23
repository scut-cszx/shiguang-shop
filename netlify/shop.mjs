import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { initialState, scores } from "./catalog.mjs";

const derive = promisify(scrypt);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const validText = (value, max) =>
  typeof value === "string" && value.trim() && value.length <= max;
function check(condition, message, status = 400) {
  if (!condition)
    throw new Response(JSON.stringify({ message }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
}
function json(value) {
  return Response.json(value ?? null, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

// 一个版本保存订单、库存和购物车。发生写冲突时从新版本重新校验。
async function transaction(store, write, operation) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const snapshot = await store.getWithMetadata("state-v1", { type: "json" });
    const db = snapshot?.data ?? initialState();
    const result = await operation(db);
    if (!write) return result;
    const condition = snapshot
      ? { onlyIfMatch: snapshot.etag }
      : { onlyIfNew: true };
    const saved = await store.setJSON("state-v1", db, condition);
    if (saved.modified) return result;
  }
  check(false, "操作冲突，请刷新重试", 409);
}
async function authenticate(db, action, body) {
  const email = String(body.email ?? "")
    .trim()
    .toLowerCase();
  const password = body.password;
  check(
    /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) && email.length <= 150,
    "邮箱格式有误",
  );
  check(
    validText(password, 128) && password.length >= 8,
    "密码长度应为 8 至 128 位",
  );
  const admin = email === "admin@shop.test";
  const demo = email === "demo@shop.test";
  let user = db.users.find((u) => u.email === email);
  if (action === "register") {
    check(!admin && !demo && !user, "该邮箱已注册");
    const salt = randomBytes(16).toString("hex");
    const digest = (await derive(password, salt, 64)).toString("hex");
    db.users.push({
      id: db.users.length + 1,
      email,
      salt,
      digest,
      cart: {},
      active: true,
      admin: false,
    });
    return;
  }
  if (admin || demo) {
    const secret = admin
      ? process.env.ADMIN_PASSWORD
      : process.env.DEMO_PASSWORD;
    check(
      secret &&
        secret.length >= 8 &&
        secret !== (admin ? "admin-2027" : "demo-2027"),
      "请配置独立的演示口令",
      503,
    );
    check(
      timingSafeEqual(Buffer.from(hash(password)), Buffer.from(hash(secret))),
      "邮箱或密码错误",
    );
    if (!user) {
      user = { id: db.users.length + 1, email, admin, active: true, cart: {} };
      db.users.push(user);
    }
  } else {
    check(
      user?.active &&
        timingSafeEqual(
          await derive(password, user.salt, 64),
          Buffer.from(user.digest, "hex"),
        ),
      "邮箱或密码错误",
    );
  }
  check(user.active, "账号已注销");
  const token = randomBytes(32).toString("hex");
  db.sessions = db.sessions.filter((s) => s.expires > Date.now());
  db.sessions.push({
    uid: user.id,
    digest: hash(token),
    expires: Date.now() + 28800000,
  });
  return { email, token, admin };
}
function log(db, user, p, kind) {
  db.events.unshift({
    uid: user.id,
    email: user.email,
    pid: p.id,
    name: p.name,
    kind,
    created: new Date().toISOString(),
  });
}
function lines(db, user) {
  return Object.entries(user.cart).map(([pid, qty]) => ({
    ...db.products[Number(pid) - 1],
    pid: Number(pid),
    qty,
  }));
}
function checkout(db, user, body) {
  check(validText(body.address, 300), "请填写收货信息");
  const cart = lines(db, user);
  check(cart.length, "购物车为空");
  const amount =
    cart.reduce((sum, p) => sum + Math.round(p.price * 100) * p.qty, 0) / 100;
  check(amount === body.amount, "价格已变，请刷新购物车");
  const items = cart.map(({ pid, qty, name, price }) => {
    const p = db.products[pid - 1];
    check(p.listed && !p.removed && p.stock >= qty, "库存不足或商品已下架");
    p.stock -= qty;
    log(db, user, p, "下单");
    return { pid, qty, name, price };
  });
  const id = randomUUID();
  db.orders.unshift({
    id,
    uid: user.id,
    email: user.email,
    address: body.address,
    amount,
    items,
    state: "待付款",
    created: new Date().toISOString(),
    notices: [],
  });
  user.cart = {};
  return { id };
}
const transitions = new Map([
  ["pay", ["待付款", "待发货", "付款成功"]],
  ["cancel", ["待付款", "已取消"]],
  ["ship", ["待发货", "待收货", "已发货"]],
  ["receive", ["待收货", "已完成", "已确认收货"]],
]);
function transition(db, user, id, action) {
  const o = db.orders.find((order) => order.id === id);
  const [before, after, message] = transitions.get(action) || [];
  check(
    before &&
      o &&
      o.state === before &&
      (user.admin ? action === "ship" : action !== "ship" && o.uid === user.id),
    "订单状态已变化或无权操作",
  );
  o.state = after;
  if (action === "cancel") {
    for (const item of o.items) db.products[item.pid - 1].stock += item.qty;
    return;
  }
  if (action === "pay") {
    o.paid = new Date().toISOString();
    for (const item of o.items)
      log(db, user, db.products[item.pid - 1], "付款");
  }
  const deliver =
    process.env.RESEND_API_KEY &&
    process.env.MAIL_FROM &&
    !o.email.endsWith(".test");
  o.notices.push({ message, status: deliver ? "待发送" : "本地预览" });
  if (deliver) return { notification: { id, email: o.email, message, action } };
}
// 仅在订单写入成功后请求邮件服务，按订单和动作设置幂等键。
async function notify(store, { id, email, message, action }) {
  let status = "发送失败";
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: "Bearer " + process.env.RESEND_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": id + "-" + action,
      },
      body: JSON.stringify({
        from: process.env.MAIL_FROM,
        to: [email],
        subject: "拾光集 · " + message,
        text: "您的订单 " + id + " " + message + "。感谢选择拾光集。",
      }),
    });
    if (response.ok) status = "已发送";
  } catch {
    /* 超时或连接失败时保留失败状态 */
  }
  await transaction(store, true, (db) => {
    const o = db.orders.find((order) => order.id === id);
    o.notices.find((n) => n.message === message).status = status;
  });
}
function manage(db, method, resource, id, b) {
  if (method === "GET") {
    if (resource === "products") return db.products.filter((p) => !p.removed);
    if (resource === "orders") return db.orders;
    if (resource === "events") return db.events;
    if (resource === "customers")
      return db.users
        .filter((u) => !u.admin)
        .map(({ id, email, active }) => {
          const paid = db.orders.filter((o) => o.uid === id && o.paid);
          return {
            id,
            email,
            active,
            purchases: paid.length,
            spent: Number(
              paid.reduce((sum, o) => sum + o.amount, 0).toFixed(2),
            ),
          };
        });
  }
  check(resource === "products", "未知操作", 404);
  if (method === "DELETE") {
    const p = db.products[Number(id) - 1];
    check(p && !p.removed, "商品不存在");
    p.removed = true;
    p.listed = false;
    return;
  }
  check(method === "POST", "未知操作", 404);
  const { name, category, spec, photo, stock, price, listed } = b;
  check(
    validText(name, 80) &&
      validText(category, 30) &&
      typeof spec === "string" &&
      spec.length <= 500 &&
      typeof listed === "boolean" &&
      Number.isInteger(stock) &&
      stock >= 0 &&
      stock <= 100000 &&
      Number.isFinite(price) &&
      price > 0 &&
      price < 1000000 &&
      Number(price.toFixed(2)) === price &&
      typeof photo === "string" &&
      /^\/(photos\/[1-8]\.jpg|uploads\/[a-f0-9-]{36}\.(jpg|png))$/.test(photo),
    "请检查商品信息",
  );
  const index = b.id == null ? db.products.length : b.id - 1;
  check(
    b.id == null ||
      (Number.isInteger(b.id) &&
        db.products[index] &&
        !db.products[index].removed),
    "商品不存在",
  );
  db.products[index] = {
    id: index + 1,
    name,
    category,
    spec,
    photo,
    stock,
    price,
    listed,
    removed: false,
  };
}
async function upload(request, store) {
  const file = (await request.formData()).get("file");
  check(file?.size && file.size <= 2097152, "图片应小于 2 MB");
  const bytes = Buffer.from(await file.arrayBuffer());
  const ext =
    bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      ? "png"
      : bytes.subarray(0, 3).toString("hex") === "ffd8ff"
        ? "jpg"
        : null;
  check(ext, "请选择 JPG 或 PNG 图片");
  const key = "uploads/" + randomUUID() + "." + ext;
  await store.set(key, bytes);
  return { photo: "/" + key };
}

async function route(request, store) {
  const path = new URL(request.url).pathname;
  const method = request.method;
  if (method === "GET" && /^\/uploads\/[a-f0-9-]{36}\.(jpg|png)$/.test(path)) {
    const data = await store.get(path.slice(1), { type: "arrayBuffer" });
    check(data, "图片不存在", 404);
    return new Response(data, {
      headers: {
        "Content-Type": path.endsWith("png") ? "image/png" : "image/jpeg",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  check(path.startsWith("/api/"), "接口不存在", 404);
  const parts = path.slice(5).split("/");
  const admin = parts[0] === "admin";
  if (admin) parts.shift();
  const [resource, id, action] = parts;
  const isUpload = admin && resource === "upload" && method === "POST";
  const token = hash(
    request.headers.get("Authorization")?.replace(/^Bearer /, "") || "",
  );
  let body = {};
  if (!isUpload && request.body) {
    const text = await request.text();
    if (text) body = JSON.parse(text);
    check(body && typeof body === "object", "参数错误");
  }
  const result = await transaction(
    store,
    method !== "GET" && !isUpload,
    async (db) => {
      if (
        !admin &&
        method === "POST" &&
        ["register", "login"].includes(resource)
      )
        return authenticate(db, resource, body);
      const session = db.sessions.find(
        (s) => s.digest === token && s.expires > Date.now(),
      );
      const user = session && db.users[session.uid - 1];
      if (!admin && method === "GET") {
        if (resource === "products")
          return db.products.filter((p) => p.listed && !p.removed);
        if (resource === "scores") return scores(db, user?.id);
      }
      check(user?.active, "请重新登录", 401);
      check(user.admin === admin, "无操作权限", 403);
      if (isUpload) return upload(request, store);
      if (resource === "orders" && method === "POST" && action)
        return transition(db, user, id, action);
      if (admin) return manage(db, method, resource, id, body);
      const orders = db.orders.filter((o) => o.uid === user.id);
      if (resource === "account" && method === "DELETE") {
        check(
          user.email !== "demo@shop.test",
          "演示账号不能注销，请使用注册账号测试",
        );
        check(
          orders.every((o) => ["已取消", "已完成"].includes(o.state)),
          "请先处理未完成订单",
        );
        user.active = false;
        user.cart = {};
        db.sessions = db.sessions.filter((s) => s.uid !== user.id);
        return;
      }
      if (resource === "orders" && method === "GET") return orders;
      if (resource === "orders" && method === "POST" && !id)
        return checkout(db, user, body);
      if (resource === "cart" && method === "GET") return lines(db, user);
      const p = db.products[Number(id) - 1];
      check(p, "商品不存在");
      if (resource === "view" && method === "POST") {
        check(p.listed && !p.removed, "商品已下架");
        log(db, user, p, "浏览");
        return;
      }
      if (resource === "cart" && method === "PUT") {
        const qty = body.qty;
        check(Number.isInteger(qty) && qty >= 0 && qty <= 99, "数量无效");
        if (!qty) {
          delete user.cart[p.id];
          return;
        }
        check(!p.removed && p.listed && qty <= p.stock, "库存不足或商品已下架");
        if (qty > (user.cart[p.id] || 0)) log(db, user, p, "加购");
        user.cart[p.id] = qty;
        return;
      }
      check(false, "接口不存在", 404);
    },
  );
  if (result?.notification) {
    await notify(store, result.notification);
    return json(null);
  }
  return json(result);
}
export async function handle(request, store) {
  try {
    return await route(request, store);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof SyntaxError)
      return Response.json({ message: "无效请求" }, { status: 400 });
    console.error("Shop request failed", error.name);
    return Response.json(
      { message: "服务暂时不可用，请稍后重试" },
      { status: 503 },
    );
  }
}
