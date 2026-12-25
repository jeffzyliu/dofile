"""Web demo only: every file a do-file names is looked for in one working folder (`root`, `/work` in the browser).

Do-files written on someone's computer name files by absolute paths (`use "C:\\Users\\me\\proj\\data\\x.dta"`,
`cd "/Users/me/proj"`). In the browser only the uploaded files exist, so such a path is mapped to the longest tail
of it that exists under root (`data/x.dta`, else `x.dta`), or, for a new file, the longest tail whose folder exists.
A command that may write or delete (any not in READS) takes a tail whose folder exists over a shorter one that exists:
saving to `C:\\proj\\clean\\x.dta` with a `clean` folder must not replace the `x.dta` above it.
Each mapping prints a note line in the log. Paths under root, temp files and paths that exist as written are left
alone. `cd` moves only inside root. The CLI and MCP server never install this: there, real paths stay real.
"""

from __future__ import annotations

import dataclasses
import os
import posixpath
import re
import tempfile
from collections.abc import Callable
from pathlib import Path

from ._vendor.opendta.core import userpath

_DRIVE = re.compile(r"^[A-Za-z]:")
# Commands that only read the files they name: a file uploaded without its folder is still found
READS = frozenset(
    "use append merge joinby cross cf import insheet infile infix do run include type describe confirm view checksum".split()  # noqa: SIM905  (a list would take a line per command)
)
READS_GRAPH = ("use", "combine")
_saved: dict = {}  # the commands as they were before install()


def _inside(path: str, folder: str) -> bool:
    return path == folder or path.startswith(folder.rstrip("/") + "/")


def _key(path: str, mod=os.path) -> str:
    """`path` as the platform compares it: case-folded, with "/" for the separator (`_inside` splits on "/")."""
    path = mod.normcase(path)
    return path.replace("\\", "/") if mod.sep != "/" else path


def _candidates(text: str, root: str) -> tuple[str, list[str]]:
    """The path as a normalized absolute path, and the tails of it under root, longest first."""
    t = _DRIVE.sub("", text.replace("\\", "/"), count=1)
    if text[:1] == "~":
        t = "/" + t[1:]  # someone else's home folder
    full = posixpath.normpath(posixpath.join(os.getcwd(), t))
    parts = [x for x in full.split("/") if x]
    return full, [posixpath.join(root, *parts[i:]) for i in range(len(parts))]


def resolve(text: str, root: str, reading: bool = False) -> tuple[str, bool]:
    """Where a file the user named is in the working folder, and whether that is a mapping worth a note."""
    root = os.path.realpath(root)
    tmp = _key(os.path.realpath(tempfile.gettempdir()))
    if os.path.exists(text) or (os.path.isabs(text) and _inside(_key(os.path.realpath(text)), tmp)):  # tempfiles
        return text, False
    full, tails = _candidates(text, root)
    if _inside(full, root):
        return full, False  # relative, maybe with backslashes or `..` that stays inside
    if not tails:
        return root, True
    found = next((c for c in tails if os.path.exists(c)), None) if reading else None
    # a new file, or a write: the last tail always fits
    return found or next(c for c in tails if os.path.exists(c) or os.path.isdir(posixpath.dirname(c))), True


def install(root: str, note: Callable[[str], None]) -> None:
    """Map user paths into `root` and replace `cd`. `note` writes one line to the log."""
    from ._vendor.opendta.commands import registry
    from ._vendor.opendta.lang.words import strip_outer_quotes
    from ._vendor.opendta.session import Session  # noqa: F401  (registers all commands)

    root = os.path.realpath(root)
    running: list[tuple[str, str]] = []  # the commands running now, innermost last: (name, arguments)

    def reading() -> bool:
        if not running:  # the page asks about a file (describe_file)
            return True
        name, args = running[-1]
        return name in READS or (name == "graph" and args.split(maxsplit=1)[0] in READS_GRAPH)

    def tracked(spec):
        def run(s, args: str) -> None:
            running.append((spec.name, args))
            try:
                spec.fn(s, args)
            finally:
                running.pop()

        return dataclasses.replace(spec, fn=run)

    def mapper(p: Path) -> Path:
        s = str(p)
        hit, mapped = resolve(s, root, reading())
        if mapped:
            note(f"(path {s} is {posixpath.relpath(hit, root)} in the working folder)")
        return Path(hit)

    def cd(s, args: str) -> None:
        t = strip_outer_quotes(args.strip())
        if not t:
            os.chdir(root)
            return
        full, tails = _candidates(t, root)
        target = (
            full
            if _inside(full, root) and os.path.isdir(full)
            else next((c for c in tails if os.path.isdir(c)), root if not tails else None)
        )
        if target is None:
            note(f"(cd {t} ignored: no such folder in the working folder)")
            return
        if not _inside(full, root):
            note(f"(cd {t} is {posixpath.relpath(target, root)} in the working folder)")
        os.chdir(target)

    userpath.mapper = mapper
    _restore_commands()
    _saved.update(registry.REGISTRY)
    for name, spec in _saved.items():
        registry.REGISTRY[name] = dataclasses.replace(spec, fn=cd) if name == "cd" else tracked(spec)


def _restore_commands() -> None:
    from ._vendor.opendta.commands import registry

    registry.REGISTRY.update(_saved)
    _saved.clear()


def uninstall() -> None:
    """Back to real paths (tests use this, since the registry and the hook are process-wide)."""
    userpath.mapper = None
    _restore_commands()
