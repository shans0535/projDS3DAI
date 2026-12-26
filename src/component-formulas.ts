import {
  synchronizeExtrusionGeometry,
  type ComponentDefinition,
  type ComponentInstance,
  type ComponentSolid,
  type Vec3,
} from "./model";

export const COMPONENT_FORMULA_LIMITS = {
  expressionLength: 256,
  tokens: 128,
  depth: 24,
  parameters: 64,
} as const;

export class ComponentFormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComponentFormulaError";
  }
}

type Token =
  | { kind: "number"; value: number }
  | { kind: "identifier"; value: string }
  | { kind: "symbol"; value: string }
  | { kind: "eof" };
type Node =
  | { kind: "number"; value: number }
  | { kind: "identifier"; name: string }
  | { kind: "unary"; operator: "+" | "-"; operand: Node }
  | { kind: "binary"; operator: "+" | "-" | "*" | "/"; left: Node; right: Node }
  | { kind: "call"; name: "min" | "max" | "clamp"; arguments: Node[] };

const tokenize = (source: string): Token[] => {
  if (typeof source !== "string" || !source.length)
    throw new ComponentFormulaError("Formula must not be empty");
  if (source.length > COMPONENT_FORMULA_LIMITS.expressionLength)
    throw new ComponentFormulaError(
      `Formula exceeds ${COMPONENT_FORMULA_LIMITS.expressionLength} characters`,
    );
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const whitespace = /^\s+/.exec(rest);
    if (whitespace) {
      index += whitespace[0].length;
      continue;
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (number) {
      const value = Number(number[0]);
      if (!Number.isFinite(value))
        throw new ComponentFormulaError("Numeric literal must be finite");
      tokens.push({ kind: "number", value });
      index += number[0].length;
    } else {
      const identifier = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
      if (identifier) {
        tokens.push({ kind: "identifier", value: identifier[0] });
        index += identifier[0].length;
      } else if ("+-*/(),".includes(source[index])) {
        tokens.push({ kind: "symbol", value: source[index++] });
      } else
        throw new ComponentFormulaError(
          `Unexpected character at position ${index}`,
        );
    }
    if (tokens.length > COMPONENT_FORMULA_LIMITS.tokens)
      throw new ComponentFormulaError(
        `Formula exceeds ${COMPONENT_FORMULA_LIMITS.tokens} tokens`,
      );
  }
  return [...tokens, { kind: "eof" }];
};

export const parseComponentFormula = (source: string): Node => {
  const tokens = tokenize(source);
  let position = 0;
  const isSymbol = (token: Token, value: string): boolean =>
    token.kind === "symbol" && token.value === value;
  const parseExpression = (minimumPrecedence = 0, depth = 0): Node => {
    if (depth > COMPONENT_FORMULA_LIMITS.depth)
      throw new ComponentFormulaError(
        `Formula exceeds depth ${COMPONENT_FORMULA_LIMITS.depth}`,
      );
    const token = tokens[position++];
    let left: Node;
    if (token.kind === "number") left = { kind: "number", value: token.value };
    else if (
      token.kind === "symbol" &&
      (token.value === "+" || token.value === "-")
    )
      left = {
        kind: "unary",
        operator: token.value,
        operand: parseExpression(3, depth + 1),
      };
    else if (token.kind === "symbol" && token.value === "(") {
      left = parseExpression(0, depth + 1);
      if (!isSymbol(tokens[position], ")"))
        throw new ComponentFormulaError("Expected closing parenthesis");
      position++;
    } else if (token.kind === "identifier") {
      if (isSymbol(tokens[position], "(")) {
        if (
          token.value !== "min" &&
          token.value !== "max" &&
          token.value !== "clamp"
        )
          throw new ComponentFormulaError(`Unknown function ${token.value}`);
        position++;
        const args: Node[] = [];
        if (!isSymbol(tokens[position], ")")) {
          do {
            args.push(parseExpression(0, depth + 1));
            if (!isSymbol(tokens[position], ",")) break;
            position++;
          } while (true);
        }
        if (!isSymbol(tokens[position], ")"))
          throw new ComponentFormulaError("Expected closing parenthesis");
        position++;
        const expected = token.value === "clamp" ? 3 : 2;
        if (args.length !== expected)
          throw new ComponentFormulaError(
            `${token.value} expects ${expected} arguments`,
          );
        left = { kind: "call", name: token.value, arguments: args };
      } else left = { kind: "identifier", name: token.value };
    } else
      throw new ComponentFormulaError(
        "Expected a number, identifier, unary sign, or parenthesis",
      );
    while (true) {
      const next = tokens[position];
      if (next.kind !== "symbol" || !["+", "-", "*", "/"].includes(next.value))
        break;
      const precedence = next.value === "+" || next.value === "-" ? 1 : 2;
      if (precedence < minimumPrecedence) break;
      position++;
      left = {
        kind: "binary",
        operator: next.value as "+" | "-" | "*" | "/",
        left,
        right: parseExpression(precedence + 1, depth + 1),
      };
    }
    return left;
  };
  const result = parseExpression();
  if (tokens[position].kind !== "eof")
    throw new ComponentFormulaError("Unexpected token after formula");
  return result;
};

