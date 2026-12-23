import { App, Editor, EditorChange, MarkdownView } from 'obsidian';
import { parseImageHtml } from './insert-format';
import { normalizeComparablePath } from './utils';

interface CmViewLike {
	posAtCoords?: (coords: { x: number; y: number }, precise?: boolean) => number | null;
	posAtDOM?: (node: Node, offset?: number) => number;
}

interface BlockRange {
	fromOffset: number;
	toOffset: number;
	blockText: string;
	source: string;
}

interface DraggedBlock {
	editor: Editor;
	cm: CmViewLike;
	cmEl: Element;
	filePath: string;
	fromOffset: number;
	toOffset: number;
	blockText: string;
	source: string;
}

interface PendingPointerDrag {
	pointerId: number;
	startX: number;
	startY: number;
	grabOffsetX: number;
	grabOffsetY: number;
	img: HTMLImageElement;
	drag: DraggedBlock;
	win: Window;
	doc: Document;
	started: boolean;
	ghostEl: HTMLElement | null;
	lastClientY: number;
	scrollRaf: number | null;
	baselineText: string;
	listeners: Array<{ target: EventTarget; type: string; handler: EventListener; capture: boolean }>;
}

const IMAGE_BLOCK_PATTERN = /<div\b[^>]*>\s*<img\b[^>]*>\s*<\/div>/gi;
const IMAGE_LINE_HINT = /data-jxg-image-src|<img\b|!\[/i;
const DRAG_THRESHOLD = 5;
const RAW_IMAGE_EMBED_LINE = /^(?:!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\([^)\n]+\))$/i;

function baseFileName(value: string): string {
	let decoded = value;
	try {
		decoded = decodeURIComponent(value);
	} catch {
		// keep raw
	}
	return normalizeComparablePath(decoded).split('/').pop() ?? '';
}

function extractEmbeddedFileName(line: string): string | null {
	const trimmed = line.trim();
	const wiki = trimmed.match(/^!\[\[([^\]]+)\]\]$/);
	if (wiki?.[1]) {
		const target = wiki[1].split('|')[0]?.split('#')[0]?.trim() ?? '';
		return target || null;
	}
	const md = trimmed.match(/^!\[[^\]]*\]\(([^)]+)\)$/);
	if (md?.[1]) {
		return md[1].trim() || null;
	}
	return null;
}

function getCmView(editor: Editor): CmViewLike | null {
	const cm = (editor as unknown as { cm?: CmViewLike }).cm;
	return cm && typeof cm === 'object' && typeof cm.posAtCoords === 'function' ? cm : null;
}

function getScroller(cmEl: Element): HTMLElement | null {
	const inner = cmEl.querySelector<HTMLElement>('.cm-scroller');
	if (inner) {
		return inner;
	}
	const closest = cmEl.closest<HTMLElement>('.cm-scroller');
	if (closest) {
		return closest;
	}
	const content = cmEl.querySelector<HTMLElement>('.cm-content');
	return content?.parentElement ?? null;
}

/**
 * 拖动笔记中已渲染的插件图片 = 移动整个 HTML 图片块（连同当前样式参数），
 * 不新增原始图片。改用指针事件自建拖拽，并在 dragstart 捕获阶段阻止浏览器
 * 原生 HTML5 拖拽（Obsidian 默认会把图片拖出成 ![[xx.png]]）。
 */
export class ImageBlockDragHandler {
	/** 指针拖拽状态。 */
	private pending: PendingPointerDrag | null = null;
	/** 拖拽结束后短暂抑制 click，避免落点触发额外点击行为。 */
	private suppressClickUntil = 0;
	/** 拖拽结束后短暂抑制原生 drop，防止 Obsidian 追加 ![[xx.png]]。 */
	private suppressDropUntil = 0;
	private cleaningStray = false;
	private lastCleanup: { drag: DraggedBlock; baselineText: string; at: number } | null = null;

	constructor(private readonly app: App) {}

