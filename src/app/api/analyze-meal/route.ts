import { NextRequest, NextResponse } from 'next/server'
import { AIUnavailableError, generateText } from '@/lib/ai'
import { generateClaudeText } from '@/lib/claude'

export const maxDuration = 60

// Together these must stay below maxDuration
const GEMINI_BUDGET_MS = 33_000
const CLAUDE_TIMEOUT_MS = 20_000

// The image formats Claude accepts
const CLAUDE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const

function parseMeal(text: string) {
  const jsonMatch = text.match(/\{[\s\S]*\}/)
  if (!jsonMatch) throw new Error('Could not parse AI response')
  return JSON.parse(jsonMatch[0])
}

async function analyzeWithClaude(prompt: string, images: { base64: string; mimeType: string }[]) {
  const imageBlocks = images.map((img) => {
    const mediaType = CLAUDE_IMAGE_TYPES.find((type) => type === (img.mimeType || 'image/jpeg'))
    if (!mediaType) throw new Error(`Claude cannot read ${img.mimeType} images`)
    return {
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: mediaType, data: img.base64 },
    }
  })

  const text = await generateClaudeText({
    messages: [{ role: 'user', content: [...imageBlocks, { type: 'text', text: prompt }] }],
    effort: 'low',
    timeoutMs: CLAUDE_TIMEOUT_MS,
  })

  const data = parseMeal(text)
  // Shown with the assumptions, so it is clear when the backup produced the estimate
  return { ...data, assumptions: `${data.assumptions ?? ''} (Estimated by Claude because Gemini was unavailable.)`.trim() }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { note } = body
    // Accept images[] (up to 2 photos of the same meal); legacy single imageBase64 still works
    const images: { base64: string; mimeType: string }[] = Array.isArray(body.images)
      ? body.images.filter((i: { base64?: string }) => i?.base64).slice(0, 2)
      : body.imageBase64
        ? [{ base64: body.imageBase64, mimeType: body.mimeType }]
        : []

    if (images.length === 0 && !note?.trim()) {
      return NextResponse.json({ error: 'Provide a photo or a description' }, { status: 400 })
    }

    const prompt = `You are a nutrition expert analyzing ${images.length > 1 ? 'photos of the same meal (e.g. different angles; do not double count)' : images.length === 1 ? 'a meal photo' : 'a food description'}. 
${note ? `Additional context from user: "${note}"` : ''}

Please analyze this meal and provide:
1. The meal name/description
2. Your portion size assumptions (be explicit, e.g. "1 chicken breast ~150g, 1 cup rice ~185g cooked")
3. Estimated macros

Respond in this exact JSON format (no markdown, just JSON):
{
  "name": "meal name",
  "assumptions": "detailed portion size assumptions stated clearly",
  "calories": 500,
  "protein": 35,
  "carbs": 45,
  "fat": 15,
  "confidence": "high|medium|low"
}`

    let text: string
    try {
      text = await generateText({
        contents: [
          {
            role: 'user',
            parts: [
              ...images.map((img) => ({
                inlineData: { mimeType: img.mimeType || 'image/jpeg', data: img.base64 },
              })),
              { text: prompt },
            ],
          },
        ],
        json: true,
        deadline: Date.now() + GEMINI_BUDGET_MS,
      })
    } catch (error) {
      if (!(error instanceof AIUnavailableError)) throw error

      console.error('Gemini unavailable, trying Claude:', error.message)
      try {
        return NextResponse.json(await analyzeWithClaude(prompt, images))
      } catch (claudeError) {
        console.error('Claude backup failed:', claudeError)
        throw error // report the original Gemini problem
      }
    }

    return NextResponse.json(parseMeal(text))
  } catch (error) {
    console.error('Analyze meal error:', error)
    if (error instanceof AIUnavailableError) {
      return NextResponse.json(
        { error: `${error.message} Try again in a few minutes, or enter the values yourself.` },
        { status: error.status }
      )
    }
    return NextResponse.json({ error: 'Failed to analyze meal' }, { status: 500 })
  }
}
