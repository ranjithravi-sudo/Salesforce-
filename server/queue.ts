import { config, hasJiraCredentials, hasSalesforceCredentials } from './config.js'
import { DEMO_TICKETS } from './demo-data.js'
import { fetchJiraIssuesByKeys, type JiraIssueSnapshot } from './jira.js'
import {
  caseUrl,
  extractJiraKey,
  fetchOwnerOpenCases,
  type SalesforceCaseRow,
} from './salesforce.js'
import type {
  AttentionReason,
  LinkedJiraIssue,
  QueueResponse,
  QueueTicket,
  TicketPriority,
} from './types.js'

function toPriority(value: string | null | undefined): TicketPriority {
  const normalized = (value || '').toLowerCase()
  if (normalized.includes('critical') || normalized === '1') return 'Critical'
  if (normalized.includes('high') || normalized === '2') return 'High'
  if (normalized.includes('low') || normalized === '4') return 'Low'
  return 'Medium'
}

function hoursBetween(laterIso: string, earlierIso: string): number {
  return (new Date(laterIso).getTime() - new Date(earlierIso).getTime()) / (1000 * 60 * 60)
}

function deriveAttention(ticket: Omit<QueueTicket, 'attentionReasons'>): AttentionReason[] {
  const reasons: AttentionReason[] = []
  if (ticket.hasUnreadCustomerUpdate) reasons.push('customer_replied')
  if (ticket.jira?.needsCustomerCommunication) reasons.push('jira_status_changed')
  if (
    !ticket.hasUnreadCustomerUpdate &&
    !ticket.jira?.needsCustomerCommunication &&
    ticket.lastAgentResponseAt &&
    (!ticket.lastCustomerResponseAt ||
      new Date(ticket.lastAgentResponseAt) > new Date(ticket.lastCustomerResponseAt))
  ) {
    reasons.push('awaiting_customer')
  }
  const anchor = ticket.lastModifiedAt
  const ageHours = hoursBetween(new Date().toISOString(), anchor)
  if (ageHours >= config.staleAfterHours) reasons.push('stale')
  if (!ticket.jira) reasons.push('no_jira')
  return reasons
}

function buildStats(tickets: QueueTicket[]) {
  return {
    total: tickets.length,
    needsReply: tickets.filter((t) => t.hasUnreadCustomerUpdate).length,
    jiraUpdates: tickets.filter((t) => t.jira?.needsCustomerCommunication).length,
    awaitingCustomer: tickets.filter((t) =>
      t.attentionReasons.includes('awaiting_customer'),
    ).length,
  }
}

function enrichDemoTickets(): QueueTicket[] {
  return DEMO_TICKETS.map((ticket) => {
    const base = { ...ticket, jira: ticket.jira ? { ...ticket.jira } : null }
    return {
      ...base,
      attentionReasons: deriveAttention(base),
    }
  })
}

function responseActivity(row: SalesforceCaseRow): {
  lastCustomerResponseAt: string | null
  lastAgentResponseAt: string | null
  hasUnreadCustomerUpdate: boolean
} {
  const emails = row.EmailMessages?.records || []
  let lastCustomerResponseAt: string | null = null
  let lastAgentResponseAt: string | null = null

  for (const email of emails) {
    const when = email.MessageDate || email.CreatedDate
    if (!when) continue
    if (email.Incoming) {
      if (!lastCustomerResponseAt || when > lastCustomerResponseAt) {
        lastCustomerResponseAt = when
      }
    } else if (!lastAgentResponseAt || when > lastAgentResponseAt) {
      lastAgentResponseAt = when
    }
  }

  const hasUnreadCustomerUpdate = Boolean(
    lastCustomerResponseAt &&
      (!lastAgentResponseAt ||
        new Date(lastCustomerResponseAt) > new Date(lastAgentResponseAt)),
  )

  return { lastCustomerResponseAt, lastAgentResponseAt, hasUnreadCustomerUpdate }
}

