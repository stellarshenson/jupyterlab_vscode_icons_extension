/**
 * Tests for Python package configuration file parsers
 */

import { parseManifest, parsePyprojectToml, parseSetupPy } from '../parsers';

describe('parsePyprojectToml', () => {
  describe('project name parsing', () => {
    it('should parse project name with double quotes', () => {
      const content = `
[project]
name = "my-package"
version = "1.0.0"
`;
      const result = parsePyprojectToml(content);
      expect(result.has('my-package')).toBe(true);
      expect(result.has('my_package')).toBe(true);
    });

    it('should parse project name with single quotes', () => {
      const content = `
[project]
name = 'my-package'
version = '1.0.0'
`;
      const result = parsePyprojectToml(content);
      expect(result.has('my-package')).toBe(true);
      expect(result.has('my_package')).toBe(true);
    });

    it('should handle name without hyphens', () => {
      const content = `
[project]
name = "mypackage"
`;
      const result = parsePyprojectToml(content);
      expect(result.has('mypackage')).toBe(true);
      // underscore variant is same as original
      expect(result.size).toBe(1);
    });

    it('should handle name with multiple hyphens', () => {
      const content = `
[project]
name = "my-awesome-package"
`;
      const result = parsePyprojectToml(content);
      expect(result.has('my-awesome-package')).toBe(true);
      expect(result.has('my_awesome_package')).toBe(true);
    });

    it('should handle whitespace around equals sign', () => {
      const content = `
[project]
name="my-package"
`;
      const result = parsePyprojectToml(content);
      expect(result.has('my-package')).toBe(true);
    });

    it('should handle extra whitespace', () => {
      const content = `
[project]
name   =   "my-package"
`;
      const result = parsePyprojectToml(content);
      expect(result.has('my-package')).toBe(true);
    });

    it('should ignore a commented-out name after the active project name', () => {
      const content = `
[project]
name = "new-package"
# name = "old-package"
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['new-package', 'new_package'].sort()
      );
    });
  });

  describe('packages array parsing', () => {
    it('should parse packages array with double quotes', () => {
      const content = `
[tool.setuptools]
packages = ["pkg1", "pkg2", "pkg3"]
`;
      const result = parsePyprojectToml(content);
      expect(result.has('pkg1')).toBe(true);
      expect(result.has('pkg2')).toBe(true);
      expect(result.has('pkg3')).toBe(true);
    });

    it('should parse packages array with single quotes', () => {
      const content = `
[tool.setuptools]
packages = ['pkg1', 'pkg2']
`;
      const result = parsePyprojectToml(content);
      expect(result.has('pkg1')).toBe(true);
      expect(result.has('pkg2')).toBe(true);
    });

    it('should parse packages array with mixed quotes', () => {
      const content = `
packages = ["pkg1", 'pkg2']
`;
      const result = parsePyprojectToml(content);
      expect(result.has('pkg1')).toBe(true);
      expect(result.has('pkg2')).toBe(true);
    });

    it('should parse multiline packages array', () => {
      const content = `
packages = [
    "pkg1",
    "pkg2",
    "pkg3"
]
`;
      const result = parsePyprojectToml(content);
      expect(result.has('pkg1')).toBe(true);
      expect(result.has('pkg2')).toBe(true);
      expect(result.has('pkg3')).toBe(true);
    });

    it('should parse single package in array', () => {
      const content = `
packages = ["single_pkg"]
`;
      const result = parsePyprojectToml(content);
      expect(result.has('single_pkg')).toBe(true);
    });

    it('should map flat-layout dotted package names to nested paths', () => {
      const content = `
[project]
name = "flat-proj"

[tool.setuptools]
packages = ["flat_ns", "flat_ns.sub"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'flat-proj',
          'flat_ns',
          'flat_ns.sub',
          'flat_ns/sub',
          'flat_proj'
        ].sort()
      );
    });

    it('should ignore a commented-out packages list before the active one', () => {
      const content = `
[project]
name = "cmt-dist"

[tool.setuptools]
# packages = ["oldpkg"]
packages = ["newpkg", "newpkg.sub"]

[tool.setuptools.package-dir]
"" = "src"
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'cmt-dist',
          'cmt_dist',
          'newpkg',
          'newpkg.sub',
          'src/cmt-dist',
          'src/cmt_dist',
          'src/newpkg',
          'src/newpkg.sub',
          'src/newpkg/sub'
        ].sort()
      );
    });
  });

  describe('src-layout root parsing', () => {
    it('should prefix names under a setuptools packages.find where root', () => {
      const content = `
[project]
name = "my-project"

[tool.setuptools.packages.find]
where = ["src"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['my-project', 'my_project', 'src/my-project', 'src/my_project'].sort()
      );
    });

    it('should parse a multiline where array and prefix package names', () => {
      const content = `
[tool.setuptools]
packages = ["pkg1", "pkg2"]

[tool.setuptools.packages.find]
where = [
    'src',
]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['pkg1', 'pkg2', 'src/pkg1', 'src/pkg2'].sort()
      );
    });

    it('should prefix names under a setuptools package-dir table', () => {
      const content = `
[project]
name = "my-project"

[tool.setuptools.package-dir]
"" = "src"
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['my-project', 'my_project', 'src/my-project', 'src/my_project'].sort()
      );
    });

    it('should prefix names under an inline package-dir mapping', () => {
      const content = `
[project]
name = "my-project"

[tool.setuptools]
package-dir = { '' = 'src' }
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['my-project', 'my_project', 'src/my-project', 'src/my_project'].sort()
      );
    });

    it('should prefix dot-separated package names as nested paths under a root', () => {
      const content = `
[project]
name = "dotted-proj"

[tool.setuptools]
packages = ["dotted_pkg", "dotted_pkg.sub"]

[tool.setuptools.package-dir]
"" = "src"
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'dotted-proj',
          'dotted_pkg',
          'dotted_pkg.sub',
          'dotted_proj',
          'src/dotted-proj',
          'src/dotted_proj',
          'src/dotted_pkg',
          'src/dotted_pkg.sub',
          'src/dotted_pkg/sub'
        ].sort()
      );
    });

    it('should ignore a commented-out where line before the active one', () => {
      const content = `
[project]
name = "cmt-pkg"

[tool.setuptools.packages.find]
# where = ["legacy"]
where = ["src"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['cmt-pkg', 'cmt_pkg', 'src/cmt-pkg', 'src/cmt_pkg'].sort()
      );
    });

    it('should find no root when where appears only in a comment', () => {
      const content = `
[project]
name = "ex-pkg"

[tool.setuptools.packages.find]
# where = ["src"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(['ex-pkg', 'ex_pkg'].sort());
    });

    it('should read a multiline where array with a bracket in a comment', () => {
      const content = `
[project]
name = "brk-pkg"

[tool.setuptools.packages.find]
where = ["src", # see [docs]
"lib"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'brk-pkg',
          'brk_pkg',
          'lib/brk-pkg',
          'lib/brk_pkg',
          'src/brk-pkg',
          'src/brk_pkg'
        ].sort()
      );
    });

    it('should keep a hash inside a quoted root value', () => {
      const content = `
[project]
name = "hash-pkg"

[tool.setuptools.packages.find]
where = ["src#x"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['hash-pkg', 'hash_pkg', 'src#x/hash-pkg', 'src#x/hash_pkg'].sort()
      );
    });

    it('should read the active where after a triple-single literal with an apostrophe', () => {
      const content = `
[project]
name = "tri3-pkg"
description = '''Don't edit'''

[tool.setuptools.packages.find]
# where = ["legacy"]
where = ["src"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/tri3-pkg', 'src/tri3_pkg', 'tri3-pkg', 'tri3_pkg'].sort()
      );
    });

    it('should read the active where after a triple-double basic string with quotes and a hash', () => {
      const content = `
[project]
name = "tri4-pkg"
description = """Uses "quotes" and a # inside"""

[tool.setuptools.packages.find]
# where = ["legacy"]
where = ["src"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/tri4-pkg', 'src/tri4_pkg', 'tri4-pkg', 'tri4_pkg'].sort()
      );
    });

    it('should read the active where after a triple-double string with an inner quote', () => {
      const content = `
[project]
name = "p"
description = """He said "hi"""
[tool.setuptools.packages.find]
# where = ["legacy"]
where = ["src"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(['p', 'src/p'].sort());
    });

    it('should leave names unchanged without a src-layout root', () => {
      const content = `
[project]
name = "my-project"

[tool.setuptools]
packages = ["pkg1"]
`;
      const result = parsePyprojectToml(content);
      expect(Array.from(result).sort()).toEqual(
        ['my-project', 'my_project', 'pkg1'].sort()
      );
    });
  });

  describe('quoted text and section parsing', () => {
    it('should read the project name after a dynamic array', () => {
      const content = `[project]
dynamic = ["version"]
name = "real-pkg"
`;
      expect(Array.from(parsePyprojectToml(content)).sort()).toEqual(
        ['real-pkg', 'real_pkg'].sort()
      );
    });

    it('should not take the name from an inline table before the project name', () => {
      const content = `[project]
authors = [{ name = "Dev" }]
name = "real-pkg"
`;
      expect(Array.from(parsePyprojectToml(content)).sort()).toEqual(
        ['real-pkg', 'real_pkg'].sort()
      );
    });

    it('should read the project name after a description holding brackets', () => {
      const content = `[project]
description = "See [docs]"
name = "real-pkg"
`;
      expect(Array.from(parsePyprojectToml(content)).sort()).toEqual(
        ['real-pkg', 'real_pkg'].sort()
      );
    });

    it('should not take the name from a description after the active name', () => {
      const content = `[project]
name = "real-pkg"
description = 'name = "fake"'
`;
      expect(Array.from(parsePyprojectToml(content)).sort()).toEqual(
        ['real-pkg', 'real_pkg'].sort()
      );
    });

    it('should ignore a packages list inside a triple-quoted description', () => {
      const content = `[project]
name = "real"
description = """
packages = ["fake"]
"""

[tool.setuptools]
packages = ["real_pkg"]
`;
      expect(Array.from(parsePyprojectToml(content)).sort()).toEqual(
        ['real', 'real_pkg'].sort()
      );
    });

    it('should ignore a where key inside a quoted string', () => {
      const content = `[project]
name = "real"

[tool.setuptools.packages.find]
note = 'where = ["legacy"]'
where = ["src"]
`;
      const parsed = parseManifest(content, 'toml');
      expect(Array.from(parsed.names).sort()).toEqual(
        ['real', 'src/real'].sort()
      );
      expect(Array.from(parsed.roots)).toEqual(['src']);
    });
  });

  describe('combined parsing', () => {
    it('should parse both project name and packages array', () => {
      const content = `
[project]
name = "main-package"
version = "1.0.0"

[tool.setuptools]
packages = ["subpkg1", "subpkg2"]
`;
      const result = parsePyprojectToml(content);
      expect(result.has('main-package')).toBe(true);
      expect(result.has('main_package')).toBe(true);
      expect(result.has('subpkg1')).toBe(true);
      expect(result.has('subpkg2')).toBe(true);
    });

    it('should handle real-world pyproject.toml', () => {
      const content = `
[build-system]
requires = ["hatchling>=1.5.0", "jupyterlab>=4.0.0,<5"]
build-backend = "hatchling.build"

[project]
name = "jupyterlab_vscode_icons_extension"
version = "1.1.9"
description = "VSCode-style file icons for JupyterLab"
readme = "README.md"
license = { file = "LICENSE" }
requires-python = ">=3.8"
classifiers = [
    "Framework :: Jupyter",
    "Framework :: Jupyter :: JupyterLab",
    "Framework :: Jupyter :: JupyterLab :: 4",
    "License :: OSI Approved :: BSD License",
    "Programming Language :: Python",
    "Programming Language :: Python :: 3",
]

[tool.hatch.build.targets.wheel.shared-data]
"jupyterlab_vscode_icons_extension/labextension" = "share/jupyter/labextensions/@stellarshenson/jupyterlab-vscode-icons-extension"
`;
      const result = parsePyprojectToml(content);
      expect(result.has('jupyterlab_vscode_icons_extension')).toBe(true);
    });
  });

  describe('edge cases', () => {
    it('should return empty set for empty content', () => {
      const result = parsePyprojectToml('');
      expect(result.size).toBe(0);
    });

    it('should return empty set for content without project section', () => {
      const content = `
[build-system]
requires = ["hatchling"]
`;
      const result = parsePyprojectToml(content);
      expect(result.size).toBe(0);
    });

    it('should not match name outside [project] section', () => {
      const content = `
[other-section]
name = "wrong-package"

[project]
version = "1.0.0"
`;
      const result = parsePyprojectToml(content);
      expect(result.has('wrong-package')).toBe(false);
    });
  });
});

describe('parseSetupPy', () => {
  describe('name parsing', () => {
    it('should parse name with double quotes', () => {
      const content = `
from setuptools import setup

setup(
    name="my-package",
    version="1.0.0",
)
`;
      const result = parseSetupPy(content);
      expect(result.has('my-package')).toBe(true);
      expect(result.has('my_package')).toBe(true);
    });

    it('should parse name with single quotes', () => {
      const content = `
setup(
    name='my-package',
)
`;
      const result = parseSetupPy(content);
      expect(result.has('my-package')).toBe(true);
    });

    it('should handle name without hyphens', () => {
      const content = `
setup(name="mypackage")
`;
      const result = parseSetupPy(content);
      expect(result.has('mypackage')).toBe(true);
    });

    it('should ignore a commented-out name before the active setup name', () => {
      const content = `
# name = "old"
setup(name="new")
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(['new']);
    });
  });

  describe('packages array parsing', () => {
    it('should parse packages array inline', () => {
      const content = `
setup(
    packages=["pkg1", "pkg2", "pkg3"],
)
`;
      const result = parseSetupPy(content);
      expect(result.has('pkg1')).toBe(true);
      expect(result.has('pkg2')).toBe(true);
      expect(result.has('pkg3')).toBe(true);
    });

    it('should parse packages array multiline', () => {
      const content = `
setup(
    packages=[
        "pkg1",
        "pkg2",
    ],
)
`;
      const result = parseSetupPy(content);
      expect(result.has('pkg1')).toBe(true);
      expect(result.has('pkg2')).toBe(true);
    });

    it('should parse packages with single quotes', () => {
      const content = `
packages=['pkg1', 'pkg2']
`;
      const result = parseSetupPy(content);
      expect(result.has('pkg1')).toBe(true);
      expect(result.has('pkg2')).toBe(true);
    });

    it('should map flat dotted package names to nested paths', () => {
      const content = `
setup(
    name="flat-setup",
    packages=["flat_ns", "flat_ns.sub"],
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'flat-setup',
          'flat_ns',
          'flat_ns.sub',
          'flat_ns/sub',
          'flat_setup'
        ].sort()
      );
    });

    it('should ignore a commented-out packages list before the active one', () => {
      const content = `
# packages = ["oldpkg"]
setup(name="dist-pkg", packages=["newpkg"])
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['dist-pkg', 'dist_pkg', 'newpkg'].sort()
      );
    });
  });

  describe('src-layout root parsing', () => {
    it('should prefix names under a find_packages where root', () => {
      const content = `
from setuptools import setup, find_packages

setup(
    name="my-package",
    packages=find_packages(where="src"),
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['my-package', 'my_package', 'src/my-package', 'src/my_package'].sort()
      );
    });

    it('should parse find_namespace_packages with single quotes and whitespace', () => {
      const content = `
setup(
    name='my-package',
    packages=find_namespace_packages( where = 'src' ),
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['my-package', 'my_package', 'src/my-package', 'src/my_package'].sort()
      );
    });

    it('should prefix names under a package_dir root', () => {
      const content = `
setup(
    name="my-package",
    package_dir={"": "src"},
    packages=["subpkg"],
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'my-package',
          'my_package',
          'src/my-package',
          'src/my_package',
          'src/subpkg',
          'subpkg'
        ].sort()
      );
    });

    it('should accept a positional where root in find_namespace_packages', () => {
      const content = `
setup(
    name="pos-package",
    packages=find_namespace_packages("src"),
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'pos-package',
          'pos_package',
          'src/pos-package',
          'src/pos_package'
        ].sort()
      );
    });

    it('should find a where root after a tuple argument', () => {
      const content = `
setup(
    name="exc-package",
    packages=find_namespace_packages(exclude=("tests",), where="src"),
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        [
          'exc-package',
          'exc_package',
          'src/exc-package',
          'src/exc_package'
        ].sort()
      );
    });

    it('should ignore a commented-out find_namespace_packages call', () => {
      const content = `
# packages=find_namespace_packages(where="legacy")
setup(
    name="cmt-setup",
    packages=find_namespace_packages(where="src"),
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['cmt-setup', 'cmt_setup', 'src/cmt-setup', 'src/cmt_setup'].sort()
      );
    });

    it('should read the active root after a triple-single docstring with an apostrophe', () => {
      const content = `
'''Setup script. Don't edit manually.'''
from setuptools import setup, find_namespace_packages

setup(
    name="tri-pkg",
    packages=find_namespace_packages(where="src"),
)
# packages=find_namespace_packages(where="legacy")
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/tri-pkg', 'src/tri_pkg', 'tri-pkg', 'tri_pkg'].sort()
      );
    });

    it('should read the active root after a triple-double docstring with an apostrophe', () => {
      const content = `
"""Setup script. Don't edit manually."""
from setuptools import setup, find_namespace_packages

setup(
    name="tri-pkg",
    packages=find_namespace_packages(where="src"),
)
# packages=find_namespace_packages(where="legacy")
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/tri-pkg', 'src/tri_pkg', 'tri-pkg', 'tri_pkg'].sort()
      );
    });

    it('should read the active root after an escaped single-quoted apostrophe', () => {
      const content = `
from setuptools import setup, find_namespace_packages

DESC = 'It\\'s a package'
setup(
    name="esc-pkg",
    packages=find_namespace_packages(where="src"),
)
# packages=find_namespace_packages(where="legacy")
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/esc-pkg', 'src/esc_pkg', 'esc-pkg', 'esc_pkg'].sort()
      );
    });

    it('should read the active root after an escaped double-quoted quote', () => {
      const content = `
from setuptools import setup, find_namespace_packages

DESC = "It\\"s a package"
setup(
    name="dbl-pkg",
    packages=find_namespace_packages(where="src"),
)
# packages=find_namespace_packages(where="legacy")
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/dbl-pkg', 'src/dbl_pkg', 'dbl-pkg', 'dbl_pkg'].sort()
      );
    });

    it('should keep a root after an escaped quote inside a call argument', () => {
      const content = `
setup(
    name="arg-pkg",
    packages=find_namespace_packages(exclude=('Bob\\'s',), where="src"),
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/arg-pkg', 'src/arg_pkg', 'arg-pkg', 'arg_pkg'].sort()
      );
    });

    it('should not take a find_namespace_packages call inside a docstring as a root', () => {
      const content = `
'''Setup notes:
# packages=find_namespace_packages(where="legacy")
'''
from setuptools import setup, find_namespace_packages

setup(
    name="doc-pkg",
    packages=find_namespace_packages(where="src"),
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['src/doc-pkg', 'src/doc_pkg', 'doc-pkg', 'doc_pkg'].sort()
      );
    });

    it('should leave names unchanged without a src-layout root', () => {
      const content = `
setup(
    name="my-package",
    packages=["pkg1"],
)
`;
      const result = parseSetupPy(content);
      expect(Array.from(result).sort()).toEqual(
        ['my-package', 'my_package', 'pkg1'].sort()
      );
    });
  });

  describe('quoted text extraction', () => {
    it('should ignore setup calls inside a module docstring', () => {
      const content = `"""Setup notes:
setup(name="example", packages=["example"])
"""
from setuptools import setup

setup(
    name="realpkg",
    packages=["realpkg"],
)
`;
      expect(Array.from(parseSetupPy(content)).sort()).toEqual(['realpkg']);
    });

    it('should ignore name text inside string constants', () => {
      const content = `DESCRIPTION = 'name = "fake"'
filename = "fake.py"
from setuptools import setup

setup(
    name="real-pkg",
    packages=["real_pkg"],
)
`;
      expect(Array.from(parseSetupPy(content)).sort()).toEqual(
        ['real-pkg', 'real_pkg'].sort()
      );
    });

    it('should ignore where text inside a quoted find_namespace_packages argument', () => {
      const content = `from setuptools import setup, find_namespace_packages

setup(
    name="o6-pkg",
    packages=find_namespace_packages(exclude=("where = 'bad'",), where="src"),
)
`;
      const parsed = parseManifest(content, 'python');
      expect(Array.from(parsed.names).sort()).toEqual(
        ['o6-pkg', 'o6_pkg', 'src/o6-pkg', 'src/o6_pkg'].sort()
      );
      expect(Array.from(parsed.roots)).toEqual(['src']);
    });
  });

  describe('combined parsing', () => {
    it('should parse both name and packages', () => {
      const content = `
from setuptools import setup

setup(
    name="main-package",
    version="1.0.0",
    packages=["subpkg1", "subpkg2"],
)
`;
      const result = parseSetupPy(content);
      expect(result.has('main-package')).toBe(true);
      expect(result.has('main_package')).toBe(true);
      expect(result.has('subpkg1')).toBe(true);
      expect(result.has('subpkg2')).toBe(true);
    });

    it('should handle real-world setup.py', () => {
      const content = `
#!/usr/bin/env python
from setuptools import setup, find_packages

setup(
    name="my-awesome-lib",
    version="2.0.0",
    author="Developer",
    author_email="dev@example.com",
    description="An awesome library",
    packages=find_packages(),
    python_requires=">=3.8",
    install_requires=[
        "numpy>=1.0",
        "pandas>=1.0",
    ],
)
`;
      const result = parseSetupPy(content);
      expect(result.has('my-awesome-lib')).toBe(true);
      expect(result.has('my_awesome_lib')).toBe(true);
    });
  });

  describe('edge cases', () => {
    it('should return empty set for empty content', () => {
      const result = parseSetupPy('');
      expect(result.size).toBe(0);
    });

    it('should return empty set for content with find_packages() only', () => {
      const content = `
setup(
    packages=find_packages(),
)
`;
      const result = parseSetupPy(content);
      // find_packages() is dynamic, not a literal array
      expect(result.size).toBe(0);
    });

    it('should handle whitespace variations', () => {
      const content = `
setup(name  =  "my-pkg",packages  =  ["pkg1"])
`;
      const result = parseSetupPy(content);
      expect(result.has('my-pkg')).toBe(true);
      expect(result.has('pkg1')).toBe(true);
    });
  });
});

describe('malformed manifests - ACC-PYPKG-17', () => {
  it('returns an empty set for a truncated pyproject.toml', () => {
    const content = '[proj';
    expect(() => parsePyprojectToml(content)).not.toThrow();
    expect(parsePyprojectToml(content).size).toBe(0);
  });

  it('returns an empty set for a pyproject.toml cut mid-value', () => {
    const content = '[project]\nname = "half';
    expect(() => parsePyprojectToml(content)).not.toThrow();
    expect(parsePyprojectToml(content).size).toBe(0);
  });

  it('returns an empty set for a truncated setup.py', () => {
    const content = 'setup(\n    name="half';
    expect(() => parseSetupPy(content)).not.toThrow();
    expect(parseSetupPy(content).size).toBe(0);
  });

  it('returns an empty set for binary noise', () => {
    const content = '\u0000\u0001\u0002 not a manifest ÿ';
    expect(() => parsePyprojectToml(content)).not.toThrow();
    expect(() => parseSetupPy(content)).not.toThrow();
    expect(parsePyprojectToml(content).size).toBe(0);
    expect(parseSetupPy(content).size).toBe(0);
  });
});
