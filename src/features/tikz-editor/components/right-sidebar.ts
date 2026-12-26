import { setIcon } from 'obsidian';
import {
  type ArrowEndStyle,
  type EditorElement,
  type LabelPosition,
  type LineStyleType,
  type TikzEditorContext
} from '../types';
import { normalizeHexColor } from '../../../utils/color';
import { AssetsManager } from '../assets-manager';
import {
  ARROW_STYLE_OPTIONS,
  LABEL_POSITION_OPTIONS,
  RESIZABLE_SHAPE_NAMES,
  WIRE_STYLE_OPTIONS,
  resolveArrowEndStyle
} from '../constants';

export class RightSidebar {
  constructor(
    private context: TikzEditorContext,
    private containerEl: HTMLElement
  ) {}

  public render(): void {
    this.containerEl.empty();

    const tabsHeader = this.containerEl.createDiv({ cls: 'tabs-header' });
    const activeTab = this.context.getActiveTab();

    const editTabBtn = tabsHeader.createEl('button', {
      cls: `tab-btn${activeTab === 'edit' ? ' active' : ''}`,
      text: 'Edit component'
    });
    const editSpan = editTabBtn.createSpan({ cls: 'tab-icon' });
    setIcon(editSpan, 'sliders-horizontal');
    editTabBtn.onclick = () => this.context.switchTab('edit');

    const codeTabBtn = tabsHeader.createEl('button', {
      cls: `tab-btn${activeTab === 'code' ? ' active' : ''}`,
      text: 'Code'
    });
    const codeSpan = codeTabBtn.createSpan({ cls: 'tab-icon' });
    setIcon(codeSpan, 'code');
    codeTabBtn.onclick = () => this.context.switchTab('code');

    const tabContent = this.containerEl.createDiv({ cls: 'tab-content' });

    if (activeTab === 'code') {
      this.renderCodeTab(tabContent);
      return;
    }

    const selectedVertices = this.context.getSelectedVertices();
    const uniqueIds = Array.from(new Set(selectedVertices.map(v => v.elementId)));
    const selectedElements = this.context.getElements().filter(el => uniqueIds.includes(el.id));

    if (selectedElements.length === 1) {
      this.renderSingleInspector(tabContent, selectedElements[0]);
    } else if (selectedElements.length > 1) {
      this.renderMultiInspector(tabContent, selectedElements);
    } else if (
      this.context.getActiveTool() === 'wire' ||
      this.context.getActiveTool() === 'curve'
    ) {
      this.renderWireToolSettings(tabContent);
    } else {
      const emptyState = tabContent.createDiv({ cls: 'empty-state' });
      emptyState.createEl('p', {
        text: 'Select a component on the canvas to configure its styles and properties.'
      });
    }

    const passthrough = this.context.getPassthroughStatements();
    if (passthrough.length > 0) {
      const notice = tabContent.createDiv({ cls: 'tikz-passthrough-badge' });
      notice.createSpan({
        text: `${passthrough.length} custom TikZ statement(s) preserved.`
      });
      const viewBtn = notice.createEl('button', { cls: 'preset-btn', text: 'View code' });
      viewBtn.onclick = () => this.context.switchTab('code');
    }
  }

  private renderArrangeBar(parent: HTMLElement, count: number): void {
    const group = parent.createDiv({ cls: 'control-group' });
    group.createSpan({ cls: 'label-heading', text: 'Arrange & transform' });

    const row1 = group.createDiv({ cls: 'tikz-icon-row' });
    const addBtn = (icon: string, title: string, onClick: () => void) => {
      const btn = row1.createEl('button', { cls: 'preset-btn tikz-icon-btn', title });
      setIcon(btn, icon);
      btn.onclick = onClick;
    };

    addBtn('bring-to-front', 'Bring to front', () => this.context.reorderSelected('front'));
    addBtn('send-to-back', 'Send to back', () => this.context.reorderSelected('back'));
    addBtn('flip-horizontal-2', 'Flip horizontally', () => this.context.flipSelected('horizontal'));
    addBtn('flip-vertical-2', 'Flip vertically', () => this.context.flipSelected('vertical'));
    addBtn('rotate-ccw', 'Rotate 90 degrees counter-clockwise', () =>
      this.context.rotateSelected90('ccw')
    );
    addBtn('rotate-cw', 'Rotate 90 degrees clockwise', () => this.context.rotateSelected90('cw'));

    if (count >= 2) {
      const row2 = group.createDiv({ cls: 'tikz-icon-row' });
      const addAlign = (icon: string, title: string, onClick: () => void) => {
        const btn = row2.createEl('button', { cls: 'preset-btn tikz-icon-btn', title });
        setIcon(btn, icon);
        btn.onclick = onClick;
      };
      addAlign('align-start-vertical', 'Align left', () => this.context.alignSelected('left'));
      addAlign('align-center-vertical', 'Align horizontal center', () =>
        this.context.alignSelected('centerX')
      );
      addAlign('align-end-vertical', 'Align right', () => this.context.alignSelected('right'));
      addAlign('align-start-horizontal', 'Align top', () => this.context.alignSelected('top'));
      addAlign('align-center-horizontal', 'Align vertical middle', () =>
        this.context.alignSelected('centerY')
      );
      addAlign('align-end-horizontal', 'Align bottom', () => this.context.alignSelected('bottom'));
    }

    if (count >= 3) {
      const row3 = group.createDiv({ cls: 'row gap' });
      const distH = row3.createEl('button', {
        cls: 'preset-btn texcore-tikz-flex-1',
        text: 'Distribute horizontal'
      });
      distH.onclick = () => this.context.distributeSelected('horizontal');
      const distV = row3.createEl('button', {
        cls: 'preset-btn texcore-tikz-flex-1',
        text: 'Distribute vertical'
      });
      distV.onclick = () => this.context.distributeSelected('vertical');
    }

    // Linear repeat / array copy
    const repeatRow = group.createDiv({ cls: 'tikz-repeat-row' });
    const countInput = repeatRow.createEl('input', {
      type: 'number',
      value: '3',
      attr: { min: '1', max: '50', step: '1', title: 'Repeat count' }
    });
    const dxInput = repeatRow.createEl('input', {
      type: 'number',
      value: '0.5',
      attr: { step: '0.1', title: 'Step dX' }
    });
    const dyInput = repeatRow.createEl('input', {
      type: 'number',
      value: '0',
      attr: { step: '0.1', title: 'Step dY' }
    });
    const repeatBtn = repeatRow.createEl('button', { cls: 'preset-btn', text: 'Repeat' });
    repeatBtn.onclick = () => {
      const n = Math.max(1, Math.min(50, parseInt(countInput.value, 10) || 1));
      const dx = parseFloat(dxInput.value) || 0;
      const dy = parseFloat(dyInput.value) || 0;
      this.context.repeatSelected(n, dx, dy);
    };
  }

