import { Store } from '@/lib/nimi/preferences'

export const NOTEGEN_LIMITED_MODEL = 'Limited'
export const NOTEGEN_FREE_MODEL = 'free'
export const NOTEGEN_LIMITED_STORE = 'sponsored-model-usage.json'
export const NOTEGEN_LIMITED_USAGE_KEY = 'tokenUsage'

interface TokenUsage {
  date: string
  tokens: number
}

function tokensForDate(usage: TokenUsage | undefined, date: string): number {
  return usage?.date === date && Number.isSafeInteger(usage.tokens) && usage.tokens >= 0 ? usage.tokens : 0
}

export function noteGenUsageDate(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export async function getNoteGenLimitedUsage(): Promise<number> {
  const store = await Store.load(NOTEGEN_LIMITED_STORE, { autoSave: false })
  const usage = await store.get<TokenUsage>(NOTEGEN_LIMITED_USAGE_KEY)
  return tokensForDate(usage, noteGenUsageDate())
}

/** Resolve the paid/free model using this device's observed token usage. */
