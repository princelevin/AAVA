import { z } from "zod";

export const productAnalysisSchema = z.object({
  title: z.string().min(3),
  category: z.enum(["saree", "kurta_set", "lehenga", "dress", "dupatta", "blouse", "other"]),
  fabric: z.string().min(2),
  color: z.string().min(2),
  work: z.string(),
  occasions: z.array(z.string()).min(1).max(6),
  description: z.string().min(40),
  short_caption: z.string().min(20),
  hashtags: z.array(z.string()).min(3).max(12),
  price_suggestion: z.object({
    min: z.number().nonnegative(),
    max: z.number().positive(),
    recommended: z.number().positive(),
    rationale: z.string().min(20),
    confidence: z.number().min(0).max(1),
  }),
  image_prompt: z.string().min(40),
});

export type ProductAnalysis = z.infer<typeof productAnalysisSchema>;

export const productAnalysisJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string" },
    category: { type: "string", enum: ["saree", "kurta_set", "lehenga", "dress", "dupatta", "blouse", "other"] },
    fabric: { type: "string" },
    color: { type: "string" },
    work: { type: "string" },
    occasions: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 6 },
    description: { type: "string" },
    short_caption: { type: "string" },
    hashtags: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 12 },
    price_suggestion: {
      type: "object",
      additionalProperties: false,
      properties: {
        min: { type: "number", minimum: 0 },
        max: { type: "number", minimum: 0 },
        recommended: { type: "number", minimum: 0 },
        rationale: { type: "string" },
        confidence: { type: "number", minimum: 0, maximum: 1 },
      },
      required: ["min", "max", "recommended", "rationale", "confidence"],
    },
    image_prompt: { type: "string" },
  },
  required: ["title", "category", "fabric", "color", "work", "occasions", "description", "short_caption", "hashtags", "price_suggestion", "image_prompt"],
} as const;