  private renderFillControls(
    parent: HTMLElement,
    elem: EditorElement,
    update: (fn: (el: EditorElement) => EditorElement, save?: boolean) => void
  ): void {
    const group = parent.createDiv({ cls: 'control-group' });
    group.createSpan({ cls: 'label-heading', text: 'Fill' });
    const row = group.createDiv({ cls: 'row gap' });

    const isNone = !elem.style.fillColor || elem.style.rawFillColor === 'none';
    const isWhite = elem.style.rawFillColor === 'white' || elem.style.fillColor === '#ffffff';

    const noneBtn = row.createEl('button', {
      cls: `preset-btn texcore-tikz-flex-1${isNone ? ' active' : ''}`,
      text: 'None'
    });
    noneBtn.onclick = () => {
      update(
        el => ({ ...el, style: { ...el.style, fillColor: undefined, rawFillColor: 'none' } }),
        true
      );
      this.context.renderRightSidebar();
    };

    const whiteBtn = row.createEl('button', {
      cls: `preset-btn texcore-tikz-flex-1${!isNone && isWhite ? ' active' : ''}`,
      text: 'White'
    });
    whiteBtn.onclick = () => {
      update(
        el => ({ ...el, style: { ...el.style, fillColor: '#ffffff', rawFillColor: 'white' } }),
        true
      );
      this.context.renderRightSidebar();
    };

    const pickerWrap = row.createDiv({ cls: 'color-picker-wrap' });
    const picker = pickerWrap.createEl('input', {
      type: 'color',
      value: normalizeHexColor(elem.style.fillColor ?? '') ?? '#3b82f6'
    });
    picker.oninput = () => {
      update(
        el => ({ ...el, style: { ...el.style, fillColor: picker.value, rawFillColor: undefined } }),
        false
      );
    };
    picker.onchange = () => this.context.saveHistoryState();

    if (!isNone) {
      const opVal = elem.style.fillOpacity ?? 1;
      const opLabel = group.createEl('label', {
        text: `Fill opacity (${Math.round(opVal * 100)}%)`
      });
      const opSlider = group.createEl('input', {
        type: 'range',
        value: opVal.toString(),
        attr: { min: '0', max: '1', step: '0.05' }
      });
      opSlider.oninput = () => {
        const v = parseFloat(opSlider.value);
        opLabel.textContent = `Fill opacity (${Math.round(v * 100)}%)`;
        update(el => ({ ...el, style: { ...el.style, fillOpacity: v } }), false);
      };
      opSlider.onchange = () => this.context.saveHistoryState();
    }
  }

