/**
 * 交付物自检：检查可安装文件、manifest、样式、图标与许可证是否齐全且一致。
 * 用法：npm run verify（node scripts/verify-dist.mjs）
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
let failures = 0

const ok = (message) => console.log(`  [OK] ${message}`)
const fail = (message) => {
	failures++
	console.error(`  [FAIL] ${message}`)
}

const read = (file) => readFileSync(resolve(root, file), 'utf8')

console.log('1. 必需文件')
for (const file of [
	'manifest.json',
	'versions.json',
	'main.js',
	'styles.css',
	'assets/logo.svg',
	'assets/screenshots/sidebar-manager.png',
	'assets/screenshots/image-parameters.png',
	'README.md',
	'README.zh-CN.md',
	'LICENSE',
	'LICENSE-THIRD-PARTY-MIT',
	'NOTICE.md',
	'package.json',
	'tsconfig.json',
	'esbuild.config.mjs',
	'eslint.config.mts',
	'.gitattributes',
	'scripts/verify-dist.mjs'
]) {
	if (existsSync(resolve(root, file)) && statSync(resolve(root, file)).size > 0) ok(file)
	else fail(`缺少或为空：${file}`)
}

console.log('\n2. manifest.json')
const manifest = JSON.parse(read('manifest.json'))
const expectManifest = {
	id: 'jxg-image-manager',
	name: 'JXG Image Manager',
	author: 'JxgAI',
	isDesktopOnly: false
}
for (const [key, value] of Object.entries(expectManifest)) {
	if (manifest[key] === value) ok(`${key} = ${JSON.stringify(value)}`)
	else fail(`${key} 期望 ${JSON.stringify(value)}，实际 ${JSON.stringify(manifest[key])}`)
}
if (/^\d+\.\d+\.\d+$/.test(manifest.version ?? '')) ok(`version = ${manifest.version}`)
else fail(`version 非语义化版本号：${manifest.version}`)
if (typeof manifest.description === 'string' && manifest.description.length >= 10) ok('description 已填写')
else fail('description 缺失或过短')
if (manifest.authorUrl === undefined) ok('authorUrl 未填写（与 author=JxgAI 保持一致）')
else if (/^https?:\/\/\S+$/.test(manifest.authorUrl)) ok(`authorUrl = ${manifest.authorUrl}`)
else fail(`authorUrl 不合法：${manifest.authorUrl}`)
if (manifest.license === undefined) ok('manifest 未包含非标准 license 字段（许可由 LICENSE + package.json 承担）')
else fail(`manifest 不应包含非标准 license 字段：${manifest.license}`)
if (!/obsidian/i.test(manifest.description ?? '')) ok('description 不含 Obsidian')
else fail('description 不应包含 Obsidian')
if (manifest.description?.endsWith('.')) ok('description 以句号结尾')
else fail('description 应以句号结尾')
if ((manifest.description ?? '').length <= 250) ok(`description 长度 ${manifest.description.length} ≤ 250`)
else fail(`description 过长（${manifest.description.length} > 250）`)
if (typeof manifest.minAppVersion === 'string' && /^\d+\.\d+\.\d+$/.test(manifest.minAppVersion)) {
	ok(`minAppVersion = ${manifest.minAppVersion}`)
} else fail('minAppVersion 缺失或非语义化版本号')

console.log('\n3. versions.json 与 package.json')
const versions = JSON.parse(read('versions.json'))
if (versions[manifest.version] === manifest.minAppVersion) ok(`versions 与 manifest 一致（${manifest.version} → ${manifest.minAppVersion}）`)
else fail(`versions.json 中缺少 ${manifest.version}: ${manifest.minAppVersion}`)
const pkg = JSON.parse(read('package.json'))
if (pkg.version === manifest.version) ok(`package.json version 与 manifest 一致（${pkg.version}）`)
else fail(`package.json version（${pkg.version}）与 manifest（${manifest.version}）不一致`)
if (pkg.private === true) ok('package.json private = true')
else fail('package.json 应设置 private: true')
if (pkg.author === manifest.author) ok(`package.json author = ${pkg.author}`)
else fail(`package.json author 应为 ${manifest.author}，实际 ${pkg.author}`)
if (pkg.license === 'Apache-2.0') ok('package.json license = Apache-2.0')
else fail(`package.json license 应为 Apache-2.0，实际 ${pkg.license}`)
for (const script of ['typecheck', 'build', 'lint', 'verify']) {
	if (pkg.scripts?.[script]) ok(`package.json scripts.${script} 已定义`)
	else fail(`package.json 缺少 scripts.${script}`)
}

console.log('\n4. 构建产物 main.js')
const bundle = read('main.js')
const decodedBundle = bundle.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
const bundleSize = statSync(resolve(root, 'main.js')).size
if (bundleSize > 40_000) ok(`main.js 体积 ${(bundleSize / 1024).toFixed(1)} KB`)
else fail(`main.js 体积异常（${bundleSize} 字节）`)
for (const [label, pattern] of [
	['插件入口类导出', /module\.exports=|exports\.default/],
	['插件 ID', /jxg-image-manager/],
	['声明式设置 getSettingDefinitions', /getSettingDefinitions/],
	['视图类型', /jxg-image-manager-view/],
	['元数据索引路径', /jxg_image_index/],
	['拖拽预览样式类', /jxg-image-drag-ghost/],
	['中文界面文案', /分类名称不能为空/]
]) {
	if (pattern.test(decodedBundle)) ok(`main.js 包含：${label}`)
	else fail(`main.js 缺少：${label}`)
}
const requires = [...bundle.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1])
const allowedRequires = new Set(['obsidian', 'electron'])
const badRequires = requires.filter((name) => !allowedRequires.has(name) && !name.startsWith('node:'))
if (badRequires.length === 0) ok(`运行时仅依赖 Obsidian 内置模块（${[...new Set(requires)].join(', ') || '无'}）`)
else fail(`发现未打包进 bundle 的外部依赖：${badRequires.join(', ')}`)
if (/sk-[A-Za-z0-9]{20,}/.test(bundle)) fail('main.js 中疑似硬编码 API Key')
else ok('未发现硬编码 API Key')
for (const [label, pattern] of [
	['requestUrl', /requestUrl\s*\(/],
	['fetch', /\bfetch\s*\(/],
	['XMLHttpRequest', /XMLHttpRequest/],
	['WebSocket', /new\s+WebSocket\s*\(/]
]) {
	if (pattern.test(decodedBundle)) fail(`main.js 中存在网络请求代码：${label}（纯本地插件不应发起网络请求）`)
	else ok(`main.js 无 ${label} 网络请求`)
}

console.log('\n5. styles.css')
const css = read('styles.css')
if (css.includes('.jxg-image-manager-view')) ok('包含侧边栏样式 .jxg-image-manager-view')
else fail('缺少侧边栏样式')
if (css.includes('--background-primary') && css.includes('--text-normal')) ok('使用 Obsidian 主题变量（自动适配深浅色）')
else fail('未使用 Obsidian 主题变量')
if (css.includes('!important')) fail('styles.css 仍包含 !important')
else ok('styles.css 不含 !important')
if (css.includes('body > img.jxg-image-drag-ghost') && css.includes('body img.is-jxg-drag-source')) {
	ok('拖拽预览样式使用高优先级选择器替代 !important')
} else fail('拖拽预览样式选择器缺失')

console.log('\n6. 图标、截图与许可')
const logo = read('assets/logo.svg')
if (logo.includes('<svg') && /viewBox="[\d\s.]+"/.test(logo)) ok('assets/logo.svg 为独立 SVG 图标')
else fail('assets/logo.svg 非法')
for (const shot of ['assets/screenshots/sidebar-manager.png', 'assets/screenshots/image-parameters.png']) {
	const size = statSync(resolve(root, shot)).size
	if (size > 1000) ok(`${shot}（${(size / 1024).toFixed(0)} KB）`)
	else fail(`${shot} 体积异常`)
}
const license = read('LICENSE')
if (license.includes('Apache License') && license.includes('Version 2.0') && license.includes('limitations under the License')) {
	ok('LICENSE 为 Apache License 2.0 全文')
} else fail('LICENSE 缺少 Apache License 2.0 文本')
const thirdParty = read('LICENSE-THIRD-PARTY-MIT')
if (thirdParty.includes('MIT License') && thirdParty.includes('Copyright (c) 2026 JxgAI') && thirdParty.includes('of this software')) {
	ok('LICENSE-THIRD-PARTY-MIT 保留 MIT 许可与 JxgAI 版权声明')
} else fail('LICENSE-THIRD-PARTY-MIT 缺少 MIT 许可或 JxgAI 版权声明')
const notice = read('NOTICE.md')
if (notice.includes('Apache License, Version 2.0') && notice.includes('LICENSE-THIRD-PARTY-MIT')) {
	ok('NOTICE.md 说明 Apache-2.0 与第三方 MIT 声明')
} else fail('NOTICE.md 未正确引用许可文件')

console.log('\n7. README 语言与资源引用')
const readme = read('README.md')
const readmeZh = read('README.zh-CN.md')
if (!/[\u4e00-\u9fff]/.test(readme)) ok('README.md 为英文主页（Obsidian 社区目录要求包含英文说明）')
else fail('README.md 不应含中文字符（英文主页，中文放在 README.zh-CN.md）')
if (readme.includes('[Chinese (Simplified)](./README.zh-CN.md)')) ok('README.md 链接到中文版 README.zh-CN.md')
else fail('README.md 语言导航未指向 README.zh-CN.md')
if (/[\u4e00-\u9fff]/.test(readmeZh)) ok('README.zh-CN.md 为中文翻译')
else fail('README.zh-CN.md 应包含中文正文')
if (readmeZh.includes('[English](./README.md)')) ok('README.zh-CN.md 链接到英文版 README.md')
else fail('README.zh-CN.md 语言导航未指向 README.md')
for (const asset of ['assets/screenshots/sidebar-manager.png', 'assets/screenshots/image-parameters.png']) {
	if (readme.includes(asset) && readmeZh.includes(asset)) ok(`中英文 README 均引用 ${asset}`)
	else fail(`README 缺少截图引用：${asset}`)
}
if (/Git Tag:\s*`?\d/.test(readme) && /Git Tag[：:]\s*`?\d/.test(readmeZh)) ok('README 的 Git Tag 无 v 前缀')
else fail('README 的 Git Tag 仍带 v 前缀')
if (!/releases\/tag\/v/.test(readme) && !/releases\/tag\/v/.test(readmeZh)) ok('Release 链接 tag 无 v 前缀')
else fail('Release 链接 tag 仍带 v 前缀')

console.log('\n8. 清理检查')
for (const file of ['data.json', 'README_zh.md', 'README.en.md', 'images/ribbon-icon.svg', 'docs/侧边栏页面示例图.png', 'docs/图片参数设置.png']) {
	if (existsSync(resolve(root, file))) fail(`不应存在：${file}`)
}
ok('无残留旧文件与本地 data.json')

console.log('\n9. 旧命名清理检查')
const legacyIdPatterns = [
	'data-image-' + 'organi' + 'zer-src',
	'image-' + 'organi' + 'zer',
	'jxg-image-' + 'organi' + 'zer',
	'image-' + 'metadata',
	'image_' + 'metadata',
	'Image' + 'Metadata',
	'IMAGE_' + 'METADATA',
	'LICENSE-' + 'UPST' + 'REAM-MIT'
]
const scanFiles = [readme, readmeZh, read('CHANGELOG.md'), read('NOTICE.md'), read('manifest.json'), read('styles.css'), read('scripts/verify-dist.mjs')]
for (const file of readdirSync(resolve(root, 'src'))) {
	if (file.endsWith('.ts')) scanFiles.push(read(`src/${file}`))
}
for (const term of legacyIdPatterns) {
	if (scanFiles.some((text) => text.includes(term)) || decodedBundle.includes(term)) fail(`仍存在旧命名：${term}`)
	else ok(`无旧命名残留：${term}`)
}

console.log('')
if (failures > 0) {
	console.error(`交付物自检失败：${failures} 项`)
	process.exit(1)
}
console.log('交付物自检全部通过。')
