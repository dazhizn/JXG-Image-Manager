import { App, Notice, PluginSettingTab, setIcon, Setting, type SettingDefinitionItem, type SettingGroupItem } from 'obsidian';
import { JXG_BRAND_ICON_ID, JXG_PLUGIN_TITLE } from './brand';
import JxgImagePlugin from './main';
import { CategoryEditModal, ConfirmModal, TextChoiceModal } from './modals';
import { DEFAULT_CATEGORY_NAME, ImageCategory, JxgImageSettings } from './types';
import { metadataPathInFolder, normalizeVaultPath } from './utils';

export const DEFAULT_CATEGORY: ImageCategory = {
	name: DEFAULT_CATEGORY_NAME,
	folderPath: '_images/default',
	metadataPath: '_images/default/jxg_image.json',
	isDefault: true,
};

export const DEFAULT_SETTINGS: JxgImageSettings = {
	categories: [DEFAULT_CATEGORY],
	imageExtensions: ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp'],
	forceCategorySelection: true,
	conflictStrategy: 'rename',
	cleanupEmptyFolders: true,
	customFields: [],
	imageInsertOptions: {},
};

export function metadataPathForCategory(name: string): string {
	return metadataPathInFolder(`_images/${name}`);
}

export function normalizeSettings(settings: Partial<JxgImageSettings>): JxgImageSettings {
	const merged: JxgImageSettings = {
		...DEFAULT_SETTINGS,
		...settings,
		categories: settings.categories?.length ? settings.categories : DEFAULT_SETTINGS.categories,
		imageExtensions: settings.imageExtensions?.length ? settings.imageExtensions : DEFAULT_SETTINGS.imageExtensions,
		customFields: settings.customFields ?? [],
		imageInsertOptions: settings.imageInsertOptions ?? {},
	};
	const categories = merged.categories.map((category) => ({
		...category,
		name: category.name.trim(),
		folderPath: normalizeVaultPath(category.folderPath),
		metadataPath: normalizeVaultPath(category.metadataPath),
	}));
	const defaultIndex = categories.findIndex((category) => category.isDefault || category.name === DEFAULT_CATEGORY_NAME);
	if (defaultIndex >= 0) {
		const current = categories[defaultIndex] ?? DEFAULT_CATEGORY;
		categories[defaultIndex] = {
			...current,
			name: DEFAULT_CATEGORY_NAME,
			isDefault: true,
		};
	} else {
		categories.unshift(DEFAULT_CATEGORY);
	}
	return { ...merged, categories };
}

// Obsidian 1.13+ 走 getSettingDefinitions() 声明式设置（可在设置搜索中检索）；
// display() 仅作为 1.7.2–1.12 的兼容回退保留。
export class JxgImageSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: JxgImagePlugin) {
		super(app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const categoryItems: SettingGroupItem[] = this.plugin.settings.categories.map((category) => ({
			id: `category-${category.name}`,
			name: category.isDefault ? `${category.name}（默认）` : category.name,
			desc: `文件夹：${category.folderPath}；元数据：${category.metadataPath}`,
			aliases: ['分类', 'category', category.name],
			searchable: true,
			render: (setting) => this.buildCategorySetting(setting, category),
		}));

		return [
			{
				id: 'brand',
				name: JXG_PLUGIN_TITLE,
				searchable: false,
				render: (setting) => this.buildBrandSetting(setting),
			},
			{
				type: 'group',
				id: 'metadata',
				heading: '元数据',
				items: [
					{
						id: 'imageExtensions',
						name: '监视的图片扩展名',
						desc: '用逗号分隔，例如 png,jpg,webp',
						aliases: ['extensions', '扩展名', '格式'],
						render: (setting) => this.buildImageExtensionsSetting(setting),
					},
					{
						id: 'forceCategorySelection',
						name: '添加图片时强制选择分类',
						desc: '开启后，每次新增图片都需要先选择分类再填写元数据。',
						aliases: ['force category', '强制分类'],
						render: (setting) => this.buildForceCategorySetting(setting),
					},
					{
						id: 'conflictStrategy',
						name: '移动图片时的重名策略',
						desc: '移动图片遇到同名文件时的处理方式。',
						aliases: ['conflict', '重名', '同名'],
						render: (setting) => this.buildConflictStrategySetting(setting),
					},
					{
						id: 'cleanupEmptyFolders',
						name: '删除移动后留下的空目录',
						desc: '图片移入分类文件夹后，若原文件夹为空则自动删除。',
						aliases: ['cleanup', '空目录', '空文件夹'],
						render: (setting) => this.buildCleanupEmptyFoldersSetting(setting),
					},
					{
						id: 'customFields',
						name: '自定义元数据字段',
						desc: '用逗号分隔，例如 来源,拍摄日期',
						aliases: ['custom fields', '自定义字段'],
						render: (setting) => this.buildCustomFieldsSetting(setting),
					},
				],
			},
			{
				type: 'group',
				id: 'categories',
				heading: '子分类',
				items: [
					...categoryItems,
					{
						id: 'addCategory',
						name: '新增分类',
						desc: '默认会在图片库 _images 下按分类名称创建文件夹，也可自定义路径。',
						aliases: ['add category', '添加分类', '新建分类'],
						render: (setting) => this.buildAddCategorySetting(setting),
					},
				],
			},
		];
	}

