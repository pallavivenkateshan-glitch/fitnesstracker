import { NextRequest, NextResponse } from 'next/server'
import { AIUnavailableError, generateText } from '@/lib/ai'

// Must stay above the total Gemini time limit in lib/ai.ts
export const maxDuration = 60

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

    const text = await generateText({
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
    })

    // Parse JSON from response
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      return NextResponse.json({ error: 'Could not parse AI response' }, { status: 500 })
    }

    const data = JSON.parse(jsonMatch[0])
    return NextResponse.json(data)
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
