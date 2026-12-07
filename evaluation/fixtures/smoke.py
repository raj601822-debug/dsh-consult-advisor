import unittest
import tempfile
from contextlib import redirect_stdout
from datetime import date
from io import StringIO
from pathlib import Path
from final_01 import parse_date
from final_02 import group_by
from final_03 import load_config


class FixtureSmoke(unittest.TestCase):
    def test_date(self):
        self.assertEqual(parse_date('2026-01-02'), date(2026, 1, 2))

    def test_group(self):
        with redirect_stdout(StringIO()):
            groups = group_by([('a', 1), ('b', 2), ('a', 3)])
        self.assertEqual(groups, {'a': [1, 3], 'b': [2]})

    def test_ini(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'sample.ini'
            path.write_text('# 中文\n[sample]\nvalue = 中文\n', encoding='utf-8')
            self.assertEqual(load_config(path)['sample']['value'], '中文')


if __name__ == '__main__':
    import sys
    case = {'final-01': 'test_date', 'final-02': 'test_group', 'final-03': 'test_ini'}[sys.argv[1]]
    result = unittest.TextTestRunner().run(unittest.TestSuite([FixtureSmoke(case)]))
    raise SystemExit(not result.wasSuccessful())
