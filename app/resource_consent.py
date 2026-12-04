"""Request-local warning thresholds; explicit consent removes them."""
import math
import re
from contextvars import ContextVar
from contextlib import contextmanager

MIB = 1024 * 1024
COMMAND_WARNING = 200_000
DECODE_WARNING = 64 * MIB
IMAGE_WARNING = 64 * MIB
PAGE_IMAGE_WARNING = 128 * MIB
_state = ContextVar('resource_consent', default=None)

class ResourceConsentRequired(BaseException):
    # Do not let best-effort inspectors swallow this control-flow signal.
    def __init__(self, kind, amount, threshold, **details):
        state = _state.get()
        if state is not None and 'pendingStreams' in state:
            details['unreadStreams'] = len(state['pendingStreams'])
        self.values = dict(kind=kind, amount=amount, threshold=threshold, **details)
        super().__init__(kind)

@contextmanager
def resource_consent(allowed=False):
    token = _state.set(None if allowed else {})
    from pypdf import filters, get_configuration
    from pypdf.errors import LimitReachedError
    original = filters.decode_stream_data
    def decode(stream):
        compressed = len(stream._data)
        try:
            data = original(stream)
        except LimitReachedError as exc:
            if not allowed and str(exc).startswith("Limit reached while decompressing.") and "bytes remaining" in str(exc):
                # Flate's output guard tells us a lower bound, not the final size.
                threshold = get_configuration().zlib_maximum_output_length
                details = dict(compressed=compressed, lowerBound=True)
                # Remaining bytes refer to the Flate input, not necessarily the
                # original stream when other filters precede it.
                filters_used = stream.get('/Filter')
                direct_flate = str(filters_used) in ('/FlateDecode', '/Fl') or (
                    isinstance(filters_used, list) and len(filters_used) == 1 and
                    str(filters_used[0]) in ('/FlateDecode', '/Fl'))
                match = re.fullmatch(r"Limit reached while decompressing\. (\d+) bytes remaining\.", str(exc))
                if direct_flate and match:
                    consumed = compressed - int(match.group(1))
                    if 0 < consumed <= compressed:
                        details['consumedCompressed'] = consumed
                        details['estimatedDecoded'] = math.ceil(threshold * compressed / consumed)
                raise ResourceConsentRequired('decodeLimit', threshold, threshold, **details) from None
            raise
        account('decoded', len(data), compressed=compressed)
        return data
    filters.decode_stream_data = decode
    try:
        yield
    finally:
        filters.decode_stream_data = original
        _state.reset(token)

def inventory_content_streams(structure):
    """Count metadata candidates without decoding or loading extra PDF objects.

    All declared Form streams and Page Contents are candidates, even if unused.
    Shared references count once, and indirect arrays may contain cycles.
    """
    state = _state.get()
    if state is None:
        return
    objects = structure['qpdf'][1]
    pending, seen, work = set(), set(), []
    for key, wrapped in objects.items():
        if not key.startswith('obj:'):
            continue
        value = wrapped.get('value', {})
        stream = wrapped.get('stream')
        if isinstance(stream, dict) and stream.get('dict', {}).get('/Subtype') == '/Form':
            pending.add(key[4:])
        if isinstance(value, dict) and value.get('/Type') == '/Page':
            work.append(value.get('/Contents'))
    while work:
        item = work.pop()
        if isinstance(item, list):
            work.extend(item)
        elif isinstance(item, str) and item not in seen:
            seen.add(item)
            wrapped = objects.get('obj:' + item, {})
            if 'stream' in wrapped:
                pending.add(item)
            elif isinstance(wrapped.get('value'), list):
                work.append(wrapped['value'])
    state['pendingStreams'] = pending

def begin_content_stream(ref):
    state = _state.get()
    if state is not None:
        state.get('pendingStreams', set()).discard(ref)


def start_page(page):
    state = _state.get()
    if state is not None:
        state['page'] = page
        state['pageImages'] = 0
        state['imageRefs'] = set()

def account(kind, amount=1, **details):
    state = _state.get()
    if state is None:
        return
    if kind == 'image':
        if amount > IMAGE_WARNING:
            raise ResourceConsentRequired('image', amount, IMAGE_WARNING)
        ref = details.get('ref')
        seen = state.setdefault('imageRefs', set())
        if ref is not None and ref in seen:
            return
        if ref is not None:
            seen.add(ref)
        state['pageImages'] = state.get('pageImages', 0) + amount
        if state['pageImages'] > PAGE_IMAGE_WARNING:
            raise ResourceConsentRequired('pageImages', state['pageImages'], PAGE_IMAGE_WARNING,
                                          page=state.get('page'))
        return
    state[kind] = state.get(kind, 0) + amount
    if kind == 'decoded':
        state['compressed'] = state.get('compressed', 0) + details.get('compressed', amount)
        details = dict(compressed=state['compressed'])
    threshold = COMMAND_WARNING if kind in ('operations', 'occurrences') else DECODE_WARNING
    if state[kind] > threshold:
        if kind == 'operations':
            consumed = details.get('consumedBytes', 0)
            total = details.get('streamBytes', 0)
            count = details.get('streamCommands', 0)
            if 0 < consumed <= total and count > 0:
                details['estimatedCommands'] = state[kind] - count + math.ceil(count * total / consumed)
        raise ResourceConsentRequired(kind, state[kind], threshold, **details)
