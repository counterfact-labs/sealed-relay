/** Opened instructions and programs share a snapshot that callers cannot mutate. */
export function freezeData<T>(data: T): T {
  if (data && typeof data === "object") {
    for (const child of Object.values(data)) freezeData(child);
    Object.freeze(data);
  }
  return data;
}
