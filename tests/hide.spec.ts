/**
 * The name filter behind `hiddenTools`.
 *
 * The setting is a list of name patterns for tools *other* plugins register —
 * `android_*`, `ego_*`, a whole `mcp__kaeru__*` family — and the session keeps
 * the matched ones out of its own request until it activates them. This module
 * is the pure half: which names a pattern list selects. It is tested apart from
 * the registry because "what does `android_*` mean" is a contract a person
 * writes in a profile document, not an implementation detail.
 *
 * @module tests/hide
 */

import { describe, expect, it } from 'vitest'
import { hiddenNamesOf, matchToolName } from '../src/hide.ts'

const NOBODY = new Set<string>()

describe('matchToolName', () => {
  it('matches an exact name', () => {
    expect(matchToolName('android_boot', 'android_boot')).toBe(true)
    expect(matchToolName('android_boot', 'android_bootx')).toBe(false)
  })

  it('treats a trailing star as a family prefix', () => {
    expect(matchToolName('android_boot', 'android_*')).toBe(true)
    expect(matchToolName('android_', 'android_*')).toBe(true)
    expect(matchToolName('android', 'android_*')).toBe(false)
  })

  it('keeps a star honest: it matches any run of characters, including none', () => {
    expect(matchToolName('ego_click', '*_click')).toBe(true)
    expect(matchToolName('ego_', '*_*')).toBe(true)
    expect(matchToolName('ego_x_click', 'ego_*_click')).toBe(true)
  })

  it('has no other wildcard syntax: a question mark is a character', () => {
    expect(matchToolName('ego_click', 'ego_clic?')).toBe(false)
    expect(matchToolName('ego_clic?', 'ego_clic?')).toBe(true)
  })

  it('is case-sensitive, as tool names are', () => {
    expect(matchToolName('Android_boot', 'android_*')).toBe(false)
  })

  it('does not let a star cross into another name by accident', () => {
    // One pattern, one name: the filter never compares names with each other.
    expect(matchToolName('mcp__kaeru__search', 'mcp__kaeru__*')).toBe(true)
    expect(matchToolName('mcp__other__search', 'mcp__kaeru__*')).toBe(false)
  })
})

describe('hiddenNamesOf', () => {
  it('selects every available name a pattern matches, in registry order', () => {
    expect(hiddenNamesOf({
      available: ['bash', 'android_boot', 'ego_click', 'android_devices'],
      patterns: ['android_*', 'ego_*'],
      offered: NOBODY,
    })).toEqual(['android_boot', 'ego_click', 'android_devices'])
  })

  it('never hides a name the session already offers', () => {
    expect(hiddenNamesOf({
      available: ['android_boot', 'android_devices'],
      patterns: ['android_*'],
      offered: new Set(['android_boot']),
    })).toEqual(['android_devices'])
  })

  it('never hides a name the caller exempts, whatever the patterns say', () => {
    expect(hiddenNamesOf({
      available: ['mcp_search_tools', 'android_boot'],
      patterns: ['*'],
      offered: NOBODY,
      exempt: new Set(['mcp_search_tools']),
    })).toEqual(['android_boot'])
  })

  it('answers nothing for no patterns, so the setting defaults to doing nothing', () => {
    expect(hiddenNamesOf({
      available: ['android_boot', 'ego_click'],
      patterns: [],
      offered: NOBODY,
    })).toEqual([])
  })

  it('ignores a pattern that matches nothing', () => {
    expect(hiddenNamesOf({
      available: ['bash', 'read'],
      patterns: ['android_*'],
      offered: NOBODY,
    })).toEqual([])
  })

  it('treats a native on-demand loader like any other host name', () => {
    // DSH 0.3's `toolLoading: 'on-demand'` gives a server one loader tool,
    // `mcp__<server>__load_tools`, and keeps its real tools out of the registry
    // until they are loaded. The loader is a host-plane registration like any
    // other, so a pattern that selects it hides it — and the catalogue keeps it,
    // which is the way back: a `mcp_search_tools` call presents the name again.
    // Special-casing it here would make the pattern contract lie about one name.
    expect(hiddenNamesOf({
      available: ['mcp__lite__load_tools', 'mcp__lite__query', 'ego_click'],
      patterns: ['mcp__lite__*'],
      offered: NOBODY,
    })).toEqual(['mcp__lite__load_tools', 'mcp__lite__query'])
    // A family pattern for another plugin leaves it alone.
    expect(hiddenNamesOf({
      available: ['mcp__lite__load_tools'],
      patterns: ['ego_*'],
      offered: NOBODY,
    })).toEqual([])
  })
})
