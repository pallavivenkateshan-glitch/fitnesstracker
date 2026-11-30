import Anthropic from '@anthropic-ai/sdk'

// Used for the coaching features (chat and daily insight). Meal analysis and
// strength-note parsing use Gemini, see ./ai.ts
let client: Anthropic | undefined

export async function generateClaudeText({
  messages,
  system,
}: {
  messages: Anthropic.Beta.BetaMessageParam[]
  system?: string
}): Promise<string> {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

  const response = await client.beta.messages.create({
    model: 'claude-sonnet-5-5',
    // Includes thinking tokens, so keep this well above the visible reply length
    max_tokens: 16000,
    system,
    messages,
    // If a request is declined, the API retries it on a fallback model
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  })

  if (response.stop_reason === 'refusal') return ''

  // Thinking blocks can come first, so collect text blocks by type
  return response.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('')
    .trim()
}
