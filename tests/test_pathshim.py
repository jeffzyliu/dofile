"""The web demo's path shim (dofile.pathshim + PATCH-3): file names written for someone's computer resolve in the
working folder. Each file command runs with a Windows and a POSIX foreign prefix, so a command that misses the hook
fails here; a per-file count of `expanduser` (EXPANDUSER) catches a path site a re-vendor adds."""

import os
import posixpath
from pathlib import Path

import pytest

from dofile import pathshim
from dofile.engine import Engine

PREFIXES = {"windows": r"C:\Users\alice\proj", "posix": "/nonexistent/alice/proj"}


@pytest.fixture
def shim(tmp_path):
    pathshim.start_run()
    for d in ("data", "out", "code"):
        (tmp_path / d).mkdir()
    (tmp_path / "code" / "sub.do").write_text("display 40 + 2\n")
    eng = Engine(tmp_path)
    assert eng.run("clear\nset obs 3\ngen x = _n\ngen y = 2*x\nsave data/d").rc == 0
    pathshim.install(str(tmp_path), lambda m: eng.session.output.write(m + "\n", "text"))
    yield eng, tmp_path
    pathshim.uninstall()
    os.chdir(tmp_path)


# (code with {P} for the foreign prefix, a file that must exist afterwards or None, text the log must contain)
CASES = {
    "use": ("use {P}/data/d, clear\ndisplay _N", None, "\n3\n"),
    "use quoted backslashes": ('use "{P}\\data\\d.dta", clear\ndisplay _N', None, "\n3\n"),
    "save new in subfolder": ("use data/d, clear\nsave {P}/out/clean", "out/clean.dta", None),
    "save new at top": ("use data/d, clear\nsave {P}/new.dta", "new.dta", None),
    "append": ("use data/d, clear\nappend using {P}/data/d\ndisplay _N", None, "\n6\n"),
    "merge": ("use data/d, clear\nmerge 1:1 x using {P}/data/d\ndisplay _N", None, "\n3\n"),
    "describe using": ("describe using {P}/data/d", None, "obs"),
    "export/import delimited": (
        (
            "use data/d, clear\nexport delimited using {P}/out/x.csv, replace\n"
            "import delimited using {P}/out/x.csv, clear\ndisplay _N"
        ),
        "out/x.csv",
        "\n3\n",
    ),
    "export/import excel": (
        (
            "use data/d, clear\nexport excel using {P}/out/x.xlsx, replace firstrow(variables)\n"
            "import excel using {P}/out/x.xlsx, clear firstrow\ndisplay _N"
        ),
        "out/x.xlsx",
        "\n3\n",
    ),
    "outfile/infile": (
        "use data/d, clear\noutfile x y using {P}/out/r, replace\ninfile x y using {P}/out/r, clear\ndisplay _N",
        "out/r.raw",
        "\n3\n",
    ),
    "putexcel": ("putexcel set {P}/out/p.xlsx, replace\nputexcel A1 = 1", "out/p.xlsx", None),
    "statsby saving": (
        "use data/d, clear\nstatsby m=r(mean), by(x) saving({P}/out/sb, replace): summarize y",
        "out/sb.dta",
        None,
    ),
    "log": ("log using {P}/out/l, text replace\ndisplay 1\nlog close", "out/l.log", None),
    "cmdlog": ("cmdlog using {P}/out/c, replace\ncmdlog close", "out/c.txt", None),
    "do": ("do {P}/code/sub", None, "\n42\n"),
    "type": ("type {P}/code/sub.do", None, "display 40 + 2"),
    "hexdump": ("hexdump {P}/code/sub.do", None, "address"),
    "file functions": (
        (
            'display filewrite("{P}/out/w.txt", "hi", 1)\n'
            'display fileread("{P}/out/w.txt") + " " + string(fileexists("{P}/out/w.txt") + filereadable("{P}/out/w.txt"))'
        ),
        "out/w.txt",
        "\nhi 2\n",
    ),
    "mkdir": ('mkdir "{P}/made"', "made", None),  # quoted: unquoted, OpenDTA's shlex drops backslashes (ODT-26)
    "erase": (
        (
            "file open fh using out/del.txt, write replace\nfile close fh\nerase {P}/out/del.txt\n"
            'capture confirm file out/del.txt\ndisplay "rc=" _rc'
        ),
        None,
        "rc=601",
    ),
    "file open": (
        'file open fh using {P}/out/f.txt, write replace\nfile write fh "hi"\nfile close fh',
        "out/f.txt",
        None,
    ),
    "confirm file": ("confirm file {P}/data/d.dta", None, None),
    "dir macro function": ('local f : dir "{P}/data" files "*.dta"\ndisplay `"`f\'"\'', None, "d.dta"),
    "graph export": ("use data/d, clear\nscatter y x\ngraph export {P}/out/g.png, replace", "out/g.png", None),
    "graph save/use": (
        "use data/d, clear\nscatter y x\ngraph save {P}/out/g, replace\ngraph use {P}/out/g",
        "out/g.gph",
        None,
    ),
}


