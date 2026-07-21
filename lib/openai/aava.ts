/**
 * Server-only OpenAI operations used by Aava.
 *
 * Keep API keys and calls in Route Handlers, Server Actions, or other server
 * code. Never import this module into a Client Component.
 */

import { toFile } from "openai";
import jpeg from "jpeg-js";
import { z } from "zod";
import { merchantLanguages, type MerchantLanguage } from "@/lib/language";
import { getOpenAI, openAIModels } from "@/lib/openai";
import {
  productAnalysisJsonSchema,
  productAnalysisSchema,
  type ProductAnalysis,
} from "@/lib/ai/product";

export type BinaryImage = {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/heif";
};

export type ImageSource = string | File | BinaryImage;

const VIDEO_FRAME_WIDTH = 720;
const VIDEO_FRAME_HEIGHT = 1280;

function fitJpegToVideoFrame(bytes: Uint8Array) {
  const source = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 128 });
  if (!source.width || !source.height) throw new Error("The Reel source photo could not be prepared.");
  if (source.width === VIDEO_FRAME_WIDTH && source.height === VIDEO_FRAME_HEIGHT) return bytes;

  const scale = Math.min(VIDEO_FRAME_WIDTH / source.width, VIDEO_FRAME_HEIGHT / source.height);
  const fittedWidth = Math.max(1, Math.round(source.width * scale));
  const fittedHeight = Math.max(1, Math.round(source.height * scale));
  const offsetX = Math.floor((VIDEO_FRAME_WIDTH - fittedWidth) / 2);
  const offsetY = Math.floor((VIDEO_FRAME_HEIGHT - fittedHeight) / 2);
  const output = new Uint8Array(VIDEO_FRAME_WIDTH * VIDEO_FRAME_HEIGHT * 4);

  for (let index = 0; index < output.length; index += 4) {
    output[index] = 244;
    output[index + 1] = 238;
    output[index + 2] = 228;
    output[index + 3] = 255;
  }

  for (let y = 0; y < fittedHeight; y += 1) {
    const sourceY = Math.min(source.height - 1, Math.max(0, Math.floor((y + 0.5) / scale)));
    for (let x = 0; x < fittedWidth; x += 1) {
      const sourceX = Math.min(source.width - 1, Math.max(0, Math.floor((x + 0.5) / scale)));
      const sourceIndex = (sourceY * source.width + sourceX) * 4;
      const outputIndex = ((y + offsetY) * VIDEO_FRAME_WIDTH + x + offsetX) * 4;
      output[outputIndex] = source.data[sourceIndex];
      output[outputIndex + 1] = source.data[sourceIndex + 1];
      output[outputIndex + 2] = source.data[sourceIndex + 2];
      output[outputIndex + 3] = 255;
    }
  }

  return new Uint8Array(jpeg.encode({ data: output, width: VIDEO_FRAME_WIDTH, height: VIDEO_FRAME_HEIGHT }, 92).data);
}

function normalizeImageMimeType(value: string | null | undefined): BinaryImage["mimeType"] {
  const mimeType = value?.split(";", 1)[0]?.trim().toLowerCase();
  if (mimeType === "image/png" || mimeType === "image/webp" || mimeType === "image/heic" || mimeType === "image/heif") return mimeType;
  return "image/jpeg";
}

export type AavaRequestContext = {
  /** Stable pseudonymous end-user ID for abuse monitoring; never use an email or phone number. */
  safetyIdentifier?: string;
};

export type ProductKnowledge = ProductAnalysis | Record<string, unknown>;

export type ProductImageVariant = "catalog" | "lifestyle" | "campaign";
export const visualStyles = ["vintage", "modern", "elegant", "minimal", "festive", "editorial"] as const;
export type ProductVisualStyle = (typeof visualStyles)[number];
export type RequestedVisualStyle = ProductVisualStyle | "auto";

function normalizeDirectionText(value: string, maximumCharacters: number) {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= maximumCharacters) return compact;
  const candidate = compact.slice(0, maximumCharacters - 1);
  const boundary = Math.max(candidate.lastIndexOf(". "), candidate.lastIndexOf("; "), candidate.lastIndexOf(", "), candidate.lastIndexOf(" "));
  const shortened = boundary >= Math.floor(maximumCharacters * 0.7) ? candidate.slice(0, boundary) : candidate;
  return `${shortened.trimEnd()}…`;
}

function conciseDirectionText(minimumCharacters: number, maximumCharacters: number) {
  return z.string().trim().min(minimumCharacters).transform((value) => normalizeDirectionText(value, maximumCharacters));
}

const visualDirectionSchema = z.object({
  style: z.enum(visualStyles),
  reason: conciseDirectionText(20, 300),
  art_direction: conciseDirectionText(30, 500),
  lighting: conciseDirectionText(15, 240),
  background: conciseDirectionText(15, 240),
  composition: conciseDirectionText(15, 240),
  styling: conciseDirectionText(15, 240),
  avoid: z.array(conciseDirectionText(2, 160)).min(2).max(10),
});

export type ProductVisualDirection = z.infer<typeof visualDirectionSchema>;

const visualDirectionJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    style: { type: "string", enum: visualStyles },
    reason: { type: "string" },
    art_direction: { type: "string" },
    lighting: { type: "string" },
    background: { type: "string" },
    composition: { type: "string" },
    styling: { type: "string" },
    avoid: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 10 },
  },
  required: ["style", "reason", "art_direction", "lighting", "background", "composition", "styling", "avoid"],
} as const;

export type SearchableProduct = {
  id: string;
  title: string;
  category?: string | null;
  fabric?: string | null;
  colors?: string[];
  occasions?: string[];
  styles?: string[];
  description?: string | null;
  price?: number | null;
  status?: string | null;
};

