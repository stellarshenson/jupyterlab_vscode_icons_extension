import { expect, test } from '@jupyterlab/galata';
import { mkdir, symlink, utimes, writeFile } from 'fs/promises';
import { join } from 'path';

// Python-package detection reads a manifest only when the directory listing
// names it, and passes that overlap on one listing share one fetch
// (DEF-ICONS-69). The name filter does not hide a manifest from the check
// (DEF-ICONS-64).

const diskPath = (path: string) =>
  join(process.env.JUPYTERLAB_GALATA_ROOT_DIR!, path);
const row = (page: any, name: string) =>
  page.locator('.jp-DirListing-item').filter({
    has: page.getByText(name, { exact: true })
  });
const MANIFEST_REQUEST =
  /\/api\/contents\/.*\/(pyproject\.toml|setup\.py)(\?|$)/;

const recordManifestRequests = (page: any): string[] => {
  const seen: string[] = [];
  page.on('request', (request: any) => {
    const match = MANIFEST_REQUEST.exec(request.url());
    if (match) {
      seen.push(match[1]);
    }
  });
  return seen;
};

// Long enough for the manifest round trip and the passes after it
const settle = (page: any) => page.waitForTimeout(500);

const ROWS = '#filebrowser .jp-DirListing-content > .jp-DirListing-item';
const TREE_TOGGLE = '.jp-AdvancedFileBrowser-toggle';

interface IListingRow {
  path: string;
  marked: boolean;
}

// The default file browser's rows paired with the items they render, so two
// folders sharing a basename at different depths stay distinct. The tree
// browser lists rows from several folders.
const listingRows = (page: any): Promise<IListingRow[]> =>
  page.evaluate(async () => {
    const frame = () =>
      new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    for (let attempt = 0; attempt < 60; attempt++) {
      await frame();
      const app = (window as any).jupyterapp;
      const browser = [...app.shell.widgets('left')].find(
        (widget: any) => widget.id === 'filebrowser'
      );
      if (!browser?.listing) {
        continue;
      }
      const rows = Array.from(
        browser.node.querySelectorAll('.jp-DirListing-item')
      ) as HTMLElement[];
      const items = Array.from(browser.listing.sortedItems()) as any[];
      if (
        rows.length !== items.length ||
        rows.some(
          (row, i) =>
            row.querySelector('.jp-DirListing-itemText')?.textContent !==
            items[i].name
        )
      ) {
        continue;
      }
      return rows.map((row, i) => ({
        path: items[i].path as string,
        marked: row.hasAttribute('data-python-package')
      }));
    }
    throw new Error('listing rows do not align with sortedItems()');
  });

// The tree browser replaces core's file browser factory. A run without it
// must fail with the package name rather than skip (ACC-PYPKG-89-PROJECT-ROOT).
const requireTreeBrowser = async (page: any): Promise<void> => {
  const tree = await page.evaluate(() => {
    const app = (window as any).jupyterapp;
    const browser = [...app.shell.widgets('left')].find(
      (widget: any) => widget.id === 'filebrowser'
    );
    return typeof browser?.model?.unfolding === 'boolean';
  });
  if (!tree) {
    throw new Error(
      'jupyterlab_advanced_file_browser_extension is required by the tree-browser test but is not installed'
    );
  }
};

const rowAt = async (page: any, path: string) => {
  let index = -1;
  await expect
    .poll(
      async () => {
        index = (await listingRows(page)).findIndex(row => row.path === path);
        return index;
      },
      { message: `row ${path}`, timeout: 15000 }
    )
    .toBeGreaterThanOrEqual(0);
  return page.locator(ROWS).nth(index);
};

const unfold = async (page: any, path: string): Promise<void> => {
  const toggle = (await rowAt(page, path)).locator(TREE_TOGGLE);
  await expect(
    toggle,
    'jupyterlab_advanced_file_browser_extension must be installed with folder unfolding on'
  ).toBeVisible();
  await toggle.click();
};

const setUnfolding = async (page: any, unfolding: boolean): Promise<void> => {
  await page.evaluate(async (value: boolean) => {
    const app = (window as any).jupyterapp;
    const browser = [...app.shell.widgets('left')].find(
      (widget: any) => widget.id === 'filebrowser'
    );
    browser.model.unfolding = value;
    await browser.model.refresh();
  }, unfolding);
};

const markedPaths = async (page: any): Promise<string[]> =>
  (await listingRows(page))
    .filter(row => row.marked)
    .map(row => row.path)
    .sort();

interface IRowGlyph {
  python: boolean;
  src: boolean;
  background: string;
  svg: string;
  svgDisplay: string;
}

