/**
 * `lt server module` must produce code that passes the starters' lint, or the first
 * module of every new project turns `pnpm run check` red: the generator runs `lint:fix`
 * afterwards (`skipLint: false` in the starter's lt.config.json) and `lt` exits 1.
 *
 * The starters' stricter lint (2026-12, `no-explicit-any`, `ban-ts-comment`, narrower
 * `no-console`, `--deny-warnings`) found three spots in the templates: `Record<string, any>`
 * in the service, `Inject` imported in every service although only GraphQL uses it, and
 * `Schema` from mongoose imported in every model although only a reference property uses it.
 *
 * Every file the module generator writes is rendered here exactly as `module.ts` renders it,
 * for each API mode and property shape, and read back with the TypeScript AST: no `any`
 * type, no import that the file does not use, no `@ts-*` comment, no `console`. The AST
 * sees what oxlint sees for these rules, without depending on a starter checkout.
 */
import { renderFile } from 'ejs';
import { readFileSync } from 'fs';
import { filesystem, strings } from 'gluegun';
import { join } from 'path';
import { Project, SourceFile, SyntaxKind } from 'ts-morph';

import { ExtendedGluegunToolbox } from '../src/interfaces/extended-gluegun-toolbox';
import { ServerProps } from '../src/interfaces/ServerProps.interface';
import { Server } from '../src/extensions/server';
import { ensureReferenceSchemaImport } from '../src/lib/ensure-import';

const TEMPLATES = join(__dirname, '..', 'src', 'templates', 'nest-server-module');
const FRAMEWORK = '@lenne.tech/nest-server';

const server = new Server({
  filesystem,
  print: { info: () => undefined },
  prompt: { ask: async () => ({}), confirm: async () => true },
  strings,
} as unknown as ExtendedGluegunToolbox);

const prop = (fields: Partial<ServerProps> & Pick<ServerProps, 'name' | 'type'>): ServerProps => ({
  isArray: false,
  nullable: false,
  ...fields,
});

const PROPERTY_SHAPES: Record<string, Record<string, ServerProps>> = {
  'a reference property': { owner: prop({ name: 'owner', reference: 'User', type: 'ObjectId' }) },
  'a string property': { title: prop({ name: 'title', type: 'string' }) },
  'no property': {},
};

type Controller = 'Both' | 'GraphQL' | 'Rest';

/** The files `lt server module` writes, with the props `src/commands/server/module.ts` passes. */
async function renderModule(
  controller: Controller,
  props: Record<string, ServerProps>,
): Promise<Record<string, string>> {
  const names = { nameCamel: 'shopItem', nameKebab: 'shop-item', namePascal: 'ShopItem' };
  const isGql = controller === 'GraphQL' || controller === 'Both';
  const inputTemplate = server.propsForInput(props, { modelName: 'ShopItem', nullable: true });
  const createTemplate = server.propsForInput(props, { create: true, modelName: 'ShopItem', nullable: false });
  const modelTemplate = server.propsForModel(props, { modelName: 'ShopItem' });
  const files: Record<string, [string, Record<string, unknown>]> = {
    'inputs/shop-item-create.input.ts': [
      'inputs/template-create.input.ts.ejs',
      { ...names, frameworkImport: FRAMEWORK, imports: createTemplate.imports, isGql, props: createTemplate.props },
    ],
    'inputs/shop-item.input.ts': [
      'inputs/template.input.ts.ejs',
      { ...names, frameworkImport: FRAMEWORK, imports: inputTemplate.imports, props: inputTemplate.props },
    ],
    'outputs/find-and-count-shop-items-result.output.ts': [
      'outputs/template-fac-result.output.ts.ejs',
      { ...names, frameworkImport: FRAMEWORK, isGql },
    ],
    'shop-item.model.ts': [
      'template.model.ts.ejs',
      {
        ...names,
        frameworkImport: FRAMEWORK,
        imports: modelTemplate.imports,
        isGql,
        mappings: modelTemplate.mappings,
        props: modelTemplate.props,
      },
    ],
    'shop-item.module.ts': ['template.module.ts.ejs', { ...names, controller, frameworkImport: FRAMEWORK }],
    'shop-item.service.ts': ['template.service.ts.ejs', { ...names, frameworkImport: FRAMEWORK, isGql }],
  };
  if (controller !== 'GraphQL') {
    files['shop-item.controller.ts'] = [
      'template.controller.ts.ejs',
      { ...names, frameworkImport: FRAMEWORK, lowercase: 'shopitem' },
    ];
  }
  if (isGql) {
    files['shop-item.resolver.ts'] = ['template.resolver.ts.ejs', { ...names, frameworkImport: FRAMEWORK }];
  }
  const rendered: Record<string, string> = {};
  for (const [target, [template, data]] of Object.entries(files)) {
    rendered[target] = await renderFile(join(TEMPLATES, template), { props: data });
  }
  return rendered;
}

/** Local names an import declaration binds that nothing outside the imports refers to. */
function unusedImports(sourceFile: SourceFile): string[] {
  const used = new Set(
    sourceFile
      .getDescendantsOfKind(SyntaxKind.Identifier)
      .filter((id) => !id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration))
      .map((id) => id.getText()),
  );
  const bound: string[] = [];
  for (const declaration of sourceFile.getImportDeclarations()) {
    const defaultImport = declaration.getDefaultImport();
    if (defaultImport) bound.push(defaultImport.getText());
    const namespaceImport = declaration.getNamespaceImport();
    if (namespaceImport) bound.push(namespaceImport.getText());
    for (const named of declaration.getNamedImports()) bound.push(named.getAliasNode()?.getText() ?? named.getName());
  }
  return bound.filter((name) => !used.has(name));
}

