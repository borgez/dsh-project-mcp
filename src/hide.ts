/**
 * The name filter behind `hiddenTools`.
 *
 * The setting names tools *other* plugins register — a whole `android_*`
 * family, `ego_*`, one `mcp__kaeru__*` server — and a session keeps the matched
 * ones out of its own request until it activates them. Deciding what a pattern
 * selects is a small, pure contract, so it lives here rather than inside the
 * runtime that installs the mask: a person writes those patterns in a profile
 * document, and this is the meaning they get.
 *
 * The syntax is deliberately tiny: `*` matches any run of characters (including
 * none), everything else is literal. No `?`, no classes, no escaping — a tool
 * name has no metacharacters worth escaping, and a filter that can be reasoned
 * about by reading it is worth more than one that can express any regex.
 *
 * @module hide
 */

/** One pattern plus the surface it selects from. */
export interface HidePlanInput {
  /**
   * The names the session could see before hiding anything, in registry order.
   *
   * Read from the registry's global view, because the tools this setting is for
   * belong to other plugins — they are inherited, never registered in the
   * session's own layer.
   */
  readonly available: readonly string[]
  /** The configured patterns: `android_*`, `ego_*`, an exact name. */
  readonly patterns: readonly string[]
  /**
   * Names the session already offers: its counter baseline, activations,
   * context-driven offers, and pins. Hiding what is offered would take a tool
   * away from the model that asked for it, so these never enter the mask.
   */
  readonly offered: ReadonlySet<string>
  /**
   * Names this plugin must keep reachable whatever the patterns say — the
   * discovery tool is the one lease on everything else.
   */
  readonly exempt?: ReadonlySet<string>
}

/**
 * Whether one tool name matches one pattern.
 *
 * `*` is the only metacharacter and stands for any run of characters, including
 * the empty one: `android_*` matches `android_boot` and `android_`, never
 * `android`. Matching is case-sensitive, as tool names are.
 *
 * @param name - the tool name to test.
 * @param pattern - one configured pattern.
 * @returns whether the pattern selects the name.
 */
export function matchToolName(name: string, pattern: string): boolean {
  if (!pattern.includes('*')) return name === pattern
  // Escape everything regex-special except `*`, then let `*` mean "any run".
  // The character class is written out rather than built from a string so the
  // escaping itself stays readable.
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`).test(name)
}

/**
 * The names one session must keep out of its request right now.
 *
 * Registry order is preserved, because the mask it feeds is rebuilt whenever it
 * moves and a stable order keeps that comparison cheap and the log readable.
 * A name is left out when the session already offers it (an activation must
 * survive its own hiding) or when the caller exempts it (the discovery tool
 * cannot be hidden by a pattern that happens to match it).
 *
 * @param input - the candidate surface, the patterns, and the exemptions.
 * @returns the names to hide, in the order they were offered.
 */
export function hiddenNamesOf(input: HidePlanInput): string[] {
  if (input.patterns.length === 0) return []
  const hidden: string[] = []
  for (const name of input.available) {
    if (input.offered.has(name)) continue
    if (input.exempt?.has(name) === true) continue
    if (!input.patterns.some((pattern) => matchToolName(name, pattern))) continue
    hidden.push(name)
  }
  return hidden
}
