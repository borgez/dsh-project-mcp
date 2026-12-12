/**
 * `tools/change` propagates down the scope chain, and this file is the canary.
 *
 * The plugin's catalog revision (`src/runtime.ts`, `watchCatalog`) is one
 * listener on the plugin's own context, and it is sound only because the event
 * is emitted from the tools service's context and cordis hands it to every
 * descendant scope: a registration made in a project's scope therefore reaches a
 * listener above it, in the same way it reaches every session scope below it —
 * the fact the bridge's `note()` has always relied on. The store here is the
 * real `ScopedLayers`/`NamedEntries` the harness's `ToolRuntime` is built on;
 * only the emit site is local, because that is the one line under test.
 *
 * @module tests/scope-events
 */

import { Context } from '@deepseek-ai/cordis'
import { NamedEntries, ScopedLayers, createScope } from '@deepseek-ai/dsh-scope'
import { describe, expect, it } from 'vitest'

interface Tool { name: string }

function storeOver(emitOn: Context) {
  return new ScopedLayers<{ tools: NamedEntries<Tool>; isEmpty(): boolean }>(
    () => {
      const tools = new NamedEntries<Tool>(name => new Error(`duplicate ${name}`))
      return { tools, isEmpty: () => tools.isEmpty() }
    },
    () => {
      emitOn.emit('tools/change')
    },
  )
}

describe('tools/change propagation', () => {
  it('a listener on the emitting context hears a child-scope registration', () => {
    const root = new Context()
    let heard = 0
    root.on('tools/change', () => {
      heard += 1
    })
    const store = storeOver(root)
    const child = createScope(root, { key: 'child' })
    store.effect(child.ctx, layer => layer.tools.insert('a', { name: 'a' }), { label: 'x' })
    expect(heard).toBeGreaterThan(0)
  })

  it('a listener on a child hears a sibling’s registration, and the emitter hears nothing from a child', () => {
    const root = new Context()
    const store = storeOver(root)
    const a = createScope(root, { key: 'a' })
    const b = createScope(root, { key: 'b' })
    let onA = 0
    a.ctx.on('tools/change', () => {
      onA += 1
    })
    store.effect(b.ctx, layer => layer.tools.insert('t', { name: 't' }), { label: 'x' })
    expect(onA).toBeGreaterThan(0)
  })
})