  private renderSingleInspector(tabContent: HTMLElement, selectedElement: EditorElement): void {
    const selectedId = selectedElement.id;
    const getLive = () => this.context.getElements().find(e => e.id === selectedId);
    const updateLive = (updater: (el: EditorElement) => EditorElement, saveHistory = false) => {
      const live = getLive();
      if (!live) return;
      this.context.handleUpdateElement(updater(live), saveHistory);
    };

    const editPanel = tabContent.createDiv({ cls: 'edit-panel' });
    const titleDiv = editPanel.createDiv({ cls: 'section-title' });
    titleDiv.createSpan({ text: 'Edit component: ' });
    titleDiv.createSpan({ cls: 'comp-name', text: selectedElement.name });

    let mathBtn: HTMLButtonElement | null = null;

    // 1. Label text input
    const labelGroup = editPanel.createDiv({ cls: 'control-group' });
    labelGroup.createEl('label', { attr: { for: 'label-input' }, text: 'Label text' });
    const inputRow = labelGroup.createDiv({ cls: 'input-row' });
    const labelInput = inputRow.createEl('input', {
      type: 'text',
      value: selectedElement.label,
      attr: { id: 'label-input', placeholder: 'Text or $LaTeX$' }
    });
    labelGroup.createDiv({
      cls: 'texcore-tikz-hint',
      text: 'Pure text, or use $...$ for LaTeX (e.g. $\\frac{1}{2}$)'
    });
    labelInput.oninput = () => {
      const val = labelInput.value;
      updateLive(
        el => ({
          ...el,
          label: val,
          style: { ...el.style, math: val.includes('$') || /\\[a-zA-Z]+|[_^]/.test(val) }
        }),
        false
      );
      if (mathBtn) {
        if (val.includes('$')) mathBtn.addClass('active');
        else mathBtn.removeClass('active');
      }
    };
    labelInput.onchange = () => this.context.saveHistoryState();

    // 1b. Label position & path ratio
    const isBracket =
      selectedElement.name === 'Right bracket' ||
      selectedElement.name === 'Left bracket' ||
      selectedElement.name.toLowerCase().includes('bracket');

    if (!isBracket) {
      const posGroup = editPanel.createDiv({ cls: 'control-group' });
      posGroup.createEl('label', { attr: { for: 'label-pos-select' }, text: 'Label position' });
      const posSelect = posGroup.createEl('select', { attr: { id: 'label-pos-select' } });
      const curPos = selectedElement.style.labelPosition ?? 'center';
      LABEL_POSITION_OPTIONS.forEach(p => {
        const opt = posSelect.createEl('option', { value: p.value, text: p.label });
        if (curPos === p.value) opt.selected = true;
      });
      posSelect.onchange = () => {
        updateLive(
          el => ({
            ...el,
            style: { ...el.style, labelPosition: posSelect.value as LabelPosition }
          }),
          true
        );
      };

      if (selectedElement.type === 'wire' && selectedElement.label) {
        const ratio = selectedElement.style.labelPosRatio ?? 0.5;
        const rLabel = posGroup.createEl('label', {
          text: `Position along line (${Math.round(ratio * 100)}%)`
        });
        const rSlider = posGroup.createEl('input', {
          type: 'range',
          value: ratio.toString(),
          attr: { min: '0', max: '1', step: '0.05' }
        });
        rSlider.oninput = () => {
          const v = parseFloat(rSlider.value);
          rLabel.textContent = `Position along line (${Math.round(v * 100)}%)`;
          updateLive(el => ({ ...el, style: { ...el.style, labelPosRatio: v } }), false);
        };
        rSlider.onchange = () => this.context.saveHistoryState();
      }
    }

    // 2. Exact Coordinates & Dimensions
    const geomGroup = editPanel.createDiv({ cls: 'control-group' });
    geomGroup.createSpan({ cls: 'label-heading', text: 'Coordinates & size' });
    const coordGrid = geomGroup.createDiv({ cls: 'tikz-coord-grid' });

    const makeNumInput = (lbl: string, val: number, onChange: (v: number) => void) => {
      const wrap = coordGrid.createDiv({ cls: 'tikz-coord-field' });
      wrap.createSpan({ text: lbl });
      const inp = wrap.createEl('input', {
        type: 'number',
        value: Number(val.toFixed(2)).toString(),
        attr: { step: '0.05' }
      });
      inp.onchange = () => {
        const num = parseFloat(inp.value);
        if (Number.isFinite(num)) onChange(num);
      };
    };

    makeNumInput('X', this.context.fromCanvasX(selectedElement.x), vx => {
      updateLive(el => ({ ...el, x: this.context.toCanvasX(vx) }), true);
    });
    makeNumInput('Y', this.context.fromCanvasY(selectedElement.y), vy => {
      updateLive(el => ({ ...el, y: this.context.toCanvasY(vy) }), true);
    });

    if (
      selectedElement.type === 'wire' &&
      selectedElement.x2 !== undefined &&
      selectedElement.y2 !== undefined
    ) {
      makeNumInput('X2', this.context.fromCanvasX(selectedElement.x2), vx2 => {
        updateLive(el => ({ ...el, x2: this.context.toCanvasX(vx2) }), true);
      });
      makeNumInput('Y2', this.context.fromCanvasY(selectedElement.y2), vy2 => {
        updateLive(el => ({ ...el, y2: this.context.toCanvasY(vy2) }), true);
      });
    }

    if (RESIZABLE_SHAPE_NAMES.has(selectedElement.name)) {
      makeNumInput('W', selectedElement.width ?? 0.8, w => {
        updateLive(el => ({ ...el, width: Math.max(0.1, w) }), true);
      });
      makeNumInput('H', selectedElement.height ?? 0.8, h => {
        updateLive(el => ({ ...el, height: Math.max(0.1, h) }), true);
      });
    }

    if (selectedElement.name === 'Arc' || selectedElement.name === 'Angle') {
      makeNumInput('Start°', selectedElement.startAngle ?? 0, s => {
        updateLive(el => ({ ...el, startAngle: s }), true);
      });
      makeNumInput('End°', selectedElement.endAngle ?? 90, en => {
        updateLive(el => ({ ...el, endAngle: en }), true);
      });
    }

    // Curved wire bend angle slider
    if (selectedElement.name === 'Curved wire' || selectedElement.name === 'Curved arrow') {
      const bend = selectedElement.style.bendAngle ?? 30;
      const bLabel = geomGroup.createEl('label', { text: `Bend angle (${bend} deg)` });
      const bSlider = geomGroup.createEl('input', {
        type: 'range',
        value: bend.toString(),
        attr: { min: '-85', max: '85', step: '1' }
      });
      bSlider.oninput = () => {
        const v = parseInt(bSlider.value, 10) || 0;
        bLabel.textContent = `Bend angle (${v} deg)`;
        updateLive(el => ({ ...el, style: { ...el.style, bendAngle: v } }), false);
      };
      bSlider.onchange = () => this.context.saveHistoryState();
    }

    // Polyline specific actions
    if (selectedElement.type === 'polyline' && selectedElement.points) {
      const polyRow = geomGroup.createDiv({ cls: 'row gap' });
      const closeBtn = polyRow.createEl('button', {
        cls: `preset-btn texcore-tikz-flex-1${selectedElement.closed ? ' active' : ''}`,
        text: selectedElement.closed ? 'Closed' : 'Open'
      });
      closeBtn.onclick = () => {
        updateLive(el => ({ ...el, closed: !el.closed }), true);
        this.context.renderRightSidebar();
      };
      const splitBtn = polyRow.createEl('button', {
        cls: 'preset-btn texcore-tikz-flex-1',
        text: 'Split wires'
      });
      splitBtn.onclick = () => {
        const pts = selectedElement.points ?? [];
        const wireTpl = AssetsManager.getCoreComponents().find(t => t.name === 'Wire');
        if (pts.length < 2 || !wireTpl) return;
        const segments: EditorElement[] = [];
        for (let i = 0; i < pts.length - 1; i++) {
          segments.push({
            id: this.context.createId(),
            type: 'wire',
            name: 'Wire',
            x: pts[i].x,
            y: pts[i].y,
            x2: pts[i + 1].x,
            y2: pts[i + 1].y,
            label: '',
            rotation: 0,
            style: { ...selectedElement.style },
            svgMarkup: wireTpl.svgMarkup,
            tikzCommand: wireTpl.tikzCommand
          });
        }
        const remaining = this.context.getElements().filter(e => e.id !== selectedElement.id);
        this.context.setElements([...remaining, ...segments]);
        this.context.setSelectedVertices([]);
        this.context.saveHistoryState();
        this.context.renderCanvas();
        this.context.renderRightSidebar();
      };
    }

    // 3. Text size and Color picker
    const fontColorGroup = editPanel.createDiv({ cls: 'control-group' });
    const currentFontSize = selectedElement.style.fontSize ?? 12;
    const fontLabel = fontColorGroup.createEl('label', {
      attr: { for: 'font-size-slider' },
      text: `Text size (${currentFontSize} pt)`
    });
    const fontColorRow = fontColorGroup.createDiv({ cls: 'row gap' });
    const fontSlider = fontColorRow.createEl('input', {
      type: 'range',
      value: currentFontSize.toString(),
      attr: { id: 'font-size-slider', min: '6', max: '36', step: '1' }
    });
    fontSlider.addClass('texcore-tikz-flex-1');
    fontSlider.oninput = () => {
      const size = parseInt(fontSlider.value, 10) || 12;
      fontLabel.textContent = `Text size (${size} pt)`;
      updateLive(el => ({ ...el, style: { ...el.style, fontSize: size } }), false);
    };
    fontSlider.onchange = () => this.context.saveHistoryState();

    const colorPickerWrap = fontColorRow.createDiv({ cls: 'color-picker-wrap' });
    const colorInput = colorPickerWrap.createEl('input', {
      type: 'color',
      value: normalizeHexColor(selectedElement.style.color) ?? '#808080'
    });
    const autoColorBtn = fontColorRow.createEl('button', {
      cls: `preset-btn${!selectedElement.style.color ? ' active' : ''}`,
      text: 'Auto',
      title: 'Reset to theme default color'
    });
    autoColorBtn.onclick = () => {
      updateLive(el => ({ ...el, style: { ...el.style, color: '', rawColor: undefined } }), true);
      this.context.renderRightSidebar();
    };
    colorInput.oninput = () => {
      autoColorBtn.removeClass('active');
      updateLive(
        el => ({ ...el, style: { ...el.style, color: colorInput.value, rawColor: undefined } }),
        false
      );
    };
    colorInput.onchange = () => this.context.saveHistoryState();

    const fontPresetsRow = fontColorGroup.createDiv({ cls: 'presets-row' });
    [8, 10, 12, 14, 18, 24].forEach(pt => {
      const btn = fontPresetsRow.createEl('button', {
        cls: `preset-btn${selectedElement.style.fontSize === pt ? ' active' : ''}`,
        text: `${pt}`
      });
      btn.onclick = () => {
        fontSlider.value = pt.toString();
        fontLabel.textContent = `Text size (${pt} pt)`;
        updateLive(el => ({ ...el, style: { ...el.style, fontSize: pt } }), true);
        this.context.renderRightSidebar();
      };
    });

    // 4. Fill controls for shapes, circles, polygons, and text nodes
    if (
      selectedElement.type === 'text' ||
      selectedElement.type === 'polyline' ||
      RESIZABLE_SHAPE_NAMES.has(selectedElement.name) ||
      selectedElement.name === 'Circle' ||
      selectedElement.name === 'Filled Circle' ||
      selectedElement.name === 'Open node'
    ) {
      this.renderFillControls(editPanel, selectedElement, updateLive);
    }

    // 4b. Boxed border toggle for text nodes
    if (selectedElement.type === 'text') {
      const boxRow = editPanel.createDiv({ cls: 'control-group' });
      const boxBtn = boxRow.createEl('button', {
        cls: `preset-btn${selectedElement.style.nodeBoxed ? ' active' : ''}`,
        text: selectedElement.style.nodeBoxed ? 'Boxed border: on' : 'Boxed border: off'
      });
      boxBtn.onclick = () => {
        updateLive(el => ({ ...el, style: { ...el.style, nodeBoxed: !el.style.nodeBoxed } }), true);
        this.context.renderRightSidebar();
      };
    }

    // 5. Thickness Slider
    const thicknessGroup = editPanel.createDiv({ cls: 'control-group' });
    const currentThickness = selectedElement.style.thickness ?? 1.0;
    const thicknessLabel = thicknessGroup.createEl('label', {
      attr: { for: 'thickness-slider' },
      text: `Thickness (${currentThickness} pt)`
    });
    const thicknessSlider = thicknessGroup.createEl('input', {
      type: 'range',
      value: currentThickness.toString(),
      attr: { id: 'thickness-slider', min: '0.1', max: '10', step: '0.1' }
    });
    thicknessSlider.oninput = () => {
      const val = parseFloat(thicknessSlider.value) || 1.0;
      thicknessLabel.textContent = `Thickness (${val} pt)`;
      updateLive(el => ({ ...el, style: { ...el.style, thickness: val } }), false);
    };
    thicknessSlider.onchange = () => this.context.saveHistoryState();

    // 5b. Bracket options
    if (isBracket) {
      const bracketGroup = editPanel.createDiv({ cls: 'control-group' });
      bracketGroup.createEl('label', { text: 'Bracket direction' });
      const dirRow = bracketGroup.createDiv({ cls: 'row gap' });
      const currentDir =
        selectedElement.style.bracketDirection ??
        (selectedElement.name === 'Left bracket' ? 'left' : 'right');

      const rightBtn = dirRow.createEl('button', {
        cls: `preset-btn texcore-tikz-flex-1${currentDir === 'right' ? ' active' : ''}`,
        text: 'Right ( } )'
      });
      rightBtn.onclick = () => {
        updateLive(
          el => ({
            ...el,
            name: 'Right bracket',
            style: { ...el.style, bracketDirection: 'right' }
          }),
          true
        );
        this.context.renderRightSidebar();
      };

      const leftBtn = dirRow.createEl('button', {
        cls: `preset-btn texcore-tikz-flex-1${currentDir === 'left' ? ' active' : ''}`,
        text: 'Left ( { )'
      });
      leftBtn.onclick = () => {
        updateLive(
          el => ({ ...el, name: 'Left bracket', style: { ...el.style, bracketDirection: 'left' } }),
          true
        );
        this.context.renderRightSidebar();
      };

      const currentAmp = selectedElement.style.bracketAmplitude ?? 16;
      const ampLabel = bracketGroup.createEl('label', {
        text: `Bracket depth (${currentAmp} px)`
      });
      const ampSlider = bracketGroup.createEl('input', {
        type: 'range',
        value: currentAmp.toString(),
        attr: { min: '8', max: '36', step: '1' }
      });
      ampSlider.oninput = () => {
        const val = parseInt(ampSlider.value, 10) || 16;
        ampLabel.textContent = `Bracket depth (${val} px)`;
        updateLive(el => ({ ...el, style: { ...el.style, bracketAmplitude: val } }), false);
      };
      ampSlider.onchange = () => this.context.saveHistoryState();
    }

    // 5c. Line Style & Arrow Tips (wires, polylines, curves, shapes)
    if (!isBracket && selectedElement.type !== 'text') {
      const styleRowGroup = editPanel.createDiv({ cls: 'control-group' });
      styleRowGroup.createEl('label', { attr: { for: 'wire-style-select' }, text: 'Line style' });
      const wireStyleSelect = styleRowGroup.createEl('select', {
        attr: { id: 'wire-style-select' }
      });
      const curStyle = selectedElement.style.lineStyle ?? 'solid';
      WIRE_STYLE_OPTIONS.forEach(s => {
        const opt = wireStyleSelect.createEl('option', { value: s.value, text: s.label });
        if (curStyle === s.value) opt.selected = true;
      });
      wireStyleSelect.onchange = () => {
        const chosen = wireStyleSelect.value as LineStyleType;
        if (selectedElement.type === 'wire') this.context.setActiveWireStyle(chosen);
        updateLive(el => ({ ...el, style: { ...el.style, lineStyle: chosen } }), true);
        this.context.renderLeftSidebar();
      };

      if (
        selectedElement.type === 'wire' ||
        selectedElement.type === 'polyline' ||
        selectedElement.name === 'Arc'
      ) {
        const arrowGroup = editPanel.createDiv({ cls: 'control-group' });
        arrowGroup.createEl('label', { attr: { for: 'arrow-tip-select' }, text: 'Arrow tips' });
        const arrowSelect = arrowGroup.createEl('select', { attr: { id: 'arrow-tip-select' } });
        const curArrow: ArrowEndStyle = resolveArrowEndStyle(selectedElement);
        ARROW_STYLE_OPTIONS.forEach(a => {
          const opt = arrowSelect.createEl('option', { value: a.value, text: a.label });
          if (curArrow === a.value) opt.selected = true;
        });
        arrowSelect.onchange = () => {
          const chosen = arrowSelect.value as ArrowEndStyle;
          updateLive(
            el => ({
              ...el,
              style: { ...el.style, arrowEnd: chosen, arrowStyle: chosen !== 'none' }
            }),
            true
          );
        };
      }
    }

    // 6. Text Style buttons (B / I / $)
    const styleGroup = editPanel.createDiv({ cls: 'control-group' });
    styleGroup.createSpan({ cls: 'label-heading', text: 'Styles' });
    const styleBtnsRow = styleGroup.createDiv({ cls: 'row style-btns' });

    const boldBtn = styleBtnsRow.createEl('button', {
      cls: selectedElement.style.bold ? 'active' : '',
      text: 'B',
      title: 'Bold'
    });
    boldBtn.onclick = () => {
      updateLive(el => ({ ...el, style: { ...el.style, bold: !el.style.bold } }), true);
      this.context.renderRightSidebar();
    };

    const italicBtn = styleBtnsRow.createEl('button', {
      cls: selectedElement.style.italic ? 'active' : '',
      text: 'I',
      title: 'Italic'
    });
    italicBtn.onclick = () => {
      updateLive(el => ({ ...el, style: { ...el.style, italic: !el.style.italic } }), true);
      this.context.renderRightSidebar();
    };

    mathBtn = styleBtnsRow.createEl('button', {
      cls: selectedElement.label.includes('$') ? 'active' : '',
      text: '$',
      title: 'Wrap/unwrap label with $...$ for LaTeX'
    });
    mathBtn.onclick = () => {
      let newLabel = selectedElement.label;
      if (newLabel.startsWith('$') && newLabel.endsWith('$')) newLabel = newLabel.slice(1, -1);
      else newLabel = `$${newLabel}$`;
      labelInput.value = newLabel;
      updateLive(
        el => ({
          ...el,
          label: newLabel,
          style: { ...el.style, math: newLabel.includes('$') || /\\[a-zA-Z]+|[_^]/.test(newLabel) }
        }),
        true
      );
      this.context.renderRightSidebar();
    };

    // 7. Radius Slider (circles/nodes/arcs)
    const isNode =
      selectedElement.name.toLowerCase().includes('node') ||
      selectedElement.name.toLowerCase().includes('circle') ||
      selectedElement.name === 'Arc' ||
      selectedElement.name === 'Angle' ||
      selectedElement.radius !== undefined;
    if (isNode) {
      const defaultR = selectedElement.name.toLowerCase().includes('circle') ? 12.0 : 2.0;
      const curR = selectedElement.radius ?? defaultR;
      const isLarge = curR >= 6 || selectedElement.name.toLowerCase().includes('circle');
      const radiusGroup = editPanel.createDiv({ cls: 'control-group' });
      const radiusLabel = radiusGroup.createEl('label', {
        attr: { for: 'radius-slider' },
        text: `Radius (${curR} pt)`
      });
      const radiusSlider = radiusGroup.createEl('input', {
        type: 'range',
        value: curR.toString(),
        attr: {
          id: 'radius-slider',
          min: isLarge ? '2' : '1',
          max: Math.max(isLarge ? 40 : 12, Math.ceil(curR)).toString(),
          step: '0.5'
        }
      });
      radiusSlider.oninput = () => {
        const rad = parseFloat(radiusSlider.value) || 2.0;
        radiusLabel.textContent = `Radius (${rad} pt)`;
        updateLive(el => ({ ...el, radius: rad }), false);
      };
      radiusSlider.onchange = () => this.context.saveHistoryState();
    }

    // 8. Rotation Slider
    const rotationGroup = editPanel.createDiv({ cls: 'control-group' });
    const rotationLabel = rotationGroup.createEl('label', {
      attr: { for: 'rotation-slider' },
      text: `Rotation (${selectedElement.rotation} deg)`
    });
    const slider = rotationGroup.createEl('input', {
      type: 'range',
      value: selectedElement.rotation.toString(),
      attr: { id: 'rotation-slider', min: '0', max: '359' }
    });
    const applyRotation = (angle: number, save: boolean) => {
      updateLive(el => {
        if (el.type === 'wire' && el.x2 !== undefined && el.y2 !== undefined) {
          const len = Math.hypot(el.x2 - el.x, el.y2 - el.y);
          const rad = (angle * Math.PI) / 180;
          return {
            ...el,
            rotation: angle,
            x2: Math.round(el.x + len * Math.cos(rad)),
            y2: Math.round(el.y + len * Math.sin(rad))
          };
        }
        return { ...el, rotation: angle };
      }, save);
    };
    slider.oninput = () => {
      const angle = parseInt(slider.value, 10) || 0;
      rotationLabel.textContent = `Rotation (${angle} deg)`;
      applyRotation(angle, false);
    };
    slider.onchange = () => this.context.saveHistoryState();

    const presetsRow = rotationGroup.createDiv({ cls: 'presets-row' });
    [-90, -45, 0, 45, 90].forEach(preset => {
      const btn = presetsRow.createEl('button', { cls: 'preset-btn', text: `${preset}°` });
      btn.onclick = () => {
        const newAngle = (preset + 360) % 360;
        slider.value = newAngle.toString();
        rotationLabel.textContent = `Rotation (${newAngle} deg)`;
        applyRotation(newAngle, true);
      };
    });

    // 9. Arrange & Transform
    this.renderArrangeBar(editPanel, 1);

    // 10. Delete
    const deleteWrap = editPanel.createDiv({ cls: 'delete-btn-wrap' });
    const deleteBtn = deleteWrap.createEl('button', { cls: 'delete-btn' });
    setIcon(deleteBtn, 'trash-2');
    deleteBtn.createSpan({ text: 'Delete element' });
    deleteBtn.onclick = () => this.context.handleDeleteElement(selectedElement.id);
  }

