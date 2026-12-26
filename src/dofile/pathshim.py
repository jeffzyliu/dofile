"""Web demo only: every file a do-file names is looked for in one working folder (`root`, `/work` in the browser), and
`cd` moves only inside it. The CLI and MCP server never install this: there, real paths stay real.
"""

from __future__ import annotations

import dataclasses
import glob
import os
import posixpath
import re
import tempfile
from collections.abc import Callable
from pathlib import Path

from ._vendor.opendta.core import userpath

_DRIVE = re.compile(r"^[A-Za-z]:")
# Commands that only read the files they name, but for saving(): a file uploaded without its folder is still found
READS = frozenset(
    "use append merge joinby cross cf import insheet infile infix do run include type describe confirm view checksum dir ls local global hexdump zipfile unzipfile".split()  # noqa: SIM905  (a list would take a line per command)
)
READS_GRAPH = (("use", 3), ("combine", 4), ("describe", 1))  # with their shortest abbreviations
COPIES = ("copy", "filefilter", "unicode")  # the last file they name is the one written
_SAVING = re.compile(r"\bsa(?:v|vi|vin|ving)?\(")
_SAVED = re.compile(r"""\s*(?:`"(.*?)"'|"([^"]*)"|([^,()"]*)[,)])""")  # the file name in it
_saved: dict = {}  # the commands as they were before install()


_made: set[str] = set()  # the full paths whose files this run itself put in the top folder


class OtherFolder(Exception):
    """A write or delete whose own folder is not here, while the top folder has a file of that name."""

    def __init__(self, folder: str, hit: str) -> None:
        name, here = posixpath.basename(hit), posixpath.relpath(hit, os.getcwd())
        super().__init__(
            f'there is no folder "{folder}" here, and the {name} in the top folder may be a different file. '
            f'Make the folder "{folder}" in the top folder first, or name the file by its path here: {here}'
            if folder
            else f"its folder is not here, and the {name} in the top folder may be a different file. "
            f"Name the file by its path here: {here}"
        )


def start_run() -> None:
    """A file the last run made may have been replaced since, by an upload."""
    _made.clear()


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
    """Where a file the user named is in the working folder, and whether that is a mapping worth a note.

    Do-files written on someone's computer name files by absolute paths (`use "C:\\Users\\me\\proj\\data\\x.dta"`): such a
    path is mapped to the longest tail of it that exists under root (`data/x.dta`, else `x.dta`), or, for a new file, the
    longest tail whose folder exists. A path that is written or deleted (_writes) takes a tail whose folder exists over a
    shorter one that exists: saving to `C:\\proj\\clean\\x.dta` with a `clean` folder must not replace the `x.dta` above it.
    With no `clean` folder either, an `x.dta` at the top may be another file: OtherFolder.
    Paths under root, temp files and paths that exist as written are left alone.
    """
    root = os.path.realpath(root)
    tmp = _key(os.path.realpath(tempfile.gettempdir()))
    if os.path.exists(text) or (os.path.isabs(text) and _inside(_key(os.path.realpath(text)), tmp)):  # tempfiles
        return text, False
    full, tails = _candidates(text, root)
    if _inside(full, root):
        return full, False  # relative, maybe with backslashes or `..` that stays inside
    if not tails:
        if not reading:
            raise OtherFolder("", root)
        return root, True
    found = next((c for c in tails if os.path.exists(c)), None) if reading else None
    # a new file, or a write: the last tail always fits
    hit = found or next(c for c in tails if os.path.exists(c) or os.path.isdir(posixpath.dirname(c)))
    if not reading and hit == tails[-1] and full not in _made:
        if os.path.isfile(hit) or (re.search(r"[*?]", hit) and glob.glob(hit)):
            raise OtherFolder(posixpath.basename(posixpath.dirname(full)), hit)
        _made.add(full)
    return hit, True


def _writes(name: str, args: str, path: Path) -> bool:
    """Whether the command may write or delete `path`, one of the files it names. True when unsure: a file not found is
    better than the wrong one replaced."""
    from ._vendor.opendta.commands.datautil import _split

    for saving in _SAVING.finditer(args):  # a title may hold one too
        rest = args[saving.end() :]
        m = _SAVED.match(rest)
        if m is None:
            if path.stem in rest:
                return True
            continue
        saved = Path(next(g for g in m.groups() if g is not None).strip())
        if name == "zipfile":  # it may zip x.dta into x.zip
            saved = saved if saved.suffix else saved.with_suffix(".zip")
            if saved.name == path.name:
                return True
        elif saved.stem == path.stem:
            return True
    first = args.split(maxsplit=1)[0] if args.strip() else ""
    if name in READS:
        return name == "confirm" and first == "new"  # as the write it asks about
    if name == "graph":
        return not any(sub.startswith(first) and len(first) >= n for sub, n in READS_GRAPH)
    if name == "unicode" and first and "analyze".startswith(first):
        return False
    if name == "file":
        return any("write".startswith(w) for w in args.rpartition(",")[2].split())
    if name in COPIES:
        words = _split(args)[0]
        return not words or Path(words[-1]) == path or Path(words[-1]).expanduser() == path
    return True


def install(root: str, note: Callable[[str], None]) -> None:
    """Map user paths into `root` and replace `cd`. `note` writes one line to the log."""
    from ._vendor.opendta.commands import registry
    from ._vendor.opendta.core.errors import StataError
    from ._vendor.opendta.lang.words import strip_outer_quotes
    from ._vendor.opendta.session import Session  # noqa: F401  (registers all commands)

    root = os.path.realpath(root)
    running: list[tuple[str, str]] = []  # the commands running now, innermost last: (name, arguments)

    def tracked(spec):
        def run(s, args: str) -> None:
            running.append((spec.name, args))
            try:
                spec.fn(s, args)
            finally:
                running.pop()

        return dataclasses.replace(spec, fn=run)

    def mapper(p: Path, writes: bool | None = None) -> Path:
        s = str(p)
        if writes is None:  # none running: the page asks about a file (describe_file)
            writes = bool(running) and _writes(*running[-1], p)
        try:
            hit, mapped = resolve(s, root, reading=not writes)
        except OtherFolder as e:
            erases = bool(running) and running[-1][0] in ("erase", "rm")
            # explain=False: the engine's own advice for r(602) is to add `replace`
            raise StataError(601 if erases else 602, f"{s}: {e}", explain=False) from None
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
