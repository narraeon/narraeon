import { isAbsolute, win32 } from "node:path";

/** Canonical, cross-platform paths shared by both portable content ZIP transports. */
export function normalizePortableContentPath(input: string): string {
  if (
    input.length === 0 ||
    input.includes("\0") ||
    isAbsolute(input) ||
    win32.isAbsolute(input)
  ) {
    throw new Error("A content-package path must be a non-empty relative path");
  }
  const segments = input.replaceAll("\\", "/").split("/");
  if (segments.some((segment) => segment === "..")) {
    throw new Error(
      "A content-package path must not traverse to a parent directory",
    );
  }
  const normalizedSegments = segments
    .filter((segment) => segment.length > 0 && segment !== ".")
    .map((segment) => segment.normalize("NFC"));
  if (normalizedSegments.length === 0) {
    throw new Error("A normalized content-package path must not be empty");
  }
  for (const segment of normalizedSegments) {
    assertPortablePathSegment(segment);
  }
  const normalized = normalizedSegments.join("/");
  if (Buffer.byteLength(normalized, "utf8") > 4_096) {
    throw new Error("A content-package path exceeds the safe length limit");
  }
  return normalized;
}

function assertPortablePathSegment(segment: string): void {
  if (
    Buffer.byteLength(segment, "utf8") > 255 ||
    hasUnsafePortableCharacter(segment) ||
    segment.endsWith(".") ||
    segment.endsWith(" ")
  ) {
    throw new Error(
      "A content-package path contains a name that is unsafe across platforms",
    );
  }
  const baseName = segment.split(".", 1)[0]?.toUpperCase();
  if (
    baseName !== undefined &&
    /^(?:AUX|CON|NUL|PRN|COM[1-9]|LPT[1-9])$/u.test(baseName)
  ) {
    throw new Error("A content-package path uses a reserved device name");
  }
}

function hasUnsafePortableCharacter(segment: string): boolean {
  return [...segment].some((character) => {
    const codePoint = character.codePointAt(0);
    return (
      codePoint === undefined ||
      codePoint <= 0x1f ||
      codePoint === 0x7f ||
      '<>:"|?*'.includes(character)
    );
  });
}
