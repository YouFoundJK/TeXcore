import { App, PluginSettingTab, Setting, TextAreaComponent, setIcon } from 'obsidian';
import LatexReferencer from 'main';
import { NUMBER_STYLES, SEARCH_METHODS, LEAF_OPTIONS } from './settings';
import { NoteSuggestModal } from '../ui/custom-notes/modal';
import { setCssProps } from 'utils/obsidian';
import { createDescWithDocs } from './docsLinks';
import { changelogData } from './changelogData';
import { t } from '../i18n/t';
import { SettingsGroupModal } from '../ui/modals/SettingsGroupModal';

type SettingsTabId = 'general' | 'integrations' | 'hotkeys' | 'changelog';

interface TabCategory {
  id: SettingsTabId;
  labelKey: string;
  descKey: string;
}

const TABS: TabCategory[] = [
  {
    id: 'general',
    labelKey: 'settings.tab.general',
    descKey: 'settings.tab.generalDesc'
  },
  {
    id: 'integrations',
    labelKey: 'settings.tab.integrations',
    descKey: 'settings.tab.integrationsDesc'
  },
  {
    id: 'hotkeys',
    labelKey: 'settings.tab.hotkeys',
    descKey: 'settings.tab.hotkeysDesc'
  },
  {
    id: 'changelog',
    labelKey: 'settings.tab.changelog',
    descKey: 'settings.tab.changelogDesc'
  }
];

export class MathSettingTab extends PluginSettingTab {
  private activeTab: SettingsTabId = 'general';
  private searchQuery = '';
  private searchExpanded = false;
  private searchDebounceId: number | null = null;

  constructor(
    app: App,
    public plugin: LatexReferencer
  ) {
    super(app, plugin);
  }

  display() {
    this.render();
  }

  render() {
    const { containerEl } = this;
    containerEl.empty();

    const shellEl = containerEl.createDiv('texcore-settings-shell');

    // Header
    const headerEl = shellEl.createDiv('texcore-settings-header');
    headerEl.createEl('p', {
      text: t('settings.description'),
      cls: 'texcore-settings-header-desc'
    });

    // Tabs & Search row
    const tabsRowEl = shellEl.createDiv('texcore-settings-tabs-row');
    const tabsEl = tabsRowEl.createDiv('texcore-settings-tabs');

    TABS.forEach(tab => {
      const isActive = tab.id === this.activeTab;
      const button = tabsEl.createEl('button', {
        cls: `texcore-settings-tab${isActive ? ' is-active' : ''}`,
        text: t(tab.labelKey)
      });
      button.type = 'button';
      button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      button.addEventListener('click', () => {
        if (this.activeTab === tab.id) return;
        this.activeTab = tab.id;
        this.render();
      });
    });

    // Search wrap
    const searchWrapEl = tabsRowEl.createDiv('texcore-settings-search-wrap');

    const searchButtonEl = searchWrapEl.createEl('button', {
      cls: 'clickable-icon texcore-settings-search-trigger'
    });
    searchButtonEl.type = 'button';
    searchButtonEl.ariaLabel = 'Search settings';
    setIcon(searchButtonEl, 'search');

    const inputWrapEl = searchWrapEl.createDiv('texcore-settings-search-input-wrap');
    setCssProps(inputWrapEl, {
      position: 'relative',
      width: this.searchExpanded || this.searchQuery ? '170px' : '0px',
      overflow: 'hidden',
      transition: 'width 140ms ease'
    });

    const searchInputEl = inputWrapEl.createEl('input', {
      cls: 'texcore-settings-search-input'
    });
    searchInputEl.type = 'text';
    searchInputEl.placeholder = 'Search settings...';
    searchInputEl.value = this.searchQuery;

    const clearButtonEl = inputWrapEl.createEl('button', {
      cls: 'clickable-icon texcore-settings-search-clear'
    });
    clearButtonEl.type = 'button';
    clearButtonEl.ariaLabel = 'Clear search';
    setCssProps(clearButtonEl, {
      position: 'absolute',
      right: '6px',
      top: '50%',
      transform: 'translateY(-50%)',
      display: this.searchQuery ? 'inline-flex' : 'none'
    });
    setIcon(clearButtonEl, 'x');

    const renderSearchResults = () => {
      this.renderSettingsContent(contentEl);
      setCssProps(clearButtonEl, { display: this.searchQuery ? 'inline-flex' : 'none' });
      setCssProps(searchButtonEl, {
        display: this.searchExpanded || !!this.searchQuery ? 'none' : 'inline-flex'
      });
      searchButtonEl.toggleClass('is-active', this.searchExpanded || !!this.searchQuery);
      inputWrapEl.toggleClass('is-active-query', !!this.searchQuery);
    };

    searchButtonEl.addEventListener('click', () => {
      this.searchExpanded = true;
      setCssProps(inputWrapEl, { width: '170px' });
      setCssProps(searchButtonEl, { display: 'none' });
      searchInputEl.focus();
      searchButtonEl.toggleClass('is-active', true);
    });

    searchInputEl.addEventListener('blur', () => {
      if (this.searchQuery) return;
      this.searchExpanded = false;
      setCssProps(inputWrapEl, { width: '0px' });
      setCssProps(searchButtonEl, { display: 'inline-flex' });
      searchButtonEl.toggleClass('is-active', false);
    });

    searchInputEl.addEventListener('input', () => {
      this.searchQuery = searchInputEl.value;
      if (this.searchDebounceId !== null) {
        window.clearTimeout(this.searchDebounceId);
      }
      this.searchDebounceId = window.setTimeout(renderSearchResults, 80);
    });

    clearButtonEl.addEventListener('mousedown', evt => {
      evt.preventDefault();
      this.searchQuery = '';
      searchInputEl.value = '';
      renderSearchResults();
      searchInputEl.focus();
    });

    // Content Panel
    const contentEl = shellEl.createDiv('texcore-settings-content');
    this.renderSettingsContent(contentEl);

    // Footer
    this.renderFooter(shellEl);
  }

