import { ItemView, Menu, Notice, setIcon, TFile, WorkspaceLeaf } from 'obsidian';
import { JXG_BRAND_ICON_ID, JXG_PLUGIN_TITLE } from './brand';
import { ClassificationDB } from './db';
import { CategorySuggestModal, ConfirmModal } from './modals';
import { CategorizedEntry, ImageCategory, JxgImageSettings, VIEW_TYPE_JXG_IMAGE } from './types';
import { findEntryByPath } from './utils';

export interface ViewHost {
	settings: JxgImageSettings;
	db: ClassificationDB;
	editJxgImage(file: TFile): Promise<void>;
	moveImageToCategory(file: TFile): Promise<void>;
	moveImagesToCategory(paths: string[], target: ImageCategory): Promise<void>;
	deleteImageAndMetadata(category: ImageCategory, path: string): Promise<void>;
	insertImageLink(path: string): Promise<void>;
	createCategory(): Promise<void>;
	openSettings(): void;
}

export class JxgImageView extends ItemView {
	private currentCategory: string | null = null;
	private searchText = '';
	private keywordText = '';
	private draftSearchText = '';
	private draftKeywordText = '';
	private selectedPaths = new Set<string>();
	private isSearching = false;
	private inspectedPath: string | null = null;
	private pendingScrollToInspected = false;
	private inspectSeq = 0;
	private rendering = false;
	private renderQueued = false;

