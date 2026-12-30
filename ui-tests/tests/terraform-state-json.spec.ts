import { expect, test } from '@jupyterlab/galata';

/**
 * Terraform state files open as JSON - ACC-SYNTAX-95, ACC-SYNTAX-96,
 * ACC-SYNTAX-97, ACC-OPEN-98 and ACC-OPEN-99.
 *
 * jupyterlab_terraform_file_type_extension, a test requirement, registers the
 * terraform language and claims the state files by pattern.
 */

const STATE = JSON.stringify(
  { version: 4, terraform_version: '1.9.0', serial: 7, outputs: {} },
  null,
  2
);
const FILES: Array<{ name: string; content: string; language: string }> = [
  {
    name: 'main.tf',
    content: 'resource "null_resource" "x" {}\n',
    language: 'terraform'
  },
  { name: 'terraform.tfstate', content: STATE, language: 'json' },
  { name: 'terraform.tfstate.backup', content: STATE, language: 'json' },
  { name: 'terraform.tfstate.1.backup', content: STATE, language: 'json' }
];
// The two names that open in the JSON viewer.
const VIEWED = ['terraform.tfstate', 'terraform.tfstate.backup'];

const preferredFactories = (page: any, name: string): Promise<string[]> =>
  page.evaluate(
    (path: string) =>
      (window as any).jupyterapp.docRegistry
        .preferredWidgetFactories(path)
        .map((factory: any) => factory.name),
    name
  );

for (const { name, content, language } of FILES) {
  test(`${name} is highlighted as ${language} in the editor`, async ({
    page,
    tmpPath
  }) => {
    const path = `${tmpPath}/${name}`;
    await page.contents.uploadContent(content, 'text', path);
    await page.evaluate(
      file =>
        (window as any).jupyterapp.commands.execute('docmanager:open', {
          path: file,
          factory: 'Editor'
        }),
      path
    );
    const editor = page.locator('.jp-FileEditor .cm-content');
    await expect(editor).toHaveAttribute('data-language', language, {
      timeout: 30000
    });
    if (language !== 'json') {
      return;
    }
    // A coloured token is a span whose colour differs from the plain text.
    const colours = await editor.evaluate(node => {
      const colourOf = (text: string) => {
        const token = [...node.querySelectorAll('.cm-line span')].find(
          span => span.textContent === text
        );
        return token ? getComputedStyle(token).color : 'no token';
      };
      return {
        plain: getComputedStyle(node).color,
        property: colourOf('"version"'),
        number: colourOf('4'),
        string: colourOf('"1.9.0"')
      };
    });
    const { plain, ...tokens } = colours;
    for (const colour of Object.values(tokens)) {
      expect(colour, JSON.stringify(colours)).toMatch(/^rgb/);
      expect(colour, JSON.stringify(colours)).not.toBe(plain);
    }
  });
}

for (const name of VIEWED) {
  test(`${name} opens in the viewers of a .json file`, async ({
    page,
    tmpPath
  }) => {
    const expected = await preferredFactories(page, 'data.json');
    expect(expected[0]).toBe('JSON');
    await expect
      .poll(() => preferredFactories(page, name), { timeout: 30000 })
      .toEqual(expected);

    await page.contents.uploadContent(STATE, 'text', `${tmpPath}/${name}`);
    await page.filebrowser.openDirectory(tmpPath);
    await page
      .locator('.jp-DirListing-item', { hasText: name })
      .dblclick({ timeout: 30000 });
    await expect(
      page.locator('.jp-MimeDocument .jp-RenderedJSON')
    ).toContainText('terraform_version', { timeout: 30000 });

    // A default viewer the user sets for json holds for state files too.
    const [json, state] = await page.evaluate(
      files => {
        const { docRegistry } = (window as any).jupyterapp;
        docRegistry.setDefaultWidgetFactory('json', 'Editor');
        return files.map(file =>
          docRegistry
            .preferredWidgetFactories(file)
            .map((factory: any) => factory.name)
        );
      },
      ['data.json', name]
    );
    expect(json[0]).toBe('Editor');
    expect(state).toEqual(json);
  });
}

test('the state file rows keep the Terraform icon without a rim', async ({
  page,
  tmpPath
}) => {
  await page.theme.setDarkTheme();
  for (const name of VIEWED) {
    await page.contents.uploadContent(STATE, 'text', `${tmpPath}/${name}`);
  }
  await page.filebrowser.openDirectory(tmpPath);
  for (const name of VIEWED) {
    const icon = page
      .locator('.jp-DirListing-item', {
        has: page.locator('.jp-DirListing-itemText', {
          hasText: new RegExp(`^${name.replace(/\./g, '\\.')}$`)
        })
      })
      .locator('.jp-DirListing-itemIcon');
    await expect(icon).toHaveAttribute(
      'data-vscode-row-icon',
      'registry:vscode-file-type-terraform',
      { timeout: 30000 }
    );
    await expect(icon).not.toHaveAttribute('data-vscode-row-outline', /.*/);
  }
});
