import type { Rule } from 'eslint';
import { relative } from 'node:path';
import type { AST } from 'svelte-eslint-parser';

const directive =
  /^(?:SPDX-|copyright\b|https?:\/\/|oxfmt-ignore\b|(?:oxlint-disable(?:-next-line|-line)?|@ts-expect-error)\s+.+ -- \S)/i;
const contract =
  /^\s*\*?\s*@(?:license|copyright|preserve|public|param|returns|see)\b/im;
const shape =
  /(?:^|[\s:])(?:badge|pill|rounded-full|rounded-\[(?:999\d*px|50%)\])(?:$|\s)/;

const hasContent = (child: AST.SvelteHTMLNode): boolean =>
  child.type === 'SvelteMustacheTag' ||
  (child.type === 'SvelteText' && child.value.trim() !== '') ||
  ('children' in child && child.children.some(hasContent)) ||
  ('else' in child && child.else !== null && hasContent(child.else));
const names = /(?:Badge|Pill)$/;
const GLOBAL_OBJECTS = new Set(['window', 'globalThis']);
const GLOBAL_DEFINE_METHODS = new Map<string, ReadonlySet<string>>([
  ['Reflect', new Set(['get', 'set', 'defineProperty'])],
  ['Object', new Set(['defineProperty'])]
]);
const WRAPPER_TYPES = new Set([
  'TSAsExpression',
  'TSTypeAssertion',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'ChainExpression',
  'ParenthesizedExpression'
]);

const unwrap = (node: unknown): unknown => {
  let cursor = node;
  while (cursor && typeof cursor === 'object') {
    const typed = cursor as { type?: string; expression?: unknown };
    if (typed.type !== undefined && WRAPPER_TYPES.has(typed.type)) {
      cursor = typed.expression;
      continue;
    }
    return cursor;
  }
  return cursor;
};

const staticString = (node: unknown): string | null => {
  const inner = unwrap(node);
  if (!inner || typeof inner !== 'object') return null;
  const typed = inner as {
    type?: string;
    value?: unknown;
    expressions?: unknown[];
    quasis?: { value?: { cooked?: string | null } }[];
  };
  if (typed.type === 'Literal' && typeof typed.value === 'string')
    return typed.value;
  if (typed.type === 'TemplateLiteral' && typed.expressions?.length === 0)
    return typed.quasis?.[0]?.value?.cooked ?? null;
  return null;
};

const memberPropertyName = (node: {
  computed?: boolean;
  property?: unknown;
}): string | null => {
  if (node.computed) return staticString(node.property);
  const prop = node.property as { type?: string; name?: string } | undefined;
  return prop?.type === 'Identifier' && typeof prop.name === 'string'
    ? prop.name
    : null;
};

const isGlobalObject = (node: unknown): string | null => {
  const inner = unwrap(node) as { type?: string; name?: string } | null;
  if (
    inner?.type === 'Identifier' &&
    typeof inner.name === 'string' &&
    GLOBAL_OBJECTS.has(inner.name)
  )
    return inner.name;
  return null;
};

const isTestHookKey = (key: string): boolean =>
  key === 'krab' || key.startsWith('__');

const SEAM_WORD =
  /^(?:debug|tests?|testing|test-only|e2e|fixtures?|mocks?|seams?)$/;
const seamRouteSegment = (file: string): string | null => {
  if (!file.startsWith('src/routes/')) return null;
  for (const raw of file.split('/').slice(2, -1)) {
    const segment = raw.replace(/^\((.*)\)$/, '$1').toLowerCase();
    if (
      segment.startsWith('__') ||
      SEAM_WORD.test(segment) ||
      segment.split(/[-_.]+/).some((word) => SEAM_WORD.test(word))
    )
      return raw;
  }
  return null;
};

