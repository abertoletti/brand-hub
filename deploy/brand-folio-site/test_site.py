import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import build


class Site(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        env = dict(FOLIO_CONTACT="test@example.org", FOLIO_OWNER="A & B",
                   FOLIO_OWNER_LEGAL="B & A", FOLIO_OWNER_SITE="https://example.org/",
                   FOLIO_APP_URL="https://private.example.org/hub/")
        for change in (patch.dict(os.environ, env), patch.object(build, "SITE", self.root)):
            change.start()
            self.addCleanup(change.stop)

    def test_public_site(self):
        build.build()
        for filename in ("index", "privacy", "terms", "data-deletion"):
            page = (self.root / (filename + ".html")).read_text()
            self.assertIn("A &amp; B", page)
            self.assertIn("Brand Folio", page)
            self.assertNotIn("private.example.org", page)
            for url in ("/privacy", "/terms", "/data-deletion", "/apri"):
                self.assertIn('href="' + url + '"', page)
        self.assertEqual((self.root / "_redirects").read_text(),
                         "/apri https://private.example.org/hub/ 302\n")

    def test_only_fixed_destination(self):
        for target in ("http://example.org", "https://example.org/\n/other",
                       "https://user@example.org", "https://example.org/?redirect=x"):
            with patch.dict(os.environ, FOLIO_APP_URL=target), self.assertRaises(ValueError):
                build.build()

    def test_unrelated_file_blocks_release(self):
        (self.root / "private.txt").touch()
        with self.assertRaises(ValueError):
            build.build()
