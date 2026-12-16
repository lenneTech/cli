import { join } from 'path';
import {
  ClassPropertyTypes,
  IndentationText,
  OptionalKind,
  Project,
  PropertyDeclarationStructure,
  SyntaxKind,
} from 'ts-morph';

import { ExtendedGluegunCommand } from '../../interfaces/extended-gluegun-command';
import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { ensureImportLine, ensureReferenceSchemaImport, isSchemaReferenceProperty } from '../../lib/ensure-import';
import { addEnumImports, enumNamesOf, missingEnumHint } from '../../lib/enum-imports';
import { finishGeneratedImports } from '../../lib/esm-generated-files';
import { failRun } from '../../lib/fail-run';
import {
  getFrameworkImportSpecifier,
  isVendoredProject,
  withFrameworkImportSpecifier,
} from '../../lib/framework-detection';
import { isSafePathSegment } from '../../lib/safe-paths';
import genModule from './module';
import genObject from './object';

/**
 * Add property to module or object
 */
export const help = {
  aliases: ['ap'],
  configuration: 'commands.server.addProp.*',
  description: 'Add property to module/object',
  name: 'addProp',
  options: [
    {
      description: 'Target type to update',
      flag: '--type',
      required: true,
      type: 'string',
      values: ['Module', 'Object'],
    },
    { description: 'Name of the module or object to update', flag: '--element', required: true, type: 'string' },
    {
      default: false,
      description: 'Skip lint fix after update',
      flag: '--skipLint',
      required: false,
      type: 'boolean',
    },
  ],
  propertyFlags: {
    attributes: [
      { description: 'Property name', name: 'name', type: 'string' },
      {
        description: 'Property type',
        name: 'type',
        type: 'string',
        values: ['string', 'number', 'boolean', 'bigint', 'Date', 'ObjectId', 'Json'],
      },
      { description: 'Optional field', name: 'nullable', type: 'boolean' },
      { description: 'Array of this type', name: 'array', type: 'boolean' },
      { description: 'Enum type reference', name: 'enum', type: 'string' },
      { description: 'Embedded object/schema reference', name: 'schema', type: 'string' },
      { description: 'Reference module for ObjectId fields', name: 'reference', type: 'string' },
    ],
    pattern: '--prop-<attribute>-<index>',
  },
};

