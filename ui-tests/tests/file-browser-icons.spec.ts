import { expect, test } from '@jupyterlab/galata';

/**
 * File browser icons - ACC-ICONS-1 and ACC-ICONS-3.
 *
 * A row carries the name of the file type that resolved it in `data-file-type`,
 * and the icon element carries that type's icon name in `data-icon`. Both are
 * read here rather than a rendered pixel, so the assertion survives an artwork
 * change and still fails when a mapping is lost.
 */

// Extensions JupyterLab itself does not claim, so this extension's file type is
// the first match. Lab claims python, markdown, json, yaml, csv and the image
// types ahead of any extension, which DEF-ICONS-11 records.
// A dotfile is hidden in the browser by default, so none is used here.
const FIXTURES: Array<[string, string]> = [
  ['sample.js', 'vscode-file-type-js-official'],
  ['sample.ts', 'vscode-file-type-typescript-official'],
  ['sample.vue', 'vscode-file-type-vue'],
  ['sample.java', 'vscode-file-type-java-hexagon'],
  ['sample.cu', 'vscode-file-type-cuda-hexagon'],
  // ACC-ICONS-36: an Arduino sketch takes the C++ type
  ['sketch.ino', 'vscode-file-type-cpp-large']
];

// JupyterLab writes a row's label synchronously but resolves its icon inside
// a requestAnimationFrame callback in the same pass, and the file browser
// reuses row elements. A row found by its label can therefore still carry the
// previous row's glyph, which is what made the .bpmn assertion read
// `ui-components:folder`. Waiting two frames lets that callback run.
const settleIcons = (page: any): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );

const rowFileTypes = async (page: any): Promise<Record<string, string>> =>
  page.evaluate(() => {
    const out: Record<string, string> = {};
    document.querySelectorAll('.jp-DirListing-item').forEach(row => {
      const name = row.querySelector('.jp-DirListing-itemText');
      if (name && name.textContent) {
        out[name.textContent.trim()] =
          row.getAttribute('data-file-type') || '(none)';
      }
    });
    return out;
  });

