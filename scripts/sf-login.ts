import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { config } from '../server/config.js'

/**
 * OAuth 2.0 device flow login. Use when the org blocks the username-password
 * flow: you approve once in a browser and the refresh token is stored in .env.
 */

const ENV_PATH = new URL('../.env', import.meta.url)

interface DeviceCodeResponse {
  device_code: string
  user_code: string
  verification_uri: string
  interval?: number
}

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  instance_url?: string
  error?: string
  error_description?: string
}

function tokenUrl(): string {
  const base = (config.salesforce.loginUrl || config.salesforce.instanceUrl)!
  return `${base.replace(/\/$/, '')}/services/oauth2/token`
}

async function requestDeviceCode(): Promise<DeviceCodeResponse> {
  const body = new URLSearchParams({
    response_type: 'device_code',
    client_id: config.salesforce.clientId!,
    scope: 'api refresh_token offline_access',
  })

  const response = await fetch(tokenUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })

  const text = await response.text()
  if (!response.ok) {
    throw new Error(
      `Device code request failed (${response.status}): ${text}\n` +
        'Enable "Device Flow" on the Connected App under OAuth settings.',
    )
  }
  return JSON.parse(text) as DeviceCodeResponse
}

async function pollForToken(
  deviceCode: string,
  intervalSeconds: number,
): Promise<TokenResponse> {
  const deadline = Date.now() + 10 * 60 * 1000

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000))

    const body = new URLSearchParams({
      grant_type: 'device',
      client_id: config.salesforce.clientId!,
      code: deviceCode,
    })
    if (config.salesforce.clientSecret) {
      body.set('client_secret', config.salesforce.clientSecret)
    }

    const response = await fetch(tokenUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    const json = (await response.json()) as TokenResponse

    if (response.ok && json.refresh_token) return json
    if (json.error && json.error !== 'authorization_pending') {
      throw new Error(`${json.error}: ${json.error_description || ''}`)
    }
    process.stdout.write('.')
  }

  throw new Error('Timed out waiting for browser approval')
}

async function persistRefreshToken(token: string, instanceUrl?: string) {
  let contents = ''
  try {
    contents = await readFile(ENV_PATH, 'utf8')
  } catch {
    contents = ''
  }

  if (contents.includes('SALESFORCE_REFRESH_TOKEN=')) {
    contents = contents.replace(
      /^SALESFORCE_REFRESH_TOKEN=.*$/m,
      `SALESFORCE_REFRESH_TOKEN=${token}`,
    )
    await writeFile(ENV_PATH, contents)
  } else {
    await appendFile(ENV_PATH, `\nSALESFORCE_REFRESH_TOKEN=${token}\n`)
  }

  if (instanceUrl) {
    console.log(`Instance URL returned by Salesforce: ${instanceUrl}`)
  }
}

async function main() {
  if (!config.salesforce.clientId || !config.salesforce.instanceUrl) {
    throw new Error(
      'Set SALESFORCE_INSTANCE_URL and SALESFORCE_CLIENT_ID in .env first',
    )
  }

  const device = await requestDeviceCode()
  console.log('\nOpen this URL and enter the code to approve access:\n')
  console.log(`  URL:  ${device.verification_uri}`)
  console.log(`  Code: ${device.user_code}\n`)
  process.stdout.write('Waiting for approval')

  const token = await pollForToken(device.device_code, device.interval || 5)
  await persistRefreshToken(token.refresh_token!, token.instance_url)

  console.log('\n\nSaved SALESFORCE_REFRESH_TOKEN to .env. Restart the app.')
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
