# 拾光集 · 数码商城

华南理工大学课程实验《设计并实现一个电子商务网站的开发和在线部署》

曾曦　202430452019

代码仓库 https://github.com/scut-cszx/shiguang-shop

## Netlify 整站

访问 [拾光集线上商城](https://shiguang-shop-scut.netlify.app)。可注册顾客账号体验模拟下单。验收账号见课程报告。

Vue 页面与 Java 版共用同一套接口。Netlify 版本使用 Node.js 22.12 以上、Netlify Functions 和 Netlify Blobs。构建与发布目录由 netlify.toml 指定。部署项目根目录并配置以下 Functions 环境变量后重新部署。

- ADMIN_PASSWORD、DEMO_PASSWORD 分别对应 admin@shop.test 和 demo@shop.test，使用至少 8 位独立口令。共享演示账号保留供验收，注销功能请使用自行注册的账号测试。
- 真实邮件需要 RESEND_API_KEY、MAIL_FROM 和可投递的收件地址。未配置时或使用 .test 地址时订单页显示预览。付款、发货、收货分三次通知，“已发送”表示服务商接受请求。

netlify/functions/shop.mjs 处理 /api/* 和 /uploads/*，netlify/shop.mjs 负责用户、订单、销售及邮件，netlify/catalog.mjs 负责商品初始化和推荐。商品图片分开存储。小规模教学演示将业务数据保存在一个强一致读取的对象中，按 ETag 条件写入，冲突时重新执行库存和订单状态校验。Java 和 Netlify 各自维护独立数据。

运行 `npm ci`、`npm run build` 和 `node tests/checkout.cjs --netlify`。测试启动官方 Blobs 本地服务，使用临时目录和 18081 端口。下方 Java 演示口令只用于本机。

## 本地演示

已构建的工作区可双击 start.cmd。启动完成后访问 http://127.0.0.1:8080 。需要 JAVA_HOME 指向 JDK 21 或更新版本。关闭启动窗口可停止服务。重启后重新登录，H2 文件库保存在 data 目录。

| 身份 | 本地邮箱 | 初始密码 |
| --- | --- | --- |
| 顾客 | demo@shop.test | demo-2027 |
| 销售 | admin@shop.test | admin-2027 |

用两个独立浏览器标签页分别登录。顾客点开商品详情，加入购物车，提交收货信息并模拟付款。销售进入订单管理确认发货。顾客在“我的 → 我的订单”刷新后确认收货。销售可在客户管理查看浏览及购买日志，在销售概览查看销售趋势、商品销量、分类占比和转化漏斗。付款为课程演示，不产生资金交易。

## 源码构建

准备 Node.js 22 或 24、JDK 21 及以上、Maven 3.9。按顺序执行以下命令。前端构建结果随 Spring Boot 打包。

```sh
npm ci
npm run build
mvn package
java -jar target/shiguang.jar
```

开发时可另开终端执行 `npm run dev`，Vite 将 API 和上传图片请求转发到本机 8080 端口。

构建后执行 `node tests/checkout.cjs`。测试脚本使用独立 H2 内存库和 18081 端口，覆盖注册、权限、推荐排序、价格校验、库存回滚、重复付款、发货、收货、销售统计、商品增删改及注销，成功时输出 PASS。运行前请确保该端口空闲。

| 路径 | 用途 |
| --- | --- |
| ui/App.vue | 顾客商城、登录、购物车、订单、商品与客户管理 |
| ui/Stats.vue | 销售统计、趋势图和漏斗 |
| ui/main.ts、ui/style.css | Vue 入口与响应式样式 |
| src/main/java/cn/shiguang/Shop.java | 启动、安全配置、示例商品与账号 |
| src/main/java/cn/shiguang/Api.java | REST 接口、事务、库存、推荐和邮件处理 |
| src/main/java/cn/shiguang/Product.java | 商品实体与 MyBatis-Plus 映射 |
| src/main/resources/schema.sql | 数据表定义 |
| src/main/resources/application.properties | 数据源和邮件配置 |
| Dockerfile、compose.yaml、nginx.conf | 多阶段构建、MySQL 与反向代理 |

## 两项创新

“猜你喜欢”按近 30 天品类行为累计分排序。每次浏览加 1 分，增加购物车数量加 3 分，每笔已付款订单中的每种商品加 5 分。分数相同按商品付款次数排序。可用新账号浏览键盘，观察外设商品的排名变化。

转化漏斗按 7 天或 30 天筛选。对同一顾客和同一商品按时间顺序检查浏览、加购、下单、付款，再按阶段统计不同顾客数。直接从列表加购会跳过浏览详情，此类操作记入日志，漏斗仅统计从浏览详情开始的路径。

## 邮件与部署

默认将付款、发货、确认收货通知标为本地预览。通过环境变量配置 SMTP_HOST、SMTP_PORT（默认 465）、SMTP_USER（发件邮箱）、SMTP_PASSWORD（邮箱授权码），使用 SSL SMTP。用可收信的邮箱注册测试。订单事务提交后才发信，订单详情显示发送结果。示例账号使用保留测试域名。

在部署服务器项目根目录创建私有 .env 文件，分别设置 DB_PASSWORD、ADMIN_PASSWORD、DEMO_PASSWORD 及上述邮件变量。账号密码在空库初始化时生效。执行 `docker compose up -d --build`，再运行 `docker compose ps` 检查容器。访问服务器本机 http://127.0.0.1:8088 验证 Nginx 和 MySQL。将服务器的 HTTPS 站点反向代理到该地址后，再从外部网络验证访问、登录、图片上传、下单和实际邮件收取。数据库和上传图片分别保存在 mysql、photos 卷中。

## Railway 部署

将项目连接到 GitHub 的 main 分支，使用仓库根目录的 Dockerfile。容器监听平台提供的 PORT，railway.toml 使用 /api/products 检查数据库和后端是否就绪。

1. 在同一项目创建 MySQL 服务。为商城服务设置 DB_URL（格式为 `jdbc:mysql://主机:端口/数据库名`）、DB_USER 和 DB_PASSWORD，引用 MySQL 的内网连接信息。
2. 在商城服务中设置 ADMIN_PASSWORD 和 DEMO_PASSWORD，分别使用独立口令。使用新数据库初始化，已有账号的密码不会被环境变量覆盖。外部监听时应用会检查本地演示口令。
3. 将持久卷挂载到 `/shop/public/uploads`，用于保存销售人员上传的商品图。
4. 部署成功后生成公网域名，检查首页和 /api/products。用两个角色走完下单、付款、发货和收货，再重启服务核对订单和上传图片。

Railway 的 Free、Trial 和 Hobby 方案限制 SMTP。未配置发信服务时，订单页显示本地预览。详见 [Railway 出站网络说明](https://docs.railway.com/networking/outbound-networking)。

## 示例图片

商品名称、参数和价格为课程演示数据。示例照片来自 Unsplash，按文件编号排列。

- [1.jpg](https://images.unsplash.com/photo-1505740420928-5e560c06d30e)
- [2.jpg](https://images.unsplash.com/photo-1587829741301-dc798b83add3)
- [3.jpg](https://images.unsplash.com/photo-1523275335684-37898b6baf30)
- [4.jpg](https://images.unsplash.com/photo-1527864550417-7fd91fc51a46)
- [5.jpg](https://images.unsplash.com/photo-1600294037681-c80b4cb5b434)
- [6.jpg](https://images.unsplash.com/photo-1546868871-7041f2a55e12)
- [7.jpg](https://images.unsplash.com/photo-1527443224154-c4a3942d3acf)
- [8.jpg](https://images.unsplash.com/photo-1589003077984-894e133dabab)