@pytest.mark.parametrize("prefix", PREFIXES)
@pytest.mark.parametrize("case", CASES)
def test_file_commands_find_files_by_a_foreign_path(shim, case, prefix):
    eng, root = shim
    code, made, text = CASES[case]
    r = eng.run(code.replace("{P}", PREFIXES[prefix]))
    assert r.rc == 0, r.log
    assert "in the working folder)" in r.log  # the mapping is noted
    if made:
        assert (root / made).exists()
    if text:
        assert text in r.log


def test_note_names_the_path_written_and_where_it_went(shim):
    eng, _ = shim
    log = eng.run(r'use "C:\Users\alice\proj\data\d", clear').log
    assert r"(path C:\Users\alice\proj\data\d.dta is data/d.dta in the working folder)" in log
    assert log.count("in the working folder)") == 1


def test_relative_paths_tempfiles_and_paths_under_root_are_not_mapped(shim):
    eng, root = shim
    r = eng.run(f"use data\\d, clear\nuse {root}/data/d, clear\ntempfile t\nsave `t'\nuse `t', clear\ndisplay _N")
    assert r.rc == 0 and "in the working folder)" not in r.log, r.log
    assert sorted(p.name for p in root.iterdir()) == ["code", "data", "out"]  # the tempfile stayed in the temp dir


def test_a_missing_file_is_601_after_the_note(shim):
    r = shim[0].run(r'use "C:\Users\alice\proj\data\missing", clear')
    assert r.rc == 601 and "(path C:" in r.log


def test_cd_stays_inside_the_working_folder(shim):
    eng, root = shim
    r = eng.run(r'cd "C:\Users\alice\proj\code"' + "\nuse ../data/d, clear\ndisplay _N")
    assert r.rc == 0 and "\n3\n" in r.log and Path.cwd() == root / "code"
    r = eng.run("cd ..\ncd ..\ncd ..")
    assert r.rc == 0 and Path.cwd() == root  # never above the working folder
    r = eng.run(r'cd "C:\Users\alice\elsewhere"')
    assert r.rc == 0 and "ignored: no such folder" in r.log and Path.cwd() == root
    eng.run("cd code\ncd")
    assert Path.cwd() == root  # bare cd: back to the top


