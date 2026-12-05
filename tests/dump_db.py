#!/usr/bin/env python3
# Deterministic dump of a legends world DB for parity comparison.
#
# Usage: python3 tests/dump_db.py <world.db> <out.txt>
#
# Dumps every table as tab-separated rows. Values keep their SQLite storage
# class: REAL values are formatted with repr-like float formatting, INTEGER
# and TEXT verbatim, NULL -> \N. imported_at is normalized. Row order is
# stable: rows are sorted lexicographically per table, so any two imports
# with identical logical content produce identical output.
import re
import sqlite3
import sys

CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def fmt(v):
    if v is None:
        return "\\N"
    if isinstance(v, float):
        # fixed 6 decimals: stable across platforms (repr() differs between
        # Python versions); identical logical content -> identical dump
        return "%.6f" % v
    if isinstance(v, (int, str, bytes)):
        s = str(v)
    else:
        s = str(v)
    s = CTRL_RE.sub("", s)
    return s.replace("\\", "\\\\").replace("\n", "\\n").replace("\t", "\\t")


def main():
    db, out = sys.argv[1], sys.argv[2]
    con = sqlite3.connect(db)
    tables = [r[0] for r in con.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
    with open(out, "w", encoding="utf-8") as f:
        for t in tables:
            cols = [r[1] for r in con.execute("PRAGMA table_info(%s)" % t)]
            f.write("== TABLE %s (%s)\n" % (t, ",".join(cols)))
            rows = []
            for row in con.execute("SELECT * FROM %s" % t):
                row = list(row)
                if t == "meta" and len(row) == 2 and row[0] == "imported_at":
                    row[1] = "NORMALIZED"
                rows.append("\t".join(fmt(v) for v in row))
            rows.sort()
            f.write("\n".join(rows))
            f.write("\n")
            f.write("== END %s (%d rows)\n" % (t, len(rows)))
    print("wrote", out)


if __name__ == "__main__":
    main()