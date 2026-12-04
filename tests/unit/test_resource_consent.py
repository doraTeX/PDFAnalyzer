import unittest
from pypdf.generic import EncodedStreamObject, NameObject
from pypdf import apply_configuration
from app.resource_consent import account, resource_consent, ResourceConsentRequired, start_page
import zlib

class ConsentTest(unittest.TestCase):
    def test_commands_and_override(self):
        with resource_consent():
            account('operations', 200_000)
            with self.assertRaises(ResourceConsentRequired):
                account('operations')
        with resource_consent(True):
            account('operations', 1_000_000)
        with resource_consent():
            account('operations')  # Previous request did not leak its count.

    def test_decoder_exception_not_swallowed_and_restored(self):
        from pypdf import filters
        original = filters.decode_stream_data
        stream = EncodedStreamObject()
        stream[NameObject('/Filter')] = NameObject('/FlateDecode')
        stream._data = zlib.compress(b' ' * 10_000)
        with self.assertRaises(ResourceConsentRequired):
            with resource_consent(), apply_configuration(zlib_maximum_output_length=1000):
                stream.get_data()
        self.assertIs(filters.decode_stream_data, original)
        with resource_consent(True):
            self.assertEqual(len(stream.get_data()), 10_000)

    def test_cumulative_expansion_and_image_estimate(self):
        with resource_consent():
            account('decoded', 40*1024*1024)
            with self.assertRaises(ResourceConsentRequired):
                account('decoded', 40*1024*1024)
        with resource_consent():
            with self.assertRaises(ResourceConsentRequired):
                account('image', 10000*14000*4)

    def test_image_budget_is_per_page_and_deduplicates_resources(self):
        with resource_consent():
            for page in range(6):
                start_page(page + 1)
                for ref in range(2):
                    account('image', 40*1024*1024, ref=ref)
                    account('image', 40*1024*1024, ref=ref)
            with self.assertRaises(ResourceConsentRequired) as error:
                account('image', 60*1024*1024, ref=3)
            self.assertEqual(error.exception.values['kind'], 'pageImages')
            self.assertEqual(error.exception.values['page'], 6)

    def test_expansion_details_are_observed_lower_bounds(self):
        stream = EncodedStreamObject()
        stream[NameObject('/Filter')] = NameObject('/FlateDecode')
        stream._data = zlib.compress(b' ' * 10_000)
        with self.assertRaises(ResourceConsentRequired) as error:
            with resource_consent(), apply_configuration(zlib_maximum_output_length=1000):
                stream.get_data()
        self.assertEqual(error.exception.values, dict(kind='decodeLimit',amount=1000,threshold=1000,compressed=len(stream._data),lowerBound=True,consumedCompressed=20,estimatedDecoded=1700))

    def test_command_estimate_uses_current_stream_byte_progress(self):
        from unittest.mock import patch
        from app.trace import SourceContentStream
        from io import BytesIO
        from pypdf.generic import DecodedStreamObject
        estimates = []
        for count in (500, 1000, 1900, 2100):
            source = DecodedStreamObject()
            source.set_data(b'0 g\n' * count)
            content = SourceContentStream(source, None)
            with patch('app.resource_consent.COMMAND_WARNING', 200), resource_consent():
                with self.assertRaises(ResourceConsentRequired) as error:
                    content.operations
                estimates.append(error.exception.values['estimatedCommands'])
        for actual, estimated in zip((500,1000,1900,2100), estimates):
            self.assertLess(abs(actual-estimated), actual * .01)

    def test_compressed_prefix_ratio_does_not_shrink_for_larger_streams(self):
        ratios = []
        for size in (100_000, 1_000_000):
            stream = EncodedStreamObject()
            stream[NameObject('/Filter')] = NameObject('/FlateDecode')
            stream._data = zlib.compress(b' ' * size)
            with self.assertRaises(ResourceConsentRequired) as error:
                with resource_consent(), apply_configuration(zlib_maximum_output_length=64_000):
                    stream.get_data()
            values = error.exception.values
            ratios.append(values['amount']/values['consumedCompressed'])
        self.assertGreater(min(ratios), 500)
        self.assertLess(abs(ratios[0]-ratios[1]), 100)

    def test_expansion_estimate_scales_to_current_stream(self):
        for size in (70_000_000, 1024**3):
            compressor = zlib.compressobj()
            block = b' ' * (1024*1024)
            parts = [compressor.compress(block[:min(1024*1024, size-i)]) for i in range(0,size,1024*1024)]
            encoded = b''.join(parts) + compressor.flush()
            stream = EncodedStreamObject()
            stream[NameObject('/Filter')] = NameObject('/FlateDecode')
            stream._data = encoded
            with self.assertRaises(ResourceConsentRequired) as error:
                with resource_consent(), apply_configuration(zlib_maximum_output_length=64*1024*1024):
                    stream.get_data()
            estimate=error.exception.values['estimatedDecoded']
            self.assertLess(abs(estimate-size),size*.2)
            self.assertEqual(estimate >= 512*1024*1024, size == 1024**3)

    def test_unread_inventory_shared_forms_and_cyclic_arrays(self):
        from app.resource_consent import inventory_content_streams, begin_content_stream
        objects = {
            'obj:1 0 R': {'value': {'/Type':'/Page','/Contents':'2 0 R'}},
            'obj:2 0 R': {'value': ['3 0 R','4 0 R','2 0 R','3 0 R']},
            'obj:3 0 R': {'stream': {'dict': {}}},
            'obj:4 0 R': {'stream': {'dict': {}}},
            'obj:5 0 R': {'stream': {'dict': {'/Subtype':'/Form'}}},
            'obj:6 0 R': {'stream': {'dict': {'/Subtype':'/Image'}}},
        }
        with resource_consent():
            inventory_content_streams({'qpdf':[{},objects]})
            begin_content_stream('3 0 R')
            begin_content_stream('3 0 R')
            with self.assertRaises(ResourceConsentRequired) as error:
                account('operations',200001)
            self.assertEqual(error.exception.values['unreadStreams'],2)