# What must not touch the root's d.dta when the path's own folder is here: (code with {F} for that folder's path)
FOLDER_WINS = {
    "save": "clear\nset obs 1\ngen z = 1\nsave {F}/d, replace",
    "save in a do-file": "do code/save.do",
    "erase": "capture erase {F}/d.dta",
    "export delimited": "use d, clear\nexport delimited using {F}/d.dta, replace",
    "file open": "file open fh using {F}/d.dta, write replace\nfile close fh",
    "copy": 'copy code/sub.do "{F}/d.dta", replace',
    "filefilter": 'filefilter code/sub.do "{F}/d.dta", from(a) to(b) replace',
    "checksum saving": "checksum code/sub.do, saving({F}/d.dta) replace",
    "graph combine saving": "use d, clear\nscatter y x, name(a)\ngraph combine a, saving({F}/d.dta, replace)",
    "graph combine quoted saving": (
        'use d, clear\nscatter y x, name(a)\ngraph combine a, title("saving(x)") saving("{F}/d.dta", replace)'
    ),
    "zipfile saving": "zipfile code/sub.do, saving({F}/d.dta, replace)",
    # filewrite() in a command that otherwise only reads files, or names none
    "filewrite in display": 'display filewrite("{F}/d.dta", "new", 1)',
    "filewrite in local": 'local n = filewrite("{F}/d.dta", "new", 1)',
    "filewrite in global": 'global n = filewrite("{F}/d.dta", "new", 1)',
    "filewrite in an inline expression": 'local n `=filewrite("{F}/d.dta", "new", 1)\'',
    "filewrite in if": 'if filewrite("{F}/d.dta", "new", 1) > 0 {\ndisplay 1\n}',
    "filewrite in while": 'while filewrite("{F}/d.dta", "new", 1) < 0 {\ndisplay 1\n}',
}


@pytest.mark.parametrize("prefix", PREFIXES)
@pytest.mark.parametrize("case", FOLDER_WINS)
def test_a_write_goes_to_the_paths_folder_not_to_a_same_named_file_above_it(shim, case, prefix):
    eng, root = shim
    raw = (root / "data" / "d.dta").read_bytes()
    (root / "d.dta").write_bytes(raw)
    folder = PREFIXES[prefix] + "/out"
    (root / "code" / "save.do").write_text(FOLDER_WINS["save"].replace("{F}", folder))
    r = eng.run(FOLDER_WINS[case].replace("{F}", folder))
    assert r.rc == 0, r.log
    assert case == "erase" or "out/d.dta in the working folder)" in r.log  # capture hides the note
    assert (root / "d.dta").read_bytes() == raw
    assert (root / "out" / "d.dta").exists() == (case != "erase")


@pytest.mark.parametrize("prefix", PREFIXES)
@pytest.mark.parametrize("case", FOLDER_WINS)
def test_a_write_to_a_folder_that_is_not_here_leaves_a_same_named_file_at_the_top(shim, case, prefix):
    eng, root = shim
    raw = (root / "data" / "d.dta").read_bytes()
    (root / "d.dta").write_bytes(raw)
    folder = PREFIXES[prefix] + "/output"
    (root / "code" / "save.do").write_text(FOLDER_WINS["save"].replace("{F}", folder))
    code = FOLDER_WINS[case].replace("{F}", folder).removeprefix("capture ")
    r = eng.run(code)
    assert (root / "d.dta").read_bytes() == raw
    assert r.rc == (601 if case == "erase" else 602), r.log
    assert 'there is no folder "output" here' in r.log


def test_a_refused_write_goes_through_once_its_folder_is_made(shim):
    eng, root = shim
    (root / "d.dta").write_bytes(b"mine")
    save = "clear\nset obs 1\ngen z = 1\nsave {P}/output/d, replace".replace("{P}", PREFIXES["windows"])
    assert eng.run(save).rc == 602
    assert eng.run("mkdir output\n" + save).rc == 0
    assert (root / "output" / "d.dta").exists() and (root / "d.dta").read_bytes() == b"mine"


OUTSIDE = ("../output/d.dta", "D:\\d.dta", "D:/d.dta", "/d.dta")
if os.sep == "/":  # the page is POSIX: on Windows these reach real drives
    OUTSIDE += ("../" * 40 + "d.dta",)


@pytest.mark.parametrize("path", OUTSIDE)
def test_a_write_out_of_the_working_folder_leaves_a_same_named_file_at_the_top(shim, path):
    eng, root = shim
    (root / "d.dta").write_bytes(b"mine")
    r = eng.run(f'clear\nset obs 1\ngen z = 1\nsave "{path}", replace')
    assert r.rc == 602 and 'no folder ""' not in r.log, r.log
    assert eng.run(f'erase "{path}"').rc == 601
    assert (root / "d.dta").read_bytes() == b"mine"


