// The code tokens of a TypeScript source, with the TypeScript scanner. `pve check` reads banned calls and the default
// class from them, and the asset scan (assets.ts) reads the asset ids: the string literals of the code. Node only
// (the TypeScript package): the page never imports this module.
import { computeLineStarts, createScanner, LanguageVariant, SyntaxKind } from 'typescript/unstable/ast';

export { SyntaxKind };

/**
 * One token of the code: its kind, text (the value for a string literal or an identifier), line (1-based) and the
 * offsets [start, end) of the token in the source (with the quotes of a string).
 */
export interface CodeToken { kind: SyntaxKind; text: string; line: number; start: number; end: number }

/** Tokens after which a `/` divides. After the other tokens a `/` starts a regular expression. */
const ENDS_OPERAND = new Set<SyntaxKind>([
  SyntaxKind.Identifier, SyntaxKind.PrivateIdentifier, SyntaxKind.NumericLiteral, SyntaxKind.BigIntLiteral, SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral, SyntaxKind.TemplateTail, SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.CloseParenToken, SyntaxKind.CloseBracketToken, SyntaxKind.PlusPlusToken, SyntaxKind.MinusMinusToken,
  SyntaxKind.ThisKeyword, SyntaxKind.SuperKeyword, SyntaxKind.NullKeyword, SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword,
]);

/**
 * The code tokens of a TypeScript source: comments are trivia, a string, a regular expression and each text part of a
 * template literal are one token, and the tokens of a `${…}` interpolation are code. It does not parse, so it never
 * throws: broken syntax gives a token stream that a parser would reject (`pve check` reports such a file with the
 * transpiler first).
 */
export function codeTokens(src: string): CodeToken[] {
  const scanner = createScanner(true, LanguageVariant.Standard, src);
  const starts = computeLineStarts(src);
  const lineOf = (pos: number) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
  // the open braces: `{` of code, or the `${` of a template (its `}` continues the template text)
  const braces: ('code' | 'template')[] = [];
  const out: CodeToken[] = [];
  let prev: SyntaxKind | undefined;
  for (let kind = scanner.scan(); kind !== SyntaxKind.EndOfFile; kind = scanner.scan()) {
    if (kind === SyntaxKind.OpenBraceToken) braces.push('code');
    else if (kind === SyntaxKind.TemplateHead) braces.push('template');
    else if (kind === SyntaxKind.CloseBraceToken) {
      if (braces.pop() === 'template') {
        kind = scanner.reScanTemplateToken(false);
        if (kind === SyntaxKind.TemplateMiddle) braces.push('template');
      }
    } else if ((kind === SyntaxKind.SlashToken || kind === SyntaxKind.SlashEqualsToken) && (prev === undefined || !ENDS_OPERAND.has(prev))) {
      kind = scanner.reScanSlashToken();
    }
    const text = kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral || kind === SyntaxKind.Identifier ? scanner.getTokenValue() : scanner.getTokenText();
    const start = scanner.getTokenStart();
    out.push({ kind, text, line: lineOf(start), start, end: scanner.getTokenEnd() });
    prev = kind;
  }
  return out;
}
