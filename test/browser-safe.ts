// For modules the side panels run in a browser: type checks one with no Node,
// browser or editor types, so any use of one is an error, and lists the
// packages it and everything it imports from src/ use.

import ts from 'typescript';

export function browserSafety(file: string): { errors: string[]; packages: string[] } {
  const program = ts.createProgram([file], {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2023.d.ts'],
    types: [],
  });
  const own = program.getSourceFiles().filter((f) => !f.isDeclarationFile);
  const packages = own.flatMap((f) => ts.preProcessFile(f.text, true, true).importedFiles.map((i) => i.fileName)).filter((name) => !name.startsWith('.'));
  return {
    errors: own.flatMap((f) => program.getSemanticDiagnostics(f)).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    packages: [...new Set(packages)].sort(),
  };
}