	constructor(leaf: WorkspaceLeaf, private readonly host: ViewHost) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_JXG_IMAGE;
	}

	getDisplayText(): string {
		return JXG_PLUGIN_TITLE;
	}

	getIcon(): string {
		return JXG_BRAND_ICON_ID;
	}

	async onOpen(): Promise<void> {
		await this.render();
	}

	async refresh(): Promise<void> {
		await this.render();
	}

	/**
	 * 笔记中选中的图片变化时同步右侧高亮：
	 * - 外层分类文件夹视图：保持外层，高亮图片所属的分类文件夹卡片；
	 * - 分类内图片列表：高亮对应图片卡片，若不在当前分类则自动切换分类；
	 * - 外层搜索结果：目标不在结果中时清空搜索，回到分类文件夹高亮。
	 */
	async setInspectedPath(path: string | null): Promise<void> {
		// 序号守卫：异步读取元数据期间若有更新的高亮请求，过期请求直接放弃，
		// 避免旧请求晚到把最新分类/图片高亮覆盖回去。
		const seq = ++this.inspectSeq;
		if (path === null && this.inspectedPath === null) {
			return;
		}
		this.inspectedPath = path;
		if (path) {
			const entries = await this.host.db.allEntries(this.host.settings.categories);
			if (seq !== this.inspectSeq) {
				return;
			}
			const target = findEntryByPath(entries, path);
			if (!target) {
				this.inspectedPath = null;
				await this.render();
				return;
			}
			// 统一为元数据中的真实路径，保证后续卡片/文件夹匹配一致。
			this.inspectedPath = target.path;
			if (this.currentCategory !== null && this.currentCategory !== target.category.name) {
				this.currentCategory = target.category.name;
				this.selectedPaths.clear();
				this.searchText = '';
				this.keywordText = '';
				this.draftSearchText = '';
				this.draftKeywordText = '';
			} else if (this.currentCategory === null && (this.searchText || this.keywordText)) {
				const matched = this.filterEntries(entries);
				if (!matched.some((item) => item.path === target.path)) {
					this.clearSearch();
				}
			}
			this.pendingScrollToInspected = true;
		}
		await this.render();
	}

	/** 串行化渲染：渲染进行中再次触发时只补排一次，避免多次异步渲染交叉清空/覆盖 DOM。 */
	private async render(): Promise<void> {
		if (this.rendering) {
			this.renderQueued = true;
			return;
		}
		this.rendering = true;
		try {
			do {
				this.renderQueued = false;
				await this.renderOnce();
			} while (this.renderQueued);
		} finally {
			this.rendering = false;
		}
	}

	private async renderOnce(): Promise<void> {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('jxg-image-view');
		contentEl.addClass('jxg-image-manager-view');

		const header = contentEl.createDiv({ cls: 'jxg-image-sticky-header' });
		this.renderBrandHeader(header);
		const body = contentEl.createDiv({ cls: 'jxg-image-body' });

		const entries = await this.host.db.allEntries(this.host.settings.categories);

		// 分类被删除或改名后，当前选中分类失效时回到分类文件夹列表。
		if (this.currentCategory !== null && !this.host.settings.categories.some((category) => category.name === this.currentCategory)) {
			this.currentCategory = null;
			this.selectedPaths.clear();
		}

		if (this.currentCategory === null) {
			// 外层：搜索/操作栏固定在顶部；搜索后展示跨分类结果，否则展示分类文件夹网格。
			if (this.searchText || this.keywordText) {
				const matched = this.filterEntries(entries);
				this.renderControls(header, entries);
				this.renderContextBar(body, matched, '全部图片搜索结果', () => {
					this.clearSearch();
					void this.render();
				});
				this.renderEntryList(body, matched, '没有匹配的图片。');
				return;
			}
			this.renderControls(header, entries);
			this.renderFolderGrid(body, entries);
			return;
		}

		const filtered = this.filterEntries(entries);
		this.renderControls(header, entries);
		this.renderContextBar(body, filtered, this.currentCategory, () => {
			this.currentCategory = null;
			this.selectedPaths.clear();
			void this.render();
		});
		this.renderEntryList(body, filtered, '该分类下暂无匹配图片。');
	}

	/** 顶栏品牌区：与 GPT Image 助手侧栏同步（渐变图标 + 标题 + 副标题 + 设置入口）。 */
	private renderBrandHeader(header: HTMLElement): void {
		const row = header.createDiv({ cls: 'jxg-image-header' });
		const brand = row.createDiv({ cls: 'jxg-image-brand' });
		const logo = brand.createSpan({ cls: 'jxg-image-brand-logo' });
		setIcon(logo, JXG_BRAND_ICON_ID);
		const text = brand.createDiv({ cls: 'jxg-image-brand-text' });
		text.createDiv({ cls: 'jxg-image-brand-title', text: JXG_PLUGIN_TITLE });
		text.createDiv({ cls: 'jxg-image-brand-subtitle', text: 'Image 分类整理与智能添加' });
		const settingsButton = row.createEl('button', {
			cls: 'clickable-icon jxg-image-header-settings',
			attr: { 'aria-label': '打开插件设置', type: 'button' },
		});
		setIcon(settingsButton, 'settings');
		settingsButton.onclick = () => this.host.openSettings();
	}

	private renderEntryList(contentEl: HTMLElement, items: CategorizedEntry[], emptyText: string): void {
		const list = contentEl.createDiv({ cls: 'jxg-image-list' });
		if (items.length === 0) {
			list.createEl('p', { text: emptyText, cls: 'jxg-image-empty' });
			return;
		}
		for (const item of items) {
			this.renderCard(list, item);
		}
	}

	/** 当前上下文层：返回分类 + 分类标题 / 全选当前结果 + 记录计数，紧邻结果列表。 */
	private renderContextBar(
		contentEl: HTMLElement,
		filtered: CategorizedEntry[],
		title: string,
		onBack: () => void,
	): void {
		const bar = contentEl.createDiv({ cls: 'jxg-image-context-bar' });
		const nav = bar.createDiv({ cls: 'jxg-image-folder-nav' });
		const backButton = nav.createEl('button', { cls: 'jxg-image-back-button', text: '← 返回分类' });
		backButton.onclick = onBack;
		nav.createSpan({ cls: 'jxg-image-folder-title', text: title });

		const selectionRow = bar.createDiv({ cls: 'jxg-image-context-selection' });
		this.renderSelectionToggle(selectionRow, filtered);
		selectionRow.createSpan({
			cls: 'jxg-image-context-count',
			text: `共 ${filtered.length} 条 · 已选 ${this.selectedPaths.size} 条`,
		});
	}

	private clearSearch(): void {
		this.searchText = '';
		this.keywordText = '';
		this.draftSearchText = '';
		this.draftKeywordText = '';
		this.selectedPaths.clear();
	}

	/** 第一层：分类文件夹网格。文件夹名称严格取自分类配置，新建/改名后随刷新实时同步。 */
	private renderFolderGrid(contentEl: HTMLElement, entries: CategorizedEntry[]): void {
		const categories = this.host.settings.categories;
		contentEl.createEl('p', { text: `共 ${categories.length} 个分类，点击文件夹查看图片` });
		const grid = contentEl.createDiv({ cls: 'jxg-image-folder-grid' });
		for (const category of categories) {
			const categoryEntries = entries.filter((item) => item.category.name === category.name);
			const card = grid.createEl('button', {
				cls: 'jxg-image-folder-card',
				attr: { type: 'button', title: `打开分类：${category.name}` },
			});
			if (this.inspectedPath && categoryEntries.some((item) => item.path === this.inspectedPath)) {
				card.addClass('is-inspected');
				if (this.pendingScrollToInspected) {
					this.pendingScrollToInspected = false;
					window.requestAnimationFrame(() => card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
				}
			}
			const cover = card.createDiv({ cls: 'jxg-image-folder-cover' });
			const coverFile = categoryEntries
				.map((item) => this.app.vault.getAbstractFileByPath(item.path))
				.find((file): file is TFile => file instanceof TFile);
			if (coverFile) {
				const img = cover.createEl('img');
				img.draggable = false;
				img.src = this.app.vault.getResourcePath(coverFile);
				img.alt = '';
			} else {
				setIcon(cover.createDiv({ cls: 'jxg-image-folder-icon' }), 'folder');
			}
			const meta = card.createDiv({ cls: 'jxg-image-folder-meta' });
			const nameRow = meta.createDiv({ cls: 'jxg-image-folder-name-row' });
			setIcon(nameRow.createSpan({ cls: 'jxg-image-folder-badge' }), 'folder');
			nameRow.createSpan({ cls: 'jxg-image-folder-name', text: category.name });
			meta.createDiv({ cls: 'jxg-image-folder-count', text: `${categoryEntries.length} 张图片` });
			card.onclick = () => this.openCategory(category.name);
		}
	}

	private openCategory(categoryName: string): void {
		this.currentCategory = categoryName;
		this.selectedPaths.clear();
		this.searchText = '';
		this.keywordText = '';
		this.draftSearchText = '';
		this.draftKeywordText = '';
		void this.render();
	}

	private renderControls(contentEl: HTMLElement, allEntries: CategorizedEntry[]): void {
		const controls = contentEl.createDiv({ cls: 'jxg-image-controls' });
		const searchGroup = controls.createDiv({ cls: 'jxg-image-search-group' });
		const search = searchGroup.createEl('input', { type: 'search', placeholder: '搜索文件名或描述' });
		search.value = this.draftSearchText;
		search.oninput = () => {
			this.draftSearchText = search.value;
			this.updateSearchButtonState(searchButton);
		};

		// 关键词下拉：列出全部现有标签，可反复选择；选中即应用筛选。
		const allKeywords = this.getAllKeywords(allEntries);
		const keywordSelect = searchGroup.createEl('select', { cls: 'jxg-image-keyword-select', attr: { 'aria-label': '关键词筛选' } });
		keywordSelect.createEl('option', { text: '全部关键词', value: '' });
		const keywordOptions = this.draftKeywordText && !allKeywords.includes(this.draftKeywordText)
			? [this.draftKeywordText, ...allKeywords]
			: allKeywords;
		for (const keyword of keywordOptions) {
			keywordSelect.createEl('option', { text: keyword, value: keyword });
		}
		keywordSelect.value = this.draftKeywordText;
		keywordSelect.onchange = () => {
			this.draftKeywordText = keywordSelect.value;
			void this.applySearch(searchButton);
		};

		const searchButton = searchGroup.createEl('button', { cls: 'jxg-image-search-button' });
		searchButton.createSpan({ text: this.isSearching ? '搜索中…' : '🔍 搜索' });
		searchButton.onclick = () => {
			void this.applySearch(searchButton);
		};
		this.updateSearchButtonState(searchButton);

		const batchControls = contentEl.createDiv({ cls: 'jxg-image-batch-controls' });
		batchControls.createEl('button', { text: '刷新' }).onclick = () => {
			void this.render();
		};
		batchControls.createEl('button', { text: '新建分类' }).onclick = () => {
			void this.host.createCategory().then(() => {
				this.currentCategory = null;
				this.selectedPaths.clear();
				return this.render();
			});
		};
		batchControls.createEl('button', { text: '批量移动' }).onclick = () => this.batchMove();
		batchControls.createEl('button', { text: '批量删除' }).onclick = () => this.batchDelete();
	}

	private renderSelectionToggle(containerEl: HTMLElement, filtered: CategorizedEntry[]): void {
		const selectablePaths = filtered.map((item) => item.path);
		const selectedCount = selectablePaths.filter((path) => this.selectedPaths.has(path)).length;
		const allSelected = selectablePaths.length > 0 && selectedCount === selectablePaths.length;
		const partiallySelected = selectedCount > 0 && selectedCount < selectablePaths.length;
		const toggleLabel = containerEl.createEl('label', { cls: 'jxg-image-selection-toggle' });
		const checkbox = toggleLabel.createEl('input', { type: 'checkbox', cls: 'jxg-image-selection-checkbox' });
		checkbox.checked = allSelected;
		checkbox.indeterminate = partiallySelected;
		checkbox.disabled = selectablePaths.length === 0;
		toggleLabel.toggleClass('is-partial', partiallySelected);
		toggleLabel.toggleClass('is-checked', allSelected);
		toggleLabel.toggleClass('is-disabled', selectablePaths.length === 0);
		const text = allSelected ? '取消全选' : partiallySelected ? `已选 ${selectedCount} / ${selectablePaths.length}` : '全选当前结果';
		toggleLabel.createSpan({ text, cls: 'jxg-image-selection-label' });
		checkbox.onchange = () => {
			if (checkbox.checked) {
				for (const path of selectablePaths) {
					this.selectedPaths.add(path);
				}
			} else {
				this.selectedPaths.clear();
			}
			void this.render();
		};
	}

	private renderCard(list: HTMLElement, item: CategorizedEntry): void {
		const card = list.createDiv({ cls: 'jxg-image-card' });
		if (this.selectedPaths.has(item.path)) {
			card.addClass('is-selected');
		}
		if (this.inspectedPath === item.path) {
			card.addClass('is-inspected');
			if (this.pendingScrollToInspected) {
				this.pendingScrollToInspected = false;
				window.requestAnimationFrame(() => card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
			}
		}

		const checkbox = card.createEl('input', { type: 'checkbox', cls: 'jxg-image-checkbox' });
		checkbox.checked = this.selectedPaths.has(item.path);
		checkbox.onchange = () => {
			if (checkbox.checked) {
				this.selectedPaths.add(item.path);
			} else {
				this.selectedPaths.delete(item.path);
			}
			void this.render();
		};

		const file = this.app.vault.getAbstractFileByPath(item.path);
		if (file instanceof TFile) {
			const img = card.createEl('img', { cls: 'jxg-image-thumbnail' });
			img.draggable = false;
			img.src = this.app.vault.getResourcePath(file);
		}
		const body = card.createDiv({ cls: 'jxg-image-card-body' });
		body.createEl('strong', { text: item.entry.fileName || item.path });
		body.createDiv({ text: `分类：${item.category.name}` });
		body.createDiv({ text: item.path, cls: 'jxg-image-path' });
		body.createEl('p', { text: item.entry.description || '无描述' });
		const keywords = body.createDiv({ cls: 'jxg-image-keywords' });
		const usedKeywordColors = new Set<number>();
		for (const keyword of item.entry.keywords) {
			const tag = keywords.createSpan({ text: `#${keyword}`, cls: 'jxg-image-keyword-tag' });
			tag.setAttr('data-color', String(this.keywordColorIndex(keyword, usedKeywordColors)));
		}

		const actions = card.createDiv({ cls: 'jxg-image-actions' });
		const insertButton = actions.createEl('button', { cls: 'jxg-image-insert-button' });
		setIcon(insertButton, 'plus-square');
		insertButton.createSpan({ text: '添加' });
		insertButton.onmousedown = (event) => event.preventDefault();
		insertButton.onclick = () => this.insert(item.path, insertButton);
		actions.createEl('button', { text: '编辑' }).onclick = () => this.edit(item.path);
		actions.createEl('button', { text: '移动分类' }).onclick = () => this.move(item.path);
		actions.createEl('button', { text: '删除图片' }).onclick = () => this.deleteRecord(item.category, item.path);
		card.oncontextmenu = (event) => {
			event.preventDefault();
			const menu = new Menu();
			menu.addItem((menuItem) => menuItem.setTitle('编辑').onClick(() => this.edit(item.path)));
			menu.addItem((menuItem) => menuItem.setTitle('移动分类').onClick(() => this.move(item.path)));
			menu.addItem((menuItem) => menuItem.setTitle('删除图片和记录').onClick(() => this.deleteRecord(item.category, item.path)));
			menu.showAtMouseEvent(event);
		};
	}

	private updateSearchButtonState(button: HTMLButtonElement): void {
		button.disabled = this.isSearching;
		button.toggleClass('is-loading', this.isSearching);
	}

	private async applySearch(button: HTMLButtonElement): Promise<void> {
		if (this.isSearching) {
			return;
		}
		this.isSearching = true;
		button.empty();
		button.createSpan({ text: '搜索中…' });
		this.updateSearchButtonState(button);
		await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
		this.searchText = this.draftSearchText.trim().toLowerCase();
		this.keywordText = this.draftKeywordText.trim().toLowerCase();
		this.isSearching = false;
		await this.render();
	}

	private filterEntries(entries: CategorizedEntry[]): CategorizedEntry[] {
		const keywords = this.keywordText
			.split(/[，,\s]+/)
			.map((keyword) => keyword.trim())
			.filter(Boolean);
		return entries.filter((item) => {
			const categoryMatches = this.currentCategory === null || item.category.name === this.currentCategory;
			const haystack = `${item.path} ${item.entry.fileName} ${item.entry.description}`.toLowerCase();
			const textMatches = !this.searchText || haystack.includes(this.searchText);
			const lowerKeywords = item.entry.keywords.map((keyword) => keyword.toLowerCase());
			const keywordMatches = keywords.length === 0 || keywords.every((keyword) => lowerKeywords.some((itemKeyword) => itemKeyword.includes(keyword)));
			return categoryMatches && textMatches && keywordMatches;
		});
	}

	private insert(path: string, button: HTMLButtonElement): void {
		button.addClass('is-inserting');
		void this.host.insertImageLink(path).then(() => {
			button.removeClass('is-inserting');
			button.addClass('is-inserted');
			window.setTimeout(() => button.removeClass('is-inserted'), 900);
		}).catch(() => {
			button.removeClass('is-inserting');
		});
	}

	private edit(path: string): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			void this.host.editJxgImage(file);
			return;
		}
		new Notice('图片文件不存在。');
	}

	private move(path: string): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			void this.host.moveImageToCategory(file);
			return;
		}
		new Notice('图片文件不存在。');
	}

	private deleteRecord(category: ImageCategory, path: string): void {
		new ConfirmModal(this.app, '删除图片', `确认删除图片文件和元数据记录？\n${path}`, '确认删除', () => {
			void this.host.deleteImageAndMetadata(category, path).then(() => {
				this.selectedPaths.delete(path);
				return this.render();
			});
		}).open();
	}

	private batchMove(): void {
		const paths = [...this.selectedPaths];
		if (paths.length === 0) {
			new Notice('请先选择图片。');
			return;
		}
		new CategorySuggestModal(this.app, this.host.settings.categories, (target) => {
			void this.host.moveImagesToCategory(paths, target).then(() => {
				this.selectedPaths.clear();
				return this.render();
			});
		}, '选择批量移动目标分类').open();
	}

	private batchDelete(): void {
		const paths = [...this.selectedPaths];
		if (paths.length === 0) {
			new Notice('请先选择图片。');
			return;
		}
		new ConfirmModal(this.app, '批量删除图片', `确认删除 ${paths.length} 张图片及其元数据记录？`, '批量删除', () => {
			void (async () => {
				const entries = await this.host.db.allEntries(this.host.settings.categories);
				for (const path of paths) {
					const entry = entries.find((item) => item.path === path);
					if (entry) {
						await this.host.deleteImageAndMetadata(entry.category, path);
					}
				}
				this.selectedPaths.clear();
				await this.render();
			})();
		}).open();
	}

	private getAllKeywords(entries: CategorizedEntry[]): string[] {
		return [...new Set(entries.flatMap((item) => item.entry.keywords))].sort((a, b) => a.localeCompare(b));
	}

	/** 关键词按内容稳定取色，同卡片内自动避让已用颜色，保证相邻关键词颜色不同。 */
	private keywordColorIndex(keyword: string, used: Set<number>): number {
		let hash = 0;
		for (const char of keyword) {
			hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
		}
		const paletteSize = 7;
		const base = hash % paletteSize;
		for (let step = 0; step < paletteSize; step++) {
			const candidate = (base + step) % paletteSize;
			if (!used.has(candidate)) {
				used.add(candidate);
				return candidate;
			}
		}
		return base;
	}
}
