import { z } from "zod";

export const productAnalysisSchema = z.object({
  title: z.string().min(3),
  category: z.enum(["saree", "kurta_set", "lehenga", "dress", "dupatta", "blouse", "other"]),
  subcategory: z.string().nullable(),
  fabric: z.string().min(2),
  color: z.string().min(2),
  colors: z.array(z.string()).min(1).max(8),
  work: z.string(),
  occasions: z.array(z.string()).min(1).max(6),
  styles: z.array(z.string()).min(1).max(8),
  pattern: z.string().nullable(),
  weave: z.string().nullable(),
  embellishments: z.array(z.string()).max(10),
  silhouette: z.string().nullable(),
  care_instructions: z.array(z.string()).min(1).max(6),
  confidence_scores: z.object({
    fabric: z.number().min(0).max(1),
    color: z.number().min(0).max(1),
    overall: z.number().min(0).max(1),
  }),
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
    subcategory: { type: ["string", "null"] },
    fabric: { type: "string" },
    color: { type: "string" },
    colors: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 8 },
    work: { type: "string" },
    occasions: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 6 },
    styles: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 8 },
    pattern: { type: ["string", "null"] },
    weave: { type: ["string", "null"] },
    embellishments: { type: "array", items: { type: "string" }, maxItems: 10 },
    silhouette: { type: ["string", "null"] },
    care_instructions: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 6 },
    confidence_scores: {
      type: "object",
      additionalProperties: false,
      properties: {
        fabric: { type: "number", minimum: 0, maximum: 1 },
        color: { type: "number", minimum: 0, maximum: 1 },
        overall: { type: "number", minimum: 0, maximum: 1 },
      },
      required: ["fabric", "color", "overall"],
    },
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
  required: ["title", "category", "subcategory", "fabric", "color", "colors", "work", "occasions", "styles", "pattern", "weave", "embellishments", "silhouette", "care_instructions", "confidence_scores", "description", "short_caption", "hashtags", "price_suggestion", "image_prompt"],
} as const;
