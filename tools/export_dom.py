#!/usr/bin/env python3
"""Stream-export a DF legends XML into a flat record format for importer.js.

Usage: python3 tools/export_dom.py <legends.xml> > out.stream

Mirrors importer.py main()/merge_plus() decode logic exactly:
  - utf-8 if b"UTF-8" appears in the first 200 bytes, else cp437
  - strip XML-illegal control chars [\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]

Record format (newline-delimited, UTF-8, one record per line; no field ever
contains a literal newline because control chars incl. LF in text positions
are stripped — attribute values may contain CR/TAB and are JSON-escaped):

  H <depth> <index> <tag> <json attrs>   element start (index = position
                                         among siblings with the same tag
                                         at the same depth)
  T <json text>                    element text (concatenated, in order)
  F </>                            element end
  D <json>                         document end

ElementTree semantics replicated:
  - a child without text nodes becomes None via .text (JS side)
  - findall/findtext/iter are implemented in importer.js over this stream

Only the Python standard library is used (xml.parsers.expat + codecs).
Exit code 0 on success; nonzero with a message on stderr on failure.
"""
import json
import re
import sys
import xml.parsers.expat as expat

CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def main():
    xml_path = sys.argv[1]
    raw = open(xml_path, "rb").read()
    if b"UTF-8" in raw[:200]:
        text = raw.decode("utf-8")
    else:
        text = raw.decode("cp437")
    text = CTRL_RE.sub("", text)

    out = sys.stdout
    write = out.write

    stack = []          # list of dicts: {tag, index, counts, text}
    start = expat.ParserCreate()

    def on_start(tag, attrs):
        parent = stack[-1] if stack else None
        idx = 0
        if parent is not None:
            idx = parent["counts"].get(tag, 0)
            parent["counts"][tag] = idx + 1
        stack.append({"tag": tag, "index": idx, "counts": {}, "text": []})
        write("H %d %d %s %s\n" % (len(stack) - 1, idx, tag,
                                   json.dumps(attrs) if attrs else "{}"))

    def on_end(tag):
        el = stack.pop()
        # text nodes: expat delivers them in document order; an element with
        # no text at all gets .text = None (ElementTree semantics)
        if el["text"]:
            write("T %s\n" % json.dumps("".join(el["text"])))
        write("F\n")

    def on_data(data):
        # expat splits text around entity refs; merge consecutive chunks
        if stack:
            stack[-1]["text"].append(data)

    start.StartElementHandler = on_start
    start.EndElementHandler = on_end
    start.CharacterDataHandler = on_data
    try:
        start.Parse(text, True)
    except expat.ExpatError as e:
        sys.stderr.write("export failed: %s\n" % e)
        sys.exit(1)
    write("D {}\n")


if __name__ == "__main__":
    main()