const pricingSuggestionSchema = z.object({
  currency: z.literal("INR"),
  suggested_min: z.number().nonnegative(),
  suggested_max: z.number().nonnegative(),
  recommended_price: z.number().nonnegative(),
  rationale: z.string().min(20),
  confidence: z.number().min(0).max(1),
  assumptions: z.array(z.string()).max(8),
  merchant_questions: z.array(z.string()).max(6),
});

export type PricingSuggestion = z.infer<typeof pricingSuggestionSchema>;

export type MerchantPositioning = "budget" | "mid" | "premium";

const pricingOptionsSchema = z.object({
  positioning: z.enum(["budget", "mid", "premium"]),
  currency: z.literal("INR"),
  options: z.array(z.object({
    strategy: z.enum(["fast_moving", "balanced", "higher_margin"]),
    price: z.number().positive(),
    expected_gross_margin_percent: z.number().min(0).max(100).nullable(),
    reasoning: z.string().min(20),
    tradeoffs: z.array(z.string()).min(1).max(5),
    best_for: z.string(),
  })).length(3),
  recommended_strategy: z.enum(["fast_moving", "balanced", "higher_margin"]),
  positioning_rationale: z.string().min(30),
  confidence: z.number().min(0).max(1),
  assumptions: z.array(z.string()).max(8),
  missing_inputs: z.array(z.string()).max(6),
});

export type PricingOptions = z.infer<typeof pricingOptionsSchema>;

const pricingOptionsJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    positioning: { type: "string", enum: ["budget", "mid", "premium"] },
    currency: { type: "string", enum: ["INR"] },
    options: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          strategy: { type: "string", enum: ["fast_moving", "balanced", "higher_margin"] },
          price: { type: "number", exclusiveMinimum: 0 },
          expected_gross_margin_percent: { type: ["number", "null"], minimum: 0, maximum: 100 },
          reasoning: { type: "string" },
          tradeoffs: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 5 },
          best_for: { type: "string" },
        },
        required: ["strategy", "price", "expected_gross_margin_percent", "reasoning", "tradeoffs", "best_for"],
      },
    },
    recommended_strategy: { type: "string", enum: ["fast_moving", "balanced", "higher_margin"] },
    positioning_rationale: { type: "string" },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    assumptions: { type: "array", items: { type: "string" }, maxItems: 8 },
    missing_inputs: { type: "array", items: { type: "string" }, maxItems: 6 },
  },
  required: ["positioning", "currency", "options", "recommended_strategy", "positioning_rationale", "confidence", "assumptions", "missing_inputs"],
} as const;

const pricingSuggestionJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    currency: { type: "string", enum: ["INR"] },
    suggested_min: { type: "number", minimum: 0 },
    suggested_max: { type: "number", minimum: 0 },
    recommended_price: { type: "number", minimum: 0 },
    rationale: { type: "string" },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    assumptions: { type: "array", items: { type: "string" }, maxItems: 8 },
    merchant_questions: { type: "array", items: { type: "string" }, maxItems: 6 },
  },
  required: [
    "currency",
    "suggested_min",
    "suggested_max",
    "recommended_price",
    "rationale",
    "confidence",
    "assumptions",
    "merchant_questions",
  ],
} as const;

const listingCopySchema = z.object({
  language: z.string(),
  title: z.string().min(3),
  description: z.string().min(40),
  short_caption: z.string().min(20),
  alt_text: z.string().min(10),
  highlights: z.array(z.string()).min(2).max(8),
  hashtags: z.array(z.string()).min(3).max(12),
  whatsapp_message: z.string().min(20),
  image_prompt: z.string().min(40),
});

export type ListingCopy = z.infer<typeof listingCopySchema>;

const completeListingContentSchema = z.object({
  language: z.string(),
  title: z.string().min(3).max(120),
  short_description: z.string().min(20).max(240),
  long_description: z.string().min(80).max(2_500),
  highlights: z.array(z.string()).min(3).max(8),
  instagram_captions: z.array(z.object({
    angle: z.enum(["product_details", "storytelling", "sales"]),
    caption: z.string().min(40).max(2_200),
    hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]+$/u)).min(3).max(15),
  })).length(3),
  image_alt_texts: z.object({
    catalog: z.string().min(10).max(240),
    lifestyle: z.string().min(10).max(240),
    campaign: z.string().min(10).max(240),
  }),
});

export type CompleteListingContent = z.infer<typeof completeListingContentSchema>;

const completeListingContentJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    language: { type: "string" },
    title: { type: "string" },
    short_description: { type: "string" },
    long_description: { type: "string" },
    highlights: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 8 },
    instagram_captions: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          angle: { type: "string", enum: ["product_details", "storytelling", "sales"] },
          caption: { type: "string" },
          hashtags: { type: "array", items: { type: "string", pattern: "^#[A-Za-z0-9_]+$" }, minItems: 3, maxItems: 15 },
        },
        required: ["angle", "caption", "hashtags"],
      },
    },
    image_alt_texts: {
      type: "object",
      additionalProperties: false,
      properties: {
        catalog: { type: "string" },
        lifestyle: { type: "string" },
        campaign: { type: "string" },
      },
      required: ["catalog", "lifestyle", "campaign"],
    },
  },
  required: ["language", "title", "short_description", "long_description", "highlights", "instagram_captions", "image_alt_texts"],
} as const;

const listingCopyJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    language: { type: "string" },
    title: { type: "string" },
    description: { type: "string" },
    short_caption: { type: "string" },
    alt_text: { type: "string" },
    highlights: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 8 },
    hashtags: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 12 },
    whatsapp_message: { type: "string" },
    image_prompt: { type: "string" },
  },
  required: [
    "language",
    "title",
    "description",
    "short_caption",
    "alt_text",
    "highlights",
    "hashtags",
    "whatsapp_message",
    "image_prompt",
  ],
} as const;