  private renderMultiInspector(tabContent: HTMLElement, selectedElements: EditorElement[]): void {
    const editPanel = tabContent.createDiv({ cls: 'edit-panel' });
    const titleDiv = editPanel.createDiv({ cls: 'section-title' });
    titleDiv.createSpan({ text: 'Edit multiple components ' });
    titleDiv.createSpan({ cls: 'comp-name', text: `(${selectedElements.length})` });

    const firstElement = selectedElements[0];
    const selectedIdSet = new Set(selectedElements.map(el => el.id));
    const updateLiveSelected = (
      updater: (el: EditorElement) => EditorElement,
      saveHistory = false
    ) => {
      const live = this.context.getElements().filter(el => selectedIdSet.has(el.id));
      if (live.length === 0) return;
      this.context.handleUpdateElements(live.map(updater), saveHistory);
    };

    // Arrange, Align, Distribute, Flip, Rotate, Repeat
    this.renderArrangeBar(editPanel, selectedElements.length);

    // Font size & color
    const fontColorGroup = editPanel.createDiv({ cls: 'control-group' });
    const currentFontSize = firstElement.style.fontSize ?? 12;
    const fontLabel = fontColorGroup.createEl('label', {
      text: `Text size (${currentFontSize} pt)`
    });
    const fontColorRow = fontColorGroup.createDiv({ cls: 'row gap' });
    const fontSlider = fontColorRow.createEl('input', {
      type: 'range',
      value: currentFontSize.toString(),
      attr: { min: '6', max: '36', step: '1' }
    });
    fontSlider.addClass('texcore-tikz-flex-1');
    fontSlider.oninput = () => {
      const size = parseInt(fontSlider.value, 10) || 12;
      fontLabel.textContent = `Text size (${size} pt)`;
      updateLiveSelected(el => ({ ...el, style: { ...el.style, fontSize: size } }), false);
    };
    fontSlider.onchange = () => this.context.saveHistoryState();

    const colorPickerWrap = fontColorRow.createDiv({ cls: 'color-picker-wrap' });
    const colorInput = colorPickerWrap.createEl('input', {
      type: 'color',
      value: normalizeHexColor(firstElement.style.color) ?? '#808080'
    });
    const autoColorBtn = fontColorRow.createEl('button', {
      cls: `preset-btn${!firstElement.style.color ? ' active' : ''}`,
      text: 'Auto',
      title: 'Reset to theme default color'
    });
    autoColorBtn.onclick = () => {
      updateLiveSelected(
        el => ({ ...el, style: { ...el.style, color: '', rawColor: undefined } }),
        true
      );
      this.context.renderRightSidebar();
    };
    colorInput.oninput = () => {
      autoColorBtn.removeClass('active');
      updateLiveSelected(
        el => ({ ...el, style: { ...el.style, color: colorInput.value, rawColor: undefined } }),
        false
      );
    };
    colorInput.onchange = () => this.context.saveHistoryState();

    // Thickness
    const thicknessGroup = editPanel.createDiv({ cls: 'control-group' });
    const currentThickness = firstElement.style.thickness ?? 1.0;
    const thicknessLabel = thicknessGroup.createEl('label', {
      text: `Thickness (${currentThickness} pt)`
    });
    const thicknessSlider = thicknessGroup.createEl('input', {
      type: 'range',
      value: currentThickness.toString(),
      attr: { min: '0.1', max: '10', step: '0.1' }
    });
    thicknessSlider.oninput = () => {
      const val = parseFloat(thicknessSlider.value) || 1.0;
      thicknessLabel.textContent = `Thickness (${val} pt)`;
      updateLiveSelected(el => ({ ...el, style: { ...el.style, thickness: val } }), false);
    };
    thicknessSlider.onchange = () => this.context.saveHistoryState();

    // Line Style for multi-select
    if (selectedElements.some(el => el.type === 'wire' || el.type === 'polyline')) {
      const wireStyleGroup = editPanel.createDiv({ cls: 'control-group' });
      wireStyleGroup.createEl('label', { text: 'Line style' });
      const wireStyleSelect = wireStyleGroup.createEl('select');
      const activeStyle =
        selectedElements.find(el => el.type === 'wire')?.style.lineStyle ?? 'solid';
      WIRE_STYLE_OPTIONS.forEach(s => {
        const opt = wireStyleSelect.createEl('option', { value: s.value, text: s.label });
        if (activeStyle === s.value) opt.selected = true;
      });
      wireStyleSelect.onchange = () => {
        const chosen = wireStyleSelect.value as LineStyleType;
        this.context.setActiveWireStyle(chosen);
        updateLiveSelected(
          el =>
            el.type === 'wire' || el.type === 'polyline'
              ? { ...el, style: { ...el.style, lineStyle: chosen } }
              : el,
          true
        );
        this.context.renderLeftSidebar();
      };
    }

    const deleteWrap = editPanel.createDiv({ cls: 'delete-btn-wrap' });
    const deleteBtn = deleteWrap.createEl('button', { cls: 'delete-btn' });
    setIcon(deleteBtn, 'trash-2');
    deleteBtn.createSpan({ text: 'Delete all selected' });
    deleteBtn.onclick = () => this.context.handleDeleteElements(selectedElements.map(el => el.id));
  }

