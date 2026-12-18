import type { ESLint, Rule } from 'eslint';
import type { Node } from 'estree';
import type { AST } from 'svelte-eslint-parser';

const SLOT = '\uE000';
const SHORTEN = 'Shorten the text or delete it.';
const MESSAGES = {
  explanation: 'Remove explanatory text. Keep the action or status.',
  status:
    'Status "{{text}}" has explanatory text. Keep one short state of at most 3 words.',
  words: `UI copy has {{count}} words; the limit is 5. ${SHORTEN}`,
  punctuation: `UI copy uses sentence punctuation: no period or ! between phrases or at the end, and ? only at the end. ${SHORTEN}`,
  secondPerson: `UI copy addresses the reader as you or your. ${SHORTEN}`,
  dash: `UI copy uses an em or en dash. ${SHORTEN}`
};
type Problem = {
  messageId: keyof typeof MESSAGES;
  count?: number;
  text?: string;
};
type Kind = 'copy' | 'description' | 'status';

const COPY_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'description',
  'heading',
  'label',
  'message',
  'placeholder',
  'text',
  'title'
]);
const CODE_ATTRIBUTES = new Set([
  'class',
  'd',
  'href',
  'id',
  'src',
  'srcset',
  'style',
  'viewBox'
]);
const INLINE = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'data',
  'em',
  'i',
  'kbd',
  'mark',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time'
]);
const CONTAINERS = new Set([
  'Program',
  'SvelteElement',
  'SvelteIfBlock',
  'SvelteElseBlock',
  'SvelteEachBlock',
  'SvelteKeyBlock',
  'SvelteSnippetBlock',
  'SvelteAwaitPendingBlock',
  'SvelteAwaitThenBlock',
  'SvelteAwaitCatchBlock'
]);
const DEVELOPER_CALLS = new Set(['Error', 'TaggedError', 'RegExp']);
const COMPARISONS = new Set(['===', '!==', '==', '!=', 'in']);
const CLASS_TOKEN =
  /^[a-z0-9!@:_\-[\]/.%#()&>*~=,+'"\uE000]*[a-z0-9\])%\uE000]$/;

const WORD_CHARACTER = /[\p{L}\p{N}\uE000]/u;
const words = (text: string) =>
  text.split(/\s+/).filter((token) => WORD_CHARACTER.test(token));
const isClassList = (tokens: readonly string[]) =>
  tokens.every((token) => CLASS_TOKEN.test(token)) &&
  tokens.some((token) => /[-:[]/.test(token));

type Choices = readonly (readonly string[])[];
type Check<S> = {
  start: S;
  step: (state: S, character: string) => readonly [S, number];
};
type Punctuation = 'plain' | 'stop' | 'ask' | 'asked';

const SECOND_PERSON = new Set(['you', 'your', 'yours', 'yourself']);
const wordCount: Check<boolean> = {
  start: false,
  step: (counted, character) => {
    if (/\s/.test(character)) return [false, 0];
    const starts = !counted && WORD_CHARACTER.test(character);
    return [counted || starts, starts ? 1 : 0];
  }
};
const punctuation: Check<Punctuation> = {
  start: 'plain',
  step: (state, character) => {
    if (/\s/.test(character))
      return state === 'ask' || state === 'asked'
        ? ['asked', 0]
        : ['plain', state === 'stop' ? 1 : 0];
    const hit = state === 'asked' ? 1 : 0;
    if (/[.!]/.test(character)) return ['stop', hit];
    return [character === '?' ? 'ask' : 'plain', hit];
  }
};
const secondPerson: Check<string> = {
  start: '',
  step: (run, character) => {
    if (!/\w/iu.test(character)) return ['', SECOND_PERSON.has(run) ? 1 : 0];
    const next = run + character.toLowerCase();
    return ['yourself'.startsWith(next) ? next : '-', 0];
  }
};
const separator: Check<string> = {
  start: ' ',
  step: (state, character) => {
    const [mark, ...tail] = state;
    const last = tail.join('');
    const space = /\s/.test(character);
    const joins =
      /[·;]/.test(character) ||
      (space && (last.endsWith(':') || last === ' -'));
    const waiting = joins || (mark === '>' && space);
    const next = `${waiting ? '>' : ' '}${(last + character).slice(-2)}`;
    return [next, mark === '>' && /\p{L}/u.test(character) ? 1 : 0];
  }
};
const dash: Check<null> = {
  start: null,
  step: (state, character) => [state, /[\u2013\u2014]/.test(character) ? 1 : 0]
};
const gestures = ['tap', 'click', 'press'];
const actions = [...gestures, 'swipe', 'select', 'choose', 'use'];
const instructions = [
  ...gestures.map((verb) => `${verb} here`),
  ...['lets', 'will', 'allows', 'means', 'shows'].map((verb) => `this ${verb}`),
  ...actions.map((verb) => `${verb} to`),
  '… to'
];
const explanation: Check<string | null> = {
  start: '',
  step: (prefix, character) => {
    if (prefix === null) return [null, 0];
    const boundary = /\s/.test(character);
    if (boundary && (!prefix || prefix.endsWith(' '))) return [prefix, 0];
    if (!/\w/.test(character) && instructions.includes(prefix))
      return [null, 1];
    const next = prefix + (boundary ? ' ' : character.toLowerCase());
    if (instructions.some((phrase) => phrase.startsWith(next)))
      return [next, 0];
    if (
      prefix.startsWith('…') ||
      actions.some((verb) => prefix.startsWith(`${verb} `))
    )
      return [boundary ? '… ' : '…', 0];
    return [null, 0];
  }
};

const read = <S>(check: Check<S>, from: S, option: string) => {
  let state = from;
  let gained = 0;
  for (const character of option) {
    const [to, gain] = check.step(state, character);
    state = to;
    gained += gain;
  }
  return [state, gained] as const;
};

type Best = { score: number; text: string };
const keep = <S>(best: Map<S, Best>, state: S, found: Best) => {
  if ((best.get(state)?.score ?? -1) < found.score) best.set(state, found);
};
const most = <S>(choices: Choices, check: Check<S>): Best => {
  let best = new Map<S, Best>([[check.start, { score: 0, text: '' }]]);
  for (const options of [...choices, [' ']]) {
    const next = new Map<S, Best>();
    for (const [from, { score, text }] of best)
      for (const option of options) {
        const [to, gained] = read(check, from, option);
        keep(next, to, { score: score + gained, text: text + option });
      }
    best = next;
  }
  return [...best.values()].reduce((a, b) => (b.score > a.score ? b : a));
};

const shown = (text: string) =>
  text.replaceAll(SLOT, '…').replace(/\s+/g, ' ').trim();
const statusExplanation = (choices: Choices) => {
  const count = most(choices, wordCount);
  if (count.score > 3) return count.text;
  return [separator, explanation]
    .map((check) => most(choices, check as Check<unknown>))
    .find(({ score }) => score > 0)?.text;
};

export const copyProblems = (
  choices: Choices,
  kind: Kind = 'copy'
): Problem[] => {
  const problems: Problem[] = [];
  const count = most(choices, wordCount).score;
  if (kind === 'status') {
    const text = statusExplanation(choices);
    if (text !== undefined)
      problems.push({ messageId: 'status', text: shown(text) });
  } else if (
    (kind === 'description' && count > 2) ||
    most(choices, explanation).score > 0
  )
    problems.push({ messageId: 'explanation' });
  if (count > 5) problems.push({ messageId: 'words', count });
  if (most(choices, punctuation).score > 0)
    problems.push({ messageId: 'punctuation' });
  if (most(choices, secondPerson).score > 0)
    problems.push({ messageId: 'secondPerson' });
  if (most(choices, dash).score > 0) problems.push({ messageId: 'dash' });
  return problems;
};

const scriptCopyProblems = (raw: string): Problem[] => {
  const text = raw
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = words(text);
  if (tokens.length === 0 || /[[\]={}<>|\\]/.test(text)) return [];
  const problems = copyProblems([[text]]);
  const secondPerson = problems.some(
    ({ messageId }) => messageId === 'secondPerson'
  );
  if (!secondPerson && tokens.length > 1 && isClassList(text.split(' ')))
    return [];
  return problems;
};

type Parented = { type: string; parent?: Parented | null };

const attributeName = (node: Parented) => {
  for (let at = node.parent; at; at = at.parent) {
    if (at.type === 'SvelteAttribute')
      return (at as unknown as AST.SvelteAttribute).key.name;
    if (at.type === 'SvelteStyleDirective') return 'style';
    if (at.type === 'SvelteDirective') {
      const directive = at as unknown as AST.SvelteDirective;
      return directive.kind === 'Class' ? 'class' : null;
    }
    if (at.type === 'SvelteStartTag') return null;
  }
  return null;
};

const calleeName = (callee: Node) => {
  if (callee.type === 'Identifier') return callee.name;
  if (
    callee.type === 'MemberExpression' &&
    callee.property.type === 'Identifier'
  )
    return callee.property.name;
  return null;
};

const RUNTIME_WRAPPERS = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion'
]);

