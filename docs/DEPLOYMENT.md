# 部署与运维说明

## 1. 环境要求

| 组件 | 版本 / 说明 |
|---|---|
| Node.js | 22.5+（需要内置 `node:sqlite`，启动加 `--experimental-sqlite`） |
| Python 3 | 周报 PDF 依赖 WeasyPrint |
| 中文字体 | Noto Sans CJK（`fonts-noto-cjk`） |
| 操作系统 | Linux（Ubuntu 22.04 验证） |

```bash
sudo apt-get update
sudo apt-get install -y fonts-noto-cjk python3-pip
sudo pip3 install weasyprint
```

## 2. 本地 / 单机部署

```bash
git clone <repo-url> cann-pmp
cd cann-pmp
npm ci
cp .env.example .env      # 按需修改 PORT / DB_FILE
npm run seed:force        # 首次初始化（会清空现有数据，谨慎）
npm start                 # 默认 http://0.0.0.0:3000
```

生产建议使用进程守护：

```ini
# /etc/systemd/system/cann-pmp.service
[Unit]
Description=CANN PMP
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/cann-pmp
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/node --experimental-sqlite server/index.js
Restart=always
RestartSec=3
User=www-data

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now cann-pmp
sudo systemctl status cann-pmp
```

## 3. Nginx 反向代理（HTTPS）

```nginx
server {
  listen 443 ssl http2;
  server_name pmp.example.com;

  ssl_certificate     /etc/letsencrypt/live/pmp.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/pmp.example.com/privkey.pem;

  client_max_body_size 20m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

> 反向代理后若需按真实 IP 限流，在 Express 中开启 `app.set('trust proxy', 1)`（当前默认关闭，单机直连场景足够）。

## 4. 数据备份与恢复

### 4.1 备份

```bash
node scripts/backup.js
# 输出 data/backups/cann-pmp-YYYY-MM-DDTHH-MM-SS.db
```

`VACUUM INTO` 生成一致性快照，可在服务运行时执行，不影响读写。

定时任务示例（每天 02:30，保留 30 天）：

```cron
30 2 * * * cd /opt/cann-pmp && /usr/bin/node --experimental-sqlite scripts/backup.js >> /var/log/cann-pmp-backup.log 2>&1
35 2 * * * find /opt/cann-pmp/data/backups -name "*.db" -mtime +30 -delete
```

### 4.2 恢复

```bash
sudo systemctl stop cann-pmp
node scripts/restore.js data/backups/cann-pmp-2026-12-01T02-30-00.db
sudo systemctl start cann-pmp
```

脚本会先把当前数据库另存为 `*.before-restore-<时间>`，再覆盖，并清理 `-wal/-shm` 文件。

### 4.3 文件与周报

- 导出的周报 PDF 位于 `data/reports/`，属于可再生成产物，随数据库备份即可，不必单独备份。
- `data/tmp/` 为临时目录，可定期清理。

## 5. 升级与回滚

```bash
# 升级
cd /opt/cann-pmp
node scripts/backup.js
git pull
npm ci
sudo systemctl restart cann-pmp
curl -f https://pmp.example.com/api/meta

# 回滚
git checkout <上一个稳定 tag>
npm ci
sudo systemctl restart cann-pmp
```

数据库结构使用 `CREATE TABLE IF NOT EXISTS` 与索引 `IF NOT EXISTS`，新增字段需提供迁移脚本（建议放置 `scripts/migrations/`，上线前先备份）。

## 6. CI/CD（GitHub Actions）

`.github/workflows/ci.yml` 已配置：

1. Node 22 环境；
2. 安装依赖、CJK 字体与 WeasyPrint；
3. `npm run seed:force` 初始化测试数据库；
4. 启动服务并等待健康检查；
5. 执行 `npm test`（14 项接口 / 权限 / 导出 / 周报测试）。

生产部署可在 CI 通过后追加 SSH 发布步骤（示例，需配置 Secrets）：

```yaml
- name: Deploy
  if: github.ref == 'refs/heads/main'
  run: |
    ssh ${{ secrets.SSH_USER }}@${{ secrets.SSH_HOST }} '
      cd /opt/cann-pmp && git pull && npm ci && sudo systemctl restart cann-pmp
    '
```

## 7. 关于 Vercel / Supabase

原始需求建议 Vercel + Supabase。本项目采用常驻 Node 服务 + SQLite，原因是需要本地文件数据库、定时预警扫描与 PDF 生成，更适合单机/内网部署。若需迁移到 Serverless：

- 将 `server/db.js` 替换为 PostgreSQL 连接池（`pg`），SQL 基本兼容，需调整 `rowid` 排序与 `INSERT OR IGNORE`；
- 预警扫描改为 Vercel Cron 调用受保护的 `/api/jobs/alert-scan`；
- 周报 PDF 改为对象存储生成链接；
- 会话表可保留在数据库，Cookie 配置 `Secure + SameSite=None`。

## 8. 运行检查清单

- [ ] `curl -f http://127.0.0.1:3000/api/meta` 返回 200
- [ ] 修改默认演示账号密码或删除演示账号
- [ ] 配置 HTTPS 与防火墙（仅开放 443）
- [ ] 备份任务已生效，并完成一次恢复演练
- [ ] 超级管理员账号已绑定真实负责人
- [ ] 归档旧项目，检查预警规则与通知对象
- [ ] 监控进程与磁盘（SQLite 数据文件及备份目录）
