import { classifySourceModule } from "../source-boundary";

export function privateEngineInput(path: string): boolean {
  return !classifySourceModule(path).loaderAllowed;
}