// Read the row's folder attributes and decode the glyph its ::before paints, so
// a test can tell the Python package artwork from a plain or src folder glyph.
const rowGlyph = async (page: any, path: string): Promise<IRowGlyph> => {
  const locator = await rowAt(page, path);
  return locator.evaluate((item: Element) => {
    const host = item.querySelector(
      '.jp-DirListing-itemIcon'
    ) as HTMLElement | null;
    const background = host
      ? getComputedStyle(host, '::before').backgroundImage
      : '';
    const payload = background.match(/base64,([^")]+)/);
    const svg = host?.querySelector('svg');
    return {
      python: item.hasAttribute('data-python-package'),
      src: item.hasAttribute('data-src-folder'),
      background,
      svg: payload ? atob(payload[1]) : '',
      svgDisplay: svg ? getComputedStyle(svg).display : 'none'
    };
  });
};

const hasPythonGlyph = (glyph: IRowGlyph): boolean =>
  glyph.background !== 'none' &&
  glyph.svg.includes('fill="#58af7b"') &&
  glyph.svg.includes('url(#ppa)');

test('a folder without a manifest sends no manifest request', async ({
  page,
  tmpPath
}) => {
  await mkdir(diskPath(`${tmpPath}/plain`));
  await writeFile(diskPath(`${tmpPath}/plain/note.txt`), 'x');
  const seen = recordManifestRequests(page);
  await page.filebrowser.openDirectory(`${tmpPath}/plain`);
  await expect(row(page, 'note.txt')).toBeVisible();
  await settle(page);
  await page.filebrowser.refresh();
  await settle(page);
  await page.filebrowser.refresh();
  await settle(page);
  expect(seen).toEqual([]);
});

test('a name filter hiding pyproject.toml keeps the package glyph', async ({
  page,
  tmpPath
}) => {
  await mkdir(diskPath(`${tmpPath}/filteredpkg`));
  await writeFile(
    diskPath(`${tmpPath}/pyproject.toml`),
    '[project]\nname = "filteredpkg"\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await page.evaluate(async () => {
    const app = (window as any).jupyterapp;
    const browser = [...app.shell.widgets('left')].find(
      (widget: any) => widget.id === 'filebrowser'
    );
    browser.model.setFilter((item: any) =>
      item.name === 'pyproject.toml' ? null : {}
    );
    await browser.model.refresh();
  });
  await expect(row(page, 'pyproject.toml')).toHaveCount(0);
  await expect(row(page, 'filteredpkg')).toHaveAttribute(
    'data-python-package',
    'true'
  );
});

test('a burst of listing changes sends one request per listed manifest', async ({
  page,
  tmpPath
}) => {
  await mkdir(diskPath(`${tmpPath}/oldpkg`));
  await mkdir(diskPath(`${tmpPath}/newpkg`));
  await writeFile(
    diskPath(`${tmpPath}/pyproject.toml`),
    '[project]\nname = "oldpkg"\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await expect(row(page, 'oldpkg')).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await settle(page);
  // A slow manifest response keeps the first fetch in flight while the other
  // passes over the same listing start: one refresh emits `refreshed` three
  // times, and the observer schedules a pass of its own.
  await page.route(MANIFEST_REQUEST, async (route: any) => {
    await new Promise(resolve => setTimeout(resolve, 400));
    await route.continue();
  });
  const seen = recordManifestRequests(page);
  for (const name of ['a.txt', 'b.txt', 'c.txt']) {
    await writeFile(diskPath(`${tmpPath}/${name}`), 'x');
  }
  await writeFile(
    diskPath(`${tmpPath}/pyproject.toml`),
    '[project]\nname = "newpkg"\n'
  );
  await page.filebrowser.refresh();
  await expect(row(page, 'newpkg')).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await settle(page);
  expect(seen).toEqual(['pyproject.toml']);
  await expect(row(page, 'oldpkg')).not.toHaveAttribute('data-python-package');
});

test('a refresh that finds the manifest unchanged sends no request', async ({
  page,
  tmpPath
}) => {
  await mkdir(diskPath(`${tmpPath}/steadypkg`));
  await writeFile(
    diskPath(`${tmpPath}/pyproject.toml`),
    '[project]\nname = "steadypkg"\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await expect(row(page, 'steadypkg')).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await settle(page);
  const seen = recordManifestRequests(page);
  await writeFile(diskPath(`${tmpPath}/note.txt`), 'x');
  await page.filebrowser.refresh();
  await expect(row(page, 'note.txt')).toBeVisible();
  await settle(page);
  await page.filebrowser.refresh();
  await settle(page);
  expect(seen).toEqual([]);
  await expect(row(page, 'steadypkg')).toHaveAttribute(
    'data-python-package',
    'true'
  );
});

test('a folder holding its own pyproject.toml keeps the plain folder icon when unfolded', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/proj/inner`), { recursive: true });
  await writeFile(diskPath(`${tmpPath}/proj/note.txt`), 'x');
  await writeFile(
    diskPath(`${tmpPath}/proj/pyproject.toml`),
    '[project]\nname = "proj"\n[tool.setuptools]\npackages = ["inner"]\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await expect(await rowAt(page, `${tmpPath}/proj`)).not.toHaveAttribute(
    'data-python-package'
  );
  await unfold(page, `${tmpPath}/proj`);
  // inner declared beside proj proves the manifest was read once unfolded
  await expect(await rowAt(page, `${tmpPath}/proj/inner`)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, `${tmpPath}/proj`)).not.toHaveAttribute(
    'data-python-package'
  );
});

test('a package folder declared by the manifest in its parent keeps the package icon in the tree', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/parent/pkg`), { recursive: true });
  await mkdir(diskPath(`${tmpPath}/parent/nested/deep/subpkg`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/parent/pyproject.toml`),
    '[project]\nname = "pkg"\n'
  );
  await writeFile(
    diskPath(`${tmpPath}/parent/nested/deep/pyproject.toml`),
    '[project]\nname = "subpkg"\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/parent`);
  await expect(await rowAt(page, `${tmpPath}/parent/pkg`)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await unfold(page, `${tmpPath}/parent/nested`);
  await unfold(page, `${tmpPath}/parent/nested/deep`);
  await expect(
    await rowAt(page, `${tmpPath}/parent/nested/deep/subpkg`)
  ).toHaveAttribute('data-python-package', 'true');
  await expect(await rowAt(page, `${tmpPath}/parent`)).not.toHaveAttribute(
    'data-python-package'
  );
});

test('two folders sharing a basename at different depths only mark the declared path', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/dup/pkg`), { recursive: true });
  await mkdir(diskPath(`${tmpPath}/dup/holder/pkg`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/dup/holder/pyproject.toml`),
    '[project]\nname = "pkg"\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/dup`);
  await unfold(page, `${tmpPath}/dup/holder`);
  await expect(await rowAt(page, `${tmpPath}/dup/holder/pkg`)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  const paths = (await listingRows(page)).map(row => row.path);
  expect(paths).toContain(`${tmpPath}/dup/pkg`);
  expect(paths).toContain(`${tmpPath}/dup/holder/pkg`);
  await expect
    .poll(() => markedPaths(page))
    .toEqual([`${tmpPath}/dup/holder/pkg`]);
});

test('a folder row takes no symlink badge from a same-named symlink inside it', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/same/target`), { recursive: true });
  await symlink('target', diskPath(`${tmpPath}/same/same`), 'dir');
  await setUnfolding(page, false);
  await page.filebrowser.openDirectory(tmpPath);
  // Folded: the folder row is not a link and no child is rendered.
  let folder = await rowAt(page, `${tmpPath}/same`);
  await expect(folder.locator('.vscode-symlink-badge')).toHaveCount(0);
  await expect(folder).not.toHaveAttribute('data-vscode-symlink');
  await setUnfolding(page, true);
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/same`);
  // The symlink child keeps its badge; the folder row beside it takes none
  // (DEF-LINK-116).
  const link = await rowAt(page, `${tmpPath}/same/same`);
  await expect(link.locator('.vscode-symlink-badge')).toHaveCount(1);
  folder = await rowAt(page, `${tmpPath}/same`);
  await expect(folder.locator('.vscode-symlink-badge')).toHaveCount(0);
  await expect(folder).not.toHaveAttribute('data-vscode-symlink');
  // The flat listing badges the folder no more than the tree does.
  await setUnfolding(page, false);
  folder = await rowAt(page, `${tmpPath}/same`);
  await expect(folder.locator('.vscode-symlink-badge')).toHaveCount(0);
  await expect(folder).not.toHaveAttribute('data-vscode-symlink');
});

