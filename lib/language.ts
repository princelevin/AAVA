export const merchantLanguages = {
  en: {
    label: "English",
    nativeLabel: "English",
    speechRecognitionCode: "en-IN",
    transcriptionPrompt: "Saree, kurta, lehenga, dupatta, fabric, silk, Kanchipuram, embroidery, size, cost, margin, price and rupees.",
  },
  te: {
    label: "Telugu",
    nativeLabel: "తెలుగు",
    speechRecognitionCode: "te-IN",
    transcriptionPrompt: "చీర, కుర్తా, లెహంగా, దుపట్టా, బట్ట, పట్టు, కంచిపట్టు, ఎంబ్రాయిడరీ, సైజు, కొనుగోలు ధర, లాభం, అమ్మకం ధర, రూపాయలు.",
  },
} as const;

export type MerchantLanguage = keyof typeof merchantLanguages;

export function isMerchantLanguage(value: unknown): value is MerchantLanguage {
  return typeof value === "string" && value in merchantLanguages;
}
