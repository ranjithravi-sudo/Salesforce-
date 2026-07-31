import {
  availableSalesforceFlows,
  config,
  type SalesforceAuthFlow,
} from './config.js'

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
  flow: Exclude<SalesforceAuthFlow, 'auto'>
}

let cachedAuth: { value: SalesforceAuth; expiresAt: number } | null = null

function flowBody(flow: Exclude<SalesforceAuthFlow, 'auto'>): URLSearchParams {
  const sf = config.salesforce
  const body = new URLSearchParams({
    client_id: sf.clientId!,
    client_secret: sf.clientSecret!,
  })

  if (flow === 'refresh_token') {
    body.set('grant_type', 'refresh_token')
    body.set('refresh_token', sf.refreshToken!)
  } else if (flow === 'password') {
    body.set('grant_type', 'password')
    body.set('username', sf.username!)
    body.set('password', `${sf.password!}${sf.securityToken || ''}`)
  } else {
    body.set('grant_type', 'client_credentials')
  }

  return body
}

/** Salesforce returns invalid_grant for many distinct misconfigurations; explain the likely fix. */
function explainAuthError(
  flow: Exclude<SalesforceAuthFlow, 'auto'>,
  detail: string,
): string {
  if (detail.includes('no client credentials user enabled')) {
    return `${flow}: Connected App has no "Run As" user. Set one under Manage Connected Apps → Client Credentials Flow.`
  }
  if (flow === 'password' && detail.includes('authentication failure')) {
    return `${flow}: rejected. Check the security token, or enable Setup → OAuth and OpenID Connect Settings → "Allow OAuth Username-Password Flows".`
  }
  if (flow === 'refresh_token' && detail.includes('expired access/refresh token')) {
    return `${flow}: refresh token expired or revoked. Run "npm run sf:login" again.`
  }
  return `${flow}: ${detail}`
}

async function requestToken(
  flow: Exclude<SalesforceAuthFlow, 'auto'>,
): Promise<SalesforceAuth> {
  const sf = config.salesforce
  const tokenUrl = `${(sf.loginUrl || sf.instanceUrl)!.replace(/\/$/, '')}/services/oauth2/token`

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: flowBody(flow),
  })

  const text = await response.text()
  if (!response.ok) {
    throw new Error(explainAuthError(flow, text))
  }

  const json = JSON.parse(text) as {
    access_token: string
    instance_url?: string
  }

  return {
    accessToken: json.access_token,
    instanceUrl: json.instance_url || sf.instanceUrl!,
    flow,
  }
}

export async function authenticate(): Promise<SalesforceAuth> {
  if (cachedAuth && cachedAuth.expiresAt > Date.now()) {
    return cachedAuth.value
  }

  const flows = availableSalesforceFlows()
  if (flows.length === 0) {
    throw new Error('Salesforce credentials are not configured')
  }

  const failures: string[] = []
  for (const flow of flows) {
    try {
      const value = await requestToken(flow)
      cachedAuth = { value, expiresAt: Date.now() + 45 * 60 * 1000 }
      return value
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }

  throw new Error(`Salesforce auth failed. ${failures.join(' | ')}`)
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
