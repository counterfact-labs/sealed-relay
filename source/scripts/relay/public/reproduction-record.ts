type Record = { relayVersion?: unknown; childSha256?: unknown; image?: { config?: { engine?: unknown } } | null };

/** A missing child pin may describe only the historical release that had no analysis engine. */
export function checkedChildHash(record: Record): string | undefined {
  const required = record.relayVersion !== "1.0.1" || record.image?.config?.engine !== undefined;
  const hash = record.childSha256;
  if (hash === undefined && !required) return undefined;
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid analysis child hash");
  return hash;
}
