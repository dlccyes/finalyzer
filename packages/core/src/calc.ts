/**
 * Safe arithmetic expression evaluator for Money Manager-style amount entry
 * (supports +, -, *, /, parentheses, decimals; no eval/Function).
 */
export function evaluateAmountExpression(expr: string): number | null {
  const cleaned = expr.replace(/,/g, "").replace(/\s+/g, "");
  if (!cleaned) return null;
  if (!/^[0-9+\-*/().]+$/.test(cleaned)) return null;

  let pos = 0;

  function parseExpression(): number {
    let val = parseTerm();
    while (pos < cleaned.length) {
      const op = cleaned[pos];
      if (op === "+") {
        pos++;
        val += parseTerm();
      } else if (op === "-") {
        pos++;
        val -= parseTerm();
      } else {
        break;
      }
    }
    return val;
  }

  function parseTerm(): number {
    let val = parseUnary();
    while (pos < cleaned.length) {
      const op = cleaned[pos];
      if (op === "*") {
        pos++;
        val *= parseUnary();
      } else if (op === "/") {
        pos++;
        const rhs = parseUnary();
        if (rhs === 0) throw new Error("Division by zero");
        val /= rhs;
      } else {
        break;
      }
    }
    return val;
  }

  function parseUnary(): number {
    if (cleaned[pos] === "+") {
      pos++;
      return parseUnary();
    }
    if (cleaned[pos] === "-") {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (cleaned[pos] === "(") {
      pos++;
      const val = parseExpression();
      if (cleaned[pos] !== ")") throw new Error("Unclosed paren");
      pos++;
      return val;
    }
    const start = pos;
    let dot = false;
    while (pos < cleaned.length) {
      const ch = cleaned[pos];
      if (ch >= "0" && ch <= "9") pos++;
      else if (ch === "." && !dot) {
        dot = true;
        pos++;
      } else break;
    }
    if (start === pos) throw new Error("Expected number");
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error("Invalid number");
    return num;
  }

  try {
    const result = parseExpression();
    if (pos !== cleaned.length || !Number.isFinite(result)) return null;
    const rounded = Math.round(result * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
  } catch {
    return null;
  }
}
