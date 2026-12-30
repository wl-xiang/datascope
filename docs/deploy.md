# DataScope 部署指南

本文说明如何在空白 Linux 服务器上部署 DataScope（单二进制 + SQLite 元数据库），包括 systemd 托管、Nginx HTTPS 反向代理与备份恢复。

## 1. 环境要求

- Linux x86_64 或 arm64（与构建产物匹配）
- 无需安装 Go / Node / 数据库服务；DataScope 仅需可写的本地目录存放 `config.json` 与 `data/`
- 可选：Nginx（HTTPS 反向代理）、systemd（服务托管）

## 2. 10 分钟快速部署

### 2.1 准备目录与二进制

```bash
sudo useradd --system --home /opt/datascope --shell /usr/sbin/nologin datascope
sudo mkdir -p /opt/datascope/data
sudo chown -R datascope:datascope /opt/datascope
```

将发布包（`datascope-linux-amd64.tar.gz` 或 `datascope-linux-arm64.tar.gz`）解压到 `/opt/datascope`，确认二进制有执行权限：

```bash
sudo tar -xzf datascope-linux-amd64.tar.gz -C /opt/datascope
sudo chmod +x /opt/datascope/datascope-*
```

### 2.2 初始化配置

```bash
cd /opt/datascope
sudo -u datascope ./bin/datascope-linux-amd64 init --config /opt/datascope/config.json
```

`init` 会生成含随机 64 位 hex `secret_key` 的 `config.json`（权限 0600）。按需修改 `host`/`port` 等字段；示例见仓库根目录 `config.example.json`。

> 若产物内二进制位于解压后的当前目录（取决于打包方式），请以实际路径为准，例如 `./datascope-linux-amd64`。

### 2.3 启动并验证

```bash
cd /opt/datascope
sudo -u datascope ./bin/datascope-linux-amd64 serve --config /opt/datascope/config.json
```

首次启动会自动初始化管理员 `admin`，初始密码 `admin@1234`。另开终端验证：

```bash
curl -s http://127.0.0.1:9100/api/health
```

返回包含 `"status":"ok"` 的 JSON 即成功。浏览器访问 `http://<服务器IP>:9100/`，用 `admin` / `admin@1234` 登录并立即修改密码。

## 3. systemd 托管

创建 `/etc/systemd/system/datascope.service`：

```ini
[Unit]
Description=DataScope
After=network.target

[Service]
Type=simple
User=datascope
Group=datascope
WorkingDirectory=/opt/datascope
ExecStart=/opt/datascope/bin/datascope-linux-amd64 serve --config /opt/datascope/config.json
Restart=on-failure
RestartSec=3
# 可选加固
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/datascope/data

[Install]
WantedBy=multi-user.target
```

注意：`config.json` 所在目录需要可读（`ProtectSystem=strict` 下 `/opt/datascope` 只读，但 `data/` 在 `ReadWritePaths` 中可写；若配置了其他 `db_file` 路径，请同步加入 `ReadWritePaths`）。

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now datascope
sudo systemctl status datascope
journalctl -u datascope -f
```

升级时替换二进制后执行 `sudo systemctl restart datascope`。元数据库迁移随启动自动执行，无需手工操作；也可执行 `datascope migrate --config ...`。

## 4. Nginx HTTPS 反向代理

推荐生产环境通过 Nginx 终止 TLS。DataScope 检测到 `X-Forwarded-Proto: https`（或配置 `"tls": true`）时会话 Cookie 自动带 `Secure` 标记。

```nginx
server {
    listen 80;
    server_name datascope.example.internal;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name datascope.example.internal;

    ssl_certificate     /etc/nginx/certs/datascope.crt;
    ssl_certificate_key /etc/nginx/certs/datascope.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

    client_max_body_size 10m;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:9100;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering on;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

部署后建议将 DataScope 的 `host` 改为 `127.0.0.1`（仅监听本机回环），由 Nginx 对外暴露 HTTPS。

## 5. 配置说明

完整字段见 `config.example.json` 与 README 配置表。要点：

- `secret_key`：数据源连接密码的加密密钥，**必须与 `data/datascope.db` 一起备份**；更换后旧密码无法解密。
- `display_timezone`：默认 `Asia/Shanghai`，影响带时区字段展示与快捷日期区间。
- `mask_keep_prefix` / `mask_keep_suffix`：掩码保留首尾字符数，省略或 ≤0 时回落默认 3/4。
- `login_max_failures` / `login_lock_minutes`：登录连续失败锁定策略。
- `tls`：内网直连 HTTP 时为 `false`；经 HTTPS 反代时自动识别 `X-Forwarded-Proto`，也可显式置 `true`。
- 配置文件权限应为 `0600`，属主为运行用户。

## 6. 备份与恢复

需要备份的内容只有两项：

1. `data/datascope.db`（SQLite 元数据库，含用户、数据源配置密文、权限、别名、规则、偏好、审计）
2. `config.json`（含 `secret_key`）

### 停机备份（推荐）

```bash
sudo systemctl stop datascope
sudo tar -czf /backup/datascope-$(date +%F).tar.gz -C /opt/datascope config.json data/datascope.db
sudo systemctl start datascope
```

若数据库使用 WAL 模式且服务运行中需要热备，请使用 SQLite 在线备份工具（如 `sqlite3 data/datascope.db ".backup '/backup/datascope.db'"`）或直接停机拷贝。

### 恢复

```bash
sudo systemctl stop datascope
sudo tar -xzf /backup/datascope-YYYY-MM-DD.tar.gz -C /opt/datascope
sudo chown -R datascope:datascope /opt/datascope/config.json /opt/datascope/data
sudo systemctl start datascope
```

恢复后如更换了机器仍保留原 `config.json` 与 `secret_key`，已保存的数据源密码可直接使用。

## 7. 故障排查

- 查看日志：`journalctl -u datascope -n 200 --no-pager`（JSON 结构化日志，含 `module` 字段）
- 端口占用：`ss -lntp | grep 9100`
- 配置文件损坏或缺失 `secret_key`：`datascope init --config ... --force` 会生成新密钥，但旧数据源密码需重新录入
- 数据源连接失败：在管理后台点击“测试连接”，或查看服务端日志中对应 `datasource` 模块的错误
- 浏览器兼容：需要 Chrome 84 及以上（前端构建与产物扫描已按 Chrome 84 约束）
