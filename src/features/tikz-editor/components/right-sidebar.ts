import { setIcon } from 'obsidian';
import { type EditorElement, type TikzEditorContext } from '../types';
import { normalizeHexColor } from '../../../utils/color';

export class RightSidebar {
  constructor(
    private context: TikzEditorContext,
    private containerEl: HTMLElement
  ) {}

  public render() {
    this.containerEl.empty();

    // Tabs Header
    const tabsHeader = this.containerEl.createDiv({ cls: 'tabs-header' });

    const activeTab = this.context.getActiveTab();
    const editTabBtn = tabsHeader.createEl('button', {
      cls: `tab-btn${activeTab === 'edit' ? ' active' : ''}`,
      text: 'Edit component'
    });

    const editSpan = editTabBtn.createSpan({ cls: 'tab-icon' });
    setIcon(editSpan, 'sliders-horizontal');
    editTabBtn.onclick = () => {
      this.context.switchTab('edit');
    };

    const codeTabBtn = tabsHeader.createEl('button', {
      cls: `tab-btn${activeTab === 'code' ? ' active' : ''}`,
      text: 'Code'
    });

    const codeSpan = codeTabBtn.createSpan({ cls: 'tab-icon' });
    setIcon(codeSpan, 'code');
    codeTabBtn.onclick = () => {
      this.context.switchTab('code');
    };

    const tabContent = this.containerEl.createDiv({ cls: 'tab-content' });

    if (activeTab === 'edit') {
      const selectedVertices = this.context.getSelectedVertices();
      const uniqueIds = Array.from(new Set(selectedVertices.map(v => v.elementId)));
      const selectedElements = this.context.getElements().filter(el => uniqueIds.includes(el.id));

      if (selectedElements.length === 1) {
        const selectedElement = selectedElements[0];
        const selectedId = selectedElement.id;
        const getLive = (): EditorElement | undefined =>
          this.context.getElements().find(e => e.id === selectedId);
        const updateLive = (
          updater: (el: EditorElement) => EditorElement,
          saveHistory = false
        ): EditorElement | undefined => {
          const live = getLive();
          if (!live) return undefined;
          const next = updater(live);
          this.context.handleUpdateElement(next, saveHistory);
          return next;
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
              style: {
                ...el.style,
                math: val.includes('$') || /\\[a-zA-Z]+|[_^]/.test(val)
              }
            }),
            false
          );
          if (mathBtn) {
            if (val.includes('$')) {
              mathBtn.addClass('active');
            } else {
              mathBtn.removeClass('active');
            }
          }
        };
        labelInput.onchange = () => {
          this.context.saveHistoryState();
        };

