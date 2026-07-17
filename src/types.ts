export type AttentionReason =
  | 'customer_replied'
  | 'jira_status_changed'
  | 'awaiting_customer'
  | 'stale'
  | 'no_jira'

export type TicketPriority = 'Critical' | 'High' | 'Medium' | 'Low'

export type FilterKey =
  | 'all'
  | 'needs_reply'
  | 'jira_updates'
  | 'awaiting_customer'
  | 'stale'

export interface LinkedJiraIssue {
  key: string
  summary: string
  status: string
  statusCategory: 'To Do' | 'In Progress' | 'Done' | 'Unknown'
  statusChangedAt: string | null
  url: string
  needsCustomerCommunication: boolean
}

export interface QueueTicket {
  id: string
  caseNumber: string
  subject: string
  accountName: string
  contactName: string
  status: string
  priority: TicketPriority
  ownerName: string
  salesforceUrl: string
  createdAt: string
  lastModifiedAt: string
  lastCustomerResponseAt: string | null
  lastAgentResponseAt: string | null
  hasUnreadCustomerUpdate: boolean
  jira: LinkedJiraIssue | null
  attentionReasons: AttentionReason[]
}

export interface QueueStats {
  total: number
  needsReply: number
  jiraUpdates: number
  awaitingCustomer: number
}

export interface QueueResponse {
  mode: 'demo' | 'live'
  generatedAt: string
  ownerFilter: string
  stats: QueueStats
  tickets: QueueTicket[]
  notes: string[]
}
