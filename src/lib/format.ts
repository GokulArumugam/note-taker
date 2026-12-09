export function countWords(text: string): number {
  const clean = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/[#>*_~\-[\]()]/g, " ");
  return clean.split(/\s+/).filter(Boolean).length;
}

export function readingTime(words: number): string {
  if (words === 0) return "0 min";
  return `${Math.max(1, Math.ceil(words / 220))} min`;
}

export function fmtNumber(n: number): string {
  return n.toLocaleString("en-US");
}

export function titleOf(path: string): string {
  return path.split("/").pop()!.replace(/\.md$/, "");
}

export function dirOf(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}

export function parentOf(path: string): string {
  return path.split("/").slice(0, -2).join("/");
}
