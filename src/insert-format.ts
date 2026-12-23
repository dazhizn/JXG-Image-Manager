import { TFile } from 'obsidian';

export type ImageAlignment = 'left' | 'center' | 'right';
export type BorderStyle = 'none' | 'solid' | 'dashed' | 'dotted';

export interface ImageInsertOptions {
	alignment: ImageAlignment;
	width: string;
	height: string;
	keepAspectRatio: boolean;
	margin: string;
	padding: string;
	borderStyle: BorderStyle;
	borderWidth: string;
	borderColor: string;
	alt: string;
}

export const DEFAULT_IMAGE_INSERT_OPTIONS: ImageInsertOptions = {
	alignment: 'center',
	width: '',
	height: '',
	keepAspectRatio: true,
	margin: '8px 0',
	padding: '0',
	borderStyle: 'none',
	borderWidth: '1px',
	borderColor: '#cccccc',
	alt: '',
};

export type LengthDefaultUnit = 'px' | '%';

const NUMERIC_TOKEN_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

export function normalizeLengthValue(value: string, unit: LengthDefaultUnit): string {
	const trimmed = value.trim();
	if (!trimmed) {
		return '';
	}
	return trimmed
		.split(/\s+/)
		.map((token) => normalizeLengthToken(token, unit))
		.join(' ');
}

function normalizeLengthToken(token: string, unit: LengthDefaultUnit): string {
	if (!NUMERIC_TOKEN_RE.test(token)) {
		return token;
	}
	return Number(token) === 0 ? '0' : `${token}${unit}`;
}

/** 输入框里的纯数字显示：默认单位的数值去掉单位，由后缀标签提示。 */
export function splitLengthForDisplay(value: string, unit: LengthDefaultUnit): { display: string; showUnit: boolean } {
	const trimmed = value.trim();
	if (!trimmed) {
		return { display: '', showUnit: true };
	}
	const tokens = trimmed.split(/\s+/);
	const displayTokens: string[] = [];
	for (const token of tokens) {
		if (token === '0') {
			displayTokens.push('0');
			continue;
		}
		if (NUMERIC_TOKEN_RE.test(token)) {
			displayTokens.push(token);
			continue;
		}
		if (token.endsWith(unit) && NUMERIC_TOKEN_RE.test(token.slice(0, -unit.length))) {
			displayTokens.push(token.slice(0, -unit.length));
			continue;
		}
		return { display: trimmed, showUnit: false };
	}
	return { display: displayTokens.join(' '), showUnit: true };
}

/** 输入内容是否全为纯数字（可安全展示默认单位后缀）。 */
export function isPlainNumericValue(value: string): boolean {
	const tokens = value.trim().split(/\s+/).filter(Boolean);
	return tokens.length === 0 || tokens.every((token) => NUMERIC_TOKEN_RE.test(token));
}

export interface SpacingSides {
	vertical: string;
	horizontal: string;
}

/**
 * 将 CSS shorthand（1~4 值）展开为「上下 / 左右」。
 * 返回 null 表示 3/4 值不对称，无法用上下左右无损表示，调用方应保留原值。
 */
export function expandSpacingSides(shorthand: string): SpacingSides | null {
	const tokens = shorthand.trim().split(/\s+/).filter(Boolean);
	if (tokens.length === 0) {
		return { vertical: '', horizontal: '' };
	}
	if (tokens.length === 1) {
		const value = tokens[0] as string;
		return { vertical: value, horizontal: value };
	}
	if (tokens.length === 2) {
		return { vertical: tokens[0] as string, horizontal: tokens[1] as string };
	}
	const top = tokens[0] as string;
	const horizontal = tokens[1] as string;
	const bottom = tokens[2] as string;
	if (tokens.length === 3) {
		return top.toLowerCase() === bottom.toLowerCase() ? { vertical: top, horizontal } : null;
	}
	if (tokens.length === 4) {
		const left = tokens[3] as string;
		return top.toLowerCase() === bottom.toLowerCase() && horizontal.toLowerCase() === left.toLowerCase()
			? { vertical: top, horizontal }
			: null;
	}
	return null;
}

/** 将「上下 / 左右」压缩为最简 CSS shorthand；空值视为 0，单位默认 px。 */
export function compactSpacingSides(verticalRaw: string, horizontalRaw: string): string {
	const vertical = normalizeLengthValue(verticalRaw, 'px');
	const horizontal = normalizeLengthValue(horizontalRaw, 'px');
	if (!vertical && !horizontal) {
		return '';
	}
	const v = vertical || '0';
	const h = horizontal || '0';
	return v === h ? v : `${v} ${h}`;
}

export function buildImageHtml(file: TFile, options: ImageInsertOptions): string {
	return buildImageHtmlForSource(getPersistentImageSource(file), options.alt || file.basename, options);
}

export function getPersistentImageSource(file: TFile): string {
	return encodeURI(file.path);
}

