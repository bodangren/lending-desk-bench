#!/usr/bin/env python3
"""Print one line per score file: `<path> <sha256 | MISSING_GO | INVALID_JSON>`.

The sha256 covers the exact source bytes of the value of the top-level `go`
key (from its opening `{` to its matching `}`). The script never parses and
dumps the object, so the pretty or compact form of the source decides the
hash. A nested `go` key or a quoted `"go": {` never wins, because the scan
walks only the root members and tracks string state and depth.

Lines sort by path in byte order for any argument order. The exit code is 0.
"""
import hashlib
import json
import os
import sys

WHITESPACE = b" \t\r\n"
OPEN = b"{["
CLOSE = b"}]"
QUOTE = 0x22
BACKSLASH = 0x5C


def skip_whitespace(data, i):
    while i < len(data) and data[i] in WHITESPACE:
        i += 1
    return i


def string_end(data, start):
    """Offset after the closing quote of the string that opens at start."""
    i = start + 1
    while i < len(data):
        byte = data[i]
        if byte == BACKSLASH:
            i += 2
            continue
        if byte == QUOTE:
            return i + 1
        i += 1
    raise ValueError("unterminated string")


def value_end(data, start):
    """Offset after the JSON value that begins at start."""
    first = data[start]
    if first == QUOTE:
        return string_end(data, start)
    if first in OPEN:
        depth = 0
        i = start
        while i < len(data):
            byte = data[i]
            if byte == QUOTE:
                i = string_end(data, i)
                continue
            if byte in OPEN:
                depth += 1
            elif byte in CLOSE:
                depth -= 1
                if depth == 0:
                    return i + 1
            i += 1
        raise ValueError("unterminated container")
    i = start
    while i < len(data) and data[i] not in b",]}" and data[i] not in WHITESPACE:
        i += 1
    return i


def top_level_go_span(data):
    """The exact bytes of the top-level go object, or None when absent."""
    i = skip_whitespace(data, 0)
    if data[i : i + 1] != b"{":
        return None
    i = skip_whitespace(data, i + 1)
    while i < len(data):
        if data[i : i + 1] == b"}":
            return None
        if data[i] != QUOTE:
            raise ValueError("expected a root key")
        key_end = string_end(data, i)
        key = json.loads(data[i:key_end].decode("utf-8"))
        i = skip_whitespace(data, key_end)
        if data[i : i + 1] != b":":
            raise ValueError("expected a colon")
        start = skip_whitespace(data, i + 1)
        end = value_end(data, start)
        if key == "go":
            return data[start:end] if data[start : start + 1] == b"{" else None
        i = skip_whitespace(data, end)
        if data[i : i + 1] == b",":
            i = skip_whitespace(data, i + 1)
            continue
        if data[i : i + 1] == b"}":
            return None
        raise ValueError("expected a comma or close")
    raise ValueError("unterminated root object")


def verdict(path):
    try:
        with open(path, "rb") as handle:
            data = handle.read()
        json.loads(data.decode("utf-8"))
        span = top_level_go_span(data)
    except (OSError, ValueError, RecursionError):
        return "INVALID_JSON"
    if span is None:
        return "MISSING_GO"
    return hashlib.sha256(span).hexdigest()


def main(argv):
    out = sys.stdout.buffer
    for path in sorted(argv, key=os.fsencode):
        out.write(os.fsencode(path) + b" " + verdict(path).encode("ascii") + b"\n")
    out.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
