import copy
import unittest
from app.print_preflight import preflight_checks
from app.print_checks import print_checks


def row(op, i=0, numbers=None, ctm=None, children=None):
    return dict(operator=op, key=f'p1/s1:{i}', stream='1 0 R', index=i,
                numbers=numbers or [], ctm=ctm or [1, 0, 0, 1, 0, 0], children=children or [])


class PreflightTest(unittest.TestCase):
    def checks(self, rows, unit=1, resources=None, annots=None):
        structure = {'qpdf': [{}, {'obj:1 0 R': {'value': {'/Annots': annots or []}}}]}
        pages = [{'number': 1, 'ref': '1 0 R', 'user_unit': unit, 'rows': rows}]
        before = copy.deepcopy((structure, pages, resources))
        result = preflight_checks(structure, pages, resources or [])
        self.assertEqual(before, (structure, pages, resources))
        return result

    def test_saved_state_and_form_isolation(self):
        rows = [row('w', numbers=[.1]), row('q'), row('w', numbers=[2]), row('S', 1),
                row('Q'), row('Do', children=[row('S', 2), row('w', numbers=[3]), row('S', 3)]), row('S', 4)]
        findings = self.checks(rows)[0]['findings']
        self.assertEqual([f['use']['index'] for f in findings], [2, 4])

    def test_transform_and_user_unit(self):
        self.assertEqual(self.checks([row('w', numbers=[.2]), row('S')], unit=2)[0]['findings'], [])
        f = self.checks([row('S', ctm=[.1, 0, 0, 2, 0, 0])])[0]['findings'][0]
        self.assertEqual(f['values'], {'minimum': .1, 'maximum': 2})

    def test_zero_and_unknown(self):
        self.assertEqual(self.checks([row('w', numbers=[0]), row('S')])[0]['findings'][0]['code'], 'hairline')
        self.assertEqual(self.checks([row('gs'), row('S')])[0]['findings'][0]['code'], 'unknownLineWidth')
        self.assertEqual(self.checks([row('w', numbers=[float('inf')]), row('S')])[0]['findings'][0]['code'], 'unknownLineWidth')

    def test_extgstate(self):
        resources = [{'category': 'ExtGState', 'value': {'/LW': .12}, 'uses': [{'page': 1, 'key': 'p1/s1:0', 'role': 'operator'}]}]
        self.assertEqual(self.checks([row('gs'), row('S', 1)], resources=resources)[0]['findings'][0]['values']['minimum'], .12)

    def test_annotation_flags(self):
        annots = [{'/Subtype': '/Text', '/F': 4}, {'/Subtype': '/Text', '/F': 6},
                  {'/Subtype': '/Widget', '/F': 36}]
        group = self.checks([], annots=annots)[1]
        self.assertEqual(group['checked'], 3)
        self.assertEqual([f['code'] for f in group['findings']], ['printedAnnotation', 'nonprintedAnnotation', 'printedAnnotation', 'formWidget'])

    def test_cmyk_state_and_form_isolation(self):
        rows = [row('k', numbers=[.8, .8, .8, .8]), row('q'), row('rg', numbers=[1, 0, 0]), row('f', 1),
                row('Q'), row('Do', children=[row('f', 2), row('g', numbers=[0]), row('f', 3)]), row('f', 4)]
        group = self.checks(rows)[2]
        self.assertEqual([f['use']['index'] for f in group['findings']], [2, 4])
        self.assertEqual(group['findings'][0]['values']['percent'], 320)
        self.assertEqual(self.checks([row('k', numbers=[1, 1, 1, 0]), row('f')])[2]['findings'], [])

    def test_type3_is_not_unembedded(self):
        report = print_checks({'qpdf': [{}, {}]}, [], [{'category': 'Font', 'font': {'type': 'Type 3', 'embedded': True, 'name': 'Demo'}}])
        self.assertEqual([f['code'] for f in report['groups'][0]['findings']], ['type3Font'])


if __name__ == '__main__':
    unittest.main()