test('a dot or dotdot package entry does not mark the project folder or its parent', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/dotproj/inner`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/dotproj/pyproject.toml`),
    '[project]\nname = "."\n[tool.setuptools]\npackages = [".", "inner"]\n'
  );
  await mkdir(diskPath(`${tmpPath}/outer/escape/inner`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/outer/escape/pyproject.toml`),
    '[tool.setuptools]\npackages = [".", "..", "inner"]\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/dotproj`);
  await expect(await rowAt(page, `${tmpPath}/dotproj/inner`)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, `${tmpPath}/dotproj`)).not.toHaveAttribute(
    'data-python-package'
  );
  await unfold(page, `${tmpPath}/outer`);
  await unfold(page, `${tmpPath}/outer/escape`);
  await expect(
    await rowAt(page, `${tmpPath}/outer/escape/inner`)
  ).toHaveAttribute('data-python-package', 'true');
  await expect(await rowAt(page, `${tmpPath}/outer`)).not.toHaveAttribute(
    'data-python-package'
  );
  await expect(
    await rowAt(page, `${tmpPath}/outer/escape`)
  ).not.toHaveAttribute('data-python-package');
});

test('two sibling manifests with equal stamp and size mark their own package folders', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/cache/a/pkg`), { recursive: true });
  await mkdir(diskPath(`${tmpPath}/cache/b/pkg`), { recursive: true });
  const manifestA = diskPath(`${tmpPath}/cache/a/pyproject.toml`);
  const manifestB = diskPath(`${tmpPath}/cache/b/pyproject.toml`);
  await writeFile(manifestA, '[project]\nname = "pkg"\n');
  await writeFile(manifestB, '[project]\nname = "pkg"\n');
  const stamp = new Date('2026-01-02T03:04:05Z');
  await utimes(manifestA, stamp, stamp);
  await utimes(manifestB, stamp, stamp);
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/cache`);
  await unfold(page, `${tmpPath}/cache/a`);
  await expect(await rowAt(page, `${tmpPath}/cache/a/pkg`)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await unfold(page, `${tmpPath}/cache/a`);
  await expect
    .poll(async () =>
      (await listingRows(page)).some(
        row => row.path === `${tmpPath}/cache/a/pkg`
      )
    )
    .toBe(false);
  await unfold(page, `${tmpPath}/cache/b`);
  await expect(await rowAt(page, `${tmpPath}/cache/b/pkg`)).toHaveAttribute(
    'data-python-package',
    'true'
  );
});