	/** 捕获阶段 pointerdown：在图片上按下时进入待拖拽状态（此时不阻止点击）。 */
	handlePointerDown(event: PointerEvent): void {
		if (event.button !== 0 || !event.isPrimary) {
			return;
		}
		if (this.pending) {
			this.cleanupPointer();
		}
		const eventTargetEl = event.target instanceof Element ? event.target : null;
		if (eventTargetEl) {
			// 禁止浏览器对插件图片发起原生拖拽（原生拖拽会被 Obsidian 转成 ![[xx.png]]）。
			for (const img of Array.from(eventTargetEl.ownerDocument.querySelectorAll<HTMLImageElement>('img[data-jxg-image-src]'))) {
				if (img.draggable) {
					img.draggable = false;
				}
			}
		}
		const info = this.resolveDragAtPoint(event.target, event.clientX, event.clientY);
		if (!info) {
			return;
		}
		const prepared = this.prepareDrag(info.img, info.cmEl);
		if (!prepared) {
			return;
		}
		const rect = info.img.getBoundingClientRect();
		const pending: PendingPointerDrag = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			grabOffsetX: event.clientX - rect.left,
			grabOffsetY: event.clientY - rect.top,
			img: info.img,
			drag: prepared,
			win: info.img.ownerDocument.defaultView ?? window,
			doc: info.img.ownerDocument,
			started: false,
			ghostEl: null,
			lastClientY: event.clientY,
			scrollRaf: null,
			baselineText: prepared.editor.getValue(),
			listeners: [],
		};
		this.pending = pending;
		this.lastCleanup = { drag: prepared, baselineText: pending.baselineText, at: Date.now() };
		this.addPointerListener(pending, pending.win, 'pointermove', (ev) => this.handlePointerMove(ev as PointerEvent), true);
		this.addPointerListener(pending, pending.win, 'pointerup', (ev) => this.handlePointerUp(ev as PointerEvent), true);
		this.addPointerListener(pending, pending.win, 'pointercancel', () => this.cleanupPointer(), true);
		this.addPointerListener(pending, pending.win, 'keydown', (ev) => {
			if ((ev as KeyboardEvent).key === 'Escape') {
				this.cleanupPointer();
			}
		}, true);
		this.addPointerListener(pending, pending.win, 'blur', () => this.cleanupPointer(), false);
		this.addPointerListener(pending, pending.win, 'wheel', (ev) => this.handleWheel(ev as WheelEvent), true);
	}

	handleDragStart(event: DragEvent): void {
		let pending = this.pending;
		// 极端情况下 pointerdown 未被捕获（例如目标为包装元素），在 dragstart 时补建状态。
		if (!pending) {
			const info = this.resolveDragAtPoint(event.target, event.clientX, event.clientY);
			if (!info) {
				const targetEl = event.target instanceof Element ? event.target : null;
				const editorImg = targetEl?.closest<HTMLImageElement>('img[data-jxg-image-src]');
				if (editorImg && targetEl?.closest('.cm-editor')) {
					this.blockDragStart(event);
					return;
				}
			}
			if (info) {
				const prepared = this.prepareDrag(info.img, info.cmEl);
				if (!prepared && info.img.getAttribute('data-jxg-image-src')) {
					this.blockDragStart(event);
					return;
				}
				if (prepared) {
					const rect = info.img.getBoundingClientRect();
					const win = info.img.ownerDocument.defaultView ?? window;
					const created: PendingPointerDrag = {
						pointerId: -1,
						startX: event.clientX,
						startY: event.clientY,
						grabOffsetX: event.clientX - rect.left,
						grabOffsetY: event.clientY - rect.top,
						img: info.img,
						drag: prepared,
						win,
						doc: info.img.ownerDocument,
						started: false,
						ghostEl: null,
						lastClientY: event.clientY,
						scrollRaf: null,
						baselineText: prepared.editor.getValue(),
						listeners: [],
					};
					pending = created;
					this.pending = created;
					this.lastCleanup = { drag: prepared, baselineText: created.baselineText, at: Date.now() };
					this.addPointerListener(created, win, 'pointermove', (ev) => this.handlePointerMove(ev as PointerEvent), true);
					this.addPointerListener(created, win, 'pointerup', (ev) => this.handlePointerUp(ev as PointerEvent), true);
					this.addPointerListener(created, win, 'pointercancel', () => this.cleanupPointer(), true);
					this.addPointerListener(created, win, 'keydown', (ev) => {
						if ((ev as KeyboardEvent).key === 'Escape') {
							this.cleanupPointer();
						}
					}, true);
					this.addPointerListener(created, win, 'blur', () => this.cleanupPointer(), false);
					this.addPointerListener(created, win, 'wheel', (ev) => this.handleWheel(ev as WheelEvent), true);
				}
			}
		}
		if (!pending) {
			return;
		}
		this.blockDragStart(event);
	}

	private blockDragStart(event: DragEvent): void {
		// 阻止 Obsidian / CodeMirror 走原生拖拽（拖出原始图片并在落点插入 ![[xx.png]]）。
		try {
			event.preventDefault();
			event.stopPropagation();
			event.stopImmediatePropagation();
			event.dataTransfer?.clearData();
		} catch {
			// ignore
		}
	}

	/** 指针移动：超过阈值后进入拖拽，显示当前渲染状态的图片预览。 */
	private handlePointerMove(event: PointerEvent): void {
		const pending = this.pending;
		if (!pending || (pending.pointerId !== -1 && event.pointerId !== pending.pointerId)) {
			return;
		}
		if (!pending.started) {
			const dx = event.clientX - pending.startX;
			const dy = event.clientY - pending.startY;
			if (Math.hypot(dx, dy) < DRAG_THRESHOLD) {
				return;
			}
			pending.started = true;
			try {
				event.preventDefault();
			} catch {
				// ignore
			}
			this.startGhost(pending);
		}
		try {
			event.preventDefault();
		} catch {
			// ignore
		}
		pending.lastClientY = event.clientY;
		if (pending.ghostEl) {
			pending.ghostEl.style.left = `${event.clientX - pending.grabOffsetX}px`;
			pending.ghostEl.style.top = `${event.clientY - pending.grabOffsetY}px`;
		}
	}

	private handlePointerUp(event: PointerEvent): void {
		const pending = this.pending;
		if (!pending || (pending.pointerId !== -1 && event.pointerId !== pending.pointerId)) {
			return;
		}
		if (!pending.started) {
			this.cleanupPointer();
			return;
		}
		try {
			event.preventDefault();
			event.stopPropagation();
		} catch {
			// ignore
		}
		const drag = pending.drag;
		this.suppressClickUntil = Date.now() + 350;
		this.suppressDropUntil = Date.now() + 900;
		this.cleanupPointer();
		const resolved = this.resolveDropOffset(drag, event.clientX, event.clientY);
		if (resolved) {
			this.moveBlock(drag, resolved.offset);
		}
		this.scheduleStrayCleanup(drag, pending.baselineText);
	}

	/**
	 * 将指针位置换算为文档落点。
	 * 关键：落在已渲染图片块上时按「上半 / 下半」决定插到该块前或后，
	 * 而不是直接采用 posAtCoords（它总是指向块首，导致拖到另一张图下半部仍插在前面）。
	 */
	private resolveDropOffset(drag: DraggedBlock, clientX: number, clientY: number): { offset: number; reason: string } | null {
		const editor = drag.editor;
		const cm = drag.cm;
		const text = editor.getValue();
		const lines = text.split('\n');
		const lineStarts: number[] = [];
		let running = 0;
		for (const line of lines) {
			lineStarts.push(running);
			running += line.length + 1;
		}
		const cmRect = drag.cmEl.getBoundingClientRect();
		const withinEditorX = clientX >= cmRect.left - 24 && clientX <= cmRect.right + 24;

		// 1) 指针落在某张已渲染插件图片的纵向范围内
		if (withinEditorX) {
			const images = Array.from(drag.cmEl.querySelectorAll<HTMLImageElement>('img[data-jxg-image-src]'));
			for (const img of images) {
				const rect = img.getBoundingClientRect();
				if (rect.height <= 0 || clientY < rect.top || clientY > rect.bottom) {
					continue;
				}
				const block = this.blockForRenderedImage(drag, img);
				if (!block) {
					continue;
				}
				// 拖拽自身的原始位置：不移动
				if (block.fromOffset === drag.fromOffset) {
					return { offset: block.fromOffset, reason: 'over-self' };
				}
				const lowerHalf = clientY >= rect.top + rect.height / 2;
				const fromLine = editor.offsetToPos(block.fromOffset).line;
				const toLine = editor.offsetToPos(Math.max(block.fromOffset, block.toOffset - 1)).line;
				if (lowerHalf) {
					const afterLine = toLine + 1;
					const offset = afterLine >= lines.length ? text.length : (lineStarts[afterLine] ?? text.length);
					return { offset, reason: `after-block:${fromLine}` };
				}
				const offset = lineStarts[fromLine] ?? block.fromOffset;
				return { offset, reason: `before-block:${fromLine}` };
			}
		}

		// 2) 指针在编辑器纵向范围之外：直接落到文档开头/末尾
		if (clientY > cmRect.bottom) {
			return { offset: text.length, reason: 'below-editor' };
		}
		if (clientY < cmRect.top) {
			return { offset: 0, reason: 'above-editor' };
		}

		// 3) 其余区域：按编辑器坐标
		let dropOffset: number | null = null;
		try {
			dropOffset = cm.posAtCoords?.({ x: clientX, y: clientY }, false) ?? null;
		} catch {
			dropOffset = null;
		}
		if (dropOffset === null || dropOffset < 0) {
			return null;
		}
		return { offset: dropOffset, reason: 'coords' };
	}

	/** 把已渲染的图片 DOM 映射到它在源码中的 HTML 块。 */
	private blockForRenderedImage(drag: DraggedBlock, img: HTMLImageElement): BlockRange | null {
		const source = img.getAttribute('data-jxg-image-src') ?? '';
		const text = drag.editor.getValue();
		const blocks = this.findBlocks(text, source);
		if (blocks.length === 0) {
			return null;
		}
		const byDom = this.pickBlockForDomNode(drag.cm, img, blocks);
		if (byDom) {
			return byDom;
		}
		if (blocks.length === 1) {
			return blocks[0] ?? null;
		}
		// 同图多次出现：按 DOM 中的出现顺序对应源码中的块顺序
		const sameSourceImages = Array.from(drag.cmEl.querySelectorAll<HTMLImageElement>('img[data-jxg-image-src]'))
			.filter((item) => normalizeComparablePath(item.getAttribute('data-jxg-image-src') ?? '') === normalizeComparablePath(source));
		const index = sameSourceImages.indexOf(img);
		return index >= 0 && index < blocks.length ? blocks[index] ?? null : null;
	}

	/**
	 * 兜底清理：拖拽期间若 Obsidian 仍向编辑器插入了原始图片嵌入行（![[xx.png]] / ![](path)），
	 * 延迟比对拖拽前文本，把新增的原始嵌入行删除，确保只保留被移动的 HTML 块。
	 */
	private scheduleStrayCleanup(drag: DraggedBlock, baselineText: string): void {
		for (const delay of [120, 400, 900]) {
			const win = this.pending?.win ?? (drag.cmEl.ownerDocument?.defaultView ?? window);
			win.setTimeout(() => this.removeStrayRawEmbeds(drag, baselineText), delay);
		}
	}

	private removeStrayRawEmbeds(drag: DraggedBlock, baselineText: string): void {
		if (this.cleaningStray) {
			return;
		}
		const countRaw = (text: string): Map<string, number> => {
			const counts = new Map<string, number>();
			for (const line of text.split('\n')) {
				const trimmed = line.trim();
				if (!RAW_IMAGE_EMBED_LINE.test(trimmed)) {
					continue;
				}
				counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
			}
			return counts;
		};
		const current = drag.editor.getValue();
		const before = countRaw(baselineText);
		const now = countRaw(current);
		const strayLines = new Set<string>();
		for (const [line, count] of now) {
			if (count > (before.get(line) ?? 0)) {
				const embedded = extractEmbeddedFileName(line);
				if (embedded) {
					const embeddedBase = baseFileName(embedded);
					if (embeddedBase === baseFileName(drag.source) || this.isImageReferencedByHtmlBlock(current, embedded)) {
						strayLines.add(line);
					}
				}
			}
		}
		if (strayLines.size === 0) {
			return;
		}
		this.cleaningStray = true;
		try {
			const lines = current.split('\n');
			const changes: EditorChange[] = [];
			for (let index = lines.length - 1; index >= 0; index--) {
				const trimmed = (lines[index] ?? '').trim();
				if (!strayLines.has(trimmed)) {
					continue;
				}
				const from = { line: index, ch: 0 };
				const to = index + 1 < lines.length ? { line: index + 1, ch: 0 } : { line: index, ch: (lines[index] ?? '').length };
				changes.push({ from, to, text: '' });
			}
			if (changes.length > 0) {
				drag.editor.transaction({ changes });
			}
		} catch {
			// 清理失败不影响主流程
		} finally {
			this.cleaningStray = false;
		}
	}

	private isImageReferencedByHtmlBlock(text: string, fileName: string): boolean {
		const target = normalizeComparablePath(fileName).split('/').pop() ?? '';
		if (!target) {
			return false;
		}
		const pattern = /<img\b[^>]*?(?:data-jxg-image-src|src)=["']([^"']+)["'][^>]*>/gi;
		for (const match of text.matchAll(pattern)) {
			const value = match[1] ?? '';
			let decoded = value;
			try {
				decoded = decodeURIComponent(value);
			} catch {
				// keep
			}
			if (normalizeComparablePath(decoded).split('/').pop() === target) {
				return true;
			}
		}
		return false;
	}

	/** 全局 drop 兜底：只要紧接在我们的图片拖拽之后，阻止 Obsidian 往编辑器插入原始嵌入。 */
	handleAnyDrop(event: DragEvent): void {
		const target = event.target instanceof Element ? event.target : null;
		if (!target?.closest('.cm-editor')) {
			return;
		}
		if (Date.now() >= this.suppressDropUntil) {
			return;
		}
		const cleanup = this.lastCleanup;
		if (cleanup && Date.now() - cleanup.at < 5000) {
			const win = cleanup.drag.cmEl.ownerDocument?.defaultView ?? window;
			for (const delay of [0, 150, 500]) {
				win.setTimeout(() => this.removeStrayRawEmbeds(cleanup.drag, cleanup.baselineText), delay);
			}
		}
		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
	}

	handleClickCapture(event: MouseEvent): void {
		if (Date.now() < this.suppressClickUntil) {
			event.preventDefault();
			event.stopPropagation();
			event.stopImmediatePropagation();
		}
	}

	/* -------------------- 内部实现 -------------------- */

	private addPointerListener(
		pending: PendingPointerDrag,
		target: EventTarget,
		type: string,
		handler: EventListener,
		capture: boolean,
	): void {
		target.addEventListener(type, handler, capture);
		pending.listeners.push({ target, type, handler, capture });
	}

	private cleanupPointer(): void {
		const pending = this.pending;
		if (!pending) {
			return;
		}
		for (const { target, type, handler, capture } of pending.listeners) {
			try {
				target.removeEventListener(type, handler, capture);
			} catch {
				// ignore
			}
		}
		pending.listeners = [];
		if (pending.scrollRaf !== null) {
			pending.win.cancelAnimationFrame(pending.scrollRaf);
			pending.scrollRaf = null;
		}
		if (pending.ghostEl) {
			pending.ghostEl.remove();
			pending.ghostEl = null;
		}
		pending.img.classList.remove('is-jxg-drag-source');
		this.pending = null;
	}

	private startGhost(pending: PendingPointerDrag): void {
		const rect = pending.img.getBoundingClientRect();
		const ghost = pending.img.cloneNode(true) as HTMLImageElement;
		// 清除原图内联样式（max-width / margin 等），尺寸与位置统一由 ghost 样式类控制
		ghost.removeAttribute('style');
		ghost.classList.add('jxg-image-drag-ghost');
		ghost.setAttribute('draggable', 'false');
		ghost.setCssProps({
			left: `${rect.left}px`,
			top: `${rect.top}px`,
			width: `${rect.width}px`,
			height: `${rect.height}px`,
		});
		pending.doc.body.appendChild(ghost);
		pending.ghostEl = ghost;
		pending.img.classList.add('is-jxg-drag-source');
		this.startAutoScrollLoop(pending);
	}

	/** 拖拽期间按住滚轮滚动编辑器，同时移动预览图位置。 */
	private handleWheel(event: WheelEvent): void {
		const pending = this.pending;
		if (!pending || !pending.started) {
			return;
		}
		const scroller = getScroller(pending.drag.cmEl);
		if (!scroller) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
		const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? scroller.clientHeight : 1;
		scroller.scrollTop += event.deltaY * unit;
	}

	/** 指针停在编辑器上下边缘时持续自动滚动，可把大图拖到文档任意位置。 */
	private startAutoScrollLoop(pending: PendingPointerDrag): void {
		if (pending.scrollRaf !== null) {
			return;
		}
		const step = (): void => {
			if (this.pending !== pending || !pending.started) {
				pending.scrollRaf = null;
				return;
			}
			const scroller = getScroller(pending.drag.cmEl);
			if (scroller) {
				const rect = scroller.getBoundingClientRect();
				const edge = Math.min(90, Math.max(48, rect.height * 0.18));
				const y = pending.lastClientY;
				let delta = 0;
				if (y < rect.top + edge) {
					const depth = Math.max(0, rect.top + edge - y);
					delta = -Math.min(30, 3 + Math.round(depth / 3));
				} else if (y > rect.bottom - edge) {
					const depth = Math.max(0, y - (rect.bottom - edge));
					delta = Math.min(30, 3 + Math.round(depth / 3));
				}
				if (delta !== 0) {
					const before = scroller.scrollTop;
					scroller.scrollTop = before + delta;
					if (scroller.scrollTop !== before) {
						this.syncGhostToPointer(pending);
					}
				}
			}
			pending.scrollRaf = pending.win.requestAnimationFrame(step);
		};
		pending.scrollRaf = pending.win.requestAnimationFrame(step);
	}

	private syncGhostToPointer(pending: PendingPointerDrag): void {
		if (!pending.ghostEl) {
			return;
		}
		// ghost 跟随指针（lastClientY），滚轮仅改变底层文档位置。
		pending.ghostEl.setCssProps({ top: `${pending.lastClientY - pending.grabOffsetY}px` });
	}



	/** 通过坐标或事件目标定位正在拖拽的插件图片。 */
	private resolveDragAtPoint(target: EventTarget | null, x: number, y: number): { img: HTMLImageElement; cmEl: Element } | null {
		const targetEl = target instanceof Element ? target : null;
		const cmEl = targetEl?.closest('.cm-editor') ?? null;
		if (!cmEl) {
			return null;
		}
		// 1) 坐标落在某张插件图片的可见矩形内（最可靠，不依赖 target 具体是 img 还是包装元素）。
		let best: { img: HTMLImageElement; area: number } | null = null;
		for (const img of Array.from(cmEl.querySelectorAll<HTMLImageElement>('img[data-jxg-image-src]'))) {
			const rect = img.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) {
				continue;
			}
			if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
				const area = rect.width * rect.height;
				if (!best || area < best.area) {
					best = { img, area };
				}
			}
		}
		if (best) {
			return { img: best.img, cmEl };
		}
		// 2) 回退到 target 自身或其祖先/内部。
		if (targetEl) {
			const img = targetEl.closest<HTMLImageElement>('img[data-jxg-image-src]')
				?? targetEl.querySelector<HTMLImageElement>('img[data-jxg-image-src]');
			if (img) {
				return { img, cmEl };
			}
		}
		return null;
	}

	private prepareDrag(img: HTMLImageElement, cmEl: Element): DraggedBlock | null {
		const owner = this.findMarkdownEditor(cmEl);
		if (!owner) {
			return null;
		}
		const { editor, filePath } = owner;
		const cm = getCmView(editor);
		if (!cm) {
			return null;
		}
		const source = img.getAttribute('data-jxg-image-src') ?? '';
		const text = editor.getValue();
		const blocks = this.findBlocks(text, source);
		if (blocks.length === 0) {
			return null;
		}
		const chosen = this.pickBlockForDomNode(cm, img, blocks)
			?? this.pickBlockForCursor(editor, blocks)
			?? blocks[blocks.length - 1];
		if (!chosen) {
			return null;
		}
		return {
			editor,
			cm,
			cmEl,
			filePath,
			fromOffset: chosen.fromOffset,
			toOffset: chosen.toOffset,
			blockText: chosen.blockText,
			source: chosen.source,
		};
	}

	private findMarkdownEditor(cmEl: Element): { editor: Editor; filePath: string } | null {
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			if (leaf.view instanceof MarkdownView && leaf.view.containerEl.contains(cmEl)) {
				return { editor: leaf.view.editor, filePath: leaf.view.file?.path ?? '' };
			}
		}
		return null;
	}

	private findBlocks(text: string, source: string): BlockRange[] {
		const target = normalizeComparablePath(source);
		if (!target) {
			return [];
		}
		const blocks: BlockRange[] = [];
		const pattern = new RegExp(IMAGE_BLOCK_PATTERN.source, 'gi');
		for (const match of text.matchAll(pattern)) {
			if (match.index === undefined) {
				continue;
			}
			const parsed = parseImageHtml(match[0]);
			if (!parsed || normalizeComparablePath(parsed.src) !== target) {
				continue;
			}
			blocks.push({
				fromOffset: match.index,
				toOffset: match.index + match[0].length,
				blockText: match[0],
				source: parsed.src,
			});
		}
		return blocks;
	}

	/** 同一图片在笔记中出现多次时，用渲染 DOM 对应的文档位置定位被拖动的那个块。 */
	private pickBlockForDomNode(cm: CmViewLike, img: HTMLElement, blocks: BlockRange[]): BlockRange | null {
		if (typeof cm.posAtDOM !== 'function') {
			return null;
		}
		const nodes: Array<{ node: Node; offset?: number }> = [
			{ node: img },
			...(img.parentElement ? [{ node: img.parentElement }] : []),
			...(img.parentElement?.parentElement ? [{ node: img.parentElement.parentElement }] : []),
		];
		for (const { node, offset } of nodes) {
			let pos: number;
			try {
				pos = cm.posAtDOM(node, offset);
			} catch {
				continue;
			}
			if (typeof pos !== 'number') {
				continue;
			}
			const containing = blocks.find((block) => pos >= block.fromOffset && pos <= block.toOffset);
			if (containing) {
				return containing;
			}
			const nearest = blocks
				.map((block) => ({ block, distance: Math.min(Math.abs(pos - block.fromOffset), Math.abs(pos - block.toOffset)) }))
				.sort((a, b) => a.distance - b.distance)[0];
			if (nearest && nearest.distance <= 2) {
				return nearest.block;
			}
		}
		return null;
	}

	private pickBlockForCursor(editor: Editor, blocks: BlockRange[]): BlockRange | null {
		try {
			const offset = editor.posToOffset(editor.getCursor());
			return blocks.find((block) => offset >= block.fromOffset && offset <= block.toOffset) ?? null;
		} catch {
			return null;
		}
	}

	private moveBlock(drag: DraggedBlock, dropOffset: number): void {
		const editor = drag.editor;
		const text = editor.getValue();
		// 文档在拖动期间可能变化，按当前内容重新定位块。
		const blocks = this.findBlocks(text, drag.source);
		const block = blocks.find((item) => item.fromOffset === drag.fromOffset)
			?? blocks.find((item) => item.fromOffset <= drag.fromOffset && drag.fromOffset <= item.toOffset)
			?? blocks[blocks.length - 1];
		if (!block) {
			return;
		}
		const lines = text.split('\n');
		const lineStarts: number[] = [];
		let running = 0;
		for (const line of lines) {
			lineStarts.push(running);
			running += line.length + 1;
		}
		const lineAt = (offset: number): number => editor.offsetToPos(Math.max(0, Math.min(offset, text.length))).line;
		const fromLine = lineAt(block.fromOffset);
		const toLine = lineAt(Math.max(block.fromOffset, block.toOffset - 1));
		const blockLineCount = toLine - fromLine + 1;
		const blockText = lines.slice(fromLine, toLine + 1).join('\n');
		const removeStart = lineStarts[fromLine] ?? block.fromOffset;
		const removeEnd = toLine + 1 < lines.length ? (lineStarts[toLine + 1] ?? text.length) : text.length;

		const clampedDrop = Math.max(0, Math.min(dropOffset, text.length));
		const dropPos = editor.offsetToPos(clampedDrop);
		const dropLine = dropPos.line;
		const dropLineLength = (lines[dropLine] ?? '').length;
		let targetLine: number;
		if (clampedDrop >= text.length) {
			targetLine = lines.length;
		} else if (dropLineLength > 0 && dropPos.ch >= dropLineLength) {
			// 落在某行行尾：插到该行之后
			targetLine = dropLine + 1;
		} else {
			targetLine = dropLine;
		}
		if (targetLine >= fromLine && targetLine <= toLine) {
			return;
		}
		const adjustedTarget = targetLine > toLine ? targetLine - blockLineCount : targetLine;
		if (adjustedTarget === fromLine) {
			// 拖回原位置
			return;
		}
		const insertionOrig = targetLine >= lines.length ? text.length : (lineStarts[targetLine] ?? text.length);
		const insertText = `${blockText}\n`;
		const removeFrom = editor.offsetToPos(removeStart);
		const removeTo = editor.offsetToPos(removeEnd);
		const changes: EditorChange[] = [];
		if (insertionOrig === removeEnd) {
			changes.push({ from: removeFrom, to: removeTo, text: insertText });
		} else if (insertionOrig < removeStart) {
			const insertAt = editor.offsetToPos(insertionOrig);
			changes.push({ from: insertAt, to: insertAt, text: insertText });
			changes.push({ from: removeFrom, to: removeTo, text: '' });
		} else {
			const insertAt = editor.offsetToPos(insertionOrig);
			changes.push({ from: removeFrom, to: removeTo, text: '' });
			changes.push({ from: insertAt, to: insertAt, text: insertText });
		}
		editor.transaction({ changes });

		// 移动后把光标落在图片块相邻的非图片行，保证图片重新渲染且不会把高亮切到相邻图片。
		const newLines = editor.getValue().split('\n');
		const afterBlockLine = adjustedTarget + blockLineCount;
		const candidates = [afterBlockLine, adjustedTarget - 1];
		let cursorLine = -1;
		for (const candidate of candidates) {
			if (candidate < 0 || candidate >= newLines.length) {
				continue;
			}
			const lineText = newLines[candidate] ?? '';
			if (!IMAGE_LINE_HINT.test(lineText)) {
				cursorLine = candidate;
				break;
			}
		}
		if (cursorLine < 0) {
			cursorLine = Math.min(Math.max(adjustedTarget, 0), Math.max(newLines.length - 1, 0));
		}
		editor.setCursor({ line: cursorLine, ch: 0 });
	}
}
