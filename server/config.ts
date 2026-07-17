import 'dotenv/config'

function read(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

export const config = {
  port: Number(process.env.PORT || 8787),
  ownerName: read('SUPPORT_OWNER_NAME') || 'Ranjith Ravi',
  staleAfterHours: Number(process.env.STALE_AFTER_HOURS || 72),
  salesforce: {
    instanceUrl: read('SALESFORCE_INSTANCE_URL'),
    clientId: read('SALESFORCE_CLIENT_ID'),
    clientSecret: read('SALESFORCE_CLIENT_SECRET'),
    username: read('SALESFORCE_USERNAME'),
    password: read('SALESFORCE_PASSWORD'),
    securityToken: read('SALESFORCE_SECURITY_TOKEN') || '',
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

export function hasSalesforceCredentials(): boolean {
  const sf = config.salesforce
  return Boolean(
    sf.instanceUrl &&
      sf.clientId &&
      sf.clientSecret &&
      sf.username &&
      sf.password,
  )
}

export function hasJiraCredentials(): boolean {
  const jira = config.jira
  return Boolean(jira.baseUrl && jira.email && jira.apiToken)
}
