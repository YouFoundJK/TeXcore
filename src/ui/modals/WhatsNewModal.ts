import { App, Modal, ButtonComponent } from 'obsidian';
import { changelogData } from '../../settings/changelogData';
import { t } from '../../i18n/t';

type SettingsManager = {
  open: () => void;
  openTabById: (id: string) => void;
};

type AppWithSettings = App & { setting: SettingsManager };

export class WhatsNewModal extends Modal {
  constructor(
    app: App,
    private manifestId: string
  ) {
    super(app);
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(t('modals.whatsNew.title'));
    contentEl.addClass('texcore-whats-new-modal');

    const headerRow = contentEl.createDiv('texcore-whats-new-header-row');
    const seeAllButtonWrap = headerRow.createDiv('texcore-whats-new-header-actions');
    new ButtonComponent(seeAllButtonWrap)
      .setButtonText(t('modals.whatsNew.openSettings'))
      .onClick(() => {
        this.close();
        const settingsManager = (this.app as AppWithSettings).setting;
        if (settingsManager && typeof settingsManager.open === 'function') {
          settingsManager.open();
          settingsManager.openTabById(this.manifestId);
        }
      });

    const bodyEl = contentEl.createDiv('texcore-whats-new-body');
    const latestVersion = changelogData[0];

    const versionHeader = bodyEl.createDiv('texcore-whats-new-version-header');
    versionHeader.createEl('h3', {
      text: `Version ${latestVersion.version} (${latestVersion.date})`
    });

    const changeList = bodyEl.createDiv('texcore-whats-new-list');
    latestVersion.changes.forEach(change => {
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

      const itemEl = changeList.createDiv(`texcore-change-item texcore-change-type-${change.type}`);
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

    const donationFooter = contentEl.createDiv('texcore-whats-new-donation-footer');
    donationFooter.createEl('p', {
      text: 'TeXcore brings LaTeX-like equation indexing and referencing workflows to Obsidian. If this plugin provides value to you, consider supporting development!',
      cls: 'texcore-whats-new-donation-message'
    });

    const donationActions = donationFooter.createDiv('texcore-whats-new-donation-actions');
    new ButtonComponent(donationActions)
      .setButtonText(t('modals.whatsNew.supportKofi'))
      .setCta()
      .onClick(() => {
        window.open('https://youfoundjk.github.io/TeXcore/donation/ko-fi', '_blank');
      });
  }

  onClose() {
    this.contentEl.empty();
  }
}