const imageFidelitySchema = z.object({
  passed: z.boolean(),
  similarity_score: z.number().min(0).max(1),
  color_match: z.number().min(0).max(1),
  fabric_match: z.number().min(0).max(1),
  pattern_match: z.number().min(0).max(1),
  silhouette_match: z.number().min(0).max(1),
  preserved_details: z.array(z.string()).max(12),
  differences: z.array(z.string()).max(12),
  blocking_issues: z.array(z.string()).max(8),
  recommendation: z.enum(["approve", "manual_review", "regenerate"]),
  summary: z.string(),
});

export type ImageFidelityResult = z.infer<typeof imageFidelitySchema>;

const imageFidelityJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    passed: { type: "boolean" },
    similarity_score: { type: "number", minimum: 0, maximum: 1 },
    color_match: { type: "number", minimum: 0, maximum: 1 },
    fabric_match: { type: "number", minimum: 0, maximum: 1 },
    pattern_match: { type: "number", minimum: 0, maximum: 1 },
    silhouette_match: { type: "number", minimum: 0, maximum: 1 },
    preserved_details: { type: "array", items: { type: "string" }, maxItems: 12 },
    differences: { type: "array", items: { type: "string" }, maxItems: 12 },
    blocking_issues: { type: "array", items: { type: "string" }, maxItems: 8 },
    recommendation: { type: "string", enum: ["approve", "manual_review", "regenerate"] },
    summary: { type: "string" },
  },
  required: [
    "passed",
    "similarity_score",
    "color_match",
    "fabric_match",
    "pattern_match",
    "silhouette_match",
    "preserved_details",
    "differences",
    "blocking_issues",
    "recommendation",
    "summary",
  ],
} as const;

const productSearchSchema = z.object({
  interpretation: z.string(),
  filters: z.object({
    categories: z.array(z.string()),
    fabrics: z.array(z.string()),
    colors: z.array(z.string()),
    occasions: z.array(z.string()),
    styles: z.array(z.string()),
    price_min: z.number().nonnegative().nullable(),
    price_max: z.number().nonnegative().nullable(),
    statuses: z.array(z.string()),
  }),
  ranked_results: z.array(z.object({
    product_id: z.string(),
    score: z.number().min(0).max(1),
    reason: z.string(),
  })),
  unmatched_constraints: z.array(z.string()),
});

export type NaturalLanguageProductSearch = z.infer<typeof productSearchSchema>;

const productSearchJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    interpretation: { type: "string" },
    filters: {
      type: "object",
      additionalProperties: false,
      properties: {
        categories: { type: "array", items: { type: "string" } },
        fabrics: { type: "array", items: { type: "string" } },
        colors: { type: "array", items: { type: "string" } },
        occasions: { type: "array", items: { type: "string" } },
        styles: { type: "array", items: { type: "string" } },
        price_min: { type: ["number", "null"], minimum: 0 },
        price_max: { type: ["number", "null"], minimum: 0 },
        statuses: { type: "array", items: { type: "string" } },
      },
      required: ["categories", "fabrics", "colors", "occasions", "styles", "price_min", "price_max", "statuses"],
    },
    ranked_results: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          product_id: { type: "string" },
          score: { type: "number", minimum: 0, maximum: 1 },
          reason: { type: "string" },
        },
        required: ["product_id", "score", "reason"],
      },
    },
    unmatched_constraints: { type: "array", items: { type: "string" } },
  },
  required: ["interpretation", "filters", "ranked_results", "unmatched_constraints"],
} as const;

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function imageSourceToUrl(source: ImageSource) {
  if (typeof source === "string") return source;

  if (source instanceof File) {
    const bytes = new Uint8Array(await source.arrayBuffer());
    return `data:${source.type};base64,${bytesToBase64(bytes)}`;
  }

  return `data:${source.mimeType};base64,${bytesToBase64(source.bytes)}`;
}

async function imageContent(sources: ImageSource[]) {
  return Promise.all(sources.map(async (source) => ({
    type: "input_image" as const,
    detail: "high" as const,
    image_url: await imageSourceToUrl(source),
  })));
}

function compactJson(value: unknown, maximumCharacters = 30_000) {
  const json = JSON.stringify(value);
  return json.length <= maximumCharacters ? json : `${json.slice(0, maximumCharacters)}…`;
}

async function structuredResponse<T>(options: {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  validator: z.ZodType<T>;
  prompt: string;
  images?: ImageSource[];
  model?: string;
  context?: AavaRequestContext;
}) {
  const content = [
    { type: "input_text" as const, text: options.prompt },
    ...(options.images ? await imageContent(options.images) : []),
  ];

  const response = await getOpenAI().responses.create({
    model: options.model ?? openAIModels.text,
    safety_identifier: options.context?.safetyIdentifier ?? "aava-server",
    input: [{ role: "user", content }],
    text: {
      format: {
        type: "json_schema",
        name: options.name,
        description: options.description,
        strict: true,
        schema: options.schema,
      },
    },
  });

  return options.validator.parse(JSON.parse(response.output_text));
}

