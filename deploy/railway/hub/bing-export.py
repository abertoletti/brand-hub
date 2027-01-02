"""Parse a bounded Bing CSV or XLSX in an isolated process. Never evaluate formulas."""
import csv
import datetime
import io
import json
import re
import resource
import sys
import zipfile
import xml.etree.ElementTree as ET

resource.setrlimit(resource.RLIMIT_CPU, (6, 6))
if sys.platform == 'linux':
    resource.setrlimit(resource.RLIMIT_AS, (256 << 20, 256 << 20))


def sheet_rows(data, sheet):
    archive = zipfile.ZipFile(io.BytesIO(data))
    entries = archive.infolist()
    if len(entries) > 400 or sum(e.file_size for e in entries) > 48 << 20:
        raise ValueError()

    def xml(path):
        block = archive.read(path)
        # Excel exports use UTF-8. Reject DTDs, entities and other encodings.
        if b'\0' in block or b'<!' in block:
            raise ValueError()
        return ET.fromstring(block.decode('utf-8-sig'))

    def content(cell):
        return ''.join(t.text or '' for t in cell.iterfind('.//{*}t'))

    names = archive.namelist()
    shared = [content(e) for e in xml('xl/sharedStrings.xml')] if 'xl/sharedStrings.xml' in names else []
    # The sheet number in a filename isn't necessarily its position in the workbook.
    book = xml('xl/workbook.xml')
    tab = book.findall('./{*}sheets/{*}sheet')[sheet-1]
    if tab.get('state', 'visible') != 'visible':
        raise ValueError()
    rid = next(v for k, v in tab.attrib.items() if k.endswith('}id'))
    rels = xml('xl/_rels/workbook.xml.rels')
    target = next(x.get('Target') for x in rels if x.get('Id') == rid)
    path = target[1:] if target.startswith('/') else 'xl/' + target
    if not re.fullmatch(r'xl/worksheets/[^/]+\.xml', path):
        raise ValueError()
    base = datetime.date(1899, 12, 30)
    props = book.find('{*}workbookPr')
    if props is not None and props.get('date1904') in ('true','1'):
        base = datetime.date(1904, 1, 1)
    date_styles = set()
    if 'xl/styles.xml' in names:
        styles = xml('xl/styles.xml')
        dates = set(range(14, 23)) | {int(f.get('numFmtId')) for f in styles.findall('./{*}numFmts/{*}numFmt')
                                    if re.search(r'[yd]', f.get('formatCode',''), re.I)}
        date_styles = {i for i, f in enumerate(styles.findall('./{*}cellXfs/{*}xf')) if int(f.get('numFmtId','0')) in dates}
    for row in xml(path).findall('./{*}sheetData/{*}row'):
        result = []
        for c in row.findall('{*}c'):
            letters = re.match('[A-Z]+', c.get('r',''))
            col = 0
            if letters:
                for char in letters[0]:
                    col = 26 * col + ord(char) - 64
            else:
                col = len(result)+1
            if col > 64 or col <= len(result) or c.find('{*}f') is not None:
                raise ValueError()
            value = c.findtext('{*}v','')
            if c.get('t') == 's':
                value = shared[int(value)]
            elif c.get('t') == 'inlineStr':
                value = content(c)
            elif value and c.get('t','n') == 'n' and int(c.get('s','0')) in date_styles:
                value = (base + datetime.timedelta(days=float(value))).isoformat()
            result.extend([''] * (col - len(result)-1))
            result.append(value)
        yield result


def parse():
    data = sys.stdin.buffer.read(10 * 1024 * 1024 + 1)
    if not data or len(data) > 10 * 1024 * 1024:
        raise ValueError()
    sheet = int(sys.argv[1])
    if data.startswith(b'PK'):
        source = sheet_rows(data, sheet)
        kind = 'xlsx'
    else:
        if sheet != 1:
            raise ValueError()
        text = data.decode('utf-16' if data.startswith((b'\xff\xfe',b'\xfe\xff')) else 'utf-8-sig')
        head = next(line for line in text.splitlines() if line.strip())
        if re.fullmatch(r'sep=[,;\t]',head,re.I):
            delimiter, text = head[-1], text.split(head,1)[1].lstrip('\r\n')
        else:
            delimiter = csv.Sniffer().sniff(head, delimiters=',;\t').delimiter
        source = csv.reader(io.StringIO(text,newline=''),delimiter=delimiter,strict=True)
        kind = 'csv'
    rows = []
    headers = None
    size = 0
    for row in source:
        if not any(row):
            continue
        row = [v.strip() for v in row]
        if len(row)>64 or any('\0' in v or len(v)>4096 for v in row):
            raise ValueError()
        if headers is None:
            headers = row
            if len(row)<2 or not all(row) or len(set(row))!=len(row) or any(len(h)>160 for h in row):
                raise ValueError()
            continue
        if len(row)>len(headers) or len(rows)>=50000:
            raise ValueError()
        row += ['']*(len(headers)-len(row))
        length = len(json.dumps(row,ensure_ascii=False).encode())
        size += length
        if length>20000 or size>12*1024*1024:
            raise ValueError()
        rows.append(row)
    if not rows:
        raise ValueError()
    print(json.dumps(dict(columns=headers, rows=rows, format=kind),ensure_ascii=False))


try:
    parse()
except Exception:
    sys.exit(1)
