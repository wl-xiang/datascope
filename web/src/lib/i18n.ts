// Reserved i18n dictionary (zh-CN is the only shipped locale, per assumption A9).
export const dict: Record<string, string> = {
  'app.name': 'DataScope',
  'app.tagline': '安全、直观的数据预览与轻量编辑平台',
  'login.title': '登录',
  'login.username': '用户名',
  'login.password': '密码',
  'login.submit': '登录',
  'login.submitting': '正在登录…',
  'login.hint': '账号由管理员创建，如需开通请联系管理员',
  'nav.workbench': '数据工作台',
  'nav.admin': '管理后台',
  'nav.logout': '退出登录',
  'nav.changePassword': '修改密码',
  'nav.theme': '切换主题',
  'nav.backToWorkbench': '返回工作台',
  'common.cancel': '取消',
  'common.confirm': '确认',
  'common.save': '保存',
  'common.delete': '删除',
  'common.close': '关闭',
  'common.loading': '加载中…',
  'common.refresh': '刷新',
  'common.confirmDelete': '确认删除',
  'sidebar.connections': '数据连接',
  'sidebar.tables': '数据表',
  'sidebar.search': '搜索表名…',
  'sidebar.collapse': '收起侧边栏',
  'sidebar.expand': '展开侧边栏',
  'sidebar.empty': '暂无已授权的数据连接',
  'toolbar.filter': '筛选',
  'toolbar.restoreLast': '恢复上次筛选',
  'toolbar.clearFilters': '清空条件',
  'toolbar.columns': '列设置',
  'toolbar.defaultSort': '默认排序',
  'toolbar.count': '统计总数',
  'toolbar.refresh': '刷新查询',
  'toolbar.export': '导出 CSV',
  'toolbar.exportDisabled': '未授予导出权限',
  'toolbar.setDefaultSort': '设为默认排序',
  'toolbar.sort': '排序',
  'toolbar.limit': '最多显示',
  'toolbar.pageSize': '每页条数',
  'toolbar.batchDelete': '批量删除',
  'table.empty': '暂无可展示的数据',
  'table.null': '空',
  'table.loadMore': '暂无更多数据',
  'edit.pending': '待提交',
  'edit.submit': '提交变更',
  'edit.submitting': '正在提交…',
  'edit.clearAll': '清空全部',
  'edit.undo': '撤销',
  'edit.noPrimaryKey': '该表没有主键，仅支持只读浏览',
  'theme.system': '跟随系统',
  'theme.light': '浅色',
  'theme.dark': '深色',
}

export function t(key: string, vars?: Record<string, string | number>): string {
  let s = dict[key] || key
  if (vars) {
    Object.keys(vars).forEach((k) => {
      s = s.split(`{${k}}`).join(String(vars[k]))
    })
  }
  return s
}
