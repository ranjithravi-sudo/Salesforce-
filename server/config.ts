import 'dotenv/config'

function read(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

export type SalesforceAuthFlow =
  | 'auto'
  | 'refresh_token'
  | 'password'
  | 'client_credentials'

function readAuthFlow(): SalesforceAuthFlow {
  const value = read('SALESFORCE_AUTH_FLOW')?.toLowerCase()
  if (
    value === 'refresh_token' ||
    value === 'password' ||
    value === 'client_credentials'
  ) {
    return value
  }
  return 'auto'
}

export const config = {
  port: Number(process.env.PORT || 8787),
  ownerName: read('SUPPORT_OWNER_NAME') || 'Ranjith Ravi',
  staleAfterHours: Number(process.env.STALE_AFTER_HOURS || 72),
  salesforce: {
    instanceUrl: read('SALESFORCE_INSTANCE_URL'),
    /** Token endpoint host; defaults to the instance URL. */
    loginUrl: read('SALESFORCE_LOGIN_URL') || read('SALESFORCE_INSTANCE_URL'),
    clientId: read('SALESFORCE_CLIENT_ID'),
    clientSecret: read('SALESFORCE_CLIENT_SECRET'),
    username: read('SALESFORCE_USERNAME'),
    password: read('SALESFORCE_PASSWORD'),
    securityToken: read('SALESFORCE_SECURITY_TOKEN') || '',
    refreshToken: read('SALESFORCE_REFRESH_TOKEN'),
    authFlow: readAuthFlow(),
    /** Custom Case field that stores the linked Jira key, e.g. Jira_Issue_Key__c */
    jiraField: read('SALESFORCE_JIRA_FIELD') || 'Jira_Issue_Key__c',
    apiVersion: read('SALESFORCE_API_VERSION') || '59.0',
  },
  jira: {
    baseUrl: read('JIRA_BASE_URL'),
    email: read('JIRA_EMAIL'),
    apiToken: read('JIRA_API_TOKEN'),
  },
}

/** Auth flows that have all their required settings present, in preference order. */
export function availableSalesforceFlows(): Exclude<SalesforceAuthFlow, 'auto'>[] {
  const sf = config.salesforce
  if (!sf.instanceUrl || !sf.clientId || !sf.clientSecret) return []

  const flows: Exclude<SalesforceAuthFlow, 'auto'>[] = []
  if (sf.refreshToken) flows.push('refresh_token')
  if (sf.username && sf.password) flows.push('password')
  flows.push('client_credentials')

  if (sf.authFlow === 'auto') return flows
  return flows.filter((flow) => flow === sf.authFlow)
}

export function hasSalesforceCredentials(): boolean {
  return availableSalesforceFlows().length > 0
}

export function hasJiraCredentials(): boolean {
  const jira = config.jira
  return Boolean(jira.baseUrl && jira.email && jira.apiToken)
}
