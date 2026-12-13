/**
 * The connect watchdog's one decision.
 *
 * A server that answered is running, even when it published no tool: the tool
 * list says what the model may call, not whether the process is alive. That
 * distinction only exists because `dsh-mcp-client` publishes a connection
 * status of its own (`connecting` → `connected` → `reconnecting`/`failed`), and
 * the watchdog prefers it over counting tools. Without the status — an older
 * package, an injected test double — the former reading stands.
 *
 * @module tests/connect-verdict
 */

import { describe, expect, it } from 'vitest'
import type { McpConnectionStatus } from '@deepseek-ai/dsh-mcp-client'
import { connectVerdict } from '../src/runtime.ts'

const CONNECTED: McpConnectionStatus = { state: 'connected', toolCount: 0, connectedAt: 0 }
const CONNECTED_WITH_TOOLS: McpConnectionStatus = { state: 'connected', toolCount: 237, connectedAt: 0 }
const CONNECTING: McpConnectionStatus = { state: 'connecting', attempt: 0 }
const RECONNECTING: McpConnectionStatus = {
  state: 'reconnecting',
  attempt: 3,
  maxAttempts: 10,
  nextRetryAtMs: 0,
  lastError: 'connect ECONNREFUSED 127.0.0.1:12343',
}
const GAVE_UP: McpConnectionStatus = { state: 'failed', reason: 'gave-up', lastError: 'connect ECONNREFUSED' }
const NO_CREDENTIAL: McpConnectionStatus = { state: 'waiting-credentials', lastError: 'input "KEY" is not set' }
const NO_AUTHORIZATION: McpConnectionStatus = {
  state: 'waiting-authorization',
  reason: 'missing',
  lastError: 'no grant',
}
const CLOSED: McpConnectionStatus = { state: 'closed', result: { closeConfirmed: true } }

const TIMEOUT = 60_000

describe('connectVerdict', () => {
  it('calls a connected server up even when it exposed no tool', () => {
    expect(connectVerdict(CONNECTED, false, 5_000, TIMEOUT)).toBe('active')
  })

  it('calls a connected server with tools up', () => {
    expect(connectVerdict(CONNECTED_WITH_TOOLS, true, 5_000, TIMEOUT)).toBe('active')
  })

  it('reports a gave-up connection as a failure the client named', () => {
    expect(connectVerdict(GAVE_UP, false, 5_000, TIMEOUT)).toBe('failed')
  })

  it('reports a closed transport as a failure', () => {
    expect(connectVerdict(CLOSED, false, 5_000, TIMEOUT)).toBe('failed')
  })

  it('treats a missing credential as a failure rather than a stall', () => {
    expect(connectVerdict(NO_CREDENTIAL, false, 5_000, TIMEOUT)).toBe('failed')
    expect(connectVerdict(NO_AUTHORIZATION, false, 5_000, TIMEOUT)).toBe('failed')
  })

  it('leaves a reconnect loop to the client instead of stalling it', () => {
    // Far past the connect budget on purpose: the attempt count is the client's
    // clock, and it ends in `failed` with a cause of its own.
    expect(connectVerdict(RECONNECTING, false, TIMEOUT * 10, TIMEOUT)).toBe('connecting')
  })

  it('stalls a mount whose first attempt never finished', () => {
    expect(connectVerdict(CONNECTING, false, TIMEOUT + 1, TIMEOUT)).toBe('stalled')
    expect(connectVerdict(CONNECTING, false, TIMEOUT - 1, TIMEOUT)).toBe('connecting')
  })

  it('keeps the tool-visibility reading when there is no status to read', () => {
    expect(connectVerdict(undefined, true, 1, TIMEOUT)).toBe('active')
    expect(connectVerdict(undefined, false, TIMEOUT + 1, TIMEOUT)).toBe('stalled')
    expect(connectVerdict(undefined, false, 1, TIMEOUT)).toBe('connecting')
  })

  it('never stalls when the connect budget is disabled', () => {
    expect(connectVerdict(undefined, false, TIMEOUT * 10, 0)).toBe('connecting')
  })
})
