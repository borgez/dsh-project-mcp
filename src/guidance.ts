/**
 * Project-level MCP guidance for the session system prompt.
 *
 * A project can mount a large MCP surface, and with activation on (see
 * `./activation.ts`) most of its tools are not listed in a request at all: they
 * are offered on demand through `mcp_search_tools`. The per-server
 * `mcp:<server>` sections mcp-client publishes say what a server *is*, but
 * nothing tells the model that a tool it cannot see may still be asked for.
 *
 * This module contributes that one short section. {@link buildGuidance} is
 * pure: it turns a plain input object into markdown — or `''` when there is
 * nothing worth saying — with a hard length cap, a deterministic server order
 * and a deterministic truncated tool sample. {@link installGuidance} is the
 * thin scope wiring the runtime installs beside its mount and activation
 * wiring: it registers the section through `ctx.inject(['systemPrompt'], …)`
 * with a stable name whose code-unit order places it ahead of every per-server
 * block, and reads the project's live state at each assembly, so a rescan that
 * changes the mounted set changes the text without re-registering anything.
 *
 * The text never carries an absolute path, an endpoint or any other local
 * machine identifier: the project is named by its `~`-collapsed label
 * ({@link projectLabel}) and the input holds server names, states and tool
 * names only.
 *
 * Like `./activation.ts`, the module describes the prompt surface structurally
 * instead of importing `@deepseek-ai/dsh-system-prompt`: that peer is not
 * installed in every deployment, so the section and the injected scope are
 * declared by the minimal types below.
 *
 * @module dsh-project-mcp/guidance
 */

import { DEFAULT_ACTIVATION_ENABLED, SEARCH_TOOL_NAME } from './activation.ts'
import type { ServerStatus } from './types.ts'

/** `true` unless a deployment turns the guidance section off. */
export const DEFAULT_GUIDANCE_ENABLED = true

/**
 * Section name. At equal orders sections sort by code-unit name, and `-`
 * (0x2D) precedes `:` (0x3A), so this name — exactly like mcp-resources'
 * `mcp-resource-servers` — sorts ahead of every `mcp:<server>` instruction
 * block mcp-client publishes at the same order.
 */
export const GUIDANCE_SECTION_NAME = 'mcp-project-guidance'

/** Hard cap on the section text; {@link buildGuidance} never returns more. */
export const MAX_GUIDANCE_CHARS = 1200

/** Server bullets rendered at most, before the rest is summarized. */
export const MAX_GUIDANCE_SERVERS = 8

/** Deferred tool names the on-demand inventory line shows before `+N more`. */
export const MAX_GUIDANCE_HIDDEN_NAMES = 12

/** Baseline names the most-used line shows before `+N more`. */
export const MAX_GUIDANCE_MOST_USED = 4

/** Longest purpose text kept in one server bullet. */
export const MAX_GUIDANCE_PURPOSE = 80

/** One mounted server, as far as the guidance section describes it. */
export interface GuidanceServer {
  /** `serverName` of the mount. */
  readonly name: string
  /** Transport, when the mount has one. */
  readonly transport?: 'stdio' | 'streamable-http'
  /** Live mount state. */
  readonly status: ServerStatus
  /** Tool names the server currently publishes, in any order. */
  readonly tools?: readonly string[]
  /** Optional one-line purpose, shown after the server name. */
  readonly purpose?: string
}

/**
 * Plain input of {@link buildGuidance}. Every field is optional so a caller
 * that predates this feature (or a test) can pass a bare object; the defaults
 * describe "no project, no servers".
 */
