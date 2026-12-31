-- 字段级授权：允许把某张数据表的可见字段限制为指定集合。
-- columns_json 为 JSON 数组，存放允许访问的字段名；scope_type='columns' 时生效。
ALTER TABLE permission_scopes ADD COLUMN columns_json TEXT NOT NULL DEFAULT '[]';
