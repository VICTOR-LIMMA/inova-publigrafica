"""Cria uma cópia consistente do banco SQLite da Publigraf."""

from __future__ import annotations

import sqlite3
import sys
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "publigraf.db"
BACKUP_DIR = ROOT / "backups"


def next_destination() -> Path:
    timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    candidate = BACKUP_DIR / f"publigraf-{timestamp}.db"
    suffix = 1
    while candidate.exists():
        candidate = BACKUP_DIR / f"publigraf-{timestamp}-{suffix}.db"
        suffix += 1
    return candidate


def main() -> int:
    if not SOURCE.is_file():
        print(f"Erro: banco não encontrado em {SOURCE}", file=sys.stderr)
        return 1

    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    destination = next_destination()

    try:
        with sqlite3.connect(SOURCE) as origin, sqlite3.connect(destination) as target:
            origin.backup(target)
    except sqlite3.Error as error:
        print(f"Erro ao criar backup: {error}", file=sys.stderr)
        return 1
    except OSError as error:
        print(f"Erro de arquivo ao criar backup: {error}", file=sys.stderr)
        return 1

    print(f"Backup criado com sucesso: {destination}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
