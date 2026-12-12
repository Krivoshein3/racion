"""Portable SQLite snapshots. Restore only to a new path."""
import os
import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path


def snapshot(source,target):
    src,dest=Path(source),Path(target)
    if not src.is_file():
        raise FileNotFoundError(src)
    dest.parent.mkdir(parents=True,exist_ok=True)
    os.close(os.open(dest,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600))
    with closing(sqlite3.connect(src)) as db,closing(sqlite3.connect(dest)) as out:
        db.backup(out)
        if out.execute("PRAGMA integrity_check").fetchone()[0]!="ok":
            raise ValueError("Повреждённая копия")
        with out:
            out.execute("DELETE FROM sessions")


def daily(database):
    folder=Path(database).parent/"backups"
    path=folder/f"diary-{date.today()}.db"
    if not path.exists():
        snapshot(database,path)


if __name__=="__main__":
    import sys
    snapshot(*sys.argv[1:])
