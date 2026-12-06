import fs from "node:fs";
import path from "node:path";

/**
 * Compute a collision-free file path inside `dir` by appending ` (1)`, ` (2)`, etc.
 */
export function findUniqueFilePath(
  dir: string,
  fileName: string,
  pathImpl: Pick<typeof path, "extname" | "basename" | "join"> = path
): string {
  const ext = pathImpl.extname(fileName);
  const stem = pathImpl.basename(fileName, ext);
  let candidate = pathImpl.join(dir, fileName);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = pathImpl.join(dir, `${stem} (${i})${ext}`);
    i += 1;
  }
  return candidate;
}
