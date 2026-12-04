"""Resource settings; only optional limits accept zero as disabled."""
import os


def limit(name, default=0):
    value = int(os.environ.get(name, default))
    if value < 0:
        raise ValueError(f"{name} must be non-negative")
    return value


def positive(name, default):
    value = limit(name, default)
    if value == 0:
        raise ValueError(f"{name} must be positive")
    return value

MAX_UPLOAD_MIB = limit("MAX_UPLOAD_MIB", 95)
MAX_PAGES = limit("MAX_PAGES", 0)
MAX_OPERATIONS = limit("MAX_OPERATIONS", 0)
ANALYSIS_TIMEOUT_SECONDS = limit("ANALYSIS_TIMEOUT_SECONDS", 0)

DOCUMENT_LEASE_SECONDS = limit("DOCUMENT_LEASE_SECONDS", 120)
DOCUMENT_MAX_AGE_SECONDS = limit("DOCUMENT_MAX_AGE_SECONDS", 7200)
DOCUMENT_KEEPALIVE_MS = limit("DOCUMENT_KEEPALIVE_MS", 30000)
MAX_DOCUMENTS = limit("MAX_DOCUMENTS", 32)
MAX_DOCUMENTS_PER_CLIENT = limit("MAX_DOCUMENTS_PER_CLIENT", 3)
ANALYSIS_CONCURRENCY = positive("ANALYSIS_CONCURRENCY", 2)
ANALYSIS_QUEUE_LIMIT = limit("ANALYSIS_QUEUE_LIMIT", 16)

MAX_DECODED_STREAM_MIB = limit("MAX_DECODED_STREAM_MIB", 256)
MAX_STORE_MIB = limit("MAX_STORE_MIB", 20480)
WORKER_MEMORY_MIB = limit("WORKER_MEMORY_MIB", 2048)
ALLOWED_HOSTS = [v.strip() for v in os.environ.get("ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if v.strip()]
FORWARDED_ALLOW_IPS = os.environ.get("FORWARDED_ALLOW_IPS", "127.0.0.1")
UPLOADS_PER_MINUTE = limit("UPLOADS_PER_MINUTE", 60)

MAX_DOCUMENTS_PER_IP = limit("MAX_DOCUMENTS_PER_IP", 8)
MAX_UPLOADS_IN_FLIGHT = positive("MAX_UPLOADS_IN_FLIGHT", 16)
MAX_UPLOADS_PER_IP = positive("MAX_UPLOADS_PER_IP", 5)
UPLOAD_TIMEOUT_SECONDS = positive("UPLOAD_TIMEOUT_SECONDS", 120)
UPLOAD_IDLE_SECONDS = positive("UPLOAD_IDLE_SECONDS", 15)
MIN_UPLOAD_BYTES_PER_SECOND = limit("MIN_UPLOAD_BYTES_PER_SECOND", 1024)
REQUEST_WAIT_SECONDS = positive("REQUEST_WAIT_SECONDS", 10)
