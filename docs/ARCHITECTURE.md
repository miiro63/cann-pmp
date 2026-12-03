# 系统架构与数据模型

## 1. 总体架构

```mermaid
flowchart LR
  subgraph 浏览器
    UI[SPA 界面<br/>表格 / 看板 / 抽屉 / 图表]
  end
  subgraph Node.js 服务
    API[REST API 层<br/>参数校验 / 会话 / 权限]
    BIZ[业务服务层<br/>需求 / 事务 / 问题 / 回溯 / 培训]
    SVC[基础服务<br/>历史 / 审计 / 通知 / 预警 / 统计 / 导出]
    DAL[数据访问层<br/>node:sqlite 参数化 SQL]
  end
  DB[(SQLite<br/>WAL 模式)]
  PDF[WeasyPrint<br/>周报 PDF]

  UI -->|fetch + Cookie Session| API
  API --> BIZ
  API --> SVC
  BIZ --> DAL
  SVC --> DAL
  DAL --> DB
  SVC --> PDF
```

分层职责：

1. **表现层** `public/js`：视图、表格、看板、表单、抽屉、图表；只做展示与交互，不承担权限判定。
2. **API 层** `server/routes`：请求解析、参数校验、身份认证、项目与模块权限校验。
3. **业务层** `server/services/business.js`：字段校验、人员关联、字段级权限、历史与通知编排。
4. **数据访问层** `server/db.js`：Schema、索引、SQLite 连接与查询封装。
5. **基础服务**：`history` / `alerts` / `notify` / `stats` / `export`。

