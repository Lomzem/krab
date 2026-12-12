import { analyze } from '@typescript-eslint/scope-manager';
import {
  parseAndGenerateServices,
  type TSESTree
} from '@typescript-eslint/typescript-estree';
import { visitorKeys } from '@typescript-eslint/visitor-keys';
import type { Rule, Scope } from 'eslint';
import type { Node } from 'estree';
import { parseForESLint, traverseNodes, type AST } from 'svelte-eslint-parser';
import { parseForESLint as parseYaml } from 'yaml-eslint-parser';

export type Finding = {
  rule: string;
  messageId?: string;
  message: string;
  line: number;
  column: number;
};
export type Policy = {
  name: string;
  rule: Rule.RuleModule;
  options?: unknown[];
};
type Located = { loc?: { start: { line: number; column: number } } | null };
type Report = {
  node?: Located;
  loc?: { start: { line: number; column: number } };
  messageId?: string;
  message?: string;
  data?: Record<string, string>;
};
type Parsed = {
  ast: Node & { comments?: (Located & { value: string })[] };
  services: unknown;
  scopeManager?: Scope.ScopeManager;
  visitorKeys: Readonly<Record<string, readonly string[]>>;
};
export type Projection = {
  code: string;
  awaited: Set<number>;
  positions: Map<number, { line: number; column: number; offset: number }>;
};

const script = (code: string, options: object) => {
  const { ast, services } = parseAndGenerateServices(code, {
    ...options,
    tokens: true,
    comment: true,
    loc: true,
    range: true
  });
  return {
    ast,
    services,
    visitorKeys,
    scopeManager: analyze(ast, { sourceType: 'module', lib: [] })
  };
};

const parse = (filePath: string, text: string, projection?: Projection) => {
  if (/\.(?:json|ya?ml)$/.test(filePath)) return parseYaml(text);

  let generatedOffsets = new Map<TSESTree.Token, number>();
  const parser = {
    parseForESLint(code: string, options: object) {
      const result = script(code, options);
      if (projection) {
        projection.code = code;
        generatedOffsets = new Map(
          result.ast.tokens.map((token) => [token, token.range[0]])
        );
      }
      return result;
    }
  };
  const parsed = parseForESLint(text, { parser, filePath });
  if (projection) {
    const authoredTokens = new Set<unknown>(parsed.ast.tokens);
    let start = 0;
    let byteOffset = 0;
    for (const [token, offset] of generatedOffsets) {
      if (!authoredTokens.has(token)) continue;
      byteOffset += Buffer.byteLength(projection.code.slice(start, offset));
      start = offset;
      projection.positions.set(byteOffset, {
        ...token.loc.start,
        offset: token.range[0]
      });
    }
  }
  return parsed;
};

export function lintSource(
  filename: string,
  text: string,
  policies: Policy[],
  projection?: Projection
) {
  const {
    ast,
    services,
    scopeManager,
    visitorKeys: keys
  } = parse(filename, text, projection) as unknown as Parsed;
  const scopes = new Map<Node, Scope.Scope>();
  for (const scope of scopeManager?.scopes ?? [])
    for (const ref of scope.references) scopes.set(ref.identifier, scope);
  const sourceCode = {
    ast,
    text,
    parserServices: services,
    scopeManager,
    getScope: (node: Rule.Node) =>
      scopes.get(node) ?? scopeManager?.globalScope,
    getDeclaredVariables: (node: Node) =>
      scopeManager?.getDeclaredVariables(node) ?? [],
    getAllComments: () => ast.comments ?? [],
    getText: (node: Node) => (node.range ? text.slice(...node.range) : text)
  };
  const findings: Finding[] = [];
  const listeners = new Map<string, ((node: Node) => void)[]>();
  for (const { name, rule, options = [] } of policies) {
    const report = ({ node, loc, messageId, message, data }: Report) => {
      const start = loc?.start ?? node?.loc?.start ?? { line: 1, column: 0 };
      const template =
        message ?? rule.meta?.messages?.[messageId ?? ''] ?? name;
      findings.push({
        rule: name,
        messageId,
        line: start.line,
        column: start.column + 1,
        message: template.replace(
          /{{(\w+)}}/g,
          (_, key: string) => data?.[key] ?? ''
        )
      });
    };
    const visitors = rule.create({
      filename,
      physicalFilename: filename,
      cwd: process.cwd(),
      settings: {},
      sourceCode,
      options,
      report
    } as unknown as Rule.RuleContext);
    for (const [selector, listener] of Object.entries(visitors))
      for (const type of selector.split(', ')) {
        const list = listeners.get(type) ?? [];
        list.push(listener as (node: Node) => void);
        listeners.set(type, list);
      }
  }
  traverseNodes(ast, {
    visitorKeys: keys,
    enterNode(node, parent) {
      (node as Node & { parent: Node | null }).parent = parent;
      if (projection && (node.type as string) === 'SvelteAwaitBlock') {
        const { expression } = node as unknown as AST.SvelteAwaitBlock;
        if (expression.range) projection.awaited.add(expression.range[0]);
      }
      for (const visit of listeners.get(node.type) ?? []) visit(node);
    },
    leaveNode(node) {
      for (const visit of listeners.get(node.type + ':exit') ?? []) visit(node);
    }
  });
  return findings;
}
