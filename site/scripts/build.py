from html import escape
from pathlib import Path
from string import Template
import hashlib
import json
import re
import shutil

root = Path(__file__).resolve().parent.parent
source = root / 'src'
output = root / 'dist'
layout = Template((source / 'layouts/base.html').read_text())
partials = {name: (source / f'layouts/{name}.html').read_text().strip() for name in ('header', 'footer')}


analytics = '\n  <script async src="https://tracerkit.com/t.js" data-key="tk_QRo-UQHUUCF6UMZw"></script>'
download_url = 'https://github.com/coreyhaines31/exhibita/releases/latest/download/ExhibitA.dmg'


def fill(text):
    return text.replace('{{download_url}}', download_url)


shared = {name: fill(partials[name]) for name in ('header', 'footer')}
pages = json.loads((source / 'pages.json').read_text()) 
site = 'https://exhibitaformac.com/'
app = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    'name': 'Exhibit A',
    'description': 'A free macOS menu bar screenshot tool: mark up a capture with single keys, a spoken sentence, or one command from an agent, with secrets blurred so they cannot be recovered.',
    'url': site,
    'applicationCategory': 'UtilitiesApplication',
    'operatingSystem': 'macOS 14 or later',
    'license': 'https://fsl.software/FSL-1.1-MIT.template.md',
    'image': site + 'og.png',
    'downloadUrl': 'https://github.com/coreyhaines31/exhibita/releases/latest',
    'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'USD'},
}


def structured_data(page, url):
    if page['path'] == 'index.html':
        return json.dumps(app, ensure_ascii=False).replace('</', '<\\/')
    crumbs = page.get('crumbs') or [('Exhibit A', site), (page['crumb'], url)]
    graph = [app, {'@type': 'BreadcrumbList', 'itemListElement': [
        {'@type': 'ListItem', 'position': i, 'name': name, 'item': item} for i, (name, item) in enumerate(crumbs, 1)]}]
    if page.get('faq'):
        graph.append({'@type': 'FAQPage', 'mainEntity': [
            {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}} for q, a in page['faq']]})
    return json.dumps({'@context': 'https://schema.org', '@graph': graph}, ensure_ascii=False).replace('</', '<\\/')


expected = {Path(page['path']) for page in pages} | {Path('sitemap.xml')}
assets = {path.relative_to(source / 'assets') for path in (source / 'assets').rglob('*') if path.is_file() and path.name != '.DS_Store'}
if output.exists():
    for file in output.rglob('*'):
        if file.is_file() and file.relative_to(output) not in expected | assets:
            file.unlink()
for asset in assets:
    target = output / asset
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source / 'assets' / asset, target)

# Fingerprinted copies under /_a/ carry a content hash in the name, so vercel.json can cache them forever.
# The plain copies stay for anything that links them directly. og.png and favicon.ico keep fixed URLs.
hashable = ('.css', '.png', '.jpg', '.webp', '.avif', '.woff2', '.svg')
fixed = {Path('og.png'), Path('favicon.ico')}
hashed = {}


def rewrite(text):
    return re.sub(r'(?<![\w.:/])/[\w./-]+', lambda m: hashed.get(m.group(0), m.group(0)), text)


for asset in sorted(assets, key=lambda a: a.suffix == '.css'):
    if asset.suffix not in hashable or asset in fixed:
        continue
    data = (source / 'assets' / asset).read_bytes()
    if asset.suffix == '.css':
        data = rewrite(data.decode()).encode()
    name = asset.with_name(f'{asset.stem}.{hashlib.sha256(data).hexdigest()[:10]}{asset.suffix}')
    target = output / '_a' / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    expected.add(Path('_a') / name)
    hashed[f'/{asset.as_posix()}'] = f'/_a/{name.as_posix()}'
for page in pages:
    path = page['path']
    values = {key: escape(page[key], quote=True) for key in ('title', 'description', 'og_title', 'og_description', 'body_class')}
    values.update(shared)
    values['url'] = site + path.removesuffix('index.html')
    values['structured_data'] = structured_data(page, values['url'])
    values['og_image'] = site + 'og.png'
    # Pages that promise no telemetry (the demo) leave the visit analytics tag out.
    values['analytics'] = analytics if page.get('analytics', True) else ''
    values['content'] = fill(page['content'] if 'content' in page else (source / 'pages' / path).read_text().strip())
    target = output / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(rewrite(layout.substitute(values)))
entries = sorted((site + page['path'].removesuffix('index.html'), page['updated']) for page in pages)
(output / 'sitemap.xml').write_text(
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + ''.join(f'  <url><loc>{escape(url)}</loc><lastmod>{updated}</lastmod></url>\n' for url, updated in entries)
    + '</urlset>\n')
print(f'Built {len(pages)} page(s) and the sitemap.')
