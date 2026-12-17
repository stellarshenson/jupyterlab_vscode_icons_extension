/**
 * Python package configuration file parsers
 * Extracts package names from pyproject.toml and setup.py files
 */

/**
 * Return the index just past the quoted string that starts at start.
 * Handles triple-quoted strings and, for Python or a basic string, backslash
 * escapes.
 * @param content - Manifest text
 * @param start - Index of the opening quote
 * @param python - Whether the text is Python rather than TOML
 */
function stringEnd(content: string, start: number, python: boolean): number {
  const quote = content[start];
  const triple = content[start + 1] === quote && content[start + 2] === quote;
  const close = triple ? quote.repeat(3) : quote;
  const escapes = python || quote === '"';
  let i = start + close.length;
  while (i < content.length) {
    if (escapes && content[i] === '\\') {
      i += 2;
    } else if (content.startsWith(close, i)) {
      return i + close.length;
    } else {
      i++;
    }
  }
  return content.length;
}

/**
 * Remove # comments outside quoted strings, preserving newlines
 * @param content - Manifest text
 * @param python - Whether the text is Python rather than TOML
 * @returns Text with comments removed
 */
function stripComments(content: string, python = false): string {
  let result = '';
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '"' || ch === "'") {
      const end = stringEnd(content, i, python);
      result += content.slice(i, end);
      i = end - 1;
    } else if (ch === '#') {
      while (i < content.length && content[i] !== '\n') {
        i++;
      }
      if (i < content.length) {
        result += '\n';
      }
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Blank every quoted string, keeping offsets and newlines so call and key
 * positions match the unblanked text
 * @param content - Comment-free manifest text
 * @param python - Whether the text is Python rather than TOML
 * @returns Text with quoted strings replaced by spaces
 */
function blankStrings(content: string, python: boolean): string {
  let result = '';
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '"' || ch === "'") {
      const end = stringEnd(content, i, python);
      result += content.slice(i, end).replace(/[^\n]/g, ' ');
      i = end - 1;
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Read a closed quoted string at or after offset, skipping whitespace
 * @param content - Manifest text
 * @param offset - Index to start from
 * @param python - Whether the text is Python rather than TOML
 * @returns The value and the index just past the closing quote, or null
 */
function readQuotedString(
  content: string,
  offset: number,
  python: boolean
): { value: string; end: number } | null {
  let i = offset;
  while (i < content.length && /\s/.test(content[i])) {
    i++;
  }
  const quote = content[i];
  if (quote !== '"' && quote !== "'") {
    return null;
  }
  const triple = content[i + 1] === quote && content[i + 2] === quote;
  const close = triple ? quote.repeat(3) : quote;
  const end = stringEnd(content, i, python);
  if (
    end - close.length < i + close.length ||
    !content.startsWith(close, end - close.length)
  ) {
    return null;
  }
  return {
    value: content.slice(i + close.length, end - close.length),
    end
  };
}

/**
 * Read every closed quoted string between open and close
 * @param content - Manifest text
 * @param open - Index of the opening bracket
 * @param close - Index of the closing bracket
 * @param python - Whether the text is Python rather than TOML
 */
function quotedValues(
  content: string,
  open: number,
  close: number,
  python: boolean
): string[] {
  const values: string[] = [];
  for (let i = open + 1; i < close; i++) {
    const read = readQuotedString(content, i, python);
    if (read) {
      values.push(read.value);
      i = read.end - 1;
    }
  }
  return values;
}

/**
 * Read a quoted value or a bracket list of quoted values at offset
 * @param clean - Manifest text with comments stripped
 * @param code - The same text with quoted strings blanked
 * @param offset - Index just after the assignment equals sign
 * @param python - Whether the text is Python rather than TOML
 */
function readValues(
  clean: string,
  code: string,
  offset: number,
  python: boolean
): string[] {
  let i = offset;
  while (i < clean.length && /\s/.test(clean[i])) {
    i++;
  }
  if (clean[i] === '[') {
    const close = code.indexOf(']', i + 1);
    if (close === -1) {
      return [];
    }
    return quotedValues(clean, i, close, python);
  }
  const read = readQuotedString(clean, i, python);
  return read ? [read.value] : [];
}

/**
 * Return the bounds of a TOML table body, or null when the table is absent
 * @param code - Comment-free TOML with quoted strings blanked
 * @param header - Table header without brackets
 */
function codeSection(
  code: string,
  header: string
): { start: number; end: number } | null {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^\\[${escaped}\\][^\\n]*(?:\\n|$)`, 'm').exec(code);
  if (!match) {
    return null;
  }
  const start = match.index + match[0].length;
  const next = code.slice(start).search(/^\[/m);
  return { start, end: next === -1 ? code.length : start + next };
}

/**
 * Read the empty-key root from an inline package-dir mapping
 * @param clean - Manifest text with comments stripped
 * @param code - The same text with quoted strings blanked
 * @param open - Index of the opening brace
 * @param close - Index of the closing brace
 */
function inlineEmptyKeyRoot(
  clean: string,
  code: string,
  open: number,
  close: number
): string | null {
  let i = open + 1;
  while (i < close) {
    if (clean[i] !== '"' && clean[i] !== "'") {
      i++;
      continue;
    }
    const key = readQuotedString(clean, i, false);
    if (!key) {
      return null;
    }
    let j = key.end;
    while (j < close && /\s/.test(code[j])) {
      j++;
    }
    if (code[j] === '=' || code[j] === ':') {
      const value = readQuotedString(clean, j + 1, false);
      if (key.value === '' && value) {
        return value.value;
      }
      i = value ? value.end : j + 1;
    } else {
      i = key.end;
    }
  }
  return null;
}

/**
 * Return the argument text of a call whose opening parenthesis is at open
 * @param content - Comment-free source text
 * @param open - Index of the opening parenthesis
 */
function callArguments(content: string, open: number): string {
  let depth = 0;
  for (let i = open; i < content.length; i++) {
    const ch = content[i];
    if (ch === '"' || ch === "'") {
      i = stringEnd(content, i, true) - 1;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')' && --depth === 0) {
      return content.slice(open + 1, i);
    }
  }
  return '';
}

/**
 * Add slash paths for dotted package names that contain no slash
 * @param packages - Collected package names, updated in place
 * @param names - Package names to map
 * @param prefix - Root prefix to prepend, or an empty string
 */
function addDottedPaths(
  packages: Set<string>,
  names: string[],
  prefix: string
): void {
  names.forEach(name => {
    const parts = name.split('.');
    if (!name.includes('/') && parts.length > 1 && parts.every(Boolean)) {
      packages.add(prefix ? `${prefix}/${parts.join('/')}` : parts.join('/'));
    }
  });
}

/**
 * Add root-prefixed variants for every package name already collected, and
 * flat dotted paths when no src-layout root applies
 * @param packages - Collected package names, updated in place
 * @param roots - src-layout roots found in the manifest
 */
function addRootPrefixed(packages: Set<string>, roots: Set<string>): void {
  const names = Array.from(packages);
  let rooted = false;
  roots.forEach(root => {
    const prefix = root.replace(/\/+$/, '');
    if (!prefix || prefix === '.') {
      return;
    }
    rooted = true;
    names.forEach(name => packages.add(`${prefix}/${name}`));
    addDottedPaths(packages, names, prefix);
  });
  if (!rooted) {
    addDottedPaths(packages, names, '');
  }
}

/**
 * Parse pyproject.toml into package names and declared src-layout roots
 * @param content - The content of pyproject.toml file
 */
function parsePyprojectTomlManifest(content: string): {
  names: Set<string>;
  roots: Set<string>;
} {
  const packages = new Set<string>();
  const clean = stripComments(content);
  const code = blankStrings(clean, false);

  // Parse [project] name = "package_name" from a real key line; values that
  // look like keys inside quoted text are blanked out of code.
  const project = codeSection(code, 'project');
  if (project) {
    const body = code.slice(project.start, project.end);
    const key = /^[ \t]*name[ \t]*=/m.exec(body);
    if (key) {
      const name = readQuotedString(
        clean,
        project.start + key.index + key[0].length,
        false
      );
      if (name) {
        packages.add(name.value);
        // Also add underscore variant (package-name -> package_name)
        packages.add(name.value.replace(/-/g, '_'));
      }
    }
  }

  // Parse packages = ["pkg1", "pkg2"]; a list inside a quoted string is
  // blanked out of code.
  const packagesKey = /(?:^|[^A-Za-z0-9_-])packages[ \t]*=[ \t]*\[/.exec(code);
  if (packagesKey) {
    const open = packagesKey.index + packagesKey[0].lastIndexOf('[');
    const close = code.indexOf(']', open + 1);
    if (close > open) {
      quotedValues(clean, open, close, false).forEach(p => packages.add(p));
    }
  }

  // Parse setuptools src-layout roots: where = ["src"] in the packages.find
  // table, or package-dir "" = "src" in a table or inline mapping.
  const roots = new Set<string>();
  const find = codeSection(code, 'tool.setuptools.packages.find');
  if (find) {
    const where = /\bwhere\s*=/.exec(code.slice(find.start, find.end));
    if (where) {
      readValues(
        clean,
        code,
        find.start + where.index + where[0].length,
        false
      ).forEach(root => roots.add(root));
    }
  }
  const packageDir = codeSection(code, 'tool.setuptools.package-dir');
  if (packageDir) {
    const body = code.slice(packageDir.start, packageDir.end);
    const keyPattern = /^[ \t]*=/gm;
    let key: RegExpExecArray | null;
    while ((key = keyPattern.exec(body))) {
      const lineStart = packageDir.start + key.index;
      const name = readQuotedString(clean, lineStart, false);
      if (!name || name.value !== '') {
        continue;
      }
      const value = readQuotedString(clean, lineStart + key[0].length, false);
      if (value) {
        roots.add(value.value);
        break;
      }
    }
  }
  const setuptools = codeSection(code, 'tool.setuptools');
  if (setuptools) {
    const inline = /\bpackage[-_]dir\s*=\s*\{/.exec(
      code.slice(setuptools.start, setuptools.end)
    );
    if (inline) {
      const open = setuptools.start + inline.index + inline[0].length - 1;
      const close = code.indexOf('}', open);
      if (close > open) {
        const root = inlineEmptyKeyRoot(clean, code, open, close);
        if (root) {
          roots.add(root);
        }
      }
    }
  }
  addRootPrefixed(packages, roots);

  return { names: packages, roots };
}

/**
 * Parse setup.py into package names and declared src-layout roots
 * @param content - The content of setup.py file
 */
function parseSetupPyManifest(content: string): {
  names: Set<string>;
  roots: Set<string>;
} {
  const clean = stripComments(content, true);
  const code = blankStrings(clean, true);
  const packages = new Set<string>();

  // Parse packages=["pkg1", "pkg2"]; strings and docstrings are blanked out
  // of code.
  const packagesKey = /(?:^|[^A-Za-z0-9_-])packages\s*=\s*\[/.exec(code);
  if (packagesKey) {
    const open = packagesKey.index + packagesKey[0].lastIndexOf('[');
    const close = code.indexOf(']', open + 1);
    if (close > open) {
      quotedValues(clean, open, close, true).forEach(p => packages.add(p));
    }
  }

  // Parse name="package_name" on a real key, skipping quoted strings and
  // keys such as filename that end in name.
  const nameKey = /\bname\s*=/.exec(code);
  if (nameKey) {
    const name = readQuotedString(
      clean,
      nameKey.index + nameKey[0].length,
      true
    );
    if (name) {
      packages.add(name.value);
      packages.add(name.value.replace(/-/g, '_'));
    }
  }

  // Parse src-layout roots from find_packages/find_namespace_packages where or
  // a package_dir root mapping. Calls and keys inside quoted strings are
  // skipped; the where key is found on blanked argument text and its value is
  // read from the unblanked arguments at the same offset.
  const roots = new Set<string>();
  const callPattern = /\bfind_(?:namespace_)?packages\s*\(/g;
  let call: RegExpExecArray | null;
  while ((call = callPattern.exec(code))) {
    const open = call.index + call[0].length - 1;
    const codeArgs = callArguments(code, open);
    const cleanArgs = callArguments(clean, open);
    const where = /\bwhere\s*=/.exec(codeArgs);
    if (where) {
      const root = readQuotedString(
        cleanArgs,
        where.index + where[0].length,
        true
      );
      if (root) {
        roots.add(root.value);
      }
    } else {
      const positional = readQuotedString(cleanArgs, 0, true);
      if (positional) {
        roots.add(positional.value);
      }
    }
  }
  const packageDir = code.match(/\bpackage_dir\s*=\s*\{/);
  let packageDirArgs = '';
  if (packageDir) {
    const open = packageDir.index! + packageDir[0].length - 1;
    const close = code.indexOf('}', open);
    if (close > open) {
      packageDirArgs = clean.slice(open + 1, close);
    }
  }
  const dirRoot = packageDirArgs.match(
    /["']{2}\s*[:=]\s*["']([^"']+)["']/
  )?.[1];
  if (dirRoot) {
    roots.add(dirRoot);
  }
  addRootPrefixed(packages, roots);

  return { names: packages, roots };
}

/**
 * Parse pyproject.toml content to extract Python package names
 * @param content - The content of pyproject.toml file
 * @returns Set of package names found in the file
 */
export function parsePyprojectToml(content: string): Set<string> {
  return parsePyprojectTomlManifest(content).names;
}

/**
 * Parse setup.py content to extract Python package names
 * @param content - The content of setup.py file
 * @returns Set of package names found in the file
 */
export function parseSetupPy(content: string): Set<string> {
  return parseSetupPyManifest(content).names;
}

/**
 * Parse a manifest into its package names and declared src-layout roots
 * @param content - The manifest text
 * @param kind - Manifest language
 */
export function parseManifest(
  content: string,
  kind: 'toml' | 'python'
): { names: Set<string>; roots: Set<string> } {
  return kind === 'toml'
    ? parsePyprojectTomlManifest(content)
    : parseSetupPyManifest(content);
}
