'use strict';
const { db, nowISO, uid, parseBeijing } = require('./db');
const { hashPassword } = require('./auth');
const { buildWeeklyReport } = require('./services/stats');
const { scanProjectAlerts } = require('./services/alerts');

const FORCE = process.argv.includes('--force');

function dayISO(offsetDays, hour = 10, minute = 0) {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  d.setUTCHours(hour, minute, 0, 0);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return new Date(d.getTime() - 8 * 3600 * 1000).toISOString();
}

function dt(offsetDays, hour = 18) {
  return dayISO(offsetDays, hour, 0);
}

const USERS = [
  { username: 'admin', password: 'Cann@2024', name: '张启明', emp: 'C0001', dept: '研发管理部', role: 'super_admin' },
  { username: 'lihan', password: 'Cann@2024', name: '李涵', emp: 'C0002', dept: '计算产品部', role: 'admin' },
  { username: 'wangyu', password: 'Cann@2024', name: '王宇', emp: 'C0101', dept: '昇腾软件部', role: 'user' },
  { username: 'zhaomin', password: 'Cann@2024', name: '赵敏', emp: 'C0102', dept: '计算产品部', role: 'user' },
  { username: 'chenhao', password: 'Cann@2024', name: '陈昊', emp: 'C0103', dept: '测试部', role: 'user' },
  { username: 'liuyang', password: 'Cann@2024', name: '刘洋', emp: 'C0104', dept: '解决方案部', role: 'user' },
  { username: 'sunqian', password: 'Cann@2024', name: '孙倩', emp: 'C0105', dept: '研发管理部', role: 'project_admin' },
  { username: 'zhoujie', password: 'Cann@2024', name: '周杰', emp: 'C0106', dept: '昇腾软件部', role: 'user' },
  { username: 'hefang', password: 'Cann@2024', name: '何芳', emp: 'C0107', dept: '质量部', role: 'user' },
  { username: 'zhengnan', password: 'Cann@2024', name: '郑楠', emp: 'C0108', dept: '昇腾软件部', role: 'user' },
];

const PENDING = [
  { username: 'wujun', password: 'Cann@2024', name: '吴俊', emp: 'C0201', dept: '算法研究部' },
  { username: 'xiaolei', password: 'Cann@2024', name: '肖磊', emp: 'C0202', dept: '生态发展部' },
];

function reset() {
  const tables = ['sessions', 'requirement_progress', 'transaction_progress', 'business_histories', 'audit_logs', 'notifications',
    'notification_rules', 'alert_records', 'weekly_reports', 'module_permissions', 'project_members', 'project_applications', 'project_settings',
    'requirements', 'transactions', 'issues', 'improvements', 'trainings', 'files', 'projects', 'users'];
  for (const t of tables) db.prepare(`DELETE FROM ${t}`).run();
}

