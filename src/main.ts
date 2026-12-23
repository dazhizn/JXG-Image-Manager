import { Editor, EditorChange, EditorPosition, MarkdownFileInfo, MarkdownView, Menu, Notice, Plugin, TAbstractFile, TFile, TFolder } from 'obsidian';
import { applyJxgRibbonIcon, registerJxgIcon, JXG_RIBBON_TITLE } from './brand';
import { registerCommands } from './commands';
import { ClassificationDB } from './db';
import { ImageFileManager } from './file-manager';
import { ImageBlockDragHandler } from './image-block-drag';
import { DEFAULT_IMAGE_INSERT_OPTIONS, ImageInsertOptions, buildImageStyles, buildWrapperStyles, getPersistentImageSource, parseImageHtml } from './insert-format';
import { BatchIndexModal, CategoryEditModal, CategorySuggestModal, ImageInsertModal, MetadataModal, confirmAction } from './modals';
import { DEFAULT_CATEGORY, DEFAULT_SETTINGS, JxgImageSettingTab, metadataPathForCategory, normalizeSettings } from './settings';
import { DEFAULT_CATEGORY_NAME, ImageCategory, JxgImageSettings, MetadataEntry, MetadataFormResult, VIEW_TYPE_JXG_IMAGE } from './types';
import { basename, categoryForPath, ensureFolder, findEntryByPath, isImagePath, normalizeVaultPath, pathInFolder } from './utils';
import { JxgImageView } from './view';

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RAW_IMAGE_EMBED_PATTERN = /^(?:!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\([^)\n]+\))$/i;

function rawEmbedFileName(line: string): string | null {
	const trimmed = line.trim();
	const wiki = trimmed.match(/^!\[\[([^\]]+)\]\]$/);
	if (wiki?.[1]) {
		return wiki[1].split('|')[0]?.split('#')[0]?.trim() || null;
	}
	const md = trimmed.match(/^!\[[^\]]*\]\(([^)]+)\)$/);
	if (md?.[1]) {
		return md[1].trim() || null;
	}
	return null;
}

function comparableFileName(value: string): string {
	let decoded = value;
	try {
		decoded = decodeURIComponent(value);
	} catch {
		// keep raw
	}
	return normalizeVaultPath(decoded).split('/').pop()?.toLowerCase() ?? '';
}

export default class JxgImagePlugin extends Plugin {
	settings!: JxgImageSettings;
	db!: ClassificationDB;
	private fileManager!: ImageFileManager;
	private movingPaths = new Set<string>();
	private lastEditorContext: { editor: Editor; filePath: string; cursor: EditorPosition } | null = null;
	private recentPasteContext: { editor: Editor; filePath: string; cursor: EditorPosition; time: number } | null = null;
	private inspectedImagePath: string | null = null;
	private inspectSeq = 0;
	private lastCursorSignature: string | null = null;
	private renderedImageClickAt = 0;
	private editorSnapshots = new WeakMap<Editor, string>();
	private pointerGesture: { x: number; y: number } | null = null;
	private lastDragLikeAt = 0;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.db = new ClassificationDB(this.app.vault);
		this.fileManager = new ImageFileManager(this.app);