const unwrap = (start: Parented) => {
  let node = start;
  while (
    node.parent &&
    RUNTIME_WRAPPERS.has(node.parent.type) &&
    (node.parent as unknown as { expression: unknown }).expression === node
  )
    node = node.parent;
  return node;
};

const isValue = (node: Parented, parent: Parented) => {
  if (parent.type === 'ConditionalExpression')
    return (parent as unknown as { test: unknown }).test !== node;
  if (parent.type === 'LogicalExpression') {
    const logical = parent as unknown as { operator: string; left: unknown };
    return logical.left !== node || logical.operator !== '&&';
  }
  return false;
};

const isCopyTag = (tag: Parented) => {
  if ((tag as unknown as AST.SvelteMustacheTag).kind !== 'text') return false;
  const at = tag.parent;
  if (at?.type === 'SvelteAttribute')
    return COPY_ATTRIBUTES.has((at as unknown as AST.SvelteAttribute).key.name);
  return at !== undefined && at !== null && CONTAINERS.has(at.type);
};

const isRendered = (literal: Parented) => {
  let node = unwrap(literal);
  while (node.parent && isValue(node, node.parent)) node = unwrap(node.parent);
  return node.parent?.type === 'SvelteMustacheTag' && isCopyTag(node.parent);
};

type Expression = Parented & Record<string, unknown>;
type Resolve = (node: Expression) => string[] | null;