  hide(): void {
    if (this.searchDebounceId !== null) {
      window.clearTimeout(this.searchDebounceId);
      this.searchDebounceId = null;
    }
  }

  private renderSettingsContent(containerEl: HTMLElement): void {
    containerEl.empty();
    const query = this.searchQuery.trim();

    if (!query) {
      const activeTab = TABS.find(t => t.id === this.activeTab);
      if (activeTab) {
        const introEl = containerEl.createDiv('texcore-settings-category-intro');
        introEl.createEl('p', { text: t(activeTab.descKey) });
      }
      const panelEl = containerEl.createDiv('texcore-settings-panel');
      this.renderCategoryContent(this.activeTab, panelEl);
      return;
    }

    let hasAnyMatches = false;
    for (const tab of TABS) {
      if (tab.id === 'changelog') continue; // Skip changelog in search filters

      const sectionEl = containerEl.createDiv('texcore-settings-search-section');
      const introEl = sectionEl.createDiv('texcore-settings-category-intro');
      new Setting(introEl).setName(t(tab.labelKey)).setHeading();
      introEl.createEl('p', { text: t(tab.descKey) });

      const panelEl = sectionEl.createDiv('texcore-settings-panel');
      this.renderCategoryContent(tab.id, panelEl);

      const sectionHasMatches = this.applySearchFilter(panelEl, query);
      if (!sectionHasMatches) {
        sectionEl.remove();
      } else {
        hasAnyMatches = true;
      }
    }

    if (!hasAnyMatches) {
      const emptyEl = containerEl.createDiv('texcore-settings-search-empty');
      emptyEl.createEl('p', { text: `No settings match "${query}".` });
    }
  }

  private renderCategoryContent(tabId: SettingsTabId, panelEl: HTMLElement): void {
    switch (tabId) {
      case 'general':
        this.renderGeneral(panelEl);
        break;
      case 'integrations':
        this.renderIntegrations(panelEl);
        break;
      case 'hotkeys':
        this.renderHotkeys(panelEl);
        break;
      case 'changelog':
        this.renderChangelog(panelEl);
        break;
    }
  }

  private renderGeneral(containerEl: HTMLElement): void {
    const isSearching = !!this.searchQuery.trim();

    if (isSearching) {
      this.renderDetailedGeneralSettings(containerEl);
      this.renderDetailedAutocompleteSettings(containerEl);
      return;
    }

    new Setting(containerEl)
      .setName('Equation numbering & referencing')
      .setDesc(
        'Configure automatic numbering prefixes, suffixes, initial counts, styles, and link formatting.'
      )
      .addExtraButton(button => {
        button
          .setIcon('settings')
          .setTooltip('Configure options')
          .onClick(() => {
            new SettingsGroupModal(this.app, 'Equation Numbering & Referencing', bodyEl =>
              this.renderDetailedGeneralSettings(bodyEl)
            ).open();
          });
      });

    new Setting(containerEl)
      .setName('Autocomplete & search')
      .setDesc('Configure triggers, autocompletion options, and rendering behaviors.')
      .addExtraButton(button => {
        button
          .setIcon('settings')
          .setTooltip('Configure options')
          .onClick(() => {
            new SettingsGroupModal(this.app, 'Autocomplete & Search', bodyEl =>
              this.renderDetailedAutocompleteSettings(bodyEl)
            ).open();
          });
      });
  }

  private renderDetailedGeneralSettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('Equation numbering & referencing').setHeading();

