// RecordsPage.tsx 定时任务执行记录：签到 / 猫猫旅行 / token 保活。
//
// 数据源是网关的 /v1/records —— 这些任务原先只打 stdout，容器日志一滚动就
// 查不到，重启也没了。现在持久化到网关的 data 目录，面板可回溯。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, ApiError } from '../api'
import type { RecordEntry, RecordsResponse, SessionInfo } from '../types'
import { Alert, Empty, fmtNum, Spinner } from '../ui'

/** 任务类型的中文名与图标。 */
const KIND_META: Record<string, { label: string; icon: string }> = {
  checkin: { label: '签到', icon: '✅' },
  travel: { label: '猫猫旅行', icon: '🐱' },
  keepalive: { label: 'Token 保活', icon: '🔑' },
}

/** 结果的中文名与配色。 */
const STATUS_META: Record<string, { label: string; cls: string }> = {
  ok: { label: '成功', cls: 'text-ok' },
  skipped: { label: '跳过', cls: 'text-dim' },
  failed: { label: '失败', cls: 'text-danger' },
}

/** 旅行动作的中文名。 */
const ACTION_META: Record<string, string> = {
  depart: '派出',
  claim: '领奖',
  adopt: '领养',
  skip: '跳过',
}

function fmtTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 相对时间（多久之前）。 */
function fmtAgo(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const sec = Math.floor((Date.now() - d.getTime()) / 1000)
  if (sec < 60) return '刚刚'
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`
  return `${Math.floor(sec / 86400)} 天前`
}

export default function RecordsPage({ session }: { session: SessionInfo }) {
  const [data, setData] = useState<RecordsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [running, setRunning] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const r = await api.records({ kind: kind || undefined, limit: 300 })
        setData(r)
        setError(null)
      } catch (err) {
        setError(err instanceof ApiError ? err.message : '加载执行记录失败')
      } finally {
        setLoading(false)
      }
    },
    [kind],
  )

  useEffect(() => {
    void load()
  }, [load])

  // 任务执行是异步的（触发后后台跑），15 秒刷新能及时看到结果。
  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      void load(true)
    }, 15_000)
    return () => clearInterval(timer)
  }, [autoRefresh, load])

  const trigger = async (k: string) => {
    setRunning(k)
    setNotice(null)
    setError(null)
    try {
      const r = await api.runTask(k)
      setNotice(r.message || '已触发')
      // 留时间让任务跑起来，再刷新看结果。
      await new Promise((res) => setTimeout(res, 2500))
      await load(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '触发失败')
    } finally {
      setRunning(null)
    }
  }

  /** 前端筛选（状态 + 搜索）：网关只按 kind 过滤，其余在本地做。 */
  const rows = useMemo(() => {
    const list = [...(data?.items ?? [])]
    const kw = q.trim().toLowerCase()
    return list.filter((e) => {
      if (status && e.status !== status) return false
      if (kw) {
        const hay = `${e.uid} ${e.nickname ?? ''} ${e.message ?? ''} ${e.action ?? ''}`.toLowerCase()
        if (!hay.includes(kw)) return false
      }
      return true
    })
  }, [data, status, q])

  if (loading && !data) return <Spinner label="正在加载执行记录…" />

  if (data && !data.enabled) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1>执行记录</h1>
            <p>签到、猫猫旅行与 token 保活的执行历史</p>
          </div>
        </div>
        <Alert kind="warn">
          <strong>网关未启用执行记录。</strong>
          <div style={{ marginTop: 4 }}>
            {data.message || '请在网关配置中设置 server.records_enabled=true'}
          </div>
        </Alert>
      </>
    )
  }

  const s = data?.summary

  return (
    <>
      <div className="page-head">
        <div>
          <h1>执行记录</h1>
          <p>
            签到、猫猫旅行与 token 保活的历史结果
            {data && (
              <span className="text-faint"> · 网关保留最近 {fmtNum(data.stored)} 条</span>
            )}
          </p>
        </div>
        <div className="page-actions">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            自动刷新（15s）
          </label>
          <button className="btn" onClick={() => void load()} disabled={loading}>
            {loading ? <Spinner /> : '🔄'} 刷新
          </button>
        </div>
      </div>

      {notice && (
        <Alert kind="ok" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert kind="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {/* 汇总卡片 */}
      {s && (
        <div className="grid grid-stats" style={{ marginBottom: 16 }}>
          <Stat label="记录总数" value={fmtNum(s.total)} sub={`保留 ${fmtNum(data?.stored ?? 0)} 条`} />
          <Stat
            label="今日成功"
            value={fmtNum(s.today_ok)}
            sub={s.today_failed > 0 ? `失败 ${s.today_failed}` : '无失败'}
            tone={s.today_failed > 0 ? 'warn' : 'ok'}
          />
          <Stat
            label="今日获得积分"
            value={fmtNum(s.today_reward)}
            sub="旅行领奖 + 领养奖励"
            tone={s.today_reward > 0 ? 'ok' : undefined}
          />
          <Stat
            label="最近执行"
            value={s.latest_at ? fmtAgo(s.latest_at) : '—'}
            sub={s.latest_at ? fmtTime(s.latest_at) : '还没有记录'}
          />
        </div>
      )}

      {/* 手动触发 */}
      <div className="card">
        <div className="card-head">
          <h2>手动执行</h2>
          <span className="hint">平时按计划自动跑，这里可立即触发一次（会真实调用上游）</span>
        </div>
        <div className="page-actions">
          {(['checkin', 'travel', 'keepalive'] as const).map((k) => (
            <button
              key={k}
              className="btn"
              onClick={() => void trigger(k)}
              disabled={running !== null || session.read_only}
              title={session.read_only ? '只读模式' : `立即执行一次${KIND_META[k].label}`}
            >
              {running === k ? <Spinner /> : KIND_META[k].icon} 立即{KIND_META[k].label}
            </button>
          ))}
        </div>
        {session.read_only && (
          <div className="desc" style={{ marginTop: 8 }}>
            服务端已开启只读模式，手动触发已禁用。
          </div>
        )}
      </div>

      {/* 记录列表 */}
      <div className="card">
        <div className="card-head">
          <h2>执行记录</h2>
          <div className="page-actions">
            <input
              type="text"
              placeholder="搜索昵称 / UID / 说明…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              style={{ width: 190 }}
            />
            <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: 130 }}>
              <option value="">全部任务</option>
              <option value="checkin">签到</option>
              <option value="travel">猫猫旅行</option>
              <option value="keepalive">Token 保活</option>
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 110 }}>
              <option value="">全部结果</option>
              <option value="ok">成功</option>
              <option value="skipped">跳过</option>
              <option value="failed">失败</option>
            </select>
          </div>
        </div>

        {rows.length === 0 ? (
          <Empty>
            {(data?.items ?? []).length === 0 ? '还没有执行记录' : '没有符合筛选条件的记录'}
            <div style={{ marginTop: 6, fontSize: 12 }}>
              定时任务在签到时点（默认 9/21 点）与保活时点（22 点）自动执行；
              也可以用上面的「立即执行」按钮手动跑一次。
            </div>
          </Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>任务</th>
                  <th>结果</th>
                  <th>账号</th>
                  <th>说明</th>
                  <th className="num">奖励</th>
                  <th className="num">余额</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e, i) => (
                  <Row key={`${e.at}-${e.uid}-${i}`} e={e} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>说明</h2>
        </div>
        <dl className="kv">
          <dt>数据来源</dt>
          <dd>
            记录由<strong>网关</strong>在执行定时任务时写入（持久化到网关的 data 目录），
            因此重启不丢。面板只负责展示。
          </dd>
          <dt>「跳过」是什么意思</dt>
          <dd>
            不算失败。例如：今日已签到、猫正在旅行途中、今日已派出过、
            领养条件未满足（需至少一次对话）—— 这些都属正常情况。
          </dd>
          <dt>为什么有些账号余额是 —</dt>
          <dd>
            该任务不涉及余额（如 token 保活），或查询余额失败。签到成功会显示当时的余额。
          </dd>
          <dt>奖励</dt>
          <dd>
            猫猫旅行的领奖金额，以及首次领养的一次性 +300 积分。
          </dd>
        </dl>
      </div>
    </>
  )
}

function Row({ e }: { e: RecordEntry }) {
  const k = KIND_META[e.kind] ?? { label: e.kind, icon: '·' }
  const st = STATUS_META[e.status] ?? { label: e.status, cls: '' }
  return (
    <tr>
      <td style={{ whiteSpace: 'nowrap' }} className="text-dim">
        <div style={{ fontSize: 12.5 }}>{fmtTime(e.at)}</div>
        <div className="text-faint" style={{ fontSize: 11 }}>
          {fmtAgo(e.at)}
        </div>
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {k.icon} {k.label}
        {e.action && (
          <span className="text-faint" style={{ fontSize: 11, marginLeft: 4 }}>
            {ACTION_META[e.action] ?? e.action}
          </span>
        )}
      </td>
      <td className={st.cls} style={{ whiteSpace: 'nowrap' }}>
        {st.label}
      </td>
      <td>
        <div style={{ fontSize: 12.5 }}>{e.nickname || '—'}</div>
        <div className="mono text-faint" style={{ fontSize: 11 }}>
          {e.uid.slice(0, 8)}
        </div>
      </td>
      <td style={{ fontSize: 12.5 }}>{e.message || '—'}</td>
      <td className="num">{e.reward ? <span className="text-warn">+{fmtNum(e.reward)}</span> : '—'}</td>
      <td className="num">{e.credits >= 0 ? fmtNum(e.credits) : <span className="text-faint">—</span>}</td>
    </tr>
  )
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: string
  sub?: string
  tone?: 'ok' | 'warn' | 'danger'
}) {
  const cls = tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : tone === 'danger' ? 'text-danger' : ''
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value small ${cls}`}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}