const bare = (start: Expression) => {
  let node = start;
  while (RUNTIME_WRAPPERS.has(node.type)) node = node.expression as Expression;
  return node;
};

const renderings = (
  start: Expression,
  resolve: Resolve = () => null
): string[] => {
  const node = bare(start);
  const branch = (key: string) => renderings(node[key] as Expression, resolve);
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [node.value] : [SLOT];
    case 'TemplateLiteral':
      return [
        (node.quasis as { value: { cooked?: string | null } }[])
          .map((part) => part.value.cooked ?? '')
          .join(SLOT)
      ];
    case 'ConditionalExpression':
      return [...branch('consequent'), ...branch('alternate')];
    case 'LogicalExpression':
      return [
        ...(node.operator === '&&' ? [SLOT] : branch('left')),
        ...branch('right')
      ];
    default:
      return resolve(node) ?? [SLOT];
  }
};

const BRANCHES = [
  'body',
  'consequent',
  'alternate',
  'cases',
  'block',
  'handler',
  'finalizer'
];
const returned = (node: unknown): Expression[] => {
  if (Array.isArray(node)) return node.flatMap(returned);
  if (typeof node !== 'object' || node === null) return [];
  const statement = node as Expression;
  if (/Function|Class/.test(statement.type)) return [];
  if (statement.type === 'ReturnStatement')
    return statement.argument ? [statement.argument as Expression] : [];
  return BRANCHES.flatMap((key) => returned(statement[key]));
};

const derivedValues = (init: Expression): Expression[] | null => {
  if (init.type !== 'CallExpression') return [init];
  const callee = init.callee as Expression;
  const [argument] = init.arguments as Expression[];
  if (callee.type === 'Identifier' && callee.name === '$derived')
    return [argument];
  const by =
    callee.type === 'MemberExpression' &&
    (callee.object as Expression).name === '$derived' &&
    (callee.property as Expression).name === 'by';
  if (!by || !/Function/.test(argument.type)) return null;
  const body = argument.body as Expression;
  return body.type === 'BlockStatement' ? returned(body) : [body];
};