test('a src-layout package folder declared by pyproject.toml gets the Python package icon', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/srcproj/src/my_project`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/srcproj/pyproject.toml`),
    '[project]\nname = "my-project"\n[tool.setuptools.packages.find]\nwhere = ["src"]\n'
  );
  await writeFile(
    diskPath(`${tmpPath}/srcproj/src/my_project/__init__.py`),
    ''
  );
  await page.filebrowser.openDirectory(tmpPath);
  await expect(await rowAt(page, `${tmpPath}/srcproj`)).not.toHaveAttribute(
    'data-python-package'
  );
  await unfold(page, `${tmpPath}/srcproj`);
  await unfold(page, `${tmpPath}/srcproj/src`);
  const pkgPath = `${tmpPath}/srcproj/src/my_project`;
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  const projectGlyph = await rowGlyph(page, `${tmpPath}/srcproj`);
  expect(projectGlyph.python).toBe(false);
  expect(projectGlyph.svg).not.toContain('#58af7b');
  const srcGlyph = await rowGlyph(page, `${tmpPath}/srcproj/src`);
  expect(srcGlyph.src).toBe(true);
  expect(srcGlyph.python).toBe(false);
  expect(srcGlyph.svg).toContain('#2979b8');
  expect(hasPythonGlyph(await rowGlyph(page, pkgPath))).toBe(true);
});

test('a folder holding only __init__.py is marked flat and unfolded in the tree', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/modpkg`), { recursive: true });
  await writeFile(diskPath(`${tmpPath}/modpkg/__init__.py`), '');
  const setUnfolding = (unfolding: boolean) =>
    page.evaluate(async (value: boolean) => {
      const app = (window as any).jupyterapp;
      const browser = [...app.shell.widgets('left')].find(
        (widget: any) => widget.id === 'filebrowser'
      );
      browser.model.unfolding = value;
      await browser.model.refresh();
    }, unfolding);
  await setUnfolding(false);
  await page.filebrowser.openDirectory(tmpPath);
  const modPath = `${tmpPath}/modpkg`;
  await expect(await rowAt(page, modPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, modPath))).toBe(true);
  await setUnfolding(true);
  await page.filebrowser.openDirectory(tmpPath);
  await expect(await rowAt(page, modPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await unfold(page, modPath);
  await rowAt(page, `${modPath}/__init__.py`);
  await expect(await rowAt(page, modPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, modPath))).toBe(true);
});

test('a module folder is marked while the ancestor probe is still pending', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/modtime/modpkg`), { recursive: true });
  await writeFile(diskPath(`${tmpPath}/modtime/modpkg/__init__.py`), '');
  let release = (): void => undefined;
  const held = new Promise<void>(resolve => (release = resolve));
  let probes = 0;
  await page.route(MANIFEST_REQUEST, async (route: any) => {
    probes++;
    await held;
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Not Found', reason: null })
    });
  });
  try {
    await setUnfolding(page, false);
    await page.filebrowser.openDirectory(`${tmpPath}/modtime`);
    await expect.poll(() => probes).toBeGreaterThan(0);
    const modPath = `${tmpPath}/modtime/modpkg`;
    await expect(await rowAt(page, modPath)).toHaveAttribute(
      'data-python-package',
      'true',
      { timeout: 2000 }
    );
    expect(hasPythonGlyph(await rowGlyph(page, modPath))).toBe(true);
  } finally {
    release();
    await settle(page);
  }
});

test('a folder holding its own manifest and __init__.py stays plain unless a parent declares it', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/hybrid/inner`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/hybrid/pyproject.toml`),
    '[project]\nname = "hybrid"\n'
  );
  await writeFile(diskPath(`${tmpPath}/hybrid/__init__.py`), '');
  await writeFile(diskPath(`${tmpPath}/hybrid/inner/__init__.py`), '');
  await mkdir(diskPath(`${tmpPath}/declaring/child`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/declaring/pyproject.toml`),
    '[tool.setuptools]\npackages = ["child"]\n'
  );
  await writeFile(
    diskPath(`${tmpPath}/declaring/child/pyproject.toml`),
    '[project]\nname = "child"\n'
  );
  await writeFile(diskPath(`${tmpPath}/declaring/child/__init__.py`), '');
  await page.filebrowser.openDirectory(tmpPath);
  const hybridPath = `${tmpPath}/hybrid`;
  await expect(await rowAt(page, hybridPath)).not.toHaveAttribute(
    'data-python-package'
  );
  await unfold(page, hybridPath);
  const innerPath = `${hybridPath}/inner`;
  await expect(await rowAt(page, innerPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, hybridPath)).not.toHaveAttribute(
    'data-python-package'
  );
  expect(hasPythonGlyph(await rowGlyph(page, innerPath))).toBe(true);
  expect((await rowGlyph(page, hybridPath)).python).toBe(false);
  await unfold(page, `${tmpPath}/declaring`);
  const childPath = `${tmpPath}/declaring/child`;
  await expect(await rowAt(page, childPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, childPath))).toBe(true);
});

test('a namespace src-layout package declared by where marks the folder without __init__.py', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/nsproj/src/ns_pkg`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/nsproj/pyproject.toml`),
    '[project]\nname = "ns-pkg"\n[tool.setuptools.packages.find]\nwhere = ["src"]\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/nsproj`);
  await unfold(page, `${tmpPath}/nsproj/src`);
  const pkgPath = `${tmpPath}/nsproj/src/ns_pkg`;
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, `${tmpPath}/nsproj`)).not.toHaveAttribute(
    'data-python-package'
  );
  await expect(await rowAt(page, `${tmpPath}/nsproj/src`)).toHaveAttribute(
    'data-src-folder',
    'true'
  );
  await expect(await rowAt(page, `${tmpPath}/nsproj/src`)).not.toHaveAttribute(
    'data-python-package'
  );
  expect(hasPythonGlyph(await rowGlyph(page, pkgPath))).toBe(true);
});

