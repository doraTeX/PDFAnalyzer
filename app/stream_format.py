"""Conservative text detection over the complete stream, without loading it all."""
import codecs
from functools import lru_cache
import unicodedata


@lru_cache(maxsize=256)
def default_stream_format(path):
    # Whole-stream inspection matters for Type1: a readable header is followed
    # by encrypted binary. Incremental decoding preserves split UTF-8 sequences.
    decoder = codecs.getincrementaldecoder("utf-8-sig")("strict")
    try:
        with path.open("rb") as stream:
            while True:
                chunk = stream.read(65536)
                text = decoder.decode(chunk, final=not chunk)
                if any(unicodedata.category(c) in ("Cc", "Cs") and c not in "\t\r\n\f" for c in text):
                    return "hex"
                if not chunk:
                    return "text"
    except UnicodeDecodeError:
        return "hex"
