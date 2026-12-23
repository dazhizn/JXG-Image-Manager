import { App, FuzzySuggestModal, Modal, Setting, TFile, TFolder } from 'obsidian';
import { buildImageHtmlForSource, compactSpacingSides, DEFAULT_IMAGE_INSERT_OPTIONS, expandSpacingSides, ImageAlignment, BorderStyle, ImageInsertOptions, getPersistentImageSource, isPlainNumericValue, LengthDefaultUnit, normalizeLengthValue, splitLengthForDisplay } from './insert-format';
import { BatchIndexResult, ImageCategory, MetadataEntry, MetadataFormResult } from './types';
import { basenameWithoutExtension, metadataPathInFolder, parseKeywords } from './utils';

export class CategorySuggestModal extends FuzzySuggestModal<ImageCategory> {
	constructor(
		app: App,
		private readonly categories: ImageCategory[],
		private readonly onChoose: (category: ImageCategory) => void,
		placeholder = '选择图片分类',
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getItems(): ImageCategory[] {
		return this.categories;
	}

	getItemText(item: ImageCategory): string {
		return `${item.name} — ${item.folderPath}`;
	}

	onChooseItem(item: ImageCategory): void {
		this.onChoose(item);
	}
}

export class ImageFileSuggestModal extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly files: TFile[],
		private readonly onChoose: (file: TFile) => void,
		placeholder = '选择图片文件',
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getItems(): TFile[] {
		return this.files;
	}

	getItemText(item: TFile): string {
		return item.path;
	}

	onChooseItem(item: TFile): void {
		this.onChoose(item);
	}
}

export class FolderSuggestModal extends FuzzySuggestModal<TFolder> {
	constructor(
		app: App,
		private readonly onChoose: (folder: TFolder) => void,
		placeholder = '选择图片分类文件夹',
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getItems(): TFolder[] {
		return this.app.vault.getAllLoadedFiles().filter((file): file is TFolder => file instanceof TFolder);
	}

	getItemText(item: TFolder): string {
		return item.path || '/';
	}

	onChooseItem(item: TFolder): void {
		this.onChoose(item);
	}
}

export class TextChoiceModal<T extends string> extends FuzzySuggestModal<T> {
	constructor(
		app: App,
		private readonly choices: T[],
		private readonly labels: Record<T, string>,
		private readonly onChoose: (choice: T) => void,
		placeholder = '选择操作',
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getItems(): T[] {
		return this.choices;
	}

	getItemText(item: T): string {
		return this.labels[item];
	}

	onChooseItem(item: T): void {
		this.onChoose(item);
	}
}

export class ConfirmModal extends Modal {
	private resolved = false;

	constructor(
		app: App,
		private readonly title: string,
		private readonly message: string,
		private readonly confirmText: string,
		private readonly onConfirm: () => void,
		private readonly onCancel?: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h2', { text: this.title });
		contentEl.createEl('p', { text: this.message });
		new Setting(contentEl)
			.addButton((button) => button.setButtonText('取消').onClick(() => this.dismiss()))
			.addButton((button) => {
				button.setButtonText(this.confirmText).onClick(() => {
					this.resolved = true;
					this.onConfirm();
					this.close();
				});
				button.buttonEl.addClass('mod-warning');
			});
	}

	onClose(): void {
		if (!this.resolved) {
			this.resolved = true;
			this.onCancel?.();
		}
		this.contentEl.empty();
	}

	private dismiss(): void {
		if (this.resolved) {
			return;
		}
		this.resolved = true;
		this.onCancel?.();
		this.close();
	}
}

/** 以 Promise 形式弹出确认框，供需要 await 用户决定的异步流程使用。 */
export function confirmAction(app: App, title: string, message: string, confirmText = '确认'): Promise<boolean> {
	return new Promise((resolve) => {
		new ConfirmModal(app, title, message, confirmText, () => resolve(true), () => resolve(false)).open();
	});
}

export class CategoryEditModal extends Modal {
	private name: string;
	private folderPath: string;
	private metadataPath: string;
	private metadataCustomized: boolean;

