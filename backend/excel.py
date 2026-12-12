"""One-sheet numeric OOXML export with no user-controlled formulas."""
import base64
import io
import zipfile
from xml.sax.saxutils import escape


def workbook(data):
    days = {row["date"]: row for row in data["days"]}
    weights = {row["date"]: row["kg"] for row in data["weights"]}
    rows = [["Дата", "Заполнен", "Съедено", "Активность", "Баланс", "Цель", "Белки", "Жиры", "Углеводы", "Вес"]]
    for date in sorted(days.keys() | weights.keys()):
        d = days.get(date)
        stats = ["Да" if d["complete"] else "Нет", d["food"], d["burned"], d["food"]-d["burned"],
                 d["target"], d["protein"], d["fat"], d["carbs"]] if d else [""]*8
        rows.append([date, *stats, weights.get(date, "")])

    def cell(value):
        if isinstance(value, str):
            return f'<c t="inlineStr"><is><t>{escape(value)}</t></is></c>'
        return f'<c><v>{round(value, 2)}</v></c>'

    content = ''.join('<row>'+''.join(map(cell,row))+'</row>' for row in rows)
    out = io.BytesIO()
    ns = 'http://schemas.openxmlformats.org'
    main = ns+'/spreadsheetml/2006/main'
    rel = ns+'/officeDocument/2006/relationships'
    mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', f'<Types xmlns="{ns}/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   f'<Override PartName="/xl/workbook.xml" ContentType="{mime}.sheet.main+xml"/>'
                   f'<Override PartName="/xl/sheet.xml" ContentType="{mime}.worksheet+xml"/></Types>')
        for path, kind, target in [('_rels/.rels','officeDocument','xl/workbook.xml'),('xl/_rels/workbook.xml.rels','worksheet','sheet.xml')]:
            z.writestr(path, f'<Relationships xmlns="{ns}/package/2006/relationships"><Relationship Id="r1" Type="{rel}/{kind}" Target="{target}"/></Relationships>')
        z.writestr('xl/workbook.xml', f'<workbook xmlns="{main}" xmlns:r="{rel}"><sheets><sheet name="Рацион" sheetId="1" r:id="r1"/></sheets></workbook>')
        z.writestr('xl/sheet.xml', f'<worksheet xmlns="{main}"><cols><col min="1" max="10" width="17" customWidth="1"/></cols><sheetData>{content}</sheetData></worksheet>')
    return base64.b64encode(out.getvalue()).decode()
