import unittest
from app.inspection import inventory


def row(op, i, names=None, numbers=None, children=None):
    return dict(operator=op, key=f'p1/s1:{i}', stream='1 0 R', index=i,
                names=names or [], numbers=numbers or [], children=children or [],
                ctm=[1, 0, 0, 1, 0, 0])


class FontSourceTest(unittest.TestCase):
    def annotate(self, rows):
        structure = {'qpdf': [{}, {
            'obj:1 0 R': {'value': {'/Resources': {
                '/Font': {'/F1': '2 0 R'},
                '/ExtGState': {'/GS': {'/Font': ['2 0 R', 24]}}},
                '/MediaBox': [0, 0, 300, 400]}},
            'obj:2 0 R': {'value': {'/Type': '/Font', '/Subtype': '/Type1', '/BaseFont': '/Helvetica'}}}]}
        inventory(structure, [{'ref': '1 0 R', 'number': 1, 'user_unit': 1, 'rows': rows}])

    def test_restore_and_form_inheritance_isolation(self):
        child = [row('Tj', 10), row('Tf', 11, ['/F1'], [18]), row('Tj', 12)]
        rows = [row('Tf', 0, ['/F1'], [12]), row('q', 1),
                row('Tf', 2, ['/F1'], [9]), row('TJ', 3), row('Q', 4),
                row('Do', 5, children=child), row('TJ', 6)]
        self.annotate(rows)
        for target, index, size in [(rows[3], 2, 9), (child[0], 0, 12),
                                    (child[2], 11, 18), (rows[6], 0, 12)]:
            self.assertEqual(target['font']['source']['key'], f'p1/s1:{index}')
            self.assertEqual(target['font']['size'], size)

    def test_extgstate_overrides_source_and_q_restores_it(self):
        rows = [row('Tf', 0, ['/F1'], [12]), row('q', 1), row('gs', 2, ['/GS']),
                row('TJ', 3), row('Q', 4), row('Tj', 5)]
        self.annotate(rows)
        self.assertEqual(rows[3]['font']['source']['operator'], 'gs')
        self.assertEqual(rows[3]['font']['source']['index'], 2)
        self.assertEqual(rows[3]['font']['size'], 24)
        self.assertEqual(rows[5]['font']['source']['index'], 0)

    def test_no_source_without_font_setting(self):
        rows = [row('TJ', 0)]
        self.annotate(rows)
        self.assertNotIn('font', rows[0])
