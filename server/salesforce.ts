import { config, hasSalesforceCredentials } from './config.js'

export interface SalesforceCaseRow {
  Id: string
  CaseNumber: string
  Subject: string
  Status: string
  Priority: string
  CreatedDate: string
  LastModifiedDate: string
  Account?: { Name?: string } | null
  Contact?: { Name?: string } | null
  Owner?: { Name?: string } | null
  EmailMessages?: {
    records: Array<{
      Id: string
      Incoming: boolean
      MessageDate: string
      CreatedDate: string
      FromAddress?: string
      Status?: string
    }>
  }
}

export interface SalesforceAuth {
  accessToken: string
  instanceUrl: string
}

let cachedAuth: { value: SalesforceAuth; expiresAt: number } | null = null

async function authenticate(): Promise<SalesforceAuth> {
  if (!hasSalesforceCredentials()) {
    throw new Error('Salesforce credentials are not configured')
  }

  if (cachedAuth && cachedAuth.expiresAt > Date.now()) {
    return cachedAuth.value
  }

  const sf = config.salesforce
  const tokenUrl = `${sf.instanceUrl!.replace(/\/$/, '')}/services/oauth2/token`
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: sf.clientId!,
    client_secret: sf.clientSecret!,
    username: sf.username!,
    password: `${sf.password!}${sf.securityToken || ''}`,
  })

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Salesforce auth failed (${response.status}): ${text}`)
  }

  const json = (await response.json()) as {
    access_token: string
    instance_url: string
  }

  const value = {
    accessToken: json.access_token,
    instanceUrl: json.instance_url,
  }
  cachedAuth = { value, expiresAt: Date.now() + 45 * 60 * 1000 }
  return value
}

function soqlEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export async function fetchOwnerOpenCases(
  ownerName: string,
): Promise<SalesforceCaseRow[]> {
  const auth = await authenticate()
  const sf = config.salesforce
  const jiraField = sf.jiraField
  const query = `
    SELECT Id, CaseNumber, Subject, Status, Priority, CreatedDate, LastModifiedDate,
           Account.Name, Contact.Name, Owner.Name, ${jiraField},
           (SELECT Id, Incoming, MessageDate, CreatedDate, FromAddress, Status
            FROM EmailMessages
            ORDER BY MessageDate DESC NULLS LAST, CreatedDate DESC
            LIMIT 40)
    FROM Case
    WHERE IsClosed = false
      AND Owner.Name = '${soqlEscape(ownerName)}'
    ORDER BY LastModifiedDate DESC
    LIMIT 200
  `.replace(/\s+/g, ' ').trim()

  const url = `${auth.instanceUrl}/services/data/v${sf.apiVersion}/query?q=${encodeURIComponent(query)}`
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      Accept: 'application/json',
    },
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Salesforce query failed (${response.status}): ${text}`)
  }

  const json = (await response.json()) as {
    records: Array<SalesforceCaseRow & Record<string, unknown>>
  }

  return json.records
}

export function extractJiraKey(
  row: SalesforceCaseRow & Record<string, unknown>,
): string | null {
  const field = config.salesforce.jiraField
  const raw = row[field]
  if (typeof raw !== 'string' || !raw.trim()) return null

  const match = raw.match(/[A-Z][A-Z0-9]+-\d+/i)
  return match ? match[0].toUpperCase() : raw.trim()
}

export function caseUrl(instanceUrl: string, caseId: string): string {
  return `${instanceUrl.replace(/\/$/, '')}/${caseId}`
}