function sortTickets(tickets: QueueTicket[]): QueueTicket[] {
  const rank = (ticket: QueueTicket): number => {
    let score = 0
    if (ticket.hasUnreadCustomerUpdate) score += 100
    if (ticket.jira?.needsCustomerCommunication) score += 80
    if (ticket.priority === 'Critical') score += 40
    if (ticket.priority === 'High') score += 25
    if (ticket.attentionReasons.includes('stale')) score += 15
    return score
  }

  return [...tickets].sort((a, b) => {
    const diff = rank(b) - rank(a)
    if (diff !== 0) return diff
    return b.lastModifiedAt.localeCompare(a.lastModifiedAt)
  })
}

async function buildLiveQueue(ownerName: string): Promise<QueueResponse> {
  const notes: string[] = []
  const rows = await fetchOwnerOpenCases(ownerName)
  const instanceUrl = config.salesforce.instanceUrl!

  const jiraKeys = rows
    .map((row) => extractJiraKey(row as SalesforceCaseRow & Record<string, unknown>))
    .filter((key): key is string => Boolean(key))

  let jiraMap = new Map<string, JiraIssueSnapshot>()
  if (hasJiraCredentials()) {
    try {
      jiraMap = await fetchJiraIssuesByKeys(jiraKeys)
    } catch (error) {
      notes.push(
        `Jira enrichment failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  } else {
    notes.push('Jira credentials missing — linked issue status is unavailable.')
  }

  const tickets: QueueTicket[] = rows.map((row) => {
    const activity = responseActivity(row)
    const jiraKey = extractJiraKey(row as SalesforceCaseRow & Record<string, unknown>)
    const jiraIssue = jiraKey ? jiraMap.get(jiraKey) : undefined

    let jira: LinkedJiraIssue | null = null
    if (jiraIssue) {
      const lastOutbound = activity.lastAgentResponseAt
      const statusChangedAt = jiraIssue.statusChangedAt
      const needsCustomerCommunication = Boolean(
        statusChangedAt &&
          (!lastOutbound || new Date(statusChangedAt) > new Date(lastOutbound)),
      )
      jira = { ...jiraIssue, needsCustomerCommunication }
    } else if (jiraKey) {
      jira = {
        key: jiraKey,
        summary: 'Linked Jira issue (details unavailable)',
        status: 'Unknown',
        statusCategory: 'Unknown',
        statusChangedAt: null,
        url: config.jira.baseUrl
          ? `${config.jira.baseUrl.replace(/\/$/, '')}/browse/${jiraKey}`
          : `#${jiraKey}`,
        needsCustomerCommunication: false,
      }
    }

    const base: Omit<QueueTicket, 'attentionReasons'> = {
      id: row.Id,
      caseNumber: row.CaseNumber,
      subject: row.Subject || '(no subject)',
      accountName: row.Account?.Name || 'Unknown account',
      contactName: row.Contact?.Name || 'Unknown contact',
      status: row.Status,
      priority: toPriority(row.Priority),
      ownerName: row.Owner?.Name || ownerName,
      salesforceUrl: caseUrl(instanceUrl, row.Id),
      createdAt: row.CreatedDate,
      lastModifiedAt: row.LastModifiedDate,
      lastCustomerResponseAt: activity.lastCustomerResponseAt,
      lastAgentResponseAt: activity.lastAgentResponseAt,
      hasUnreadCustomerUpdate: activity.hasUnreadCustomerUpdate,
      jira,
    }

    return { ...base, attentionReasons: deriveAttention(base) }
  })

  const sorted = sortTickets(tickets)
  return {
    mode: 'live',
    generatedAt: new Date().toISOString(),
    ownerFilter: ownerName,
    stats: buildStats(sorted),
    tickets: sorted,
    notes,
  }
}

export async function getSupportQueue(
  ownerName = config.ownerName,
): Promise<QueueResponse> {
  if (!hasSalesforceCredentials()) {
    const tickets = sortTickets(enrichDemoTickets())
    return {
      mode: 'demo',
      generatedAt: new Date().toISOString(),
      ownerFilter: ownerName,
      stats: buildStats(tickets),
      tickets,
      notes: [
        'Running in demo mode. Add Salesforce and Jira credentials to .env to load your live queue.',
      ],
    }
  }

  return buildLiveQueue(ownerName)
}