const collectIdentifiers = (node: Node, result: Set<string>): void => {
  if (node.kind === "identifier") result.add(node.name);
  else if (node.kind === "unary") collectIdentifiers(node.operand, result);
  else if (node.kind === "binary") {
    collectIdentifiers(node.left, result);
    collectIdentifiers(node.right, result);
  } else if (node.kind === "call")
    node.arguments.forEach((argument) => collectIdentifiers(argument, result));
};

export const componentFormulaIdentifiers = (source: string): Set<string> => {
  const result = new Set<string>();
  collectIdentifiers(parseComponentFormula(source), result);
  return result;
};

export const rewriteComponentFormulaIdentifier = (
  source: string,
  from: string,
  to: string,
): string => {
  parseComponentFormula(source);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(to))
    throw new ComponentFormulaError(`Invalid parameter name ${to}`);
  return source.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (identifier) =>
    identifier === from ? to : identifier,
  );
};

export const evaluateComponentFormula = (
  source: string,
  identifiers: Readonly<Record<string, number>> = {},
): number => {
  const evaluate = (node: Node): number => {
    let value: number;
    if (node.kind === "number") value = node.value;
    else if (node.kind === "identifier") {
      if (!Object.prototype.hasOwnProperty.call(identifiers, node.name))
        throw new ComponentFormulaError(`Unknown identifier ${node.name}`);
      value = identifiers[node.name];
    } else if (node.kind === "unary")
      value =
        node.operator === "-"
          ? -evaluate(node.operand)
          : evaluate(node.operand);
    else if (node.kind === "binary") {
      const left = evaluate(node.left);
      const right = evaluate(node.right);
      if (node.operator === "+") value = left + right;
      else if (node.operator === "-") value = left - right;
      else if (node.operator === "*") value = left * right;
      else {
        if (right === 0) throw new ComponentFormulaError("Division by zero");
        value = left / right;
      }
    } else {
      const args = node.arguments.map(evaluate);
      if (node.name === "min") value = Math.min(args[0], args[1]);
      else if (node.name === "max") value = Math.max(args[0], args[1]);
      else {
        if (args[1] > args[2])
          throw new ComponentFormulaError("Clamp minimum exceeds maximum");
        value = Math.min(Math.max(args[0], args[1]), args[2]);
      }
    }
    if (!Number.isFinite(value))
      throw new ComponentFormulaError("Formula result must be finite");
    return value;
  };
  return evaluate(parseComponentFormula(source));
};

export type ResolvedComponentInstance = {
  position: Vec3;
  rotation: number;
  scale: Vec3;
  parameters: Record<string, number>;
  solids: ComponentSolid[];
};