test('setup.py src-layout roots mark their package folders', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/setupproj/src/my_setup`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/setupproj/setup.py`),
    'from setuptools import setup, find_namespace_packages\n\nsetup(\n    name="my-setup",\n    packages=find_namespace_packages(where="src"),\n)\n'
  );
  await mkdir(diskPath(`${tmpPath}/setupdir/src/my_dir_pkg`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/setupdir/setup.py`),
    'from setuptools import setup\n\nsetup(\n    name="my-dir-pkg",\n    packages=["my_dir_pkg"],\n    package_dir={"": "src"},\n)\n'
  );
  await mkdir(diskPath(`${tmpPath}/setuppos/src/pos_ns`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/setuppos/setup.py`),
    'from setuptools import setup, find_namespace_packages\n\nsetup(\n    name="pos-ns",\n    packages=find_namespace_packages("src"),\n)\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/setupproj`);
  await unfold(page, `${tmpPath}/setupproj/src`);
  const wherePkg = `${tmpPath}/setupproj/src/my_setup`;
  await expect(await rowAt(page, wherePkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, `${tmpPath}/setupproj`)).not.toHaveAttribute(
    'data-python-package'
  );
  expect(hasPythonGlyph(await rowGlyph(page, wherePkg))).toBe(true);
  await unfold(page, `${tmpPath}/setupdir`);
  await unfold(page, `${tmpPath}/setupdir/src`);
  const dirPkg = `${tmpPath}/setupdir/src/my_dir_pkg`;
  await expect(await rowAt(page, dirPkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, `${tmpPath}/setupdir`)).not.toHaveAttribute(
    'data-python-package'
  );
  expect(hasPythonGlyph(await rowGlyph(page, dirPkg))).toBe(true);
  await unfold(page, `${tmpPath}/setuppos`);
  await unfold(page, `${tmpPath}/setuppos/src`);
  const posPkg = `${tmpPath}/setuppos/src/pos_ns`;
  await expect(await rowAt(page, posPkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, posPkg))).toBe(true);
});

test('dotted package names under a src-layout root mark their nested folders', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/dottedproj/src/dotted_pkg/sub`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/dottedproj/pyproject.toml`),
    '[project]\nname = "dottedproj"\n[tool.setuptools]\npackages = ["dotted_pkg", "dotted_pkg.sub"]\n[tool.setuptools.package-dir]\n"" = "src"\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/dottedproj`);
  await unfold(page, `${tmpPath}/dottedproj/src`);
  await unfold(page, `${tmpPath}/dottedproj/src/dotted_pkg`);
  const pkgPath = `${tmpPath}/dottedproj/src/dotted_pkg`;
  const subPath = `${pkgPath}/sub`;
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, pkgPath))).toBe(true);
  await expect(await rowAt(page, subPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, subPath))).toBe(true);
});