test.describe('file browser icons', () => {
  // Galata gives each test file its own directory on the server and the file
  // browser opens it; uploading to the server root would land outside the view.
  test.beforeEach(async ({ page, tmpPath }) => {
    for (const [name] of FIXTURES) {
      await page.contents.uploadContent('x', 'text', `${tmpPath}/${name}`);
    }
    await page.contents.uploadContent('x', 'text', `${tmpPath}/sample.qqzz`);
    await page.filebrowser.openDirectory(tmpPath);
    // The listing renders asynchronously after the directory change; reading it
    // before the rows land is what made this suite flake.
    await page.waitForSelector(
      '.jp-DirListing-item[data-file-type="vscode-file-type-js-official"]'
    );
    await settleIcons(page);
  });

  test('a mapped extension resolves to this extension file type', async ({
    page
  }) => {
    const types = await rowFileTypes(page);
    for (const [name, expected] of FIXTURES) {
      expect(types[name], `${name} should resolve to ${expected}`).toBe(
        expected
      );
    }
  });

  test('a mapped extension renders a vscode-icons glyph', async ({ page }) => {
    const icons = await page.evaluate(() => {
      const out: Record<string, string> = {};
      document.querySelectorAll('.jp-DirListing-item').forEach(row => {
        const name = row.querySelector('.jp-DirListing-itemText');
        const svg = row.querySelector('.jp-DirListing-itemIcon svg');
        if (name && name.textContent) {
          out[name.textContent.trim()] = svg
            ? svg.getAttribute('data-icon') || '(no data-icon)'
            : '(no svg)';
        }
      });
      return out;
    });
    expect(icons['sample.js']).toBe('vscode-icons:file-type-js-official');
    expect(icons['sample.ts']).toBe(
      'vscode-icons:file-type-typescript-official'
    );
    // The registry draws these rows itself, so the painter leaves them.
    const painted = await page.evaluate(() =>
      [...document.querySelectorAll('.jp-DirListing-item')]
        .filter(row =>
          /^sample\.(js|ts)$/.test(
            row.querySelector('.jp-DirListing-itemText')?.textContent || ''
          )
        )
        .map(row =>
          row
            .querySelector('.jp-DirListing-itemIcon')
            ?.getAttribute('data-vscode-row-icon')
        )
    );
    expect(painted).toEqual([null, null]);
  });

  // The extension replaces only JupyterLab's generic glyphs. Python is one of
  // JupyterLab's own specific icons, so it is kept - changing icons the project
  // already had is the regression this test exists to catch.
  test('a JupyterLab specific icon is kept, not replaced', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/sample.py`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.jp-DirListing-itemText')].some(
          n => n.textContent!.trim() === 'sample.py'
        ),
      undefined,
      { timeout: 30000 }
    );
    await settleIcons(page);
    const row = await page.evaluate(() => {
      const item = [...document.querySelectorAll('.jp-DirListing-item')].find(
        r => {
          const n = r.querySelector('.jp-DirListing-itemText');
          return !!n && n.textContent!.trim() === 'sample.py';
        }
      );
      const host = item ? item.querySelector('.jp-DirListing-itemIcon') : null;
      const svg = host ? host.querySelector('svg') : null;
      return {
        painted: host ? host.getAttribute('data-vscode-row-icon') : 'no-host',
        icon: svg ? svg.getAttribute('data-icon') : 'no-svg'
      };
    });
    expect(row.icon).toBe('ui-components:python');
    expect(row.painted).toBeNull();
  });

  // A row this extension paints carries the glyph as a background-image on the
  // icon host, so the host must have a box for it to fill. JupyterLab 4.6.4
  // makes the row `display: inline-grid`, which makes the `flex: 0 0 20px` on
  // the host inert - the host is as wide as its in-flow children. The painter's
  // rule therefore hides the inner svg with `visibility: hidden`, keeping it in
  // flow, and this test is the guard: a rule that takes it out of flow, or a
  // JupyterLab layout change, shows up here as a zero box rather than as an
  // icon that quietly stops rendering. On this workstation the host measures
  // 20 x 19.5 either way, because jupyterlab_change_ui_font_size_fix sets the
  // row to `display: flex` - which is why the assertion is on a non-zero box
  // and not on those numbers. `.log` is a mapped extension that no
  // fileTypeConfigs entry claims, so it is painted rather than registered.
  test('a painted row has a box the background can fill', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/trace.log`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.jp-DirListing-itemText')].some(
          n => n.textContent!.trim() === 'trace.log'
        ),
      undefined,
      { timeout: 30000 }
    );
    // The repaint runs from a debounced MutationObserver, so the marker is the
    // signal to wait for. A row that is never painted fails here, and a row
    // painted into a 0x0 box fails on the geometry below.
    await page.waitForFunction(
      () => {
        const label = [
          ...document.querySelectorAll('.jp-DirListing-itemText')
        ].find(n => n.textContent!.trim() === 'trace.log');
        const item = label ? label.closest('.jp-DirListing-item') : null;
        const host = item
          ? item.querySelector('.jp-DirListing-itemIcon')
          : null;
        return !!host && host.hasAttribute('data-vscode-row-icon');
      },
      undefined,
      { timeout: 30000 }
    );
    const row = await page.evaluate(() => {
      const label = [
        ...document.querySelectorAll('.jp-DirListing-itemText')
      ].find(n => n.textContent!.trim() === 'trace.log');
      const item = label ? label.closest('.jp-DirListing-item') : null;
      const host = item
        ? (item.querySelector('.jp-DirListing-itemIcon') as HTMLElement | null)
        : null;
      if (!host) {
        return { painted: 'no-host', width: 0, height: 0, background: 'none' };
      }
      const box = host.getBoundingClientRect();
      return {
        painted: host.getAttribute('data-vscode-row-icon'),
        width: Math.round(box.width),
        height: Math.round(box.height),
        background: getComputedStyle(host).backgroundImage.slice(0, 20)
      };
    });
    expect(row.painted, JSON.stringify(row)).not.toBeNull();
    expect(row.background, JSON.stringify(row)).not.toBe('none');
    expect(row.width, JSON.stringify(row)).toBeGreaterThan(0);
    expect(row.height, JSON.stringify(row)).toBeGreaterThan(0);
  });

  // DEF-COLOUR-77: the log artwork is green (#00bd02), which measures 1.23:1
  // on the dark selection band (#2196f3) and 1.81:1 on the light one
  // (#1976d2), so the glyph disappears while the row is selected. The
  // injected rule swaps in a white variant. Removing that rule makes this
  // test fail: the inline background-image then stays green through the
  // selection.
  test('a selected log row paints the white glyph', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/trace.log`);
    await page.contents.uploadContent('x', 'text', `${tmpPath}/other.txt`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForFunction(
      () => {
        const label = [
          ...document.querySelectorAll('.jp-DirListing-itemText')
        ].find(n => n.textContent!.trim() === 'trace.log');
        const item = label ? label.closest('.jp-DirListing-item') : null;
        const host = item
          ? item.querySelector('.jp-DirListing-itemIcon')
          : null;
        return (
          !!host &&
          host.getAttribute('data-vscode-row-icon') === 'file-type-log'
        );
      },
      undefined,
      { timeout: 30000 }
    );
    await settleIcons(page);

    const readLog = () =>
      page.evaluate(() => {
        const label = [
          ...document.querySelectorAll('.jp-DirListing-itemText')
        ].find(n => n.textContent!.trim() === 'trace.log');
        const item = label ? label.closest('.jp-DirListing-item') : null;
        const host = item
          ? (item.querySelector(
              '.jp-DirListing-itemIcon'
            ) as HTMLElement | null)
          : null;
        return {
          selected: item ? item.classList.contains('jp-mod-selected') : false,
          painted: host ? host.getAttribute('data-vscode-row-icon') : 'no-host',
          background: host ? getComputedStyle(host).backgroundImage : 'none'
        };
      });

    const logRow = page.locator('.jp-DirListing-item').filter({
      has: page.locator('.jp-DirListing-itemText', { hasText: /^trace\.log$/ })
    });
    const otherRow = page.locator('.jp-DirListing-item').filter({
      has: page.locator('.jp-DirListing-itemText', {
        hasText: /^other\.txt$/
      })
    });

    const unselected = await readLog();
    expect(unselected.selected, JSON.stringify(unselected)).toBe(false);
    expect(unselected.painted, JSON.stringify(unselected)).toBe(
      'file-type-log'
    );
    const green = decodeURIComponent(unselected.background);
    expect(green, JSON.stringify(unselected)).toContain('fill="#00bd02"');

    await logRow.click();
    await expect(logRow).toHaveClass(/jp-mod-selected/);
    const selected = await readLog();
    expect(selected.background, JSON.stringify(selected)).not.toBe(
      unselected.background
    );
    const white = decodeURIComponent(selected.background);
    expect(white, JSON.stringify(selected)).toContain('fill="#fff"');
    expect(white, JSON.stringify(selected)).not.toContain('#00bd02');
    expect(selected.painted, JSON.stringify(selected)).toBe('file-type-log');

    await otherRow.click();
    await expect(logRow).not.toHaveClass(/jp-mod-selected/);
    const restored = await readLog();
    const greenAgain = decodeURIComponent(restored.background);
    expect(greenAgain, JSON.stringify(restored)).toContain('fill="#00bd02"');
    expect(restored.painted, JSON.stringify(restored)).toBe('file-type-log');
  });

  test('an unmapped extension keeps JupyterLab own file type', async ({
    page
  }) => {
    const types = await rowFileTypes(page);
    // ACC-ICONS-3: no vscode file type claims it, and the row is still listed.
    expect(types['sample.qqzz']).toBeDefined();
    expect(types['sample.qqzz'].startsWith('vscode-')).toBe(false);
  });
});

test.describe('deliberate deferrals to JupyterLab', () => {
  // CHANGELOG 1.0.25 chose JupyterLab's native markdown icon over the vscode
  // one, and the registration says so with `icon: markdownIcon`. The row
  // override must not quietly reverse that.
  test('a markdown row keeps JupyterLab own icon', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/notes.md`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForSelector('.jp-DirListing-item');
    await settleIcons(page);
    const row = await page.evaluate(() => {
      const item = [...document.querySelectorAll('.jp-DirListing-item')].find(
        r => {
          const n = r.querySelector('.jp-DirListing-itemText');
          return !!n && n.textContent!.trim() === 'notes.md';
        }
      );
      const host = item ? item.querySelector('.jp-DirListing-itemIcon') : null;
      const svg = host ? host.querySelector('svg') : null;
      return {
        found: !!item,
        painted: host ? host.getAttribute('data-vscode-row-icon') : 'no-host',
        icon: svg ? svg.getAttribute('data-icon') : 'no-svg'
      };
    });
    expect(row.found).toBe(true);
    // this extension must not have repainted it
    expect(row.painted).toBeNull();
    expect(row.icon).toBe('ui-components:markdown');
  });
});