export interface GuidanceInput {
  /** `~`-collapsed project label; defaults to `this project`. */
  readonly project?: string
  /** Mounted servers, in any order. */
  readonly servers?: readonly GuidanceServer[]
  /** Tool names offered directly in the request right now. */
  readonly offered?: readonly string[]
  /** Tool names reachable only through `mcp_search_tools` right now. */
  readonly deferred?: readonly string[]
  /**
   * The counter-seeded hot tools, most-called first. They are offered directly
   * from the first step on; naming them keeps the model from searching for
   * what it already has.
   */
  readonly mostUsed?: readonly string[]
  /** Whether the on-demand search surface is on; defaults to the activation default. */
  readonly activationEnabled?: boolean
  /**
   * How many tools other plugins registered are masked by `hiddenTools` right
   * now. They are not part of this project's servers, but the model can only
   * ask for one back if it knows they exist.
   */
  readonly hiddenCount?: number
  /**
   * The configured `hiddenTools` patterns, as written: one short parenthetical
   * is the most a prompt section should spend on them.
   */
  readonly hiddenPatterns?: readonly string[]
  /**
   * Whether a deferred tool can still be called by its exact full name.
   *
   * It can on a route that accepts tool declarations after the first request:
   * the schema is hidden from the model and the registry keeps the tool
   * admitted, so `mcp__server__tool` executes. On a route without that
   * capability the tool is simply not declared, and a call by name answers
   * "unknown tool" — the names line must then send the model through the search
   * instead of promising the call. Defaults to `true`, the shipped capability.
   */
  readonly directCalls?: boolean
}

/**
 * Build the project-MCP guidance section.
 *
 * Deterministic and total: server bullets follow code-unit name order, the
 * deferred surface is listed as one flat, sorted, deduped names line, and the
 * result never exceeds {@link MAX_GUIDANCE_CHARS} — when it would, trailing
 * server bullets are replaced by an `and N more server(s)` line, the on-demand
 * paragraph and the names line are reserved their room first, and a final cut
 * falls back to the last complete line. Equal input always yields equal
 * output, and `''` means there is nothing worth saying.
 *
 * @param input - project label, mounted servers and the offered/deferred split.
 * @returns markdown for one prompt section, or `''`.
 */
export function buildGuidance(input: GuidanceInput): string {
  const servers = normalizeServers(input.servers ?? [])
  if (servers.length === 0) return ''
  const activationEnabled = input.activationEnabled ?? DEFAULT_ACTIVATION_ENABLED
  const offered = new Set(input.offered ?? [])
  // A tool that is already offered is never presented as on-demand, and with
  // activation off nothing is on demand at all.
  const deferred = new Set(
    activationEnabled ? (input.deferred ?? []).filter((name) => !offered.has(name)) : [],
  )
  const header = [
    '## Project MCP servers',
    '',
    `Project \`${label(input.project)}\` mounts ${servers.length} MCP server(s) in this session.`,
    '',
  ]
  const tail: string[] = []
  // The counter-seeded hot tools are offered from the first step on; naming
  // them here keeps the model from searching for what it already has.
  const hot = mostUsedLine(input.mostUsed ?? [])
  if (activationEnabled && hot !== '') tail.push('', hot)
  if (deferred.size > 0) {
    tail.push('', onDemandParagraph(offered.size, deferred.size))
    tail.push('', hiddenNamesLine(deferred, input.directCalls ?? true))
  }
  // The foreign families are not this project's servers, but they cost the same
  // request: name them once, with the one call that brings a member back.
  const hiddenCount = input.hiddenCount ?? 0
  if (activationEnabled && hiddenCount > 0) {
    tail.push('', hiddenForeignParagraph(hiddenCount, input.hiddenPatterns ?? []))
  }
  const bullets: string[] = []
  let hidden = 0
  for (const [index, server] of servers.entries()) {
    const remaining = servers.length - index
    const bullet = serverBullet(server)
    const overflow = remaining > 1 ? [`- … and ${remaining - 1} more server(s)`] : []
    const candidate = [...header, ...bullets, bullet, ...overflow, ...tail].join('\n')
    if (index >= MAX_GUIDANCE_SERVERS || candidate.length > MAX_GUIDANCE_CHARS) {
      hidden = remaining
      break
    }
    bullets.push(bullet)
  }
  if (hidden > 0) bullets.push(`- … and ${hidden} more server(s)`)
  return applyCap([...header, ...bullets, ...tail].join('\n'))
}

/**
 * `~`-collapsed display label for a project root.
 *
 * The session prompt must never carry an absolute path or a local machine
 * identifier, so the label is the home-relative form when the root lives under
 * `home` and the directory name otherwise. `home` is passed in rather than read
 * from the environment, which keeps the helper pure and testable.
 *
 * @param projectRoot - absolute project root, or any path-shaped string.
 * @param home - home directory to collapse to `~`, when known.
 * @returns a relative `~/…` label, the directory name, or `this project`.
 */