/** What the starters' strict lint rejects, as far as the AST can tell. */
function lintFindings(file: string, code: string): string[] {
  const project = new Project({ useInMemoryFileSystem: true });
  const sourceFile = project.createSourceFile(file, code);
  const findings: string[] = [];
  for (const node of sourceFile.getDescendantsOfKind(SyntaxKind.AnyKeyword)) {
    findings.push(`${file}:${node.getStartLineNumber()} explicit any (no-explicit-any)`);
  }
  for (const name of unusedImports(sourceFile)) findings.push(`${file}: unused import ${name} (no-unused-vars)`);
  if (/@ts-(?:ignore|nocheck|expect-error)/.test(code)) findings.push(`${file}: @ts- comment (ban-ts-comment)`);
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    if (call.getExpression().getText() === 'console') {
      findings.push(`${file}:${call.getStartLineNumber()} console (no-console)`);
    }
  }
  return findings;
}

describe('lt server module templates pass the starters strict lint', () => {
  for (const controller of ['Rest', 'GraphQL', 'Both'] as const) {
    for (const [shape, props] of Object.entries(PROPERTY_SHAPES)) {
      it(`${controller}, ${shape}`, async () => {
        const files = await renderModule(controller, props);
        const findings = Object.entries(files).flatMap(([file, code]) => lintFindings(file, code));
        expect(findings).toEqual([]);
      });
    }
  }

  it('imports Schema in the model exactly when a reference property uses it', async () => {
    const withRef = (await renderModule('Rest', PROPERTY_SHAPES['a reference property']))['shop-item.model.ts'];
    const without = (await renderModule('Rest', PROPERTY_SHAPES['a string property']))['shop-item.model.ts'];
    expect(withRef).toContain('Schema.Types.ObjectId');
    expect(withRef).toMatch(/import \{ Document, Schema \} from 'mongoose';/);
    expect(without).toMatch(/import \{ Document \} from 'mongoose';/);
  });

  // `lt server addProp` on a model generated without a reference property: the property it
  // writes uses `Schema.Types.ObjectId`, so the import has to come along or tsc fails (TS2304).
  it('lt server addProp brings the Schema import along with a reference property', async () => {
    const model = (await renderModule('Rest', PROPERTY_SHAPES['a string property']))['shop-item.model.ts'];
    const file = new Project({ useInMemoryFileSystem: true }).createSourceFile('shop-item.model.ts', model);
    expect(ensureReferenceSchemaImport(file, [prop({ name: 'title', type: 'string' })])).toBe(false);
    expect(ensureReferenceSchemaImport(file, [prop({ name: 'owner', type: 'ObjectId' })])).toBe(false);
    expect(file.getFullText()).toBe(model);
    expect(ensureReferenceSchemaImport(file, [prop({ name: 'owner', reference: 'User', type: 'ObjectId' })])).toBe(
      true,
    );
    expect(file.getFullText()).toMatch(/import \{ Document, Schema \} from 'mongoose';/);
    expect(ensureReferenceSchemaImport(file, [prop({ name: 'editor', reference: 'User', type: 'ObjectId' })])).toBe(
      false,
    );
    const withRef = (await renderModule('Rest', PROPERTY_SHAPES['a reference property']))['shop-item.model.ts'];
    const generated = new Project({ useInMemoryFileSystem: true }).createSourceFile('shop-item.model.ts', withRef);
    expect(ensureReferenceSchemaImport(generated, [prop({ name: 'editor', reference: 'User', type: 'ObjectId' })])).toBe(
      false,
    );
  });

  // The helper's own test cannot see whether the command still calls it; running `lt server
  // addProp` needs a whole project, so the call is read from the command's AST.
  it('lt server addProp calls it with the model file and the added properties', () => {
    const command = new Project({ useInMemoryFileSystem: true }).createSourceFile(
      'add-property.ts',
      readFileSync(join(__dirname, '..', 'src', 'commands', 'server', 'add-property.ts'), 'utf8'),
    );
    const calls = command
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter((call) => call.getExpression().getText() === 'ensureReferenceSchemaImport')
      .map((call) => call.getArguments().map((arg) => arg.getText()));
    expect(calls).toEqual([['moduleFile', 'addedProps']]);
    const model = command
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((declaration) => declaration.getName() === 'moduleFile');
    expect(model?.getInitializer()?.getText()).toBe('project.addSourceFileAtPath(modelPath)');
  });

  it('imports Inject in the service exactly when GraphQL subscriptions use it', async () => {
    expect((await renderModule('GraphQL', {}))['shop-item.service.ts']).toMatch(/import \{ Inject, Injectable/);
    expect((await renderModule('Both', {}))['shop-item.service.ts']).toMatch(/import \{ Inject, Injectable/);
    expect((await renderModule('Rest', {}))['shop-item.service.ts']).toMatch(
      /import \{ Injectable, NotFoundException \}/,
    );
  });

  it('the AST check itself reports what the lint would (counter-check)', () => {
    const findings = lintFindings(
      'x.ts',
      [
        "import { Inject, Injectable } from '@nestjs/common';",
        '@Injectable()',
        'export class X {',
        '  run(input: Record<string, any>) {',
        '    // @ts-ignore',
        '    console.log(input);',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(findings).toEqual([
      'x.ts:4 explicit any (no-explicit-any)',
      'x.ts: unused import Inject (no-unused-vars)',
      'x.ts: @ts- comment (ban-ts-comment)',
      'x.ts:6 console (no-console)',
    ]);
  });
});
