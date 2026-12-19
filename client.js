window.__ModuleLoader__.load({
  id: 'dsh-defilade',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'defilade'
    const PANEL = 'defilade'
    const API = '/defilade/api'

    const DICTIONARIES = {
      en: {
        title: 'Defilade',
        subtitle: 'Session-scoped Defilade console: switch it on for one conversation, then the agent reads this knowledge base here.',
        knowledgeBase: 'Knowledge base',
        path: 'Path',
        found: 'Found',
        missing: 'Missing',
        books: 'Books',
        missingVersion: 'Books without a version line',
        none: 'None',
        workflows: 'Workflow slots',
        workflowsEmpty: 'No workflow.json found under the slot directory.',
        sessions: 'Activated sessions',
        sessionsEmpty: 'No session is switched on. Use the switch above the composer.',
        since: 'since',
        turnOff: 'Turn off',
        refresh: 'Refresh',
        loading: 'Loading…',
        failed: 'Defilade API unavailable: ',
        enabled: 'On',
        disabled: 'Off',
        dockOn: 'The agent can read the Defilade knowledge base in this session.',
        dockOff: 'Inactive for this session — other sessions are untouched.',
        dockHint: 'Switch Defilade on or off for this conversation only',
        openPanel: 'Panel',
        setPath: 'Set DEFILADE_KB or ~/.dsh/defilade-plugin/config.json',
        booksCount: 'books',
        audit: 'Health check',
        auditRun: 'Check knowledge base',
        auditClean: 'No problems found.',
        auditWarn: 'warnings',
        auditInfo: 'notes',
        planRun: 'Build fix plan',
        planTitle: 'Fix plan — nothing is written yet',
        planApply: 'Apply selected',
        planCancel: 'Cancel',
        planEmpty: 'Nothing to repair. Manual notes are listed below for your decision.',
        planNote: 'Every row can be edited: the version, the date, or the target file name. Applying copies the affected files to .defilade-backups first.',
        planManual: 'manual',
        planSelected: 'selected',
        planApplyDone: 'Applied',
        fixDone: 'Changed files',
        backup: 'Backup',
        digest: 'Experience digest',
        digestHint: 'Pulls this conversation’s Defilade-related experience into a draft. Drafts only — the numbered books stay untouched.',
        lessonsTitle: 'Lessons',
        lessonsRun: 'Mine sessions',
        lessonsApply: 'Apply plan',
        lessonsPrune: 'Prune stale',
        lessonsRetire: 'Retire book',
        lessonsHint:
          'Reads every session on this machine, mines mistakes, methods, facts and decisions, then routes them into the right books. Stale or duplicated entries are skipped.',
        lessonsReadable: 'Readable',
        lessonsActivated: 'Activated',
        lessonsStale: 'Stale records',
        lessonsMined: 'Mined',
        lessonsPending: 'To write',
        lessonsSkipped: 'Skipped',
        lessonsOrphan: 'Unrouted',
        lessonsNothing: 'Nothing to write — the library is already up to date.',
        lessonsNewBook: 'Suggested books',
        lessonsBusy: 'Reading sessions and the library…',
        digestRun: 'Integrate this session',
        digestRunAll: 'Integrate',
        digestEmpty: 'No draft yet — switching Defilade on writes one automatically.',
        digestLatest: 'Latest draft',
        promote: 'Make a book',
        sync: 'Integrate and update book',
        prune: 'Prune stale lines',
        library: 'Knowledge base',
        scan: 'Scan this machine',
        createLibrary: 'New library',
        importLibrary: 'Import a library',
        exportLibrary: 'Export',
        integrate: 'Integrate',
        imports: 'imported',
        emptyLibrary: 'No knowledge base yet',
        emptyLibraryHint: 'Scan this machine for existing Markdown notes, or start an empty library. Every device keeps its own library.',
        overlap: 'shared',
        conflicts: 'conflicts',
        applyTitle: 'Integration report',
        applyPicked: 'Apply selected',
        mergeIntoBooks: 'Also merge as whole sections',
        update: 'Updates',
        updateCheck: 'Check',
        updateDownload: 'Download',
        updateInstall: 'Install',
        updateRollback: 'Roll back',
        updateCurrent: 'current',
        updateLatest: 'latest',
        updateUpToDate: 'Already up to date',
        updateAvailable: 'New version available',
        updateChecking: 'Checking GitHub…',
        updateRestart: 'Restart or reload the plugin for the host half to take effect; refresh this page for the UI.',
        updateConfirmTitle: 'Install this update',
        updateConfirmNote: 'The plugin directory is backed up first, then its files are replaced.',
        noImports: 'Nothing imported yet',
        adoptThis: 'Adopt',
        promoteUndo: 'Undo',
        promoteDone: 'New book',
        latestProgress: 'Latest progress',
        autoTag: 'auto',
        archiveTag: 'archive',
        slots: 'Workflow slots',
        slotRoot: 'Slot directory',
        slotImport: 'Import folder',
        slotPath: 'Absolute folder path that contains workflow.json',
        slotCreate: 'Create slot',
        slotRemove: 'Retire',
        slotId: 'id',
        slotTitle: 'title',
        slotEntry: 'entry',
        slotEmpty: 'No slot yet. Import a folder or create one below.',
        slotBad: 'manifest error',
        slotsFiles: 'files',
        apply: 'Apply',
      },
      zh: {
        title: 'Defilade',
        subtitle: '会话级 Defilade 控制台：只对打开的这个对话生效，开启后 agent 才能读这里的 mod 知识库。',
        knowledgeBase: '知识库',
        path: '路径',
        found: '已找到',
        missing: '未找到',
        books: '册子',
        missingVersion: '缺版本行的册子',
        none: '无',
        workflows: '工作流槽位',
        workflowsEmpty: '槽位目录下没有 workflow.json。',
        sessions: '已激活会话',
        sessionsEmpty: '当前没有开启的会话。用对话框上方的开关开启。',
        since: '开启于',
        turnOff: '关闭',
        refresh: '刷新',
        loading: '加载中…',
        failed: '读取 Defilade 接口失败：',
        enabled: '已开启',
        disabled: '未开启',
        dockOn: '本会话已开启：agent 可读取 Defilade 知识库。',
        dockOff: '本会话未开启，其他对话不受影响。',
        dockHint: '仅为当前对话开启或关闭 Defilade',
        openPanel: '面板',
        setPath: '设置 DEFILADE_KB 或 ~/.dsh/defilade-plugin/config.json',
        booksCount: '册',
        audit: '知识库体检',
        auditRun: '检测知识库',
        auditClean: '没有发现问题。',
        auditWarn: '项警告',
        auditInfo: '项提示',
        planRun: '生成修复方案',
        planTitle: '修复方案 —— 还没有写入任何文件',
        planApply: '执行选中项',
        planCancel: '取消',
        planEmpty: '没有可自动执行的项；下面是需要你决定的提示。',
        planNote: '每一行都能改：版本号、日期、或目标文件名。执行前会把受影响的文件备份到 .defilade-backups。',
        planManual: '人工',
        planSelected: '已选',
        planApplyDone: '已执行',
        fixDone: '改动文件',
        backup: '备份',
        digest: '历史经验整合',
        digestHint: '把本对话里 Defilade 相关的经验抽成草稿；只写草稿区，编号册子不动。',
        lessonsTitle: '经验整合',
        lessonsRun: '整合经验',
        lessonsApply: '应用计划',
        lessonsPrune: '清理失效会话',
        lessonsRetire: '退役经验册',
        lessonsHint: '读遍本机所有会话记录，提炼错误示范、方法论、事实与结论，按册归类写入；过时或已存在的条目自动跳过。',
        lessonsReadable: '可读会话',
        lessonsActivated: '已激活',
        lessonsStale: '失效记录',
        lessonsMined: '提炼',
        lessonsPending: '待写入',
        lessonsSkipped: '跳过',
        lessonsOrphan: '无归属',
        lessonsNothing: '没有需要写入的内容，库里已经是最新。',
        lessonsNewBook: '建议新建册',
        lessonsBusy: '正在读取会话与知识库…',
        digestRun: '整合本会话历史',
        digestRunAll: '整合',
        digestEmpty: '还没有草稿。开启 Defilade 时会自动生成一份。',
        digestLatest: '最新草稿',
        promote: '生成册子',
        sync: '整合并更新册子',
        prune: '整理过期条目',
        library: '知识库',
        scan: '扫描本机',
        createLibrary: '新建知识库',
        importLibrary: '导入他人知识库',
        exportLibrary: '导出',
        integrate: '整合',
        imports: '导入库',
        emptyLibrary: '本机还没有知识库',
        emptyLibraryHint: '先扫描本机已有笔记，或直接新建一个空库。每台设备各自一套，互不相通。',
        overlap: '重叠',
        conflicts: '冲突',
        applyTitle: '整合报告',
        applyPicked: '执行选中',
        mergeIntoBooks: '同时整段并入本机册',
        update: '更新',
        updateCheck: '检查更新',
        updateDownload: '下载',
        updateInstall: '安装',
        updateRollback: '回滚',
        updateCurrent: '当前',
        updateLatest: '最新',
        updateUpToDate: '已是最新',
        updateAvailable: '有新版本',
        updateChecking: '正在查询 GitHub…',
        updateRestart: '刷新页面加载新前端；host 半需要重载插件或重启 DSH 才生效。',
        updateConfirmTitle: '安装这个更新',
        updateConfirmNote: '先备份插件目录，再替换其中的文件。',
        noImports: '还没有导入别人的库',
        adoptThis: '采用',
        promoteUndo: '撤销生成',
        promoteDone: '新册子',
        latestProgress: '最新进度',
        autoTag: '自动',
        archiveTag: '归档',
        slots: '工作流槽位',
        slotRoot: '槽位目录',
        slotImport: '导入目录',
        slotPath: '含 workflow.json 的绝对路径',
        slotCreate: '新建槽位',
        slotRemove: '退役',
        slotId: 'id',
        slotTitle: '标题',
        slotEntry: '入口',
        slotEmpty: '还没有槽位。导入一个目录，或在下面新建。',
        slotBad: 'manifest 解析失败',
        slotsFiles: '文件',
        apply: '执行',
      },
    }

    DICTIONARIES['zh-CN'] = DICTIONARIES.zh

    const CSS = [
      '.dfl-dock{align-items:center;display:flex;flex-wrap:wrap;gap:10px;padding:2px 4px 6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dfl-switch{align-items:center;appearance:none;background:transparent;border:1px solid transparent;border-radius:999px;color:inherit;cursor:pointer;display:inline-flex;gap:8px;font:inherit;padding:2px 6px}',
      '.dfl-switch:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.dfl-switch:disabled{cursor:progress;opacity:.65}',
      '.dfl-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dfl-track{background:var(--dsw-alias-border-l2);border-radius:999px;display:inline-flex;flex:0 0 auto;height:18px;padding:2px;transition:background .15s ease;width:32px}',
      '.dfl-knob{background:var(--dsw-alias-bg-base);border-radius:50%;box-shadow:0 1px 2px rgba(0,0,0,.28);display:block;height:14px;transition:transform .15s ease;width:14px}',
      '.dfl-switch.is-on .dfl-track{background:var(--dsw-alias-brand-primary)}',
      '.dfl-switch.is-on .dfl-knob{transform:translateX(14px)}',
      '.dfl-switch-label{color:var(--dsw-alias-label-primary);font-weight:500}',
      '.dfl-dock-note{color:var(--dsw-alias-label-secondary)}',
      '.dfl-dock-note.is-on{color:var(--dsw-alias-state-success-primary)}',
      '.dfl-ghost{appearance:none;background:transparent;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;padding:1px 8px}',
      '.dfl-ghost:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.dfl-btn{appearance:none;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit;padding:2px 10px}',
      '.dfl-btn:hover{border-color:var(--dsw-alias-border-l2)}',
      '.dfl-btn:disabled{cursor:progress;opacity:.6}',
      '.dfl-btn.is-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:#fff}',
      '.dfl-input{background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;color:var(--dsw-alias-label-primary);font:inherit;min-width:120px;padding:3px 8px}',
      '.dfl-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dfl-error{color:var(--dsw-alias-state-error-primary)}',
      '.dfl-page{box-sizing:border-box;height:100%;overflow:auto;padding:26px 32px 40px;position:relative;color:var(--dsw-alias-label-primary)}',
      '.dfl-inner{display:flex;flex-direction:column;gap:16px;margin:0 auto;max-width:920px}',
      '.dfl-head{align-items:center;display:flex;gap:12px}',
      '.dfl-head-main{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.dfl-head h1{font-size:20px;font-weight:600;line-height:28px;margin:0}',
      '.dfl-sub{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}',
      '.dfl-head-actions{align-items:center;display:flex;gap:8px;margin-left:auto}',
      '.dfl-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;display:flex;flex-direction:column;gap:8px;padding:14px 16px}',
      '.dfl-card-head{align-items:center;display:flex;gap:10px}',
      '.dfl-card h2{font-size:13px;font-weight:600;line-height:20px;margin:0}',
      '.dfl-card-head-actions{align-items:center;display:flex;gap:8px;margin-left:auto}',
      '.dfl-kv{color:var(--dsw-alias-label-secondary);display:flex;flex-wrap:wrap;font-size:12px;gap:6px 14px;line-height:18px}',
      '.dfl-kv b{color:var(--dsw-alias-label-primary);font-weight:500}',
      '.dfl-row{align-items:center;border-top:1px solid var(--dsw-alias-border-l1);display:flex;font-size:12px;gap:10px;line-height:18px;padding:7px 0}',
      '.dfl-row:first-of-type{border-top:0}',
      '.dfl-num{color:var(--dsw-alias-label-secondary);flex:0 0 auto;font-variant-numeric:tabular-nums;min-width:24px;text-align:right}',
      '.dfl-name{color:var(--dsw-alias-label-primary);flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dfl-pill{border:1px solid var(--dsw-alias-border-l1);border-radius:999px;color:var(--dsw-alias-label-secondary);flex:0 0 auto;padding:0 8px;white-space:nowrap}',
      '.dfl-pill.is-warn{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary)}',
      '.dfl-pill.is-on{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}',
      '.dfl-muted{color:var(--dsw-alias-label-secondary)}',
      '.dfl-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}',
      '.dfl-empty{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}',
      '.dfl-hint{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}',
      '.dfl-form{align-items:center;display:flex;flex-wrap:wrap;gap:8px}',
      '.dfl-issue{align-items:flex-start;border-top:1px solid var(--dsw-alias-border-l1);display:flex;font-size:12px;gap:8px;line-height:18px;padding:5px 0}',
      '.dfl-issue:first-of-type{border-top:0}',
      '.dfl-issue.is-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.dfl-modal{position:absolute;inset:0;z-index:30;display:flex;align-items:flex-start;justify-content:center;padding:36px 16px;background:rgba(10,14,20,.5);min-height:100%}',
      '.dfl-modal-card{background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;box-shadow:0 14px 44px rgba(0,0,0,.38);display:flex;flex-direction:column;gap:10px;max-height:100%;overflow:auto;padding:16px 18px;width:min(780px,100%)}',
      '.dfl-modal-head{align-items:center;display:flex;gap:10px}',
      '.dfl-modal-head h3{font-size:14px;font-weight:600;line-height:20px;margin:0}',
      '.dfl-modal-head .dfl-pill{margin-left:auto}',
      '.dfl-check{accent-color:var(--dsw-alias-brand-primary);height:14px;margin:2px 0 0;width:14px}',
      '.dfl-plan-row{align-items:flex-start;border-top:1px solid var(--dsw-alias-border-l1);display:flex;font-size:12px;gap:8px;line-height:18px;padding:8px 0}',
      '.dfl-plan-row:first-of-type{border-top:0}',
      '.dfl-plan-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}',
      '.dfl-plan-file{color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dfl-plan-detail{color:var(--dsw-alias-label-secondary)}',
      '.dfl-plan-steps{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;margin:3px 0 0 16px;padding:0}',
      '.dfl-plan-value{flex:0 0 auto;width:230px}',
      '.dfl-modal-foot{align-items:center;display:flex;gap:8px;justify-content:flex-end;padding-top:6px}',
      '.dfl-modal-foot .dfl-hint{margin-right:auto}',
      // Click feedback lives in useClickFlash (Web Animations API); nothing to keep in CSS.
    ].join('\n')

    /* ---------------------------------------------------------------- store */

    const store = {
      data: null,
      error: null,
      busy: false,
      loading: false,
      lastSession: null,
      listeners: new Set(),
      subscribe(fn) {
        this.listeners.add(fn)
        return () => {
          this.listeners.delete(fn)
        }
      },
      emit() {
        for (const fn of Array.from(this.listeners)) {
          try {
            fn()
          } catch (ignored) {
            /* a broken subscriber must not break the others */
          }
        }
      },
      async load(sessionId) {
        this.loading = true
        this.emit()
        try {
          const query = sessionId ? '?session=' + encodeURIComponent(sessionId) : ''
          const response = await fetch(API + '/state' + query, {
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          })
          if (!response.ok) throw new Error('HTTP ' + response.status)
          this.data = await response.json()
          this.error = null
        } catch (error) {
          this.error = String((error && error.message) || error)
        } finally {
          this.loading = false
          this.emit()
        }
      },
      async toggle(sessionId, enabled) {
        if (this.busy || !sessionId) return
        this.busy = true
        this.emit()
        try {
          const response = await fetch(API + '/toggle', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ session: sessionId, enabled: Boolean(enabled) }),
          })
          if (!response.ok) throw new Error('HTTP ' + response.status)
          this.data = await response.json()
          this.lastSession = sessionId
          this.error = null
        } catch (error) {
          this.error = String((error && error.message) || error)
        } finally {
          this.busy = false
          this.emit()
        }
      },
    }

    async function post(path, body) {
      const response = await fetch(API + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || data.detail || 'HTTP ' + response.status)
      return data
    }

    function useStore() {
      const [, bump] = React.useState(0)
      React.useEffect(() => store.subscribe(() => bump(version => version + 1)), [])
      return store
    }

    function isSessionOn(data, sessionId) {
      if (!data || !sessionId) return false
      if (data.session && data.session.id === sessionId) return Boolean(data.session.enabled)
      if (Array.isArray(data.sessions)) return data.sessions.some(entry => entry && entry.id === sessionId)
      return false
    }

    function formatTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      return date.toLocaleString()
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const locale = ctx.get('locale')
        let translate = key => key
        ctx.effect(() => {
          if (!locale) return () => {}
          const disposers = []
          for (const [id, dict] of Object.entries(DICTIONARIES)) {
            try {
              disposers.push(locale.register(NS, id, dict))
            } catch (ignored) {
              /* an already-registered (ns, locale) pair is the other half's copy */
            }
          }
          translate = locale.bind(NS)
          return () => {
            for (const dispose of disposers) {
              if (typeof dispose === 'function') dispose()
            }
            translate = key => key
          }
        }, 'defilade: locale dictionaries')

        const t = key => {
          try {
            const value = translate(key)
            return typeof value === 'string' && value !== key ? value : DICTIONARIES.zh[key] || key
          } catch (error) {
            return DICTIONARIES.zh[key] || key
          }
        }

        function openPanel() {
          const layout = ctx.get('layout')
          if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(PANEL)
        }

        function Mark(props) {
          const size = props && props.size ? props.size : 24
          return h(
            'svg',
            {
              viewBox: '0 0 24 24',
              width: size,
              height: size,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              'aria-hidden': 'true',
              focusable: 'false',
              style: { display: 'block', flex: '0 0 auto' },
            },
            h('path', { d: 'M12 2.6 4.6 5.6v6c0 4.3 3 8.1 7.4 9.8 4.4-1.7 7.4-5.5 7.4-9.8v-6L12 2.6Z' }),
            h('path', { d: 'M8.7 11.7 11 14.2l4.4-4.9' }),
          )
        }

        /* ------------------------------------------------ composer toggle row */

        function ToggleRow(props) {
          const state = useStore()
          const dockRef = React.useRef(null)
          useClickFlash(dockRef)
          const sessionId = (props && (props.sessionId || (props.session && props.session.id))) || null
          React.useEffect(() => {
            if (sessionId) store.load(sessionId)
          }, [sessionId])
          if (!sessionId) return null
          const on = isSessionOn(state.data, sessionId)
          return h(
            'div',
            { className: 'dfl-dock', ref: dockRef },
            h('style', null, CSS),
            h(
              'button',
              {
                type: 'button',
                role: 'switch',
                'aria-checked': on ? 'true' : 'false',
                'aria-label': t('dockHint'),
                title: t('dockHint'),
                className: 'dfl-switch' + (on ? ' is-on' : ''),
                disabled: state.busy,
                onClick: () => store.toggle(sessionId, !on),
              },
              h('span', { className: 'dfl-track' }, h('span', { className: 'dfl-knob' })),
              h('span', { className: 'dfl-switch-label' }, 'Defilade ' + (on ? t('enabled') : t('disabled'))),
            ),
            h('span', { className: 'dfl-dock-note' + (on ? ' is-on' : '') }, on ? t('dockOn') : t('dockOff')),
            h('button', { type: 'button', className: 'dfl-ghost', onClick: openPanel }, t('openPanel')),
            state.error ? h('span', { className: 'dfl-error' }, t('failed') + state.error) : null,
          )
        }

        /* --------------------------------------------------- knowledge audit */

        function FixModal(props) {
          const plan = props.plan
          const [items, setItems] = React.useState(() =>
            (Array.isArray(plan.items) ? plan.items : []).map(item => ({ ...item, enabled: item.manual ? false : true })),
          )
          const [busy, setBusy] = React.useState(false)
          const [error, setError] = React.useState(null)
          const executable = items.filter(item => item.enabled && !item.manual)

          const update = (index, patch) =>
            setItems(current => current.map((item, position) => (position === index ? { ...item, ...patch } : item)))

          const apply = async () => {
            setBusy(true)
            setError(null)
            try {
              const result = await post('/plan/apply', {
                // Send the whole item: repairs need ref / target / section / number, not just kind+file+value.
                items: executable.map(item => ({ ...item })),
              })
              props.onApplied(result)
            } catch (failure) {
              setError(String((failure && failure.message) || failure))
            } finally {
              setBusy(false)
            }
          }

          return h(
            'div',
            { className: 'dfl-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('planTitle') },
            h(
              'div',
              { className: 'dfl-modal-card' },
              h(
                'div',
                { className: 'dfl-modal-head' },
                h('h3', null, t('planTitle')),
                h('span', { className: 'dfl-pill is-warn' }, `${executable.length} / ${items.length} ${t('planSelected')}`),
              ),
              h('p', { className: 'dfl-hint' }, t('planNote')),
              (Array.isArray(plan.notes) ? plan.notes : []).map((note, index) =>
                h('p', { className: 'dfl-hint', key: 'note-' + index }, '· ' + note),
              ),
              error ? h('p', { className: 'dfl-empty dfl-error' }, error) : null,
              items.length
                ? items.map((item, index) =>
                    h(
                      'div',
                      { className: 'dfl-plan-row', key: item.key || index },
                      h('input', {
                        className: 'dfl-check',
                        type: 'checkbox',
                        checked: Boolean(item.enabled),
                        disabled: busy || Boolean(item.manual),
                        onChange: event => update(index, { enabled: event.target.checked }),
                      }),
                      h(
                        'div',
                        { className: 'dfl-plan-main' },
                        h('span', { className: 'dfl-plan-file', title: item.file }, `${item.title}：${item.file}`),
                        h('span', { className: 'dfl-plan-detail' }, item.detail || ''),
                        item.steps && item.steps.length
                          ? h(
                              'ol',
                              { className: 'dfl-plan-steps' },
                              item.steps.map((step, position) => h('li', { key: 'step-' + position }, step)),
                            )
                          : null,
                      ),
                      item.manual
                        ? h('span', { className: 'dfl-pill is-warn' }, t('planManual'))
                        : item.editable === false
                          ? h('span', { className: 'dfl-pill is-on' }, item.kind === 'archive' ? t('archiveTag') : t('autoTag'))
                          : h('input', {
                              className: 'dfl-input dfl-plan-value',
                              value: item.value || '',
                              disabled: busy,
                              onChange: event => update(index, { value: event.target.value }),
                            }),
                    ),
                  )
                : h('p', { className: 'dfl-empty' }, t('planEmpty')),
              h(
                'div',
                { className: 'dfl-modal-foot' },
                h('span', { className: 'dfl-hint' }, `${executable.length} / ${items.length}`),
                h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: props.onClose }, t('planCancel')),
                h(
                  'button',
                  { type: 'button', className: 'dfl-btn is-primary', disabled: busy || !executable.length, onClick: apply },
                  t('planApply'),
                ),
              ),
            ),
          )
        }

        function UpdateCard(props) {
          const [info, setInfo] = React.useState(null)
          const [busy, setBusy] = React.useState(false)
          const [error, setError] = React.useState(null)
          const [note, setNote] = React.useState(null)
          const [plan, setPlan] = React.useState(null)

          const run = async task => {
            setBusy(true)
            setError(null)
            try {
              await task()
            } catch (failure) {
              setError(String((failure && failure.message) || failure))
            } finally {
              setBusy(false)
            }
          }

          const check = force =>
            run(async () => {
              const outcome = await fetch('/defilade/api/update/check' + (force ? '?force=1' : ''), {
                credentials: 'same-origin',
              }).then(response => response.json())
              setInfo(outcome)
              if (!outcome.ok) throw new Error(outcome.error || 'check failed')
            })

          React.useEffect(() => {
            check(false)
          }, [])

          const download = () =>
            run(async () => {
              const outcome = await post('/update/download', { version: info.latest })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'download failed')
              setNote(`已下载 v${outcome.version} → ${outcome.path}（${outcome.source}）`)
              await check(true)
            })

          const askApply = () =>
            run(async () => {
              const outcome = await post('/update/apply', { version: info.latest, confirm: false })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'apply failed')
              setPlan(outcome)
            })

          const doApply = () =>
            run(async () => {
              const outcome = await post('/update/apply', { version: info.latest, confirm: true })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'apply failed')
              setPlan(null)
              setNote(`已安装 v${outcome.version}，备份在 ${outcome.backup}。${t('updateRestart')}`)
              await check(true)
            })

          const rollback = () =>
            run(async () => {
              const outcome = await post('/update/rollback', {})
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'rollback failed')
              setNote(`已回滚到 v${outcome.version}。${t('updateRestart')}`)
              await check(true)
            })

          const current = info && info.current ? info.current : '—'
          const latest = info && info.latest ? info.latest : '—'
          const downloaded = info && Array.isArray(info.pending) ? info.pending : []
          const canDownload = Boolean(info && info.hasUpdate && !downloaded.includes(info.latest))
          const canInstall = Boolean(info && info.hasUpdate && downloaded.includes(info.latest))
          const canRollback = Boolean(info && info.installed)
          const badge = !info
            ? null
            : info.hasUpdate
              ? h('span', { className: 'dfl-pill is-warn' }, t('updateAvailable'))
              : h('span', { className: 'dfl-pill is-on' }, t('updateUpToDate'))

          return h(
            'div',
            { className: 'dfl-card' },
            h(
              'div',
              { className: 'dfl-card-head' },
              h('h2', null, t('update')),
              h(
                'div',
                { className: 'dfl-card-head-actions' },
                badge,
                h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: () => check(true) }, t('updateCheck')),
                canDownload
                  ? h('button', { type: 'button', className: 'dfl-btn is-primary', disabled: busy, onClick: download }, t('updateDownload'))
                  : null,
                canInstall
                  ? h('button', { type: 'button', className: 'dfl-btn is-primary', disabled: busy, onClick: askApply }, t('updateInstall'))
                  : null,
                canRollback ? h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: rollback }, t('updateRollback')) : null,
              ),
            ),
            h(
              'div',
              { className: 'dfl-kv' },
              h('span', null, t('updateCurrent') + '：', h('b', { className: 'dfl-mono' }, 'v' + current)),
              h('span', null, t('updateLatest') + '：', h('b', { className: 'dfl-mono' }, 'v' + latest)),
              info && info.source ? h('span', { className: 'dfl-pill' }, info.source) : null,
              downloaded.length ? h('span', { className: 'dfl-pill is-on' }, `已下载 ${downloaded.join('、')}`) : null,
            ),
            info && info.hasUpdate && info.notes ? h('p', { className: 'dfl-hint' }, info.notes.split('\n').slice(0, 3).join(' ')) : null,
            busy ? h('p', { className: 'dfl-hint' }, t('updateChecking')) : null,
            note ? h('p', { className: 'dfl-hint' }, note) : null,
            error ? h('p', { className: 'dfl-empty dfl-error' }, error) : null,
            plan
              ? h(
                  'div',
                  { className: 'dfl-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('updateConfirmTitle') },
                  h(
                    'div',
                    { className: 'dfl-modal-card' },
                    h('div', { className: 'dfl-modal-head' }, h('h3', null, t('updateConfirmTitle')), h('span', { className: 'dfl-pill' }, 'v' + plan.version)),
                    h('p', { className: 'dfl-hint' }, t('updateConfirmNote')),
                    h('p', { className: 'dfl-hint' }, '目录：' + plan.directory),
                    h('p', { className: 'dfl-hint' }, plan.willOverwrite),
                    plan.gitDirty && plan.gitDirty.length
                      ? h('p', { className: 'dfl-empty dfl-error' }, `未提交改动：${plan.gitDirty.slice(0, 5).join(' / ')}`)
                      : null,
                    plan.blocker ? h('p', { className: 'dfl-empty dfl-error' }, plan.blocker) : null,
                    h(
                      'div',
                      { className: 'dfl-modal-foot' },
                      h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: () => setPlan(null) }, t('planCancel')),
                      h(
                        'button',
                        { type: 'button', className: 'dfl-btn is-primary', disabled: busy || Boolean(plan.blocker), onClick: doApply },
                        t('updateInstall'),
                      ),
                    ),
                  ),
                )
              : null,
          )
        }

        function LibraryCard(props) {
          const data = props.data
          const knowledgeBase = (data && data.knowledgeBase) || null
          const seed = (data && data.seed) || null
          const imports = knowledgeBase && Array.isArray(knowledgeBase.imports) ? knowledgeBase.imports : []
          const listed = knowledgeBase && Array.isArray(knowledgeBase.books) ? knowledgeBase.books.filter(book => !book.index) : []
          const empty = !knowledgeBase || !knowledgeBase.exists || (knowledgeBase.empty === true && !imports.length)
          const [busy, setBusy] = React.useState(false)
          const [error, setError] = React.useState(null)
          const [note, setNote] = React.useState(null)
          const [scan, setScan] = React.useState(null)
          const [showImport, setShowImport] = React.useState(false)
          const [newPath, setNewPath] = React.useState('')
          const [source, setSource] = React.useState('')
          const [label, setLabel] = React.useState('')
          const [exportTo, setExportTo] = React.useState('')
          const [report, setReport] = React.useState(null)
          const [picked, setPicked] = React.useState({})
          const [mergeBooks, setMergeBooks] = React.useState(false)

          const run = async task => {
            setBusy(true)
            setError(null)
            try {
              await task()
            } catch (failure) {
              setError(String((failure && failure.message) || failure))
            } finally {
              setBusy(false)
            }
          }

          const detect = () =>
            run(async () => {
              const outcome = await post('/detect', { root: newPath || '' })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'scan failed')
              setScan(outcome)
            })

          const bootstrap = mode =>
            run(async () => {
              const outcome = await post('/bootstrap', { path: newPath || '', mode })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'bootstrap failed')
              setNote(`知识库就绪：${outcome.path}（${outcome.books} 册）`)
              setScan(null)
              props.reload()
            })

          const importOne = () =>
            run(async () => {
              const outcome = await post('/import', { source, label })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'import failed')
              setNote(`已导入：${outcome.label}（${outcome.books} 个文件 · ${outcome.lines} 行）`)
              setSource('')
              setLabel('')
              props.reload()
            })

          const openReport = () =>
            run(async () => {
              const outcome = await post('/integrate', {})
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'integrate failed')
              setReport(outcome)
              setPicked({})
            })

          const exportOne = () =>
            run(async () => {
              const outcome = await post('/export', { target: exportTo })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'export failed')
              setNote(`已导出到：${outcome.path}（${outcome.books} 册）`)
              setExportTo('')
            })

          const applyPicks = () =>
            run(async () => {
              const ids = Object.keys(picked).filter(key => picked[key])
              if (!ids.length) throw new Error('没有勾选任何一项')
              const outcome = await post('/integrate/apply', { picks: ids, merge: mergeBooks })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || 'apply failed')
              setReport(null)
              const merged = Array.isArray(outcome.merged) ? outcome.merged.length : 0
              setNote(
                mergeBooks
                  ? `已并入 ${merged} 册 · 报告：${outcome.report}`
                  : `报告已生成（未改任何本机册）：${outcome.report}`,
              )
              props.reload()
            })

          const clusters = report && Array.isArray(report.clusters) ? report.clusters : []
          const pickedCount = Object.keys(picked).filter(key => picked[key]).length

          return h(
            'div',
            { className: 'dfl-card' },
            h(
              'div',
              { className: 'dfl-card-head' },
              h('h2', null, t('library')),
              h(
                'div',
                { className: 'dfl-card-head-actions' },
                h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: detect }, t('scan')),
                h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: () => bootstrap('new') }, t('createLibrary')),
                h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: () => setShowImport(value => !value) }, t('importLibrary')),
                imports.length
                  ? h('button', { type: 'button', className: 'dfl-btn is-primary', disabled: busy, onClick: openReport }, t('integrate'))
                  : null,
              ),
            ),
            h(
              'div',
              { className: 'dfl-kv' },
              h('span', null, t('path') + '：', h('b', { className: 'dfl-mono' }, knowledgeBase ? knowledgeBase.path : '—')),
              h('span', null, t('books') + '：', h('b', null, String(listed.length))),
              h('span', null, t('imports') + '：', h('b', null, String(imports.length))),
              empty ? h('span', { className: 'dfl-pill is-warn' }, t('emptyLibrary')) : null,
              seed && seed.available
                ? h(
                    'span',
                    { className: 'dfl-pill' + (seed.installed ? ' is-on' : '') },
                    seed.installed ? `seed v${seed.installedVersion || seed.version}` : `基础库 v${seed.version} · ${seed.books} 册`,
                  )
                : null,
            ),
            empty ? h('p', { className: 'dfl-hint' }, t('emptyLibraryHint')) : null,
            empty && seed && seed.available ? h('p', { className: 'dfl-hint' }, `随插件附带游戏本体基础库 v${seed.version}（${seed.books} 册）：新建空库时会自动写入。`) : null,
            h('input', {
              className: 'dfl-input',
              placeholder: '知识库路径（可留空：新建时用默认位置，扫描时用当前目录）',
              value: newPath,
              onChange: event => setNewPath(event.target.value),
            }),
            showImport
              ? h(
                  'div',
                  { className: 'dfl-row' },
                  h('input', { className: 'dfl-input', placeholder: '来源：目录 / .zip / 单个 .md 的路径', value: source, onChange: event => setSource(event.target.value) }),
                  h('input', { className: 'dfl-input', placeholder: '显示名（可留空）', value: label, onChange: event => setLabel(event.target.value) }),
                  h('button', { type: 'button', className: 'dfl-btn is-primary', disabled: busy, onClick: importOne }, t('importLibrary')),
                )
              : null,
            showImport
              ? h(
                  'div',
                  { className: 'dfl-row' },
                  h('input', { className: 'dfl-input', placeholder: '导出到哪个目录（给别人用）', value: exportTo, onChange: event => setExportTo(event.target.value) }),
                  h('button', { type: 'button', className: 'dfl-btn', disabled: busy || !exportTo.trim(), onClick: exportOne }, t('exportLibrary')),
                )
              : null,
            imports.length
              ? imports.map(entry =>
                  h(
                    'div',
                    { className: 'dfl-row', key: entry.slug },
                    h('span', { className: 'dfl-name', title: entry.path }, entry.label),
                    entry.nested
                      ? h('span', { className: 'dfl-pill is-warn', title: '顶层没有册子，整合读不到这些内容' }, `深层 ${entry.deepBooks} 个 .md`)
                      : h('span', { className: 'dfl-pill' + (entry.empty ? ' is-warn' : '') }, entry.empty ? '空壳' : `${entry.books} 册`),
                    h('span', { className: 'dfl-pill' }, entry.importedAt ? formatTime(entry.importedAt) : '—'),
                    h('span', { className: 'dfl-pill is-on' }, '只读'),
                  ),
                )
              : h('p', { className: 'dfl-hint' }, t('noImports')),
            scan
              ? h(
                  'div',
                  null,
                  h('p', { className: 'dfl-hint' }, `扫描 ${scan.scanned} 个目录，命中 ${scan.results.length} 处`),
                  scan.results.length
                    ? scan.results.map(item =>
                        h(
                          'div',
                          { className: 'dfl-row', key: item.path },
                          h('span', { className: 'dfl-pill is-on' }, String(item.score)),
                          h('span', { className: 'dfl-name', title: item.path }, item.path),
                          h('span', { className: 'dfl-pill' }, `${item.books} 册 · ${item.lines} 行`),
                          h('span', { className: 'dfl-pill' }, item.kind),
                          h('button', { type: 'button', className: 'dfl-ghost', disabled: busy, onClick: () => bootstrap('adopt', item.path) }, t('adoptThis')),
                        ),
                      )
                    : h('p', { className: 'dfl-empty' }, '没有发现 Markdown 知识集群'),
                )
              : null,
            note ? h('p', { className: 'dfl-hint' }, note) : null,
            error ? h('p', { className: 'dfl-empty dfl-error' }, error) : null,
            report
              ? h(
                  'div',
                  { className: 'dfl-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('applyTitle') },
                  h(
                    'div',
                    { className: 'dfl-modal-card' },
                    h(
                      'div',
                      { className: 'dfl-modal-head' },
                      h('h3', null, t('applyTitle')),
                      h('span', { className: 'dfl-pill' }, `${clusters.length} 簇`),
                    ),
                    clusters.length
                      ? clusters.map(cluster =>
                          h(
                            'label',
                            { className: 'dfl-plan-row', key: cluster.id },
                            h('input', {
                              type: 'checkbox',
                              checked: Boolean(picked[cluster.id]),
                              disabled: busy || cluster.action === 'skip',
                              onChange: event => setPicked(current => ({ ...current, [cluster.id]: event.target.checked })),
                            }),
                            h(
                              'div',
                              { className: 'dfl-plan-main' },
                              h('span', { className: 'dfl-plan-file', title: cluster.local || '' }, `${cluster.title}${cluster.local ? ` ← ${cluster.local}` : '（仅他人库）'}`),
                              h(
                                'span',
                                { className: 'dfl-plan-detail' },
                                `${t('overlap')} ${cluster.overlap} · 可并入 ${cluster.appendCount} · ${t('conflicts')} ${cluster.conflictCount}`,
                              ),
                              h(
                                'span',
                                { className: 'dfl-plan-detail' },
                                (cluster.imports || []).map(item => `${item.label}/${item.file} (${item.similarity})`).join('、'),
                              ),
                              cluster.conflicts && cluster.conflicts.length
                                ? h(
                                    'ol',
                                    { className: 'dfl-plan-steps' },
                                    cluster.conflicts.slice(0, 3).map((item, index) => h('li', { key: 'conflict-' + index }, `${item.reason}｜${item.line.slice(0, 60)}`)),
                                  )
                                : null,
                            ),
                            h('span', { className: 'dfl-pill' + (cluster.action === 'conflict' ? ' is-warn' : cluster.action === 'append' ? ' is-on' : '') }, cluster.action),
                          ),
                        )
                      : h('p', { className: 'dfl-empty' }, report.note || t('noImports')),
                    h(
                      'div',
                      { className: 'dfl-modal-foot' },
                      h('span', { className: 'dfl-hint' }, `已选 ${pickedCount} / ${clusters.length}`),
                      h(
                        'label',
                        { className: 'dfl-hint' },
                        h('input', {
                          type: 'checkbox',
                          checked: mergeBooks,
                          disabled: busy,
                          onChange: event => setMergeBooks(event.target.checked),
                        }),
                        ' ' + t('mergeIntoBooks'),
                      ),
                      h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: () => setReport(null) }, t('planCancel')),
                      h('button', { type: 'button', className: 'dfl-btn is-primary', disabled: busy || !pickedCount, onClick: applyPicks }, t('applyPicked')),
                    ),
                  ),
                )
              : null,
          )
        }

        function AuditCard(props) {
          const [audit, setAudit] = React.useState(null)
          const [busy, setBusy] = React.useState(false)
          const [plan, setPlan] = React.useState(null)
          const [applied, setApplied] = React.useState(null)
          const [error, setError] = React.useState(null)

          const runAudit = async () => {
            setBusy(true)
            setError(null)
            try {
              const response = await fetch(API + '/audit', { credentials: 'same-origin', headers: { accept: 'application/json' } })
              if (!response.ok) throw new Error('HTTP ' + response.status)
              setAudit(await response.json())
            } catch (failure) {
              setError(String((failure && failure.message) || failure))
            } finally {
              setBusy(false)
            }
          }

          const openPlan = async () => {
            setBusy(true)
            setError(null)
            try {
              const response = await fetch(API + '/plan', { credentials: 'same-origin', headers: { accept: 'application/json' } })
              if (!response.ok) throw new Error('HTTP ' + response.status)
              setPlan(await response.json())
            } catch (failure) {
              setError(String((failure && failure.message) || failure))
            } finally {
              setBusy(false)
            }
          }

          const issues = audit && Array.isArray(audit.issues) ? audit.issues : null
          return h(
            'div',
            { className: 'dfl-card' },
            h(
              'div',
              { className: 'dfl-card-head' },
              h('h2', null, t('audit')),
              h(
                'div',
                { className: 'dfl-card-head-actions' },
                h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: runAudit }, t('auditRun')),
                h('button', { type: 'button', className: 'dfl-btn is-primary', disabled: busy, onClick: openPlan }, t('planRun')),
              ),
            ),
            audit && audit.summary
              ? h(
                  'p',
                  { className: 'dfl-hint' },
                  `${audit.books} ${t('books')} · ${audit.summary.warn} ${t('auditWarn')} · ${audit.summary.info} ${t('auditInfo')}` +
                    (audit.profile && audit.profile.latestUpdated ? ` · ${t('latestProgress')} ${audit.profile.latestUpdated}` : ''),
                )
              : h('p', { className: 'dfl-hint' }, t('planNote')),
            error ? h('p', { className: 'dfl-empty dfl-error' }, error) : null,
            issues && issues.length
              ? issues
                  .slice(0, 40)
                  .map((issue, index) =>
                    h(
                      'div',
                      { className: 'dfl-issue' + (issue.level === 'warn' ? ' is-warn' : ''), key: issue.kind + ':' + issue.file + ':' + index },
                      h('span', { className: 'dfl-pill' + (issue.level === 'warn' ? ' is-warn' : '') }, issue.kind),
                      h('span', { className: 'dfl-name' }, issue.file),
                      h('span', { className: 'dfl-muted' }, issue.detail),
                    ),
                  )
              : issues
                ? h('p', { className: 'dfl-empty' }, t('auditClean'))
                : null,
            applied && applied.changes && applied.changes.length
              ? h('p', { className: 'dfl-hint' }, `${t('fixDone')} ${applied.changes.length} · ${t('backup')} ${applied.backupDirectory || '—'}`)
              : null,
            plan
              ? h(FixModal, {
                  plan,
                  onClose: () => setPlan(null),
                  onApplied: result => {
                    setPlan(null)
                    setApplied(result)
                    props.reload()
                    runAudit()
                  },
                })
              : null,
          )
        }

        /* ------------------------------------------------------------- digest */

        function LessonCard(props) {
          const data = props.data || {}
          const conversations = data.conversations || { total: 0, readable: 0, activated: 0, stale: [] }
          const [plan, setPlan] = React.useState(null)
          const [busy, setBusy] = React.useState(false)
          const [note, setNote] = React.useState(null)
          const [error, setError] = React.useState(null)

          const run = async task => {
            setBusy(true)
            setError(null)
            try {
              await task()
            } catch (failure) {
              setError(String((failure && failure.message) || failure))
            } finally {
              setBusy(false)
            }
          }

          const buildPlan = () =>
            run(async () => {
              const outcome = await post('/digest', {})
              if (!outcome.ok) throw new Error(outcome.text || outcome.reason || '计划生成失败')
              setPlan(outcome)
              setNote(null)
            })

          const applyPlan = () =>
            run(async () => {
              const outcome = await post('/digest/promote', { confirm: true })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || '写入失败')
              setNote(
                `已写入 ${outcome.applied.reduce((sum, item) => sum + item.added, 0)} 条，涉及 ${outcome.applied.length} 册；备份 ${outcome.backup}`,
              )
              setPlan(null)
              if (props.reload) props.reload()
            })

          const prune = () =>
            run(async () => {
              const outcome = await post('/digest/prune', {})
              setNote(`已清理失效会话记录 ${outcome.removed.length} 条`)
              if (props.reload) props.reload()
            })

          const retire = () =>
            run(async () => {
              const outcome = await post('/digest/sync', { confirm: true })
              if (!outcome.ok) throw new Error(outcome.detail || outcome.reason || '迁移失败')
              setNote(outcome.moved ? `会话经验册已退役：${outcome.moved} → ${outcome.archived}` : outcome.reason || '无需迁移')
              if (props.reload) props.reload()
            })

          const stale = Array.isArray(conversations.stale) ? conversations.stale : []

          return h(
            'div',
            { className: 'dfl-card' },
            h(
              'div',
              { className: 'dfl-card-head' },
              h('h2', null, t('lessonsTitle')),
              h(
                'div',
                { className: 'dfl-card-head-actions' },
                h('button', { type: 'button', className: 'dfl-btn is-primary', disabled: busy, onClick: buildPlan }, t('lessonsRun')),
                plan && plan.pending ? h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: applyPlan }, t('lessonsApply')) : null,
                stale.length ? h('button', { type: 'button', className: 'dfl-btn', disabled: busy, onClick: prune }, t('lessonsPrune')) : null,
                h('button', { type: 'button', className: 'dfl-ghost', disabled: busy, onClick: retire }, t('lessonsRetire')),
              ),
            ),
            h(
              'p',
              { className: 'dfl-hint' },
              t('lessonsHint'),
            ),
            h(
              'div',
              { className: 'dfl-kv' },
              h('span', null, t('lessonsReadable') + '：', h('b', null, conversations.readable || 0), ' / ' + (conversations.total || 0)),
              h('span', null, t('lessonsActivated') + '：', h('b', null, conversations.activated || 0)),
              stale.length ? h('span', { className: 'dfl-pill is-warn' }, t('lessonsStale') + ' ' + stale.length) : null,
            ),
            plan
              ? h(
                  'div',
                  { className: 'dfl-plan' },
                  h(
                    'div',
                    { className: 'dfl-kv' },
                    h('span', null, t('lessonsMined') + '：', h('b', null, plan.lessons)),
                    h('span', null, t('lessonsPending') + '：', h('b', null, plan.pending)),
                    h('span', null, t('lessonsSkipped') + '：', h('b', null, plan.stale.length)),
                    h('span', null, t('lessonsOrphan') + '：', h('b', null, plan.unassigned.length)),
                  ),
                  plan.books.length
                    ? plan.books.map(bucket =>
                        h(
                          'div',
                          { className: 'dfl-row', key: bucket.file },
                          h('span', { className: 'dfl-name' }, bucket.file),
                          h(
                            'span',
                            { className: 'dfl-pill' },
                            bucket.items.reduce((sum, item) => sum + item.lessons.length, 0) + ' 条',
                          ),
                          h(
                            'span',
                            { className: 'dfl-hint' },
                            bucket.items.map(item => (item.action === 'append' ? '并入' : '新节') + '「' + item.heading + '」').join('、'),
                          ),
                        ),
                      )
                    : h('p', { className: 'dfl-hint' }, t('lessonsNothing')),
                  plan.newBooks.length
                    ? h('p', { className: 'dfl-hint' }, t('lessonsNewBook') + '：' + plan.newBooks.map(book => book.title + '（' + book.count + '）').join('、'))
                    : null,
                )
              : null,
            busy ? h('p', { className: 'dfl-hint' }, t('lessonsBusy')) : null,
            note ? h('p', { className: 'dfl-hint' }, note) : null,
            error ? h('p', { className: 'dfl-empty dfl-error' }, error) : null,
          )
        }

        function WorkflowCard(props) {
          const data = props.data
          const [busy, setBusy] = React.useState(false)
          const [error, setError] = React.useState(null)
          const [notice, setNotice] = React.useState(null)
          const [importPath, setImportPath] = React.useState('')
          const [id, setId] = React.useState('')
          const [title, setTitle] = React.useState('')
          const [entry, setEntry] = React.useState('')
          const workflows = data && Array.isArray(data.workflows) ? data.workflows : []
          const root = data && data.workflowRoot ? data.workflowRoot : ''

          const act = async (path, body, okText) => {
            setBusy(true)
            setError(null)
            setNotice(null)
            try {
              const result = await post(path, body)
              setNotice(okText || 'ok')
              props.reload()
              return result
            } catch (failure) {
              setError(String((failure && failure.message) || failure))
              return null
            } finally {
              setBusy(false)
            }
          }

          return h(
            'div',
            { className: 'dfl-card' },
            h('div', { className: 'dfl-card-head' }, h('h2', null, t('slots'))),
            root ? h('p', { className: 'dfl-hint dfl-mono' }, t('slotRoot') + ' ' + root) : null,
            error ? h('p', { className: 'dfl-empty dfl-error' }, error) : null,
            notice ? h('p', { className: 'dfl-hint' }, notice) : null,
            workflows.length
              ? workflows.map((workflow, index) =>
                  h(
                    'div',
                    { className: 'dfl-row', key: workflow.id + ':' + index },
                    h('span', { className: 'dfl-pill' + (workflow.ok ? ' is-on' : ' is-warn') }, workflow.id),
                    h('span', { className: 'dfl-name', title: workflow.directory }, workflow.title + (workflow.ok ? '' : ' — ' + t('slotBad'))),
                    workflow.entry ? h('span', { className: 'dfl-pill' }, workflow.entry) : null,
                    h('span', { className: 'dfl-pill' }, `${t('slotsFiles')} ${Array.isArray(workflow.files) ? workflow.files.length : 0}`),
                    h(
                      'button',
                      { type: 'button', className: 'dfl-ghost', disabled: busy, onClick: () => act('/workflows/remove', { id: workflow.id }, 'retired') },
                      t('slotRemove'),
                    ),
                  ),
                )
              : h('p', { className: 'dfl-empty' }, t('slotEmpty')),
            h(
              'div',
              { className: 'dfl-form' },
              h('input', {
                className: 'dfl-input',
                style: { flex: '1 1 260px' },
                placeholder: t('slotPath'),
                value: importPath,
                onChange: event => setImportPath(event.target.value),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dfl-btn',
                  disabled: busy || !importPath.trim(),
                  onClick: () => act('/workflows/import', { path: importPath.trim() }, 'imported').then(() => setImportPath('')),
                },
                t('slotImport'),
              ),
            ),
            h(
              'div',
              { className: 'dfl-form' },
              h('input', { className: 'dfl-input', placeholder: t('slotId'), value: id, onChange: event => setId(event.target.value) }),
              h('input', { className: 'dfl-input', placeholder: t('slotTitle'), value: title, onChange: event => setTitle(event.target.value) }),
              h('input', { className: 'dfl-input', placeholder: t('slotEntry'), value: entry, onChange: event => setEntry(event.target.value) }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dfl-btn is-primary',
                  disabled: busy || !id.trim(),
                  onClick: () =>
                    act('/workflows/create', { id: id.trim(), title: title.trim(), entry: entry.trim() }, 'created').then(result => {
                      if (result && result.ok) {
                        setId('')
                        setTitle('')
                        setEntry('')
                      }
                    }),
                },
                t('slotCreate'),
              ),
            ),
          )
        }

        /* ------------------------------------------------------ sidebar page */

        /**
         * One flash per click on any button/switch inside the container.
         * Uses the Web Animations API, so a React re-render that resets className
         * cannot cut the animation short.
         */
        function useClickFlash(ref) {
          React.useEffect(() => {
            const node = ref.current
            if (!node) return undefined
            const fire = event => {
              const origin = event.target
              const button = origin && origin.closest ? origin.closest('button, [role="switch"]') : null
              if (!button || !node.contains(button) || typeof button.animate !== 'function') return
              const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
              const frames = reduced
                ? [
                    { outline: '2px solid rgba(240,194,90,.9)', outlineOffset: '1px' },
                    { outline: '2px solid rgba(240,194,90,0)', outlineOffset: '1px' },
                  ]
                : [
                    { boxShadow: '0 0 0 0 rgba(240,194,90,0)', filter: 'brightness(1)' },
                    { boxShadow: '0 0 0 3px rgba(240,194,90,.85)', filter: 'brightness(1.16)' },
                    { boxShadow: '0 0 0 0 rgba(240,194,90,0)', filter: 'brightness(1)' },
                  ]
              try {
                button.animate(frames, { duration: reduced ? 600 : 460, easing: 'ease-out' })
              } catch {
                /* animation is a nicety, never a failure */
              }
            }
            node.addEventListener('click', fire, true)
            return () => node.removeEventListener('click', fire, true)
            // No dependency array: the node can appear after the first render (dock toggle).
          })
        }

        function MainPage() {
          const state = useStore()
          const pageRef = React.useRef(null)
          useClickFlash(pageRef)
          React.useEffect(() => {
            store.load(null)
          }, [])
          const data = state.data
          const knowledgeBase = (data && data.knowledgeBase) || null
          const books = knowledgeBase && Array.isArray(knowledgeBase.books) ? knowledgeBase.books : []
          const sessions = data && Array.isArray(data.sessions) ? data.sessions : []
          const missingVersion = knowledgeBase && Array.isArray(knowledgeBase.missingVersion) ? knowledgeBase.missingVersion : []
          const listed = books.filter(book => !book.index)
          const reload = () => store.load(store.lastSession)

          return h(
            'div',
            { className: 'dfl-page', ref: pageRef },
            h('style', null, CSS),
            h(
              'div',
              { className: 'dfl-inner' },
              h(
                'div',
                { className: 'dfl-head' },
                h(Mark, { size: 26 }),
                h(
                  'div',
                  { className: 'dfl-head-main' },
                  h('h1', null, t('title')),
                  h('p', { className: 'dfl-sub' }, t('subtitle')),
                ),
                h(
                  'div',
                  { className: 'dfl-head-actions' },
                  h('span', { className: 'dfl-pill' + (sessions.length ? ' is-on' : '') }, t('sessions') + ' ' + sessions.length),
                  h('button', { type: 'button', className: 'dfl-ghost', onClick: reload }, t('refresh')),
                ),
              ),
              state.error ? h('p', { className: 'dfl-empty dfl-error' }, t('failed') + state.error) : null,
              !data && state.loading ? h('p', { className: 'dfl-empty' }, t('loading')) : null,
              h(UpdateCard, { reload }),
              h(LibraryCard, { data, reload }),
              h(
                'div',
                { className: 'dfl-card' },
                h('h2', null, t('knowledgeBase')),
                h(
                  'div',
                  { className: 'dfl-kv' },
                  h('span', null, t('path') + '：', h('b', { className: 'dfl-mono' }, knowledgeBase ? knowledgeBase.path : '—')),
                  h('span', null, t('found') + '：', h('b', null, knowledgeBase && knowledgeBase.exists ? '✓' : '✗')),
                  h('span', null, t('books') + '：', h('b', null, String(listed.length))),
                  h('span', null, t('missingVersion') + '：', h('b', null, missingVersion.length ? missingVersion.join('、') : t('none'))),
                ),
                knowledgeBase && !knowledgeBase.exists
                  ? h(
                      'p',
                      { className: 'dfl-empty' },
                      t('missing') + ' — ' + t('setPath') + '：' + (Array.isArray(knowledgeBase.candidates) ? knowledgeBase.candidates.join('  ·  ') : ''),
                    )
                  : null,
                listed.length
                  ? listed.map((book, index) =>
                      h(
                        'div',
                        { className: 'dfl-row', key: book.file || index },
                        h('span', { className: 'dfl-num' }, book.number === null || book.number === undefined ? '--' : String(book.number).padStart(2, '0')),
                        h('span', { className: 'dfl-name', title: book.file }, book.title),
                        h('span', { className: 'dfl-pill' + (book.version ? '' : ' is-warn') }, book.version ? 'v' + book.version : t('missingVersion')),
                        h('span', { className: 'dfl-pill' }, book.updated || '—'),
                        h('span', { className: 'dfl-pill' }, String(book.lines)),
                      ),
                    )
                  : h('p', { className: 'dfl-empty' }, knowledgeBase && knowledgeBase.exists ? t('none') : t('missing')),
              ),
              h(AuditCard, { reload }),
              h(LessonCard, { data, reload }),
              h(WorkflowCard, { data, reload }),
              h(
                'div',
                { className: 'dfl-card' },
                h('h2', null, t('sessions')),
                sessions.length
                  ? sessions.map((entry, index) =>
                      h(
                        'div',
                        { className: 'dfl-row', key: entry.id || index },
                        h('span', { className: 'dfl-name dfl-mono', title: entry.id }, entry.id),
                        h('span', { className: 'dfl-pill' }, t('since') + ' ' + formatTime(entry.since)),
                        h('button', { type: 'button', className: 'dfl-ghost', onClick: () => store.toggle(entry.id, false) }, t('turnOff')),
                      ),
                    )
                  : h('p', { className: 'dfl-empty' }, t('sessionsEmpty')),
              ),
            ),
          )
        }

        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                { name: 'sidebar.panellist', id: PANEL, order: 24, label: () => t('title'), locale: NS },
                props => h(Mark, { size: props && props.size ? props.size : 20 }),
              ),
            ),
          'defilade: sidebar entry',
        )

        ctx.effect(
          () =>
            ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL, locale: NS }, MainPage)),
          'defilade: main panel',
        )

        ctx.effect(
          () =>
            ctx.slots.inject('conversation.input.dock', () =>
              ctx.slots.register({ name: 'conversation.input.dock', id: 'defilade-toggle', order: 5, locale: NS }, ToggleRow),
            ),
          'defilade: composer toggle',
        )
      },
    }
  },
})