export function projectLabel(projectRoot: string, home?: string): string {
  const root = stripSeparators(projectRoot)
  if (root === '') return 'this project'
  if (home !== undefined) {
    const base = stripSeparators(home)
    if (base !== '') {
      if (root === base) return '~'
      if (root.startsWith(`${base}/`) || root.startsWith(`${base}\\`)) {
        return `~${root.slice(base.length)}`
      }
    }
  }
  const index = Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\'))
  return index === -1 ? root : root.slice(index + 1)
}

/** The prompt-section fields this module registers (structural view). */
export interface GuidanceSectionLike {
  /** Unique section name. */
  readonly name: string
  /** Numeric sort order. */
  readonly order: number
  /** `false` preserves literal text; this section carries no variables. */
  readonly interpolate?: boolean
  /** Text, or a provider evaluated at each assembly with that assembly's context. */
  readonly text: string | ((assembly?: GuidanceAssemblyLike) => string)
}

/**
 * The assembly-context slice this wiring reads: the step's frozen tool
 * admission.
 *
 * `systemPrompt.assemble()` hands sections the same context the step was
 * prepared with, including the `toolSet` that `ctx.tools.resolve()` produced —
 * the definitions admitted for *this* step. Naming a tool in the guidance text
 * while it is absent from that snapshot is the one way the section can promise
 * a call that answers `unknown tool`, so the text is filtered against it.
 * Declared structurally, like every other harness type in this module.
 */
export interface GuidanceAssemblyLike {
  /** Scope whose providers participate; `toolSet.view()` admits only this exact key. */
  readonly scope?: unknown
  /** Step-owned admission; absent on an older host or a bare test stub. */
  readonly toolSet?: { view(scope: unknown): ReadonlyMap<string, unknown> }
}

/**
 * The public tool names this step's admission actually carries.
 *
 * @param assembly - the section's assembly context, when the host hands one.
 * @returns the admitted names, or `undefined` when there is no snapshot to
 *   judge by — then nothing is filtered and the text is built from live state.
 */
export function admittedNames(assembly?: GuidanceAssemblyLike): ReadonlySet<string> | undefined {
  const set = assembly?.toolSet
  const scope = assembly?.scope
  // `ResolvedToolSet.view()` admits only the exact requesting agent, so an
  // assembly without its own scope has no admission this text may compare to.
  if (set === undefined || scope === undefined) return undefined
  return new Set(set.view(scope).keys())
}

/** The `systemPrompt` slice the wiring reads (structural view). */
export interface GuidancePromptLike {
  /**
   * Register one ordered section in the calling scope.
   * @param section - the section to register.
   * @returns the registration's effect disposer.
   */
  section(section: GuidanceSectionLike): unknown
  /**
   * Resolve a centrally owned placement.
   * @param name - stable placement name.
   * @returns the numeric sort order.
   */
  getSectionOrder(name: 'MCP_SERVERS'): number
}

/** The injected scope carrying `systemPrompt`. */
export interface GuidancePromptScopeLike {
  /** The prompt registry. */
  readonly systemPrompt: GuidancePromptLike
}

/**
 * The agent-scoped context slice the guidance wiring touches. Described
 * structurally so the wiring is testable without a live harness.
 */
export interface GuidanceContextLike {
  /**
   * Start a callback once the injected services exist; the injected scope owns
   * what the callback registers.
   * @param deps - service names the callback requires.
   * @param callback - receives the injected scope.
   * @returns a disposer for the callback's own fiber, when the runtime gives one.
   */
  inject(deps: readonly string[], callback: (inner: GuidancePromptScopeLike) => unknown): unknown
}

/** Wiring options for {@link installGuidance}. */
export interface GuidanceWiringOptions {
  /** Agent-scoped context; the section lives here. */
  readonly ctx: GuidanceContextLike
  /**
   * Live section text; called at every assembly, so it may read changing state.
   * The assembly context is passed through, so the text can judge its promises
   * against that step's admission ({@link admittedNames}).
   */
  readonly text: (assembly?: GuidanceAssemblyLike) => string
  /** Section name override; defaults to {@link GUIDANCE_SECTION_NAME}. */
  readonly name?: string
  /** Sink for a contained failure of this plugin's own work. */
  readonly onError?: (error: unknown) => void
}

