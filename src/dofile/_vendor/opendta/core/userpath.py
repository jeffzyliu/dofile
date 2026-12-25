"""dofile patch (PATCH-3): every file name the user writes is resolved here, after its default extension is added.
A host can set `mapper` (dofile's web demo maps paths into its virtual working folder). Unset, nothing changes."""

from __future__ import annotations

from pathlib import Path
from typing import Callable

mapper: Callable[[Path, bool | None], Path] | None = None


def user_path(p: Path, writes: bool | None = None) -> Path:
    """writes: whether the file is written (an expression's functions say so); None leaves it to the running command."""
    return mapper(p, writes) if mapper is not None else p
