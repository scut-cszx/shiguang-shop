export function initialState() {
  const rows = [
    "Studio H1 头戴式耳机|影音|699|主动降噪 · 40 小时续航 · 曜石黑",
    "Type K2 无线键盘|外设|359|紧凑布局 · 蓝牙双模 · 雾银白",
    "Loop 圆屏手表|穿戴|499|心率监测 · 轻量硅胶表带 · 云白",
    "Flow M3 无线鼠标|外设|229|四档灵敏度 · 人体工学握持 · 石墨灰",
    "Air Mini 真无线耳机|影音|399|入耳式 · 双麦通话降噪 · 瓷白",
    "Pulse Pro 智能手表|穿戴|899|高清方屏 · 多种运动模式 · 午夜黑",
    "View 27 桌面一体机|电脑|5899|27 英寸 · 16 GB 内存 · 512 GB 固态硬盘",
    "Beat Go 便携音箱|影音|299|环绕立体声 · 蓝牙连接 · 动态灯效",
  ];
  const products = rows.map((row, index) => {
    const [name, category, price, spec] = row.split("|");
    const id = index + 1;
    return {
      id,
      name,
      category,
      price: Number(price),
      spec,
      photo: "/photos/" + id + ".jpg",
      stock: 50,
      listed: true,
      removed: false,
    };
  });
  return { products, users: [], events: [], orders: [], sessions: [] };
}

export function scores(db, uid) {
  const interests = new Map(),
    sales = new Map();
  const weights = { 浏览: 1, 加购: 3, 付款: 5 };
  const cutoff = Date.now() - 30 * 86400000;
  for (const e of db.events) {
    if (e.kind === "付款") sales.set(e.pid, (sales.get(e.pid) || 0) + 1);
    if (e.uid === uid && Date.parse(e.created) >= cutoff) {
      const category = db.products[e.pid - 1].category;
      interests.set(
        category,
        (interests.get(category) || 0) + (weights[e.kind] || 0),
      );
    }
  }
  return db.products
    .filter((p) => p.listed && !p.removed)
    .map((p) => ({
      id: p.id,
      category: p.category,
      score: interests.get(p.category) || 0,
      sales: sales.get(p.id) || 0,
    }))
    .sort((a, b) => b.score - a.score || b.sales - a.sales);
}