/**
 * Register the guidance section on one agent scope.
 *
 * The section goes in through `ctx.inject(['systemPrompt'], …)`, so the scope
 * fiber owns it and a scope disposal unregisters it with the real registry.
 * The returned disposer is the explicit path for a host that publishes a plain
 * `systemPrompt` stub — the runtime keeps it and releases it exactly when it
 * releases the scope (idle release and agent disposal), so no section outlives
 * its mounts. It is idempotent.
 *
 * @param options - scope, live text provider and an optional failure sink.
 * @returns the disposer that unregisters everything installed here.
 */
export function installGuidance(options: GuidanceWiringOptions): () => void {
  const disposers: (() => void)[] = []
  const contain = (error: unknown): void => {
    options.onError?.(error)
  }
  try {
    const registered = options.ctx.inject(['systemPrompt'], (inner) => {
      const dispose = inner.systemPrompt.section({
        name: options.name ?? GUIDANCE_SECTION_NAME,
        order: inner.systemPrompt.getSectionOrder('MCP_SERVERS'),
        interpolate: false,
        text: options.text,
      })
      const release = disposerOf(dispose)
      if (release !== undefined) disposers.push(release)
      return dispose
    })
    const release = disposerOf(registered)
    if (release !== undefined) disposers.push(release)
  } catch (error) {
    contain(error)
  }
  return () => {
    // Newest first: the section registration is released before the injected
    // fiber that owns it. `splice` makes a second call a no-op.
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose()
      } catch (error) {
        contain(error)
      }
    }
  }
}

/** Dedupe by name, drop blank names and put the rest in code-unit name order. */
function normalizeServers(servers: readonly GuidanceServer[]): GuidanceServer[] {
  const byName = new Map<string, GuidanceServer>()
  for (const server of servers) {
    const name = server.name.trim()
    if (name === '' || byName.has(name)) continue
    byName.set(name, { ...server, name })
  }
  return [...byName.values()].sort((left, right) => compareNames(left.name, right.name))
}

/** One server bullet: state and the optional purpose. */
function serverBullet(server: GuidanceServer): string {
  const state =
    server.transport === undefined ? server.status : `${server.transport}, ${server.status}`
  const purpose = shorten(server.purpose, MAX_GUIDANCE_PURPOSE)
  return `- ${server.name} (${state})${purpose === '' ? '' : ` — ${purpose}`}`
}

/**
 * The flat inventory of the deferred surface: bare names only, sorted and
 * deduped, truncated to {@link MAX_GUIDANCE_HIDDEN_NAMES} with a `+N more`.
 * Descriptions and schemas are the expensive part, so the line carries names
 * only — the model picks the one it needs and runs a single targeted search
 * instead of rephrasing blind guesses.
 *
 * The tail sentence is the one place the route changes the advice. Where the
 * harness can declare a tool after the first request, deferral only trims the
 * request list — the tool stays registered, so a call by its exact full name
 * still executes and the search is how the model reads the description, not a
 * gate. Where it cannot, the tool is not declared at all: the name no longer
 * exists for the turn, and the model has to search first, so promising the
 * direct call there would send it into an "unknown tool" error.
 * @param deferred - names reachable only through the discovery tool right now.
 * @param directCalls - whether an exact-name call still executes (§
 * `GuidanceInput.directCalls`).
 * @returns one line, or an empty string when nothing is deferred.
 */
function hiddenNamesLine(deferred: ReadonlySet<string>, directCalls: boolean): string {
  const names = [...deferred].sort(compareNames)
  const shown = names.slice(0, MAX_GUIDANCE_HIDDEN_NAMES)
  const hidden = names.length - shown.length
  const list = hidden === 0 ? shown.join(', ') : `${shown.join(', ')} +${hidden} more`
  if (!directCalls) {
    return (
      `On demand right now: ${list} — none of them is in this request, so ask for one with ` +
      `\`${SEARCH_TOOL_NAME}\` (a keyword or the name) and it becomes callable from the next ` +
      'step on.'
    )
  }
  return (
    `On demand right now: ${list} — every one of them runs when called by its exact full ` +
    `name \`mcp__<server>__<tool>\`; search a name with \`${SEARCH_TOOL_NAME}\` first to see ` +
    'its description and parameters.'
  )
}

