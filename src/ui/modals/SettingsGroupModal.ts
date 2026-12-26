import { App, Modal, ButtonComponent } from 'obsidian';

export class SettingsGroupModal extends Modal {
  constructor(
    app: App,
    private modalTitle: string,
    private onRender: (bodyEl: HTMLElement) => void,
    private onCloseCallback?: () => void
  ) {
    super(app);
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(this.modalTitle);
    this.modalEl.addClass('texcore-settings-modal-wide');

    const shellEl = contentEl.createDiv('texcore-settings-modal-shell');
    const bodyEl = shellEl.createDiv('texcore-settings-modal-body');
    this.onRender(bodyEl);

    const footerEl = shellEl.createDiv('texcore-settings-modal-footer');
    new ButtonComponent(footerEl)
      .setButtonText('Close')
      .setCta()
      .onClick(() => {
        this.close();
      });
  }

  onClose() {
    this.contentEl.empty();
    if (this.onCloseCallback) {
      this.onCloseCallback();
    }
  }
}
