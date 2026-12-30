"""Generate only public files. Keep the private deployment and its credentials out."""
import html
import os
from pathlib import Path
import re
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "dist"
ICON = ROOT.parent / "railway/hub/public"
PAGES = ("index.html", "privacy.html", "terms.html", "data-deletion.html", "404.html",
         "style.css", "sitemap.xml", "robots.txt", "_headers")
ICONS = ("brand-folio.png", "logo.svg")


def setting(key):
    value = os.environ.get("FOLIO_" + key, "").strip()
    if not value or not value.isprintable():
        raise ValueError(f"Set FOLIO_{key} to a single printable line")
    if key.endswith(("_SITE", "_URL")):
        url = urlsplit(value)
        if (url.scheme != "https" or not url.hostname or "@" in url.netloc
                or url.query or url.fragment or re.search(r"[\s\\*]", value)):
            raise ValueError(f"FOLIO_{key} must be a fixed HTTPS URL")
    if key == "CONTACT" and not re.fullmatch(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]+", value):
        raise ValueError("Check FOLIO_CONTACT")
    return value


def build():
    values = {k: html.escape(setting(k)) for k in ("OWNER", "OWNER_LEGAL", "CONTACT", "OWNER_SITE")}
    target = setting("APP_URL")
    if SITE.is_symlink():
        raise ValueError("Unexpected output directory")
    SITE.mkdir(exist_ok=True)
    names = {*PAGES, *ICONS, "_redirects"}
    for path in SITE.iterdir():
        if path.name not in names or path.is_symlink() or not path.is_file():
            raise ValueError(f"Unexpected file in dist: {path.name}")
    for name in PAGES:
        content = (ROOT / "pages" / name).read_text()
        for key, value in values.items():
            content = content.replace("{{" + key + "}}", value)
        if "{{" in content:
            raise ValueError(f"Unresolved template in {name}")
        (SITE / name).write_text(content)
    for name in ICONS:
        (SITE / name).write_bytes((ICON / name).read_bytes())
    (SITE / "_redirects").write_text(f"/apri {target} 302\n")


if __name__ == "__main__":
    build()