export async function resolveProductVisualDirection(options: {
  product: ProductKnowledge;
  requestedStyle?: RequestedVisualStyle;
  context?: AavaRequestContext;
}) {
  const requestedStyle = options.requestedStyle ?? "auto";
  const direction = await structuredResponse({
    name: "aava_product_visual_direction",
    description: "A product-specific professional photography direction for an Indian fashion listing",
    schema: visualDirectionJsonSchema,
    validator: visualDirectionSchema,
    context: options.context,
    prompt: [
      "Act as a senior Indian fashion ecommerce art director. Create one precise photography direction for this product.",
      requestedStyle === "auto"
        ? "Choose the best style from vintage, modern, elegant, minimal, festive, or editorial based on the product itself. Elegant usually suits silk sarees and refined occasionwear; modern suits casual kurtas and everyday contemporary pieces; vintage suits heritage or handloom character; festive suits celebratory embellished pieces; minimal suits clean solids and quiet basics; editorial is for genuinely fashion-forward statement pieces. Do not default everything to editorial."
        : `The merchant selected ${requestedStyle}. Keep that exact style, but tailor it to this specific garment.`,
      "The direction must produce a genuinely new professional fashion photograph—not a filter applied to the merchant's phone photo.",
      "Plan a clean set, professional lighting, believable material texture, deliberate composition and restrained styling. The garment is the hero.",
      "Keep reason under 260 characters, art_direction under 450 characters, and each of lighting, background, composition and styling under 200 characters. Be concise rather than repetitive.",
      "Never change product identity: category, silhouette, colors, border, motifs, print placement, weave, embroidery, embellishments, included pieces or proportions.",
      "List distracting merchant-photo elements to avoid, such as bedsheets, household clutter, hangers, hands, harsh flash, blur, noise, compression artifacts and accidental creases.",
      `Product understanding: ${compactJson(options.product, 20_000)}`,
    ].join("\n\n"),
  });

  if (requestedStyle !== "auto" && direction.style !== requestedStyle) {
    throw new Error("OpenAI returned a visual direction that ignored the merchant's selected style");
  }

  return { direction, requestedStyle, model: openAIModels.text };
}

export async function transcribeMerchantAudio(options: {
  audio: File;
  language?: MerchantLanguage;
  contextPrompt?: string;
}) {
  const language = options.language ?? "en";
  const transcript = await getOpenAI().audio.transcriptions.create({
    file: options.audio,
    model: openAIModels.transcription,
    response_format: "json",
    language,
    prompt: options.contextPrompt ?? merchantLanguages[language].transcriptionPrompt,
  });

  return { text: transcript.text, model: openAIModels.transcription, language };
}

export async function analyseProduct(options: {
  photos: ImageSource[];
  voiceNote?: File | string;
  transcriptionLanguage?: MerchantLanguage;
  merchantContext?: string;
  context?: AavaRequestContext;
}) {
  if (options.photos.length === 0) throw new Error("At least one product photo is required");

  const transcriptionLanguage = options.transcriptionLanguage ?? "en";
  const transcript = typeof options.voiceNote === "string"
    ? options.voiceNote
    : options.voiceNote
      ? (await transcribeMerchantAudio({ audio: options.voiceNote, language: transcriptionLanguage })).text
      : "";

  const analysis = await structuredResponse({
    name: "aava_product_analysis",
    description: "Detailed, evidence-grounded analysis of an Indian fashion product",
    schema: productAnalysisJsonSchema,
    validator: productAnalysisSchema,
    model: openAIModels.vision,
    images: options.photos,
    context: options.context,
    prompt: [
      "You are Aava, an expert commerce operator for small Indian fashion sellers.",
      "Study every product photo and use the merchant's words as supporting context.",
      `The merchant selected ${merchantLanguages[transcriptionLanguage].label} (${transcriptionLanguage}) for this voice note. Understand English, Telugu, and natural code-switching directly. Preserve the source transcript exactly as supplied; never translate or romanize it. Return the structured catalog fields in English so the rest of the listing workflow remains consistent.`,
      "Describe only visible or merchant-confirmed facts. Never invent fabric composition, weave, artisan, region, certification, included pieces, or care requirements.",
      "Explain occasion fit and identify likely target customers using only shopping needs, life stage, wearing contexts and style preferences. Never infer caste, religion, health, income, or other sensitive traits.",
      "Use null when a nullable attribute cannot be verified, explain uncertainty through confidence scores, and write premium but factual Indian ecommerce copy.",
      "Pricing must be an INR recommendation, not a verified valuation. State assumptions and rely on visible construction, supplied costs, and merchant context.",
      transcript ? `Merchant voice-note transcript: ${transcript}` : "No voice note was supplied.",
      options.merchantContext ? `Merchant context: ${options.merchantContext}` : "No additional merchant context was supplied.",
    ].join("\n\n"),
  });

  return { analysis, transcript, model: openAIModels.vision };
}

export async function generatePricingSuggestion(options: {
  product: ProductKnowledge;
  costPrice?: number;
  targetMarginPercent?: number;
  merchantContext?: string;
  context?: AavaRequestContext;
}) {
  const suggestion = await structuredResponse({
    name: "aava_pricing_suggestion",
    description: "An explainable INR price suggestion for a fashion product",
    schema: pricingSuggestionJsonSchema,
    validator: pricingSuggestionSchema,
    context: options.context,
    prompt: [
      "Recommend a realistic INR selling-price range for this Indian fashion product.",
      "Treat the result as decision support, not a guaranteed market valuation. Do not claim live competitor research.",
      "Keep suggested_min <= recommended_price <= suggested_max. List uncertain assumptions and questions that would materially improve the estimate.",
      `Product: ${compactJson(options.product)}`,
      options.costPrice === undefined ? "Cost price: unknown" : `Cost price: INR ${options.costPrice}`,
      options.targetMarginPercent === undefined ? "Target margin: unknown" : `Target margin: ${options.targetMarginPercent}%`,
      options.merchantContext ? `Merchant context: ${options.merchantContext}` : "Merchant context: none",
    ].join("\n\n"),
  });

  if (suggestion.suggested_min > suggestion.recommended_price || suggestion.recommended_price > suggestion.suggested_max) {
    throw new Error("OpenAI returned an inconsistent price range");
  }

  return { suggestion, model: openAIModels.text };
}

