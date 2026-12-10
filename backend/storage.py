"""Authenticated, bounded-memory storage for immutable DataVault file versions."""
import hashlib
import os
import struct

from nacl import bindings as sodium
from nacl.exceptions import CryptoError

BLOCK = 64 * 1024
OVERHEAD = sodium.crypto_secretstream_xchacha20poly1305_ABYTES
HEADER = sodium.crypto_secretstream_xchacha20poly1305_HEADERBYTES
FINAL = sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL
MESSAGE = sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE

class IntegrityError(Exception):
    pass

class LimitError(Exception):
    pass

def encode(source, target, key, identity, file_limit, storage_limit):
    state = sodium.crypto_secretstream_xchacha20poly1305_state()
    header = sodium.crypto_secretstream_xchacha20poly1305_init_push(state, key)
    digest = hashlib.sha256()
    size = 0
    written = len(header)
    target.write(header)
    while True:
        data = source.read(BLOCK)
        size += len(data)
        if size > file_limit:
            raise LimitError("A file exceeds the 25 MiB upload limit.")
        digest.update(data)
        frame = sodium.crypto_secretstream_xchacha20poly1305_push(
            state, data, identity, MESSAGE if data else FINAL
        )
        written += 4 + len(frame)
        if written > storage_limit:
            raise LimitError("DataVault storage is full. Remove unused files or recovery points.")
        target.write(struct.pack(">I", len(frame)))
        target.write(frame)
        if not data:
            break
    target.flush()
    os.fsync(target.fileno())
    return size, digest.hexdigest(), written

def decode(source, key, identity, expected_size, expected_hash):
    state = sodium.crypto_secretstream_xchacha20poly1305_state()
    digest = hashlib.sha256()
    size = 0
    try:
        sodium.crypto_secretstream_xchacha20poly1305_init_pull(state, source.read(HEADER), key)
        while True:
            length, = struct.unpack(">I", source.read(4))
            if not OVERHEAD <= length <= BLOCK + OVERHEAD:
                raise IntegrityError
            frame = source.read(length)
            if len(frame) != length:
                raise IntegrityError
            data, tag = sodium.crypto_secretstream_xchacha20poly1305_pull(state, frame, identity)
            if tag == FINAL:
                if data or source.read(1) or size != expected_size or digest.hexdigest() != expected_hash:
                    raise IntegrityError
                return
            if tag != MESSAGE or not data:
                raise IntegrityError
            size += len(data)
            if size > expected_size:
                raise IntegrityError
            digest.update(data)
            yield data
    except (OSError, ValueError, RuntimeError, struct.error, CryptoError) as error:
        raise IntegrityError from error