## 2. 数据模型（ER）

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : has
  USERS ||--o{ PROJECT_MEMBERS : joins
  PROJECTS ||--o{ PROJECT_MEMBERS : contains
  PROJECTS ||--|| PROJECT_SETTINGS : configures
  PROJECTS ||--o{ REQUIREMENTS : owns
  PROJECTS ||--o{ TRANSACTIONS : owns
  PROJECTS ||--o{ ISSUES : owns
  PROJECTS ||--o{ IMPROVEMENTS : owns
  PROJECTS ||--o{ TRAININGS : owns
  REQUIREMENTS ||--o{ REQUIREMENT_PROGRESS : "追加进展"
  TRANSACTIONS ||--o{ TRANSACTION_PROGRESS : "追加进展"
  USERS ||--o{ BUSINESS_HISTORIES : operates
  USERS ||--o{ AUDIT_LOGS : operates
  USERS ||--o{ NOTIFICATIONS : receives
  PROJECTS ||--o{ ALERT_RECORDS : alerts
  PROJECTS ||--o{ WEEKLY_REPORTS : reports

  USERS {
    text id PK
    text username
    text password_hash
    text name
    text emp_no
    text department
    text role
    text status
  }
  PROJECTS {
    text id PK
    text code
    text name
    text status
    text owner_id
    text start_date
    text end_date
  }
  PROJECT_MEMBERS {
    text id PK
    text project_id FK
    text user_id FK
    text role_in_project
    int perm_view
    int perm_create
    int perm_edit
    int perm_delete
    int perm_export
  }
  REQUIREMENTS {
    text id PK
    text project_id FK
    text title
    text status
    text priority
    text owner_emp_no
    text se_emp_no
    text plan_date
    text deleted_at
  }
  ISSUES {
    text id PK
    text project_id FK
    text category
    text risk
    text status
    text plan_date
  }
```

完整实体清单（对应需求文档第二十章）：`users`、`sessions`、`projects`、`project_members`、`project_settings`、`module_permissions`、`requirements`、`requirement_progress`、`transactions`、`transaction_progress`、`issues`、`improvements`、`trainings`、`business_histories`、`audit_logs`、`notifications`、`notification_rules`、`alert_records`、`weekly_reports`、`files`。

设计要点：

- 所有业务表含 `project_id`、`created_at`、`updated_at`、`submitter_*`、`last_modified_by`、`deleted_at`。
- 人员字段统一为 `*_name` + `*_emp_no` + `*_user_id`：工号可手工录入；命中系统用户时自动回填 `user_id`，历史姓名不覆盖。
- 进展独立建表，按时间倒序展示，不覆盖业务表的历史内容。
- 关键查询均建索引：`(project_id, deleted_at, status)`、`(project_id, plan_date)`、`(user_id, is_read)` 等。
- 状态/优先级/风险枚举集中定义于 `server/services/business.js` 与前端 `modules.js`。

## 3. 权限矩阵

| 能力 | 超级管理员 | 管理员 | 项目管理员 | 普通用户（默认） |
|---|---|---|---|---|
| 项目可见范围 | 全部 | 全部（无需加入） | 仅被加入的项目 | 仅被加入的项目 |
| 项目创建 / 物理删除 | ✓ | — | — | — |
| 项目信息 / 归档 / 恢复 | 全部 | 全部 | 所属项目只读 | — |
| 成员与模块权限配置 | 全部 | 全部 | 所属项目 | — |
| 业务查看范围 | 全部项目 | 全部项目 | 所属项目全部 | 本人负责/参与/提交 |
| 新增 / 修改 / 删除 | ✓ | ✓ | 所属项目 ✓ | 需授权；修改仅本人记录 |
| 导出 / 工作量 / 周报 | ✓ | ✓ | 所属项目 ✓ | 需授权 |
| 注册审批 / 启停账号 | ✓ | ✓ | — | — |
| 调整系统角色 | ✓ | — | — | — |
| 项目加入申请审批 | ✓ | ✓ | 所属项目 | 只能提交申请 |
| 全局审计日志 | ✓ | — | — | — |

权限校验链路：`attachUser` → `projectMiddleware`（成员身份 + 项目状态）→ `requireModuleAction`（模块权限）→ 记录级 `canViewRecord` / `isRecordOwner` → SQL `scopeFilter`。

## 4. API 设计

统一前缀 `/api`，JSON 交互，错误返回 `{ error: string }`，HTTP 状态码语义化（401/403/404/409/429）。

| 分组 | 方法与路径 | 说明 |
|---|---|---|
| 认证 | `POST /auth/register` `POST /auth/login` `POST /auth/logout` `GET /auth/me` `POST /auth/password` | 注册、登录、会话、改密 |
| 用户 | `GET /admin/users` `POST /admin/users/:id/approve|reject|toggle|role` | 审批与账号管理 |
| 项目申请 | `GET /applications/available-projects` `GET/POST /applications` `GET /applications/mine` `POST /applications/:id/approve|reject` `DELETE /applications/:id` | 普通用户申请加入项目，管理员与项目管理员审批 |
| 项目 | `GET/POST /projects` `GET/PATCH/DELETE /projects/:id` `POST /projects/:id/archive|restore` | 项目生命周期 |
| 成员 | `GET/POST /projects/:id/members` `PATCH/DELETE /projects/:id/members/:memberId` | 成员与项目级权限 |
| 配置 | `GET/PUT /projects/:id/settings` `PUT /projects/:id/module-permissions` | 预警/通知/模块权限 |
| 业务 | `GET/POST /projects/:id/{module}` `GET/PATCH/DELETE /projects/:id/{module}/:recordId` | 五个模块统一接口 |
| 进展 | `POST /projects/:id/{module}/:recordId/progress` | 需求 / 事务追加进展 |
| 导出 | `GET /projects/:id/{module}/export?format=xlsx|csv` | 按筛选与权限导出 |
| 大盘 | `GET /projects/:id/dashboard` | 指标、分布、趋势、动态 |
| 工作量 | `GET /projects/:id/workload?scope=primary|all` | 两种统计口径 |
| 预警 | `GET /projects/:id/alerts` `POST /projects/:id/alerts/scan` | 预警明细与手动扫描 |
| 搜索 | `GET /projects/:id/search?q=` | 跨模块全局搜索（按数据范围） |
| 通知 | `GET /notifications` `GET /notifications/unread-count` `POST /notifications/:id/read` `POST /notifications/read-all` | 通知中心 |
| 周报 | `POST /reports/preview` `POST /reports` `GET /reports` `GET /reports/:id/download?format=pdf|xlsx` | 生成、历史、下载 |
| 审计 | `GET /audit-logs` `DELETE /audit-logs/:id` | 仅超级管理员 |

## 5. 预警机制

1. 每次读取列表 / 大盘时，服务端即时计算 `alert.level`（`normal / soon / overdue / done`），前端仅渲染。
2. 定时任务每 30 分钟遍历活跃项目：
   - 未完成且计划时间已过 → `overdue`；
   - 距离计划时间命中提醒天数（默认 7/3/1/0）→ `soon`；
   - 已完成 → 关闭仍未解决的预警记录。
3. 唯一键 `module:recordId:level:yyyy-mm-dd` 保证同一天只生成一次；通知使用 `dedupe_key` 再次防重。
4. 通知对象由项目设置决定；操作人本人不接收；同一用户单条预警只发一次。
5. 所有预警发送记录保存在 `alert_records`，便于排查。

## 6. 历史追踪

- 历史写入统一经过 `addHistory`：
  - `create`：创建记录；
  - `update`：普通字段差异（逐字段记录旧值/新值）；
  - `status` / `owner`：状态与责任人变化；
  - `progress`：新增进展全文；
  - `delete`：软删除。
- 详情抽屉按 `created_at` 倒序分组：同一操作人多字段变更合并展示，状态变化突出显示。
- `audit_logs` 与 `business_histories` 分离：前者为全局安全审计，后者为业务可读时间线。

## 7. 时区与时间

- 数据库统一存 UTC ISO 字符串。
- 服务端 `parseBeijing` 将前端 `datetime-local`（北京时间）转为 UTC 存储。
- 前端统一按 UTC+8 展示；周报按北京时间自然周（周一至周日）统计。
- 预警判定基于服务端当前时间，避免客户端时钟偏差。

## 8. 安全设计

- scrypt 随机盐哈希；登录失败 10 分钟内 8 次限流。
- Session 数据库存储，12 小时过期；改密后清除其他会话。
- 参数化 SQL；所有列表查询强制拼接项目与数据范围条件。
- 前端统一 `esc()` 转义；URL 仅允许 http/https，外链 `noopener noreferrer`。
- 归档项目在服务端拒绝写操作；删除均为软删除并记录审计。
- 响应头 `X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`。
