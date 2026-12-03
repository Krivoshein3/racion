"""After registration, import old data into a chosen EMPTY account (local access required)."""
import argparse
import json
import os
import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.database import initialize
from backend.legacy import claim_legacy

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('username')
    args = parser.parse_args()
    path = os.environ.get('DATABASE_PATH', str(ROOT / 'tmp/nutrition.db'))
    initialize(path, ROOT / 'data/products.json')
    try:
        print(json.dumps(claim_legacy(path, args.username), ensure_ascii=False))
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