export const resolveComponentInstance = (
  definition: ComponentDefinition,
  instance: ComponentInstance,
): ResolvedComponentInstance => {
  const definitions = definition.parameters ?? {};
  const names = Object.keys(definitions).sort();
  if (names.length > COMPONENT_FORMULA_LIMITS.parameters)
    throw new ComponentFormulaError(
      `Component exceeds ${COMPONENT_FORMULA_LIMITS.parameters} parameters`,
    );
  const resolved: Record<string, number> = {};
  const resolving = new Set<string>();
  const overrides = instance.parameterOverrides ?? {};
  for (const name of Object.keys(overrides))
    if (!Object.prototype.hasOwnProperty.call(definitions, name))
      throw new ComponentFormulaError(`Unknown parameter override ${name}`);
  const resolveParameter = (name: string): number => {
    if (Object.prototype.hasOwnProperty.call(resolved, name))
      return resolved[name];
    const parameter = definitions[name];
    if (!parameter)
      throw new ComponentFormulaError(`Unknown identifier ${name}`);
    if (
      !Number.isFinite(parameter.default) ||
      (parameter.min !== undefined && !Number.isFinite(parameter.min)) ||
      (parameter.max !== undefined && !Number.isFinite(parameter.max))
    )
      throw new ComponentFormulaError(
        `Parameter ${name} bounds and default must be finite`,
      );
    if (
      parameter.min !== undefined &&
      parameter.max !== undefined &&
      parameter.min > parameter.max
    )
      throw new ComponentFormulaError(
        `Parameter ${name} minimum exceeds maximum`,
      );
    if (resolving.has(name))
      throw new ComponentFormulaError(`Parameter cycle involving ${name}`);
    resolving.add(name);
    let value = Object.prototype.hasOwnProperty.call(overrides, name)
      ? overrides[name]
      : parameter.formula
        ? evaluateComponentFormula(
            parameter.formula,
            new Proxy(resolved, {
              getOwnPropertyDescriptor: (_target, key) =>
                typeof key === "string"
                  ? {
                      configurable: true,
                      enumerable: true,
                      value: resolveParameter(key),
                      writable: false,
                    }
                  : undefined,
              get: (target, key) =>
                typeof key === "string"
                  ? resolveParameter(key)
                  : Reflect.get(target, key),
            }),
          )
        : parameter.default;
    if (!Number.isFinite(value))
      throw new ComponentFormulaError(`Parameter ${name} must be finite`);
    if (parameter.min !== undefined) value = Math.max(value, parameter.min);
    if (parameter.max !== undefined) value = Math.min(value, parameter.max);
    resolving.delete(name);
    resolved[name] = value;
    return value;
  };
  names.forEach(resolveParameter);
  const formula = (source: string | undefined, fallback: number) =>
    source === undefined
      ? fallback
      : evaluateComponentFormula(source, resolved);
  const scale: Vec3 = [
    formula(instance.formulas?.scale?.x, instance.scale[0]),
    formula(instance.formulas?.scale?.y, instance.scale[1]),
    formula(instance.formulas?.scale?.z, instance.scale[2]),
  ];
  const rotation = formula(instance.formulas?.rotation, instance.rotation);
  if (scale.some((value) => value <= 0))
    throw new ComponentFormulaError("Resolved scale must be positive");
  const solids = definition.solids.map((solid) => {
    // Only plain extrusions have a height that a formula can drive.
    if (solid.geometry?.recipe && solid.geometry.recipe.kind !== "extrusion")
      return structuredClone(solid);
    const height = formula(solid.heightFormula, solid.height);
    if (height <= 0)
      throw new ComponentFormulaError(
        `Resolved solid height must be positive for ${solid.id}`,
      );
    return synchronizeExtrusionGeometry({ ...structuredClone(solid), height });
  });
  return {
    position: [...instance.position],
    rotation,
    scale,
    parameters: resolved,
    solids,
  };
};
