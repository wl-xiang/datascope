-- DataScope E2E 测试数据（PostgreSQL）
-- 用法：docker exec -i ds-postgres psql -v ON_ERROR_STOP=1 -U ds -d dsdb < e2e/seed.sql
-- 说明：脚本会重建下列测试表，请仅用于专用测试库。

DROP TABLE IF EXISTS public.t_orders, public.t_user, public.t_nopk, public.t_composite, public.t_e2e_del CASCADE;

CREATE TABLE public.t_orders (
  id serial PRIMARY KEY,
  order_no varchar(20) NOT NULL,
  customer_name varchar(50),
  amount numeric(12,2),
  qty integer,
  status varchar(20),
  paid boolean,
  created_at timestamp without time zone,
  delivery_date date,
  remark text
);
COMMENT ON TABLE public.t_orders IS '订单表';
COMMENT ON COLUMN public.t_orders.order_no IS '订单编号';
COMMENT ON COLUMN public.t_orders.customer_name IS '客户名称';

INSERT INTO public.t_orders (order_no, customer_name, amount, qty, status, paid, created_at, delivery_date, remark)
SELECT
  'SO' || lpad(i::text, 5, '0'),
  (ARRAY['李四','张三','王五','赵六','孙七','周八','吴九','郑十'])[(i % 8) + 1],
  (100 + i * 15.35)::numeric(12,2),
  (i % 4) + 1,
  (ARRAY['pending','paid','shipped','cancelled'])[(i % 4) + 1],
  (i % 2 = 0),
  timestamp '2026-10-01 09:00:00' + (i || ' hours')::interval,
  date '2026-10-05' + (i % 7),
  CASE
    WHEN i = 1 THEN '=1+1'
    WHEN i = 2 THEN '+SUM(A1:A9)'
    WHEN i = 3 THEN '-2+3'
    WHEN i = 4 THEN '@cmd'
    WHEN i = 5 THEN E'第一行\n第二行'
    WHEN i = 6 THEN repeat('长文本内容', 50)
    WHEN i % 7 = 0 THEN NULL
    ELSE '备注 ' || i
  END
FROM generate_series(1, 25) AS i;

CREATE TABLE public.t_user (
  id serial PRIMARY KEY,
  name varchar(50) NOT NULL,
  phone varchar(20),
  id_card varchar(30),
  email varchar(100),
  age integer,
  dept varchar(30),
  created_at timestamp without time zone DEFAULT now()
);
COMMENT ON TABLE public.t_user IS '用户信息表';

INSERT INTO public.t_user (name, phone, id_card, email, age, dept, created_at) VALUES
  ('李四', '13800138000', '440101199001011234', 'lisi@example.com', 34, '研发部', '2026-09-01 09:00:00'),
  ('张三', '13912345678', '440101199505054321', 'zhangsan@example.com', 28, '市场部', '2026-09-02 09:00:00'),
  ('王五', '13700001111', '440101198808083333', 'wangwu@example.com', 41, '财务部', '2026-09-03 09:00:00'),
  ('赵六', '1234567', '440101200102021111', 'zhaoliu@example.com', 25, '研发部', '2026-09-04 09:00:00'),
  ('孙七', NULL, '440101199207077777', 'sunqi@example.com', 30, NULL, '2026-09-05 09:00:00');

CREATE TABLE public.t_nopk (name varchar(50), value integer);
INSERT INTO public.t_nopk VALUES ('无主键一', 1), ('无主键二', 2);

CREATE TABLE public.t_composite (a integer, b integer, val varchar(50), PRIMARY KEY (a, b));
INSERT INTO public.t_composite VALUES (1, 1, '组合一'), (1, 2, '组合二'), (2, 1, '组合三');

CREATE TABLE public.t_e2e_del (id serial PRIMARY KEY, name varchar(50) NOT NULL, note text);
INSERT INTO public.t_e2e_del (name, note) VALUES
  ('待删除一', 'note-1'), ('待删除二', 'note-2'), ('待删除三', 'note-3'), ('待删除四', 'note-4'), ('待删除五', 'note-5');

-- 细粒度授权隔离测试专用第二 Schema（用于验证仅授权某 Schema/某表时绝不泄露其它 Schema 的存在）
DROP SCHEMA IF EXISTS scope_extra CASCADE;
CREATE SCHEMA scope_extra;

CREATE TABLE scope_extra.metrics (
  id serial PRIMARY KEY,
  name varchar(50) NOT NULL,
  val numeric(10,2)
);
INSERT INTO scope_extra.metrics (name, val) VALUES ('指标A', 10), ('指标B', 20);