def test_more_writes_that_leave_the_files_at_the_top(shim):
    eng, root = shim
    (root / "d.dta").write_bytes(b"mine")
    (root / "t.txt").write_bytes("é".encode("latin-1"))
    if os.sep == "/":
        for drive in ("C:\\", "C:/", "C:"):
            assert eng.run(f'copy data/d.dta "{drive}", replace').rc == 602, drive
        r = eng.run(f'use data/d, clear\nsave "C:{root}/d.dta", replace')
        assert r.rc == 602, "not this root, a drive's folder"
    assert eng.run('unicode encoding set latin1\nunicode translate "C:\\proj\\output\\*.txt"').rc == 602
    assert (root / "d.dta").read_bytes() == b"mine" and (root / "t.txt").read_bytes() == "é".encode("latin-1")


def test_a_run_may_write_again_and_erase_the_file_it_made_at_the_top_itself(shim):
    eng, root = shim
    save = 'use data/d, clear\nforvalues i = 1/2 {\nsave "C:\\proj\\output\\all", replace\n}'
    log = 'log using "C:\\proj\\output\\l.log", text replace\nlog close\nlog using "C:\\proj\\output\\l.log", append\nlog close'
    r = eng.run(f'{save}\n{log}\nerase "C:\\proj\\output\\all.dta"')
    assert r.rc == 0 and not (root / "all.dta").exists() and (root / "l.log").exists(), r.log
    pathshim.start_run()
    assert eng.run(log).rc == 602


def test_the_advice_is_relative_to_the_current_folder(shim):
    eng, root = shim
    (root / "d.dta").write_bytes(b"mine")
    r = eng.run('cd data\nuse d, clear\nsave "C:\\proj\\output\\d.dta", replace')
    assert r.rc == 602 and "by its path here: ../d.dta" in r.log, r.log


def test_zipfile_saving_a_name_without_zip_goes_to_its_own_folder(shim):
    eng, root = shim
    for name in ("data.zip", "z.zip"):
        (root / name).write_bytes(b"mine")
    assert eng.run('zipfile data, saving("C:\\proj\\out\\data", replace)').rc == 0
    assert (root / "out" / "data.zip").exists()
    assert eng.run('zipfile data, saving("C:\\proj\\output\\z", replace)').rc == 602
    assert (root / "data.zip").read_bytes() == b"mine" and (root / "z.zip").read_bytes() == b"mine"


def test_zipfile_and_unicode_analyze_only_read_what_they_name(shim):
    eng, root = shim
    (root / "d.dta").write_bytes((root / "data" / "d.dta").read_bytes())
    assert eng.run('zipfile "C:\\proj\\output\\d.dta", saving(d.zip)').rc == 0
    r = eng.run('unicode analyze "C:\\proj\\output\\d.dta"')
    assert "there is no folder" not in r.log, r.log


def test_a_read_still_finds_a_file_uploaded_without_its_folder(shim):
    eng, root = shim
    (root / "d.dta").write_bytes((root / "data" / "d.dta").read_bytes())
    (root / "raw").mkdir()
    eng.run("use d, clear\nscatter y x\ngraph save g")
    for code, found in (
        ("use {F}/d, clear", "d.dta"),
        ("append using {F}/d", "d.dta"),
        ("describe using {F}/d", "d.dta"),
        ("confirm file {F}/d.dta", "d.dta"),
        ("file open fh using {F}/d.dta, read binary\nfile close fh", "d.dta"),
        ('copy "{F}/d.dta" copied.dta', "d.dta"),
        ('filefilter "{F}/d.dta" filtered.dta, from(a) to(b)', "d.dta"),
        ('zipfile "{F}/d.dta", saving(z)', "d.dta"),
        ('unzipfile "{F}/z.zip", replace', "z.zip"),
        ("graph comb {F}/g.gph, saving(c)", "g.gph"),
        ("graph combine {F}/g.gph, saving({F}/g_all)", "g.gph"),
        ('local f : dir "{F}/raw" files "*"', "raw"),
        ("hexdump {F}/d.dta", "d.dta"),
        ('display fileexists("{F}/d.dta")', "d.dta"),
        ('scalar s = strlen(fileread("{F}/d.dta"))', "d.dta"),
    ):
        r = eng.run(code.replace("{F}", PREFIXES["windows"] + "/out"))
        assert r.rc == 0 and f"is {found} in the working folder)" in r.log, r.log