export async function generatePricingOptions(options: {
  product: ProductKnowledge;
  positioning: MerchantPositioning;
  costPrice?: number;
  targetMarginPercent?: number;
  merchantContext?: string;
  context?: AavaRequestContext;
}) {
  const positionGuidance: Record<MerchantPositioning, string> = {
    budget: "Prioritize accessibility, faster conversion and credible value without implying poor quality.",
    mid: "Balance perceived quality, healthy margin and everyday or occasion value for the mainstream market.",
    premium: "Support a higher perceived-value position using only verified craftsmanship, materials and distinctiveness.",
  };

  const pricing = await structuredResponse({
    name: "aava_pricing_options",
    description: "Three explainable INR pricing strategies within a merchant-selected market position",
    schema: pricingOptionsJsonSchema,
    validator: pricingOptionsSchema,
    context: options.context,
    prompt: [
      "Create exactly three distinct INR price options for this Indian fashion product.",
      `Merchant positioning: ${options.positioning}. ${positionGuidance[options.positioning]}`,
      "The three strategies must be fast_moving (lower price for conversion), balanced (quality-value and margin), and higher_margin (upper defensible price). Prices must increase in that order while remaining consistent with the selected positioning.",
      "Choose one recommended strategy. Explain product-specific reasoning and honest tradeoffs. Do not claim live competitor research or guaranteed demand.",
      "If cost price is unknown, return null margins and list cost price as a missing input. Never invent a cost.",
      `AI product understanding: ${compactJson(options.product, 40_000)}`,
      options.costPrice === undefined ? "Merchant cost price: unknown" : `Merchant cost price: INR ${options.costPrice}`,
      options.targetMarginPercent === undefined ? "Target gross margin: unknown" : `Target gross margin: ${options.targetMarginPercent}%`,
      options.merchantContext ? `Merchant pricing context: ${options.merchantContext}` : "Merchant pricing context: none",
    ].join("\n\n"),
  });

  if (pricing.positioning !== options.positioning) {
    throw new Error("OpenAI returned pricing for the wrong merchant position");
  }

  const byStrategy = new Map(pricing.options.map((option) => [option.strategy, option]));
  const fast = byStrategy.get("fast_moving");
  const balanced = byStrategy.get("balanced");
  const margin = byStrategy.get("higher_margin");
  if (!fast || !balanced || !margin || !(fast.price < balanced.price && balanced.price < margin.price)) {
    throw new Error("OpenAI returned invalid or unordered pricing options");
  }
  if (!byStrategy.has(pricing.recommended_strategy)) {
    throw new Error("OpenAI recommended an unknown pricing strategy");
  }
  if (options.costPrice !== undefined && pricing.options.some((option) => option.price < options.costPrice!)) {
    throw new Error("OpenAI returned a price below the merchant cost");
  }

  const normalizedPricing: PricingOptions = {
    ...pricing,
    options: pricing.options.map((option) => ({
      ...option,
      expected_gross_margin_percent: options.costPrice === undefined
        ? null
        : Math.round(((option.price - options.costPrice) / option.price) * 1_000) / 10,
    })),
  };

  return { pricing: normalizedPricing, model: openAIModels.text };
}

export async function writeListingCopy(options: {
  product: ProductKnowledge;
  price?: number;
  language?: string;
  tone?: string;
  context?: AavaRequestContext;
}) {
  const copy = await structuredResponse({
    name: "aava_listing_copy",
    description: "Accurate product copy for an Indian fashion listing",
    schema: listingCopyJsonSchema,
    validator: listingCopySchema,
    context: options.context,
    prompt: [
      "Write polished, warm, conversion-friendly listing copy for an Indian fashion seller.",
      "Stay faithful to the supplied product understanding. Never add unsupported fabric, weave, origin, certification, dimensions, included pieces, or care claims.",
      `Language: ${options.language ?? "Indian English"}`,
      `Tone: ${options.tone ?? "premium, friendly and specific"}`,
      options.price === undefined ? "Price: not supplied" : `Price: INR ${options.price}`,
      `Product: ${compactJson(options.product)}`,
    ].join("\n\n"),
  });

  return { copy, model: openAIModels.text };
}

export async function writeCompleteListingContent(options: {
  product: ProductKnowledge;
  price?: number;
  language?: string;
  tone?: string;
  context?: AavaRequestContext;
}) {
  const content = await structuredResponse({
    name: "aava_complete_listing_content",
    description: "A complete, factual fashion listing and three Instagram caption angles",
    schema: completeListingContentJsonSchema,
    validator: completeListingContentSchema,
    context: options.context,
    prompt: [
      "Write complete ecommerce and Instagram content for this Indian fashion product.",
      "Stay strictly grounded in the supplied product understanding. Never invent fabric composition, artisan or regional origin, certifications, dimensions, included pieces, availability, discounts, scarcity, or care claims.",
      "Write a concise title, a scannable short description, and a detailed long description. Then write exactly three distinct Instagram captions: product_details, storytelling, and sales.",
      "The sales caption should invite an enquiry without invented urgency or guarantees. Hashtags must be relevant and must each begin with #.",
      `Language: ${options.language ?? "Indian English"}`,
      `Tone: ${options.tone ?? "premium, warm, specific and easy to understand"}`,
      options.price === undefined ? "Price: not supplied" : `Price: INR ${options.price}`,
      `Product understanding: ${compactJson(options.product, 40_000)}`,
    ].join("\n\n"),
  });

  const angles = new Set(content.instagram_captions.map((caption) => caption.angle));
  if (angles.size !== 3) throw new Error("OpenAI returned duplicate Instagram caption angles");

  return { content, model: openAIModels.text };
}

