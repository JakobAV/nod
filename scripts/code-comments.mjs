import ts from 'typescript';

const commentKinds = new Set([
  ts.SyntaxKind.SingleLineCommentTrivia,
  ts.SyntaxKind.MultiLineCommentTrivia,
]);
const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);

function openers(text) {
  const positions = Array.from(text.matchAll(/\/(?=[/*])/g), (match) => match.index);
  return (start, end) => {
    let low = 0;
    let high = positions.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (positions[middle] < start) low = middle + 1;
      else high = middle;
    }
    return low < positions.length && positions[low] < end;
  };
}

export function commentFailures(name, source) {
  const failures = [];
  const mayHoldComment = openers(source.text);
  scanner.setText(source.text);
  const scan = (start, end) => {
    if (!mayHoldComment(start, end)) return;
    scanner.resetTokenState(start);
    while (scanner.getTokenEnd() < end) {
      const kind = scanner.scan();
      if (kind === ts.SyntaxKind.EndOfFileToken) return;
      if (!commentKinds.has(kind)) continue;
      const position = scanner.getTokenStart();
      const line = source.getLineAndCharacterOfPosition(position).line + 1;
      const shown = scanner.getTokenText().replace(/\s+/g, ' ');
      failures.push(
        `${name}:${line}: ${shown.length > 120 ? `${shown.slice(0, 119)}…` : shown}\n  Code comments are not allowed. Say it with a clearer name or a smaller function, prove it with a test, or explain it in a page in docs.`,
      );
    }
  };
  const visit = (node) => {
    if (!mayHoldComment(node.pos, node.end)) return;
    if (node.kind <= ts.SyntaxKind.LastToken) {
      if (node.kind !== ts.SyntaxKind.JsxText) scan(node.pos, node.getStart(source));
      return;
    }
    let position = node.pos;
    ts.forEachChild(node, (child) => {
      scan(position, child.pos);
      visit(child);
      position = child.end;
    });
    scan(position, node.end);
  };
  visit(source);
  return failures;
}