def test_confirm_new_file_asks_about_the_file_a_write_would_make(shim):
    eng, root = shim
    (root / "d.dta").write_bytes(b"")
    r = eng.run("confirm new file {F}/d.dta".replace("{F}", PREFIXES["windows"] + "/out"))
    assert r.rc == 0 and "is out/d.dta in the working folder)" in r.log, r.log


def test_uninstall_restores_real_paths(shim):
    eng, _ = shim
    pathshim.uninstall()
    r = eng.run(r'use "C:\Users\alice\proj\data\d", clear')
    assert r.rc == 601 and "in the working folder)" not in r.log
    assert eng.run('cd "C:\\nowhere"').rc == 170


# Every `expanduser` in the engine, per file: each one in a file that also calls user_path is hooked (PATCH-3), the
# rest are not user files (adopath, hints, plugins) or are cd, which pathshim replaces. A re-vendor that adds, moves or
# removes one changes this table: check the new site, hook it in the patch if it opens a user file, then update.
EXPANDUSER = {
    "commands/adocmd.py": 1,
    "commands/datacmds.py": 1,
    "commands/datasets.py": 1,
    "commands/datautil.py": 1,
    "commands/delimited.py": 1,
    "commands/excel.py": 1,
    "commands/filecmd.py": 1,
    "commands/files.py": 3,
    "commands/graphcmd.py": 1,
    "commands/helpcmd.py": 1,
    "commands/infile.py": 1,
    "commands/inspect.py": 1,
    "commands/logcmd.py": 2,
    "commands/macro.py": 1,
    "commands/program.py": 1,
    "commands/putexcel.py": 1,
    "commands/statpkg.py": 1,
    "commands/statsby.py": 1,
    "commands/system.py": 1,
    "core/hints/files.py": 1,
    "graphics/store.py": 1,
    "lang/adopath.py": 1,
    "lang/programs.py": 1,
}


def test_the_engine_has_no_new_path_sites():
    vendor = Path(__file__).parent.parent / "src" / "dofile" / "_vendor" / "opendta"
    found = {
        f.relative_to(vendor).as_posix(): f.read_text(encoding="utf-8").count("expanduser")
        for f in sorted(vendor.rglob("*.py"))
    }
    assert {k: n for k, n in found.items() if n} == EXPANDUSER


def test_a_windows_tempfile_path_is_inside_the_temp_folder_whatever_its_case_and_separators():
    """The engine's tempfile is C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\opendta-<pid>\\S__000000.dta and Windows realpath gives
    backslashes: the folder test compares "/"-separated, case-folded keys."""
    import ntpath

    tmp = pathshim._key(r"C:\Users\runneradmin\AppData\Local\Temp", ntpath)
    tempfile_path = pathshim._key(r"c:\users\RunnerAdmin\AppData\Local\Temp\opendta-5080\S__000000.dta", ntpath)
    elsewhere = pathshim._key(r"C:\Users\runneradmin\AppData\Local\Temporary\x.dta", ntpath)
    assert pathshim._inside(tempfile_path, tmp) and not pathshim._inside(elsewhere, tmp)
    assert (
        pathshim._key("/tmp/A\\b", posixpath) == "/tmp/A\\b"
    )  # POSIX: a backslash is a name character, nothing is folded


def test_the_note_is_in_every_run_that_maps_a_path(shim):
    eng, _ = shim
    for _ in range(2):  # running the same do-file again is the usual case in the editor
        assert "in the working folder)" in eng.run(r'use "C:\Users\alice\proj\data\d", clear').log
