import { describe, expect, it } from "vitest";
import { splitBlocks, tidyMarkdown } from "./markdownDoc";

const joined = (md: string) => splitBlocks(md).blocks.map((b) => b.source).join("");
const rawParts = (md: string) =>
  splitBlocks(md).blocks.filter((b) => b.raw).map((b) => b.source.trim());

describe("splitBlocks", () => {
  it("joins back to exactly the original text", () => {
    const samples = [
      "",
      " ",
      "\n\n# A\n\n\ntext  \nmore\n",
      "---\ntitle: x\n---\n\n# A\r\n\r\ntext\r\n",
      "| a | b |\n|---|---|\n| 1 | 2 |\nafter",
      "- a\n\n  b\n- c\n\n1. x\n2. y\n\n\n> quote\nlazy\n",
      "text\n[ref]: https://x.y\n\n[ref2]: https://z\n\n\nend",
      "```js\n# not a heading\n\n---\n```\n\n~~~\nopen fence",
      "<div>\n\n**hi**\n\n</div>\n\n[^1]: note\n    more\n",
      "a\rb\r\rc",
    ];
    for (const md of samples) expect(joined(md)).toBe(md);
  });

  it("keeps unsupported blocks as source", () => {
    expect(rawParts("---\na: 1\n---\n# T\n\n| a |\n|---|\n| 1 |\n\n<!-- c -->\n\npara")).toEqual([
      "---\na: 1\n---",
      "| a |\n|---|\n| 1 |",
      "<!-- c -->",
    ]);
    expect(rawParts("- [ ] a\n- [x] b\n")).toEqual([]);
    expect(rawParts("- [ ] a\n- b\n")).toHaveLength(1);
    expect(rawParts("[x]: https://a.b\n")).toHaveLength(1);
  });
});

describe("tidyMarkdown", () => {
  it("restores links, footnotes and HTML but not code", () => {
    expect(tidyMarkdown("\\[\\[My\\_Note\\]\\] a\\[^1\\] &lt;br&gt;")).toBe("[[My_Note]] a[^1] <br>");
    expect(tidyMarkdown("`&lt;` &lt;")).toBe("`&lt;` <");
    expect(tidyMarkdown("\\[plain\\]")).toBe("\\[plain\\]");
  });
});