export async function generateProductImageVariant(options: {
  product: ProductKnowledge;
  variant: ProductImageVariant;
  originalPhotos?: ImageSource[];
  styleReference?: ImageSource;
  visualDirection?: ProductVisualDirection;
  correctionNotes?: string[];
  quality?: "standard" | "hd";
  context?: AavaRequestContext;
}) {
  const directions: Record<ProductImageVariant, string[]> = {
    catalog: [
      "Create the primary, straight-on full-length ecommerce catalog photograph.",
      "Professionally drape the exact supplied garment on the Aava headless beige canvas dress-form mannequin. For a saree, show the full saree drape and readable pallu and border; for a kurta set or lehenga, dress the same mannequin correctly for that garment construction.",
      "Keep the entire garment comfortably inside the vertical frame with an even warm studio exposure and a soft grounded shadow.",
    ],
    lifestyle: [
      "Create a second professional full-length product photograph in the same Aava mannequin studio.",
      "Keep the exact garment on the same headless beige canvas dress-form mannequin, using a subtle three-quarter camera angle and one or two restrained Indian craft props at the edge of frame.",
      "The garment must remain fully visible and dominant. Do not use a human model or change the studio architecture.",
    ],
    campaign: [
      "Create a refined campaign variation in the same Aava mannequin studio, still showing the full product.",
      "Keep the exact garment on the same headless beige canvas dress-form mannequin and use slightly more sculpted editorial light, while retaining the warm textured beige wall, understated floor and sparse props.",
      "Do not use a human model, crop product-defining edges or turn the image into a fantasy set.",
    ],
  };

  const prompt = [
    options.originalPhotos?.length
      ? `Use the ${options.originalPhotos.length} input photo${options.originalPhotos.length === 1 ? "" : "s"} strictly as visual identity references for the exact same Indian fashion product.`
      : "Generate a photorealistic vertical image of this exact Indian fashion product.",
    options.styleReference
      ? "The final input image is the Aava house-studio reference. Use it only for the headless beige canvas dress-form mannequin, dark wooden neck finial, warm textured beige plaster wall, understated neutral floor, sparse pottery or foliage, soft shadows and premium catalog composition. Never copy a garment, color, motif or border from that house reference."
      : "Use the fixed Aava house studio: a headless beige canvas dress-form mannequin with a dark wooden neck finial, warm textured beige plaster wall, understated neutral floor, sparse pottery or foliage and soft premium catalog lighting.",
    "The product photographs are authoritative for the merchandise; the Aava house reference is authoritative only for the mannequin, background, lighting and composition.",
    "Re-photograph the garment in a genuinely professional production: rebuild the set, lighting, camera work, styling and presentation from scratch. This must not look like a filtered, sharpened or background-blurred phone photo.",
    "Remove the merchant-photo environment completely, including bedsheets, household backgrounds, floors, hangers, hands, harsh phone flash, blur, digital noise, compression artifacts and accidental presentation creases.",
    "Preserve product identity exactly: garment category, silhouette, proportions, primary and secondary colors, border width and placement, motifs, print placement, weave appearance, embroidery, embellishments, drape and included pieces. Omit uncertain details instead of inventing them.",
    "Treat every visible merchandise detail as locked: reproduce the border band sequence, pallu geometry, motif spacing, zari pattern, blouse or dupatta contrast, edge colors and tassels from the source photos. The chosen mood may change only the studio light, camera angle and restrained props—not the garment design.",
    "Render physically believable fabric, stitching and surface texture with accurate color and commercial-grade sharpness. Keep the full garment comfortably inside frame; do not crop hems, borders, sleeves, dupattas or pallus.",
    options.visualDirection ? `Selected mood (${options.visualDirection.style}): ${compactJson(options.visualDirection, 2_000)}. Apply this selection only through subtle lighting warmth, camera mood and sparse props. It must never replace the fixed Aava mannequin or warm neutral house studio.` : "Mood: refined professional ecommerce photography inside the fixed Aava house studio.",
    ...directions[options.variant],
    "Show only one product look. Do not show a person, face, limbs, skin, hanger, clothing rack or flat-lay. Do not add text, logos, watermarks, price labels, extra garments, or misleading product details.",
    options.correctionNotes?.length ? `Mandatory corrections from the previous fidelity review: ${options.correctionNotes.join("; ")}` : "No previous correction notes.",
    `Product understanding: ${compactJson(options.product, 2_800)}`,
  ].join("\n\n").slice(0, 12_000);

  const quality = options.quality === "standard" ? "medium" : "high";
  const productReferences = options.originalPhotos?.slice(0, 6) ?? [];
  const references = options.styleReference ? [...productReferences, options.styleReference] : productReferences;
  const result = references.length
    ? await getOpenAI().images.edit({
      model: openAIModels.image,
      image: await Promise.all(references.map(async (source, index) => {
        const isHouseReference = Boolean(options.styleReference) && index === references.length - 1;
        const basename = isHouseReference ? "aava-house-studio-reference" : `product-reference-${index + 1}`;
        if (source instanceof File) return source;
        if (typeof source === "string") {
          const response = await fetch(source);
          if (!response.ok) throw new Error("A product reference photo could not be downloaded");
          return toFile(new Uint8Array(await response.arrayBuffer()), basename, { type: response.headers.get("content-type") ?? "image/jpeg" });
        }
        const extension = source.mimeType === "image/png" ? "png" : source.mimeType === "image/webp" ? "webp" : "jpg";
        return toFile(source.bytes, `${basename}.${extension}`, { type: source.mimeType });
      })),
      prompt,
      size: "1024x1536",
      quality,
      background: "opaque",
      output_format: "png",
      n: 1,
      user: options.context?.safetyIdentifier ?? "aava-server",
    })
    : await getOpenAI().images.generate({
      model: openAIModels.image,
      prompt,
      size: "1024x1536",
      quality,
      background: "opaque",
      output_format: "png",
      n: 1,
      user: options.context?.safetyIdentifier ?? "aava-server",
    });

  const image = result.data?.[0];
  if (!image?.b64_json) throw new Error(`The image model returned no ${options.variant} image data`);

  return {
    variant: options.variant,
    base64: image.b64_json,
    dataUrl: `data:image/png;base64,${image.b64_json}`,
    prompt,
    revisedPrompt: image.revised_prompt ?? null,
    model: openAIModels.image,
    sourcePhotoCount: productReferences.length,
  };
}

