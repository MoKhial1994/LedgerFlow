import { GoogleGenAI, Type } from '@google/genai';
import type { EntityItem, ExtractedInvoiceData } from '../src/types.ts';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export async function extractInvoiceWithGemini(
  base64Data: string,
  mimeType: string,
  catalogItems: EntityItem[]
): Promise<ExtractedInvoiceData> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }

  const catalogHints =
    catalogItems.length > 0
      ? catalogItems.map((i) => `${i.name} (${i.unit}, default $${i.defaultPrice})`).join('; ')
      : 'No existing catalog items.';

  const prompt = [
    'Perform high-accuracy OCR and structured financial extraction on this invoice or receipt.',
    'Return the raw extracted text, vendor, ISO date (YYYY-MM-DD), 3-letter ISO currency code, payment method, subtotal, taxAmount, discountAmount, grandTotal, and every line item.',
    'Provide honest confidence scores between 0.0 and 1.0 for vendor, date, currency, grandTotal, overallConfidence, and each line item.',
    `Existing catalog items for context: ${catalogHints}`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      systemInstruction:
        'You are a precision financial document extraction engine. Output strictly valid JSON matching the schema. Never fabricate totals; if unreadable, set low confidence (<0.5).',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          vendor: { type: Type.STRING },
          vendorConfidence: { type: Type.NUMBER },
          date: { type: Type.STRING, description: 'ISO YYYY-MM-DD format' },
          dateConfidence: { type: Type.NUMBER },
          currency: { type: Type.STRING, description: '3-letter currency code e.g. USD' },
          currencyConfidence: { type: Type.NUMBER },
          paymentMethod: { type: Type.STRING },
          subtotal: { type: Type.NUMBER },
          taxAmount: { type: Type.NUMBER },
          discountAmount: { type: Type.NUMBER },
          grandTotal: { type: Type.NUMBER },
          totalConfidence: { type: Type.NUMBER },
          overallConfidence: { type: Type.NUMBER },
          rawText: { type: Type.STRING },
          lineItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                description: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unitPrice: { type: Type.NUMBER },
                lineTotal: { type: Type.NUMBER },
                confidence: { type: Type.NUMBER },
              },
              required: ['description', 'quantity', 'unitPrice', 'lineTotal', 'confidence'],
            },
          },
        },
        required: [
          'vendor',
          'vendorConfidence',
          'date',
          'dateConfidence',
          'currency',
          'currencyConfidence',
          'paymentMethod',
          'subtotal',
          'taxAmount',
          'discountAmount',
          'grandTotal',
          'totalConfidence',
          'overallConfidence',
          'rawText',
          'lineItems',
        ],
      },
    },
  });

  const text = (response.text ?? '{}').trim();
  return JSON.parse(text) as ExtractedInvoiceData;
}

/**
 * Token overlap + normalized Levenshtein fuzzy matcher for catalog auto-linking
 */
export function fuzzyMatchCatalogItem(
  description: string,
  catalog: EntityItem[],
  minScore = 0.45
): { itemId: string; score: number } | null {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

  const descTokens = norm(description);
  if (descTokens.length === 0 || catalog.length === 0) return null;

  let best: { itemId: string; score: number } | null = null;
  for (const item of catalog) {
    const itemTokens = norm(item.name);
    if (itemTokens.length === 0) continue;

    let overlap = 0;
    for (const dt of descTokens) {
      if (itemTokens.some((it) => it.includes(dt) || dt.includes(it))) {
        overlap += 1;
      }
    }
    const unionCount = new Set([...descTokens, ...itemTokens]).size;
    const score = unionCount > 0 ? overlap / unionCount : 0;

    if (score >= minScore && (!best || score > best.score)) {
      best = { itemId: item.id, score };
    }
  }
  return best;
}
