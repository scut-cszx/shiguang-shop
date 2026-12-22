package cn.shiguang;

import java.math.BigDecimal;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.annotation.*;
import org.apache.ibatis.annotations.Mapper;

public class Product {
    @TableId(type=IdType.AUTO)
    public Long id;
    public String name, category, photo, spec;
    public BigDecimal price;
    public Integer stock;
    public Boolean listed;
    @TableLogic
    public Integer removed;
}

@Mapper
interface Products extends BaseMapper<Product> {}