test.describe('icon ownership', () => {
  // ACC-ICONS-2: README.md has its own hand-built icon, distinct from the
  // markdown one, and it must not be collapsed into the generic markdown glyph.
  test('README.md keeps its own icon, not the markdown one', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/README.md`);
    await page.contents.uploadContent('x', 'text', `${tmpPath}/CLAUDE.md`);
    await page.contents.uploadContent('x', 'text', `${tmpPath}/plain.md`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForSelector('.jp-DirListing-item');
    const types = await rowFileTypes(page);
    expect(types['README.md']).toBe('vscode-readme');
    // ACC-ICONS-2 names both files: CLAUDE.md has its own registration too,
    // and neither may collapse into the other or into plain markdown.
    expect(types['CLAUDE.md']).toBe('vscode-claude-md');
    expect(types['plain.md']).not.toBe('vscode-readme');
    expect(types['plain.md']).not.toBe('vscode-claude-md');
  });

  // ACC-ICONS-87: three tool dotfiles take their tool's icon. Dotfiles are
  // hidden by default, so the listing shows hidden files first.
  test('npm, ESLint and Stylelint dotfiles take their tool icons', async ({
    page,
    tmpPath
  }) => {
    const expected: Record<string, string> = {
      '.npmignore': 'vscode-file-type-npm',
      '.eslintcache': 'vscode-file-type-eslint',
      '.stylelintcache': 'vscode-file-type-stylelint'
    };
    for (const name of Object.keys(expected)) {
      await page.contents.uploadContent('x', 'text', `${tmpPath}/${name}`);
    }
    await page.evaluate(async () => {
      const commands = (window as any).jupyterapp.commands;
      if (!commands.isToggled('filebrowser:toggle-hidden-files')) {
        await commands.execute('filebrowser:toggle-hidden-files');
      }
    });
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForFunction(
      names =>
        names.every(name =>
          [...document.querySelectorAll('.jp-DirListing-itemText')].some(
            n => n.textContent!.trim() === name
          )
        ),
      Object.keys(expected),
      { timeout: 30000 }
    );
    await settleIcons(page);
    const types = await rowFileTypes(page);
    const actual: Record<string, string> = {};
    for (const name of Object.keys(expected)) {
      actual[name] = types[name];
    }
    expect(actual).toEqual(expected);
  });

  // DEF-ICONS-49: CHANGELOG.md is a markdown file. It takes the markdown
  // mime type and lab's markdown glyph, as RELEASE.md does; only the bare
  // CHANGELOG keeps the text-page glyph.
  test('CHANGELOG.md is markdown, the bare CHANGELOG is text', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/CHANGELOG.md`);
    await page.contents.uploadContent('x', 'text', `${tmpPath}/CHANGELOG`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForSelector(
      '.jp-DirListing-item[data-file-type="vscode-changelog-md"]'
    );
    await settleIcons(page);
    const rows = await page.evaluate(() => {
      const reg = (window as any).jupyterapp.docRegistry;
      const out: Record<string, any> = {};
      document.querySelectorAll('.jp-DirListing-item').forEach(row => {
        const n = row.querySelector('.jp-DirListing-itemText');
        const svg = row.querySelector('.jp-DirListing-itemIcon svg');
        if (n && n.textContent) {
          const name = n.textContent.trim();
          out[name] = {
            fileType: row.getAttribute('data-file-type'),
            icon: svg ? svg.getAttribute('data-icon') : 'no-svg',
            mime: reg.getFileTypesForPath(name)[0].mimeTypes
          };
        }
      });
      return out;
    });
    expect(rows['CHANGELOG.md']).toEqual({
      fileType: 'vscode-changelog-md',
      icon: 'ui-components:markdown',
      mime: ['text/markdown']
    });
    expect(rows['CHANGELOG']).toEqual({
      fileType: 'vscode-changelog',
      icon: 'changelog-icon',
      mime: ['text/plain']
    });
  });

  // ACC-CLASH-70: this extension's icon wins over one another extension
  // registered, so the same file never shows two icons depending on which
  // extensions are installed. The row's file type stays the other extension's,
  // so that extension still opens the file. jupyterlab_zip_extension is a test
  // requirement: it claims .zip with its own icon, and CI installs it.
  test("this extension's icon wins over another extension's", async ({
    page,
    tmpPath
  }) => {
    expect(
      await page.evaluate(() =>
        (window as any).jupyterapp.hasPlugin(
          '@stellarshenson/jupyterlab-zip-extension:plugin'
        )
      ),
      'the test environment must have jupyterlab_zip_extension installed'
    ).toBe(true);
    // The zip extension registers its file type when its lazily loaded chunk
    // runs; a listing taken before that gives the row a generic type.
    await page.waitForFunction(
      () => !!(window as any).jupyterapp.docRegistry.getFileType('zip')
    );
    await page.contents.uploadContent('x', 'text', `${tmpPath}/flow.zip`);
    await page.filebrowser.openDirectory(tmpPath);
    // Wait for this listing, not any listing: the previous directory's rows
    // already satisfy '.jp-DirListing-item'.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.jp-DirListing-itemText')].some(
          n => n.textContent!.trim() === 'flow.zip'
        ),
      undefined,
      { timeout: 30000 }
    );
    await settleIcons(page);
    // Walk up from the label so the icon read belongs to the same row: the
    // listing can hold a stale pane, and picking the first matching item by
    // query returned a folder.
    const row = await page.evaluate(() => {
      const label = [
        ...document.querySelectorAll('.jp-DirListing-itemText')
      ].find(n => n.textContent!.trim() === 'flow.zip');
      const item = label ? label.closest('.jp-DirListing-item') : null;
      const host = item
        ? (item.querySelector('.jp-DirListing-itemIcon') as HTMLElement | null)
        : null;
      const svg = host ? host.querySelector('svg') : null;
      return {
        found: !!item,
        fileType: item ? item.getAttribute('data-file-type') : 'no-item',
        icon: svg ? svg.getAttribute('data-icon') : 'no-svg',
        svgVisibility: svg ? getComputedStyle(svg).visibility : 'no-svg',
        painted: host ? host.getAttribute('data-vscode-row-icon') : 'no-host',
        background: host ? host.style.backgroundImage : 'no-host'
      };
    });
    expect(row.found).toBe(true);
    expect(row.fileType).toBe('zip');
    // The zip extension's svg is still the row's own, hidden under this
    // extension's glyph.
    expect(row.icon).toBe('jupyterlab_zip_extension:zip');
    expect(row.svgVisibility).toBe('hidden');
    expect(row.painted, JSON.stringify(row)).toMatch(/file-type-zip$/);
    expect(row.background).toContain('data:image/svg+xml');
  });

  // DEF-TABS-23-3: the generic text sheet used to be stamped on every name
  // ending .txt, which painted it over requirements.txt - a name this project
  // maps to the python glyph through its own vscode-file-type-python type. The
  // maintainer's answer, verbatim: "python everywhere". The row and the tab are
  // both read, because the two resolve through different paths and it was their
  // disagreement that made the defect visible.
  test('requirements.txt keeps the python glyph, plain .txt does not', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent(
      'x',
      'text',
      `${tmpPath}/requirements.txt`
    );
    await page.contents.uploadContent('x', 'text', `${tmpPath}/notes.txt`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.jp-DirListing-item')].some(r =>
          r.hasAttribute('data-vscode-txt')
        ),
      undefined,
      { timeout: 30000 }
    );
    await settleIcons(page);
    const rows = await page.evaluate(() => {
      const read = (name: string) => {
        const label = [
          ...document.querySelectorAll('.jp-DirListing-itemText')
        ].find(n => n.textContent!.trim() === name);
        const item = label ? label.closest('.jp-DirListing-item') : null;
        const host = item
          ? item.querySelector('.jp-DirListing-itemIcon')
          : null;
        return {
          fileType: item ? item.getAttribute('data-file-type') : 'no-item',
          txtSheet: item ? item.hasAttribute('data-vscode-txt') : 'no-item',
          svgHidden:
            host && host.querySelector('svg')
              ? getComputedStyle(host.querySelector('svg')!).display
              : 'no-svg'
        };
      };
      return {
        req: read('requirements.txt'),
        notes: read('notes.txt')
      };
    });
    // The name this project claims keeps its own type and is not sheeted over.
    expect(rows.req.fileType, JSON.stringify(rows)).toBe(
      'vscode-file-type-python'
    );
    expect(rows.req.txtSheet, JSON.stringify(rows)).toBe(false);
    expect(rows.req.svgHidden, JSON.stringify(rows)).not.toBe('none');
    // A .txt this project does not claim still gets the sheet.
    expect(rows.notes.txtSheet, JSON.stringify(rows)).toBe(true);

    // The tab resolves through the registry, and it was the row that
    // disagreed with it, so both are read.
    await page.filebrowser.open(`${tmpPath}/requirements.txt`);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.lm-TabBar-tabIcon')].some(h =>
          h.hasAttribute('data-vscode-tab-icon')
        ),
      undefined,
      { timeout: 30000 }
    );
    const tab = await page.evaluate(() => {
      const found = [
        ...document.querySelectorAll(
          '.lm-TabBar-tab[data-type="document-title"]'
        )
      ].find(t => {
        const label = t.querySelector('.lm-TabBar-tabLabel');
        return !!label && label.textContent === 'requirements.txt';
      });
      const host = found ? found.querySelector('.lm-TabBar-tabIcon') : null;
      return host ? host.getAttribute('data-vscode-tab-icon') : 'no-host';
    });
    expect(tab).toBe('registry:vscode-file-type-python');
  });

  // The rule above with hand-drawn artwork. jupyterlab_camunda_modeller_
  // extension, a test requirement, registers .bpmn with a rounded-square icon
  // and wins the registry, so the camunda svg is what the row renders - the
  // mark is painted over it through the ::before the data-vscode-bpmn
  // attribute drives. The maintainer's instruction, verbatim: "we use ours".
  test("the bpmn row takes this extension's mark", async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/flow.bpmn`);
    await page.filebrowser.openDirectory(tmpPath);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.jp-DirListing-item')].some(r =>
          r.hasAttribute('data-vscode-bpmn')
        ),
      undefined,
      { timeout: 30000 }
    );
    await settleIcons(page);
    const row = await page.evaluate(() => {
      const label = [
        ...document.querySelectorAll('.jp-DirListing-itemText')
      ].find(n => n.textContent!.trim() === 'flow.bpmn');
      const item = label ? label.closest('.jp-DirListing-item') : null;
      const host = item ? item.querySelector('.jp-DirListing-itemIcon') : null;
      const svg = host ? host.querySelector('svg') : null;
      return {
        marked: item ? item.hasAttribute('data-vscode-bpmn') : false,
        fileType: item ? item.getAttribute('data-file-type') : 'no-item',
        registryIcon: svg ? svg.getAttribute('data-icon') : 'no-svg',
        // The mark itself, and the proof the camunda svg under it is hidden.
        before: host
          ? getComputedStyle(host, '::before').backgroundImage
          : 'no-host',
        svgHidden: svg ? getComputedStyle(svg).display : 'no-svg'
      };
    });
    expect(row.marked, JSON.stringify(row)).toBe(true);
    // A background-image, not `none`: the ::before is carrying the mark.
    expect(row.before.startsWith('url('), JSON.stringify(row)).toBe(true);
    expect(row.svgHidden, JSON.stringify(row)).toBe('none');
    // Camunda owns the registry entry, and its icon is the one overridden.
    expect(row.fileType, JSON.stringify(row)).toBe('bpmn');
    expect(row.registryIcon).toBe('bpmn:icon');
  });

  // ACC-ICONS-80 / DEF-ICONS-99: jupyterlab_makefile_file_type_extension
  // registers a makefile type whose pattern also claims `Makefile`, and the
  // registry's first-pattern-match rule gives that row the foreign icon while
  // `.mk` still resolves to this extension's. Both rows must show the one icon
  // this extension registers - painted over a foreign icon where the registry
  // chose one, registry-rendered where it did not.
  test('Makefile and .mk rows carry the same icon', async ({
    page,
    tmpPath
  }) => {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/Makefile`);
    await page.contents.uploadContent('x', 'text', `${tmpPath}/audio8.mk`);
    await page.filebrowser.openDirectory(tmpPath);
    // The row pass runs from a requestAnimationFrame after the listing
    // mutates; the .mk row ends painted here, or registry-rendered with this
    // extension's icon on a lab without the competing type. Either state is
    // final for this test.
    await page.waitForFunction(
      () => {
        const label = [
          ...document.querySelectorAll('.jp-DirListing-itemText')
        ].find(n => n.textContent!.trim() === 'audio8.mk');
        const item = label ? label.closest('.jp-DirListing-item') : null;
        const host = item
          ? item.querySelector('.jp-DirListing-itemIcon')
          : null;
        const svg = host ? host.querySelector('svg') : null;
        return (
          (host &&
            host.getAttribute('data-vscode-row-icon') ===
              'registry:vscode-makefile') ||
          (svg && svg.getAttribute('data-icon') === 'makefile-icon')
        );
      },
      undefined,
      { timeout: 30000 }
    );
    await settleIcons(page);
    const rows = await page.evaluate(() => {
      const read = (wanted: string) => {
        const label = [
          ...document.querySelectorAll('.jp-DirListing-itemText')
        ].find(n => n.textContent!.trim() === wanted);
        const item = label ? label.closest('.jp-DirListing-item') : null;
        const host = item
          ? (item.querySelector(
              '.jp-DirListing-itemIcon'
            ) as HTMLElement | null)
          : null;
        const svg = host ? host.querySelector('svg') : null;
        return {
          painted: host ? host.getAttribute('data-vscode-row-icon') : 'no-host',
          background: host ? host.style.backgroundImage : 'no-host',
          svgIcon: svg ? svg.getAttribute('data-icon') : 'no-svg',
          svgVisibility: svg ? getComputedStyle(svg).visibility : 'no-svg'
        };
      };
      return { makefile: read('Makefile'), mk: read('audio8.mk') };
    });
    const own = (state: {
      painted: string | null;
      svgIcon: string | null;
    }): boolean =>
      state.painted === 'registry:vscode-makefile' ||
      state.svgIcon === 'makefile-icon';
    expect(own(rows.makefile), JSON.stringify(rows)).toBe(true);
    expect(own(rows.mk), JSON.stringify(rows)).toBe(true);
    expect(rows.mk, JSON.stringify(rows)).toEqual(rows.makefile);
  });
});