const tableValues = (table: Expression, key: Expression) => {
  if (table.type === 'ArrayExpression')
    return (table.elements as Expression[]).filter(Boolean);
  if (table.type !== 'ObjectExpression') return null;
  const entries = (table.properties as Expression[]).filter(
    (property) => property.type === 'Property'
  );
  const named = entries.filter(
    (property) =>
      !key.computed &&
      (property.key as Expression).name === (key.property as Expression).name
  );
  return (named.length ? named : entries).map(
    (property) => property.value as Expression
  );
};

const declarators = (statement: Expression): Expression[] => {
  const declaration =
    statement.type === 'ExportNamedDeclaration'
      ? (statement.declaration as Expression | null)
      : statement;
  return declaration?.type === 'VariableDeclaration' &&
    declaration.kind === 'const'
    ? (declaration.declarations as Expression[])
    : [];
};

const constants = (program: { body: unknown[] }) => {
  const found = new Map<string, Expression>();
  const statements = (program.body as Expression[])
    .filter((element) => element.type === 'SvelteScriptElement')
    .flatMap((element) => element.body as Expression[]);
  for (const declarator of statements.flatMap(declarators)) {
    const id = declarator.id as Expression;
    if (id.type === 'Identifier' && declarator.init)
      found.set(id.name as string, bare(declarator.init as Expression));
  }
  return found;
};

const componentValues = (program: { body: unknown[] }): Resolve => {
  const values = constants(program);
  const resolving = new Set<string>();
  const resolve: Resolve = (node) => {
    const target =
      node.type === 'MemberExpression' ? bare(node.object as Expression) : node;
    const name = target.type === 'Identifier' ? (target.name as string) : '';
    const init = values.get(name);
    if (!init || resolving.has(name)) return null;
    const shown =
      node === target ? derivedValues(init) : tableValues(init, node);
    if (!shown) return null;
    resolving.add(name);
    const options = shown.flatMap((value) => renderings(value, resolve));
    resolving.delete(name);
    return options;
  };
  return resolve;
};

type Part = AST.SvelteLiteral | AST.SvelteMustacheTag | AST.SvelteText;
const partRenderings = (part: Part, resolve?: Resolve) => {
  if (part.type !== 'SvelteMustacheTag') return [part.value];
  if (part.kind !== 'text') return [SLOT];
  return renderings(part.expression as unknown as Expression, resolve);
};

const isCode = (literal: Parented) => {
  const node = unwrap(literal);
  const parent = node.parent as Node | null | undefined;
  if (!parent) return false;
  switch (parent.type) {
    case 'ImportDeclaration':
    case 'ExportAllDeclaration':
    case 'ExportNamedDeclaration':
    case 'ImportExpression':
    case 'SwitchCase':
    case 'TaggedTemplateExpression':
      return true;
    case 'Property':
    case 'PropertyDefinition':
    case 'MethodDefinition':
      return parent.key === node;
    case 'MemberExpression':
      return parent.property === node;
    case 'BinaryExpression':
      return COMPARISONS.has(parent.operator);
    case 'CallExpression':
    case 'NewExpression': {
      const name = calleeName(parent.callee);
      return (
        (name !== null && DEVELOPER_CALLS.has(name)) ||
        (parent.callee.type === 'MemberExpression' &&
          parent.callee.object.type === 'Identifier' &&
          parent.callee.object.name === 'console')
      );
    }
    default:
      break;
  }
  if ((parent.type as string).startsWith('TS')) return true;
  const attribute = attributeName(node);
  return (
    attribute !== null &&
    (CODE_ATTRIBUTES.has(attribute) || attribute.startsWith('data-'))
  );
};

type Run = { parts: string[][]; node: Parented };
type Child = AST.SvelteHTMLElement['children'][number];

const isAlternative = (attribute: AST.SvelteStartTag['attributes'][number]) =>
  attribute.type === 'SvelteAttribute' &&
  (attribute.key.name === 'aria-hidden' ||
    (attribute.key.name === 'class' &&
      attribute.value.some(
        (part) =>
          part.type === 'SvelteLiteral' && /\bsr-only\b/.test(part.value)
      )));

const isInline = (node: Child): node is AST.SvelteHTMLElement =>
  node.type === 'SvelteElement' &&
  node.kind === 'html' &&
  INLINE.has(node.name.name) &&
  !node.startTag.attributes.some(isAlternative);