	constructor(
		app: App,
		private readonly title: string,
		private readonly onSubmit: (category: ImageCategory) => void,
		private readonly existing?: ImageCategory,
	) {
		super(app);
		this.name = existing?.name ?? '';
		this.folderPath = existing?.folderPath ?? '';
		this.metadataPath = existing?.metadataPath ?? (this.folderPath ? metadataPathInFolder(this.folderPath) : '');
		this.metadataCustomized = Boolean(existing?.metadataPath && existing.metadataPath !== metadataPathInFolder(existing.folderPath));
	}

	onOpen(): void {
		this.modalEl.addClass('jxg-dialog');
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('jxg-image-category-modal');
		contentEl.createEl('h2', { text: this.title });

		new Setting(contentEl)
			.setName('分类名称')
			.addText((text) => text
				.setDisabled(this.existing?.isDefault === true)
				.setValue(this.name)
				.onChange((value) => {
					this.name = value;
				}));

		new Setting(contentEl)
			.setName('图片文件夹')
			.setDesc(this.folderPath || this.defaultFolderPath(this.name) || '将根据分类名称自动创建')
			.addButton((button) => button.setButtonText('选择文件夹').onClick(() => {
				new FolderSuggestModal(this.app, (folder) => {
					this.folderPath = folder.path;
					if (!this.metadataCustomized) {
						this.metadataPath = metadataPathInFolder(this.folderPath);
					}
					this.render();
				}).open();
			}));

		new Setting(contentEl)
			.setName('元数据 JSON 路径')
			.setDesc('默认与图片文件夹在同一目录，也可手动自定义。')
			.addText((text) => text.setValue(this.metadataPath).onChange((value) => {
				this.metadataPath = value;
				this.metadataCustomized = true;
			}));

		new Setting(contentEl)
			.addButton((button) => button.setButtonText('取消').onClick(() => this.close()))
			.addButton((button) => button.setButtonText('保存').setCta().onClick(() => {
				const folderPath = this.folderPath.trim() || this.defaultFolderPath(this.name);
				this.onSubmit({
					...this.existing,
					name: this.name.trim(),
					folderPath,
					metadataPath: this.metadataPath.trim() || metadataPathInFolder(folderPath),
				});
				this.close();
			}));
	}

