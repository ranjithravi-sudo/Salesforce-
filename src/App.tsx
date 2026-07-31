import { useEffect, useMemo, useState } from 'react'
import './App.css'
import { formatClock, formatRelative } from './lib/time'
import type { FilterKey, QueueResponse, QueueTicket } from './types'

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'All in queue' },
  { key: 'needs_reply', label: 'Customer replied' },
  { key: 'jira_updates', label: 'Jira to communicate' },
  { key: 'awaiting_customer', label: 'Awaiting customer' },
  { key: 'stale', label: 'Stale' },
]

function matchesFilter(ticket: QueueTicket, filter: FilterKey): boolean {
  if (filter === 'all') return true
  if (filter === 'needs_reply') return ticket.hasUnreadCustomerUpdate
  if (filter === 'jira_updates') return Boolean(ticket.jira?.needsCustomerCommunication)
  if (filter === 'awaiting_customer') {
    return ticket.attentionReasons.includes('awaiting_customer')
  }
  return ticket.attentionReasons.includes('stale')
}

function priorityClass(priority: QueueTicket['priority']): string {
  return `priority priority-${priority.toLowerCase()}`
}

function App() {
  const [data, setData] = useState<QueueResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<FilterKey>('all')
  const [query, setQuery] = useState('')

  async function loadQueue() {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/queue')
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string
        } | null
        throw new Error(body?.error || `Request failed (${response.status})`)
      }
      const json = (await response.json()) as QueueResponse
      setData(json)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load queue')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadQueue()
    const timer = window.setInterval(() => void loadQueue(), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const visibleTickets = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.tickets.filter((ticket) => {
      if (!matchesFilter(ticket, filter)) return false
      if (!q) return true
      const haystack = [
        ticket.caseNumber,
        ticket.subject,
        ticket.accountName,
        ticket.contactName,
        ticket.jira?.key || '',
        ticket.status,
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [data, filter, query])

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-block">
          <p className="brand">Interface Support Queue</p>
          <h1>My Salesforce ticket radar</h1>
          <p className="lede">
            Track customer replies and linked Jira status changes that need a
            customer update — without opening every case.
          </p>
        </div>
        <div className="topbar-actions">
          <div className={`mode-pill mode-${data?.mode || 'demo'}`}>
            {data?.mode === 'live' ? 'Live Salesforce' : 'Demo data'}
          </div>
          <button type="button" className="refresh-btn" onClick={() => void loadQueue()}>
            Refresh
          </button>
        </div>
      </header>

      {data?.notes?.length ? (
        <div className="notes" role="status">
          {data.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      ) : null}

      <section className="stats" aria-label="Queue summary">
        <article>
          <span>In queue</span>
          <strong>{data?.stats.total ?? '—'}</strong>
        </article>
        <article className="stat-alert">
          <span>Customer replied</span>
          <strong>{data?.stats.needsReply ?? '—'}</strong>
        </article>
        <article className="stat-jira">
          <span>Jira to communicate</span>
          <strong>{data?.stats.jiraUpdates ?? '—'}</strong>
        </article>
        <article>
          <span>Awaiting customer</span>
          <strong>{data?.stats.awaitingCustomer ?? '—'}</strong>
        </article>
      </section>

      <section className="controls">
        <div className="filters" role="tablist" aria-label="Queue filters">
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              className={filter === item.key ? 'filter active' : 'filter'}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="search">
          <span className="sr-only">Search tickets</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search case, account, or Jira key"
          />
        </label>
      </section>

      <section className="table-wrap">
        {loading && !data ? <p className="state">Loading your queue…</p> : null}
        {error ? <p className="state error">{error}</p> : null}
        {!loading && !error && visibleTickets.length === 0 ? (
          <p className="state">No tickets match this filter.</p>
        ) : null}

        {visibleTickets.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>Case</th>
                <th>Customer activity</th>
                <th>My last reply</th>
                <th>Linked Jira</th>
                <th>Attention</th>
              </tr>
            </thead>
            <tbody>
              {visibleTickets.map((ticket) => (
                <tr key={ticket.id}>
                  <td>
                    <a className="case-link" href={ticket.salesforceUrl} target="_blank" rel="noreferrer">
                      #{ticket.caseNumber}
                    </a>
                    <p className="subject">{ticket.subject}</p>
                    <p className="meta">
                      {ticket.accountName} · {ticket.contactName}
                    </p>
                    <p className="meta">
                      <span className={priorityClass(ticket.priority)}>{ticket.priority}</span>
                      <span className="status-chip">{ticket.status}</span>
                    </p>
                  </td>
                  <td>
                    <p className={ticket.hasUnreadCustomerUpdate ? 'signal hot' : 'signal'}>
                      {ticket.hasUnreadCustomerUpdate
                        ? 'Customer replied — needs your response'
                        : 'No newer customer reply'}
                    </p>
                    <p className="meta">
                      Last customer: {formatRelative(ticket.lastCustomerResponseAt)}
                    </p>
                  </td>
                  <td>
                    <p className="signal">
                      {ticket.lastAgentResponseAt
                        ? formatRelative(ticket.lastAgentResponseAt)
                        : 'No outbound reply yet'}
                    </p>
                    <p className="meta">
                      {ticket.lastAgentResponseAt
                        ? formatClock(ticket.lastAgentResponseAt)
                        : '—'}
                    </p>
                  </td>
                  <td>
                    {ticket.jira ? (
                      <>
                        <a
                          className="jira-link"
                          href={ticket.jira.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {ticket.jira.key}
                        </a>
                        <p className="meta">
                          {ticket.jira.status}
                          {ticket.jira.statusChangedAt
                            ? ` · changed ${formatRelative(ticket.jira.statusChangedAt)}`
                            : ''}
                        </p>
                        <p
                          className={
                            ticket.jira.needsCustomerCommunication
                              ? 'signal hot'
                              : 'signal calm'
                          }
                        >
                          {ticket.jira.needsCustomerCommunication
                            ? 'Status changed after your last reply — update the customer'
                            : 'No Jira change since your last reply'}
                        </p>
                      </>
                    ) : (
                      <p className="signal muted">No linked Jira ticket</p>
                    )}
                  </td>
                  <td>
                    <div className="tags">
                      {ticket.attentionReasons.map((reason) => (
                        <span key={reason} className={`tag tag-${reason}`}>
                          {reason.replaceAll('_', ' ')}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>

      <footer className="footer">
        <p>
          Owner filter: <strong>{data?.ownerFilter || '—'}</strong>
          {data?.generatedAt ? ` · Updated ${formatClock(data.generatedAt)}` : null}
        </p>
        <p>
          Customer reply = newest inbound EmailMessage after your last outbound.
          Jira communicate = status change after your last outbound reply.
        </p>
      </footer>
    </div>
  )
}

export default App
