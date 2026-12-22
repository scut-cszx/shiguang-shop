package cn.shiguang;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import javax.crypto.spec.SecretKeySpec;
import java.security.SecureRandom;
import java.util.*;
import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.web.SecurityFilterChain;

@SpringBootApplication
public class Shop {
    public static void main(String[] args) {
        SpringApplication.run(Shop.class, args);
    }

    // 随机签名密钥仅用于本次运行，重启后需重新登录。
    private final SecretKeySpec key = new SecretKeySpec(new SecureRandom().generateSeed(32), "HmacSHA256");

    @Bean JwtEncoder encoder() { return new NimbusJwtEncoder(new ImmutableSecret<>(key)); }
    @Bean JwtDecoder decoder() { return NimbusJwtDecoder.withSecretKey(key).build(); }
    @Bean BCryptPasswordEncoder passwords() { return new BCryptPasswordEncoder(); }

    @Bean SecurityFilterChain security(HttpSecurity http) throws Exception {
        return http.csrf(c -> c.disable())
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .authorizeHttpRequests(a -> a
                .requestMatchers("/api/login","/api/register","/api/products","/api/scores").permitAll()
                .requestMatchers("/api/admin/**").hasAuthority("SCOPE_admin")
                .requestMatchers("/api/**").authenticated()
                .anyRequest().permitAll())
            .oauth2ResourceServer(o -> o.jwt(j -> {})).build();
    }

    @Bean ApplicationRunner seed(JdbcTemplate db, BCryptPasswordEncoder encoder,
            @org.springframework.beans.factory.annotation.Value("${server.address}") String address) {
        return args -> {
            boolean local = java.net.InetAddress.getByName(address).isLoopbackAddress();
            if (!local) {
                for (String role : List.of("admin","demo")) {
                    String password = System.getenv(role.toUpperCase(Locale.ROOT)+"_PASSWORD");
                    if (password == null || password.isBlank() || password.equals(role+"-2027")) {
                        throw new IllegalStateException("请为外部访问配置独立的 ADMIN_PASSWORD 和 DEMO_PASSWORD");
                    }
                    var digests = db.queryForList("select digest from accounts where email=?",
                        String.class, role+"@shop.test");
                    if (!digests.isEmpty() && encoder.matches(role+"-2027", digests.getFirst())) {
                        throw new IllegalStateException("当前数据库仍使用本地演示口令，请更换口令后再开放访问");
                    }
                }
            }
            for (String role : List.of("admin","demo")) {
                String email = role + "@shop.test";
                if (db.queryForObject("select count(*) from accounts where email=?", Integer.class, email)==0) {
                    String password = System.getenv().getOrDefault(role.toUpperCase(Locale.ROOT)+"_PASSWORD",role+"-2027");
                    db.update("insert into accounts(email,digest,manager) values(?,?,?)",
                        email,encoder.encode(password),role.equals("admin"));
                }
            }
            if (db.queryForObject("select count(*) from product",Integer.class)>0) return;
            String[] products = {
                "Studio H1 头戴式耳机|影音|699|主动降噪 · 40 小时续航 · 曜石黑",
                "Type K2 无线键盘|外设|359|紧凑布局 · 蓝牙双模 · 雾银白",
                "Loop 圆屏手表|穿戴|499|心率监测 · 轻量硅胶表带 · 云白",
                "Flow M3 无线鼠标|外设|229|四档灵敏度 · 人体工学握持 · 石墨灰",
                "Air Mini 真无线耳机|影音|399|入耳式 · 双麦通话降噪 · 瓷白",
                "Pulse Pro 智能手表|穿戴|899|高清方屏 · 多种运动模式 · 午夜黑",
                "View 27 桌面一体机|电脑|5899|27 英寸 · 16 GB 内存 · 512 GB 固态硬盘",
                "Beat Go 便携音箱|影音|299|环绕立体声 · 蓝牙连接 · 动态灯效"
            };
            int index = 0;
            for (String row : products) {
                String[] p = row.split("[|]");
                db.update("insert into product(name,category,price,spec,stock,photo,listed) values(?,?,?,?,?,?,true)",
                    p[0],p[1],p[2],p[3],50,"/photos/"+(++index)+".jpg");
            }
        };
    }
}
