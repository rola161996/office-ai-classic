from __future__ import annotations

import os
import sqlite3
import stat
import tempfile
import zipfile
from pathlib import Path


def create_backup_archive(db_path: Path, workspace_dir: Path, target: Path) -> None:
    """Write a consistent, private backup without stored provider API keys."""
    db_path = Path(db_path)
    workspace_dir = Path(workspace_dir)
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    target.parent.chmod(0o700)

    fd, snapshot_name = tempfile.mkstemp(prefix=".zavro-snapshot-", suffix=".db", dir=target.parent)
    os.fchmod(fd, stat.S_IRUSR | stat.S_IWUSR)
    os.close(fd)
    snapshot = Path(snapshot_name)
    created_target = False
    try:
        if db_path.exists():
            with sqlite3.connect(f"file:{db_path}?mode=ro", uri=True) as source, sqlite3.connect(snapshot) as dest:
                source.backup(dest)
                dest.commit()
                # Snapshot mewarisi mode WAL; paksa DELETE agar perubahan (redaksi API key)
                # benar-benar masuk ke file utama yang di-zip, bukan tertinggal di -wal.
                dest.execute("PRAGMA journal_mode=DELETE")
                tables = {
                    row[0]
                    for row in dest.execute("SELECT name FROM sqlite_master WHERE type='table'")
                }
                if "providers" in tables:
                    columns = {row[1] for row in dest.execute("PRAGMA table_info(providers)")}
                    if "api_key" in columns:
                        dest.execute("UPDATE providers SET api_key=NULL")
                dest.commit()

        target_fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(target_fd)
        created_target = True
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            if db_path.exists():
                archive.write(snapshot, arcname="zavro.db")
            archive.writestr(
                "RESTORE.txt",
                "Backup ini berisi database dan workspace.\n"
                "API key provider di database dihapus; masukkan kembali setelah restore.\n"
                "secret.key dan initial_admin.txt tidak disertakan.\n"
                "Simpan arsip di lokasi privat dan terenkripsi untuk pemindahan off-host.\n",
            )
            if workspace_dir.exists():
                root = workspace_dir.resolve()
                for file in workspace_dir.rglob("*"):
                    resolved = file.resolve()
                    if file.is_file() and root in resolved.parents:
                        archive.write(file, arcname=str(Path("workspace") / file.relative_to(workspace_dir)))
        target.chmod(0o600)
    except Exception:
        if created_target:
            target.unlink(missing_ok=True)
        raise
    finally:
        snapshot.unlink(missing_ok=True)