	// Obsidian 1.13+ 由 getSettingDefinitions() 接管，此方法仅作为 1.7.2–1.12 的兼容回退。
	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass('jxg-image-manager-settings');
		containerEl.addClass('jxg-settings-root');
		this.renderBrand(containerEl);
		new Setting(containerEl).setName('元数据').setHeading();

		this.buildImageExtensionsSetting(new Setting(containerEl));
		this.buildForceCategorySetting(new Setting(containerEl));
		this.buildConflictStrategySetting(new Setting(containerEl));
		this.buildCleanupEmptyFoldersSetting(new Setting(containerEl));
		this.buildCustomFieldsSetting(new Setting(containerEl));

		new Setting(containerEl).setName('子分类').setHeading();
		for (const category of this.plugin.settings.categories) {
			this.buildCategorySetting(new Setting(containerEl), category);
		}
		this.buildAddCategorySetting(new Setting(containerEl));
	}

	// ------------------------------------------------------------------
	// 声明式渲染行（仅 1.13+ 调用）
	// ------------------------------------------------------------------

	private buildBrandSetting(setting: Setting): void {
		setting.settingEl.empty();
		setting.settingEl.addClass('jxg-image-manager-settings-brand-row');
		this.renderBrand(setting.settingEl);
	}

	// ------------------------------------------------------------------
	// 通用构建块（经典 display() 与声明式 render 共用）
	// ------------------------------------------------------------------

	private buildImageExtensionsSetting(setting: Setting): void {
		setting
			.setName('监视的图片扩展名')
			.setDesc('用逗号分隔，例如 png,jpg,webp')
			.addText((text) => text
				.setValue(this.plugin.settings.imageExtensions.join(', '))
				.onChange(async (value) => {
					this.plugin.settings.imageExtensions = value.split(',').map((item) => item.trim().replace(/^\./, '').toLowerCase()).filter(Boolean);
					await this.plugin.saveSettings();
				}));
	}

	private buildForceCategorySetting(setting: Setting): void {
		setting
			.setName('添加图片时强制选择分类')
			.addToggle((toggle) => toggle
				.setValue(this.plugin.settings.forceCategorySelection)
				.onChange(async (value) => {
					this.plugin.settings.forceCategorySelection = value;
					await this.plugin.saveSettings();
				}));
	}

	private buildConflictStrategySetting(setting: Setting): void {
		setting
			.setName('移动图片时的重名策略')
			.addDropdown((dropdown) => dropdown
				.addOption('rename', '自动添加数字后缀')
				.addOption('overwrite', '覆盖')
				.addOption('ask', '询问用户')
				.setValue(this.plugin.settings.conflictStrategy)
				.onChange(async (value) => {
					this.plugin.settings.conflictStrategy = value as JxgImageSettings['conflictStrategy'];
					await this.plugin.saveSettings();
				}));
	}

	private buildCleanupEmptyFoldersSetting(setting: Setting): void {
		setting
			.setName('删除移动后留下的空目录')
			.addToggle((toggle) => toggle
				.setValue(this.plugin.settings.cleanupEmptyFolders)
				.onChange(async (value) => {
					this.plugin.settings.cleanupEmptyFolders = value;
					await this.plugin.saveSettings();
				}));
	}

	private buildCustomFieldsSetting(setting: Setting): void {
		setting
			.setName('自定义元数据字段')
			.setDesc('用逗号分隔，例如 来源,拍摄日期')
			.addText((text) => text
				.setValue(this.plugin.settings.customFields.join(', '))
				.onChange(async (value) => {
					this.plugin.settings.customFields = value.split(',').map((item) => item.trim()).filter(Boolean);
					await this.plugin.saveSettings();
				}));
	}

	private buildCategorySetting(setting: Setting, category: ImageCategory): void {
		setting
			.setName(category.isDefault ? `${category.name}（默认）` : category.name)
			.setDesc(`文件夹：${category.folderPath}；元数据：${category.metadataPath}`)
			.addButton((button) => button.setButtonText('编辑').onClick(() => {
				new CategoryEditModal(this.app, '编辑分类', (updated) => {
					void (async () => {
						if (!updated.name) {
							new Notice('分类名称不能为空。');
							return;
						}
						await this.plugin.updateCategory(category.name, updated);
						this.refreshTab();
					})();
				}, category).open();
			}));

		if (!category.isDefault) {
			setting.addButton((button) => {
				button.setButtonText('删除').onClick(() => {
					new TextChoiceModal(this.app, ['default', 'metadata', 'files'], {
						default: '移动到默认分类',
						metadata: '仅删除元数据',
						files: '删除图片和元数据',
					}, (mode) => {
						new ConfirmModal(this.app, '删除分类', `确认删除分类“${category.name}”？`, '确认删除', () => {
							void this.plugin.deleteCategory(category.name, mode).then(() => this.refreshTab());
						}).open();
					}, '选择删除处理方式').open();
				});
				button.buttonEl.addClass('mod-warning');
			});
		}
	}

	private buildAddCategorySetting(setting: Setting): void {
		setting
			.setName('新增分类')
			.setDesc('默认会在图片库 _images 下按分类名称创建文件夹，也可自定义路径。')
			.addButton((button) => button.setButtonText('添加分类').setCta().onClick(() => {
				void this.plugin.createCategory().then(() => this.refreshTab());
			}));
	}

	/** 兼容旧版 Obsidian：用 update() 重建声明式设置；若无 update() 则回退 display()。 */
	private refreshTab(): void {
		const tab = this as unknown as { update?: () => void; display?: () => void };
		if (typeof tab.update === 'function') tab.update();
		else tab.display?.();
	}

	/** 设置页顶部品牌卡片：与 GPT Image 创作助手设置页的图标 / 标题 / 副标题 / 元信息排版一致。 */
	private renderBrand(containerEl: HTMLElement): void {
		const brand = containerEl.createDiv({ cls: 'jxg-settings-brand' });
		const logo = brand.createDiv({ cls: 'jxg-settings-logo' });
		setIcon(logo, JXG_BRAND_ICON_ID);
		const text = brand.createDiv({ cls: 'jxg-settings-brand-text' });
		text.createDiv({ cls: 'jxg-settings-title', text: JXG_PLUGIN_TITLE });
		text.createDiv({ cls: 'jxg-settings-subtitle', text: '在 Obsidian 中按分类、关键词与元数据整理图片，并支持自定义格式智能添加。' });
		const meta = brand.createDiv({ cls: 'jxg-settings-meta' });
		meta.createSpan({ text: `版本 ${this.plugin.manifest.version} · 作者 ${this.plugin.manifest.author}` });
		meta.createSpan({ cls: 'jxg-settings-pill is-ok', text: '本地运行' });
	}
}
