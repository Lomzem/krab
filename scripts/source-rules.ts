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
        'no-nested-ternary: Avoid nested ternaries in template expressions.'
    }
  },
  create(context) {
    const file = relative(context.cwd, context.filename);
    const ui = file.startsWith('src/') && !file.endsWith('.test.ts');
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
      Program() {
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
      SvelteElement(node: Rule.Node) {
        if (!ui) return;
        const element = node as unknown as AST.SvelteHTMLElement;
        if (names.test(element.name.name))
          context.report({ node, messageId: 'label' });
        for (const attr of element.startTag.attributes) {
          if (attr.type !== 'SvelteAttribute' || attr.key.name !== 'class')
            continue;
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
