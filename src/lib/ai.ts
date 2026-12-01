import { ApiError, GoogleGenAI, ThinkingLevel, type ContentListUnion } from '@google/genai'

// Override with the GEMINI_MODEL / GEMINI_BACKUP_MODEL env vars to switch models without a code change
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash'
const BACKUP_MODEL =
  process.env.GEMINI_BACKUP_MODEL || (MODEL === 'gemini-3.8-flash' ? 'gemini-3.6-flash' : 'gemini-3.8-flash')

const ATTEMPT_TIMEOUT_MS = 20_000
const TOTAL_TIMEOUT_MS = 45_000
// Not worth starting a request with less time than this left
const MIN_ATTEMPT_MS = 3_000
const RETRY_DELAY_MS = 1_000
const UNAVAILABLE_STATUSES = [500, 502, 503, 504]

// The message is safe to show to the user
export class AIUnavailableError extends Error {
  constructor(message: string, public status: 429 | 503 | 504) {
    super(message)
    this.name = 'AIUnavailableError'
  }
}

const busy = () => new AIUnavailableError('Gemini is busy right now.', 503)
const tooSlow = () => new AIUnavailableError('Gemini took too long to respond.', 504)

let client: GoogleGenAI | undefined

// Tries the main model, retries it once if it is unavailable, then tries the backup model.
// A timeout skips the retry and goes straight to the backup.
export async function generateText({
  contents,
  json = false,
  deadline = Date.now() + TOTAL_TIMEOUT_MS,
}: {
  contents: ContentListUnion
  json?: boolean
  // Time (ms since epoch) by which all attempts must finish
  deadline?: number
}): Promise<string> {
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })

  const attempts = [MODEL, MODEL, BACKUP_MODEL]
  let failure = tooSlow()

  for (let i = 0; i < attempts.length; i++) {
    const remaining = deadline - Date.now()
    if (remaining < MIN_ATTEMPT_MS) break

    const model = attempts[i]
    const signal = AbortSignal.timeout(Math.min(ATTEMPT_TIMEOUT_MS, remaining))

    try {
      // The SDK makes a single request unless retryOptions is set, so retries happen only here
      const response = await client.models.generateContent({
        model,
        contents,
        config: {
          abortSignal: signal,
          // Includes thinking tokens, so keep this well above the visible reply length
          maxOutputTokens: 8192,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          ...(json ? { responseMimeType: 'application/json' } : {}),
        },
      })
      return response.text?.trim() ?? ''
    } catch (error) {
      console.error(`Gemini request to ${model} failed:`, error)
      const status = error instanceof ApiError ? error.status : undefined

      if (signal.aborted) {
        failure = tooSlow()
        if (i === 0) i = 1 // skip the same-model retry
      } else if (status !== undefined && UNAVAILABLE_STATUSES.includes(status)) {
        failure = busy()
        if (i === 0) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
      } else if (i === 2) {
        // The backup failed for its own reason, so report why the main model failed
        break
      } else if (status === 429) {
        throw new AIUnavailableError('The Gemini usage limit has been reached.', 429)
      } else {
        throw error // bad key, bad request etc: retrying will not help
      }
    }
  }

  throw failure
}