const phrases = (children: readonly Child[], resolve?: Resolve): Run[] => {
  const runs: Run[] = [];
  const open: { run: Run | null } = { run: null };
  const extend = (part: Part) => {
    open.run ??= { parts: [], node: part };
    open.run.parts.push(partRenderings(part, resolve));
  };
  const walk = (list: readonly Child[]) => {
    for (const child of list) {
      if (child.type === 'SvelteText' || child.type === 'SvelteMustacheTag')
        extend(child);
      else if (isInline(child)) walk(child.children);
      else if (child.type !== 'SvelteHTMLComment') {
        if (open.run) runs.push(open.run);
        open.run = null;
      }
    }
  };
  walk(children);
  if (open.run) runs.push(open.run);
  return runs;
};

const isStaticText = (node: Child): boolean => {
  if (node.type === 'SvelteText' || node.type === 'SvelteHTMLComment')
    return true;
  if (node.type === 'SvelteMustacheTag') {
    const options = partRenderings(node);
    return options.length === 1 && !options[0].includes(SLOT);
  }
  return (
    isInline(node) &&
    !['a', 'data', 'time'].includes(node.name.name) &&
    node.children.every(isStaticText)
  );
};

const isStaticDescription = (node: Child) =>
  node.type === 'SvelteElement' &&
  node.kind === 'html' &&
  node.name.name === 'dd' &&
  node.children.every(isStaticText);

const hasStatusRole = (node: Parented) =>
  node.type === 'SvelteElement' &&
  (node as unknown as AST.SvelteElement).startTag.attributes.some(
    (attribute) =>
      attribute.type === 'SvelteAttribute' &&
      attribute.key.name === 'role' &&
      attribute.value.some(
        (part) => part.type === 'SvelteLiteral' && part.value === 'status'
      )
  );

const isStatus = (node: Parented) => {
  for (let at: Parented | null | undefined = node; at; at = at.parent)
    if (hasStatusRole(at)) return true;
  return false;
};

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'UI copy is at most 5 words, with no sentence punctuation, second person or em or en dashes'
    },
    messages: MESSAGES,
    schema: []
  },
  create(context) {
    const report = (node: Parented, problems: readonly Problem[]) => {
      for (const { messageId, count, text } of problems)
        context.report({
          node: node as unknown as Rule.Node,
          messageId,
          data: { count: String(count), text: text ?? '' }
        });
    };
    let values: Resolve | undefined;
    const container = (children: readonly Child[], kind: Kind = 'copy') => {
      if (kind === 'status') values ??= componentValues(context.sourceCode.ast);
      const resolve = kind === 'status' ? values : undefined;
      for (const run of phrases(children, resolve))
        report(run.node, copyProblems(run.parts, kind));
    };
    const kindOf = (node: Child): Kind => {
      if (isStatus(node)) return 'status';
      return isStaticDescription(node) ? 'description' : 'copy';
    };
    const containerNode = (node: Child & { children: readonly Child[] }) => {
      if (!isInline(node)) container(node.children, kindOf(node));
    };
    const literal = (node: Rule.Node, text: string) => {
      if (!isRendered(node) && !isCode(node))
        report(node, scriptCopyProblems(text));
    };
    const script: Rule.RuleListener = {
      Literal(node) {
        if (typeof node.value === 'string') literal(node, node.value);
      },
      TemplateLiteral(node) {
        literal(
          node,
          node.quasis.map((part) => part.value.cooked ?? '').join(SLOT)
        );
      }
    };
    const markup = {
      SvelteAttribute(node: AST.SvelteAttribute) {
        if (!COPY_ATTRIBUTES.has(node.key.name)) return;
        report(
          node,
          copyProblems(node.value.map((part) => partRenderings(part)))
        );
      },
      Program(node: { body: unknown[] }) {
        container(node.body as Child[]);
      },
      ...Object.fromEntries(
        [...CONTAINERS]
          .filter((type) => type !== 'Program')
          .map((type) => [type, containerNode])
      )
    };
    return { ...script, ...(markup as unknown as Rule.RuleListener) };
  }
};

export default {
  meta: { name: 'krab' },
  rules: { 'ui-copy': rule }
} satisfies ESLint.Plugin;