/**
 * The one-line mention of tools other plugins registered that this deployment
 * masks until a search activates them.
 *
 * The count is the number masked right now, not the size of the configured
 * family, so the sentence stays true after a search lifted half of it. The
 * patterns are quoted because they are the user's own configuration, and a
 * shortened list ends with a count rather than trailing off.
 * @param count - tools masked in this session right now.
 * @param patterns - the configured name patterns, in configured order.
 * @returns one sentence naming the search and the patterns.
 */
function hiddenForeignParagraph(count: number, patterns: readonly string[]): string {
  const subject = `${count} tool(s) registered by other plugins are hidden from this request; call \`${SEARCH_TOOL_NAME}\` to activate one`
  const shown = patterns.filter((pattern) => pattern !== '').slice(0, 6)
  if (shown.length === 0) return `${subject}.`
  const quoted = shown.map((pattern) => `\`${pattern}\``).join(', ')
  const rest = patterns.length - shown.length
  return `${subject} (patterns: ${quoted}${rest > 0 ? ` +${rest} more` : ''}).`
}

/** The paragraph that turns "a tool is missing" into "ask for it". */
function onDemandParagraph(offered: number, deferred: number): string {
  return (
    `${offered} of ${offered + deferred} MCP tool(s) are offered directly; the other ${deferred} ` +
    `are offered on demand — call \`${SEARCH_TOOL_NAME}\` with a keyword or a tool name (several ` +
    'words are matched one by one), and a tool it activates becomes callable from the next ' +
    'step. Search once with the best keywords you have; when the search reports no match, this ' +
    'project mounts no such ' +
    'tool — report the gap instead of rephrasing the search or guessing a name.'
  )
}

/**
 * The session-start "most used" line. The input arrives most-called first
 * (the seeded baseline's insertion order is the rank order), so the line
 * keeps that order and samples the top names before `+N more`.
 */
function mostUsedLine(mostUsed: readonly string[]): string {
  const unique: string[] = []
  const seen = new Set<string>()
  for (const name of mostUsed) {
    const trimmed = name.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    unique.push(trimmed)
  }
  if (unique.length === 0) return ''
  const shown = unique.slice(0, MAX_GUIDANCE_MOST_USED)
  const hidden = unique.length - shown.length
  const list = hidden === 0 ? shown.join(', ') : `${shown.join(', ')} +${hidden} more`
  return (
    `Most used in this project's sessions, offered from the first step on: ${list} — ` +
    'call them directly, no search needed.'
  )
}

/** Project label, or a neutral fallback for a blank/missing one. */
function label(project: string | undefined): string {
  const value = project?.trim() ?? ''
  return value === '' ? 'this project' : value
}

/** Trim a purpose and bound it, so one server cannot crowd the section. */
function shorten(text: string | undefined, max: number): string {
  const value = text?.trim() ?? ''
  if (value.length <= max) return value
  return `${value.slice(0, max - 1).replace(/\s+$/, '')}…`
}

/** Final guard: cut at the last complete line and add an ellipsis. */
function applyCap(text: string): string {
  if (text.length <= MAX_GUIDANCE_CHARS) return text
  const head = text.slice(0, MAX_GUIDANCE_CHARS - 1)
  const cut = head.lastIndexOf('\n')
  const body = (cut === -1 ? head : head.slice(0, cut)).replace(/\s+$/, '')
  return `${body}…`
}

/** Remove trailing path separators; a bare root collapses to an empty string. */
function stripSeparators(path: string): string {
  return path.replace(/[\\/]+$/, '')
}

function compareNames(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/** Read a disposer from either a function or an object with `dispose()`. */
function disposerOf(value: unknown): (() => void) | undefined {
  if (typeof value === 'function') return value as () => void
  if (typeof value === 'object' && value !== null) {
    const target = value as { dispose?: unknown }
    if (typeof target.dispose === 'function') {
      const dispose = target.dispose as () => void
      return () => {
        dispose.call(target)
      }
    }
  }
  return undefined
}