export async function generateListingImage(options: {
  product: ProductKnowledge;
  listingPrompt?: string;
  size?: "1024x1024" | "1792x1024" | "1024x1792";
  quality?: "standard" | "hd";
  context?: AavaRequestContext;
}) {
  if (options.size && options.size !== "1024x1792") {
    throw new Error("Aava product catalog generation currently uses a vertical canvas");
  }
  const result = await generateProductImageVariant({
    product: {
      ...options.product,
      ...(options.listingPrompt ? { additional_art_direction: options.listingPrompt } : {}),
    },
    variant: "catalog",
    quality: options.quality,
    context: options.context,
  });
  return {
    base64: result.base64,
    dataUrl: result.dataUrl,
    revisedPrompt: result.revisedPrompt,
    model: result.model,
  };
}

export async function createProductVideoReferenceFrame(options: {
  approvedImage: ImageSource;
  product: ProductKnowledge;
  productName: string;
  price?: number | null;
  visualStyle?: string | null;
  sourceKind?: "approved_catalog" | "merchant_original";
  context?: AavaRequestContext;
}) {
  const approvedImage = options.approvedImage;
  let bytes: Uint8Array;
  let mimeType: BinaryImage["mimeType"];
  if (approvedImage instanceof File) {
    bytes = new Uint8Array(await approvedImage.arrayBuffer());
    mimeType = normalizeImageMimeType(approvedImage.type || "image/png");
  } else if (typeof approvedImage === "string") {
    const response = await fetch(approvedImage);
    if (!response.ok) throw new Error("The approved product image could not be downloaded");
    bytes = new Uint8Array(await response.arrayBuffer());
    mimeType = normalizeImageMimeType(response.headers.get("content-type"));
  } else {
    bytes = approvedImage.bytes;
    mimeType = approvedImage.mimeType;
  }
  if (mimeType === "image/jpeg") bytes = fitJpegToVideoFrame(bytes);
  const sourceKind = options.sourceKind ?? "approved_catalog";
  const prompt = sourceKind === "merchant_original"
    ? "Reuse the merchant's original product photo without a generative image edit so the authentic colors, zari, border, pallu, motifs and weave remain the video source of truth."
    : "Reuse the merchant-approved catalog image without a generative image edit so its colors, zari, border, pallu, motifs and drape remain unchanged.";
  return {
    bytes,
    mimeType,
    prompt,
    model: sourceKind === "merchant_original" ? "merchant-original-source" : "approved-catalog-source",
  };
}

export async function startProductVideo(options: {
  referenceFrame: BinaryImage;
  product: ProductKnowledge;
  visualStyle?: string | null;
}) {
  const category = typeof options.product.category === "string" ? options.product.category : "other";
  const tactileRevealDirection = category === "saree"
    ? "Recompose the saree as a tactile product-detail film: broad, even pleats arranged on a soft warm-ivory textile surface, viewed from overhead or a gentle near-overhead angle. Keep the motif field and the complete true border visible together. Use one continuous, very slow diagonal camera glide. Near the middle, one natural hand may enter briefly from the frame edge to lift or unfold one layer and reveal the true pallu or contrast panel, then leave. If that reveal cannot be made without changing the saree, omit the hand and use camera motion only."
    : "Create an intimate tactile product-detail film on a soft warm-ivory textile surface. Use one continuous, very slow overhead or near-overhead camera glide across the garment, showing its construction, texture and defining details clearly. One natural hand may briefly reveal a real edge, panel, sleeve or dupatta only when it can do so without changing the product; otherwise use camera motion only.";
  const prompt = [
    "Create an 8-second, 9:16 premium Instagram Reel / WhatsApp Status from this exact merchant-approved catalog image.",
    "The merchant's product is the absolute source of truth and wins over every style instruction. Preserve the exact colors, border band sequence, pallu, motifs, zari, weave, embroidery, embellishments, edge colours and proportions in every frame. Do not invent, remove, recolor, morph, simplify or restyle any product detail. Never let a motif swim, flicker or change between frames.",
    tactileRevealDirection,
    "Match the supplied premium-reference feeling: simple, intimate and tactile rather than cinematic or busy. Use soft directional window sunlight, warm natural highlights, gentle real shadows and a restrained neutral set. The cloth fills most of the vertical frame. Avoid a mannequin spin, model walk, dark theatrical set, elaborate room, excessive props or glossy ad effects.",
    `Let the merchant's ${options.visualStyle || "elegant premium"} direction influence only the subtle warmth and mood; it must not change the product, composition discipline or quiet pace.`,
    "Absolutely no visible text of any kind: no letters, words, numerals, currency symbols, captions, lower thirds, subtitles, logos, labels, signs or watermarks. Do not invent decorative glyphs or pseudo-writing. The app supplies the exact English caption separately.",
    "Audio: use an original soft solo felt-piano instrumental with a slow, sparse, elegant melody and a very quiet neutral ambient bed. No vocals, lyrics, chanting, folk instruments, tanpura, santoor, bansuri, tabla, drums or percussion. No recognizable or copyrighted melody. Keep the music subtle, calm and premium.",
    "No person, face, body, jewellery or clothing is visible; only the optional single hand described above may enter briefly. Use one shot with no cuts, jumpy motion, camera shake, speed ramps, transitions, flashing lights or distracting props.",
    `Verified product understanding: ${compactJson(options.product, 3_000)}`,
  ].join("\n\n").slice(0, 10_000);

  const video = await getOpenAI().videos.create({
    model: openAIModels.video,
    prompt,
    input_reference: await toFile(options.referenceFrame.bytes, "aava-reel-reference.png", { type: options.referenceFrame.mimeType }),
    seconds: "8",
    size: "720x1280",
  });

  return { video, prompt, model: openAIModels.video, seconds: 8, size: "720x1280" as const };
}