function seed() {
  const count = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (count > 0 && !FORCE) {
    console.log('数据库已有数据，跳过初始化（如需重建请执行 npm run seed:force）');
    return;
  }
  if (FORCE) reset();

  const users = {};
  const insertUser = db.prepare(`INSERT INTO users (id,username,password_hash,name,emp_no,department,role,status,created_at,updated_at,approved_by,approved_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const u of USERS) {
    const id = uid();
    users[u.emp] = { ...u, id };
    insertUser.run(id, u.username, hashPassword(u.password), u.name, u.emp, u.dept, u.role, 'active',
      dayISO(-120, 9), dayISO(-120, 9), users.C0001?.id || null, dayISO(-120, 9));
  }
  db.prepare("UPDATE users SET approved_by=? WHERE role='super_admin'").run(users.C0001.id);
  for (const u of PENDING) {
    insertUser.run(uid(), u.username, hashPassword(u.password), u.name, u.emp, u.dept, 'user', 'pending', dayISO(-2, 11), dayISO(-2, 11), null, null);
  }

  const projects = [
    {
      id: uid(), code: 'CANN-TRAIN', name: 'CANN 训练加速组件 8.2 版本研发',
      desc: '面向昇腾 910B 集群的分布式训练加速组件版本研发，覆盖通信库、算子融合、断点续训与调优工具链。',
      owner: 'C0002', start: '2026-08-01', end: '2027-03-31', status: 'active',
      members: ['C0001', 'C0002', 'C0101', 'C0102', 'C0103', 'C0104', 'C0105', 'C0106', 'C0107'],
    },
    {
      id: uid(), code: 'CANN-INFER', name: 'CANN 推理引擎行业适配项目',
      desc: '面向金融、运营商、制造业客户的推理引擎适配与性能优化，聚焦模型转换、动态 Shape 与精度对齐。',
      owner: 'C0102', start: '2026-09-15', end: '2027-06-30', status: 'active',
      members: ['C0001', 'C0002', 'C0102', 'C0103', 'C0104', 'C0106'],
    },
    {
      id: uid(), code: 'CANN-OPS-MNT', name: 'CANN 算子库历史版本维护',
      desc: '7.x 历史版本算子库维护与客户问题支撑，已进入维护归档阶段。',
      owner: 'C0106', start: '2026-01-05', end: '2026-09-30', status: 'archived',
      members: ['C0001', 'C0002', 'C0106', 'C0107'],
    },
  ];

  for (const p of projects) {
    const owner = users[p.owner];
    db.prepare(`INSERT INTO projects (id,code,name,description,owner_id,owner_name,owner_emp_no,status,start_date,end_date,created_at,updated_at,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(p.id, p.code, p.name, p.desc, owner.id, owner.name, owner.emp, p.status, p.start, p.end, dayISO(-140, 9), dayISO(-3, 16), users.C0001.id);
    db.prepare(`INSERT INTO project_settings (project_id,soon_days,remind_days,remind_repeat,notify_assignee,notify_submitter,notify_owner,notify_unfinished_only,updated_at)
      VALUES (?,7,'7,3,1,0',1,1,1,1,1,?)`).run(p.id, dayISO(-30, 10));
    for (const type of ['assign', 'owner_change', 'progress', 'issue_new', 'status_change', 'due_soon', 'overdue', 'approval', 'permission', 'member', 'training']) {
      db.prepare('INSERT INTO notification_rules (id,project_id,type,enabled,channels) VALUES (?,?,?,1,?)').run(uid(), p.id, type, 'inapp');
    }
    for (const emp of p.members) {
      const u = users[emp];
      const isOwner = emp === p.owner;
      const isSuper = u.role === 'super_admin';
      const isAdminUser = u.role === 'admin';
      db.prepare(`INSERT INTO project_members (id,project_id,user_id,role_in_project,perm_view,perm_create,perm_edit,perm_delete,perm_export,perm_workload,perm_dashboard,perm_report,perm_notify,perm_alert,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        uid(), p.id, u.id, isOwner || isAdminUser || isSuper ? 'admin' : 'member',
        isOwner || isAdminUser || isSuper ? 1 : 0, 1, 1, isOwner || isSuper ? 1 : 0, 1, isOwner || isSuper || emp === 'C0105' ? 1 : 0, 1, isOwner || isSuper ? 1 : 0, isOwner || isSuper ? 1 : 0, isOwner || isSuper ? 1 : 0, dayISO(-130, 10)
      );
    }
  }

  // ---------------- 项目加入申请 ----------------
  const appSeed = [
    { emp: 'C0108', project: projects[1], status: 'pending', reason: '参与推理引擎在金融行业的适配验证，希望获取项目数据查看权限。', reviewer: null, note: null },
    { emp: 'C0108', project: projects[2], status: 'rejected', reason: '希望参与历史版本算子库维护工作。', reviewer: users.C0002, note: '该版本已进入归档维护，暂不新增成员。' },
  ];
  for (const a of appSeed) {
    const applicant = users[a.emp];
    const ts = dayISO(-4, 10);
    db.prepare(`INSERT INTO project_applications (id,project_id,user_id,reason,status,reviewer_id,reviewer_name,review_note,reviewed_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(uid(), a.project.id, applicant.id, a.reason, a.status,
      a.reviewer ? a.reviewer.id : null, a.reviewer ? a.reviewer.name : null, a.note,
      a.status === 'pending' ? null : dayISO(-3, 15), ts, ts);
  }

  const p1 = projects[0]; const p2 = projects[1]; const p3 = projects[2];
  const comps = ['训练框架', '通信库', '算子库', '调度器', '工具链', '运行时'];
  const seList = ['C0102', 'C0105', 'C0101', 'C0103'];

  // ---------------- 需求 ----------------
  const reqSeed = [
    ['Atlas 800T A2 分布式训练吞吐优化', '迭代开发', 'P0', 'C0101', 'C0102', -5, -62, '通信库'],
    ['MindSpore 图模式下动态 Shape 算子适配', '需求分析', 'P1', 'C0104', 'C0105', 6, -18, '算子库'],
    ['混合精度训练在 910B 上的精度对齐', '需求分析', 'P0', 'C0102', 'C0102', 2, -26, '训练框架'],
    ['大模型分布式并行策略自动搜索', '需求分析', 'P2', 'C0101', 'C0105', 25, -6, '调度器'],
    ['HCCL 在 RoCE 网络下的自适应调优', '迭代开发', 'P1', 'C0106', 'C0103', -2, -48, '通信库'],
    ['训练断点续训秒级恢复能力', '版本交付', 'P1', 'C0101', 'C0102', -12, -75, '运行时'],
    ['算子融合规则库扩展（Transformer 类）', '迭代开发', 'P2', 'C0103', 'C0101', 14, -34, '算子库'],
    ['多机多卡训练故障自愈', '需求分析', 'P2', 'C0106', 'C0105', 8, -12, '调度器'],
    ['训练任务资源弹性伸缩', '版本接纳', 'P2', 'C0102', 'C0102', 20, -40, '调度器'],
    ['AOE 调优工具支持自定义算子', '迭代开发', 'P3', 'C0103', 'C0103', 0, -30, '工具链'],
    ['数据预处理流水线性能提升', '版本交付', 'P2', 'C0104', 'C0105', -20, -90, '训练框架'],
    ['模型权重在线热更新', '验收落地', 'P3', 'C0101', 'C0102', -40, -110, '运行时'],
    ['集群拓扑感知调度', '需求分析', 'P3', 'C0106', 'C0105', 40, -3, '调度器'],
    ['训练精度可视化诊断', '需求分析', 'P2', 'C0105', 'C0105', 12, -15, '工具链'],
    ['FP8 训练支持预研', '需求分析', 'P1', 'C0101', 'C0102', 55, -8, '训练框架'],
    ['算子编译缓存共享', '迭代开发', 'P2', 'C0103', 'C0103', 5, -22, '工具链'],
    ['大规模 Embedding 表分片方案', '需求分析', 'P1', 'C0102', 'C0101', 18, -28, '训练框架'],
    ['训练任务优先级抢占', '版本接纳', 'P2', 'C0106', 'C0105', 30, -44, '调度器'],
    ['昇腾与 GPU 算子语义对齐', '验收落地', 'P1', 'C0104', 'C0103', -35, -95, '算子库'],
    ['训练日志智能归因', '需求分析', 'P3', 'C0105', 'C0105', 60, -4, '工具链'],
    ['显存碎片整理机制', '版本交付', 'P2', 'C0101', 'C0102', -8, -66, '运行时'],
    ['PyTorch 适配层算子覆盖率提升', '迭代开发', 'P1', 'C0103', 'C0101', 9, -38, '算子库'],
  ];

  const reqIds = [];
  reqSeed.forEach(([title, status, priority, ownerEmp, seEmp, planOff, createdOff, comp], idx) => {
    const id = uid();
    reqIds.push({ id, title, status, ownerEmp, createdOff });
    const owner = users[ownerEmp]; const se = users[seEmp];
    const created = dayISO(createdOff, 9 + (idx % 8));
    const plan = dayISO(planOff, 18);
    const progressText = status === '验收落地' ? '需求已完成交付并验收落地，相关能力已合入 8.2 版本。' : `当前处于${status}阶段，${idx % 3 === 0 ? '已完成方案初稿评审，待补充性能验证数据。' : idx % 3 === 1 ? '正在与框架侧联调，关键路径已识别。' : '按计划推进中，本周完成核心模块自验。'}`;
    db.prepare(`INSERT INTO requirements (id,project_id,title,description,status,priority,progress,se_name,se_emp_no,se_user_id,owner_name,owner_emp_no,owner_user_id,component,jdc_url,plan_date,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p1.id, title, `围绕 ${comp} 方向的 8.2 版本关键需求，需完成方案设计、开发自验与版本交付。`, status, priority, progressText,
      se.name, se.emp, se.id, owner.name, owner.emp, owner.id, comp, idx % 4 === 0 ? 'https://jdc.example.com/requirement/' + (1000 + idx) : null,
      plan, users.C0002.id, users.C0002.name, users.C0002.emp, created, dt(createdOff + 2, 15), users.C0002.name
    );
    db.prepare(`INSERT INTO requirement_progress (id,project_id,requirement_id,content,user_id,user_name,user_emp_no,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(uid(), p1.id, id, progressText, owner.id, owner.name, owner.emp, dt(createdOff + 1, 14));
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p1.id, 'requirements', id, users.C0002.id, users.C0002.name, users.C0002.emp, `创建关键需求「${title}」`, created);
    const initial = '需求分析';
    if (status !== initial) {
      const changedAt = dt(Math.min(-1, createdOff + 5), 11);
      db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
        VALUES (?,?,?,?,?,?,?,'status','status',?,?,?,?)`).run(uid(), p1.id, 'requirements', id, owner.id, owner.name, owner.emp, initial, status, `状态由「${initial}」变更为「${status}」`, changedAt);
      db.prepare('UPDATE requirements SET updated_at=? WHERE id=?').run(changedAt, id);
    }
  });

  // ---------------- 事务 ----------------
  const txnSeed = [
    ['910B 训练环境驱动升级验证', '开启', 'P0', 'C0103', 'C0101', 1, -9, '驱动'],
    ['实验室 A02 机柜网络抖动排查', '开启', 'P1', 'C0106', 'C0106', -3, -14, '通信库'],
    ['8.2.RC1 冒烟测试用例补充', '开启', 'P1', 'C0103', 'C0103', 4, -11, '测试'],
    ['训练集群 NFS 挂载性能下降处理', '挂起', 'P2', 'C0103', 'C0101', -6, -25, '运行时'],
    ['CANN 包与 MindSpore 版本配套矩阵整理', '关闭', 'P2', 'C0105', 'C0102', -15, -40, '训练框架'],
    ['客户 POC 环境部署支持', '开启', 'P0', 'C0104', 'C0104', 0, -7, '解决方案'],
    ['实验室 GPU 对比机维护', '关闭', 'P3', 'C0106', 'C0106', -20, -50, '实验室'],
    ['算子精度回归基线刷新', '开启', 'P1', 'C0103', 'C0102', 7, -13, '算子库'],
    ['性能测试脚本标准化', '挂起', 'P2', 'C0101', 'C0101', 2, -19, '测试'],
    ['镜像仓库空间清理与扩容', '关闭', 'P3', 'C0106', 'C0106', -10, -33, '基础设施'],
    ['训练任务排队策略调整', '开启', 'P2', 'C0102', 'C0102', 12, -16, '调度器'],
    ['开发环境 CI/CD 流水线迁移', '开启', 'P1', 'C0101', 'C0101', 15, -21, '工具链'],
    ['硬件故障备件更换', '关闭', 'P3', 'C0106', 'C0106', -25, -60, '实验室'],
    ['安全漏洞扫描整改', '开启', 'P2', 'C0107', 'C0107', 5, -10, '安全'],
  ];

  txnSeed.forEach(([title, status, priority, labEmp, siteEmp, planOff, createdOff, comp], idx) => {
    const id = uid();
    const lab = users[labEmp]; const site = users[siteEmp];
    const created = dayISO(createdOff, 10 + (idx % 6));
    const progressText = `已完成${idx % 2 === 0 ? '环境检查与复现' : '初步定位与方案确认'}，${idx % 3 === 0 ? '待硬件侧配合进一步验证。' : '当前按计划推进。'}`;
    db.prepare(`INSERT INTO transactions (id,project_id,title,detail,progress,priority,lab_owner_name,lab_owner_emp_no,lab_owner_user_id,site_tracker_name,site_tracker_emp_no,site_tracker_user_id,submitter_id,submitter_name,submitter_emp_no,component,plan_date,status,conclusion,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p1.id, title, '实验室与现网协同事项，需在规定时间内完成闭环并沉淀结论。', progressText, priority,
      lab.name, lab.emp, lab.id, site.name, site.emp, site.id, users.C0002.id, users.C0002.name, users.C0002.emp,
      comp, dayISO(planOff, 18), status,
      status === '关闭' ? '事项已完成处理，结论已归档至项目知识库。' : null,
      created, dt(createdOff + 3, 16), users.C0002.name
    );
    db.prepare(`INSERT INTO transaction_progress (id,project_id,transaction_id,content,user_id,user_name,user_emp_no,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(uid(), p1.id, id, progressText, lab.id, lab.name, lab.emp, dt(createdOff + 2, 15));
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p1.id, 'transactions', id, users.C0002.id, users.C0002.name, users.C0002.emp, `创建事务「${title}」`, created);
    if (status !== '开启') {
      const changedAt = dt(Math.min(-1, createdOff + 8), 17);
      db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
        VALUES (?,?,?,?,?,?,?,'status','status','开启',?,?,?)`).run(uid(), p1.id, 'transactions', id, lab.id, lab.name, lab.emp, status, `状态由「开启」变更为「${status}」`, changedAt);
      db.prepare('UPDATE transactions SET updated_at=? WHERE id=?').run(changedAt, id);
    }
  });

  // ---------------- 问题 ----------------
  const issueSeed = [
    ['field', '某国有银行', '训练任务偶发 HCCL 超时', '开启', '高', 'C0101', '通信库', -4, -25, '某国有银行', 'Atlas 800T A2', '8.1.RC3'],
    ['field', '某运营商', '推理精度与 GPU 对齐偏差 0.8%', '开启', '高', 'C0102', '算子库', -2, -18, '某运营商', 'Atlas 300I Duo', '8.2.RC1'],
    ['field', '某互联网客户', '多卡训练 30 分钟后 hang 死', '挂起', '高', 'C0106', '通信库', -9, -32, '某互联网客户', 'Atlas 900 PoD', '8.1.RC2'],
    ['field', '某制造企业', 'ONNX 模型转换失败', '关闭', '中', 'C0104', '工具链', -22, -45, '某制造企业', 'Atlas 300V', '8.0.3'],
    ['field', '某银行', '驱动安装后设备不可见', '关闭', '中', 'C0103', '驱动', -30, -55, '某银行', 'Atlas 800 训练服务器', '8.1.RC1'],
    ['field', '某运营商', '客户侧吞吐低于预期 30%', '开启', '中', 'C0101', '调度器', 5, -12, '某运营商', 'Atlas 800T A2', '8.2.RC1'],
    ['field', '某视频平台', '训练任务频繁 OOM', '开启', '中', 'C0102', '运行时', 8, -8, '某视频平台', 'Atlas 800T A2', '8.2.RC1'],
    ['field', '某制造企业', '升级后自定义算子不兼容', '挂起', '低', 'C0103', '算子库', -12, -28, '某制造企业', 'Atlas 300I Pro', '8.2.RC1'],
    ['lab', '—', '实验室 A03 节点 GPU 掉卡', '开启', '高', 'C0106', '硬件', -1, -6, '—', 'Atlas 800 训练服务器', '—'],
    ['lab', '—', '训练任务随机 coredump', '开启', '高', 'C0101', '运行时', -6, -20, '—', 'Atlas 800T A2', '8.2.RC1'],
    ['lab', '—', '算子 UT 大量失败', '开启', '中', 'C0103', '算子库', 3, -9, '—', 'Atlas 300I Duo', '8.2.RC1'],
    ['lab', '—', '72 小时长稳测试性能衰减', '挂起', '中', 'C0102', '训练框架', -5, -24, '—', 'Atlas 900 PoD', '8.1.RC3'],
    ['lab', '—', '实验室交换机端口闪断', '关闭', '低', 'C0106', '基础设施', -18, -38, '—', '—', '—'],
    ['lab', '—', '镜像构建失败率升高', '关闭', '低', 'C0105', '工具链', -26, -50, '—', '—', '—'],
  ];

  issueSeed.forEach(([category, customer, title, status, risk, ownerEmp, comp, planOff, createdOff, customerFull, device, version], idx) => {
    const id = uid();
    const owner = users[ownerEmp];
    const created = dayISO(createdOff, 8 + (idx % 9));
    const plan = dayISO(planOff, 18);
    const occurred = dayISO(createdOff - 1, 10);
    const closed = status === '关闭';
    db.prepare(`INSERT INTO issues (id,project_id,category,customer,occurred_date,device_type,version,title,description,dts_no,issue_url,status,component,owner_name,owner_emp_no,owner_user_id,risk,plan_date,actual_date,root_cause,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p1.id, category, customerFull && customerFull !== '—' ? customerFull : null, occurred, device !== '—' ? device : null, version !== '—' ? version : null,
      title, `${category === 'lab' ? '实验室环境' : '客户现场'}问题，已收集日志与复现环境信息，按风险等级推进定位。`,
      category === 'field' ? `DTS-2026-${1000 + idx}` : null,
      category === 'field' ? `https://dts.example.com/issue/${2000 + idx}` : null,
      status, comp, owner.name, owner.emp, owner.id, risk, plan,
      closed ? dt(Math.min(-1, planOff + 1), 15) : null,
      closed ? (idx % 2 === 0 ? '版本配套关系不一致导致，已通过升级配套包解决。' : '算子边界条件处理缺失，已修复并合入补丁版本。') : null,
      users.C0104.id, users.C0104.name, users.C0104.emp, created, closed ? dt(planOff + 1, 15) : dt(createdOff + 2, 15), users.C0104.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p1.id, 'issues', id, users.C0104.id, users.C0104.name, users.C0104.emp, `登记${category === 'lab' ? '实验室' : '现场'}问题「${title}」`, created);
    if (status !== '开启') {
      const changedAt = dt(Math.min(-1, createdOff + 6), 16);
      db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
        VALUES (?,?,?,?,?,?,?,'status','status','开启',?,?,?)`).run(uid(), p1.id, 'issues', id, owner.id, owner.name, owner.emp, status, `状态由「开启」变更为「${status}」`, changedAt);
    }
  });

  // ---------------- 回溯改进 ----------------
  const impSeed = [
    ['版本交付前回归测试覆盖率不足', '流程改进', 'C0107', 6, -30, '版本交付'],
    ['现场问题响应 SLA 超标', '服务改进', 'C0104', -3, -45, '客户服务'],
    ['需求变更评审流程缺失', '流程改进', 'C0002', 12, -20, '研发流程'],
    ['实验室资源预约冲突', '资源管理', 'C0106', 4, -25, '实验室管理'],
    ['知识库文档更新滞后', '知识管理', 'C0105', -8, -50, '知识管理'],
    ['客户环境信息收集不完整', '服务改进', 'C0104', 9, -15, '客户服务'],
    ['培训计划执行率偏低', '能力建设', 'C0105', 20, -10, '团队建设'],
    ['版本分支管理混乱', '流程改进', 'C0101', -15, -60, '研发流程'],
  ];

  impSeed.forEach(([title, category, ownerEmp, planOff, createdOff, comp], idx) => {
    const id = uid();
    const owner = users[ownerEmp];
    const created = dayISO(createdOff, 14);
    const status = planOff < -10 ? '关闭' : planOff < 0 ? '开启' : idx % 3 === 0 ? '挂起' : '开启';
    db.prepare(`INSERT INTO improvements (id,project_id,customer,category,occurred_at,title,description,expected_goal,miss_reason,improvement_plan,owner_name,owner_emp_no,owner_user_id,plan_date,status,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p1.id, idx % 3 === 0 ? '某运营商' : null, category, dayISO(createdOff - 3, 10), title,
      `针对${comp}方向暴露的问题开展回溯，识别流程与执行层面的改进点。`,
      '建立标准化检查清单，将问题复发率降低 50% 以上。',
      status === '关闭' ? null : '执行过程中资源投入不足，部分动作延期。',
      '1. 完善流程规范并纳入版本检查项；2. 每月复盘执行情况；3. 建立度量指标跟踪效果。',
      owner.name, owner.emp, owner.id, dayISO(planOff, 18), status,
      users.C0002.id, users.C0002.name, users.C0002.emp, created, dt(createdOff + 4, 15), users.C0002.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p1.id, 'improvements', id, users.C0002.id, users.C0002.name, users.C0002.emp, `登记回溯改进「${title}」`, created);
    if (status !== '开启') {
      const changedAt = dt(Math.min(-1, createdOff + 10), 15);
      db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
        VALUES (?,?,?,?,?,?,?,'status','status','开启',?,?,?)`).run(uid(), p1.id, 'improvements', id, owner.id, owner.name, owner.emp, status, `状态由「开启」变更为「${status}」`, changedAt);
    }
  });

  // ---------------- 培训 ----------------
  const trnSeed = [
    ['CANN 8.2 新特性介绍', 'C0102', -25, '完成', 1],
    ['昇腾算子开发入门', 'C0103', -12, '完成', 1],
    ['训练性能调优实战', 'C0101', -4, '完成', 1],
    ['HCCL 通信库原理与排障', 'C0106', 2, '待开始', 0],
    ['问题根因分析方法论', 'C0107', 6, '待开始', 0],
    ['版本发布流程与规范', 'C0105', 12, '待开始', 0],
  ];
  trnSeed.forEach(([title, trainerEmp, timeOff, status, done], idx) => {
    const id = uid();
    const trainer = users[trainerEmp];
    const created = dayISO(timeOff - 10, 11);
    db.prepare(`INSERT INTO trainings (id,project_id,title,trainer_name,trainer_emp_no,trainer_user_id,train_time,status,material_url,video_url,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p1.id, title, trainer.name, trainer.emp, trainer.id, dayISO(timeOff, 14), status,
      done ? `https://w3.example.com/training/material/${3000 + idx}` : null,
      done ? `https://w3.example.com/training/video/${4000 + idx}` : null,
      users.C0105.id, users.C0105.name, users.C0105.emp, created, dayISO(timeOff, 16), users.C0105.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p1.id, 'trainings', id, users.C0105.id, users.C0105.name, users.C0105.emp, `创建培训「${title}」`, created);
  });

  // ---------------- 项目二数据 ----------------
  const p2Req = [
    ['金融行业推理算子精度对齐', '迭代开发', 'P0', 'C0102', 'C0102', -4, -35, '算子库'],
    ['动态 Shape 推理性能优化', '需求分析', 'P1', 'C0104', 'C0102', 10, -20, '运行时'],
    ['模型转换工具 ONNX 算子补齐', '需求分析', 'P2', 'C0103', 'C0103', 3, -28, '工具链'],
    ['推理服务多实例显存隔离', '需求分析', 'P1', 'C0102', 'C0101', 35, -7, '运行时'],
    ['运营商行业模型适配', '版本交付', 'P2', 'C0106', 'C0104', -6, -60, '训练框架'],
    ['推理精度在线比对能力', '验收落地', 'P3', 'C0103', 'C0102', -30, -80, '工具链'],
  ];
  p2Req.forEach(([title, status, priority, ownerEmp, seEmp, planOff, createdOff, comp], idx) => {
    const id = uid();
    const owner = users[ownerEmp]; const se = users[seEmp];
    const created = dayISO(createdOff, 10);
    db.prepare(`INSERT INTO requirements (id,project_id,title,description,status,priority,progress,se_name,se_emp_no,se_user_id,owner_name,owner_emp_no,owner_user_id,component,jdc_url,plan_date,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p2.id, title, '推理引擎行业适配关键需求，需满足客户精度与性能验收标准。', status, priority,
      `当前处于${status}阶段，已与客户完成需求对齐。`, se.name, se.emp, se.id, owner.name, owner.emp, owner.id, comp, null,
      dayISO(planOff, 18), users.C0102.id, users.C0102.name, users.C0102.emp, created, dt(createdOff + 2, 15), users.C0102.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p2.id, 'requirements', id, users.C0102.id, users.C0102.name, users.C0102.emp, `创建关键需求「${title}」`, created);
  });
  const p2Txn = [
    ['金融客户 POC 环境联调', '开启', 'P0', 'C0104', 'C0104', -1, -8],
    ['推理镜像打包流水线搭建', '开启', 'P1', 'C0103', 'C0103', 6, -15],
    ['客户模型清单梳理', '关闭', 'P2', 'C0106', 'C0104', -12, -30],
    ['推理性能基线测试', '挂起', 'P2', 'C0103', 'C0102', -5, -20],
  ];
  p2Txn.forEach(([title, status, priority, labEmp, siteEmp, planOff, createdOff], idx) => {
    const id = uid(); const lab = users[labEmp]; const site = users[siteEmp];
    const created = dayISO(createdOff, 11);
    db.prepare(`INSERT INTO transactions (id,project_id,title,detail,progress,priority,lab_owner_name,lab_owner_emp_no,lab_owner_user_id,site_tracker_name,site_tracker_emp_no,site_tracker_user_id,submitter_id,submitter_name,submitter_emp_no,component,plan_date,status,conclusion,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p2.id, title, '行业适配项目事务，按客户里程碑推进。', '已完成阶段性检查，按计划推进。', priority,
      lab.name, lab.emp, lab.id, site.name, site.emp, site.id, users.C0102.id, users.C0102.name, users.C0102.emp,
      '解决方案', dayISO(planOff, 18), status, null, created, dt(createdOff + 2, 15), users.C0102.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p2.id, 'transactions', id, users.C0102.id, users.C0102.name, users.C0102.emp, `创建事务「${title}」`, created);
  });
  const p2Issues = [
    ['field', '某证券公司', '推理结果偶发不一致', '开启', '高', 'C0102', -3, -15],
    ['field', '某运营商', '动态 Shape 场景性能不达标', '开启', '中', 'C0104', 7, -9],
    ['lab', '—', '推理卡温度告警', '关闭', '低', 'C0103', -18, -35],
    ['lab', '—', '测试镜像依赖冲突', '开启', '低', 'C0106', 4, -6],
    ['field', '某制造企业', '模型转换后精度下降', '挂起', '中', 'C0103', -7, -22],
  ];
  p2Issues.forEach(([category, customer, title, status, risk, ownerEmp, planOff, createdOff], idx) => {
    const id = uid(); const owner = users[ownerEmp];
    const created = dayISO(createdOff, 9);
    db.prepare(`INSERT INTO issues (id,project_id,category,customer,occurred_date,device_type,version,title,description,dts_no,issue_url,status,component,owner_name,owner_emp_no,owner_user_id,risk,plan_date,actual_date,root_cause,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p2.id, category, customer === '—' ? null : customer, dayISO(createdOff - 1, 10), 'Atlas 300I Duo', '8.2.RC1',
      title, '推理适配过程中发现的问题，已收集模型与日志。', category === 'field' ? `DTS-2026-${2100 + idx}` : null, null,
      status, '算子库', owner.name, owner.emp, owner.id, risk, dayISO(planOff, 18),
      status === '关闭' ? dayISO(planOff + 1, 15) : null, status === '关闭' ? '环境温度超过阈值，已调整机房制冷策略。' : null,
      users.C0102.id, users.C0102.name, users.C0102.emp, created, dt(createdOff + 2, 15), users.C0102.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p2.id, 'issues', id, users.C0102.id, users.C0102.name, users.C0102.emp, `登记问题「${title}」`, created);
  });
  const p2Imp = [
    ['行业适配验收标准不统一', '流程改进', 'C0104', 8, -20],
    ['客户模型信息收集模板缺失', '服务改进', 'C0102', -4, -40],
    ['测试环境准备周期过长', '效率改进', 'C0103', 15, -12],
  ];
  p2Imp.forEach(([title, category, ownerEmp, planOff, createdOff]) => {
    const id = uid(); const owner = users[ownerEmp];
    const created = dayISO(createdOff, 14);
    db.prepare(`INSERT INTO improvements (id,project_id,customer,category,occurred_at,title,description,expected_goal,miss_reason,improvement_plan,owner_name,owner_emp_no,owner_user_id,plan_date,status,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p2.id, null, category, dayISO(createdOff - 5, 10), title, '针对行业适配项目复盘识别改进项。',
      '形成标准模板并在下个项目复用。', null, '输出模板并组织一次内部宣讲。',
      owner.name, owner.emp, owner.id, dayISO(planOff, 18), '开启',
      users.C0102.id, users.C0102.name, users.C0102.emp, created, dt(createdOff + 3, 15), users.C0102.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p2.id, 'improvements', id, users.C0102.id, users.C0102.name, users.C0102.emp, `登记回溯改进「${title}」`, created);
  });
  const p2Trn = [
    ['行业模型适配方法分享', 'C0104', -6, '完成'],
    ['推理性能调优工具使用', 'C0102', 9, '待开始'],
  ];
  p2Trn.forEach(([title, trainerEmp, timeOff, status], idx) => {
    const id = uid(); const trainer = users[trainerEmp];
    db.prepare(`INSERT INTO trainings (id,project_id,title,trainer_name,trainer_emp_no,trainer_user_id,train_time,status,material_url,video_url,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p2.id, title, trainer.name, trainer.emp, trainer.id, dayISO(timeOff, 14), status,
      status === '完成' ? 'https://w3.example.com/training/material/5101' : null,
      status === '完成' ? 'https://w3.example.com/training/video/5101' : null,
      users.C0102.id, users.C0102.name, users.C0102.emp, dayISO(timeOff - 8, 11), dayISO(timeOff, 16), users.C0102.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p2.id, 'trainings', id, users.C0102.id, users.C0102.name, users.C0102.emp, `创建培训「${title}」`, dayISO(timeOff - 8, 11));
  });

  // ---------------- 项目三（归档） ----------------
  const p3Req = [['7.0 版本算子兼容性补丁', '验收落地', 'P2', 'C0106', 'C0107', -20, -120], ['历史版本 CVE 漏洞修复', '版本交付', 'P1', 'C0107', 'C0106', -10, -100]];
  p3Req.forEach(([title, status, priority, ownerEmp, seEmp, planOff, createdOff]) => {
    const id = uid(); const owner = users[ownerEmp]; const se = users[seEmp];
    db.prepare(`INSERT INTO requirements (id,project_id,title,description,status,priority,progress,se_name,se_emp_no,se_user_id,owner_name,owner_emp_no,owner_user_id,component,jdc_url,plan_date,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, p3.id, title, '历史版本维护需求，已完成交付并关闭。', status, priority, '已完成维护并关闭。',
      se.name, se.emp, se.id, owner.name, owner.emp, owner.id, '算子库', null, dayISO(planOff, 18),
      users.C0106.id, users.C0106.name, users.C0106.emp, dayISO(createdOff, 10), dayISO(planOff, 15), users.C0106.name
    );
    db.prepare(`INSERT INTO business_histories (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
      VALUES (?,?,?,?,?,?,?,'create',NULL,NULL,NULL,?,?)`).run(uid(), p3.id, 'requirements', id, users.C0106.id, users.C0106.name, users.C0106.emp, `创建需求「${title}」`, dayISO(createdOff, 10));
  });

  // ---------------- 通知、审计、预警 ----------------
  const notifySeed = [
    ['C0002', p1.id, 'assign', '新任务分配：HCCL 在 RoCE 网络下的自适应调优', '您被指定为需求「HCCL 在 RoCE 网络下的自适应调优」的当前责任人，计划交付时间临近，请关注进展。', 'requirements', reqIds[4]?.id, 0],
    ['C0002', p1.id, 'status_change', '状态变更：混合精度训练在 910B 上的精度对齐', '王宇 将需求状态从「需求分析」变更为「版本接纳」。', 'requirements', reqIds[2]?.id, 0],
    ['C0002', p1.id, 'issue_new', '新增高风险问题：训练任务偶发 HCCL 超时', '刘洋 登记了现场问题「训练任务偶发 HCCL 超时」，风险等级为高，请及时跟进。', 'issues', null, 0],
    ['C0002', p1.id, 'training', '培训安排：HCCL 通信库原理与排障', '培训「HCCL 通信库原理与排障」计划于近期开展，请准时参加。', 'trainings', null, 1],
    ['C0001', p1.id, 'member', '项目成员变更', '孙倩 已被添加为项目「CANN 训练加速组件 8.2 版本研发」成员。', null, null, 0],
    ['C0101', p1.id, 'assign', '新任务分配：Atlas 800T A2 分布式训练吞吐优化', '您被指定为需求「Atlas 800T A2 分布式训练吞吐优化」的当前责任人。', 'requirements', reqIds[0]?.id, 1],
    ['C0101', p1.id, 'status_change', '状态变更：训练断点续训秒级恢复能力', '需求「训练断点续训秒级恢复能力」状态已更新为「版本交付」。', 'requirements', null, 0],
  ];
  for (const [emp, pid, type, title, content, module, recordId, read] of notifySeed) {
    const u = users[emp];
    if (!u) continue;
    db.prepare(`INSERT INTO notifications (id,user_id,project_id,type,title,content,module,record_id,is_read,read_at,dedupe_key,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid(), u.id, pid, type, title, content, module, recordId || null, read,
      read ? dayISO(-1, 9) : null, `seed:${uid()}`, dayISO(-1 - (read ? 1 : 0), 9));
  }
  for (const u of [users.C0002, users.C0101, users.C0001]) {
    db.prepare(`INSERT INTO audit_logs (id,user_id,user_name,user_emp_no,action,project_id,module,record_id,description,before_data,after_data,result,ip,created_at)
      VALUES (?,?,?,?,'login',?,NULL,NULL,'用户登录',NULL,NULL,'success','127.0.0.1',?)`)
      .run(uid(), u.id, u.name, u.emp, p1.id, dayISO(-1, 9));
  }
  db.prepare(`INSERT INTO audit_logs (id,user_id,user_name,user_emp_no,action,project_id,module,record_id,description,before_data,after_data,result,ip,created_at)
    VALUES (?,?,?,?,'project_create',?, 'projects', ?, '创建项目「CANN 训练加速组件 8.2 版本研发」', NULL, NULL, 'success','127.0.0.1',?)`)
    .run(uid(), users.C0001.id, users.C0001.name, users.C0001.emp, p1.id, p1.id, dayISO(-140, 9));

  // 触发一次预警扫描（幂等）
  for (const p of [p1, p2]) scanProjectAlerts(p.id, { includeAdmins: true });

  // 生成上周周报
  const nowBj = new Date(Date.now() + 8 * 3600 * 1000);
  const monday = new Date(nowBj);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const lastMonday = new Date(monday.getTime() - 7 * 86400000);
  const lastSunday = new Date(monday.getTime() - 86400000);
  const start = lastMonday.toISOString().slice(0, 10);
  const end = lastSunday.toISOString().slice(0, 10);
  const report = buildWeeklyReport(p1.id, start, end, {
    summary: '本周 8.2 版本整体按计划推进，训练吞吐优化与断点续训能力已完成交付；HCCL 自适应调优进入联调阶段，需关注 RoCE 网络环境差异带来的风险。',
    risks: '实验室 A02 机柜网络抖动尚未闭环，可能影响下周多机性能验证；金融客户推理精度问题优先级高，需通信与算子团队协同。',
    next: '完成 8.2.RC1 冒烟测试并启动回归；推进 HCCL 自适应调优方案评审；补齐现场高风险问题的根因定位。',
  });
  db.prepare(`INSERT INTO weekly_reports (id,project_id,period_start,period_end,generated_by,generated_by_name,generated_at,version,summary,risks,next_focus,stats_json)
    VALUES (?,?,?,?,?,?,?,1,?,?,?,?)`).run(uid(), p1.id, start, end, users.C0002.id, users.C0002.name, dayISO(-1, 18),
    report.manual.summary, report.manual.risks, report.manual.next, JSON.stringify(report));

  console.log('初始化完成。演示账号（密码均为 Cann@2024）：');
  console.log('  超级管理员   admin    张启明 C0001  可见全部项目');
  console.log('  管理员       lihan    李涵   C0002  可见全部项目');
  console.log('  项目管理员   sunqian  孙倩   C0105  仅可见 CANN-TRAIN');
  console.log('  普通用户     wangyu   王宇   C0101  仅可见本人相关记录');
  console.log('  待加入用户   zhengnan 郑楠   C0108  未加入项目，可演示项目申请');
}

seed();
