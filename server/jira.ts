import { config, hasJiraCredentials } from './config.js'

export interface JiraIssueSnapshot {
  key: string
  summary: string
  status: string
  statusCategory: 'To Do' | 'In Progress' | 'Done' | 'Unknown'
  statusChangedAt: string | null
  url: string
}

function authHeader(): string {
  const token = Buffer.from(
    `${config.jira.email}:${config.jira.apiToken}`,
  ).toString('base64')
  return `Basic ${token}`
}

function mapStatusCategory(
  key?: string,
): JiraIssueSnapshot['statusCategory'] {
  if (key === 'new') return 'To Do'
  if (key === 'indeterminate') return 'In Progress'
  if (key === 'done') return 'Done'
  return 'Unknown'
}

async function jiraFetch(path: string): Promise<Response> {
  if (!hasJiraCredentials()) {
    throw new Error('Jira credentials are not configured')
  }
  const base = config.jira.baseUrl!.replace(/\/$/, '')
  return fetch(`${base}${path}`, {
    headers: {
      Authorization: authHeader(),
      Accept: 'application/json',
    },
  })
}

export async function fetchJiraIssuesByKeys(
  keys: string[],
): Promise<Map<string, JiraIssueSnapshot>> {
  const unique = [...new Set(keys.filter(Boolean))]
  const result = new Map<string, JiraIssueSnapshot>()
  if (unique.length === 0) return result

  // Jira Cloud search accepts up to ~100 keys; chunk defensively.
  const chunkSize = 50
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize)
    const jql = `key in (${chunk.map((k) => `"${k}"`).join(',')})`
    const params = new URLSearchParams({
      jql,
      maxResults: String(chunk.length),
      fields: 'summary,status,updated',
    })

    const response = await jiraFetch(`/rest/api/3/search?${params.toString()}`)
    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Jira search failed (${response.status}): ${text}`)
    }

    const json = (await response.json()) as {
      issues: Array<{
        key: string
        fields: {
          summary: string
          updated?: string
          status?: {
            name?: string
            statusCategory?: { key?: string }
          }
        }
      }>
    }

    for (const issue of json.issues) {
      const statusChangedAt = await fetchLatestStatusChange(issue.key)
      result.set(issue.key, {
        key: issue.key,
        summary: issue.fields.summary,
        status: issue.fields.status?.name || 'Unknown',
        statusCategory: mapStatusCategory(issue.fields.status?.statusCategory?.key),
        statusChangedAt: statusChangedAt || issue.fields.updated || null,
        url: `${config.jira.baseUrl!.replace(/\/$/, '')}/browse/${issue.key}`,
      })
    }
  }

  return result
}

/** Prefer changelog status transitions; fall back to null when unavailable. */
async function fetchLatestStatusChange(key: string): Promise<string | null> {
  try {
    const response = await jiraFetch(
      `/rest/api/3/issue/${encodeURIComponent(key)}?expand=changelog&fields=updated`,
    )
    if (!response.ok) return null

    const json = (await response.json()) as {
      fields?: { updated?: string }
      changelog?: {
        histories?: Array<{
          created: string
          items?: Array<{ field?: string }>
        }>
      }
    }

    const histories = json.changelog?.histories || []
    for (const history of histories) {
      if (history.items?.some((item) => item.field === 'status')) {
        return history.created
      }
    }

    return json.fields?.updated || null
  } catch {
    return null
  }
}
