from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path('/app/skills/brand-hub')
public = Path('/opt/postiz-railway/hub/public')
files = sorted(root.rglob('*.md'))
assert (root / 'SKILL.md') in files and len(files) >= 3
with ZipFile(public / 'brand-hub.zip', 'w', compression=ZIP_DEFLATED) as archive:
    for source in files:
        archive.write(source, source.relative_to(root.parent))
(public / 'SKILL.md').write_text((root / 'SKILL.md').read_text() + '\n' +
    '\n'.join(source.read_text() for source in files if source.parent != root))
