/*
## 核心功能

觉醒谷品牌 DOM 增强：注册全插件共用的原创图标，并把 Ribbon 图标替换为同一图形。品牌视觉能力独立成文件，避免撑大插件入口文件。

## 输入

- registerJxgIcon：无入参，在插件 onload 早期调用一次。
- applyJxgRibbonIcon：接收 addRibbonIcon 返回的元素（真实 Obsidian 为 HTMLElement；mock 环境可能为 undefined）。

## 输出

无返回值；成功时注册自定义图标并以遮罩方式替换 Ribbon 图标，颜色继承 Obsidian 默认图标色，异常环境静默降级为原生图标。

## 定位

位于 src/，只放品牌身份与视觉层小工具，不承载图片管理业务逻辑。

## 维护规则

- 修改逻辑后同步更新本文件说明书。
- 保持防御性：不得因视觉增强影响插件生命周期、图片监听或命令注册。
- 图形只维护 JXG_BRAND_ICON_BODY 一处；Ribbon（24x24 遮罩）与视图标签（addIcon, 0 0 100 100）均由它派生，确保两处图标一致。
*/

import { addIcon } from 'obsidian';

export const JXG_BRAND_NAME = '觉醒谷 JxgAI';
/** 界面统一显示名：与 manifest 的 name 保持一致，Ribbon 提示、视图页签、面板与设置页品牌区、命令名共用同一常量。 */
export const JXG_PLUGIN_TITLE = 'JXG Image Manager';
/** 左侧 Ribbon 图标提示文案，保持短名称便于悬浮提示阅读。 */
export const JXG_RIBBON_TITLE = 'JXG Image 管理';
export const JXG_BRAND_ICON_ID = 'jxg-image-library-icon';

// 图形唯一来源：单张照片（山 + 太阳），24x24 坐标空间；currentColor 保证标签页图标跟随主题。
const JXG_BRAND_ICON_BODY = '<rect x="2.6" y="4.6" width="18.8" height="14.8" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="15.2" cy="9.0" r="1.8" fill="currentColor" stroke="none"/><path d="M4.4 17.4 L9.4 11.6 Q10.1 10.8 10.8 11.6 L14.2 15.3 L15.6 13.9 L19.4 18.0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';

// Ribbon 遮罩用：完整 24x24 SVG，Base64 内嵌（对应 assets/logo.svg）。
export const JXG_BRAND_ICON_DATA_URL = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiBmaWxsPSJub25lIj4KICA8cmVjdCB4PSIyLjYiIHk9IjQuNiIgd2lkdGg9IjE4LjgiIGhlaWdodD0iMTQuOCIgcng9IjIuNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJjdXJyZW50Q29sb3IiIHN0cm9rZS13aWR0aD0iMS44Ii8+PGNpcmNsZSBjeD0iMTUuMiIgY3k9IjkuMCIgcj0iMS44IiBmaWxsPSJjdXJyZW50Q29sb3IiIHN0cm9rZT0ibm9uZSIvPjxwYXRoIGQ9Ik00LjQgMTcuNCBMOS40IDExLjYgUTEwLjEgMTAuOCAxMC44IDExLjYgTDE0LjIgMTUuMyBMMTUuNiAxMy45IEwxOS40IDE4LjAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iY3VycmVudENvbG9yIiBzdHJva2Utd2lkdGg9IjEuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+Cjwvc3ZnPgo=';

// 视图标签用：addIcon 要求不含 <svg> 外层，且图形需适配 0 0 100 100 viewBox。
const JXG_BRAND_ICON_CONTENT = `<g transform="scale(4.1666667)">${JXG_BRAND_ICON_BODY}</g>`;

/** 在插件加载时注册自定义图标，供 getIcon() 与 setIcon() 复用。 */
export function registerJxgIcon(): void {
	addIcon(JXG_BRAND_ICON_ID, JXG_BRAND_ICON_CONTENT);
}

/**
 * @param {HTMLElement | undefined | null} ribbonIconEl
 * @returns {void}
 */
export function applyJxgRibbonIcon(ribbonIconEl: HTMLElement | undefined | null): void {
	// 宿主/mock 未返回可操作元素时保持原生图标，不影响生命周期。
	if (!ribbonIconEl || typeof ribbonIconEl.addClass !== 'function'
		|| typeof ribbonIconEl.empty !== 'function'
		|| typeof ribbonIconEl.createSpan !== 'function') {
		return;
	}
	ribbonIconEl.addClass('jxg-brand-ribbon');
	ribbonIconEl.empty();
	// 用遮罩着色：单张照片（山 + 太阳），22px 下清晰可辨，颜色继承 Obsidian 默认图标色。
	const brandImg = ribbonIconEl.createSpan({ cls: 'jxg-brand-ribbon-img' });
	brandImg.setAttribute('style', `--jxg-brand-icon: url("${JXG_BRAND_ICON_DATA_URL}")`);
}
