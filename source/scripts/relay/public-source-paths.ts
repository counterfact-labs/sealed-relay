import { classifySourceModule } from "../source-boundary";

export function assertPublicSourcePath(path: string): void {
  if (!classifySourceModule(path).publicSourceAllowed) throw new Error("Forbidden public source path");
}

export function assertPublicChildSourcePath(path: string): void {
  if (!classifySourceModule(path).childSourceAllowed) throw new Error("Forbidden public source path");
}

export function assertPublicCopySet(computed: ReadonlySet<string>, copied: readonly string[]): void {
  if (new Set(copied).size !== copied.length || copied.length !== computed.size || copied.some(path => !computed.has(path))) {
    throw new Error("Public copy differs from computed file set");
  }
  copied.forEach(assertPublicSourcePath);
}