test('an ancestor manifest marks a namespace package inside src flat and in the tree', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/nsproj/src/ns_pkg`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/nsproj/pyproject.toml`),
    '[project]\nname = "ns-pkg"\n[tool.setuptools.packages.find]\nwhere = ["src"]\n'
  );
  await mkdir(diskPath(`${tmpPath}/setupns/src/setup_ns`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/setupns/setup.py`),
    'from setuptools import setup, find_namespace_packages\n\nsetup(\n    name="setup-ns",\n    packages=find_namespace_packages(where="src"),\n)\n'
  );
  const nsPkg = `${tmpPath}/nsproj/src/ns_pkg`;
  const setupPkg = `${tmpPath}/setupns/src/setup_ns`;
  await setUnfolding(page, false);
  await page.filebrowser.openDirectory(`${tmpPath}/nsproj/src`);
  await expect(await rowAt(page, nsPkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, nsPkg))).toBe(true);
  await page.filebrowser.openDirectory(`${tmpPath}/setupns/src`);
  await expect(await rowAt(page, setupPkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, setupPkg))).toBe(true);
  await setUnfolding(page, true);
  await page.filebrowser.openDirectory(`${tmpPath}/nsproj/src`);
  await expect(await rowAt(page, nsPkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, nsPkg))).toBe(true);
  await page.filebrowser.openDirectory(`${tmpPath}/setupns/src`);
  await expect(await rowAt(page, setupPkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, setupPkg))).toBe(true);
});

test('flat dotted package names mark their nested folders without a src root', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/flatproj/flat_ns/sub`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/flatproj/pyproject.toml`),
    '[project]\nname = "flat-proj"\n[tool.setuptools]\npackages = ["flat_ns", "flat_ns.sub"]\n'
  );
  await mkdir(diskPath(`${tmpPath}/flatsetup/flat_ns/sub`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/flatsetup/setup.py`),
    'from setuptools import setup\n\nsetup(\n    name="flat-setup",\n    packages=["flat_ns", "flat_ns.sub"],\n)\n'
  );
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/flatproj`);
  await unfold(page, `${tmpPath}/flatproj/flat_ns`);
  const subPath = `${tmpPath}/flatproj/flat_ns/sub`;
  await expect(await rowAt(page, subPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, subPath))).toBe(true);
  await unfold(page, `${tmpPath}/flatsetup`);
  await unfold(page, `${tmpPath}/flatsetup/flat_ns`);
  const setupSub = `${tmpPath}/flatsetup/flat_ns/sub`;
  await expect(await rowAt(page, setupSub)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, setupSub))).toBe(true);
});

test('shallow discovery marks direct child folders of a declared src root', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  await mkdir(diskPath(`${tmpPath}/incproj/src/my_ns/grandchild`), {
    recursive: true
  });
  await mkdir(diskPath(`${tmpPath}/incproj/src/.hidden_ns`), {
    recursive: true
  });
  await mkdir(diskPath(`${tmpPath}/incproj/src/dashed-ns`), {
    recursive: true
  });
  await mkdir(diskPath(`${tmpPath}/incproj/src/tests`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/incproj/pyproject.toml`),
    '[project]\nname = "my-dist"\n[tool.setuptools.packages.find]\nwhere = ["src"]\n'
  );
  await page.evaluate(async () => {
    const commands = (window as any).jupyterapp.commands;
    if (!commands.isToggled('filebrowser:toggle-hidden-files')) {
      await commands.execute('filebrowser:toggle-hidden-files');
    }
  });
  const srcPath = `${tmpPath}/incproj/src`;
  const nsPath = `${srcPath}/my_ns`;
  await setUnfolding(page, false);
  await page.filebrowser.openDirectory(srcPath);
  await expect(await rowAt(page, nsPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, nsPath))).toBe(true);
  for (const name of ['.hidden_ns', 'dashed-ns']) {
    await expect(await rowAt(page, `${srcPath}/${name}`)).not.toHaveAttribute(
      'data-python-package'
    );
  }
  await expect(await rowAt(page, `${srcPath}/tests`)).toHaveAttribute(
    'data-test-folder',
    'true'
  );
  await expect(await rowAt(page, `${srcPath}/tests`)).not.toHaveAttribute(
    'data-python-package'
  );
  await setUnfolding(page, true);
  await page.filebrowser.openDirectory(tmpPath);
  await unfold(page, `${tmpPath}/incproj`);
  await unfold(page, srcPath);
  await expect(await rowAt(page, nsPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, nsPath))).toBe(true);
  for (const name of ['.hidden_ns', 'dashed-ns']) {
    await expect(await rowAt(page, `${srcPath}/${name}`)).not.toHaveAttribute(
      'data-python-package'
    );
  }
  await expect(await rowAt(page, `${srcPath}/tests`)).toHaveAttribute(
    'data-test-folder',
    'true'
  );
  await expect(await rowAt(page, `${srcPath}/tests`)).not.toHaveAttribute(
    'data-python-package'
  );
  await unfold(page, nsPath);
  await expect(await rowAt(page, `${nsPath}/grandchild`)).not.toHaveAttribute(
    'data-python-package'
  );
});

test('a flat-root manifest marks declared names but not ordinary folders or own-manifest children', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  const root = `${tmpPath}/flatroot`;
  await mkdir(diskPath(`${root}/my_pkg`), { recursive: true });
  await writeFile(diskPath(`${root}/my_pkg/__init__.py`), '');
  for (const name of ['docs', 'scripts', 'examples', 'undeclared_ident']) {
    await mkdir(diskPath(`${root}/${name}`), { recursive: true });
  }
  await mkdir(diskPath(`${root}/nested`), { recursive: true });
  await writeFile(
    diskPath(`${root}/nested/pyproject.toml`),
    '[project]\nname = "nested-proj"\n'
  );
  await writeFile(diskPath(`${root}/nested/__init__.py`), '');
  await mkdir(diskPath(`${root}/tests`), { recursive: true });
  await writeFile(
    diskPath(`${root}/pyproject.toml`),
    '[project]\nname = "flat-root"\n' +
      '[tool.setuptools.packages.find]\n' +
      'where = ["."]\n' +
      'include = ["my_pkg*"]\n'
  );
  const check = async (): Promise<void> => {
    const pkgPath = `${root}/my_pkg`;
    await expect(await rowAt(page, pkgPath)).toHaveAttribute(
      'data-python-package',
      'true'
    );
    expect(hasPythonGlyph(await rowGlyph(page, pkgPath))).toBe(true);
    for (const name of [
      'docs',
      'scripts',
      'examples',
      'undeclared_ident',
      'nested'
    ]) {
      await expect(await rowAt(page, `${root}/${name}`)).not.toHaveAttribute(
        'data-python-package'
      );
    }
    const testsPath = `${root}/tests`;
    await expect(await rowAt(page, testsPath)).toHaveAttribute(
      'data-test-folder',
      'true'
    );
    await expect(await rowAt(page, testsPath)).not.toHaveAttribute(
      'data-python-package'
    );
  };
  await setUnfolding(page, false);
  await page.filebrowser.openDirectory(root);
  await check();
  await setUnfolding(page, true);
  await page.filebrowser.openDirectory(root);
  await check();
});