	private defaultFolderPath(name: string): string {
		const safeName = name.trim().replace(/[\\/:*?"<>|]/g, '-');
		return safeName ? `_images/${safeName}` : '';
	}
}

export class BatchIndexModal extends Modal {
	private selected = new Set<string>();
	private categoryName: string;
	private description = '';
	private keywords = '';
	private namePrefix = '';

	constructor(
		app: App,
		private readonly files: TFile[],
		private readonly categories: ImageCategory[],
		private readonly onSubmit: (result: BatchIndexResult) => void,
	) {
		super(app);
		this.files.forEach((file) => this.selected.add(file.path));
		this.categoryName = categories[0]?.name ?? '';
	}

	onOpen(): void {
		this.modalEl.addClass('jxg-dialog');
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('jxg-image-batch-index-modal');
		contentEl.createEl('h2', { text: '建立图片索引' });
		contentEl.createEl('p', { text: `扫描到 ${this.files.length} 张未索引图片，已选择 ${this.selected.size} 张。` });

		new Setting(contentEl)
			.setName('目标分类')
			.addDropdown((dropdown) => {
				for (const category of this.categories) {
					dropdown.addOption(category.name, category.name);
				}
				dropdown.setValue(this.categoryName).onChange((value) => {
					this.categoryName = value;
				});
			});

		new Setting(contentEl)
			.setName('批量描述')
			.setDesc('会写入到所有选中图片。')
			.addTextArea((text) => text.setValue(this.description).onChange((value) => {
				this.description = value;
			}));

		new Setting(contentEl)
			.setName('批量关键词')
			.setDesc('用逗号或换行分隔，会写入到所有选中图片。')
			.addTextArea((text) => text.setValue(this.keywords).onChange((value) => {
				this.keywords = value;
			}));

		new Setting(contentEl)
			.setName('批量名称前缀')
			.setDesc('可选。填写后图片名称会变为：前缀 1、前缀 2……；留空则使用原文件名。')
			.addText((text) => text.setValue(this.namePrefix).onChange((value) => {
				this.namePrefix = value;
			}));

		const actions = contentEl.createDiv({ cls: 'jxg-image-batch-index-actions' });
		actions.createEl('button', { text: '全选' }).onclick = () => {
			this.files.forEach((file) => this.selected.add(file.path));
			this.render();
		};
		actions.createEl('button', { text: '清空' }).onclick = () => {
			this.selected.clear();
			this.render();
		};

		const list = contentEl.createDiv({ cls: 'jxg-image-batch-index-list' });
		for (const file of this.files) {
			const row = list.createDiv({ cls: 'jxg-image-batch-index-row' });
			const checkbox = row.createEl('input', { type: 'checkbox' });
			checkbox.checked = this.selected.has(file.path);
			checkbox.onchange = () => {
				if (checkbox.checked) {
					this.selected.add(file.path);
				} else {
					this.selected.delete(file.path);
				}
			};
			row.createSpan({ text: file.path });
		}

		new Setting(contentEl)
			.addButton((button) => button.setButtonText('取消').onClick(() => this.close()))
			.addButton((button) => button.setButtonText('建立索引').setCta().onClick(() => this.submit()));
	}

	private submit(): void {
		const category = this.categories.find((item) => item.name === this.categoryName) ?? this.categories[0];
		if (!category) {
			return;
		}
		const selectedFiles = this.files.filter((file) => this.selected.has(file.path));
		this.onSubmit({
			category,
			description: this.description.trim(),
			keywords: parseKeywords(this.keywords),
			files: selectedFiles.map((file, index) => ({
				file,
				fileName: this.namePrefix.trim() ? `${this.namePrefix.trim()} ${index + 1}` : basenameWithoutExtension(file.path),
			})),
		});
		this.close();
	}
}

const ALIGNMENT_LABELS: Record<ImageAlignment, string> = {
	left: '左对齐',
	center: '居中',
	right: '右对齐',
};

const BORDER_STYLE_LABELS: Record<BorderStyle, string> = {
	none: '无边框',
	solid: '实线',
	dashed: '虚线',
	dotted: '点线',
};

interface InsertDragState {
	pointerId: number;
	startX: number;
	startY: number;
	startLeft: number;
	startTop: number;
	rect: { left: number; top: number; right: number; bottom: number };
}

export class ImageInsertModal extends Modal {
	private options: ImageInsertOptions;
	private previewEl!: HTMLElement;
	private codeEl!: HTMLElement;
	private summaryEl!: HTMLElement;
	private heightField?: HTMLElement;
	private heightInput?: HTMLInputElement;
	private heightUnit?: HTMLElement;
	private borderWidthField?: HTMLElement;
	private borderWidthInput?: HTMLInputElement;
	private borderWidthUnit?: HTMLElement;
	private borderColorField?: HTMLElement;
	private borderColorInput?: HTMLInputElement;
	private dragState: InsertDragState | null = null;
	private readonly source: string;
	private readonly previewSource: string;
	private readonly sourceLabel: string;

	constructor(
		app: App,
		config: { source: string; label: string; alt: string; options?: ImageInsertOptions; previewSource?: string },
		private readonly onSubmit: (html: string, options: ImageInsertOptions) => void,
		private readonly submitText = '添加',
	) {
		super(app);
		this.source = config.source;
		this.previewSource = config.previewSource ?? config.source;
		this.sourceLabel = config.label;
		this.options = { ...DEFAULT_IMAGE_INSERT_OPTIONS, ...config.options, alt: config.options?.alt ?? config.alt };
		this.options.width = normalizeLengthValue(this.options.width, '%');
		this.options.height = normalizeLengthValue(this.options.height, 'px');
		this.options.margin = normalizeLengthValue(this.options.margin, 'px');
		this.options.padding = normalizeLengthValue(this.options.padding, 'px');
		this.options.borderWidth = normalizeLengthValue(this.options.borderWidth, 'px');
	}

	static forFile(
		app: App,
		file: TFile,
		onSubmit: (html: string, options: ImageInsertOptions) => void,
		config?: { options?: ImageInsertOptions; submitText?: string; source?: string; label?: string },
	): ImageInsertModal {
		return new ImageInsertModal(app, {
			source: config?.source ?? getPersistentImageSource(file),
			previewSource: app.vault.getResourcePath(file),
			label: config?.label ?? file.path,
			alt: file.basename,
			options: config?.options,
		}, onSubmit, config?.submitText ?? '添加');
	}

	onOpen(): void {
		this.modalEl.addClass('jxg-insert-modal');
		this.modalEl.addClass('jxg-dialog');
		this.render();
		// Obsidian 打开弹窗后会自动聚焦第一个表单控件（此处为「对齐方式」下拉框）；
		// 等初始聚焦完成后把焦点移到弹窗容器，避免下拉框默认处于选中态。
		window.setTimeout(() => {
			if (!this.modalEl.isConnected) {
				return;
			}
			const active = this.modalEl.ownerDocument.activeElement;
			if (active instanceof HTMLElement && active.matches('select')) {
				this.contentEl.tabIndex = -1;
				this.contentEl.focus({ preventScroll: true });
			}
		}, 0);
	}

	onClose(): void {
		this.modalEl.removeClass('jxg-insert-modal');
		this.contentEl.empty();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('jxg-image-insert-modal');

		const header = contentEl.createDiv({ cls: 'jxg-insert-header' });
		header.setAttr('title', '按住拖动可移动窗口');
		header.createEl('h2', { text: this.submitText === '添加' ? '图片参数设置' : '修改图片格式' });
		header.createDiv({ cls: 'jxg-insert-path', text: `图片：${this.sourceLabel}` }).setAttr('title', this.sourceLabel);
		this.bindDrag(header);

		const body = contentEl.createDiv({ cls: 'jxg-insert-body' });
		const form = body.createDiv({ cls: 'jxg-insert-form' });

		const sizeGrid = this.createGroup(form, '尺寸与对齐');
		this.addSelectField(sizeGrid, '对齐方式', [
			['left', '左对齐'],
			['center', '居中对齐'],
			['right', '右对齐'],
		], this.options.alignment, (value) => {
			this.options.alignment = value as ImageAlignment;
			this.updatePreview();
		}, true);
		this.addLengthField(sizeGrid, '宽度', this.options.width, '%', '如 60 或 320px', (value) => {
			this.options.width = value;
			this.updatePreview();
		});
		const heightResult = this.addLengthField(sizeGrid, '高度', this.options.height, 'px', '如 200', (value) => {
			this.options.height = value;
			this.updatePreview();
		});
		this.heightField = heightResult.field;
		this.heightInput = heightResult.input;
		this.heightUnit = heightResult.unit;

		const toggleField = sizeGrid.createDiv({ cls: 'jxg-insert-toggle-field' });
		new Setting(toggleField)
			.setName('按比例缩放')
			.addToggle((toggle) => toggle.setValue(this.options.keepAspectRatio).onChange((value) => {
				this.options.keepAspectRatio = value;
				this.updatePreview();
			}));

		const spacingGrid = this.createGroup(form, '间距');
		this.addSpacingFields(spacingGrid, '外边距', this.options.margin, (value) => {
			this.options.margin = value;
			this.updatePreview();
		});
		this.addSpacingFields(spacingGrid, '内边距', this.options.padding, (value) => {
			this.options.padding = value;
			this.updatePreview();
		});

		const borderGrid = this.createGroup(form, '边框');
		this.addSelectField(borderGrid, '边框样式', [
			['none', '无边框'],
			['solid', '实线'],
			['dashed', '虚线'],
			['dotted', '点线'],
		], this.options.borderStyle, (value) => {
			this.options.borderStyle = value as BorderStyle;
			this.updatePreview();
		}, true);
		const borderWidthResult = this.addLengthField(borderGrid, '边框宽度', this.options.borderWidth, 'px', '如 1', (value) => {
			this.options.borderWidth = value;
			this.updatePreview();
		});
		this.borderWidthField = borderWidthResult.field;
		this.borderWidthInput = borderWidthResult.input;
		this.borderWidthUnit = borderWidthResult.unit;
		const borderColorResult = this.addTextField(borderGrid, '边框颜色', this.options.borderColor, '例如 #cccccc', (value) => {
			this.options.borderColor = value;
			this.updatePreview();
		});
		this.borderColorField = borderColorResult.field;
		this.borderColorInput = borderColorResult.input;

		const altGrid = this.createGroup(form, '无障碍');
		this.addTextField(altGrid, '替代文本', this.options.alt, '图片替代文本', (value) => {
			this.options.alt = value;
			this.updatePreview();
		}, true);

		const side = body.createDiv({ cls: 'jxg-insert-side' });
		const previewBlock = side.createDiv({ cls: 'jxg-insert-side-block' });
		previewBlock.createDiv({ cls: 'jxg-insert-side-title', text: '即时预览' });
		this.previewEl = previewBlock.createDiv({ cls: 'jxg-image-insert-preview' });
		const codeBlock = side.createDiv({ cls: 'jxg-insert-side-block' });
		codeBlock.createDiv({ cls: 'jxg-insert-side-title', text: 'HTML 输出' });
		this.codeEl = codeBlock.createEl('code', { cls: 'jxg-image-insert-code' });

		const footer = contentEl.createDiv({ cls: 'jxg-insert-footer' });
		this.summaryEl = footer.createDiv({ cls: 'jxg-insert-summary' });
		const actions = footer.createDiv({ cls: 'jxg-insert-actions' });
		const cancelButton = actions.createEl('button', { text: '取消' });
		cancelButton.onclick = () => this.close();
		const submitButton = actions.createEl('button', { text: this.submitText, cls: 'mod-cta' });
		submitButton.onclick = () => {
			this.onSubmit(this.buildHtml(), { ...this.options });
			this.close();
		};

		this.updatePreview();
	}

	private createGroup(parent: HTMLElement, title: string): HTMLElement {
		const group = parent.createDiv({ cls: 'jxg-insert-group' });
		group.createDiv({ cls: 'jxg-insert-group-title', text: title });
		return group.createDiv({ cls: 'jxg-insert-grid' });
	}

	private createField(parent: HTMLElement, label: string, full: boolean): HTMLLabelElement {
		const field = parent.createEl('label', { cls: 'jxg-insert-field' });
		if (full) {
			field.addClass('is-full');
		}
		field.createSpan({ cls: 'jxg-insert-label', text: label });
		return field;
	}

	private addTextField(
		parent: HTMLElement,
		label: string,
		value: string,
		placeholder: string,
		onChange: (value: string) => void,
		full = false,
	): { field: HTMLLabelElement; input: HTMLInputElement } {
		const field = this.createField(parent, label, full);
		const input = field.createEl('input');
		input.type = 'text';
		input.value = value;
		input.placeholder = placeholder;
		input.spellcheck = false;
		input.oninput = () => onChange(input.value);
		return { field, input };
	}

	/** 时长/尺寸输入框 + 默认单位后缀：输入时实时规范化，失焦回显数字，含显式单位时隐藏后缀。 */
	private buildLengthInput(
		parent: HTMLElement,
		value: string,
		unit: LengthDefaultUnit,
		placeholder: string,
		onChange: (value: string) => void,
	): { input: HTMLInputElement; unit: HTMLElement } {
		const wrap = parent.createDiv({ cls: 'jxg-insert-input-wrap' });
		const input = wrap.createEl('input');
		input.type = 'text';
		input.placeholder = placeholder;
		input.spellcheck = false;
		const unitEl = wrap.createSpan({ cls: 'jxg-insert-unit', text: unit });
		const initial = splitLengthForDisplay(value, unit);
		input.value = initial.display;
		unitEl.toggleClass('is-hidden', !initial.showUnit);
		input.oninput = () => {
			const raw = input.value;
			unitEl.toggleClass('is-hidden', !isPlainNumericValue(raw));
			onChange(normalizeLengthValue(raw, unit));
		};
		input.onblur = () => {
			const normalized = normalizeLengthValue(input.value, unit);
			const display = splitLengthForDisplay(normalized, unit);
			input.value = display.display;
			unitEl.toggleClass('is-hidden', !display.showUnit);
			onChange(normalized);
		};
		return { input, unit: unitEl };
	}

	/** 尺寸/间距字段：只输数字，失焦时按默认单位补全，并在输入框右侧提示单位。 */
	private addLengthField(
		parent: HTMLElement,
		label: string,
		value: string,
		unit: LengthDefaultUnit,
		placeholder: string,
		onChange: (value: string) => void,
		full = false,
	): { field: HTMLLabelElement; input: HTMLInputElement; unit: HTMLElement } {
		const field = this.createField(parent, label, full);
		const { input, unit: unitEl } = this.buildLengthInput(field, value, unit, placeholder, onChange);
		return { field, input, unit: unitEl };
	}

	/**
	 * 外边距 / 内边距：改为「上下 / 左右」两个输入框，底层仍压缩为原 CSS shorthand。
	 * 旧数据为不对称 3/4 值时保留为单行「自定义原值」文本框，避免丢样式。
	 */
	private addSpacingFields(
		parent: HTMLElement,
		title: string,
		value: string,
		onChange: (value: string) => void,
	): void {
		const sides = expandSpacingSides(value);
		if (sides === null) {
			this.addTextField(parent, `${title}（自定义原值）`, value, '如 8px 0', (raw) => {
				onChange(normalizeLengthValue(raw, 'px'));
			}, true);
			return;
		}
		const state = { vertical: sides.vertical, horizontal: sides.horizontal };
		const emit = (): void => onChange(compactSpacingSides(state.vertical, state.horizontal));
		const block = parent.createDiv({ cls: 'jxg-insert-spacing' });
		block.createDiv({ cls: 'jxg-insert-spacing-title', text: title });
		const row = block.createDiv({ cls: 'jxg-insert-spacing-row' });

		const verticalField = this.createField(row, '上下', false);
		this.buildLengthInput(verticalField, state.vertical, 'px', '如 8', (normalized) => {
			state.vertical = normalized;
			emit();
		});

		const horizontalField = this.createField(row, '左右', false);
		this.buildLengthInput(horizontalField, state.horizontal, 'px', '如 0', (normalized) => {
			state.horizontal = normalized;
			emit();
		});
	}

	private addSelectField(
		parent: HTMLElement,
		label: string,
		options: Array<[string, string]>,
		value: string,
		onChange: (value: string) => void,
		full = false,
	): HTMLSelectElement {
		const field = this.createField(parent, label, full);
		const select = field.createEl('select');
		for (const [optionValue, optionLabel] of options) {
			const option = select.createEl('option', { text: optionLabel });
			option.value = optionValue;
		}
		select.value = value;
		select.onchange = () => onChange(select.value);
		return select;
	}

	/** 标题栏拖动：相对居中位置叠加 left/top 偏移，并限制在窗口可视区域内。 */
	private bindDrag(handleEl: HTMLElement): void {
		handleEl.addEventListener('pointerdown', (event) => {
			if (event.button !== 0) {
				return;
			}
			const rect = this.modalEl.getBoundingClientRect();
			this.dragState = {
				pointerId: event.pointerId,
				startX: event.clientX,
				startY: event.clientY,
				startLeft: parseFloat(this.modalEl.style.left) || 0,
				startTop: parseFloat(this.modalEl.style.top) || 0,
				rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
			};
			handleEl.setPointerCapture(event.pointerId);
			this.modalEl.addClass('is-jxg-dragging');
			event.preventDefault();
		});

		handleEl.addEventListener('pointermove', (event) => {
			const state = this.dragState;
			if (!state || state.pointerId !== event.pointerId) {
				return;
			}
			const pad = 8;
			const minDx = pad - state.rect.left;
			const maxDx = window.innerWidth - pad - state.rect.right;
			const minDy = pad - state.rect.top;
			const maxDy = window.innerHeight - pad - state.rect.bottom;
			let dx = event.clientX - state.startX;
			let dy = event.clientY - state.startY;
			dx = maxDx >= minDx ? Math.min(Math.max(dx, minDx), maxDx) : minDx;
			dy = maxDy >= minDy ? Math.min(Math.max(dy, minDy), maxDy) : minDy;
			this.modalEl.style.left = `${state.startLeft + dx}px`;
			this.modalEl.style.top = `${state.startTop + dy}px`;
		});

		const endDrag = (event: PointerEvent): void => {
			const state = this.dragState;
			if (!state || state.pointerId !== event.pointerId) {
				return;
			}
			this.dragState = null;
			this.modalEl.removeClass('is-jxg-dragging');
			if (handleEl.hasPointerCapture(event.pointerId)) {
				handleEl.releasePointerCapture(event.pointerId);
			}
		};
		handleEl.addEventListener('pointerup', endDrag);
		handleEl.addEventListener('pointercancel', endDrag);
	}

	private syncDisabledState(): void {
		const heightDisabled = this.options.keepAspectRatio;
		if (this.heightInput) {
			this.heightInput.disabled = heightDisabled;
			this.heightInput.placeholder = heightDisabled ? '自动' : '如 200';
			this.heightUnit?.toggleClass('is-hidden', heightDisabled || !isPlainNumericValue(this.heightInput.value));
		}
		this.heightField?.toggleClass('is-disabled', heightDisabled);

		const borderDisabled = this.options.borderStyle === 'none';
		if (this.borderWidthInput) {
			this.borderWidthInput.disabled = borderDisabled;
			this.borderWidthUnit?.toggleClass('is-hidden', borderDisabled || !isPlainNumericValue(this.borderWidthInput.value));
		}
		if (this.borderColorInput) {
			this.borderColorInput.disabled = borderDisabled;
		}
		this.borderWidthField?.toggleClass('is-disabled', borderDisabled);
		this.borderColorField?.toggleClass('is-disabled', borderDisabled);
	}

	private updateSummary(): void {
		if (!this.summaryEl) {
			return;
		}
		const parts: string[] = [ALIGNMENT_LABELS[this.options.alignment]];
		parts.push(this.options.width.trim() ? `宽 ${this.options.width.trim()}` : '原始宽度');
		if (!this.options.keepAspectRatio && this.options.height.trim()) {
			parts.push(`高 ${this.options.height.trim()}`);
		}
		if (this.options.margin.trim()) {
			parts.push(`外边距 ${this.options.margin.trim()}`);
		}
		if (this.options.padding.trim()) {
			parts.push(`内边距 ${this.options.padding.trim()}`);
		}
		parts.push(this.options.borderStyle === 'none'
			? BORDER_STYLE_LABELS.none
			: `边框 ${BORDER_STYLE_LABELS[this.options.borderStyle]}`);
		const summary = parts.join(' · ');
		this.summaryEl.setText(summary);
		this.summaryEl.setAttr('title', summary);
	}

	private buildHtml(): string {
		return buildImageHtmlForSource(this.source, this.options.alt, this.options);
	}

	private updatePreview(): void {
		const html = this.buildHtml();
		this.previewEl.empty();
		const wrapper = this.previewEl.createDiv();
		wrapper.setAttr('style', `text-align: ${this.options.alignment};`);
		const img = wrapper.createEl('img');
		img.draggable = false;
		img.src = this.previewSource;
		img.alt = this.options.alt || this.sourceLabel;
		img.setAttr('style', html.match(/<img[^>]*style="([^"]*)"/)?.[1] ?? 'max-width: 100%; height: auto;');
		renderHighlightedHtml(this.codeEl, html);
		this.syncDisabledState();
		this.updateSummary();
	}
}

export class MetadataModal extends Modal {
	private fileName = '';
	private description = '';
	private keywords = '';
	private customValues: Record<string, string> = {};

	constructor(
		app: App,
		private readonly file: TFile,
		private readonly categoryName: string,
		private readonly customFields: string[],
		private readonly onSubmit: (result: MetadataFormResult) => void,
		existing?: MetadataEntry,
	) {
		super(app);
		this.fileName = existing?.fileName ?? basenameWithoutExtension(file.path);
		this.description = existing?.description ?? '';
		this.keywords = existing?.keywords.join(', ') ?? '';
		this.customValues = { ...(existing?.customFields ?? {}) };
	}

	onOpen(): void {
		this.modalEl.addClass('jxg-dialog');
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('jxg-image-modal');
		contentEl.createEl('h2', { text: '图片元数据' });
		contentEl.createEl('p', { text: `分类：${this.categoryName}` });
		contentEl.createEl('p', { text: `文件：${this.file.path}` });

		new Setting(contentEl)
			.setName('图片名称')
			.setDesc('保存后会同步更新图片文件名，扩展名保持不变。')
			.addText((text) => text.setValue(this.fileName).onChange((value) => {
				this.fileName = value;
			}));

		new Setting(contentEl)
			.setName('简要描述')
			.addTextArea((text) => text.setValue(this.description).onChange((value) => {
				this.description = value;
			}));

		new Setting(contentEl)
			.setName('关键词')
			.setDesc('用逗号或换行分隔')
			.addTextArea((text) => text.setValue(this.keywords).onChange((value) => {
				this.keywords = value;
			}));

		for (const field of this.customFields) {
			new Setting(contentEl)
				.setName(field)
				.addText((text) => text.setValue(this.customValues[field] ?? '').onChange((value) => {
					this.customValues[field] = value;
				}));
		}

		new Setting(contentEl)
			.addButton((button) => button.setButtonText('取消').onClick(() => this.close()))
			.addButton((button) => button
				.setButtonText('保存')
				.setCta()
				.onClick(() => this.submit()));
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private submit(): void {
		this.onSubmit({
			fileName: this.fileName.trim() || basenameWithoutExtension(this.file.path),
			description: this.description.trim(),
			keywords: parseKeywords(this.keywords),
			customFields: this.customValues,
		});
		this.close();
	}
}

/** 与编辑器源码模式一致的 HTML 语法着色：标签、属性、字符串分别用 Obsidian 原生代码变量。 */
function renderHighlightedHtml(container: HTMLElement, html: string): void {
	container.empty();
	container.addClass('jxg-hl');
	const tokenRe = /(<\/?)([a-zA-Z][\w-]*)|(\/?>)|([a-zA-Z_:][\w:.-]*)(=)("[^"]*")|(\s+)|([^<>\s]+)/g;
	let last = 0;
	let match: RegExpExecArray | null;
	const append = (text: string, cls?: string): void => {
		if (!text) {
			return;
		}
		if (cls) {
			container.createSpan({ cls, text });
		} else {
			container.appendText(text);
		}
	};
	while ((match = tokenRe.exec(html)) !== null) {
		if (match.index > last) {
			append(html.slice(last, match.index));
		}
		if (match[1] !== undefined) {
			append(match[1], 'jxg-hl-punct');
			append(match[2] ?? '', 'jxg-hl-tag');
		} else if (match[3] !== undefined) {
			append(match[3], 'jxg-hl-punct');
		} else if (match[4] !== undefined) {
			append(match[4], 'jxg-hl-attr');
			append(match[5] ?? '', 'jxg-hl-op');
			append(match[6] ?? '', 'jxg-hl-string');
		} else if (match[7] !== undefined) {
			append(match[7]);
		} else if (match[8] !== undefined) {
			append(match[8]);
		}
		last = tokenRe.lastIndex;
	}
	if (last < html.length) {
		append(html.slice(last));
	}
}