// ACC-ICONS-80 / DEF-ICONS-100: the owner adopted the Makefile icon from
// jupyterlab_makefile_file_type_extension, whose tight viewBox is
// 23 11 82 106. This extension's padded 19 7 90 114 copy let the row
// contrast outline's drop-shadow ink fill the 1-2px gear cutouts, which the
// owner saw as gray. The theme is set before the subject rows are uploaded
// and the folder opened, so their first paint measures against the dark
// listing background. The panel background is pinned to the owner's measured
// dark one: JupyterLab Dark's own panel is #212121, where #c2544f clears the
// 3:1 bar and no outline is due; the measured #333840 is 2.63:1, which is the
// background the defect was recorded on.
test('the makefile rows keep the tight box and take no outline', async ({
  page,
  tmpPath
}) => {
  await page.theme.setDarkTheme();
  await page.waitForFunction(
    () => document.body.getAttribute('data-jp-theme-light') === 'false',
    undefined,
    { timeout: 30000 }
  );
  await page.addStyleTag({
    content:
      '.jp-DirListing-content { background-color: rgb(51, 56, 64) !important; }'
  });
  await page.contents.uploadContent('x', 'text', `${tmpPath}/Makefile`);
  await page.contents.uploadContent('x', 'text', `${tmpPath}/audio8.mk`);
  await page.filebrowser.openDirectory(tmpPath);
  await page.waitForFunction(
    () => {
      const painted = (wanted: string): boolean => {
        const label = [
          ...document.querySelectorAll('.jp-DirListing-itemText')
        ].find(n => n.textContent!.trim() === wanted);
        const item = label ? label.closest('.jp-DirListing-item') : null;
        const host = item
          ? item.querySelector('.jp-DirListing-itemIcon')
          : null;
        return (
          host !== null &&
          host.getAttribute('data-vscode-row-icon') ===
            'registry:vscode-makefile'
        );
      };
      return painted('Makefile') && painted('audio8.mk');
    },
    undefined,
    { timeout: 30000 }
  );
  await settleIcons(page);
  const rows = await page.evaluate(() => {
    const read = (wanted: string) => {
      const label = [
        ...document.querySelectorAll('.jp-DirListing-itemText')
      ].find(n => n.textContent!.trim() === wanted);
      const item = label ? label.closest('.jp-DirListing-item') : null;
      const host = item
        ? (item.querySelector('.jp-DirListing-itemIcon') as HTMLElement | null)
        : null;
      return {
        painted: host ? host.getAttribute('data-vscode-row-icon') : 'no-host',
        background: host ? host.style.backgroundImage : 'no-host',
        outline: host ? host.hasAttribute('data-vscode-row-outline') : null
      };
    };
    return { makefile: read('Makefile'), mk: read('audio8.mk') };
  });
  const artwork = decodeURIComponent(rows.makefile.background);
  expect(rows.makefile.painted, JSON.stringify(rows)).toBe(
    'registry:vscode-makefile'
  );
  expect(rows.mk.painted, JSON.stringify(rows)).toBe(
    'registry:vscode-makefile'
  );
  expect(rows.makefile.background, JSON.stringify(rows)).toBe(
    rows.mk.background
  );
  expect(artwork).toContain('viewBox="23 11 82 106"');
  expect(rows.makefile.outline, JSON.stringify(rows)).toBe(false);
  expect(rows.mk.outline, JSON.stringify(rows)).toBe(false);
});

