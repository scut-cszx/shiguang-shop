package cn.shiguang;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.nio.file.*;
import java.io.IOException;
import javax.imageio.ImageIO;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;

@RestController
@RequestMapping("/api")
public class Api {
    private final JdbcTemplate db;
    private final Products products;
    private final BCryptPasswordEncoder passwords;
    private final JwtEncoder tokens;
    private final ApplicationEventPublisher publisher;
    private final MailSender mail;
    @Value("${spring.mail.username}") String sender;

    Api(JdbcTemplate db, Products products, BCryptPasswordEncoder passwords, JwtEncoder tokens,
        ApplicationEventPublisher publisher, MailSender mail) {
        this.db=db;
        this.products=products;
        this.passwords=passwords;
        this.tokens=tokens;
        this.publisher=publisher;
        this.mail=mail;
    }

    static void require(boolean ok,String message) {
        if (!ok) throw new IllegalArgumentException(message);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(org.springframework.http.HttpStatus.BAD_REQUEST)
    Map<String,String> error(IllegalArgumentException e) {
        return Map.of("message",e.getMessage());
    }

    record Credentials(String email,String password) {}

    @PostMapping("/register")
    void register(@RequestBody Credentials c) {
        require(c.email!=null && c.email.length()<=150 && c.email.matches("[^\\s@]+@[^\\s@]+[.][^\\s@]+"),"请填写有效邮箱");
        require(c.password!=null && c.password.length()>=8 && c.password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length<=72,"密码至少 8 位，最多 72 字节");
        try {
            db.update("insert into accounts(email,digest) values(?,?)",c.email.toLowerCase(Locale.ROOT),passwords.encode(c.password));
        } catch (DuplicateKeyException e) {
            throw new IllegalArgumentException("该邮箱已注册");
        }
    }

    @PostMapping("/login")
    Object login(@RequestBody Credentials c) {
        var rows=db.queryForList("select * from accounts where email=lower(?) and active=true",c.email);
        require(!rows.isEmpty() && passwords.matches(c.password,(String)rows.getFirst().get("digest")),"邮箱或密码错误");
        var row=rows.getFirst();
        boolean admin=Boolean.TRUE.equals(row.get("manager"));
        var claims=JwtClaimsSet.builder().subject(row.get("id").toString()).expiresAt(Instant.now().plusSeconds(28800))
            .claim("scope",admin?"admin":"buyer").build();
        var headers=JwsHeader.with(MacAlgorithm.HS256).build();
        return Map.of("token",tokens.encode(JwtEncoderParameters.from(headers,claims)).getTokenValue(),
            "admin",admin,"email",row.get("email"));
    }

    long user() {
        long uid=Long.parseLong(SecurityContextHolder.getContext().getAuthentication().getName());
        require(db.queryForObject("select count(*) from accounts where id=? and active=true and manager=false",Integer.class,uid)==1,"需要有效顾客账号");
        return uid;
    }

    @DeleteMapping("/account") @Transactional
    void close() {
        long uid=user();
        lockBuyer(uid);
        require(db.queryForObject("select count(*) from orders where uid=? and state not in ('已完成','已取消')",Integer.class,uid)==0,"请先处理未完成订单");
        db.update("delete from cart where uid=?",uid);
        db.update("update accounts set active=false where id=?",uid);
    }

    void lockBuyer(long uid) {
        require(db.queryForObject("select active from accounts where id=? for update",Boolean.class,uid),"账号已注销");
    }

    @GetMapping("/products")
    Object catalog() {
        return products.selectList(new QueryWrapper<Product>().eq("listed",true).orderByAsc("id"));
    }

    @GetMapping("/admin/products")
    Object inventory() { return products.selectList(new QueryWrapper<Product>().orderByAsc("id")); }

    @PostMapping("/admin/products")
    void save(@RequestBody Product p) {
        require(p.name!=null && !p.name.isBlank() && p.name.length()<=80 && p.category!=null &&
            !p.category.isBlank() && p.category.length()<=30 && p.spec!=null && p.spec.length()<=500 &&
            p.photo!=null && p.photo.matches("/(photos|uploads)/[a-z0-9-]+[.](jpg|png)") &&
            p.price!=null && p.price.signum()>0 && p.price.scale()<=2 && p.price.doubleValue()<1000000 &&
            p.stock!=null && p.stock>=0 && p.stock<=100000 && p.listed!=null,"请检查商品名称、分类、图片、价格及库存");
        p.removed=null;
        if (p.id==null) products.insert(p);
        else require(products.updateById(p)==1,"商品不存在");
    }

    @DeleteMapping("/admin/products/{id}")
    void remove(@PathVariable long id) { products.deleteById(id); }

    @PostMapping("/admin/upload")
    Object upload(@RequestParam MultipartFile file) throws IOException {
        String name=UUID.randomUUID()+".png";
        var image=ImageIO.read(file.getInputStream());
        require(image!=null,"请选择 JPG 或 PNG 图片");
        var dir=Files.createDirectories(Path.of("public/uploads"));
        ImageIO.write(image,"png",dir.resolve(name).toFile());
        return Map.of("photo","/uploads/"+name);
    }

    void log(long uid,long pid,String kind) {
        db.update("insert into events(uid,pid,kind) values(?,?,?)",uid,pid,kind);
    }

    @PostMapping("/view/{pid}")
    void view(@PathVariable long pid) {
        Product p=products.selectById(pid);
        require(p!=null && p.listed,"商品已下架");
        log(user(),pid,"浏览");
    }

    @GetMapping("/scores")
    Object scores() {
        // 最近一个月的兴趣按品类累计，个人行为优先，销量用于同分排序。
        var auth=SecurityContextHolder.getContext().getAuthentication();
        long uid=auth.getPrincipal() instanceof Jwt ? user() : -1;
        return db.queryForList("""
            select p.id,p.category,
            (select count(*) from events e where e.pid=p.id and kind='付款') sales,
            (select coalesce(sum(case kind when '浏览' then 1 when '加购' then 3 when '付款' then 5 else 0 end),0)
             from events e join product q on q.id=e.pid where e.uid=? and q.category=p.category and e.created>=?) score
            from product p where p.listed=true and p.removed=false order by score desc,sales desc,p.id
            """,uid,java.sql.Timestamp.from(Instant.now().minusSeconds(2592000)));
    }

    @GetMapping("/cart")
    List<Map<String,Object>> cart() {
        return db.queryForList("""
            select c.pid,c.qty,p.name,p.price,p.photo,p.stock,p.listed,p.removed
            from cart c join product p on p.id=c.pid where uid=? order by pid
            """,user());
    }

    record Quantity(int qty) {}

    @PutMapping("/cart/{pid}") @Transactional
    void change(@PathVariable long pid,@RequestBody Quantity body) {
        long uid=user();
        lockBuyer(uid);
        int qty=body.qty;
        if (qty>0) {
            Product p=products.selectById(pid);
            require(p!=null && p.listed && qty<=Math.min(p.stock,99),"库存不足、已下架或超过限购数量");
        }
        Integer old=db.queryForObject("select coalesce(max(qty),0) from cart where uid=? and pid=?",Integer.class,uid,pid);
        db.update("delete from cart where uid=? and pid=?",uid,pid);
        if (qty>0) db.update("insert into cart values(?,?,?)",uid,pid,qty);
        if (qty>old) log(uid,pid,"加购");
    }

    record Checkout(String address,BigDecimal amount) {}

    @PostMapping("/orders") @Transactional
    Object checkout(@RequestBody Checkout form) {
        long uid=user();
        lockBuyer(uid);
        require(form.address!=null && !form.address.isBlank() && form.address.length()<=300,"请填写收货信息");
        var lines=db.queryForList("""
            select c.pid,c.qty,p.name,p.price from cart c join product p on c.pid=p.id
            where uid=? order by c.pid for update
            """,uid);
        require(!lines.isEmpty(),"购物车为空");
        String oid=UUID.randomUUID().toString();
        BigDecimal total=BigDecimal.ZERO;
        for (var line:lines) {
            long pid=((Number)line.get("pid")).longValue();
            int qty=(int)line.get("qty");
            // 库存条件与扣减同一条 SQL 执行，任意商品缺货则整单回滚。
            require(db.update("update product set stock=stock-? where id=? and stock>=? and listed=true and removed=false",qty,pid,qty)==1,"库存不足或商品已下架");
            BigDecimal price=(BigDecimal)line.get("price");
            total=total.add(price.multiply(BigDecimal.valueOf(qty)));
            db.update("insert into items values(?,?,?,?,?)",oid,pid,line.get("name"),price,qty);
            log(uid,pid,"下单");
        }
        require(form.amount!=null && total.compareTo(form.amount)==0,"价格有变，请刷新购物车");
        db.update("insert into orders(id,uid,address,amount,state) values(?,?,?,?,'待付款')",oid,uid,form.address,total);
        db.update("delete from cart where uid=?",uid);
        return Map.of("id",oid);
    }

    @GetMapping("/orders")
    Object mine() { return history(user()); }

    @GetMapping("/admin/orders")
    Object all() { return history(null); }

    Object history(Long uid) {
        var rows=db.queryForList("""
            select o.*,a.email from orders o join accounts a on o.uid=a.id
            where (? is null or o.uid=?) order by created desc
            """,uid,uid);
        for (var row:rows) {
            row.put("items",db.queryForList("select * from items where oid=?",row.get("id")));
            row.put("notices",db.queryForList("select message,status from notices where oid=? order by id",row.get("id")));
        }
        return rows;
    }

    @PostMapping("/orders/{id}/{action}") @Transactional
    void action(@PathVariable String id,@PathVariable String action) {
        long uid=user();
        switch (action) {
            case "pay" -> transition(id,uid,"待付款","待发货","付款成功");
            case "cancel" -> transition(id,uid,"待付款","已取消",null);
            case "receive" -> transition(id,uid,"待收货","已完成","已确认收货");
            default -> throw new IllegalArgumentException("不支持的操作");
        }
    }

    @PostMapping("/admin/orders/{id}/ship") @Transactional
    void ship(@PathVariable String id) { transition(id,null,"待发货","待收货","已发货"); }

    void transition(String id,Long uid,String before,String after,String message) {
        // 校验归属及原状态，防止重复支付、发货和返还库存。
        require(db.update("update orders set state=? where id=? and state=? and (? is null or uid=?)",
            after,id,before,uid,uid)==1,"订单状态已变化或无权操作");
        if (after.equals("已取消")) {
            db.queryForList("select pid,qty from items where oid=? order by pid",id).forEach(line ->
                db.update("update product set stock=stock+? where id=?",line.get("qty"),line.get("pid")));
            return;
        }
        if (after.equals("待发货")) {
            db.update("update orders set paid=current_timestamp where id=?",id);
            db.update("insert into events(uid,pid,kind) select ?,pid,'付款' from items where oid=?",uid,id);
        }
        String to=db.queryForObject("select email from accounts join orders on accounts.id=orders.uid where orders.id=?",String.class,id);
        db.update("insert into notices(oid,recipient,message,status) values(?,?,?,?)",id,to,message,sender.isBlank()?"本地预览":"待发送");
        if (!sender.isBlank()) publisher.publishEvent(new Notice(id,to,message));
    }

    record Notice(String id,String email,String message) {}

    @TransactionalEventListener
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.REQUIRES_NEW)
    public void send(Notice n) {
        SimpleMailMessage letter=new SimpleMailMessage();
        letter.setFrom(sender);
        letter.setTo(n.email);
        letter.setSubject("拾光集 · "+n.message);
        letter.setText("您的订单 "+n.id+" "+n.message+"。感谢选择拾光集。");
        String status="已发送";
        try { mail.send(letter); } catch(MailException ex) { status="发送失败"; }
        db.update("update notices set status=? where oid=? and message=?",status,n.id,n.message);
    }

    @GetMapping("/admin/customers")
    Object customers() {
        return db.queryForList("""
            select a.id,a.email,a.active,count(o.id) purchases,coalesce(sum(o.amount),0) spent
            from accounts a left join orders o on o.uid=a.id and o.paid is not null
            where a.manager=false group by a.id,a.email,a.active
            """);
    }

    @GetMapping("/admin/events")
    Object events() {
        return db.queryForList("""
            select e.uid,a.email,p.name,e.kind,e.created,e.pid from events e
            join accounts a on e.uid=a.id join product p on e.pid=p.id order by e.id desc
            """);
    }
}
