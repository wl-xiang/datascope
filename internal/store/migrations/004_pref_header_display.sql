-- 表头显示配置：控制表头展示字段名 / 字段注释 / 字段类型提示的组合。
-- 取值为逗号分隔的片段：name（字段名）、comment（字段注释）、type（字段类型提示）；default 表示默认组合。
ALTER TABLE table_preferences ADD COLUMN header_display TEXT NOT NULL DEFAULT 'default';
