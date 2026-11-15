export type AnalysisSize = Readonly<{ totalBytes: number; instructionBytes: number; fileCount: number }>;

const sizeKeys = ["totalBytes", "instructionBytes", "fileCount"] as const;
const invalidSize = () => new Error("Invalid analysis size");
const safeCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Only these three path-free measurements cross the product boundary. */
export function parseAnalysisSize(value: unknown): AnalysisSize {
  if (!value || typeof value !== "object" || Array.isArray(value) || Reflect.ownKeys(value).length !== sizeKeys.length ||
    sizeKeys.some(key => !Object.hasOwn(value, key) || !safeCount(Reflect.get(value, key)))) throw invalidSize();
  const { totalBytes, instructionBytes, fileCount } = value as AnalysisSize;
  if (instructionBytes > totalBytes) throw invalidSize();
  return { totalBytes, instructionBytes, fileCount };
}
