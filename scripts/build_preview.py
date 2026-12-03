"""Create a standalone, explicitly marked design demo with no external requests."""
import argparse
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
html = (ROOT / 'frontend/index.html').read_text(encoding='utf-8')
css = (ROOT / 'frontend/src/style.css').read_text(encoding='utf-8')
core = (ROOT / 'frontend/src/core.js').read_text(encoding='utf-8').replace('export ', '')
core = core.replace('fetcher = globalThis.fetch', 'fetcher = demoFetch')
# The real module imports this name as an alias. Preserve it in the bundle.
core += '\nconst esc = escapeHtml;\n'
catalog = json.loads((ROOT / 'data/products.json').read_text(encoding='utf-8'))
catalog = [dict(p, id=1000000+int(p['source_id'].split('-')[1])) for p in catalog if p.get('source_id', '').startswith('usda-')]
catalog_js = '\nconst PREVIEW_CATALOG = ' + json.dumps(catalog, ensure_ascii=False).replace('</', '<\\/') + ';\n'
demo = (ROOT / 'frontend/src/demo.js').read_text(encoding='utf-8')
app = (ROOT / 'frontend/src/app.js').read_text(encoding='utf-8').split('\n', 1)[1]
app = app.replace("'nutrition.server'", "'nutrition.demo.server'").replace("'nutrition.ringMode'", "'nutrition.demo.ringMode'")
app = app.replace("savedServer = localStorage.getItem('nutrition.demo.server');", "savedServer = localStorage.getItem('nutrition.demo.server') || 'http://demo.local';")
app = app.replace('let savedServer;', "let savedServer = 'http://demo.local';")
app = app.replace("savedServer = localStorage.getItem('nutrition.demo.server') || 'http://demo.local';", "savedServer = 'http://demo.local';")
app = app.replace("$('#server-label').textContent = new URL(base).host;", "$('#server-label').textContent = 'Автономная демонстрация';\n  $('#connection-button').disabled = true;")
html = html.replace('<link rel="stylesheet" href="./src/style.css">', '<style>\n' + css + '\n.connection:disabled { opacity: 1; cursor: default; }\n.design-demo #logout-button { display: none; }\n</style>')
html = html.replace('<body>', '<body class="design-demo">')
html = html.replace('<script type="module" src="./src/app.js"></script>', '')
html = html.replace('<title>Рацион — дневник питания</title>', '<title>Рацион — интерактивный просмотр дизайна</title>')
html = html.replace('<span class="header-caption">В своём ритме</span>', '<span class="header-caption">Демо · данные в браузере</span>')
html = html.replace('Расчётная норма — ориентир. Учитывай только дополнительную активность сверх обычной, выбранной в профиле.', 'Просмотр дизайна на учебных данных. Изменения хранятся только в этом браузере. Полная версия проекта использует сервер.')
html = html.replace('</body>', '<script>\n' + core + catalog_js + '\n' + demo + '\n' + app + '\n</script>\n</body>')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=ROOT.parent / 'Racion-dark-preview.html')
output = parser.parse_args().output
output.write_text(html, encoding='utf-8')
print(output)