const NewCommand: ExtendedGluegunCommand = {
  alias: ['ap'],
  description: 'Add property to module/object',
  hidden: false,
  name: 'addProp',
  run: async (
    toolbox: ExtendedGluegunToolbox,
    options?: {
      preventExitProcess?: boolean;
    },
  ) => {
    // Options:
    const { preventExitProcess } = {
      preventExitProcess: false,
      ...options,
    };

    // Retrieve the tools we need
    const {
      config,
      filesystem,
      parameters,
      print: { divider, error, info, spin, success },
      prompt: { ask, confirm },
      server,
      strings: { pascalCase },
      system,
    } = toolbox;

    // Handle --help-json flag
    if (toolbox.tools.helpJson(help)) {
      return;
    }

    const argProps = Object.keys(toolbox.parameters.options || {}).filter((key: string) => key.startsWith('prop'));

    function getModules() {
      const cwd = filesystem.cwd();
      const path = cwd.substr(0, cwd.lastIndexOf('src'));
      const moduleDirs = join(path, 'src', 'server', 'modules');

      return filesystem.subdirectories(moduleDirs, true);
    }

    function getObjects() {
      const cwd = filesystem.cwd();
      const path = cwd.substr(0, cwd.lastIndexOf('src'));
      const objectDirs = join(path, 'src', 'server', 'common', 'objects');

      return filesystem.subdirectories(objectDirs, true);
    }

    // Load configuration
    const ltConfig = config.loadConfig();

    // Parse CLI arguments
    const { element: cliElement, skipLint: cliSkipLint, type: cliType } = parameters.options;

    // Parse dry-run flag early
    const dryRun = parameters.options.dryRun || parameters.options['dry-run'];

    const objectOrModule =
      cliType ||
      (
        await ask([
          {
            choices: ['Module', 'Object'],
            message: 'What should be updated',
            name: 'input',
            type: 'select',
          },
        ])
      ).input;

    const elementToEdit =
      cliElement ||
      (
        await ask([
          {
            choices: objectOrModule === 'Module' ? getModules() : getObjects(),
            message: 'Choose one to update',
            name: 'input',
            type: 'select',
          },
        ])
      ).input;

    // Check if directory
    const cwd = filesystem.cwd();
    const path = cwd.substr(0, cwd.lastIndexOf('src'));
    if (!filesystem.exists(join(path, 'src'))) {
      info('');
      error(`No src directory in "${path}".`);
      return;
    }

    // One directory name, nothing else: `--element ../../../other-project/src/server/modules/x`
    // passed the existence check below and edited another project.
    if (!isSafePathSegment(String(elementToEdit))) {
      info('');
      error(`"${elementToEdit}" is not a ${String(objectOrModule).toLowerCase()} name: no "/", "\\" or "..".`);
      failRun(toolbox);
      return;
    }

    // Verify the target module/object directory exists
    const targetDir =
      objectOrModule === 'Module'
        ? join(path, 'src', 'server', 'modules', elementToEdit)
        : join(path, 'src', 'server', 'common', 'objects', elementToEdit);
    if (!filesystem.exists(targetDir)) {
      info('');
      error(`${objectOrModule} directory "${targetDir}" does not exist.`);
      return;
    }

    // Dry-run mode: show what would happen and exit
    if (dryRun) {
      // Still parse properties so we can display them
      const { props: dryRunProps } = await toolbox.parseProperties({
        argProps,
        objectsToAdd: [],
        parameters: toolbox.parameters,
        referencesToAdd: [],
        server: toolbox.server,
      });

      info('');
      info(`Dry run: lt server addProp --type ${objectOrModule} --element ${elementToEdit}`);
      info('');
      info('Files that would be modified:');
      if (objectOrModule === 'Module') {
        info(`  src/server/modules/${elementToEdit}/${elementToEdit}.model.ts`);
        info(`  src/server/modules/${elementToEdit}/inputs/${elementToEdit}.input.ts`);
        info(`  src/server/modules/${elementToEdit}/inputs/${elementToEdit}-create.input.ts`);
      } else {
        info(`  src/server/common/objects/${elementToEdit}/${elementToEdit}.object.ts`);
        info(`  src/server/common/objects/${elementToEdit}/${elementToEdit}.input.ts`);
        info(`  src/server/common/objects/${elementToEdit}/${elementToEdit}-create.input.ts`);
      }

      const propKeys = Object.keys(dryRunProps);
      if (propKeys.length > 0) {
        info('');
        info('Properties that would be added:');
        for (const key of propKeys) {
          const p = dryRunProps[key];
          const parts: string[] = [];
          parts.push(p.type || 'string');
          if (p.isArray) parts.push('(array)');
          if (p.nullable) parts.push('(nullable)');
          if (p.enumRef) parts.push(`(enum: ${p.enumRef})`);
          if (p.reference) parts.push(`(ref: ${p.reference})`);
          if (p.schema) parts.push(`(schema: ${p.schema})`);
          info(`  ${p.name}: ${parts.join(' ')}`);
        }
      }

      info('');
      return `dry-run addProp ${objectOrModule} ${elementToEdit}`;
    }

    const { objectsToAdd, props, referencesToAdd, refsSet, schemaSet } = await toolbox.parseProperties({
      argProps,
      objectsToAdd: [],
      parameters: toolbox.parameters,
      referencesToAdd: [],
      server: toolbox.server,
    });

    const updateSpinner = spin('Updating files...');

    const project = new Project();

    // Prepare model file
    const modelPath =
      objectOrModule === 'Module'
        ? join(path, 'src', 'server', 'modules', elementToEdit, `${elementToEdit}.model.ts`)
        : join(path, 'src', 'server', 'common', 'objects', elementToEdit, `${elementToEdit}.object.ts`);
    const moduleFile = project.addSourceFileAtPath(modelPath);
    const modelDeclaration = moduleFile.getClasses()[0];
    const modelProperties = modelDeclaration
      .getMembers()
      .filter((m) => m.getKind() === SyntaxKind.PropertyDeclaration) as ClassPropertyTypes[];

    // Prepare input file
    const inputPath =
      objectOrModule === 'Module'
        ? join(path, 'src', 'server', 'modules', elementToEdit, 'inputs', `${elementToEdit}.input.ts`)
        : join(path, 'src', 'server', 'common', 'objects', elementToEdit, `${elementToEdit}.input.ts`);
    const inputFile = project.addSourceFileAtPath(inputPath);
    const inputDeclaration = inputFile.getClasses()[0];
    const inputProperties = inputDeclaration
      .getMembers()
      .filter((m) => m.getKind() === SyntaxKind.PropertyDeclaration) as ClassPropertyTypes[];

    // Prepare create input file
    const creatInputPath =
      objectOrModule === 'Module'
        ? join(path, 'src', 'server', 'modules', elementToEdit, 'inputs', `${elementToEdit}-create.input.ts`)
        : join(path, 'src', 'server', 'common', 'objects', elementToEdit, `${elementToEdit}-create.input.ts`);
    const createInputFile = project.addSourceFileAtPath(creatInputPath);
    const createInputDeclaration = createInputFile.getClasses()[0];
    const createInputProperties = createInputDeclaration
      .getMembers()
      .filter((m) => m.getKind() === SyntaxKind.PropertyDeclaration);

    // Add props
    const addedProps: (typeof props)[string][] = [];
    for (const prop of Object.keys(props).reverse()) {
      const propObj = props[prop];

      if (modelProperties.some((p) => p.getName() === propObj.name)) {
        info('');
        info(`Property ${propObj.name} already exists`);

        // Remove the reference for this property from the list
        const refIndex = referencesToAdd.findIndex((item) => item.property === propObj.name);
        if (refIndex !== -1) {
          referencesToAdd.splice(refIndex, 1);
        }

        // Remove the object for this property from the list
        const objIndex = objectsToAdd.findIndex((item) => item.property === propObj.name);
        if (objIndex !== -1) {
          objectsToAdd.splice(objIndex, 1);
        }

        // Go on
        continue;
      }

      addedProps.push(propObj);
      const description = `'${pascalCase(propObj.name)} of ${pascalCase(elementToEdit)}'`;

      // Use utility function to determine TypeScript type for Model
      const tsType = server.getModelClassType(propObj);

      // Build @UnifiedField options; types vary and can't go in standardDeclaration
      function constructUnifiedFieldOptions(type: 'create' | 'input' | 'model'): string {
        // Use utility functions from server helper
        const enumConfig = server.getEnumConfig(propObj);

        // Determine field type based on context
        let fieldType: string;
        if (type === 'model') {
          fieldType = server.getModelFieldType(propObj);
        } else {
          // Input or CreateInput
          fieldType = server.getInputFieldType(propObj, { create: type === 'create' });
        }

        // Use utility function for type config
        const typeConfig = server.getTypeConfig(fieldType, propObj.isArray);

        // Build mongoose configuration for model type
        let mongooseConfig = '';
        if (type === 'model') {
          if (isSchemaReferenceProperty(propObj)) {
            mongooseConfig = `mongoose: ${propObj.isArray ? '[' : ''}{ ref: '${propObj.reference}', type: Schema.Types.ObjectId }${propObj.isArray ? ']' : ''},\n`;
          } else if (propObj.schema) {
            mongooseConfig = `mongoose: ${propObj.isArray ? '[' : ''}{ type: ${propObj.schema}Schema }${propObj.isArray ? ']' : ''},\n`;
          } else if (propObj.enumRef) {
            mongooseConfig = `mongoose: ${propObj.isArray ? '[' : ''}{ enum: ${propObj.nullable ? `Object.values(${propObj.enumRef}).concat([null])` : propObj.enumRef}, type: String }${propObj.isArray ? ']' : ''},\n`;
          } else if (propObj.type === 'Json') {
            mongooseConfig = `mongoose: ${propObj.isArray ? '[' : ''}{ type: Object }${propObj.isArray ? ']' : ''},\n`;
          } else {
            mongooseConfig = 'mongoose: true,\n';
          }
        }

        switch (type) {
          case 'create':
            return `{
              description: ${description},${propObj.nullable ? '\nisOptional: true,' : '\nisOptional: false,'}
              roles: RoleEnum.S_EVERYONE,
              ${enumConfig}${typeConfig}
              }`;
          case 'input':
            return `{
              description: ${description},
              isOptional: true,
              roles: RoleEnum.S_EVERYONE,
              ${enumConfig}${typeConfig}
              }`;
          case 'model':
            return `{
              description: ${description},${propObj.nullable ? '\nisOptional: true,' : '\nisOptional: false,'}
              ${mongooseConfig}roles: RoleEnum.S_EVERYONE,
              ${enumConfig}${typeConfig}
              }`;
        }
      }

      // Only use = undefined when useDefineForClassFieldsActivated is false or override keyword is set
      const useDefineForClassFields = server.useDefineForClassFieldsActivated();
      const standardDeclaration: OptionalKind<PropertyDeclarationStructure> = {
        decorators: [],
        hasQuestionToken: propObj.nullable,
        initializer: useDefineForClassFields ? undefined : 'undefined',
        name: propObj.name,
      };

      // Patch model
      const newModelProperty: OptionalKind<PropertyDeclarationStructure> = structuredClone(standardDeclaration);

      newModelProperty.decorators.push({ arguments: [constructUnifiedFieldOptions('model')], name: 'UnifiedField' });
      newModelProperty.type = `${tsType}${propObj.isArray ? '[]' : ''}`;

      let insertedModelProp;
      if (modelProperties.length > 0) {
        const lastModelProperty = modelProperties[modelProperties.length - 1];
        insertedModelProp = modelDeclaration.insertProperty(lastModelProperty.getChildIndex() + 1, newModelProperty);
      } else {
        insertedModelProp = modelDeclaration.addProperty(newModelProperty);
      }
      insertedModelProp.prependWhitespace('\n');
      insertedModelProp.appendWhitespace('\n');

      // Patch input
      const newInputProperty: OptionalKind<PropertyDeclarationStructure> = structuredClone(standardDeclaration);
      newInputProperty.decorators.push({ arguments: [constructUnifiedFieldOptions('input')], name: 'UnifiedField' });

      // Use utility function to determine TypeScript type for Input
      const inputTsType = server.getInputClassType(propObj, { create: false });
      newInputProperty.type = `${inputTsType}${propObj.isArray ? '[]' : ''}`;

      let insertedInputProp;
      if (inputProperties.length > 0) {
        const lastInputProperty = inputProperties[inputProperties.length - 1];
        insertedInputProp = inputDeclaration.insertProperty(lastInputProperty.getChildIndex() + 1, newInputProperty);
      } else {
        insertedInputProp = inputDeclaration.addProperty(newInputProperty);
      }
      insertedInputProp.prependWhitespace('\n');
      insertedInputProp.appendWhitespace('\n');

      // Patch create input
      const newCreateInputProperty: OptionalKind<PropertyDeclarationStructure> = structuredClone(standardDeclaration);
      // Use override (not declare) when useDefineForClassFieldsActivated is true
      if (useDefineForClassFields) {
        newCreateInputProperty.hasOverrideKeyword = true;
        newCreateInputProperty.initializer = 'undefined'; // Override requires = undefined
      }
      newCreateInputProperty.decorators.push({
        arguments: [constructUnifiedFieldOptions('create')],
        name: 'UnifiedField',
      });

      // Use utility function to determine TypeScript type for CreateInput
      const createTsType = server.getInputClassType(propObj, { create: true });
      newCreateInputProperty.type = `${createTsType}${propObj.isArray ? '[]' : ''}`;

      let insertedCreateInputProp;
      if (createInputProperties.length > 0) {
        const lastCreateInputProperty = createInputProperties[createInputProperties.length - 1];
        insertedCreateInputProp = createInputDeclaration.insertProperty(
          lastCreateInputProperty.getChildIndex() + 1,
          newCreateInputProperty,
        );
      } else {
        insertedCreateInputProp = createInputDeclaration.addProperty(newCreateInputProperty);
      }
      insertedCreateInputProp.prependWhitespace('\n');
      insertedCreateInputProp.appendWhitespace('\n');
    }

    project.manipulationSettings.set({
      indentationText: IndentationText.TwoSpaces,
    });

    // Imports for the types the generators' import table covers (the JSON scalar, the file
    // types). The module generator writes them as a block into new files; here they are merged
    // into files that already exist, with each file's own framework specifier. Without this,
    // every JSON or file property left the project failing `tsc` (TS2304).
    const importTargets = [
      {
        file: moduleFile,
        filePath: modelPath,
        typesOf: (p: (typeof addedProps)[number]) => [server.getModelClassType(p), server.getModelFieldType(p)],
      },
      {
        file: inputFile,
        filePath: inputPath,
        typesOf: (p: (typeof addedProps)[number]) => [server.getInputFieldType(p), server.getInputClassType(p)],
      },
      {
        file: createInputFile,
        filePath: creatInputPath,
        typesOf: (p: (typeof addedProps)[number]) => [
          server.getInputFieldType(p, { create: true }),
          server.getInputClassType(p, { create: true }),
        ],
      },
    ];
    for (const { file, filePath, typesOf } of importTargets) {
      const specifier = getFrameworkImportSpecifier(path, filePath);
      for (const propObj of addedProps) {
        for (const typeName of typesOf(propObj)) {
          const line = server.importLine(typeName);
          if (line) {
            ensureImportLine(file, withFrameworkImportSpecifier(line, specifier));
          }
        }
      }
    }

    // A model generated without a reference property has no `Schema` import (lint), so the
    // first reference property brings it along.
    ensureReferenceSchemaImport(moduleFile, addedProps);

    // Update map method with mapClasses for non-native properties
    const standardTypes = ['boolean', 'string', 'number', 'Date'];
    const mapMethod = modelDeclaration.getMethod('map');
    if (mapMethod) {
      // Collect all properties that need mapClasses (non-native types)
      const allModelProps = modelDeclaration
        .getMembers()
        .filter((m) => m.getKind() === SyntaxKind.PropertyDeclaration) as ClassPropertyTypes[];
      const mappings = {};

      for (const prop of allModelProps) {
        const propName = prop.getName();
        const propType = prop.getType().getText();

        // Skip if it's a standard type
        if (standardTypes.some((t) => propType.includes(t))) {
          continue;
        }

        // Skip ObjectId, enum, and JSON types
        if (
          propType.includes('string') ||
          propType.includes('ObjectId') ||
          propType.includes('Record<string, unknown>')
        ) {
          continue;
        }

        // Check if this property was in our newly added props and should be mapped
        const newProp = props[propName];
        if (newProp) {
          const type = newProp.type;
          const reference = newProp.reference?.trim() ? pascalCase(newProp.reference.trim()) : '';
          const schema = newProp.schema?.trim() ? pascalCase(newProp.schema.trim()) : '';

          if (reference) {
            mappings[propName] = reference;
          } else if (schema) {
            mappings[propName] = schema;
          } else if (!standardTypes.includes(type) && type !== 'ObjectId' && type !== 'Json') {
            // Same rule as the module generator: a type the import table maps to a framework
            // class (File/FileInfo/Upload → CoreFileInfo) maps to THAT class, the one imported
            // above; the raw type name (`FileInfo`) exists nowhere.
            const modelClassType = server.getModelClassType(newProp);
            mappings[propName] =
              server.imports[modelClassType] && /^[A-Z]\w*$/.test(modelClassType) ? modelClassType : pascalCase(type);
          }
        }
      }

      // Update the map method's return statement
      const returnStatement = mapMethod.getStatements().find((s) => s.getKind() === SyntaxKind.ReturnStatement);
      if (returnStatement && Object.keys(mappings).length > 0) {
        const currentReturn = returnStatement.getText();

        // Check if already using mapClasses
        if (currentReturn.includes('mapClasses')) {
          // Parse existing mapClasses call to merge with new mappings
          const match = currentReturn.match(/mapClasses\(input,\s*\{([^}]*)\}/);
          if (match) {
            const existingMappings = match[1].trim();
            const existingPairs = existingMappings ? existingMappings.split(',').map((p) => p.trim()) : [];

            // Merge with new mappings
            const allMappings = {};
            for (const pair of existingPairs) {
              const [key, value] = pair.split(':').map((s) => s.trim());
              if (key && value) {
                allMappings[key] = value;
              }
            }

            // Add new mappings
            for (const [key, value] of Object.entries(mappings)) {
              allMappings[key] = value;
            }

            // Generate new mapClasses call
            const mappingPairs = Object.entries(allMappings).map(([k, v]) => `${k}: ${v}`);
            returnStatement.replaceWithText(`return mapClasses(input, { ${mappingPairs.join(', ')} }, this);`);
          }
        } else if (currentReturn.includes('return this')) {
          // Replace "return this" with mapClasses call
          const mappingPairs = Object.entries(mappings).map(([k, v]) => `${k}: ${v}`);
          returnStatement.replaceWithText(`return mapClasses(input, { ${mappingPairs.join(', ')} }, this);`);
        }

        // Ensure mapClasses is imported. The import specifier differs by
        // framework-consumption mode — in npm projects it's
        // '@lenne.tech/nest-server'; in vendored projects it's a relative
        // path to src/core whose depth depends on the model file location.
        // We search for BOTH forms so this works regardless of how the file
        // was originally generated.
        const vendoredSpec = isVendoredProject(path) ? getFrameworkImportSpecifier(path, modelPath) : null;
        let existingImports = moduleFile.getImportDeclaration('@lenne.tech/nest-server');
        if (!existingImports && vendoredSpec) {
          existingImports = moduleFile.getImportDeclaration(vendoredSpec);
        }
        if (!existingImports) {
          // Final fallback: scan all imports and match any that resolves to
          // the framework path (covers hand-edited files or unusual depths).
          const allImports = moduleFile.getImportDeclarations();
          existingImports = allImports.find((imp) => {
            const spec = imp.getModuleSpecifierValue();
            if (spec === '@lenne.tech/nest-server') return true;
            if (!vendoredSpec) return false;
            // Accept any relative path ending with '/core' or '../core' —
            // covers variations across file depths.
            return /(^|\/)core(\/.*)?$/.test(spec) && spec.startsWith('.');
          });
        }
        if (existingImports) {
          const namedImports = existingImports.getNamedImports();
          const hasMapClasses = namedImports.some((ni) => ni.getName() === 'mapClasses');
          if (!hasMapClasses) {
            existingImports.addNamedImport('mapClasses');
          }
        }
      }
    }

    // Format files
    moduleFile.formatText();
    inputFile.formatText();
    createInputFile.formatText();

    // Save files
    await moduleFile.save();
    await inputFile.save();
    await createInputFile.save();
    // The enums the new properties name: imported when the project declares them, named when not.
    const missingEnums = addEnumImports(
      path,
      [modelPath, inputPath, creatInputPath],
      enumNamesOf(addedProps, pascalCase),
    );
    // An ES module project needs `./x.js` specifiers, also for the imports added above.
    finishGeneratedImports(path, [modelPath, inputPath, creatInputPath]);

    updateSpinner.succeed('All files updated successfully.');
    for (const name of missingEnums) toolbox.print.warning(missingEnumHint(name));

    // Print structured summary
    const summaryLines: string[] = [];
    summaryLines.push('--- Summary ---');
    summaryLines.push(`Added properties to: ${pascalCase(elementToEdit)} (${objectOrModule})`);
    summaryLines.push('');
    summaryLines.push('Modified files:');
    if (objectOrModule === 'Module') {
      summaryLines.push(`  ~ src/server/modules/${elementToEdit}/${elementToEdit}.model.ts`);
      summaryLines.push(`  ~ src/server/modules/${elementToEdit}/inputs/${elementToEdit}.input.ts`);
      summaryLines.push(`  ~ src/server/modules/${elementToEdit}/inputs/${elementToEdit}-create.input.ts`);
    } else {
      summaryLines.push(`  ~ src/server/common/objects/${elementToEdit}/${elementToEdit}.object.ts`);
      summaryLines.push(`  ~ src/server/common/objects/${elementToEdit}/${elementToEdit}.input.ts`);
      summaryLines.push(`  ~ src/server/common/objects/${elementToEdit}/${elementToEdit}-create.input.ts`);
    }
    summaryLines.push('');
    const addedPropKeys = Object.keys(props);
    if (addedPropKeys.length > 0) {
      summaryLines.push('Properties added:');
      for (const key of addedPropKeys) {
        const p = props[key];
        const parts: string[] = [];
        if (p.isArray) parts.push('array');
        if (p.nullable) parts.push('nullable');
        const suffix = parts.length > 0 ? ` (${parts.join(', ')})` : '';
        summaryLines.push(`  - ${p.name}${p.nullable ? '?' : ''}: ${p.type}${p.isArray ? '[]' : ''}${suffix}`);
      }
      summaryLines.push('');
    }
    summaryLines.push('Next steps:');
    summaryLines.push('  1. Add descriptions to new @UnifiedField decorators');
    summaryLines.push('  2. Update tests for new properties');
    summaryLines.push('---');
    info(summaryLines.join('\n'));
    info('');

    // Add additional references
    if (referencesToAdd.length > 0) {
      divider();
      const nextRef = referencesToAdd.shift().reference;
      await genModule.run(toolbox, { currentItem: nextRef, objectsToAdd, preventExitProcess: true, referencesToAdd });
    }

    // Add additional objects
    if (objectsToAdd.length > 0) {
      divider();
      const nextObj = objectsToAdd.shift().object;
      await genObject.run(toolbox, { currentItem: nextObj, objectsToAdd, preventExitProcess: true, referencesToAdd });
    }

    // Lint fix with priority: CLI > config > global > default (false)
    const skipLint = config.getSkipLint({
      cliValue: cliSkipLint,
      commandConfig: ltConfig?.commands?.server?.addProp,
      config: ltConfig,
    });

    if (!skipLint) {
      if (await confirm('Run lint fix?', true)) {
        await system.run(toolbox.pm.run('lint:fix'));
      }
    }

    // We're done, so show what to do next
    if (!preventExitProcess) {
      if (refsSet || schemaSet) {
        success('HINT: References / Schemata have been added, so it is necessary to add the corresponding imports!');
      }

      if (!toolbox.parameters.options.fromGluegunMenu) {
        process.exit();
      }
    }

    return `properties updated for ${elementToEdit}`;
  },
};

export default NewCommand;