        // 2. Text size and Color picker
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
          const size = parseInt(fontSlider.value) || 12;
          fontLabel.textContent = `Text size (${size} pt)`;
          updateLive(el => ({ ...el, style: { ...el.style, fontSize: size } }), false);
        };
        fontSlider.onchange = () => {
          this.context.saveHistoryState();
        };

        const colorPickerWrap = fontColorRow.createDiv({ cls: 'color-picker-wrap row gap' });
        const normalizedSingleColor = normalizeHexColor(selectedElement.style.color);
        const colorInput = colorPickerWrap.createEl('input', {
          type: 'color',
          value: normalizedSingleColor ?? '#808080'
        });
        const autoColorBtn = colorPickerWrap.createEl('button', {
          cls: `preset-btn${!selectedElement.style.color ? ' active' : ''}`,
          text: 'Auto',
          title: 'Reset to theme default color'
        });
        autoColorBtn.onclick = () => {
          updateLive(
            el => ({ ...el, style: { ...el.style, color: '', rawColor: undefined } }),
            true
          );
          this.context.renderRightSidebar();
        };
        colorInput.oninput = () => {
          const val = colorInput.value;
          autoColorBtn.removeClass('active');
          updateLive(
            el => ({ ...el, style: { ...el.style, color: val, rawColor: undefined } }),
            false
          );
        };
        colorInput.onchange = () => {
          this.context.saveHistoryState();
        };

        // Font size presets
        const fontPresetsRow = fontColorGroup.createDiv({ cls: 'presets-row' });
        [8, 10, 12, 14, 18, 24].forEach(pt => {
          const btn = fontPresetsRow.createEl('button', {
            cls: `preset-btn${selectedElement.style.fontSize === pt ? ' active' : ''}`,
            text: `${pt} pt`
          });
          btn.onclick = () => {
            fontSlider.value = pt.toString();
            fontLabel.textContent = `Text size (${pt} pt)`;
            updateLive(el => ({ ...el, style: { ...el.style, fontSize: pt } }), true);
            this.context.renderRightSidebar();
          };
        });

        // 2.5 Thickness Slider
        const isBracket =
          selectedElement.name === 'Right bracket' ||
          selectedElement.name === 'Left bracket' ||
          selectedElement.name.toLowerCase().includes('bracket');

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
        thicknessSlider.onchange = () => {
          this.context.saveHistoryState();
        };

        // 2.55 Bracket options
        if (isBracket) {
          const bracketGroup = editPanel.createDiv({ cls: 'control-group' });
          bracketGroup.createEl('label', { text: 'Bracket direction' });
          const dirRow = bracketGroup.createDiv({ cls: 'row gap' });

          const currentDir =
            selectedElement.style.bracketDirection ??
            (selectedElement.name === 'Left bracket' ? 'left' : 'right');

          const rightBtn = dirRow.createEl('button', {
            cls: `preset-btn${currentDir === 'right' ? ' active' : ''}`,
            text: 'Right ( } )'
          });
          rightBtn.addClass('texcore-tikz-flex-1');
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
            cls: `preset-btn${currentDir === 'left' ? ' active' : ''}`,
            text: 'Left ( { )'
          });
          leftBtn.addClass('texcore-tikz-flex-1');
          leftBtn.onclick = () => {
            updateLive(
              el => ({
                ...el,
                name: 'Left bracket',
                style: { ...el.style, bracketDirection: 'left' }
              }),
              true
            );
            this.context.renderRightSidebar();
          };

          // Depth / Amplitude slider
          const ampGroup = editPanel.createDiv({ cls: 'control-group' });
          const currentAmp = selectedElement.style.bracketAmplitude ?? 16;
          const ampLabel = ampGroup.createEl('label', {
            attr: { for: 'bracket-amp-slider' },
            text: `Bracket depth (${currentAmp} px)`
          });
          const ampSlider = ampGroup.createEl('input', {
            type: 'range',
            value: currentAmp.toString(),
            attr: { id: 'bracket-amp-slider', min: '8', max: '36', step: '1' }
          });
          ampSlider.oninput = () => {
            const val = parseInt(ampSlider.value) || 16;
            ampLabel.textContent = `Bracket depth (${val} px)`;
            updateLive(el => ({ ...el, style: { ...el.style, bracketAmplitude: val } }), false);
          };
          ampSlider.onchange = () => {
            this.context.saveHistoryState();
          };
        }

        // 2.6 Wire Style dropdown (if wire or line element, not bracket)
        if (
          !isBracket &&
          (selectedElement.type === 'wire' ||
            selectedElement.name === 'Wire' ||
            selectedElement.name === 'Arrow' ||
            selectedElement.name === 'Dashed Wire')
        ) {
          const wireStyleGroup = editPanel.createDiv({ cls: 'control-group' });
          wireStyleGroup.createEl('label', {
            attr: { for: 'wire-style-select' },
            text: 'Wire style'
          });
          const wireStyleSelect = wireStyleGroup.createEl('select', {
            attr: { id: 'wire-style-select' }
          });
          const wireStyles: { value: 'solid' | 'dashed' | 'dotted' | 'crossed'; label: string }[] =
            [
              { value: 'solid', label: 'Solid' },
              { value: 'dashed', label: 'Dashed' },
              { value: 'dotted', label: 'Dotted' },
              { value: 'crossed', label: 'Crossed' }
            ];
          const activeWireStyle =
            selectedElement.style.lineStyle ||
            (selectedElement.name === 'Dashed Wire' ? 'dashed' : 'solid');
          wireStyles.forEach(s => {
            const opt = wireStyleSelect.createEl('option', { value: s.value, text: s.label });
            if (activeWireStyle === s.value) opt.selected = true;
          });
          wireStyleSelect.onchange = () => {
            const chosen = wireStyleSelect.value as 'solid' | 'dashed' | 'dotted' | 'crossed';
            this.context.setActiveWireStyle(chosen);
            this.context.handleUpdateElement({
              ...selectedElement,
              style: { ...selectedElement.style, lineStyle: chosen }
            });
            this.context.renderLeftSidebar();
          };
        }

        // 3. Style buttons
        const styleGroup = editPanel.createDiv({ cls: 'control-group' });
        styleGroup.createSpan({ cls: 'label-heading', text: 'Styles' });
        const styleBtnsRow = styleGroup.createDiv({ cls: 'row style-btns' });

        const boldBtn = styleBtnsRow.createEl('button', {
          cls: selectedElement.style.bold ? 'active' : '',
          text: 'B',
          title: 'Bold'
        });
        boldBtn.onclick = () => {
          const live = this.context.getElements().find(e => e.id === selectedElement.id);
          if (!live) return;
          this.context.handleUpdateElement({
            ...live,
            style: { ...live.style, bold: !live.style.bold }
          });
          this.context.renderRightSidebar();
        };

        const italicBtn = styleBtnsRow.createEl('button', {
          cls: selectedElement.style.italic ? 'active' : '',
          text: 'I',
          title: 'Italic'
        });
        italicBtn.onclick = () => {
          const live = this.context.getElements().find(e => e.id === selectedElement.id);
          if (!live) return;
          this.context.handleUpdateElement({
            ...live,
            style: { ...live.style, italic: !live.style.italic }
          });
          this.context.renderRightSidebar();
        };

        mathBtn = styleBtnsRow.createEl('button', {
          cls: selectedElement.label.includes('$') ? 'active' : '',
          text: '$',
          title: 'Wrap/unwrap label with $...$ for LaTeX'
        });
        mathBtn.onclick = () => {
          let newLabel = selectedElement.label;
          if (newLabel.startsWith('$') && newLabel.endsWith('$')) {
            newLabel = newLabel.slice(1, -1);
          } else {
            newLabel = `$${newLabel}$`;
          }
          selectedElement.label = newLabel;
          selectedElement.style.math = newLabel.includes('$') || /\\[a-zA-Z]+|[_^]/.test(newLabel);
          labelInput.value = newLabel;
          this.context.handleUpdateElement(selectedElement);
          this.context.renderRightSidebar();
        };

        // 4. Rotation Slider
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

        const applyRotation = (angle: number) => {
          if (
            selectedElement.type === 'wire' &&
            selectedElement.x2 !== undefined &&
            selectedElement.y2 !== undefined
          ) {
            const len = Math.hypot(
              selectedElement.x2 - selectedElement.x,
              selectedElement.y2 - selectedElement.y
            );
            const rad = (angle * Math.PI) / 180;
            let targetX2 = selectedElement.x + len * Math.cos(rad);
            let targetY2 = selectedElement.y + len * Math.sin(rad);

            targetX2 = Math.round(targetX2);
            targetY2 = Math.round(targetY2);

            this.context.handleUpdateElement({
              ...selectedElement,
              rotation: angle,
              x2: targetX2,
              y2: targetY2
            });
          } else {
            this.context.handleUpdateElement({
              ...selectedElement,
              rotation: angle
            });
          }
        };

        slider.oninput = () => {
          const live = this.context.getElements().find(e => e.id === selectedElement.id);
          if (!live) return;
          const angle = parseInt(slider.value) || 0;
          rotationLabel.textContent = `Rotation (${angle} deg)`;
          if (live.type === 'wire' && live.x2 !== undefined && live.y2 !== undefined) {
            const len = Math.hypot(live.x2 - live.x, live.y2 - live.y);
            const rad = (angle * Math.PI) / 180;
            this.context.handleUpdateElement(
              {
                ...live,
                rotation: angle,
                x2: Math.round(live.x + len * Math.cos(rad)),
                y2: Math.round(live.y + len * Math.sin(rad))
              },
              false
            );
          } else {
            this.context.handleUpdateElement({ ...live, rotation: angle }, false);
          }
        };
        slider.onchange = () => {
          this.context.saveHistoryState();
        };

        // Presets row
        const presetsRow = rotationGroup.createDiv({ cls: 'presets-row' });
        [-90, -45, 0, 45, 90].forEach(preset => {
          const btn = presetsRow.createEl('button', { cls: 'preset-btn', text: `${preset} deg` });
          btn.onclick = () => {
            const newAngle = (preset + 360) % 360;
            slider.value = newAngle.toString();
            rotationLabel.textContent = `Rotation (${newAngle} deg)`;
            applyRotation(newAngle);
          };
        });

        // 4b. Radius Slider (only for node/circle components)
        const isNode =
          selectedElement.name.toLowerCase().includes('node') ||
          selectedElement.name.toLowerCase().includes('circle') ||
          selectedElement.radius !== undefined;
        if (isNode) {
          if (selectedElement.radius === undefined) {
            if (selectedElement.name.toLowerCase().includes('junction')) {
              selectedElement.radius = 2.5;
            } else if (selectedElement.name.toLowerCase().includes('circle')) {
              selectedElement.radius = 12.0;
            } else {
              selectedElement.radius = 2.0;
            }
          }

          const isCircleShape = selectedElement.name.toLowerCase().includes('circle');
          const minRadius = isCircleShape ? '2.0' : '1.0';
          const maxVal = isCircleShape
            ? Math.max(30, Math.ceil(selectedElement.radius))
            : Math.max(8, Math.ceil(selectedElement.radius));
          const maxRadius = maxVal.toString();
          const stepRadius = isCircleShape ? '1.0' : '0.5';

          const radiusGroup = editPanel.createDiv({ cls: 'control-group' });
          const radiusLabel = radiusGroup.createEl('label', {
            attr: { for: 'radius-slider' },
            text: `Radius (${selectedElement.radius} pt)`
          });
          const radiusSlider = radiusGroup.createEl('input', {
            type: 'range',
            value: selectedElement.radius.toString(),
            attr: { id: 'radius-slider', min: minRadius, max: maxRadius, step: stepRadius }
          });
          radiusSlider.oninput = () => {
            const live = this.context.getElements().find(e => e.id === selectedElement.id);
            if (!live) return;
            const rad = parseFloat(radiusSlider.value) || 2.0;
            radiusLabel.textContent = `Radius (${rad} pt)`;
            this.context.handleUpdateElement(
              {
                ...live,
                radius: rad
              },
              false
            );
          };
          radiusSlider.onchange = () => {
            this.context.saveHistoryState();
          };
        }

        // 5. Delete element
        const deleteWrap = editPanel.createDiv({ cls: 'delete-btn-wrap' });
        const deleteBtn = deleteWrap.createEl('button', { cls: 'delete-btn' });
        setIcon(deleteBtn, 'trash-2');
        deleteBtn.createSpan({ text: 'Delete element' });
        deleteBtn.onclick = () => {
          this.context.handleDeleteElement(selectedElement.id);
        };
      } else if (selectedElements.length > 1) {
        const editPanel = tabContent.createDiv({ cls: 'edit-panel' });

        const titleDiv = editPanel.createDiv({ cls: 'section-title' });
        titleDiv.createSpan({ text: 'Edit multiple components ' });
        titleDiv.createSpan({ cls: 'comp-name', text: `(${selectedElements.length})` });

        const firstElement = selectedElements[0];
        const selectedIdSet = new Set(selectedElements.map(el => el.id));
        const getLiveSelected = (): EditorElement[] =>
          this.context.getElements().filter(el => selectedIdSet.has(el.id));
        const updateLiveSelected = (
          updater: (el: EditorElement) => EditorElement,
          saveHistory = false
        ) => {
          const live = getLiveSelected();
          if (live.length === 0) return;
          this.context.handleUpdateElements(live.map(updater), saveHistory);
        };

        // Shared Style Properties (Color, Thickness, Styles)
        const fontColorGroup = editPanel.createDiv({ cls: 'control-group' });
        const currentFontSize = firstElement.style.fontSize ?? 12;
        const fontLabel = fontColorGroup.createEl('label', {
          attr: { for: 'multi-font-size-slider' },
          text: `Text size (${currentFontSize} pt)`
        });
        const fontColorRow = fontColorGroup.createDiv({ cls: 'row gap' });

        const fontSlider = fontColorRow.createEl('input', {
          type: 'range',
          value: currentFontSize.toString(),
          attr: { id: 'multi-font-size-slider', min: '6', max: '36', step: '1' }
        });
        fontSlider.addClass('texcore-tikz-flex-1');
        fontSlider.oninput = () => {
          const size = parseInt(fontSlider.value) || 12;
          fontLabel.textContent = `Text size (${size} pt)`;
          updateLiveSelected(el => ({ ...el, style: { ...el.style, fontSize: size } }), false);
        };
        fontSlider.onchange = () => {
          this.context.saveHistoryState();
        };

        const colorPickerWrap = fontColorRow.createDiv({ cls: 'color-picker-wrap row gap' });
        const normalizedFirstColor = normalizeHexColor(firstElement.style.color);
        const colorInput = colorPickerWrap.createEl('input', {
          type: 'color',
          value: normalizedFirstColor ?? '#808080'
        });
        const autoColorBtn = colorPickerWrap.createEl('button', {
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
          const val = colorInput.value;
          autoColorBtn.removeClass('active');
          updateLiveSelected(
            el => ({ ...el, style: { ...el.style, color: val, rawColor: undefined } }),
            false
          );
        };
        colorInput.onchange = () => {
          this.context.saveHistoryState();
        };

        // Presets row
        const fontPresetsRow = fontColorGroup.createDiv({ cls: 'presets-row' });
        [8, 10, 12, 14, 18, 24].forEach(pt => {
          const btn = fontPresetsRow.createEl('button', {
            cls: `preset-btn${firstElement.style.fontSize === pt ? ' active' : ''}`,
            text: `${pt} pt`
          });
          btn.onclick = () => {
            fontSlider.value = pt.toString();
            fontLabel.textContent = `Text size (${pt} pt)`;
            updateLiveSelected(el => ({ ...el, style: { ...el.style, fontSize: pt } }), true);
            this.context.renderRightSidebar();
          };
        });

        const thicknessGroup = editPanel.createDiv({ cls: 'control-group' });
        const currentThickness = firstElement.style.thickness ?? 1.0;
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
          updateLiveSelected(el => ({ ...el, style: { ...el.style, thickness: val } }), false);
        };
        thicknessSlider.onchange = () => {
          this.context.saveHistoryState();
        };

        // Wire Style dropdown for multi-select (if any wire selected)
        if (selectedElements.some(el => el.type === 'wire')) {
          const wireStyleGroup = editPanel.createDiv({ cls: 'control-group' });
          wireStyleGroup.createEl('label', {
            attr: { for: 'multi-wire-style-select' },
            text: 'Wire style'
          });
          const wireStyleSelect = wireStyleGroup.createEl('select', {
            attr: { id: 'multi-wire-style-select' }
          });
          const wireStyles: { value: 'solid' | 'dashed' | 'dotted' | 'crossed'; label: string }[] =
            [
              { value: 'solid', label: 'Solid' },
              { value: 'dashed', label: 'Dashed' },
              { value: 'dotted', label: 'Dotted' },
              { value: 'crossed', label: 'Crossed' }
            ];
          const firstWire = selectedElements.find(el => el.type === 'wire');
          const activeWireStyle = firstWire?.style.lineStyle || 'solid';
          wireStyles.forEach(s => {
            const opt = wireStyleSelect.createEl('option', { value: s.value, text: s.label });
            if (activeWireStyle === s.value) opt.selected = true;
          });
          wireStyleSelect.onchange = () => {
            const chosen = wireStyleSelect.value as 'solid' | 'dashed' | 'dotted' | 'crossed';
            this.context.setActiveWireStyle(chosen);
            const updated = selectedElements.map(el =>
              el.type === 'wire' ? { ...el, style: { ...el.style, lineStyle: chosen } } : el
            );
            this.context.handleUpdateElements(updated);
            this.context.renderLeftSidebar();
          };
        }

        const styleGroup = editPanel.createDiv({ cls: 'control-group' });
        styleGroup.createSpan({ cls: 'label-heading', text: 'Styles' });
        const styleBtnsRow = styleGroup.createDiv({ cls: 'row style-btns' });

        const boldBtn = styleBtnsRow.createEl('button', {
          cls: firstElement.style.bold ? 'active' : '',
          text: 'B',
          title: 'Bold'
        });
        boldBtn.onclick = () => {
          const live = getLiveSelected();
          const val = !live[0]?.style.bold;
          updateLiveSelected(el => ({ ...el, style: { ...el.style, bold: val } }), true);
          this.context.renderRightSidebar();
        };

        const italicBtn = styleBtnsRow.createEl('button', {
          cls: firstElement.style.italic ? 'active' : '',
          text: 'I',
          title: 'Italic'
        });
        italicBtn.onclick = () => {
          const live = getLiveSelected();
          const val = !live[0]?.style.italic;
          updateLiveSelected(el => ({ ...el, style: { ...el.style, italic: val } }), true);
          this.context.renderRightSidebar();
        };

        const hasDollar = selectedElements.some(el => el.label.includes('$'));
        const mathBtn = styleBtnsRow.createEl('button', {
          cls: hasDollar ? 'active' : '',
          text: '$',
          title: 'Wrap/unwrap label with $...$ for LaTeX'
        });
        mathBtn.onclick = () => {
          const shouldWrap = !hasDollar;
          const updated = selectedElements.map(el => {
            let label = el.label;
            if (shouldWrap) {
              if (!label.startsWith('$') || !label.endsWith('$')) {
                label = `$${label}$`;
              }
            } else {
              if (label.startsWith('$') && label.endsWith('$')) {
                label = label.slice(1, -1);
              }
            }
            return {
              ...el,
              label,
              style: {
                ...el.style,
                math: label.includes('$') || /\\[a-zA-Z]+|[_^]/.test(label)
              }
            };
          });
          this.context.handleUpdateElements(updated);
          this.context.renderRightSidebar();
        };

        // Delete elements
        const deleteWrap = editPanel.createDiv({ cls: 'delete-btn-wrap' });
        const deleteBtn = deleteWrap.createEl('button', { cls: 'delete-btn' });
        setIcon(deleteBtn, 'trash-2');
        deleteBtn.createSpan({ text: 'Delete all selected' });
        deleteBtn.onclick = () => {
          this.context.handleDeleteElements(selectedElements.map(el => el.id));
        };
      } else if (this.context.getActiveTool() === 'wire') {
        const editPanel = tabContent.createDiv({ cls: 'edit-panel' });
        const titleDiv = editPanel.createDiv({ cls: 'section-title' });
        titleDiv.createSpan({ text: 'Wire tool settings' });

        const wireStyleGroup = editPanel.createDiv({ cls: 'control-group' });
        wireStyleGroup.createEl('label', {
          attr: { for: 'tool-wire-style-select' },
          text: 'Default wire style'
        });
        const wireStyleSelect = wireStyleGroup.createEl('select', {
          attr: { id: 'tool-wire-style-select' }
        });
        const wireStyles: { value: 'solid' | 'dashed' | 'dotted' | 'crossed'; label: string }[] = [
          { value: 'solid', label: 'Solid' },
          { value: 'dashed', label: 'Dashed' },
          { value: 'dotted', label: 'Dotted' },
          { value: 'crossed', label: 'Crossed' }
        ];
        const activeWireStyle = this.context.getActiveWireStyle();
        wireStyles.forEach(s => {
          const opt = wireStyleSelect.createEl('option', { value: s.value, text: s.label });
          if (activeWireStyle === s.value) opt.selected = true;
        });
        wireStyleSelect.onchange = () => {
          const chosen = wireStyleSelect.value as 'solid' | 'dashed' | 'dotted' | 'crossed';
          this.context.setActiveWireStyle(chosen);
          this.context.renderLeftSidebar();
        };

        const tip = editPanel.createEl('p', {
          text: 'Click and drag on the canvas to draw a wire with the selected style.'
        });
        tip.addClass('texcore-tikz-tip');
      } else {
        const emptyState = tabContent.createDiv({ cls: 'empty-state' });
        emptyState.createEl('p', {
          text: 'Select a component on the canvas to configure its styles and properties.'
        });
      }
    } else {
      // Code tab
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
}
