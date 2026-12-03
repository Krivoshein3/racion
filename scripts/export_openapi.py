import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.main import app
target = Path(__file__).resolve().parents[1] / "docs" / "openapi.json"
schema = app.openapi()
schema["servers"] = [{"url": "http://localhost:8000", "description": "Локальный Docker-контейнер"}]
target.write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"Exported {len(schema['paths'])} API paths to {target}")
