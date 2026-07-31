import cors from 'cors'
import express from 'express'
import {
  availableSalesforceFlows,
  config,
  hasJiraCredentials,
  hasSalesforceCredentials,
} from './config.js'
import { getSupportQueue } from './queue.js'
import { authenticate } from './salesforce.js'

const app = express()
app.use(cors())
app.use(express.json())

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    salesforceConfigured: hasSalesforceCredentials(),
    salesforceFlows: availableSalesforceFlows(),
    jiraConfigured: hasJiraCredentials(),
    ownerName: config.ownerName,
  })
})

app.get('/api/salesforce/diagnose', async (_req, res) => {
  try {
    const auth = await authenticate()
    res.json({ ok: true, flow: auth.flow, instanceUrl: auth.instanceUrl })
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
})

app.get('/api/queue', async (req, res) => {
  try {
    const owner =
      typeof req.query.owner === 'string' && req.query.owner.trim()
        ? req.query.owner.trim()
        : config.ownerName
    const queue = await getSupportQueue(owner)
    res.json(queue)
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to load support queue',
    })
  }
})

app.listen(config.port, () => {
  console.log(`Support queue API listening on http://localhost:${config.port}`)
  console.log(
    `Mode: ${hasSalesforceCredentials() ? 'live (Salesforce connected)' : 'demo'}`,
  )
})