export const sourceRules: Rule.RuleModule = {
  meta: {
    messages: {
      comment: 'Remove narration.',
      try: 'Use Effect error handling instead of try/catch.',
      throw: 'Use Effect failure APIs instead of throw.',
      label: 'Use plain text instead of a badge or pill.',
      fixture: "Import test from '{{module}}'.",
      html: 'no-explicit-any: Use explicit types in template expressions.',
      ternary:
        'no-nested-ternary: Avoid nested ternaries in template expressions.',
      testId:
        'Remove data-testid. Query accessible roles and labels instead of test-only attributes.',
      testHook:
        'Remove global test hook {{name}}. Observe public UI and storage instead of adding production seams.',
      debugRoute:
        'Remove route segment {{segment}}. Debug and test-only routes are production seams; drive the real UI instead.'
    }
  },
  create(context) {
    const file = relative(context.cwd, context.filename);
    const ui =
      file.startsWith('src/') &&
      !file.endsWith('.test.ts') &&
      !file.endsWith('.d.ts');
    const recipe =
      file.startsWith('scripts/verify-krab/') &&
      !file.endsWith('.test.ts') &&
      file !== 'scripts/verify-krab/recipe.ts';
    const fixture =
      recipe || (file.startsWith('e2e/') && file.endsWith('.test.ts'));
    const allowed = recipe ? './recipe' : './fixtures';
    const restricted = (path: string) =>
      /^@?playwright\/test$/.test(path) ||
      (recipe && /^(?:\.\.?\/)+e2e\/fixtures(?:\.[jt]s)?$/.test(path));
    const refuse = (node: Rule.Node) => {
      context.report({ node, messageId: 'fixture', data: { module: allowed } });
    };
    const comment = (value: string, node: Rule.Node) => {
      const text = value.trim().replace(/^\*+\s*/, '');
      if (!directive.test(text) && !contract.test(text))
        context.report({ node, messageId: 'comment' });
    };
    return {
      Program(node) {
        const segment = seamRouteSegment(file);
        if (segment !== null)
          context.report({ node, messageId: 'debugRoute', data: { segment } });
        for (const entry of context.sourceCode.getAllComments())
          if (
            entry.range?.[0] !== 0 ||
            !context.sourceCode.text.startsWith('#!')
          )
            comment(entry.value, entry as unknown as Rule.Node);
      },
      SvelteHTMLComment(node: Rule.Node) {
        comment((node as unknown as AST.SvelteHTMLComment).value, node);
      },
      TSAnyKeyword(node: Rule.Node) {
        if (file.endsWith('.svelte'))
          context.report({ node, messageId: 'html' });
      },
      ConditionalExpression(node) {
        if (
          file.endsWith('.svelte') &&
          (node.consequent.type === 'ConditionalExpression' ||
            node.alternate.type === 'ConditionalExpression')
        )
          context.report({ node, messageId: 'ternary' });
      },
      ThrowStatement(node) {
        context.report({ node, messageId: 'throw' });
      },
      TryStatement(node) {
        context.report({ node, messageId: 'try' });
      },
      ImportDeclaration(node) {
        const path = String(node.source.value);
        if (!fixture || path === allowed) return;
        for (const specifier of node.specifiers) {
          const name =
            specifier.type === 'ImportSpecifier' ? specifier.imported : null;
          const key = name?.type === 'Identifier' ? name.name : name?.value;
          if (
            key === 'test' ||
            specifier.type === 'ImportNamespaceSpecifier' ||
            (restricted(path) && (!name || key === 'default'))
          )
            refuse(node);
        }
      },
      ImportExpression(node) {
        if (!fixture) return;
        const source = node.source;
        const path =
          source.type === 'TemplateLiteral'
            ? source.quasis[0]?.value.cooked
            : undefined;
        if (
          restricted(
            source.type === 'Literal' ? String(source.value) : (path ?? '')
          )
        )
          refuse(node);
      },
      Literal(node) {
        if (
          ui &&
          typeof node.value === 'string' &&
          node.value.toLowerCase() === 'data-testid'
        )
          context.report({ node, messageId: 'testId' });
      },
      TemplateLiteral(node) {
        if (!ui) return;
        const value = staticString(node);
        if (value !== null && value.toLowerCase() === 'data-testid')
          context.report({ node, messageId: 'testId' });
      },
      MemberExpression(node) {
        if (!ui) return;
        const prop = memberPropertyName(node);
        if (prop === null) return;
        const globalName = isGlobalObject(node.object);
        if (globalName !== null && isTestHookKey(prop)) {
          context.report({
            node,
            messageId: 'testHook',
            data: { name: `${globalName}.${prop}` }
          });
          return;
        }
        const owner = unwrap(node.object) as {
          type?: string;
          computed?: boolean;
          property?: unknown;
        } | null;
        if (
          prop.toLowerCase() === 'testid' &&
          owner?.type === 'MemberExpression' &&
          memberPropertyName(owner) === 'dataset'
        )
          context.report({ node, messageId: 'testId' });
      },
      CallExpression(node) {
        if (!ui || node.arguments.length < 2) return;
        const callee = unwrap(node.callee) as {
          type?: string;
          object?: unknown;
          computed?: boolean;
          property?: unknown;
        } | null;
        if (callee?.type !== 'MemberExpression') return;
        const receiver = unwrap(callee.object) as {
          type?: string;
          name?: string;
        } | null;
        const method = memberPropertyName(callee);
        const allowedMethods =
          receiver?.type === 'Identifier' && typeof receiver.name === 'string'
            ? GLOBAL_DEFINE_METHODS.get(receiver.name)
            : undefined;
        if (method === null || !allowedMethods?.has(method)) return;
        const globalName = isGlobalObject(node.arguments[0]);
        const key = staticString(node.arguments[1]);
        if (globalName !== null && key !== null && isTestHookKey(key))
          context.report({
            node,
            messageId: 'testHook',
            data: { name: `${globalName}.${key}` }
          });
      },
      SvelteElement(node: Rule.Node) {
        if (!ui) return;
        const element = node as unknown as AST.SvelteHTMLElement;
        if (names.test(element.name.name))
          context.report({ node, messageId: 'label' });
        for (const attr of element.startTag.attributes) {
          if (attr.type !== 'SvelteAttribute') continue;
          if (attr.key.name.toLowerCase() === 'data-testid') {
            context.report({
              node: attr as unknown as Rule.Node,
              messageId: 'testId'
            });
            continue;
          }
          if (attr.key.name !== 'class') continue;
          const value = context.sourceCode
            .getText(attr as unknown as Rule.Node)
            .slice(6)
            .replaceAll(/['"`{}]/g, ' ');
          if (shape.test(value) && element.children.some(hasContent))
            context.report({ node, messageId: 'label' });
        }
      }
    };
  }
};