  private renderWireToolSettings(tabContent: HTMLElement): void {
    const editPanel = tabContent.createDiv({ cls: 'edit-panel' });
    const titleDiv = editPanel.createDiv({ cls: 'section-title' });
    titleDiv.createSpan({ text: 'Wire tool settings' });

    const wireStyleGroup = editPanel.createDiv({ cls: 'control-group' });
    wireStyleGroup.createEl('label', { text: 'Default wire style' });
    const wireStyleSelect = wireStyleGroup.createEl('select');
    const activeWireStyle = this.context.getActiveWireStyle();
    WIRE_STYLE_OPTIONS.forEach(s => {
      const opt = wireStyleSelect.createEl('option', { value: s.value, text: s.label });
      if (activeWireStyle === s.value) opt.selected = true;
    });
    wireStyleSelect.onchange = () => {
      this.context.setActiveWireStyle(wireStyleSelect.value as LineStyleType);
      this.context.renderLeftSidebar();
    };

    const tip = editPanel.createEl('p', {
      text: 'Click and drag to draw. Hold Shift to lock angle to 15-degree increments.'
    });
    tip.addClass('texcore-tikz-tip');
  }

  private renderCodeTab(tabContent: HTMLElement): void {
    const codePanel = tabContent.createDiv({ cls: 'code-panel' });
    codePanel.createDiv({ cls: 'section-title', text: 'Generated TikZ code' });

    const textArea = codePanel.createEl('textarea');
    textArea.value = this.context.getEditableCode();
    textArea.oninput = () => {
      const codeValue = textArea.value;
      this.context.setEditableCode(codeValue);
      this.context.setCodeDirty(codeValue !== this.context.generateTikzSource());
    };

    const codeActions = codePanel.createDiv({ cls: 'code-actions' });
    const copyBtn = codeActions.createEl('button', { cls: 'action-btn secondary' });
    setIcon(copyBtn, 'copy');
    copyBtn.createSpan({ text: 'Copy code' });
    copyBtn.onclick = () => {
      if (this.context.isCodeDirty()) {
        void navigator.clipboard.writeText(this.context.getEditableCode());
      } else {
        this.context.handleCopyCode();
      }
    };

    const previewBtn = codeActions.createEl('button', { cls: 'action-btn secondary' });
    setIcon(previewBtn, 'eye');
    previewBtn.createSpan({ text: 'Preview rendered diagram' });
    const previewContainer = codePanel.createDiv({ cls: 'block-language-tikz' });
    previewBtn.onclick = () => {
      previewContainer.empty();
      previewContainer.createDiv({ text: 'Rendering TikZ diagram...' });
      const source = this.context.getEditableCode() || this.context.generateTikzSource();
      void this.context
        .getPlugin()
        .tikzRenderer?.render(source)
        .then(svg => {
          previewContainer.empty();
          previewContainer.appendChild(svg);
        })
        .catch((err: unknown) => {
          previewContainer.empty();
          const msg = err instanceof Error ? err.message : String(err);
          previewContainer.createDiv({ cls: 'tikzjax-error', text: `TikZJax error: ${msg}` });
        });
    };
  }
}
