import { lintSource } from "@secretlint/core";
import { creator as recommended } from "@secretlint/secretlint-rule-preset-recommend";

/**
 * Secret scan of an Engineer's changes, run by the Town itself (not a check the agent picks).
 *
 * Secretlint (MIT) with its recommended rules: cloud keys (AWS, GCP, Azure), GitHub, GitLab,
 * Slack, npm, OpenAI and Anthropic tokens, private keys, passwords in URLs and more. It runs
 * in-process on the lines the change adds, needs no network and costs nothing. A found
 * secret blocks the hand-in, so a key can never reach the "Push branch to GitHub" button.
 */
export interface SecretFinding { file: string; line: number; rule: string; message: string }

const CONFIG = { rules: [{ id: "@secretlint/secretlint-rule-preset-recommend", rule: recommended }] };

/** Walks a unified diff, calling back for each added line with its file and new-file line number. */
function eachAdded(patch: string, onAdded: (file: string, n: number, text: string, index: number) => void): string[] {
  const lines = patch.split("\n");
  let file: string | null = null;
  let n = 0;
  lines.forEach((line, i) => {
    if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      file = p === "/dev/null" ? null : p.replace(/^b\//, "");
      return;
    }
    if (line.startsWith("--- ") || line.startsWith("diff --git")) return;
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      n = Number(hunk[1]);
      return;
    }
    if (!file) return;
    if (line.startsWith("+")) onAdded(file, n++, line.slice(1), i);
    else if (line.startsWith(" ")) n++;
  });
  return lines;
}

/** The lines a unified diff adds, per file, with their line numbers in the new file. */
export function addedLines(patch: string): Map<string, Array<{ n: number; text: string }>> {
  const out = new Map<string, Array<{ n: number; text: string }>>();
  eachAdded(patch, (file, n, text) => {
    const list = out.get(file) ?? [];
    list.push({ n, text });
    out.set(file, list);
  });
  return out;
}

/** The patch with every flagged line hidden, so a report never shows the secret it warns about. */
export function maskPatch(patch: string, findings: SecretFinding[]): string {
  if (!findings.length) return patch;
  const hide = new Set(findings.map((f) => `${f.file}\u0000${f.line}`));
  const lines = eachAdded(patch, () => {});
  eachAdded(patch, (file, n, _text, i) => {
    if (hide.has(`${file}\u0000${n}`)) lines[i] = "+[line hidden by the Town: possible secret]";
  });
  return lines.join("\n");
}

/** Findings in the added lines of a patch. Secret values are masked in the messages. */
export async function scanPatch(patch: string): Promise<SecretFinding[]> {
  const findings: SecretFinding[] = [];
  for (const [file, lines] of addedLines(patch)) {
    const content = lines.map((l) => l.text).join("\n");
    const res = await lintSource({
      source: { filePath: file, content, contentType: "text" },
      options: { config: CONFIG, maskSecrets: true, noPhysicFilePath: true },
    });
    for (const m of res.messages) {
      const at = lines[m.loc.start.line - 1];
      findings.push({ file, line: at?.n ?? 0, rule: m.ruleId.replace(/^@secretlint\/secretlint-rule-/, ""), message: m.message.slice(0, 300) });
    }
  }
  return findings;
}
