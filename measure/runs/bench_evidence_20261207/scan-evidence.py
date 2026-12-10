#!/usr/bin/env python3
"""Read-only scan of docs/assets/data/evidence.json for private data.

Prints every distinct string value that matches a private-data pattern, with
its JSON path. Writes nothing.
"""
import json
import re
import sys

PATH = sys.argv[1] if len(sys.argv) > 1 else "docs/assets/data/evidence.json"

PATTERNS = [
    ("abs_path", re.compile(r"(^|[\s\"'=:(,])/[A-Za-z0-9_.\-]+(/[A-Za-z0-9_.\-]+)+")),
    ("home_dir", re.compile(r"/home/[A-Za-z0-9_.\-]+")),
    ("tilde_path", re.compile(r"~(?:/|\b)[A-Za-z0-9_.\-/]*")),
    ("email", re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")),
    ("sk_key", re.compile(r"\bsk-[A-Za-z0-9_\-]{8,}")),
    ("bearer", re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-]{8,}")),
    ("api_key_word", re.compile(r"(?i)\b(api[_\- ]?key|secret|token|password|passwd|credential|authorization)\b\s*[:=]")),
    ("hex40", re.compile(r"(?<![0-9a-fA-F])[0-9a-f]{40}(?![0-9a-fA-F])")),
    ("hex64", re.compile(r"(?<![0-9a-fA-F])[0-9a-f]{64}(?![0-9a-fA-F])")),
    ("aws_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("url", re.compile(r"https?://[^\s\"']+")),
    ("uuid", re.compile(r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b")),
    ("session_word", re.compile(r"(?i)\b(session[_\- ]?id|session)\b")),
    ("user_word", re.compile(r"(?i)\b(username|user_name|login|operator|witness|owner|principal)\b")),
    ("win_path", re.compile(r"[A-Za-z]:\\\\[A-Za-z0-9_.\\ ]+")),
    ("private_words", re.compile(r"(?i)\b(private|internal-only|confidential|do-not-publish|nda|redacted)\b")),
]


def walk(node, path, out):
    if isinstance(node, dict):
        for k, v in node.items():
            walk(v, path + [str(k)], out)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            walk(v, path + ["[%d]" % i], out)
    elif isinstance(node, str):
        out.append((".".join(path), node))


def main():
    with open(PATH, encoding="utf-8") as fh:
        doc = json.load(fh)
    flat = []
    walk(doc, [], flat)
    hits = []
    for path, value in flat:
        if not isinstance(value, str):
            continue
        for name, rx in PATTERNS:
            if rx.search(value):
                hits.append((name, path, value))
    print("total leaf values: %d" % len(flat))
    print("pattern hits: %d" % len(hits))
    seen = set()
    for name, path, value in hits:
        key = (name, value)
        if key in seen:
            continue
        seen.add(key)
        print("%-16s %-60s %s" % (name, path, value[:160]))


main()
