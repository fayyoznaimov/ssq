#!/usr/bin/env python3
"""Helpers of deploy/prod/scripts/release.sh. The same file runs here and on the server (it is sent with
every remote script), so a hash means the same thing on both sides.

  treetool.py lf-tar                 tar stream on stdin -> the same stream on stdout: CRLF -> LF in text files
                                     (no NUL byte in the first 8 KB and not a known binary type), owner root
  treetool.py manifest PART:DIR ...  "sha256  PART/path" for every source file, sorted; CRLF is hashed as LF.
                                     api:    DIR/src and DIR/{package.json, package-lock.json, tsconfig.json,
                                             tsconfig.build.json, nest-cli.json}
                                     client: everything in DIR except node_modules, .nuxt, .output, .pnpm-store,
                                             .data, dist (build output and dependencies)
  treetool.py diff EXPECTED ACTUAL   compares two manifests (files), prints the differences; exit 1 if any
  treetool.py check-logs DIR SET...  judges DIR/<set>.log written by `qa check`; exit 1 if a set failed
"""
import hashlib
import io
import os
import re
import sys
import tarfile

BINARY_EXT = {
    "png", "jpg", "jpeg", "gif", "ico", "webp", "avif", "bmp", "tif", "tiff", "woff", "woff2", "ttf", "otf",
    "eot", "pdf", "zip", "gz", "tgz", "bz2", "xz", "7z", "mp3", "mp4", "m4a", "ogg", "oga", "opus", "wav",
    "webm", "mov", "avi", "exe", "dll", "so", "dylib", "bin", "db", "sqlite", "pyc", "jar", "class",
}
API_FILES = ("package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json", "nest-cli.json")
CLIENT_SKIP_DIRS = {"node_modules", ".nuxt", ".output", ".pnpm-store", ".data"}
SKIP_DIRS = {"node_modules", "__pycache__", ".git"}
SKIP_FILES = {".DS_Store"}


def out(line):
    sys.stdout.buffer.write(line.encode("utf-8", "surrogateescape") + b"\n")


def is_text(name, data):
    ext = name.rsplit(".", 1)[-1].lower() if "." in os.path.basename(name) else ""
    return ext not in BINARY_EXT and b"\x00" not in data[:8192]


def lf_tar():
    src = tarfile.open(fileobj=sys.stdin.buffer, mode="r|")
    dst = tarfile.open(fileobj=sys.stdout.buffer, mode="w|", format=tarfile.PAX_FORMAT)
    for m in src:
        data = src.extractfile(m).read() if m.isfile() else None
        if data is not None and b"\r\n" in data and is_text(m.name, data):
            data = data.replace(b"\r\n", b"\n")
            m.size = len(data)
        m.uid = m.gid = 0
        m.uname = m.gname = "root"
        dst.addfile(m, io.BytesIO(data) if data is not None else None)
    dst.close()


def file_sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read().replace(b"\r\n", b"\n")).hexdigest()


def walk(root, skip_top=()):
    """Relative paths ('/'-separated) of the regular files under root; symbolic links are not followed."""
    found = []
    for cur, dirs, files in os.walk(root):
        rel_dir = os.path.relpath(cur, root)
        rel_dir = "" if rel_dir == "." else rel_dir.replace(os.sep, "/")
        keep = []
        for d in dirs:
            if d in SKIP_DIRS or os.path.islink(os.path.join(cur, d)):
                continue
            if rel_dir == "" and d in skip_top:
                continue
            keep.append(d)
        dirs[:] = keep
        for name in files:
            full = os.path.join(cur, name)
            if name in SKIP_FILES or name.endswith(".pyc") or os.path.islink(full) or not os.path.isfile(full):
                continue
            if rel_dir == "" and name in skip_top:
                continue
            found.append((rel_dir + "/" + name) if rel_dir else name)
    return found


def manifest_lines(part, root):
    if not os.path.isdir(root):
        raise SystemExit("manifest: no folder %s" % root)
    if part == "api":
        rels = ["src/" + p for p in walk(os.path.join(root, "src"))]
        rels += [f for f in API_FILES if os.path.isfile(os.path.join(root, f))]
    elif part == "client":
        rels = walk(root, skip_top=CLIENT_SKIP_DIRS | {"dist"})
    else:
        raise SystemExit("manifest: unknown part %s (api, client)" % part)
    return ["%s  %s/%s" % (file_sha(os.path.join(root, *r.split("/"))), part, r) for r in sorted(rels)]


def manifest(args):
    if not args:
        raise SystemExit("manifest PART:DIR ...")
    for arg in args:
        part, _, root = arg.partition(":")
        for line in manifest_lines(part, root):
            out(line)


def read_manifest(path):
    rows = {}
    with open(path, "rb") as f:
        for raw in f.read().decode("utf-8", "surrogateescape").splitlines():
            if raw.strip():
                sha, _, name = raw.partition("  ")
                rows[name] = sha
    return rows


def diff(args):
    if len(args) != 2:
        raise SystemExit("diff EXPECTED ACTUAL")
    a, b = read_manifest(args[0]), read_manifest(args[1])
    changed = sorted(n for n in a if n in b and a[n] != b[n])
    gone = sorted(n for n in a if n not in b)
    extra = sorted(n for n in b if n not in a)
    for label, names in (("changed", changed), ("missing", gone), ("extra", extra)):
        for n in names:
            out("%-8s %s" % (label, n))
    return 1 if changed or gone or extra else 0


def check_logs(args):
    if len(args) < 2:
        raise SystemExit("check-logs DIR SET ...")
    folder, sets = args[0], args[1:]
    bad = 0
    for s in sets:
        path = os.path.join(folder, s + ".log")
        try:
            with open(path, "rb") as f:
                lines = f.read().decode("utf-8", "replace").splitlines()
        except OSError:
            out("%-12s FAILED: no log %s" % (s, path))
            bad += 1
            continue
        n_pass = sum(1 for l in lines if l.startswith("PASS"))
        n_fail = sum(1 for l in lines if l.startswith("FAIL"))
        n_skip = sum(1 for l in lines if l.startswith("SKIP"))
        tail = "\n".join(lines[-10:])
        finished = re.search(r"\d+ passed|\d+/\d+ passed", tail) is not None
        failed_in_summary = any(int(n) > 0 for n in re.findall(r"(\d+) failed", tail))
        ok = n_pass > 0 and n_fail == 0 and finished and not failed_in_summary
        why = "" if ok else (" (no summary line: the set did not finish)" if not finished else
                             " (nothing passed)" if n_pass == 0 else "")
        out("%-12s %s: %d passed, %d failed, %d skipped%s" % (s, "ok" if ok else "FAILED", n_pass, n_fail, n_skip, why))
        if not ok:
            bad += 1
            for l in [l for l in lines if l.startswith("FAIL")][:15]:
                out("    " + l[:300])
            if not finished:
                for l in lines[-5:]:
                    out("    | " + l[:300])
    return 1 if bad else 0


def main():
    cmd, args = (sys.argv[1], sys.argv[2:]) if len(sys.argv) > 1 else ("", [])
    if cmd == "lf-tar":
        lf_tar()
        return 0
    if cmd == "manifest":
        manifest(args)
        return 0
    if cmd == "diff":
        return diff(args)
    if cmd == "check-logs":
        return check_logs(args)
    sys.stderr.write(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main())
