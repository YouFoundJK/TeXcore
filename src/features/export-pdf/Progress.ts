import { setIcon } from 'obsidian';
import { isHtmlElement } from 'utils/obsidian';
import { type ParamType } from './render';

interface Props {
  startCount: number;
}

export class Progress {
  private container: HTMLDivElement;
  private renderStates: { filename: string; status: number; element?: HTMLDivElement }[] = [];

  constructor(options: { target: HTMLElement; props: Props }) {
    this.container = options.target.createDiv({ cls: 'progress texcore-pdf-progress' });
    this.container.createDiv({ text: 'Rendering...' });
  }

  initRenderStates(data: ParamType[]) {
    this.renderStates = [];

    const existingItems = this.container.querySelectorAll('.progress-item');
    existingItems.forEach(el => el.remove());

    data.forEach(param => {
      const itemDiv = this.container.createDiv({ cls: 'progress-item texcore-pdf-progress-item' });

      const iconSpan = itemDiv.createSpan({ cls: 'progress-icon texcore-pdf-progress-spin' });
      setIcon(iconSpan, 'loader');

      itemDiv.createSpan({ text: param.file.name });

      this.renderStates.push({
        status: 0,
        filename: param.file.name,
        element: itemDiv
      });
    });
  }

  updateRenderStates(i: number) {
    if (this.renderStates[i]) {
      this.renderStates[i].status = 1;
      const itemDiv = this.renderStates[i].element;
      if (itemDiv) {
        const iconSpan = itemDiv.querySelector('.progress-icon');
        if (isHtmlElement(iconSpan)) {
          iconSpan.empty();
          iconSpan.removeClass('texcore-pdf-progress-spin');
          iconSpan.addClass('texcore-pdf-progress-done');
          setIcon(iconSpan, 'square-check-big');
        }
      }
    }
  }

  destroy() {
    if (this.container) {
      this.container.remove();
    }
  }
}
