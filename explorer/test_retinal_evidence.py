"""IDRiD source changes must not silently approve a buyer's terms filter."""

import unittest
from retinal_evidence import retinal_facts

# License section from the IDRiD challenge author's data page.
LICENSE = """| |
|---|
| ** License** |

[![](https://i.creativecommons.org/l/by/4.0/88x31.png)](http://creativecommons.org/licenses/by/4.0/)
 This work is licensed under a [Creative Commons Attribution 4.0 International License](http://creativecommons.org/licenses/by/4.0/).
"""


class RetinalEvidence(unittest.TestCase):
    def license_fact(self, text, **kwargs):
        return next(
            f for f in retinal_facts(text, **kwargs) if f.get("section") == "License"
        )

    def test_scoped_license_and_unknown_date(self):
        self.assertEqual(self.license_fact(LICENSE)["status"], "Documented")
        self.assertEqual(retinal_facts(LICENSE)[-1]["status"], "Needs confirmation")

    def test_changed_duplicated_missing_and_stale_sections(self):
        for text in [
            LICENSE.replace("This work is", "Part of this work is"),
            LICENSE * 2,
            "CC BY 4.0",
        ]:
            self.assertEqual(self.license_fact(text)["status"], "Needs confirmation")
        self.assertEqual(
            self.license_fact(LICENSE, current=False)["status"], "Needs confirmation"
        )
