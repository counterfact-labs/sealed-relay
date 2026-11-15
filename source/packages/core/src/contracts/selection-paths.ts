import { z } from "zod";

// Canonical relative paths keep a saved scope independent of host separators and cwd.
export const selectionPathSchema = z.string().min(1).max(4096).regex(/^(?![A-Za-z]:)[^\\\p{C}\p{Zl}\p{Zp}]+$/u)
  .refine(path => path.split("/").every(part => part !== "" && part !== "." && part !== ".."));
export const snapshotIdSchema = z.string().min(1).max(256).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);

// The adapter proves realpath containment; a schema can only check the absolute-path shape.
export const launchRootSchema = z.string().min(1).max(4096).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u)
  .refine(path => path.startsWith("/") || path.startsWith("\\\\") || /^[A-Za-z]:[/\\]/.test(path));
