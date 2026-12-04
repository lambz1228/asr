import { request } from '../../utils/request'
import { getMe, isManagerRole, currentRole } from '../../utils/auth'
import {
  startRecord,
  stopRecord,
  stopAsInterrupted,
  pauseRecord,
  resumeRecord,
  RecordResult
} from '../../utils/recorder'
import { saveAndUpload } from '../../utils/uploader'
import { ensurePrivacyAuthorize, openPrivacyContract } from '../../utils/privacy'
import { takePendingTask, TAB, syncTabBar } from '../../utils/nav'
import { cachedFetch, invalidateWorkData, readCache, KEY, TTL_DATA } from '../../utils/cache'

// 队列中的一条任务（来自 GET /tasks）
interface QItem {
  id: string
  text: string
  textId: string
  pkgId: string
  pkgName: string
  status: string
  version: number
  rejectReason: string | null
}

// 与 recorder 的最大时长一致（10 分钟）
const MAX_SECONDS = 600

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

Page({
  data: {
    // 仅「首次进入且无缓存」时铺骨架：有缓存时队列直接渲染，切 tab 不闪
    skeleton: false,
    index: 0,
    total: 0,
    current: null as QItem | null,
    // 队列为空（无任务可采）时展示空态
    empty: false,
    // 信息条
    speaker: '',
    // 录音状态
    recording: false,
    paused: false,
    recorded: false,
    interrupted: false,
    playing: false,
    audioPath: '',
    elapsed: 0,
    timerText: '00:00',
    recLabel: '点击录音',
    // 已录过则提示会替换旧录音（version > 0）
    replacing: false,
    version: 1,
    // 切任务时文本区的滑入方向类（成对交替，强制重放动画）
    slideCls: 's-r1',
    // 面板内瞬时提示（如「上传成功」）
    toast: '',
    statusText: ''
  },
  audioCtx: null as any,
  timer: null as any,
  appHideHandler: null as any,
  // 全量队列存实例属性：上千条任务不进 setData 通道，只把当前这条放 data
  allQueue: [] as QItem[],
  rendered: false,
  initialTaskId: '',
  fallbackText: '',
  fallbackVersion: 0,
  // 判定为「管理员误入」并已弹走：之后不再拉队列、不铺骨架
  blocked: false,

  onLoad(options: any) {
    // 本页只服务采集员。角色是同步可读的（app.globalData.role / Storage，
    // 见 utils/auth.ts#currentRole），所以能在**第一帧渲染之前**就把管理员弹走，
    // 不会先闪一帧采集员版式再跳 —— 那一下闪烁正是「UI 切换混乱」的观感来源。
    if (isManagerRole(currentRole())) {
      this.bounceToTasks()
      return
    }
    // tab 页进入时无参数；带参数的旧入口（列表页 navigateTo）仍兼容
    this.initialTaskId = options.taskId || ''
    this.fallbackText = decodeURIComponent(options.text || '')
    this.fallbackVersion = Number(options.version || 0)
    this.loadIdentity()
    // 仅「切到后台 / 锁屏」视为中断（微信录音在后台不可靠，方案 §3）；
    // 切换底部 tab 只隐藏页面、小程序仍在前台，录音可继续，故不按中断处理
    this.appHideHandler = () => {
      if (this.data.recording) {
        stopAsInterrupted()
        this.setData({ statusText: '已切到后台，录音中断' })
      }
    }
    wx.onAppHide(this.appHideHandler)
  },
  // 本页是 tab 页：每次回到本页都同步一次队列（录音中不打扰）
  onShow() {
    syncTabBar(this)
    if (this.blocked) return
    if (this.data.recording) return
    this.syncQueue()
  },
  onPullDownRefresh() {
    wx.stopPullDownRefresh()
    if (this.blocked || this.data.recording) return
    invalidateWorkData()
    this.syncQueue()
  },
  onUnload() {
    if (this.data.recording) stopRecord()
    this.clearTimer()
    this.stopPlay()
    if (this.appHideHandler) wx.offAppHide(this.appHideHandler)
  },

  async loadIdentity() {
    try {
      const me = await getMe()
      // 兜底：onLoad 的同步判断可能撞上「角色还没写下来」的时机，这里补一刀
      if (isManagerRole(me.role)) {
        this.blocked = true
        this.bounceToTasks()
        return
      }
      this.setData({ speaker: me.userId || '' })
    } catch {
      this.setData({ speaker: '' })
    }
  },

  // 管理员不该出现在本页 —— 他的导航里只有「任务管理 / 个人中心」。
  // 正常路径进不来，但页面栈可能被恢复（DevTools 保留页面栈 / 热重载 /
  // 演示切身份后回到旧页）。这时候最糟的做法是停在「当前身份无需采集」的空态上：
  // 页面本身是采集员的版式、导航栏写着「语言采集」，管理员会以为自己走错了地方
  // —— 这正是「UI 切换混乱」的观感来源。直接弹回「任务管理」才是唯一正确答案。
  bounceToTasks() {
    this.blocked = true
    wx.switchTab({
      url: TAB.home,
      // 兜底：极端情况下 switchTab 失败（并发切换等），用 reLaunch 硬回首页
      fail: () => wx.reLaunch({ url: TAB.home })
    })
  },

  // 同步「我的任务」队列，并定位到需要采集的那一条：
  //   优先取首页 / 学习资源页跨 tab 传入的待录任务，其次取本页首次进入时的参数
  //
  // 走缓存：首页 / 学习资源页刚拉过的 /tasks 在这里直接命中，
  // 来回切 tab 只有首次会真的发请求；旧值时后台静默刷新队列内容。
  async syncQueue() {
    const pending = takePendingTask()
    if (!this.rendered && readCache(KEY.me) === null) this.setData({ skeleton: true })
    try {
      const r = await cachedFetch<{ list: QItem[] }>(
        KEY.tasks,
        TTL_DATA,
        () => request<{ list: QItem[] }>({ url: '/tasks' }),
        // 后台刷新只更新队列数据，不重定位、不打断已录未提交的音频。
        // 注意：这条回调是异步的，onShow / onPullDownRefresh 里的 recording 守卫
        // 拦不住它 —— 若它在用户点下录音之后才返回，重定位会清空录音区而底层
        // recorderManager 仍在录音，UI 与录音实体脱节。所以录音中只静默更新
        // 全量队列，不动 UI、不重定位。
        (fresh) => {
          const list = (fresh && fresh.list) || []
          if (this.data.recording) {
            this.allQueue = list
            return
          }
          this.applyQueue(list, '')
        }
      )
      this.applyQueue(r.data.list || [], pending)
    } catch (e: any) {
      this.setData({ statusText: '任务加载失败，可下拉重试' })
      if (!this.allQueue.length) this.applyFallback()
    } finally {
      this.markRendered()
    }
  },

  markRendered() {
    if (this.rendered) {
      if (this.data.skeleton) this.setData({ skeleton: false })
      return
    }
    this.rendered = true
    this.setData({ skeleton: false })
  },

  // 应用一份队列：全量存实例属性，data 里只留 total 与当前条目
  applyQueue(list: QItem[], pending: string) {
    this.allQueue = list
    if (!list.length) {
      if (!this.data.total) this.applyFallback()
      else this.setData({ total: 0 })
      return
    }
    const current = this.data.current
    // 首次定位用的入口参数只生效一次，避免后续回到本页反复跳回旧任务
    const targetId = pending || this.initialTaskId || (current ? current.id : '')
    this.initialTaskId = ''
    this.setData({ total: list.length, empty: false })

    const idx = targetId ? list.findIndex((x) => x.id === targetId) : -1
    const curIdx = current ? list.findIndex((x) => x.id === current.id) : -1
    if (idx >= 0) {
      // 目标就是当前这条时只刷新数据，避免重置已录未提交的音频
      if (current && current.id === targetId) this.refreshCurrent(idx)
      else this.applyTask(idx)
    } else if (curIdx >= 0) {
      this.refreshCurrent(curIdx)
    } else {
      this.applyTask(0)
    }
  },

  // 列表数据变化但保留当前选中项与录音状态（如任务被退回后重新拉取）
  refreshCurrent(i: number) {
    const item = this.allQueue[i]
    if (!item) return
    this.setData({
      index: i,
      current: item,
      replacing: (item.version || 0) > 0,
      statusText: item.rejectReason ? '该任务曾被退回，请按退回原因重录' : this.data.statusText
    })
  },

  // 兜底：/tasks 未含该任务（或加载失败）且由旧入口带参进入时，用参数构造单条队列
  applyFallback(list?: QItem[]) {
    if (list && list.length) {
      this.applyTask(0)
      return
    }
    if (!this.initialTaskId) {
      // 无任务可采（未分配 / 管理员身份）：展示空态，不构造假任务
      this.allQueue = []
      this.setData({ total: 0, current: null, index: 0, empty: true })
      return
    }
    const single: QItem = {
      id: this.initialTaskId,
      text: this.fallbackText,
      textId: '',
      pkgId: '',
      pkgName: '',
      status: 'claimed',
      version: this.fallbackVersion,
      rejectReason: null
    }
    this.allQueue = [single]
    this.setData({ total: 1, empty: false })
    this.applyTask(0)
  },

  // 切换到第 i 条：重置录音区状态
  applyTask(i: number) {
    const item = this.allQueue[i]
    if (!item) return
    this.stopPlay()
    this.clearTimer()
    // 向后翻（下一条）从右侧滑入，向前翻（上一条）从左侧滑入；
    // 两个类名交替使用，保证连续同向切换时动画也会重放
    const dir = i < this.data.index ? 'l' : 'r'
    const next = this.data.slideCls === `s-${dir}1` ? `s-${dir}2` : `s-${dir}1`
    this.setData({
      index: i,
      current: item,
      slideCls: next,
      replacing: (item.version || 0) > 0,
      version: (item.version || 0) + 1,
      recording: false,
      paused: false,
      recorded: false,
      interrupted: false,
      audioPath: '',
      playing: false,
      elapsed: 0,
      timerText: '00:00',
      recLabel: '点击录音',
      toast: '',
      statusText: item.rejectReason ? '该任务曾被退回，请按退回原因重录' : ''
    })
  },

  // 切换任务前的守卫：录音中禁止切换；已录未提交需二次确认
  async guardSwitch(): Promise<boolean> {
    if (this.data.recording) {
      wx.showToast({ title: '请先停止当前录音', icon: 'none' })
      return false
    }
    if (this.data.recorded) {
      return await new Promise<boolean>((resolve) => {
        wx.showModal({
          title: '放弃当前录音？',
          content: '这段录音尚未提交，切换任务会丢失它。',
          confirmText: '放弃并切换',
          cancelText: '留在本页',
          success: (r) => resolve(!!r.confirm),
          fail: () => resolve(false)
        })
      })
    }
    return true
  },
  async onPrev() {
    if (this.data.index <= 0) return
    if (!(await this.guardSwitch())) return
    this.applyTask(this.data.index - 1)
  },
  async onNext() {
    if (this.data.index >= this.data.total - 1) return
    if (!(await this.guardSwitch())) return
    this.applyTask(this.data.index + 1)
  },

  // ---- 计时器 ----
  startTimer() {
    this.clearTimer()
    this.timer = setInterval(() => {
      if (this.data.recording && !this.data.paused) {
        const e = this.data.elapsed + 1
        this.setData({ elapsed: e, timerText: fmtClock(e) })
        if (e >= MAX_SECONDS) {
          wx.showToast({ title: '已达最长时长，自动停止', icon: 'none' })
          stopRecord()
        }
      }
    }, 1000)
  },
  clearTimer() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  },

  async onToggleRecord() {
    // 录音中再次点击 = 停止录音（结果由 startRecord 的 Promise 在 onStop 时返回）
    if (this.data.recording) {
      stopRecord()
      return
    }

    // 合规：录音属隐私接口，开始前先过微信平台隐私授权
    const authorized = await ensurePrivacyAuthorize()
    if (!authorized) {
      wx.showModal({
        title: '需要隐私授权',
        content:
          '录音前需先同意微信《用户隐私保护指引》。可点击「查看协议」了解详情，同意后再点击开始录音。',
        confirmText: '查看协议',
        cancelText: '取消',
        success: (r) => {
          if (r.confirm) openPrivacyContract()
        }
      })
      return
    }

    this.setData({
      recording: true,
      paused: false,
      recorded: false,
      interrupted: false,
      audioPath: '',
      elapsed: 0,
      timerText: '00:00',
      recLabel: '点击停止',
      toast: '',
      statusText: '录音中，请朗读上方文本'
    })
    this.startTimer()
    try {
      const result: RecordResult = await startRecord({
        sampleRate: 16000,
        numberOfChannels: 1,
        format: 'aac'
      })
      this.clearTimer()
      const sec = Math.round((result.duration || 0) / 1000)
      const interrupted = !!result.interrupted
      this.setData({
        recorded: !!result.tempFilePath,
        audioPath: result.tempFilePath,
        recording: false,
        paused: false,
        interrupted,
        elapsed: sec,
        timerText: fmtClock(sec),
        recLabel: interrupted ? '已中断，建议重录' : '点击重录',
        statusText: interrupted
          ? '录音被打断（来电 / 切后台），内容可能不完整，建议清除重录'
          : `录音完成（${sec} 秒），可试听后保存提交`
      })
    } catch (e: any) {
      this.clearTimer()
      this.setData({
        recording: false,
        paused: false,
        recLabel: '点击录音',
        statusText: '录音失败，请检查麦克风权限'
      })
      const msg: string = (e && (e.errMsg || e.message)) || ''
      if (msg.indexOf('auth') >= 0 || msg.indexOf('permission') >= 0 || msg.indexOf('deny') >= 0) {
        wx.showModal({
          title: '需要麦克风权限',
          content: '请在「设置」中开启麦克风权限后重试。',
          confirmText: '去设置',
          success: (r) => {
            if (r.confirm) wx.openSetting({})
          }
        })
      } else {
        wx.showToast({ title: '录音失败，请重试', icon: 'none' })
      }
    }
  },

  // 暂停 / 继续：暂停期间已录内容保留
  onTogglePause() {
    if (!this.data.recording) return
    if (this.data.paused) {
      resumeRecord()
      this.setData({ paused: false, statusText: '录音中，请朗读上方文本' })
    } else {
      pauseRecord()
      this.setData({ paused: true, statusText: '已暂停，点「继续」接着录' })
    }
  },

  // ---- 试听 ----
  stopPlay() {
    if (this.audioCtx) {
      try {
        this.audioCtx.stop()
        this.audioCtx.destroy()
      } catch {}
      this.audioCtx = null
    }
    if (this.data.playing) this.setData({ playing: false })
  },
  onPlay() {
    if (this.data.playing) {
      this.stopPlay()
      return
    }
    const ctx = wx.createInnerAudioContext()
    ctx.src = this.data.audioPath
    ctx.onPlay(() => this.setData({ playing: true }))
    ctx.onEnded(() => this.setData({ playing: false }))
    ctx.onError(() => {
      this.setData({ playing: false })
      wx.showToast({ title: '播放失败', icon: 'none' })
    })
    ctx.play()
    this.audioCtx = ctx
  },

  onRerecord() {
    this.stopPlay()
    this.setData({
      recorded: false,
      audioPath: '',
      interrupted: false,
      elapsed: 0,
      timerText: '00:00',
      recLabel: '点击录音',
      statusText: ''
    })
  },

  flashToast(text: string) {
    this.setData({ toast: text })
    setTimeout(() => this.setData({ toast: '' }), 1600)
  },

  // 提交成功后：还有下一条就自动切过去（连续采集）；否则提示本队列已完成
  // 本页是 tab 页，不能 navigateBack，改为留在本页并引导回首页看进度
  advanceOrBack() {
    const i = this.data.index
    if (i + 1 < this.allQueue.length) {
      this.applyTask(i + 1)
      return
    }
    this.setData({
      recording: false,
      statusText: '本队列已全部提交，可在「首页」查看进度与审核结果'
    })
    wx.showToast({ title: '本队列已完成', icon: 'none' })
  },

  onGoHome() {
    wx.switchTab({ url: TAB.home })
  },

  async onSubmit() {
    if (!this.data.recorded) {
      wx.showToast({ title: '请先完成录音', icon: 'none' })
      return
    }
    // 被打断的录音可能不完整，提交前二次确认，避免不合格音频进入审核（方案 §3）
    if (this.data.interrupted) {
      const proceed = await new Promise<boolean>((resolve) => {
        wx.showModal({
          title: '录音曾被打断',
          content: '这段录音在录制过程中被来电或切后台打断，内容可能不完整，建议重录后再提交。',
          confirmText: '仍然提交',
          cancelText: '重新录制',
          success: (r) => resolve(!!r.confirm),
          fail: () => resolve(false)
        })
      })
      if (!proceed) {
        this.onRerecord()
        return
      }
    }

    const cur = this.data.current as QItem
    wx.showLoading({ title: '上传中' })
    try {
      await saveAndUpload(
        cur.id,
        cur.textId || cur.id,
        this.data.audioPath,
        this.data.version,
        this.data.interrupted
      )
      wx.hideLoading()
      // 本地队列状态同步（队列本体在实例属性上，不进 setData），避免自动跳到下一条后
      // 再切回来仍是旧的；同时让首页 / 学习资源页的缓存失效，回去能看到新状态
      const q = this.allQueue.slice()
      if (q[this.data.index]) {
        q[this.data.index] = {
          ...q[this.data.index],
          status: 'uploaded',
          version: this.data.version
        }
      }
      this.allQueue = q
      invalidateWorkData()
      this.setData({
        current: q[this.data.index] || this.data.current,
        recLabel: '已提交',
        statusText: '上传成功'
      })
      this.flashToast('上传成功')
      wx.showToast({ title: '上传成功', icon: 'success' })
      setTimeout(() => this.advanceOrBack(), 900)
    } catch (e: any) {
      wx.hideLoading()
      if (e && e.needConsent) {
        // 后端门禁：需先签署单独的语音信息同意书
        wx.showModal({
          title: '需签署同意书',
          content: '上传前需先签署单独的《语音信息同意书》。是否前往签署？',
          confirmText: '去签署',
          success: (r) => {
            if (r.confirm) wx.navigateTo({ url: '/pages/consent/consent' })
          }
        })
        return
      }
      // 4xx（越权 / 超限 / 任务不存在）重试也不会成功，直接显示后端原因；
      // 网络类失败才提示「已存入本地待重试」。
      const msg = (e && e.message) || ''
      const nonRetryable = !!e && [400, 403, 404, 413].indexOf(e.statusCode) >= 0
      const tip = nonRetryable ? msg || '上传被拒绝' : '上传失败，已存入本地待重试'
      this.setData({ statusText: tip })
      wx.showToast({ title: tip, icon: 'none' })
    }
  }
})