// DEF-COLOUR-113: the terraform file type extension owns these rows, so this
// extension's icon is painted over its own, and #813cf3 is below the 3:1 bar
// on the same pinned dark background. The .jar row is below the bar too and
// keeps its outline, so the exemption is by icon, not by background.
test('the terraform rows take no outline', async ({ page, tmpPath }) => {
  await page.theme.setDarkTheme();
  await page.waitForFunction(
    () => document.body.getAttribute('data-jp-theme-light') === 'false',
    undefined,
    { timeout: 30000 }
  );
  await page.addStyleTag({
    content:
      '.jp-DirListing-content { background-color: rgb(51, 56, 64) !important; }'
  });
  const terraform = ['main.tf', 'terraform.tfstate', '.terraform.lock.hcl'];
  const names = [...terraform, 'sample.jar'];
  for (const name of names) {
    await page.contents.uploadContent('x', 'text', `${tmpPath}/${name}`);
  }
  await page.evaluate(async () => {
    const { commands } = (window as any).jupyterapp;
    if (!commands.isToggled('filebrowser:toggle-hidden-files')) {
      await commands.execute('filebrowser:toggle-hidden-files');
    }
  });
  await page.filebrowser.openDirectory(tmpPath);
  const readRows = () =>
    page.evaluate(
      (wanted: string[]) =>
        wanted.map(name => {
          const label = [
            ...document.querySelectorAll('.jp-DirListing-itemText')
          ].find(n => n.textContent!.trim() === name);
          const host = label
            ?.closest('.jp-DirListing-item')
            ?.querySelector('.jp-DirListing-itemIcon');
          return {
            name,
            painted: host?.getAttribute('data-vscode-row-icon') ?? null,
            outline: host?.hasAttribute('data-vscode-row-outline') ?? null,
            filter: host ? getComputedStyle(host).filter : null
          };
        }),
      names
    );
  await expect
    .poll(async () => (await readRows()).every(row => row.painted), {
      timeout: 30000
    })
    .toBe(true);
  await settleIcons(page);
  const rows = await readRows();
  expect(rows.slice(0, 3)).toEqual(
    terraform.map(name => ({
      name,
      painted: 'registry:vscode-file-type-terraform',
      outline: false,
      filter: 'none'
    }))
  );
  expect(rows[3].outline, JSON.stringify(rows)).toBe(true);
  expect(rows[3].filter, JSON.stringify(rows)).toContain('drop-shadow');
});
