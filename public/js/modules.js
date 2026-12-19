(function () {
  const App = (window.App = window.App || {});

  const REQ_STATUS = ['需求澄清', '方案分析', '待提交JDC', '待RAT评审', 'RAT已接纳', '开发中', '已交付', '关闭'];
  const SIMPLE_STATUS = ['开启', '挂起', '关闭'];
  const TRN_STATUS = ['待开始', '完成'];

  const MODULES = {
    requirements: {
      key: 'requirements', label: '关键需求', tabs: true, one: '需求', icon: 'req', path: '/requirements',
      desc: '管理版本关键需求的澄清、评审、开发与交付全流程',
      dateLabel: '计划交付时间', dateKey: 'plan_date',
      statuses: REQ_STATUS,
      kanban: REQ_STATUS,
      searchPlaceholder: '搜索需求概述、责任人、SE、组件、提交人或进展内容',
      columns: ['title', 'status', 'priority', 'owner', 'component', 'plan', 'actual', 'version', 'created', 'actions'],
      sortOptions: [
        { key: 'updated_at', label: '最后更新' }, { key: 'priority', label: '优先级' },
        { key: 'plan_date', label: '计划交付时间' }, { key: 'actual_date', label: '实际交付时间' },
        { key: 'created_at', label: '提出时间' },
      ],
      filters: [
        { key: 'status', label: '状态', options: REQ_STATUS },
        { key: 'priority', label: '优先级', options: ['P0', 'P1', 'P2', 'P3'] },
        { key: 'component', label: '责任组件', options: 'components' },
        { key: 'owner_emp_no', label: '当前责任人', options: 'owners' },
        { key: 'se_emp_no', label: '需求分析SE', options: 'owners' },
      ],
      advanced: [{ key: 'created', label: '提出时间' }, { key: 'plan', label: '计划交付' }],
      hasProgress: true,
      lockedFields: ['owner', 'component'],
      defaultNote: '按最近提交时间倒序，支持表格与看板视图 · 普通用户不可修改当前责任人与责任组件',
      fields: [
        { key: 'title', label: '需求概述', type: 'text', required: true, max: 64, group: '基本信息', full: true },
        { key: 'status', label: '状态', type: 'select', required: true, options: REQ_STATUS, group: '基本信息' },
        { key: 'priority', label: '优先级', type: 'select', required: true, options: ['P0', 'P1', 'P2', 'P3'], group: '基本信息' },
        { key: 'description', label: '详细描述', type: 'textarea', max: 256, group: '基本信息', full: true },
        { key: 'component', label: '责任组件', type: 'text', max: 64, group: '基本信息' },
        { key: 'jdc_url', label: 'JDC 链接', type: 'url', group: '基本信息', placeholder: 'https://…' },
        { key: 'landing_version', label: '落地版本', type: 'text', max: 256, group: '基本信息', full: true, placeholder: '如：CANN 8.0.RC1' },
        { key: 'owner', label: '当前责任人', type: 'person', required: true, group: '人员信息', prefix: 'owner' },
        { key: 'se', label: '需求分析SE', type: 'person', required: true, group: '人员信息', prefix: 'se' },
        { key: 'plan_date', label: '计划交付时间', type: 'datetime', required: true, group: '时间信息' },
        { key: 'actual_date', label: '实际交付时间', type: 'datetime', group: '时间信息' },
        { key: 'progress', label: '当前进展', type: 'textarea', required: true, max: 512, group: '进展记录', full: true, createOnly: true },
      ],
      detail: [
        { title: '基础信息', fields: [
          { key: 'title', label: '需求概述', full: true }, { key: 'description', label: '详细描述', full: true },
          { key: 'component', label: '责任组件' }, { key: 'jdc_url', label: 'JDC 链接', type: 'link' },
          { key: 'landing_version', label: '落地版本', full: true },
        ] },
        { title: '业务信息', fields: [
          { key: 'status', label: '状态', type: 'status' }, { key: 'priority', label: '优先级', type: 'priority' },
        ] },
        { title: '人员信息', fields: [
          { key: 'owner', label: '当前责任人', type: 'person' }, { key: 'se', label: '需求分析SE', type: 'person' },
          { key: 'submitter_name', label: '提交人', type: 'person' },
        ] },
        { title: '时间信息', fields: [
          { key: 'plan_date', label: '计划交付时间', type: 'datetime' }, { key: 'actual_date', label: '实际交付时间', type: 'datetime' },
          { key: 'created_at', label: '提出时间', type: 'datetime' },
          { key: 'updated_at', label: '最后修改时间', type: 'datetime' },
        ] },
      ],
      progressTitle: '进展历史',
    },
    transactions: {
      key: 'transactions', label: '事务跟踪', tabs: true, one: '事务', icon: 'task', path: '/transactions',
      desc: '跟踪实验室与现场协同事务的处理进展与结论归档',
      dateLabel: '计划完成时间', dateKey: 'plan_date',
      statuses: SIMPLE_STATUS, kanban: SIMPLE_STATUS,
      searchPlaceholder: '搜索事项概述、详情、进展、实验室责任人、现场跟踪人或组件',
      columns: ['title', 'status', 'priority', 'lab', 'site', 'component', 'plan', 'created', 'actions'],
      sortOptions: [
        { key: 'updated_at', label: '最后更新' }, { key: 'priority', label: '优先级' },
        { key: 'plan_date', label: '计划完成时间' }, { key: 'created_at', label: '提出时间' },
      ],
      filters: [
        { key: 'status', label: '状态', options: SIMPLE_STATUS },
        { key: 'priority', label: '优先级', options: ['P0', 'P1', 'P2', 'P3'] },
        { key: 'component', label: '责任组件', options: 'components' },
        { key: 'lab_owner_emp_no', label: '实验室责任人', options: 'owners' },
      ],
      advanced: [{ key: 'created', label: '提出时间' }, { key: 'plan', label: '计划完成' }],
      hasProgress: true,
      fields: [
        { key: 'title', label: '事项概述', type: 'text', required: true, max: 64, group: '基本信息', full: true },
        { key: 'status', label: '状态', type: 'select', required: true, options: SIMPLE_STATUS, group: '基本信息' },
        { key: 'priority', label: '优先级', type: 'select', required: true, options: ['P0', 'P1', 'P2', 'P3'], group: '基本信息' },
        { key: 'detail', label: '详情', type: 'textarea', max: 256, group: '基本信息', full: true },
        { key: 'component', label: '责任组件', type: 'text', max: 64, group: '基本信息' },
        { key: 'plan_date', label: '计划完成时间', type: 'datetime', required: true, group: '基本信息' },
        { key: 'lab_owner', label: '实验室责任人', type: 'person', group: '人员信息', prefix: 'lab_owner', hint: '与现场跟踪人至少填写一项' },
        { key: 'site_tracker', label: '现场跟踪人', type: 'person', group: '人员信息', prefix: 'site_tracker' },
        { key: 'progress', label: '当前进展', type: 'textarea', required: true, max: 512, group: '进展记录', full: true, createOnly: true },
        { key: 'conclusion', label: '结论归档', type: 'textarea', max: 256, group: '结论', full: true },
      ],
      detail: [
        { title: '基础信息', fields: [
          { key: 'title', label: '事项概述', full: true }, { key: 'detail', label: '详情', full: true },
          { key: 'component', label: '责任组件' }, { key: 'conclusion', label: '结论归档', full: true },
        ] },
        { title: '业务信息', fields: [
          { key: 'status', label: '状态', type: 'status' }, { key: 'priority', label: '优先级', type: 'priority' },
        ] },
        { title: '人员信息', fields: [
          { key: 'lab_owner', label: '实验室责任人', type: 'person' }, { key: 'site_tracker', label: '现场跟踪人', type: 'person' },
          { key: 'submitter_name', label: '提交人', type: 'person' },
        ] },
        { title: '时间信息', fields: [
          { key: 'plan_date', label: '计划完成时间', type: 'datetime' }, { key: 'created_at', label: '提出时间', type: 'datetime' },
          { key: 'updated_at', label: '最后修改时间', type: 'datetime' },
        ] },
      ],
      progressTitle: '进展历史',
    },
    issues: {
      key: 'issues', label: '问题列表', tabs: true, one: '问题', icon: 'issue', path: '/issues',
      desc: '现场与实验室问题的登记、定级、跟踪与闭环',
      dateLabel: '计划解决时间', dateKey: 'plan_date',
      statuses: SIMPLE_STATUS, kanban: SIMPLE_STATUS,
      searchPlaceholder: '搜索客户、问题概述、描述、DTS 单号、责任人、版本或组件',
      columns: ['title', 'dts_no', 'status', 'risk', 'owner', 'component', 'plan', 'actions'],
      sortOptions: [
        { key: 'updated_at', label: '最后更新' }, { key: 'risk', label: '风险等级' },
        { key: 'plan_date', label: '计划解决时间' }, { key: 'occurred_date', label: '问题发生日期' },
        { key: 'created_at', label: '提交时间' },
      ],
      filters: [
        { key: 'status', label: '状态', options: SIMPLE_STATUS },
        { key: 'risk', label: '风险等级', options: ['高', '中', '低'] },
        { key: 'component', label: '责任组件', options: 'components' },
        { key: 'owner_emp_no', label: '责任人', options: 'owners' },
      ],
      advanced: [{ key: 'occurred', label: '发生日期' }, { key: 'plan', label: '计划解决' }],
      hasProgress: false,
      fields: [
        { key: 'title', label: '问题概述', type: 'text', required: true, max: 64, group: '基本信息', full: true },
        { key: 'data_type', label: '数据类型', type: 'tab', group: '基本信息', hint: '决定这条问题出现在哪个 Tab 下' },
        { key: 'customer', label: '客户', type: 'text', max: 64, group: '基本信息' },
        { key: 'occurred_date', label: '问题发生日期', type: 'date', required: true, group: '基本信息' },
        { key: 'device_type', label: '设备类型', type: 'text', max: 64, group: '基本信息' },
        { key: 'version', label: '版本', type: 'text', max: 64, group: '基本信息' },
        { key: 'description', label: '问题描述', type: 'textarea', max: 256, group: '基本信息', full: true },
        { key: 'status', label: '状态', type: 'select', required: true, options: SIMPLE_STATUS, group: '业务信息' },
        { key: 'risk', label: '风险等级', type: 'select', required: true, options: ['高', '中', '低'], group: '业务信息' },
        { key: 'component', label: '责任组件', type: 'text', max: 64, group: '业务信息' },
        { key: 'dts_no', label: 'DTS 单号', type: 'text', max: 64, group: '业务信息' },
        { key: 'issue_url', label: 'Issue 链接', type: 'url', group: '业务信息' },
        { key: 'owner', label: '责任人', type: 'person', required: true, group: '人员信息', prefix: 'owner' },
        { key: 'plan_date', label: '计划解决时间', type: 'datetime', group: '时间信息' },
        { key: 'actual_date', label: '实际解决时间', type: 'datetime', group: '时间信息' },
        { key: 'root_cause', label: '问题根因', type: 'textarea', max: 512, group: '闭环信息', full: true },
      ],
      detail: [
        { title: '基础信息', fields: [
          { key: 'title', label: '问题概述', full: true }, { key: 'data_type', label: '数据类型', type: 'category' },
          { key: 'customer', label: '客户' }, { key: 'occurred_date', label: '问题发生日期', type: 'date' },
          { key: 'device_type', label: '设备类型' }, { key: 'version', label: '版本' },
          { key: 'description', label: '问题描述', full: true },
        ] },
        { title: '业务信息', fields: [
          { key: 'status', label: '状态', type: 'status' }, { key: 'risk', label: '风险等级', type: 'risk' },
          { key: 'component', label: '责任组件' }, { key: 'dts_no', label: 'DTS 单号' },
          { key: 'issue_url', label: 'Issue 链接', type: 'link' }, { key: 'root_cause', label: '问题根因', full: true },
        ] },
        { title: '人员信息', fields: [
          { key: 'owner', label: '责任人', type: 'person' }, { key: 'submitter_name', label: '提交人', type: 'person' },
        ] },
        { title: '时间信息', fields: [
          { key: 'plan_date', label: '计划解决时间', type: 'datetime' }, { key: 'actual_date', label: '实际解决时间', type: 'datetime' },
          { key: 'created_at', label: '提交时间', type: 'datetime' }, { key: 'updated_at', label: '最后修改时间', type: 'datetime' },
        ] },
      ],
    },
    improvements: {
      key: 'improvements', label: '回溯改进', one: '回溯改进', icon: 'improve', path: '/improvements',
      desc: '沉淀问题回溯结论，跟踪改进目标与后续计划落地',
      dateLabel: '计划完成时间', dateKey: 'plan_date',
      statuses: SIMPLE_STATUS, kanban: SIMPLE_STATUS,
      searchPlaceholder: '搜索概述、客户、类别、责任人、描述',
      columns: ['title', 'category', 'customer', 'owner', 'status', 'plan', 'actions'],
      sortOptions: [
        { key: 'updated_at', label: '最后更新' }, { key: 'plan_date', label: '计划完成时间' },
        { key: 'occurred_at', label: '回溯时间' }, { key: 'created_at', label: '提交时间' },
      ],
      filters: [
        { key: 'status', label: '状态', options: SIMPLE_STATUS },
        { key: 'category', label: '类别', options: 'components' },
        { key: 'owner_emp_no', label: '责任人', options: 'owners' },
      ],
      advanced: [{ key: 'occurred', label: '回溯时间' }, { key: 'plan', label: '计划完成' }],
      fields: [
        { key: 'title', label: '概述', type: 'text', required: true, max: 64, group: '基本信息', full: true },
        { key: 'category', label: '类别', type: 'text', required: true, max: 64, group: '基本信息', placeholder: '如：流程改进 / 服务改进' },
        { key: 'customer', label: '客户', type: 'text', max: 64, group: '基本信息' },
        { key: 'occurred_at', label: '回溯时间', type: 'date', required: true, group: '基本信息' },
        { key: 'description', label: '详细描述', type: 'textarea', max: 512, group: '基本信息', full: true },
        { key: 'status', label: '状态', type: 'select', required: true, options: SIMPLE_STATUS, group: '业务信息' },
        { key: 'plan_date', label: '计划完成时间', type: 'datetime', required: true, group: '业务信息' },
        { key: 'owner', label: '责任人', type: 'person', required: true, group: '人员信息', prefix: 'owner' },
        { key: 'expected_goal', label: '预期达成目标', type: 'textarea', max: 512, group: '改进内容', full: true },
        { key: 'miss_reason', label: '未达成目标原因', type: 'textarea', max: 512, group: '改进内容', full: true },
        { key: 'improvement_plan', label: '后续改进计划', type: 'textarea', max: 512, group: '改进内容', full: true },
      ],
      detail: [
        { title: '基础信息', fields: [
          { key: 'title', label: '概述', full: true }, { key: 'category', label: '类别' }, { key: 'customer', label: '客户' },
          { key: 'occurred_at', label: '回溯时间', type: 'date' }, { key: 'description', label: '详细描述', full: true },
        ] },
        { title: '业务信息', fields: [
          { key: 'status', label: '状态', type: 'status' }, { key: 'plan_date', label: '计划完成时间', type: 'datetime' },
        ] },
        { title: '人员信息', fields: [
          { key: 'owner', label: '责任人', type: 'person' }, { key: 'submitter_name', label: '提交人', type: 'person' },
        ] },
        { title: '改进内容', fields: [
          { key: 'expected_goal', label: '预期达成目标', full: true }, { key: 'miss_reason', label: '未达成目标原因', full: true },
          { key: 'improvement_plan', label: '后续改进计划', full: true },
        ] },
        { title: '时间信息', fields: [
          { key: 'created_at', label: '提交时间', type: 'datetime' }, { key: 'updated_at', label: '最后修改时间', type: 'datetime' },
        ] },
      ],
    },
    trainings: {
      key: 'trainings', label: '培训记录', one: '培训', icon: 'train', path: '/trainings',
      desc: '记录团队培训安排、材料与录屏归档',
      dateLabel: '培训时间', dateKey: 'train_time',
      statuses: TRN_STATUS, kanban: TRN_STATUS,
      searchPlaceholder: '搜索培训主题、培训人或提交人',
      columns: ['title', 'trainer', 'train_time', 'status', 'links', 'actions'],
      sortOptions: [{ key: 'train_time', label: '培训时间' }, { key: 'created_at', label: '提交时间' }],
      filters: [
        { key: 'status', label: '状态', options: TRN_STATUS },
        { key: 'trainer_emp_no', label: '培训人', options: 'owners' },
      ],
      advanced: [{ key: 'train', label: '培训时间' }],
      fields: [
        { key: 'title', label: '培训主题', type: 'text', required: true, max: 128, group: '基本信息', full: true },
        { key: 'trainer', label: '培训人', type: 'person', required: true, group: '人员信息', prefix: 'trainer' },
        { key: 'train_time', label: '培训时间', type: 'datetime', required: true, group: '时间信息' },
        { key: 'status', label: '状态', type: 'select', required: true, options: TRN_STATUS, group: '业务信息' },
        { key: 'material_url', label: '材料归档链接', type: 'url', group: '归档链接', full: true },
        { key: 'video_url', label: '录屏归档链接', type: 'url', group: '归档链接', full: true },
      ],
      detail: [
        { title: '基础信息', fields: [
          { key: 'title', label: '培训主题', full: true }, { key: 'material_url', label: '材料归档链接', type: 'link' },
          { key: 'video_url', label: '录屏归档链接', type: 'link' },
        ] },
        { title: '业务信息', fields: [{ key: 'status', label: '状态', type: 'status' }] },
        { title: '人员信息', fields: [
          { key: 'trainer', label: '培训人', type: 'person' }, { key: 'submitter_name', label: '提交人', type: 'person' },
        ] },
        { title: '时间信息', fields: [
          { key: 'train_time', label: '培训时间', type: 'datetime' }, { key: 'created_at', label: '提交时间', type: 'datetime' },
          { key: 'updated_at', label: '最后修改时间', type: 'datetime' },
        ] },
      ],
    },
  };

  const KANBAN_COLORS = {
    需求澄清: '#94a3b8', 方案分析: '#0d9488', 待提交JDC: '#7c3aed', 待RAT评审: '#d97706', RAT已接纳: '#2563eb',
    开发中: '#1d4ed8', 已交付: '#059669', 关闭: '#64748b', 开启: '#2563eb', 挂起: '#d97706', 完成: '#059669', 待开始: '#7c3aed',
  };

  App.MODULES = MODULES;
  App.KANBAN_COLORS = KANBAN_COLORS;
})();