		registerJxgIcon();
		this.registerView(VIEW_TYPE_JXG_IMAGE, (leaf) => new JxgImageView(leaf, this));
		const ribbonIconEl = this.addRibbonIcon('image', JXG_RIBBON_TITLE, () => {
			void this.activateView();
		});
		applyJxgRibbonIcon(ribbonIconEl);
		registerCommands(this);
		this.addSettingTab(new JxgImageSettingTab(this.app, this));
		this.registerVaultEvents();
		this.registerFileMenu();
		this.registerEditorTracking();
		this.registerImageHtmlPostProcessor();
		this.app.workspace.onLayoutReady(() => this.captureActiveEditorContext());
	}

	onunload(): void {
		// 不要在此 detach 视图叶子：Obsidian 会因为插件卸载把叶子重置到默认位置。
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings({ ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<JxgImageSettings>) });
	}

	async saveSettings(): Promise<void> {
		this.settings = normalizeSettings(this.settings);
		await this.saveData(this.settings);
		await this.updateDatabaseIndex();
		await this.refreshViews();
	}

	/** 打开本插件设置页（供视图顶栏齿轮按钮调用）。 */
	openSettings(): void {
		const setting = (this.app as unknown as {
			setting?: { open?: () => void; openTabById?: (id: string) => void };
		}).setting;
		setting?.open?.();
		window.setTimeout(() => setting?.openTabById?.(this.manifest.id), 0);
	}

	async activateView(): Promise<void> {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_JXG_IMAGE);
		let leaf = leaves[0];
		if (!leaf) {
			leaf = this.app.workspace.getRightLeaf(false) ?? undefined;
			if (!leaf) {
				return;
			}
			await leaf.setViewState({ type: VIEW_TYPE_JXG_IMAGE, active: true });
		}
		await this.app.workspace.revealLeaf(leaf);
	}

	async processImage(file: TFile, forcePrompt = false, replacePastedLink = false): Promise<void> {
		if (!isImagePath(file.path, this.settings.imageExtensions)) {
			return;
		}
		const existing = await this.db.findByPath(this.settings.categories, file.path);
		if (existing && !forcePrompt) {
			return;
		}

		const chooseCategory = (category: ImageCategory): void => {
			void this.openMetadataModal(file, category, existing?.entry, replacePastedLink);
		};

		if (forcePrompt || this.settings.forceCategorySelection) {
			new CategorySuggestModal(this.app, this.settings.categories, chooseCategory).open();
			return;
		}

		const defaultCategory = this.getDefaultCategory();
		await this.saveMetadataAndMove(file, defaultCategory, {
			fileName: file.basename,
			description: '',
			keywords: [],
			customFields: {},
		}, existing?.entry, replacePastedLink);
	}

	async editJxgImage(file: TFile): Promise<void> {
		const found = await this.db.findByPath(this.settings.categories, file.path);
		const category = found?.category ?? categoryForPath(file.path, this.settings.categories) ?? this.getDefaultCategory();
		await this.openMetadataModal(file, category, found?.entry);
	}

	async moveImageToCategory(file: TFile): Promise<void> {
		const source = await this.db.findByPath(this.settings.categories, file.path);
		new CategorySuggestModal(this.app, this.settings.categories, (target) => {
			void (async () => {
				if (source?.category.name === target.name && pathInFolder(file.path, target.folderPath)) {
					new Notice('图片已经在该分类中。');
					return;
				}
				await this.moveImageFileToCategory(file, target, source?.entry?.fileName);
				new Notice('图片已移动到目标分类。');
			})();
		}, '选择目标分类').open();
	}

	async moveImagesToCategory(paths: string[], target: ImageCategory): Promise<void> {
		for (const path of paths) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) {
				const source = await this.db.findByPath(this.settings.categories, file.path);
				await this.moveImageFileToCategory(file, target, source?.entry?.fileName);
			}
		}
		new Notice(`已移动 ${paths.length} 张图片。`);
	}

	async deleteImageAndMetadata(category: ImageCategory, path: string): Promise<void> {
		await this.db.remove(category, path);
		await this.forgetInsertOptions(path);
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file) {
			await this.app.fileManager.trashFile(file);
		}
		this.movingPaths.delete(path);
		await this.updateDatabaseIndex();
		await this.refreshViews();
	}

	async insertImageLink(path: string): Promise<void> {
		const context = this.getInsertContext();
		if (!context) {
			new Notice('未找到可插入图片的 Markdown 编辑区域。请先打开一篇笔记并在正文中点击插入位置，再点「添加」。');
			throw new Error('No cached Markdown editor');
		}
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			new Notice('图片文件不存在，无法插入。');
			throw new Error('Image file not found');
		}
		const remembered = this.getRememberedInsertOptions(path);
		const existing = this.findExistingImageBlock(path);
		if (existing) {
			// 当前笔记已存在该插件的 HTML 图片块：进入修改模式，回填现有/最近一次参数并原位替换。
			const merged = this.preferRememberedOptions(existing.options, remembered);
			new ImageInsertModal(this.app, {
				source: existing.source,
				previewSource: this.app.vault.getResourcePath(file),
				label: file.path,
				alt: merged.alt || file.basename,
				options: merged,
			}, (html, options) => {
				const editor = existing.editor;
				editor.replaceRange(html, existing.from, existing.to);
				const cursor = editor.offsetToPos(editor.posToOffset(existing.from) + html.length);
				editor.setCursor(cursor);
				this.lastEditorContext = { editor, filePath: existing.filePath, cursor };
				void this.rememberInsertOptions(path, options);
				new Notice('已更新图片格式。');
			}, '更新').open();
			return;
		}
		const initial = remembered ?? { ...DEFAULT_IMAGE_INSERT_OPTIONS, alt: file.basename };
		new ImageInsertModal(this.app, {
			source: getPersistentImageSource(file),
			previewSource: this.app.vault.getResourcePath(file),
			label: file.path,
			alt: file.basename,
			options: initial,
		}, (html, options) => {
			this.insertHtmlAtContext(context, html);
			void this.rememberInsertOptions(path, options);
		}).open();
	}

	private getInsertContext(): { editor: Editor; filePath: string; cursor: EditorPosition } | null {
		const activeMarkdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (activeMarkdownView) {
			return {
				editor: activeMarkdownView.editor,
				filePath: activeMarkdownView.file?.path ?? '',
				cursor: activeMarkdownView.editor.getCursor(),
			};
		}
		// 侧边栏被激活时不会有活动的 MarkdownView；若工作区恰好只有一篇打开的笔记，直接回退到它，
		// 避免重启后或点击侧边栏按钮时因缺少缓存上下文而误报“未找到编辑区域”。
		const fallbackView = this.getSingleOpenMarkdownView();
		if (fallbackView) {
			const context = {
				editor: fallbackView.editor,
				filePath: fallbackView.file?.path ?? '',
				cursor: fallbackView.editor.getCursor(),
			};
			this.lastEditorContext = context;
			return context;
		}
		return this.lastEditorContext;
	}

	private getSingleOpenMarkdownView(): MarkdownView | null {
		const views = this.app.workspace
			.getLeavesOfType('markdown')
			.map((leaf) => leaf.view)
			.filter((view): view is MarkdownView => view instanceof MarkdownView && Boolean(view.file));
		return views.length === 1 ? views[0] ?? null : null;
	}

	/** 统一用于记忆参数与匹配 HTML 引用的小写规范路径键。 */
	private normalizeInsertKey(path: string): string {
		let decoded = path;
		try {
			decoded = decodeURIComponent(path);
		} catch {
			// 非法转义时保留原文
		}
		return normalizeVaultPath(decoded).toLowerCase();
	}

	private getRememberedInsertOptions(path: string): ImageInsertOptions | null {
		const stored = this.settings.imageInsertOptions?.[this.normalizeInsertKey(path)];
		return stored ? { ...DEFAULT_IMAGE_INSERT_OPTIONS, ...stored } : null;
	}

	private async rememberInsertOptions(path: string, options: ImageInsertOptions): Promise<void> {
		const key = this.normalizeInsertKey(path);
		if (!key) {
			return;
		}
		this.settings.imageInsertOptions = {
			...(this.settings.imageInsertOptions ?? {}),
			[key]: { ...options },
		};
		await this.saveData(this.settings);
	}

	private async forgetInsertOptions(path: string): Promise<void> {
		const key = this.normalizeInsertKey(path);
		const stored = this.settings.imageInsertOptions;
		if (!key || !stored || !(key in stored)) {
			return;
		}
		const next = { ...stored };
		delete next[key];
		this.settings.imageInsertOptions = next;
		await this.saveData(this.settings);
	}

	async rememberInsertOptionsForSource(src: string, options: ImageInsertOptions): Promise<void> {
		let decoded = src;
		try {
			decoded = decodeURIComponent(src);
		} catch {
			// 保留原文
		}
		const file = this.app.metadataCache.getFirstLinkpathDest(decoded, '');
		await this.rememberInsertOptions(file instanceof TFile ? file.path : decoded, options);
	}

	/**
	 * 在当前笔记中查找该图片已存在的插件 HTML 块。
	 * 优先返回光标所在的块，否则返回最后插入的匹配块；找不到则视为首次插入。
	 */
	private findExistingImageBlock(path: string): { editor: Editor; filePath: string; from: EditorPosition; to: EditorPosition; source: string; options: ImageInsertOptions } | null {
		const target = this.normalizeInsertKey(path);
		if (!target) {
			return null;
		}
		const candidates: Array<{ editor: Editor; filePath: string }> = [];
		const active = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (active) {
			candidates.push({ editor: active.editor, filePath: active.file?.path ?? '' });
		}
		if (this.lastEditorContext && (!active || this.lastEditorContext.editor !== active.editor)) {
			candidates.push({ editor: this.lastEditorContext.editor, filePath: this.lastEditorContext.filePath });
		}
		for (const candidate of candidates) {
			let text: string;
			try {
				text = candidate.editor.getValue();
			} catch {
				continue;
			}
			const blocks: Array<{ from: number; to: number; source: string; options: ImageInsertOptions }> = [];
			for (const match of text.matchAll(/<div\b[^>]*>\s*<img\b[^>]*>\s*<\/div>/gi)) {
				if (match.index === undefined) {
					continue;
				}
				const parsed = parseImageHtml(match[0]);
				if (!parsed || this.normalizeInsertKey(parsed.src) !== target) {
					continue;
				}
				blocks.push({ from: match.index, to: match.index + match[0].length, source: parsed.src, options: parsed.options });
			}
			if (blocks.length === 0) {
				continue;
			}
			let cursorOffset = -1;
			try {
				cursorOffset = candidate.editor.posToOffset(candidate.editor.getCursor());
			} catch {
				cursorOffset = -1;
			}
			const chosen = blocks.find((block) => cursorOffset >= block.from && cursorOffset <= block.to) ?? blocks[blocks.length - 1];
			if (!chosen) {
				continue;
			}
			return {
				editor: candidate.editor,
				filePath: candidate.filePath,
				from: candidate.editor.offsetToPos(chosen.from),
				to: candidate.editor.offsetToPos(chosen.to),
				source: chosen.source,
				options: chosen.options,
			};
		}
		return null;
	}

	/** HTML 样式与记忆参数一致时，用记忆值补齐 HTML 无法表达的隐藏项（如无边框时的边框宽度/颜色）。 */
	private preferRememberedOptions(parsed: ImageInsertOptions, remembered: ImageInsertOptions | null): ImageInsertOptions {
		if (!remembered) {
			return parsed;
		}
		const same =
			buildImageStyles(parsed) === buildImageStyles(remembered) &&
			buildWrapperStyles(parsed.alignment) === buildWrapperStyles(remembered.alignment) &&
			parsed.alt === remembered.alt;
		return same ? remembered : parsed;
	}

	private insertHtmlAtContext(context: { editor: Editor; filePath: string; cursor: EditorPosition }, html: string): void {
		if (!html.trim()) {
			new Notice('插入内容为空。');
			return;
		}
		// HTML 必须作为独立块并与光标分离，Obsidian 才会立即渲染图片；
		// 否则光标停在 HTML 内，需要手动回车才渲染。
		// 若光标落在已有图片 HTML 块内，则改为插到该块之后，避免破坏已有块。
		let cursor = context.cursor;
		try {
			const offset = context.editor.posToOffset(cursor);
			for (const match of context.editor.getValue().matchAll(/<div\b[^>]*>\s*<img\b[^>]*>\s*<\/div>/gi)) {
				if (match.index === undefined) {
					continue;
				}
				const end = match.index + match[0].length;
				if (offset >= match.index && offset < end) {
					cursor = context.editor.offsetToPos(end);
					break;
				}
			}
		} catch {
			// 无法计算偏移时沿用原光标
		}
		const lineText = context.editor.getLine(cursor.line) ?? '';
		const before = lineText.slice(0, cursor.ch);
		const after = lineText.slice(cursor.ch);
		const leading = before.trim().length > 0 ? '\n' : '';
		const trailing = after.trim().length > 0 ? '\n\n' : '\n';
		const inserted = leading + html + trailing;
		context.editor.replaceRange(inserted, cursor);

		const htmlLineCount = html.split('\n').length;
		const leadingLineCount = leading ? 1 : 0;
		const nextCursor: EditorPosition = { line: cursor.line + leadingLineCount + htmlLineCount, ch: 0 };
		context.editor.setCursor(nextCursor);
		this.lastEditorContext = { editor: context.editor, filePath: context.filePath, cursor: nextCursor };
		new Notice('图片 HTML 已插入到最近的 Markdown 光标位置。');
	}

	private openInsertModalForPastedImage(file: TFile, originalPath: string): void {
		const context = this.lastEditorContext;
		if (!context) {
			return;
		}
		ImageInsertModal.forFile(this.app, file, (html, options) => {
			if (this.replacePastedMarkdownImage(context, originalPath, html)) {
				new Notice('已将粘贴图片链接替换为 HTML 图片。');
			} else {
				this.insertHtmlAtContext(context, html);
			}
			void this.rememberInsertOptions(file.path, options);
		}).open();
	}

	private replacePastedMarkdownImage(context: { editor: Editor; filePath: string; cursor: EditorPosition }, originalPath: string, html: string): boolean {
		const text = context.editor.getValue();
		const normalizedPath = normalizeVaultPath(originalPath);
		const fileName = basename(originalPath);
		const names = [...new Set([normalizedPath, fileName, encodeURI(normalizedPath), encodeURI(fileName)])].map((item) => escapeRegExp(item));
		const pattern = new RegExp(`!\\[[^\\]]*\\]\\((?:${names.join('|')})\\)|!\\[\\[(?:${names.join('|')})(?:\\|[^\\]]*)?\\]\\]`, 'g');
		let match: RegExpExecArray | null = null;
		let lastMatch: RegExpExecArray | null = null;
		while ((match = pattern.exec(text)) !== null) {
			lastMatch = match;
		}
		if (!lastMatch || lastMatch.index === undefined) {
			return false;
		}
		const from = context.editor.offsetToPos(lastMatch.index);
		const to = context.editor.offsetToPos(lastMatch.index + lastMatch[0].length);
		context.editor.replaceRange(html, from, to);
		return true;
	}

	async addCategory(category: ImageCategory): Promise<void> {
		const normalized = {
			...category,
			folderPath: normalizeVaultPath(category.folderPath),
			metadataPath: normalizeVaultPath(category.metadataPath),
		};
		await ensureFolder(this.app.vault, normalized.folderPath);
		this.settings.categories.push(normalized);
		await this.saveSettings();
	}

	async createCategory(): Promise<void> {
		return new Promise((resolve) => {
			new CategoryEditModal(this.app, '新增分类', (category) => {
				void (async () => {
					if (!category.name) {
						new Notice('分类名称不能为空。');
						resolve();
						return;
					}
					if (this.settings.categories.some((item) => item.name === category.name)) {
						new Notice('分类名称已存在。');
						resolve();
						return;
					}
					await this.addCategory({
						...category,
						folderPath: category.folderPath || `_images/${category.name}`,
						metadataPath: category.metadataPath || metadataPathForCategory(category.name),
					});
					resolve();
				})();
			}).open();
		});
	}

	async updateCategory(oldName: string, updated: ImageCategory): Promise<void> {
		const current = this.settings.categories.find((category) => category.name === oldName);
		if (!current) {
			return;
		}
		const next = {
			...updated,
			name: current.isDefault ? DEFAULT_CATEGORY_NAME : updated.name,
			folderPath: normalizeVaultPath(updated.folderPath),
			metadataPath: normalizeVaultPath(updated.metadataPath),
			isDefault: current.isDefault,
		};
		const store = await this.db.load(current);
		const migratedStore: Record<string, MetadataEntry> = {};
		for (const [path, entry] of Object.entries(store)) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile && current.folderPath !== next.folderPath) {
				const moved = await this.moveFile(file, next);
				if (moved) {
					migratedStore[moved.path] = { ...entry, lastModified: new Date().toISOString() };
				}
			} else {
				migratedStore[path] = entry;
			}
		}
		await this.db.save(next, migratedStore);
		if (current.metadataPath !== next.metadataPath) {
			await this.db.save(current, {});
		}
		this.settings.categories = this.settings.categories.map((category) => category.name === oldName ? next : category);
		await this.saveSettings();
	}

	async deleteCategory(name: string, mode: 'default' | 'metadata' | 'files'): Promise<void> {
		const category = this.settings.categories.find((item) => item.name === name);
		if (!category || category.isDefault) {
			new Notice('默认分类不可删除。');
			return;
		}
		const store = await this.db.load(category);
		if (mode === 'default') {
			const defaultCategory = this.getDefaultCategory();
			for (const [path, entry] of Object.entries(store)) {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (file instanceof TFile) {
					const moved = await this.moveFile(file, defaultCategory);
					if (moved) {
						await this.db.upsert(defaultCategory, moved.path, { ...entry, lastModified: new Date().toISOString() });
					}
				}
			}
		} else if (mode === 'files') {
			const confirmed = await confirmAction(this.app, '删除分类图片', '确认删除该分类下所有图片？此操作不可撤销。', '删除');
			if (!confirmed) {
				return;
			}
			for (const path of Object.keys(store)) {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (file) {
					await this.app.fileManager.trashFile(file);
				}
			}
		}
		await this.db.save(category, {});
		this.settings.categories = this.settings.categories.filter((item) => item.name !== name);
		await this.saveSettings();
	}

	/**
	 * 拖拽兜底：任何手势（拖图片、从文件列表拖、块手柄拖等）导致编辑器新增了
	 * 指向笔记内已存在 HTML 图片块的原始嵌入行（![[xx.png]] / ![](path)）时，
	 * 自动移除这些新增行，只保留原有 HTML 块。
	 */
	private stripStrayRawImageEmbeds(editor: Editor): void {
		const previous = this.editorSnapshots.get(editor);
		const current = editor.getValue();
		this.editorSnapshots.set(editor, current);
		if (previous === undefined || previous === current) {
			return;
		}
		if (Date.now() - this.lastDragLikeAt > 3000) {
			return;
		}
		const countEmbeds = (text: string): Map<string, number> => {
			const counts = new Map<string, number>();
			for (const line of text.split('\n')) {
				const trimmed = line.trim();
				if (RAW_IMAGE_EMBED_PATTERN.test(trimmed)) {
					counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
				}
			}
			return counts;
		};
		const beforeCounts = countEmbeds(previous);
		const lines = current.split('\n');
		const htmlNames = new Set<string>();
		for (const match of current.matchAll(/<img\b[^>]*?(?:data-jxg-image-src|src)=["']([^"']+)["'][^>]*>/gi)) {
			const name = comparableFileName(match[1] ?? '');
			if (name) {
				htmlNames.add(name);
			}
		}
		if (htmlNames.size === 0) {
			return;
		}
		const seen = new Map<string, number>();
		const removeIndexes: number[] = [];
		for (let index = 0; index < lines.length; index++) {
			const trimmed = (lines[index] ?? '').trim();
			if (!RAW_IMAGE_EMBED_PATTERN.test(trimmed)) {
				continue;
			}
			const usage = (seen.get(trimmed) ?? 0) + 1;
			seen.set(trimmed, usage);
			if (usage <= (beforeCounts.get(trimmed) ?? 0)) {
				continue;
			}
			const fileName = rawEmbedFileName(trimmed);
			if (fileName && htmlNames.has(comparableFileName(fileName))) {
				removeIndexes.push(index);
			}
		}
		if (removeIndexes.length === 0) {
			return;
		}
		const changes: EditorChange[] = [];
		for (let i = removeIndexes.length - 1; i >= 0; i--) {
			const index = removeIndexes[i] ?? 0;
			const from = { line: index, ch: 0 };
			const to = index + 1 < lines.length ? { line: index + 1, ch: 0 } : { line: index, ch: (lines[index] ?? '').length };
			changes.push({ from, to, text: '' });
		}
		editor.transaction({ changes });
		this.editorSnapshots.set(editor, editor.getValue());
	}

	private registerEditorTracking(): void {
		// 记录任何指针拖拽手势（不限于插件图片），用于识别拖放后意外插入的原始图片嵌入。
		this.registerDomEvent(activeDocument, 'pointerdown', (event: PointerEvent) => {
			this.pointerGesture = { x: event.clientX, y: event.clientY };
		}, true);
		this.registerDomEvent(activeDocument, 'pointermove', (event: PointerEvent) => {
			const gesture = this.pointerGesture;
			if (!gesture || event.buttons === 0) {
				this.pointerGesture = null;
				return;
			}
			if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 24) {
				this.pointerGesture = null;
				this.lastDragLikeAt = Date.now();
			}
		}, true);
		this.registerDomEvent(activeDocument, 'pointerup', () => {
			this.pointerGesture = null;
		}, true);
		this.registerDomEvent(activeDocument, 'pointercancel', () => {
			this.pointerGesture = null;
		}, true);
		this.registerDomEvent(activeDocument.defaultView ?? window, 'drop', () => {
			this.lastDragLikeAt = Date.now();
		}, true);
		this.registerDomEvent(activeDocument, 'paste', () => {
			const markdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (!markdownView) {
				return;
			}
			this.recentPasteContext = {
				editor: markdownView.editor,
				filePath: markdownView.file?.path ?? '',
				cursor: markdownView.editor.getCursor(),
				time: Date.now(),
			};
		});

		this.registerEvent(this.app.workspace.on('editor-change', (editor: Editor, info: MarkdownView | MarkdownFileInfo) => {
			const filePath = info.file?.path ?? '';
			this.lastEditorContext = {
				editor,
				filePath,
				cursor: editor.getCursor(),
			};
			this.stripStrayRawImageEmbeds(editor);
			this.syncInspectedImage(editor);
		}));

		this.registerEvent(this.app.workspace.on('active-leaf-change', () => {
			this.captureActiveEditorContext();
		}));
		this.registerDomEvent(activeDocument, 'mouseup', () => {
			this.captureActiveEditorContext();
			// 实时预览点击图片块时，光标可能在 mouseup 之后才落到源码行，补两次延迟同步。
			window.setTimeout(() => this.captureActiveEditorContext(), 60);
		});
		this.registerDomEvent(activeDocument, 'keyup', () => this.captureActiveEditorContext());
		this.registerDomEvent(activeDocument, 'selectionchange', () => this.scheduleSelectionSync());
		// 兜底轮询：部分光标移动（点击 HTML 块切换源码、模态框替换后）不一定触发
		// editor-change/selectionchange，定时比对光标所在行文本，变化即同步高亮。
		this.registerInterval(window.setInterval(() => this.pollEditorCursor(), 300));

		// 拖动已渲染的插件图片时，移动现有 HTML 块（保留当前状态），不新增原始图片。
		// 指针事件自建拖拽；dragstart 捕获阶段一律拦截，避免 Obsidian 把图片拖出成 ![[xx.png]]。
		const dragHandler = new ImageBlockDragHandler(this.app);
		const dragWin = activeDocument.defaultView ?? window;
		this.registerDomEvent(dragWin, 'pointerdown', (event) => dragHandler.handlePointerDown(event), true);
		this.registerDomEvent(dragWin, 'dragstart', (event) => dragHandler.handleDragStart(event), true);
		this.registerDomEvent(dragWin, 'drop', (event) => dragHandler.handleAnyDrop(event), true);
		this.registerDomEvent(dragWin, 'click', (event) => dragHandler.handleClickCapture(event), true);
		// 捕获阶段监听 mousedown：实时预览点击图片会立即切换为源码并重建 DOM，
		// 普通 click 监听可能来不及触发，这里在 DOM 替换前先记录图片路径。
		this.registerDomEvent(activeDocument, 'mousedown', (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof HTMLElement)) {
				return;
			}
			const img = target.closest<HTMLImageElement>('img[data-jxg-image-src]');
			const source = img?.getAttribute('data-jxg-image-src');
			if (source) {
				this.highlightImageFromDom(source);
			}
		}, true);
	}

	private selectionSyncTimer: number | null = null;

	private scheduleSelectionSync(): void {
		if (this.selectionSyncTimer !== null) {
			window.clearTimeout(this.selectionSyncTimer);
		}
		this.selectionSyncTimer = window.setTimeout(() => {
			this.selectionSyncTimer = null;
			this.captureActiveEditorContext();
		}, 120);
	}

	private captureActiveEditorContext(): void {
		const markdownView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!markdownView) {
			return;
		}
		this.lastEditorContext = {
			editor: markdownView.editor,
			filePath: markdownView.file?.path ?? '',
			cursor: markdownView.editor.getCursor(),
		};
		this.syncInspectedImage(markdownView.editor);
	}

	/** 光标/选区所在文本：有选区取选区，否则取光标所在整行。 */
	private getEditorFocusText(editor: Editor): string {
		const selected = editor.getSelection();
		if (selected.trim()) {
			return selected;
		}
		return editor.getLine(editor.getCursor().line) ?? '';
	}

	/** 定时兜底：仅当光标所在行/选区文本变化时才同步，避免干扰阅读视图点击图片产生的高亮。 */
	private pollEditorCursor(): void {
		try {
			const active = this.app.workspace.getActiveViewOfType(MarkdownView);
			let editor: Editor | null = active?.editor ?? this.lastEditorContext?.editor ?? null;
			if (!editor) {
				const leaf = this.app.workspace.getLeavesOfType('markdown').find((item) => item.view instanceof MarkdownView);
				if (leaf && leaf.view instanceof MarkdownView) {
					editor = leaf.view.editor;
				}
			}
			if (!editor) {
				return;
			}
			const text = this.getEditorFocusText(editor);
			if (text === this.lastCursorSignature) {
				return;
			}
			this.lastCursorSignature = text;
			this.syncInspectedImage(editor);
		} catch {
			// 编辑器已销毁时忽略
		}
	}

	/** 光标/选区位于笔记内图片块时，通知右侧视图高亮对应图片卡片。 */
	private syncInspectedImage(editor: Editor): void {
		const text = this.getEditorFocusText(editor);
		this.lastCursorSignature = text;
		const path = this.extractImagePath(text);
		if (path === null && Date.now() - this.renderedImageClickAt < 600) {
			// 点击渲染后的图片会触发光标同步，短时保留点击产生的高亮。
			return;
		}
		if (path === this.inspectedImagePath) {
			return;
		}
		this.applyInspectedPath(path);
	}

	/** 每次状态变化都带递增序号，异步结果只在仍是最新请求时生效。 */
	private applyInspectedPath(path: string | null): void {
		this.inspectedImagePath = path;
		const seq = ++this.inspectSeq;
		void this.notifyInspectedImage(path, seq);
	}

	private extractImagePath(text: string): string | null {
		const patterns = [
			/data-jxg-image-src=["']([^"']+)["']/i,
			/<img[^>]*\ssrc=["']([^"']+)["']/i,
			/!\[[^\]]*\]\(([^)]+)\)/,
			/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/,
		];
		for (const pattern of patterns) {
			const match = text.match(pattern);
			if (!match?.[1]) {
				continue;
			}
			let raw = match[1].trim();
			const spaceIndex = raw.search(/\s/);
			if (spaceIndex > 0) {
				raw = raw.slice(0, spaceIndex);
			}
			try {
				raw = decodeURIComponent(raw);
			} catch {
				// 非法转义时保留原文
			}
			const normalized = normalizeVaultPath(raw);
			if (normalized) {
				return normalized;
			}
		}
		return null;
	}

	private async notifyInspectedImage(path: string | null, seq: number): Promise<void> {
		let resolved: string | null = null;
		if (path) {
			// 用与视图一致的容错匹配（解码/大小写/唯一文件名兜底）解析为元数据真实路径。
			const entries = await this.db.allEntries(this.settings.categories);
			const target = findEntryByPath(entries, path);
			resolved = target ? target.path : null;
		}
		// 异步期间已有更新的同步请求时丢弃过期结果。
		if (seq !== this.inspectSeq) {
			return;
		}
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_JXG_IMAGE)) {
			if (leaf.view instanceof JxgImageView) {
				await leaf.view.setInspectedPath(resolved);
			}
		}
	}

	private registerImageHtmlPostProcessor(): void {
		this.registerMarkdownPostProcessor((el, ctx) => {
			for (const img of Array.from(el.querySelectorAll<HTMLImageElement>('img[data-jxg-image-src]'))) {
				const source = img.getAttribute('data-jxg-image-src');
				if (!source) {
					continue;
				}
				const file = this.app.metadataCache.getFirstLinkpathDest(decodeURI(source), ctx.sourcePath);
				if (file instanceof TFile) {
					img.src = this.app.vault.getResourcePath(file);
				}
				img.draggable = false;
				// 点击已渲染的图片时直接联动右侧高亮（阅读视图/实时预览均生效）。
				img.addEventListener('click', () => {
					this.highlightImageFromDom(source);
				});
			}
		});
	}

	private highlightImageFromDom(source: string): void {
		let raw = source;
		try {
			raw = decodeURIComponent(source);
		} catch {
			// 保留原文
		}
		const normalized = normalizeVaultPath(raw);
		if (!normalized) {
			return;
		}
		this.renderedImageClickAt = Date.now();
		// 每次点击都重新通知，确保右侧视图重建或切换后仍能定位。
		this.applyInspectedPath(normalized);
	}

	private registerFileMenu(): void {
		this.registerEvent(this.app.workspace.on('file-menu', (menu: Menu, file: TAbstractFile) => {
			if (!(file instanceof TFolder)) {
				return;
			}
			menu.addItem((item) => {
				item
					.setTitle('建立图片索引')
					.setIcon('image-plus')
					.onClick(() => {
						void this.openBatchIndexModal(file);
					});
			});
		}));
	}

	private shouldReplacePastedLink(): boolean {
		const context = this.recentPasteContext;
		if (!context || Date.now() - context.time > 10000) {
			return false;
		}
		this.lastEditorContext = {
			editor: context.editor,
			filePath: context.filePath,
			cursor: context.cursor,
		};
		return true;
	}

	private registerVaultEvents(): void {
		this.registerEvent(this.app.vault.on('create', (file) => {
			if (file instanceof TFile && isImagePath(file.path, this.settings.imageExtensions) && !this.movingPaths.has(file.path)) {
				void this.processImage(file, false, this.shouldReplacePastedLink());
			}
		}));

		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			if (file instanceof TFile && isImagePath(file.path, this.settings.imageExtensions)) {
				void this.handleRename(file, oldPath);
			}
		}));

		this.registerEvent(this.app.vault.on('delete', (file) => {
			if (file instanceof TFolder) {
				void this.handleFolderDelete(file.path);
				return;
			}
			if (file instanceof TFile && isImagePath(file.path, this.settings.imageExtensions)) {
				void this.handleDelete(file);
			}
		}));
	}

	private async openBatchIndexModal(folder: TFolder): Promise<void> {
		const managed = new Set((await this.db.allEntries(this.settings.categories)).map((entry) => entry.path));
		const folderPrefix = folder.path ? `${folder.path}/` : '';
		const files = this.app.vault.getFiles().filter((file) => file.path.startsWith(folderPrefix) && isImagePath(file.path, this.settings.imageExtensions) && !managed.has(file.path));
		if (files.length === 0) {
			new Notice('当前文件夹下没有未索引图片。');
			return;
		}
		new BatchIndexModal(this.app, files, this.settings.categories, (result) => {
			void this.batchIndexImages(result);
		}).open();
	}

	private async batchIndexImages(result: import('./types').BatchIndexResult): Promise<void> {
		for (const item of result.files) {
			await this.saveMetadataAndMove(item.file, result.category, {
				fileName: item.fileName,
				description: result.description,
				keywords: result.keywords,
				customFields: {},
			});
		}
		new Notice(`已为 ${result.files.length} 张图片建立索引。`);
	}

	private async openMetadataModal(file: TFile, category: ImageCategory, existing?: MetadataEntry, replacePastedLink = false): Promise<void> {
		new MetadataModal(this.app, file, category.name, this.settings.customFields, (result) => {
			void this.saveMetadataAndMove(file, category, result, existing, replacePastedLink);
		}, existing).open();
	}

	private async saveMetadataAndMove(file: TFile, category: ImageCategory, result: MetadataFormResult, existing?: MetadataEntry, replacePastedLink = false): Promise<void> {
		const originalPath = file.path;
		const moved = await this.moveFile(file, category, result.fileName);
		if (!moved) {
			return;
		}
		const source = await this.db.findByPath(this.settings.categories, originalPath);
		if (source && source.category.name !== category.name) {
			await this.db.remove(source.category, originalPath);
		} else if (originalPath !== moved.path) {
			const oldCategory = categoryForPath(originalPath, this.settings.categories) ?? category;
			await this.db.remove(oldCategory, originalPath);
		}
		await this.db.upsert(category, moved.path, this.createEntry(result, existing));
		if (originalPath !== moved.path) {
			await this.updateImageHtmlReferences(originalPath, moved.path);
		}
		if (this.settings.cleanupEmptyFolders && originalPath !== moved.path) {
			await this.fileManager.cleanupEmptyFolder(originalPath);
		}
		await this.updateDatabaseIndex();
		await this.refreshViews();
		if (replacePastedLink) {
			this.openInsertModalForPastedImage(moved, originalPath);
		}
		new Notice('图片元数据已保存。');
	}

	private createEntry(result: MetadataFormResult, existing?: MetadataEntry): MetadataEntry {
		const now = new Date().toISOString();
		return {
			fileName: result.fileName,
			description: result.description,
			keywords: result.keywords,
			dateAdded: existing?.dateAdded ?? now,
			lastModified: now,
			customFields: result.customFields,
		};
	}

	private async moveImageFileToCategory(file: TFile, target: ImageCategory, targetBaseName?: string): Promise<TFile | null> {
		const originalPath = file.path;
		const source = await this.db.findByPath(this.settings.categories, originalPath);
		const moved = await this.moveFile(file, target, targetBaseName);
		if (!moved) {
			return null;
		}
		const entry = source?.entry ?? this.createEntry({ fileName: moved.basename, description: '', keywords: [], customFields: {} }, undefined);
		if (source) {
			await this.db.remove(source.category, originalPath);
		}
		await this.db.upsert(target, moved.path, { ...entry, fileName: targetBaseName ?? entry.fileName, lastModified: new Date().toISOString() });
		if (originalPath !== moved.path) {
			await this.updateImageHtmlReferences(originalPath, moved.path);
		}
		await this.updateDatabaseIndex();
		await this.refreshViews();
		return moved;
	}

	private async moveFile(file: TFile, category: ImageCategory, targetBaseName?: string): Promise<TFile | null> {
		this.movingPaths.add(file.path);
		try {
			const moved = await this.fileManager.moveToCategory(file, category, this.settings.conflictStrategy, targetBaseName);
			if (moved) {
				this.movingPaths.add(moved.path);
			}
			return moved;
		} finally {
			window.setTimeout(() => this.movingPaths.clear(), 1000);
		}
	}

	private async updateImageHtmlReferences(oldPath: string, newPath: string): Promise<void> {
		const oldKey = this.normalizeInsertKey(oldPath);
		const newKey = this.normalizeInsertKey(newPath);
		if (oldKey !== newKey) {
			const stored = this.settings.imageInsertOptions?.[oldKey];
			if (stored) {
				const next = { ...this.settings.imageInsertOptions };
				delete next[oldKey];
				next[newKey] = stored;
				this.settings.imageInsertOptions = next;
				await this.saveData(this.settings);
			}
		}
		const oldEncoded = encodeURI(normalizeVaultPath(oldPath));
		const newEncoded = encodeURI(normalizeVaultPath(newPath));
		for (const file of this.app.vault.getMarkdownFiles()) {
			const content = await this.app.vault.read(file);
			const updated = content.split(oldEncoded).join(newEncoded);
			if (updated !== content) {
				await this.app.vault.modify(file, updated);
			}
		}
	}

	private async handleRename(file: TFile, oldPath: string): Promise<void> {
		if (this.movingPaths.has(oldPath) || this.movingPaths.has(file.path)) {
			return;
		}
		const source = await this.db.findByPath(this.settings.categories, oldPath);
		if (!source) {
			return;
		}
		const targetCategory = categoryForPath(file.path, this.settings.categories) ?? source.category;
		if (targetCategory.name === source.category.name) {
			await this.db.renameKey(source.category, oldPath, file.path);
		} else {
			await this.db.moveEntry(source.category, targetCategory, oldPath, file.path);
		}
		await this.updateImageHtmlReferences(oldPath, file.path);
		await this.updateDatabaseIndex();
		await this.refreshViews();
	}

	private async handleDelete(file: TAbstractFile): Promise<void> {
		const path = file.path;
		await this.forgetInsertOptions(path);
		const found = await this.db.findByPath(this.settings.categories, path);
		if (found) {
			// 分类文件夹已不存在时不再回写元数据，避免重新创建已删除的文件夹。
			if (this.app.vault.getAbstractFileByPath(found.category.folderPath) instanceof TFolder) {
				await this.db.remove(found.category, path);
			}
			await this.updateDatabaseIndex();
			await this.refreshViews();
		}
	}

	/** 左侧文件列表删除文件夹后，同步移除对应分类（含被删除父文件夹下的子分类）。 */
	private async handleFolderDelete(deletedPath: string): Promise<void> {
		const normalized = normalizeVaultPath(deletedPath).toLowerCase();
		if (!normalized) {
			return;
		}
		const removed = this.settings.categories.filter((category) => {
			if (category.isDefault) {
				return false;
			}
			const folder = normalizeVaultPath(category.folderPath).toLowerCase();
			return folder === normalized || folder.startsWith(`${normalized}/`);
		});
		if (removed.length === 0) {
			return;
		}
		const removedFolders = removed.map((category) => normalizeVaultPath(category.folderPath).toLowerCase());
		this.settings.categories = this.settings.categories.filter((category) => !removed.includes(category));
		const options = this.settings.imageInsertOptions ?? {};
		const nextOptions: typeof options = {};
		for (const [key, value] of Object.entries(options)) {
			const lower = normalizeVaultPath(key).toLowerCase();
			if (removedFolders.some((folder) => lower.startsWith(`${folder}/`))) {
				continue;
			}
			nextOptions[key] = value;
		}
		this.settings.imageInsertOptions = nextOptions;
		await this.saveSettings();
		await this.updateDatabaseIndex();
		await this.refreshViews();
		new Notice(`已同步移除分类：${removed.map((category) => category.name).join('、')}`);
	}

	private async updateDatabaseIndex(): Promise<void> {
		await this.db.saveDatabaseIndex(this.settings.categories);
	}

	private getDefaultCategory(): ImageCategory {
		return this.settings.categories.find((item) => item.isDefault) ?? this.settings.categories[0] ?? DEFAULT_CATEGORY;
	}

	private async refreshViews(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_JXG_IMAGE)) {
			if (leaf.view instanceof JxgImageView) {
				await leaf.view.refresh();
			}
		}
	}
}
