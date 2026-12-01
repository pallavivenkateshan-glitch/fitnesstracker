import Anthropic from '@anthropic-ai/sdk'

// Used for the coaching features (chat and daily insight), and as the backup for
// meal analysis. Meal analysis and strength-note parsing use Gemini first, see ./ai.ts
let client: Anthropic | undefined

export async function generateClaudeText({
  messages,
  system,
  effort,
  timeoutMs,
}: {
  messages: Anthropic.Beta.BetaMessageParam[]
  system?: string
  effort?: 'low' | 'medium' | 'high'
  // Hard time limit. When set, the SDK does not retry, so the limit covers the whole call
  timeoutMs?: number
}): Promise<string> {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

  const response = await client.beta.messages.create(
    {
      model: 'claude-sonnet-5-5',
      // Includes thinking tokens, so keep this well above the visible reply length
      max_tokens: 16000,
      system,
      messages,
      ...(effort ? { output_config: { effort } } : {}),
      // If a request is declined, the API retries it on a fallback model
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    },
    timeoutMs ? { signal: AbortSignal.timeout(timeoutMs), maxRetries: 0 } : undefined
  )

  if (response.stop_reason === 'refusal') return ''

  // Thinking blocks can come first, so collect text blocks by type
  return response.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('')
    .trim()
}