    new Setting(containerEl)
      .setName('Number only referenced equations')
      .setDesc(
        createDescWithDocs(
          'If turned on, only equations that are referenced somewhere will be numbered.',
          [{ text: 'Learn more', path: 'features/equations/' }]
        )
      )
      .addToggle(toggle =>
        toggle
          .setValue(this.plugin.settings.numberOnlyReferencedEquations)
          .onChange(async value => {
            this.plugin.settings.numberOnlyReferencedEquations = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName('Equation number prefix').addText(text =>
      text.setValue(this.plugin.settings.eqNumberPrefix).onChange(async value => {
        this.plugin.settings.eqNumberPrefix = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl).setName('Equation number suffix').addText(text =>
      text.setValue(this.plugin.settings.eqNumberSuffix).onChange(async value => {
        this.plugin.settings.eqNumberSuffix = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl).setName('Equation number initial count').addText(text =>
      text.setValue(String(this.plugin.settings.eqNumberInit)).onChange(async value => {
        const num = parseInt(value);
        if (!isNaN(num)) {
          this.plugin.settings.eqNumberInit = num;
          await this.plugin.saveSettings();
        }
      })
    );

    new Setting(containerEl).setName('Equation number style').addDropdown(dropdown => {
      for (const style of NUMBER_STYLES) {
        dropdown.addOption(style, style);
      }
      dropdown.setValue(this.plugin.settings.eqNumberStyle).onChange(async value => {
        this.plugin.settings.eqNumberStyle = value as (typeof NUMBER_STYLES)[number];
        await this.plugin.saveSettings();
      });
    });

    new Setting(containerEl).setName('Reference link prefix').addText(text =>
      text.setValue(this.plugin.settings.eqRefPrefix).onChange(async value => {
        this.plugin.settings.eqRefPrefix = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl).setName('Reference link suffix').addText(text =>
      text.setValue(this.plugin.settings.eqRefSuffix).onChange(async value => {
        this.plugin.settings.eqRefSuffix = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl)
      .setName('Show note title in equation link')
      .setDesc('If turned on, a link to an equation will be like "note title > (1.1)".')
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.noteTitleInEquationLink).onChange(async value => {
          this.plugin.settings.noteTitleInEquationLink = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName('Insert space after equation link')
      .setDesc('Automatically append a space after inserting an equation reference link.')
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.insertSpace).onChange(async value => {
          this.plugin.settings.insertSpace = value;
          await this.plugin.saveSettings();
        })
      );
  }

  private renderDetailedAutocompleteSettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('Autocomplete & search').setHeading();

    new Setting(containerEl)
      .setName('Enable autocompletion')
      .setDesc(
        createDescWithDocs('Enable auto-suggestions for equations and theorems as you type.', [
          { text: 'Learn more', path: 'features/search/' }
        ])
      )
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.enableSuggest).onChange(async value => {
          this.plugin.settings.enableSuggest = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName('Trigger for autocompletion').addText(text =>
      text.setValue(this.plugin.settings.triggerSuggest).onChange(async value => {
        this.plugin.settings.triggerSuggest = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl).setName('Render math in suggestions').addToggle(toggle =>
      toggle.setValue(this.plugin.settings.renderMathInSuggestion).onChange(async value => {
        this.plugin.settings.renderMathInSuggestion = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl)
      .setName('Maximum suggestions')
      .setDesc('Maximum number of equations shown in autocomplete results.')
      .addText(text =>
        text.setValue(String(this.plugin.settings.suggestNumber)).onChange(async value => {
          const num = parseInt(value, 10);
          if (!Number.isNaN(num) && num > 0) {
            this.plugin.settings.suggestNumber = num;
            await this.plugin.saveSettings();
          }
        })
      );

    new Setting(containerEl)
      .setName('Search method')
      .setDesc('Choose between fuzzy matching and simple substring search.')
      .addDropdown(dropdown => {
        for (const method of SEARCH_METHODS) {
          dropdown.addOption(method, method);
        }
        dropdown.setValue(this.plugin.settings.searchMethod).onChange(async value => {
          this.plugin.settings.searchMethod = value as (typeof SEARCH_METHODS)[number];
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName('Modifier key to jump')
      .setDesc('Hold this modifier when confirming a suggestion to jump to the equation.')
      .addDropdown(dropdown => {
        for (const mod of ['Mod', 'Ctrl', 'Meta', 'Shift', 'Alt'] as const) {
          dropdown.addOption(mod, mod);
        }
        dropdown.setValue(this.plugin.settings.modifierToJump).onChange(async value => {
          this.plugin.settings.modifierToJump = value as typeof this.plugin.settings.modifierToJump;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName('Show modifier instructions')
      .setDesc('Display keyboard shortcut hints at the bottom of the suggestion popup.')
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.showModifierInstruction).onChange(async value => {
          this.plugin.settings.showModifierInstruction = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName('Default pane for jumping')
      .setDesc('Choose where to open the target note when jumping from search.')
      .addDropdown(dropdown => {
        for (const opt of LEAF_OPTIONS) {
          dropdown.addOption(opt, opt);
        }
        dropdown.setValue(this.plugin.settings.suggestLeafOption).onChange(async value => {
          this.plugin.settings.suggestLeafOption = value as (typeof LEAF_OPTIONS)[number];
          await this.plugin.saveSettings();
        });
      });
  }

  private renderDetailedZoteroSettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('Zotero cleanup').setHeading();

    new Setting(containerEl)
      .setName('Enable Zotero cleanup')
      .setDesc('Enable the command to remove duplicate Zotero annotations in your active notes.')
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.enableZoteroCleanup).onChange(async value => {
          this.plugin.settings.enableZoteroCleanup = value;
          await this.plugin.saveSettings();
          this.plugin.registerZoteroCommand();
        })
      );

    new Setting(containerEl)
      .setName('Directories to search')
      .setDesc(
        "Comma-separated list of directories to search recursively for Zotero annotations (e.g. 'Zotero,notes/readings')."
      )
      .addTextArea(textArea => {
        textArea.setValue(this.plugin.settings.zoteroCleanDirectories).onChange(async value => {
          this.plugin.settings.zoteroCleanDirectories = value;
          await this.plugin.saveSettings();
        });
        textArea.inputEl.setAttr('rows', 3);
      });
  }

  private renderDetailedPdfSettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('PDF export').setHeading();

    new Setting(containerEl)
      .setName('Add file name as title')
      .setDesc(
        createDescWithDocs('Add the current file name as the heading/title in exported PDFs.', [
          { text: 'Learn more', path: 'features/pdf-export/' }
        ])
      )
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.showTitle).onChange(async value => {
          this.plugin.settings.showTitle = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName('Display headers').addToggle(toggle =>
      toggle.setValue(this.plugin.settings.displayHeader).onChange(async value => {
        this.plugin.settings.displayHeader = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl).setName('Display footer').addToggle(toggle =>
      toggle.setValue(this.plugin.settings.displayFooter).onChange(async value => {
        this.plugin.settings.displayFooter = value;
        await this.plugin.saveSettings();
      })
    );

    new Setting(containerEl)
      .setName('Print background')
      .setDesc('Whether to print background graphics')
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.printBackground).onChange(async value => {
          this.plugin.settings.printBackground = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName('Generate tagged PDF')
      .setDesc(
        'Whether or not to generate a tagged (accessible) PDF. Defaults to false. As this property is experimental, the generated PDF may not adhere fully to PDF/UA and WCAG standards.'
      )
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.generateTaggedPDF).onChange(async value => {
          this.plugin.settings.generateTaggedPDF = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName('Max headings level of the outline').addDropdown(dropdown => {
      dropdown
        .addOptions(
          Object.fromEntries(['1', '2', '3', '4', '5', '6'].map(level => [level, `h${level}`]))
        )
        .setValue(this.plugin.settings.maxLevel)
        .onChange(async (value: string) => {
          this.plugin.settings.maxLevel = value;
          await this.plugin.saveSettings();
        });
    });

    new Setting(containerEl)
      .setName('PDF metadata')
      .setDesc('Add frontMatter(title, author, keywords, subject creator, etc) to PDF metadata')
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.displayMetadata).onChange(async value => {
          this.plugin.settings.displayMetadata = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName('Advanced').setHeading();

    const headerContentAreaSetting = new Setting(containerEl);
    setCssProps(headerContentAreaSetting.settingEl, {
      display: 'grid',
      'grid-template-columns': '1fr'
    });
    headerContentAreaSetting
      .setName('Header template')
      .setDesc(
        'HTML template for the print header. ' +
          'Should be valid HTML markup with following classes used to inject printing values into them: ' +
          'date (formatted print date), title (document title), url (document location), pageNumber (current page number) and totalPages (total pages in the document). For example, <span class="title"></span> would generate span containing the title.'
      );
    const hederContentArea = new TextAreaComponent(headerContentAreaSetting.controlEl);

    setCssProps(hederContentArea.inputEl, {
      'margin-top': '12px',
      width: '100%',
      height: '6vh'
    });
    hederContentArea.setValue(this.plugin.settings.headerTemplate).onChange(async value => {
      this.plugin.settings.headerTemplate = value;
      await this.plugin.saveSettings();
    });

    const footerContentAreaSetting = new Setting(containerEl);
    setCssProps(footerContentAreaSetting.settingEl, {
      display: 'grid',
      'grid-template-columns': '1fr'
    });
    footerContentAreaSetting
      .setName('Footer template')
      .setDesc(
        'HTML template for the print footer. Should use the same format as the headerTemplate.'
      );
    const footerContentArea = new TextAreaComponent(footerContentAreaSetting.controlEl);

    setCssProps(footerContentArea.inputEl, {
      'margin-top': '12px',
      width: '100%',
      height: '6vh'
    });
    footerContentArea.setValue(this.plugin.settings.footerTemplate).onChange(async value => {
      this.plugin.settings.footerTemplate = value;
      await this.plugin.saveSettings();
    });

    new Setting(containerEl)
      .setName('Add timestamp to output file name')
      .setDesc('Add timestamp to output file name')
      .addToggle(cb => {
        cb.setValue(this.plugin.settings.isTimestamp).onChange(async value => {
          this.plugin.settings.isTimestamp = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName('Select the CSS snippet that are not enabled')
      .setDesc('Select the CSS snippet that are not enabled')
      .addToggle(cb => {
        cb.setValue(this.plugin.settings.enabledCss).onChange(async value => {
          this.plugin.settings.enabledCss = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName('Limit the number of concurrent renders')
      .setDesc('Limit the number of concurrent renders')
      .addText(cb => {
        const concurrency = this.plugin.settings?.concurrency;
        cb.setValue(concurrency?.length > 0 ? concurrency : '5').onChange(async value => {
          this.plugin.settings.concurrency = value;
          await this.plugin.saveSettings();
        });
      });
  }

  private renderDetailedTikzSettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('TikZJax rendering').setHeading();

    new Setting(containerEl)
      .setName('Enable TikZ rendering')
      .setDesc(
        'Renders ```tikz code blocks into diagrams using TikZJax (requires an internet connection on first run to fetch WebAssembly resources).'
      )
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.enableTikzjax).onChange(async value => {
          this.plugin.settings.enableTikzjax = value;
          await this.plugin.saveSettings();
          if (value) {
            await this.plugin.initTikzRenderer();
          }
        })
      );

    new Setting(containerEl)
      .setName('Invert dark colors in dark mode')
      .setDesc(
        "Automatically maps hardcoded dark colors (like black) to currentColor so they adapt to Obsidian's dark theme."
      )
      .addToggle(toggle =>
        toggle.setValue(this.plugin.settings.invertColorsInDarkMode).onChange(async value => {
          this.plugin.settings.invertColorsInDarkMode = value;
          await this.plugin.saveSettings();
        })
      );
  }

  private renderIntegrations(containerEl: HTMLElement): void {
    const isSearching = !!this.searchQuery.trim();

    if (isSearching) {
      this.renderDetailedPdfSettings(containerEl);
      this.renderDetailedTikzSettings(containerEl);
      this.renderDetailedZoteroSettings(containerEl);
      return;
    }

    new Setting(containerEl)
      .setName('PDF export options')
      .setDesc('Configure layout, templates, and rendering limits for PDF exports.')
      .addExtraButton(button => {
        button
          .setIcon('settings')
          .setTooltip('Configure options')
          .onClick(() => {
            new SettingsGroupModal(this.app, 'PDF Export Options', bodyEl =>
              this.renderDetailedPdfSettings(bodyEl)
            ).open();
          });
      });

    new Setting(containerEl)
      .setName('TikZJax rendering')
      .setDesc('Configure TikZ rendering options and dark mode behavior.')
      .addExtraButton(button => {
        button
          .setIcon('settings')
          .setTooltip('Configure options')
          .onClick(() => {
            new SettingsGroupModal(this.app, 'TikZJax Rendering Options', bodyEl =>
              this.renderDetailedTikzSettings(bodyEl)
            ).open();
          });
      });

    new Setting(containerEl)
      .setName('Zotero cleanup')
      .setDesc('Configure Zotero search directories and automatic annotations cleanup.')
      .addExtraButton(button => {
        button
          .setIcon('settings')
          .setTooltip('Configure options')
          .onClick(() => {
            new SettingsGroupModal(this.app, 'Zotero Cleanup Options', bodyEl =>
              this.renderDetailedZoteroSettings(bodyEl)
            ).open();
          });
      });
  }

  private renderHotkeys(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('Custom note hotkeys').setHeading();
    containerEl.createEl('p', {
      text: "Configure hotkeys to quickly open specific notes in your vault. You can define optional default hotkeys here, and further customize or rebind them within Obsidian's global 'hotkeys' settings.",
      cls: 'setting-item-description'
    });

    new Setting(containerEl)
      .setName('Add new hotkey mapping')
      .setDesc(
        createDescWithDocs('Create a new shortcut command to open a specific note.', [
          { text: 'Learn more', path: 'features/snippets/' }
        ])
      )
      .addButton(btn =>
        btn
          .setButtonText('Add hotkey')
          .setCta()
          .onClick(async () => {
            if (!this.plugin.settings.customNoteHotkeys) {
              this.plugin.settings.customNoteHotkeys = [];
            }
            this.plugin.settings.customNoteHotkeys.push({
              id: Date.now().toString(),
              notePath: '',
              name: '',
              hotkeyModifiers: ['Mod'],
              hotkeyKey: ''
            });
            await this.plugin.saveSettings();
            this.plugin.customNoteManager.registerCommands();
            this.render();
          })
      );

    const hotkeys = this.plugin.settings.customNoteHotkeys || [];
    hotkeys.forEach((item, index) => {
      const hotkeyContainer = containerEl.createDiv({
        cls: 'custom-note-hotkey-item'
      });
      setCssProps(hotkeyContainer, {
        border: '1px solid var(--background-modifier-border)',
        padding: '15px',
        'margin-bottom': '15px',
        'border-radius': '8px',
        'background-color': 'var(--background-primary-alt)'
      });

      const titleRow = hotkeyContainer.createDiv();
      setCssProps(titleRow, {
        display: 'flex',
        'justify-content': 'space-between',
        'align-items': 'center',
        'margin-bottom': '10px'
      });
      titleRow.createEl('strong', { text: `Hotkey Mapping #${index + 1}` });

      const deleteBtn = titleRow.createEl('button', {
        text: 'Delete',
        cls: 'mod-warning'
      });
      setCssProps(deleteBtn, {
        'background-color': 'var(--background-modifier-error)',
        color: 'var(--text-on-accent)'
      });
      deleteBtn.addEventListener('click', () => {
        void (async () => {
          hotkeys.splice(index, 1);
          await this.plugin.saveSettings();
          this.plugin.customNoteManager.registerCommands();
          this.render();
        })();
      });

      new Setting(hotkeyContainer)
        .setName('Friendly name')
        .setDesc("A clear label for the Obsidian command (e.g. 'daily planner').")
        .addText(text =>
          text
            .setPlaceholder('E.g. My note')
            .setValue(item.name)
            .onChange(async value => {
              item.name = value;
              await this.plugin.saveSettings();
              this.plugin.customNoteManager.registerCommands();
            })
        );

      const pathSetting = new Setting(hotkeyContainer)
        .setName('Note path')
        .setDesc('The relative vault path to the target Markdown note.');

      pathSetting.addText(text => {
        text
          .setPlaceholder('e.g. Folder/My Note.md')
          .setValue(item.notePath)
          .onChange(async value => {
            item.notePath = value;
            await this.plugin.saveSettings();
            this.plugin.customNoteManager.registerCommands();
          });

        pathSetting.addButton(btn =>
          btn
            .setIcon('search')
            .setTooltip('Browse/search vault notes')
            .onClick(() => {
              new NoteSuggestModal(this.app, file => {
                void (async () => {
                  text.setValue(file.path);
                  item.notePath = file.path;
                  await this.plugin.saveSettings();
                  this.plugin.customNoteManager.registerCommands();
                })();
              }).open();
            })
        );
      });

      const hotkeySetting = new Setting(hotkeyContainer)
        .setName('Default hotkey')
        .setDesc("Select modifiers and input a key (e.g., '1', 'a') to assign a default shortcut.");

      const isMod = item.hotkeyModifiers.includes('Mod');
      const isAlt = item.hotkeyModifiers.includes('Alt');
      const isShift = item.hotkeyModifiers.includes('Shift');

      hotkeySetting.addToggle(toggle =>
        toggle
          .setTooltip('Ctrl / cmd (mod)')
          .setValue(isMod)
          .onChange(async value => {
            if (value) {
              if (!item.hotkeyModifiers.includes('Mod')) item.hotkeyModifiers.push('Mod');
            } else {
              item.hotkeyModifiers = item.hotkeyModifiers.filter(m => m !== 'Mod');
            }
            await this.plugin.saveSettings();
            this.plugin.customNoteManager.registerCommands();
          })
      );
      const span1 = hotkeySetting.controlEl.createSpan({
        text: 'Ctrl/Cmd '
      });
      setCssProps(span1, { 'margin-right': '15px', 'font-size': '0.9em' });

      hotkeySetting.addToggle(toggle =>
        toggle
          .setTooltip('Alt')
          .setValue(isAlt)
          .onChange(async value => {
            if (value) {
              if (!item.hotkeyModifiers.includes('Alt')) item.hotkeyModifiers.push('Alt');
            } else {
              item.hotkeyModifiers = item.hotkeyModifiers.filter(m => m !== 'Alt');
            }
            await this.plugin.saveSettings();
            this.plugin.customNoteManager.registerCommands();
          })
      );
      const span2 = hotkeySetting.controlEl.createSpan({
        text: 'Alt '
      });
      setCssProps(span2, { 'margin-right': '15px', 'font-size': '0.9em' });

      hotkeySetting.addToggle(toggle =>
        toggle
          .setTooltip('Shift')
          .setValue(isShift)
          .onChange(async value => {
            if (value) {
              if (!item.hotkeyModifiers.includes('Shift')) item.hotkeyModifiers.push('Shift');
            } else {
              item.hotkeyModifiers = item.hotkeyModifiers.filter(m => m !== 'Shift');
            }
            await this.plugin.saveSettings();
            this.plugin.customNoteManager.registerCommands();
          })
      );
      const span3 = hotkeySetting.controlEl.createSpan({
        text: 'Shift '
      });
      setCssProps(span3, { 'margin-right': '15px', 'font-size': '0.9em' });

      hotkeySetting.addText(text =>
        text
          .setPlaceholder('Key (e.g. 1, a)')
          .setValue(item.hotkeyKey || '')
          .onChange(async value => {
            item.hotkeyKey = value;
            await this.plugin.saveSettings();
            this.plugin.customNoteManager.registerCommands();
          })
      );
    });

    this.renderCustomCallouts(containerEl);

    new Setting(containerEl).setName('Debug').setHeading();
    new Setting(containerEl)
      .setName('Enable debug logging')
      .setDesc('Write detailed diagnostic logs to the developer console for troubleshooting.')
      .addToggle(cb => {
        cb.setValue(this.plugin.settings.debug).onChange(async value => {
          this.plugin.settings.debug = value;
          await this.plugin.saveSettings();
        });
      });
  }

  private renderCustomCallouts(containerEl: HTMLElement): void {
    new Setting(containerEl).setName('Custom callouts').setHeading();
    containerEl.createEl('p', {
      text: 'Configure custom callout colors and icons, and register shortcut commands to easily insert them into your notes.',
      cls: 'setting-item-description'
    });

    new Setting(containerEl)
      .setName('Add new custom callout')
      .setDesc('Create a new custom callout style and shortcut command.')
      .addButton(btn =>
        btn
          .setButtonText('Add callout')
          .setCta()
          .onClick(async () => {
            if (!this.plugin.settings.customCallouts) {
              this.plugin.settings.customCallouts = [];
            }
            this.plugin.settings.customCallouts.push({
              id: Date.now().toString(),
              type: '',
              title: '',
              color: '219, 51, 96',
              icon: '',
              registerCommand: true
            });
            await this.plugin.saveSettings();
            this.plugin.customCalloutManager.refresh();
            this.render();
          })
      );

    const callouts = this.plugin.settings.customCallouts || [];
    callouts.forEach((item, index) => {
      const calloutContainer = containerEl.createDiv({
        cls: 'custom-callout-item'
      });
      setCssProps(calloutContainer, {
        border: '1px solid var(--background-modifier-border)',
        padding: '15px',
        'margin-bottom': '15px',
        'border-radius': '8px',
        'background-color': 'var(--background-primary-alt)'
      });

      const titleRow = calloutContainer.createDiv();
      setCssProps(titleRow, {
        display: 'flex',
        'justify-content': 'space-between',
        'align-items': 'center',
        'margin-bottom': '10px'
      });
      const displayName = item.type ? `[!${item.type}]` : `Custom Callout #${index + 1}`;
      titleRow.createEl('strong', { text: displayName });

      const deleteBtn = titleRow.createEl('button', {
        text: 'Delete',
        cls: 'mod-warning'
      });
      setCssProps(deleteBtn, {
        'background-color': 'var(--background-modifier-error)',
        color: 'var(--text-on-accent)'
      });
      deleteBtn.addEventListener('click', () => {
        void (async () => {
          callouts.splice(index, 1);
          await this.plugin.saveSettings();
          this.plugin.customCalloutManager.refresh();
          this.render();
        })();
      });

      new Setting(calloutContainer)
        .setName('Callout type')
        .setDesc('The identifier used in Markdown, e.g. "definition" for > [!definition].')
        .addText(text =>
          text
            .setPlaceholder('E.g. Definition')
            .setValue(item.type || '')
            .onChange(async value => {
              item.type = value;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.refresh();
            })
        );

      new Setting(calloutContainer)
        .setName('Callout title')
        .setDesc('Optional default title inserted with the callout block.')
        .addText(text =>
          text
            .setPlaceholder('E.g. Definition')
            .setValue(item.title || '')
            .onChange(async value => {
              item.title = value;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.registerCommands();
            })
        );

      new Setting(calloutContainer)
        .setName('Callout color')
        .setDesc('Color as RGB triplet (e.g. 219, 51, 96) or hex code (#db3360).')
        .addText(text =>
          text
            .setPlaceholder('219, 51, 96 or #db3360')
            .setValue(item.color || '')
            .onChange(async value => {
              item.color = value;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.updateStyles();
            })
        );

      new Setting(calloutContainer)
        .setName('Callout icon')
        .setDesc('Lucide icon identifier (e.g. Lucide-bookmark or lucide-brain-circuit).')
        .addText(text =>
          text
            .setPlaceholder('E.g. Lucide-bookmark')
            .setValue(item.icon || '')
            .onChange(async value => {
              item.icon = value;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.updateStyles();
            })
        );

      new Setting(calloutContainer)
        .setName('Register command in palette')
        .setDesc('Expose an Obsidian command palette action to insert this callout.')
        .addToggle(toggle =>
          toggle.setValue(item.registerCommand !== false).onChange(async value => {
            item.registerCommand = value;
            await this.plugin.saveSettings();
            this.plugin.customCalloutManager.registerCommands();
            this.render();
          })
        );

      if (item.registerCommand !== false) {
        const hotkeySetting = new Setting(calloutContainer)
          .setName('Default hotkey')
          .setDesc('Optional key combination for this callout insertion command.');

        const mods = item.hotkeyModifiers || [];

        hotkeySetting.addToggle(toggle =>
          toggle
            .setTooltip('Ctrl / cmd')
            .setValue(mods.includes('Mod'))
            .onChange(async val => {
              if (val && !mods.includes('Mod')) mods.push('Mod');
              if (!val) {
                const idx = mods.indexOf('Mod');
                if (idx !== -1) mods.splice(idx, 1);
              }
              item.hotkeyModifiers = mods;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.registerCommands();
            })
        );
        hotkeySetting.controlEl.createSpan({ text: 'Mod/Ctrl ' });

        hotkeySetting.addToggle(toggle =>
          toggle
            .setTooltip('Alt / option')
            .setValue(mods.includes('Alt'))
            .onChange(async val => {
              if (val && !mods.includes('Alt')) mods.push('Alt');
              if (!val) {
                const idx = mods.indexOf('Alt');
                if (idx !== -1) mods.splice(idx, 1);
              }
              item.hotkeyModifiers = mods;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.registerCommands();
            })
        );
        hotkeySetting.controlEl.createSpan({ text: 'Alt ' });

        hotkeySetting.addToggle(toggle =>
          toggle
            .setTooltip('Shift')
            .setValue(mods.includes('Shift'))
            .onChange(async val => {
              if (val && !mods.includes('Shift')) mods.push('Shift');
              if (!val) {
                const idx = mods.indexOf('Shift');
                if (idx !== -1) mods.splice(idx, 1);
              }
              item.hotkeyModifiers = mods;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.registerCommands();
            })
        );
        hotkeySetting.controlEl.createSpan({ text: 'Shift ' });

        hotkeySetting.addText(text =>
          text
            .setPlaceholder('Key (e.g. D, b)')
            .setValue(item.hotkeyKey || '')
            .onChange(async value => {
              item.hotkeyKey = value;
              await this.plugin.saveSettings();
              this.plugin.customCalloutManager.registerCommands();
            })
        );
      }
    });
  }

  private renderChangelog(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t('settings.header.whatsNew')).setHeading();
    const changelogList = containerEl.createDiv('TeXcore-changelog-view-list');

    changelogData.forEach(version => {
      const verContainer = changelogList.createDiv('TeXcore-changelog-version-container');
      new Setting(verContainer)
        .setName(`Version ${version.version} (${version.date})`)
        .setHeading();

      version.changes.forEach(change => {
        const colonIndex = change.description.indexOf(':');
        let title: string;
        let desc = change.description;
        if (colonIndex !== -1) {
          title = change.description.substring(0, colonIndex).trim();
          desc = change.description.substring(colonIndex + 1).trim();
        } else {
          title = change.type.charAt(0).toUpperCase() + change.type.slice(1);
        }

        let emoji = '✨';
        if (change.type === 'new') {
          emoji = '🚀';
        } else if (change.type === 'fix') {
          emoji = '🛠️';
        }

        const itemEl = verContainer.createDiv(
          `texcore-change-item texcore-change-type-${change.type}`
        );
        itemEl.createDiv({
          cls: 'texcore-change-icon',
          text: emoji
        });
        const contentWrap = itemEl.createDiv('texcore-change-content');
        contentWrap.createDiv({
          cls: 'texcore-change-title',
          text: title
        });
        contentWrap.createDiv({
          cls: 'texcore-change-description',
          text: desc
        });
      });
    });
  }

  private renderFooter(containerEl: HTMLElement): void {
    const footerEl = containerEl.createDiv({ cls: 'texcore-settings-footer' });
    footerEl.createEl('p', {
      text: t('settings.footer.question'),
      cls: 'texcore-settings-footer-text'
    });

    const linksContainer = footerEl.createDiv({ cls: 'texcore-settings-footer-links' });

    linksContainer.createEl('a', {
      text: t('settings.footer.supportOnKofi'),
      attr: {
        href: 'https://youfoundjk.github.io/TeXcore/donation/ko-fi'
      },
      cls: 'texcore-settings-footer-link'
    });
    linksContainer.createEl('a', {
      text: t('settings.footer.suggestFeature'),
      attr: {
        href: 'https://github.com/YouFoundJK/TeXcore/discussions'
      },
      cls: 'texcore-settings-footer-link'
    });
    linksContainer.createEl('a', {
      text: t('settings.footer.reportBug'),
      attr: {
        href: 'https://github.com/YouFoundJK/TeXcore/issues'
      },
      cls: 'texcore-settings-footer-link'
    });
  }

  private applySearchFilter(containerEl: HTMLElement, query: string): boolean {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const settingEls = Array.from(containerEl.querySelectorAll<HTMLElement>('.setting-item'));

    let visibleCount = 0;
    let currentSectionHeading = '';

    settingEls.forEach(settingEl => {
      if (settingEl.classList.contains('setting-item-heading')) {
        currentSectionHeading = settingEl.textContent ?? '';
        setCssProps(settingEl, { display: 'none' });
        return;
      }

      const titleEl = settingEl.querySelector<HTMLElement>('.setting-item-name');
      const descriptionEl = settingEl.querySelector<HTMLElement>('.setting-item-description');
      const title = titleEl?.textContent ?? '';
      const description = descriptionEl?.textContent ?? '';

      const inputValues = Array.from(
        settingEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
      )
        .map(el => el.value)
        .join(' ');
      const cardEl = settingEl.closest<HTMLElement>(
        '.custom-callout-item, .custom-note-hotkey-item'
      );
      const cardTitle = cardEl?.querySelector('strong')?.textContent ?? '';

      const haystack =
        `${currentSectionHeading} ${cardTitle} ${title} ${description} ${inputValues}`.toLowerCase();

      const isMatch = tokens.every(token => haystack.includes(token));
      setCssProps(settingEl, { display: isMatch ? '' : 'none' });
      if (isMatch) {
        this.highlightSearchTokens(titleEl, tokens);
        this.highlightSearchTokens(descriptionEl, tokens);
        visibleCount += 1;
      }
    });

    // Hide empty custom callout/hotkey cards and unrelated intro descriptions during search.
    const cards = Array.from(
      containerEl.querySelectorAll<HTMLElement>('.custom-callout-item, .custom-note-hotkey-item')
    );
    for (const card of cards) {
      const hasVisibleChild = Array.from(card.querySelectorAll<HTMLElement>('.setting-item')).some(
        el => el.style.display !== 'none'
      );
      setCssProps(card, { display: hasVisibleChild ? '' : 'none' });
    }

    const introParagraphs = Array.from(
      containerEl.querySelectorAll<HTMLElement>('p.setting-item-description')
    );
    for (const p of introParagraphs) {
      setCssProps(p, { display: 'none' });
    }

    return visibleCount > 0;
  }

  private highlightSearchTokens(el: HTMLElement | null, tokens: string[]): void {
    if (!el || tokens.length === 0) return;
    const escapedTokens = tokens
      .filter(Boolean)
      .map(token => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (escapedTokens.length === 0) return;

    const regex = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
    const doc = el.ownerDocument;
    // Walk ONLY text nodes so embedded <a> documentation links are NEVER destroyed!
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE && current.textContent) {
        textNodes.push(current as Text);
      }
      current = walker.nextNode();
    }

    for (const node of textNodes) {
      const rawText = node.textContent ?? '';
      if (!regex.test(rawText)) continue;
      regex.lastIndex = 0;

      const fragment = doc.createDocumentFragment();
      let lastIndex = 0;
      for (const match of rawText.matchAll(regex)) {
        const matchText = match[0];
        const matchIndex = match.index ?? -1;
        if (matchIndex < 0) continue;
        if (matchIndex > lastIndex) {
          fragment.appendChild(doc.createTextNode(rawText.slice(lastIndex, matchIndex)));
        }
        const markEl = doc.createElement('mark');
        markEl.textContent = matchText;
        fragment.appendChild(markEl);
        lastIndex = matchIndex + matchText.length;
      }
      if (lastIndex < rawText.length) {
        fragment.appendChild(doc.createTextNode(rawText.slice(lastIndex)));
      }
      node.replaceWith(fragment);
    }
  }
}
