import { GoogleGenAI, ThinkingLevel, type ContentListUnion } from '@google/genai'

// Override with the GEMINI_MODEL env var to switch models without a code change
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash'

let client: GoogleGenAI | undefined

export async function generateText({
  contents,
  system,
  json = false,
}: {
  contents: ContentListUnion
  system?: string
  json?: boolean
}): Promise<string> {
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })

  const response = await client.models.generateContent({
    model: MODEL,
    contents,
    config: {
      systemInstruction: system,
      // Includes thinking tokens, so keep this well above the visible reply length
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  })

  return response.text?.trim() ?? ''
}
