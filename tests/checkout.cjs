const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const netlify = process.argv.includes("--netlify");
const adminPassword = netlify ? "test-only-admin" : "admin-2027";
const server = spawn(
  netlify ? process.execPath : process.env.JAVA_HOME + "/bin/java.exe",
  netlify
    ? ["tests/netlify.mjs"]
    : [
        "-jar",
        "target/shiguang.jar",
        "--spring.datasource.url=" +
          "jdbc:h2:mem:verify;MODE=MySQL;DATABASE_TO_LOWER=TRUE",
      ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: "18081",
      BIND_ADDRESS: "127.0.0.1",
      SMTP_USER: "",
      ADMIN_PASSWORD: adminPassword,
      RESEND_API_KEY: "",
      DEMO_PASSWORD: "demo-2027",
      SPRING_APPLICATION_JSON: "{}",
    },
  },
);
let failed = false;
server.on("exit", () => {
  failed = true;
});
async function request(
  path,
  token,
  body,
  method = body ? "POST" : "GET",
  status = 200,
) {
  const r = await fetch("http://127.0.0.1:18081/api/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  assert.equal(r.status, status, path + " " + text);
  return text ? JSON.parse(text) : null;
}
async function run() {
  for (let i = 0; i < 40; i++) {
    try {
      await fetch("http://127.0.0.1:18081/api/products");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (failed) throw Error("测试服务启动失败");
  let list = await request("products");
  assert.equal(list.length, 8);
  const credentials = { email: "test@shop.test", password: "test-2027" };
  await request("register", null, credentials);
  const buyer = (await request("login", null, credentials)).token;
  const admin = (
    await request("login", null, {
      email: "admin@shop.test",
      password: adminPassword,
    })
  ).token;
  await request("admin/customers", buyer, undefined, "GET", 403);
  await request("view/2", buyer, {});
  assert.equal((await request("scores", buyer))[0].id, 2);
  await request("cart/2", buyer, { qty: 2 }, "PUT");
  await request("orders", buyer, { address: "地址", amount: 1 }, "POST", 400);
  assert.equal((await request("cart", buyer))[0].qty, 2);
  const form = { address: "地址", amount: 718 };
  let order = await request("orders", buyer, form);
  await request("orders/" + order.id + "/cancel", buyer, {});
  assert.equal((await request("products"))[1].stock, 50);
  await request("cart/2", buyer, { qty: 2 }, "PUT");
  order = await request("orders", buyer, form);
  const url = "orders/" + order.id;
  await request(url + "/pay", buyer, {});
  await request(url + "/pay", buyer, {}, "POST", 400);
  await request("admin/" + url + "/ship", buyer, {}, "POST", 403);
  await request("admin/" + url + "/ship", admin, {});
  await request(url + "/receive", buyer, {});
  const history = await request("orders", buyer);
  assert.equal(history.find((o) => o.id === order.id).notices.length, 3);
  assert.equal(
    (await request("admin/customers", admin)).find(
      (a) => a.email === credentials.email,
    ).spent,
    718,
  );
  assert.equal((await request("admin/events", admin)).length, 6);
  await request("admin/products", admin, {
    ...list[0],
    id: null,
    name: "测试",
  });
  await request("admin/products", admin, { ...list[0], stock: 3 });
  assert.equal((await request("products"))[0].stock, 3);
  await request("admin/products/9", admin, undefined, "DELETE");
  assert.equal((await request("products")).length, 8);
  await request("account", buyer, undefined, "DELETE");
  await request("login", null, credentials, "POST", 400);
  console.log("PASS");
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.kill());