test('shallow discovery under a src root skips own-manifest children and survives unfolding', async ({
  page,
  tmpPath
}) => {
  await requireTreeBrowser(page);
  const src = `${tmpPath}/mono/src`;
  await mkdir(diskPath(`${src}/ns_pkg`), { recursive: true });
  await mkdir(diskPath(`${src}/other_ns`), { recursive: true });
  await mkdir(diskPath(`${src}/subproj/inner`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/mono/pyproject.toml`),
    '[project]\nname = "mono-dist"\n' +
      '[tool.setuptools.packages.find]\n' +
      'where = ["src"]\n'
  );
  await writeFile(
    diskPath(`${src}/subproj/pyproject.toml`),
    '[project]\nname = "subproj-dist"\n'
  );
  await writeFile(diskPath(`${src}/subproj/__init__.py`), '');
  await writeFile(diskPath(`${src}/subproj/inner/__init__.py`), '');
  await setUnfolding(page, true);
  await page.filebrowser.openDirectory(src);
  const nsPath = `${src}/ns_pkg`;
  const otherPath = `${src}/other_ns`;
  const subPath = `${src}/subproj`;
  await expect(await rowAt(page, nsPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, nsPath))).toBe(true);
  await expect(await rowAt(page, otherPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, subPath)).not.toHaveAttribute(
    'data-python-package'
  );
  await unfold(page, subPath);
  const innerPath = `${subPath}/inner`;
  await expect(await rowAt(page, innerPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, nsPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, otherPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, subPath)).not.toHaveAttribute(
    'data-python-package'
  );
  await unfold(page, subPath);
  await expect(await rowAt(page, nsPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, otherPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, subPath)).not.toHaveAttribute(
    'data-python-package'
  );
  await page.filebrowser.refresh();
  await expect(await rowAt(page, nsPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, otherPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await expect(await rowAt(page, subPath)).not.toHaveAttribute(
    'data-python-package'
  );
});

test('repeated passes and a refresh inside src do not repeat ancestor manifest probes', async ({
  page,
  tmpPath
}) => {
  await mkdir(diskPath(`${tmpPath}/nscache/src/cached_ns`), {
    recursive: true
  });
  await writeFile(
    diskPath(`${tmpPath}/nscache/pyproject.toml`),
    '[project]\nname = "ns-cache"\n[tool.setuptools.packages.find]\nwhere = ["src"]\n'
  );
  const seen = recordManifestRequests(page);
  await page.filebrowser.openDirectory(`${tmpPath}/nscache/src`);
  const pkg = `${tmpPath}/nscache/src/cached_ns`;
  await expect(await rowAt(page, pkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await settle(page);
  const initial = seen.slice().sort();
  expect(initial).toContain('pyproject.toml');
  await writeFile(diskPath(`${tmpPath}/nscache/src/note.txt`), 'x');
  await page.filebrowser.refresh();
  await expect(row(page, 'note.txt')).toBeVisible();
  await settle(page);
  await mkdir(diskPath(`${tmpPath}/nscache/src/added_ns`));
  await page.filebrowser.refresh();
  const added = `${tmpPath}/nscache/src/added_ns`;
  await expect(await rowAt(page, added)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await settle(page);
  await page.filebrowser.refresh();
  await settle(page);
  expect(seen.slice().sort()).toEqual(initial);
  await expect(await rowAt(page, pkg)).toHaveAttribute(
    'data-python-package',
    'true'
  );
});

test('a failed ancestor manifest probe is not cached and does not consult higher ancestors', async ({
  page,
  tmpPath
}) => {
  const anc = `${tmpPath}/anc`;
  await mkdir(diskPath(`${anc}/src/ns_pkg`), { recursive: true });
  await writeFile(
    diskPath(`${anc}/pyproject.toml`),
    '[project]\nname = "anc-dist"\n' +
      '[tool.setuptools.packages.find]\n' +
      'where = ["src"]\n'
  );
  const probes: string[] = [];
  const ancestorProbe = /\/anc\/(pyproject\.toml|setup\.py)(\?|$)/;
  let fail = true;
  await page.route(MANIFEST_REQUEST, async (route: any) => {
    const url: string = route.request().url();
    probes.push(url);
    if (fail && ancestorProbe.test(url)) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Server error', reason: null })
      });
      return;
    }
    await route.continue();
  });
  await page.filebrowser.openDirectory(`${anc}/src`);
  const pkgPath = `${anc}/src/ns_pkg`;
  await expect(await rowAt(page, pkgPath)).not.toHaveAttribute(
    'data-python-package'
  );
  await expect.poll(() => probes.length).toBeGreaterThanOrEqual(2);
  await settle(page);
  const firstNames = probes.map(url => url.match(MANIFEST_REQUEST)?.[1]);
  expect(firstNames).toContain('pyproject.toml');
  expect(firstNames).toContain('setup.py');
  expect(probes.every(url => ancestorProbe.test(url))).toBe(true);
  const beforeRetry = probes.length;
  fail = false;
  await page.filebrowser.refresh();
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, pkgPath))).toBe(true);
  const retried = probes
    .slice(beforeRetry)
    .map(url => url.match(MANIFEST_REQUEST)?.[1]);
  expect(retried).toEqual(
    expect.arrayContaining(['pyproject.toml', 'setup.py'])
  );
  await settle(page);
  const afterRetry = probes.length;
  await page.filebrowser.refresh();
  await settle(page);
  expect(probes.length).toBe(afterRetry);
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(probes.every(url => ancestorProbe.test(url))).toBe(true);
});

test('a readable ancestor manifest is kept when its sibling manifest probe fails', async ({
  page,
  tmpPath
}) => {
  const proj = `${tmpPath}/pfproj`;
  await mkdir(diskPath(`${proj}/src/ns_pkg`), { recursive: true });
  await writeFile(
    diskPath(`${proj}/pyproject.toml`),
    '[project]\nname = "pf-dist"\n' +
      '[tool.setuptools.packages.find]\n' +
      'where = ["src"]\n'
  );
  const setupProbe = /\/pfproj\/setup\.py(\?|$)/;
  let setupFailures = 0;
  await page.route(MANIFEST_REQUEST, async (route: any) => {
    if (setupProbe.test(route.request().url())) {
      setupFailures++;
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Forbidden', reason: null })
      });
      return;
    }
    await route.continue();
  });
  await page.filebrowser.openDirectory(`${proj}/src`);
  const pkgPath = `${proj}/src/ns_pkg`;
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, pkgPath))).toBe(true);
  expect(setupFailures).toBeGreaterThan(0);
  await settle(page);
});

test('switching to a folder without an ancestor manifest clears package marks', async ({
  page,
  tmpPath
}) => {
  await mkdir(diskPath(`${tmpPath}/stale/src/pkg`), { recursive: true });
  await writeFile(
    diskPath(`${tmpPath}/stale/pyproject.toml`),
    '[project]\nname = "stale"\n[tool.setuptools.packages.find]\nwhere = ["src"]\n'
  );
  await mkdir(diskPath(`${tmpPath}/leaf/src/pkg`), { recursive: true });
  await page.filebrowser.openDirectory(`${tmpPath}/stale/src`);
  await expect(await rowAt(page, `${tmpPath}/stale/src/pkg`)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  await page.filebrowser.openDirectory(`${tmpPath}/leaf/src`);
  const leafPkg = `${tmpPath}/leaf/src/pkg`;
  await expect(await rowAt(page, leafPkg)).not.toHaveAttribute(
    'data-python-package'
  );
  expect(hasPythonGlyph(await rowGlyph(page, leafPkg))).toBe(false);
  expect(await markedPaths(page)).toEqual([]);
});

test('a root manifest is probed after the contents root was listed empty', async ({
  page,
  tmpPath
}) => {
  await mkdir(diskPath(`${tmpPath}/src/rpkg`), { recursive: true });
  await page.filebrowser.openHomeDirectory();
  await page.filebrowser.refresh();
  await expect(row(page, 'pyproject.toml')).toHaveCount(0);
  await settle(page);

  // The root manifest is served to this page only. No test writes a manifest
  // at the shared contents root, so neither worker's root listing can see it.
  const ROOT_MANIFEST = /\/api\/contents\/(pyproject\.toml|setup\.py)(\?|$)/;
  const manifest =
    '[project]\nname = "root-proj"\n' +
    '[tool.setuptools.packages.find]\n' +
    `where = ["${tmpPath}/src"]\n`;
  const rootSeen: string[] = [];
  page.on('request', (request: any) => {
    const match = ROOT_MANIFEST.exec(request.url());
    if (match) {
      rootSeen.push(match[1]);
    }
  });
  await page.route(ROOT_MANIFEST, async (route: any) => {
    if (!/\/pyproject\.toml(\?|$)/.test(route.request().url())) {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Not Found', reason: null })
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'pyproject.toml',
        path: 'pyproject.toml',
        type: 'file',
        created: '2026-01-01T00:00:00.000Z',
        last_modified: '2026-01-01T00:00:00.000Z',
        mimetype: 'text/plain',
        content: manifest,
        format: 'text',
        size: manifest.length
      })
    });
  });

  const srcPath = `${tmpPath}/src`;
  await page.evaluate(async (path: string) => {
    await (window as any).jupyterapp.commands.execute(
      'filebrowser:go-to-path',
      { path }
    );
  }, srcPath);
  const pkgPath = `${srcPath}/rpkg`;
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
  expect(hasPythonGlyph(await rowGlyph(page, pkgPath))).toBe(true);
  await settle(page);
  expect(rootSeen.slice().sort()).toEqual(['pyproject.toml', 'setup.py']);

  await writeFile(diskPath(`${srcPath}/note.txt`), 'x');
  await page.filebrowser.refresh();
  await expect(row(page, 'note.txt')).toBeVisible();
  await settle(page);
  expect(rootSeen.slice().sort()).toEqual(['pyproject.toml', 'setup.py']);
  await expect(await rowAt(page, pkgPath)).toHaveAttribute(
    'data-python-package',
    'true'
  );
});