export async function checkGeneratedImageFidelity(options: {
  originalPhotos: ImageSource[];
  generatedImage: ImageSource;
  product?: ProductKnowledge;
  minimumScore?: number;
  context?: AavaRequestContext;
}) {
  if (options.originalPhotos.length === 0) throw new Error("At least one original photo is required");

  const result = await structuredResponse({
    name: "aava_image_fidelity_check",
    description: "Visual comparison of a generated listing image against original product photos",
    schema: imageFidelityJsonSchema,
    validator: imageFidelitySchema,
    model: openAIModels.vision,
    images: [...options.originalPhotos, options.generatedImage],
    context: options.context,
    prompt: [
      "Compare the final image to every preceding original product photo. The final image is AI-generated.",
      "Check product identity, primary and secondary colors, fabric appearance, print, border, embroidery, embellishments, included pieces and silhouette.",
      "Penalize invented, removed, recolored or distorted product-defining details. Compare the exact border band sequence, pallu geometry, motif spacing, zari pattern, contrast pieces, edge colors and tassels. Any material change to one of these details is a blocking issue even when the image is beautiful.",
      "Ignore intentional changes to the room, set, model, mannequin, pose, lighting and camera angle. Those changes are expected because the goal is a completely new professional photograph, not a filtered phone photo.",
      `Passing threshold: ${options.minimumScore ?? 0.88}. Set passed=false when the similarity score is below this threshold or any blocking issue could mislead a buyer.`,
      options.product ? `Expected product facts: ${compactJson(options.product)}` : "No separate product facts were supplied.",
    ].join("\n\n"),
  });

  const threshold = options.minimumScore ?? 0.88;
  return {
    result: {
      ...result,
      passed: result.passed && result.similarity_score >= threshold && result.blocking_issues.length === 0,
    },
    model: openAIModels.vision,
  };
}

export async function searchProductsByNaturalLanguage(options: {
  query: string;
  candidates?: SearchableProduct[];
  limit?: number;
  context?: AavaRequestContext;
}) {
  const candidates = (options.candidates ?? []).slice(0, 100);
  const limit = Math.min(Math.max(options.limit ?? 12, 1), 30);

  const search = await structuredResponse({
    name: "aava_product_search",
    description: "Structured search intent and relevance ranking for a fashion catalog",
    schema: productSearchJsonSchema,
    validator: productSearchSchema,
    context: options.context,
    prompt: [
      "Interpret the shopper's natural-language fashion search into structured filters.",
      "If candidate products are supplied, rank only matching candidate IDs by semantic relevance. Never invent an ID. Return at most the requested limit.",
      "A score of 1 means an excellent match; exclude clearly incompatible products.",
      `Shopper query: ${options.query}`,
      `Result limit: ${limit}`,
      candidates.length ? `Candidate products: ${compactJson(candidates, 60_000)}` : "No candidates were supplied; return filters with an empty ranking.",
    ].join("\n\n"),
  });

  const allowedIds = new Set(candidates.map((product) => product.id));
  return {
    search: {
      ...search,
      ranked_results: search.ranked_results
        .filter((match) => allowedIds.has(match.product_id))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit),
    },
    model: openAIModels.text,
  };
}

const growthPlanSchema = z.object({
  headline: z.string().min(12).max(140),
  summary: z.string().min(40).max(500),
  gap_amount: z.number().min(0),
  gap_percent: z.number().min(0),
  levers: z.array(z.object({
    title: z.string().min(8).max(100),
    action: z.string().min(20).max(350),
    why: z.string().min(20).max(350),
    expected_impact: z.string().min(5).max(120),
    priority: z.enum(["high", "medium", "test"]),
    metric_to_watch: z.string().min(3).max(80),
    evidence: z.enum(["merchant_data", "catalog_signal", "hypothesis"]),
  })).min(3).max(5),
  weekly_focus: z.array(z.string().min(10).max(160)).min(3).max(4),
});

const growthPlanJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    headline: { type: "string" },
    summary: { type: "string" },
    gap_amount: { type: "number", minimum: 0 },
    gap_percent: { type: "number", minimum: 0 },
    levers: {
      type: "array",
      minItems: 3,
      maxItems: 5,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          action: { type: "string" },
          why: { type: "string" },
          expected_impact: { type: "string" },
          priority: { type: "string", enum: ["high", "medium", "test"] },
          metric_to_watch: { type: "string" },
          evidence: { type: "string", enum: ["merchant_data", "catalog_signal", "hypothesis"] },
        },
        required: ["title", "action", "why", "expected_impact", "priority", "metric_to_watch", "evidence"],
      },
    },
    weekly_focus: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 4 },
  },
  required: ["headline", "summary", "gap_amount", "gap_percent", "levers", "weekly_focus"],
} as const;

export type MerchantGrowthPlan = z.infer<typeof growthPlanSchema>;

export async function analyseMerchantGrowth(options: {
  currentRevenue: number;
  revenueTarget: number;
  metrics: Record<string, unknown>;
  catalog: Array<Record<string, unknown>>;
  context?: AavaRequestContext;
}) {
  const plan = await structuredResponse({
    name: "aava_merchant_growth_plan",
    description: "An evidence-grounded monthly growth plan for a small Indian fashion seller",
    schema: growthPlanJsonSchema,
    validator: growthPlanSchema,
    context: options.context,
    prompt: [
      "Act as a practical commerce growth operator for a small Indian fashion seller.",
      "Analyse the gap between current monthly revenue and the merchant's target, then recommend 3 to 5 specific, achievable levers.",
      "Use exact price bands, product counts, categories, image types or conversion metrics only when the supplied evidence supports them.",
      "Never invent orders, revenue, engagement uplift, conversion rates, customer segments or causal claims. If engagement or sales evidence is unavailable, label the recommendation as a hypothesis and phrase it as a test.",
      "Prioritize actions the merchant can complete this week: catalog gaps, price architecture, content coverage, publishing cadence, and product presentation.",
      `Current monthly revenue: INR ${options.currentRevenue}`,
      `Monthly revenue target: INR ${options.revenueTarget}`,
      `Merchant metrics: ${compactJson(options.metrics, 20_000)}`,
      `Published catalog: ${compactJson(options.catalog, 30_000)}`,
    ].join("\n\n"),
  });

  return { plan, model: openAIModels.text };
}