export function buildImageHtmlForSource(src: string, alt: string, options: ImageInsertOptions): string {
	const imgStyles = buildImageStyles(options);
	const wrapperStyles = buildWrapperStyles(options.alignment);
	const escapedSrc = escapeHtml(src);
	return `<div style="${wrapperStyles}"><img src="${escapedSrc}" data-jxg-image-src="${escapedSrc}" alt="${escapeHtml(alt)}" style="${imgStyles}"></div>`;
}

export function buildImageStyles(options: ImageInsertOptions): string {
	const styles: string[] = ['max-width: 100%'];
	const width = normalizeLengthValue(options.width, '%');
	const height = normalizeLengthValue(options.height, 'px');
	const margin = normalizeLengthValue(options.margin, 'px');
	const padding = normalizeLengthValue(options.padding, 'px');
	const borderWidth = normalizeLengthValue(options.borderWidth, 'px');
	if (width) {
		styles.push(`width: ${sanitizeCssValue(width)}`);
	}
	if (height && !options.keepAspectRatio) {
		styles.push(`height: ${sanitizeCssValue(height)}`);
	}
	if (options.keepAspectRatio) {
		styles.push('height: auto');
	}
	if (margin) {
		styles.push(`margin: ${sanitizeCssValue(margin)}`);
	}
	if (padding) {
		styles.push(`padding: ${sanitizeCssValue(padding)}`);
	}
	if (options.borderStyle !== 'none') {
		styles.push(`border: ${sanitizeCssValue(borderWidth)} ${options.borderStyle} ${sanitizeCssValue(options.borderColor)}`);
	}
	return `${styles.join('; ')};`;
}

export function buildWrapperStyles(alignment: ImageAlignment): string {
	const textAlign = alignment === 'left' ? 'left' : alignment === 'right' ? 'right' : 'center';
	return `text-align: ${textAlign};`;
}

export interface ParsedImageHtml {
	src: string;
	alt: string;
	options: ImageInsertOptions;
}

export function parseImageHtml(html: string): ParsedImageHtml | null {
	const imgMatch = html.match(/<img\b[^>]*>/i);
	if (!imgMatch) {
		return null;
	}
	const imgTag = imgMatch[0];
	const src = getAttribute(imgTag, 'data-jxg-image-src') ?? getAttribute(imgTag, 'src');
	if (!src) {
		return null;
	}
	const wrapperStyle = html.match(/<div\b[^>]*style="([^"]*)"[^>]*>/i)?.[1] ?? '';
	const imgStyle = getAttribute(imgTag, 'style') ?? '';
	const parsedStyles = parseStyleDeclaration(imgStyle);
	const options: ImageInsertOptions = { ...DEFAULT_IMAGE_INSERT_OPTIONS };
	options.alignment = parseAlignment(wrapperStyle);
	options.width = parsedStyles.get('width') ?? '';
	options.height = parsedStyles.get('height') === 'auto' ? '' : parsedStyles.get('height') ?? '';
	options.keepAspectRatio = parsedStyles.get('height') === 'auto' || !parsedStyles.has('height');
	options.margin = parsedStyles.get('margin') ?? DEFAULT_IMAGE_INSERT_OPTIONS.margin;
	options.padding = parsedStyles.get('padding') ?? DEFAULT_IMAGE_INSERT_OPTIONS.padding;
	options.alt = unescapeHtml(getAttribute(imgTag, 'alt') ?? '');
	const border = parsedStyles.get('border');
	if (border) {
		const parts = border.split(/\s+/);
		options.borderWidth = parts[0] ?? DEFAULT_IMAGE_INSERT_OPTIONS.borderWidth;
		options.borderStyle = (parts[1] as BorderStyle) ?? DEFAULT_IMAGE_INSERT_OPTIONS.borderStyle;
		options.borderColor = parts.slice(2).join(' ') || DEFAULT_IMAGE_INSERT_OPTIONS.borderColor;
	}
	return { src: unescapeHtml(src), alt: options.alt, options };
}

function parseStyleDeclaration(style: string): Map<string, string> {
	const result = new Map<string, string>();
	for (const part of style.split(';')) {
		const [rawKey, ...rawValue] = part.split(':');
		const key = rawKey?.trim().toLowerCase();
		const value = rawValue.join(':').trim();
		if (key && value) {
			result.set(key, value);
		}
	}
	return result;
}

function parseAlignment(style: string): ImageAlignment {
	const textAlign = parseStyleDeclaration(style).get('text-align');
	if (textAlign === 'left' || textAlign === 'right' || textAlign === 'center') {
		return textAlign;
	}
	return DEFAULT_IMAGE_INSERT_OPTIONS.alignment;
}

function getAttribute(tag: string, name: string): string | null {
	return tag.match(new RegExp(`${name}="([^"]*)"`, 'i'))?.[1] ?? null;
}

function sanitizeCssValue(value: string): string {
	return value.replace(/[;{}<>]/g, '').trim();
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function unescapeHtml(value: string): string {
	return value
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}
