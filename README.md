<p align="center">
  <img src="https://img.shields.io/badge/version-3.0.6-8a817c?style=flat-square&labelColor=3f3b38" alt="Version 3.0.6">
  <img src="https://img.shields.io/badge/license-Apache--2.0-8a817c?style=flat-square&labelColor=3f3b38" alt="License Apache 2.0">
  <img src="https://img.shields.io/badge/Obsidian-%E2%89%A51.7.2-8a817c?style=flat-square&labelColor=3f3b38" alt="Obsidian 1.7.2 or later">
</p>

<h1 align="center">JXG Image Manager</h1>

<p align="center"><strong>JXG · 觉醒谷</strong> — organize images in Obsidian by category, keyword, and metadata, and add them to notes with custom HTML + CSS formatting.</p>

English · [Chinese (Simplified)](./README.zh-CN.md)

---

**JXG Image Manager**  
Developer: JxgAI  

Release: **3.0.6** · Git Tag: `3.0.6`  
Repository: https://github.com/dazhizn/jxg-image-manager

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Settings](#settings)
- [Commands](#commands)
- [Sidebar Manager](#sidebar-manager)
- [Image Parameters](#image-parameters)
- [Metadata Format](#metadata-format)
- [Version & Changelog](#version--changelog)
- [Development](#development)
- [Privacy](#privacy)
- [License & Attribution](#license--attribution)

## Features

- **Multi-category management** — Each category has its own image folder and JSON metadata file.
- **Auto-capture new images** — Detects new images in the vault and guides category selection and metadata entry.
- **Auto-move images** — Moves images into their category folder on save, with configurable name-conflict handling.
- **JSON database and index** — Keys metadata by vault-relative path and maintains `_images/jxg_image_index.json`.
- **Two-level category folders** — Category folder cards (cover, name, count) on the outer view; click to open the image list, with cross-category search.
- **Note-to-sidebar highlight sync** — Click an image in a note or move the cursor into an image reference to locate and highlight its category and image card.
- **Auto-colored keyword tags** — Syntax-highlight-style colors assigned per keyword, adaptive to light and dark themes.
- **Batch operations and bulk indexing** — Multi-select move/delete, plus bulk indexing from the file explorer context menu.
- **Image parameters** — Alignment, width/height, aspect ratio, margins, padding, borders, alt text, smart unit completion, live preview, and syntax-highlighted HTML output.
- **Remembered parameters and edit mode** — Clicking **Add** again on the same image restores its last full parameters and updates the existing HTML block in place; parameters persist per image path and migrate on rename/move.
- **Drag to reposition** — Drag a rendered plugin image in a note to move the entire HTML block with all styles preserved; edge auto-scroll and wheel scrolling are supported, with no raw image embed created.
- **Consistency maintenance and export** — Tracks rename/move/delete events; exports metadata as Markdown tables or JSON.

## Screenshots

### Sidebar Manager

![Sidebar Manager](assets/screenshots/sidebar-manager.png)

### Image Parameters

![Image Parameters](assets/screenshots/image-parameters.png)

## Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [3.0.6 Release](https://github.com/dazhizn/jxg-image-manager/releases/tag/3.0.6).
2. Copy them into `<Vault>/.obsidian/plugins/jxg-image-manager/`.
3. Reload Obsidian and enable **JXG Image Manager** in **Settings → Community plugins**.

The plugin ID is `jxg-image-manager`.

## Quick Start

1. Click the ribbon icon or run **Open image manager** from the command palette.
2. Under **Settings → Metadata**, review the default category or add new ones.
3. Drop or paste an image into the vault, choose a category, and fill in metadata.
4. Open the category folder in the sidebar and click **Add** on an image card to insert it with custom formatting.

## Settings

| Setting | Description | Default |
|---------|-------------|---------|
| **Watched image extensions** | Comma-separated list | `png, jpg, jpeg, gif, svg, webp, bmp` |
| **Force category selection on add** | Always prompt for category when adding | On |
| **Name-conflict strategy** | Duplicate-name handling on move | Append number suffix |
| **Clean up empty directories** | Delete empty source folders after move | On |
| **Custom metadata fields** | Extra fields per image, comma-separated | — |
| **Sub-categories** | Add / edit / delete categories with custom image and metadata paths | Default category protected |

## Commands

| Command | Description |
|---------|-------------|
| **Open image manager** | Open the sidebar manager view |
| **Add image metadata** | Manually pick an image and enter metadata |
| **Add metadata for images in current note** | Process image links from the active note / selection |
| **Edit current image metadata** | Edit metadata when the active file is an image |
| **Move image to other category** | Migrate an image to another category |
| **Rescan all categories consistency** | Check folders and JSON; clean up stale records |
| **Copy metadata as text** | Copy selected scope as Markdown table or JSON |
| **Scan unclassified images** | Find images not yet managed by any category |
| **Format inserted image** | Adjust formatting of an existing HTML image block |

## Sidebar Manager

- **Two-level category folders** — Outer folder cards, inner image list with **← Back to categories**; search spans all categories.
- **Sticky top bar** — Brand header, search, keyword dropdown, refresh / new category / batch actions.
- **Filtering** — Filename or description search; keyword dropdown applies immediately.
- **Card view** — Thumbnail, filename, category, path, description, and auto-colored keyword tags.
- **Actions** — Add (with formatting / edit), edit, move, delete, right-click menu, and batch operations.
- **Highlight sync** — Note images and sidebar cards locate and highlight each other.
- **Folder sync** — Deleting a folder in the file explorer removes its category.

## Image Parameters

Click **Add** on an image card to open the parameters dialog:

- **Size & alignment** — Left / Center / Right, width and height, keep aspect ratio; plain numbers get units automatically.
- **Spacing** — Margin and padding split into vertical / horizontal fields.
- **Border** — Style (none / solid / dashed / dotted), width, color; unavailable fields are disabled.
- **Live preview & HTML output** — Real-time preview and syntax-highlighted `div > img` code.

The generated HTML is inserted as its own block at the last active Markdown cursor position (renders immediately, no extra Enter needed):

```html
<div style="text-align: center;"><img src="_images/sunset.jpg" data-jxg-image-src="_images/sunset.jpg" alt="sunset" style="max-width: 100%; width: 320px; height: auto; margin: 8px 0; padding: 0;"></div>
```

Clicking **Add** again on that image opens **Edit image format** with the last full parameters pre-filled and replaces the existing HTML block in place. You can also place the cursor inside the HTML block and run **Format inserted image**.

## Metadata Format

```json
{
  "Photos/Landscape/sunset.jpg": {
    "fileName": "Sunset Over the Ocean",
    "description": "A beautiful sunset captured at the beach.",
    "keywords": ["sunset", "ocean", "photography"],
    "dateAdded": "2026-06-12T10:30:00.000Z",
    "lastModified": "2026-06-12T10:30:00.000Z",
    "customFields": {
      "source": "Camera import"
    }
  }
}
```

A `.bak` backup is written before each JSON update.

## Version & Changelog

Release: **3.0.6** (Git Tag `3.0.6`).  
See [CHANGELOG.md](CHANGELOG.md) for full details.

## Development

```bash
npm install
npm run dev        # watch build
npm run typecheck  # type check only
npm run build      # production build
npm run lint       # lint
npm run verify     # verify release artifacts
```

Release artifacts: `main.js`, `manifest.json`, `styles.css`.

## Privacy

Fully offline and local-only: no network requests, no telemetry, no data leaves your vault, and no debug log files. The plugin only reads, moves, and deletes images inside your vault plus its own metadata JSON files.

## License & Attribution

- Original and refactored code in this project is licensed under the [Apache License, Version 2.0](LICENSE) (Copyright © 2026 JxgAI).
- Developer: JxgAI
