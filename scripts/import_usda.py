"""Convert the official SR Legacy CSV archive to an offline catalogue."""
import argparse
import csv
import hashlib
import io
import json
import math
import zipfile
from datetime import datetime, timezone
from pathlib import Path
NUTRIENTS = {"1008": "calories", "1003": "protein", "1004": "fat", "1005": "carbs"}


def convert(archive, aliases=None):
    aliases = aliases or {}
    with zipfile.ZipFile(archive) as source:
        def table(name):
            matches = [p for p in source.namelist() if Path(p).name == name]
            if len(matches) != 1:
                raise ValueError(f"Expected exactly one {name}; found {len(matches)}")
            with source.open(matches[0]) as stream:
                yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))
        foods = {r["fdc_id"]: {"name": r["description"], "source": "USDA SR Legacy", "source_id": "usda-" + r["fdc_id"]} for r in table("food.csv")}
        for row in table("food_nutrient.csv"):
            key = NUTRIENTS.get(row["nutrient_id"])
            if row["fdc_id"] in foods and key and row["amount"]:
                value = float(row["amount"])
                if math.isfinite(value) and value >= 0:
                    foods[row["fdc_id"]][key] = value
    result = []
    for food_id, food in foods.items():
        if not all(key in food for key in NUTRIENTS.values()):
            continue
        if food_id in aliases:
            food["aliases"] = food["name"]
            food["name"] = aliases[food_id]
            food["source"] = "USDA SR Legacy · русское название"
        result.append(food)
    if not result:
        raise ValueError("No complete Kcal/protein/fat/carbohydrate records in archive")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--aliases", type=Path)
    parser.add_argument("--output", type=Path, default=Path("data/products.json"))
    args = parser.parse_args()
    aliases = json.loads(args.aliases.read_text(encoding="utf-8")) if args.aliases else {}
    products = convert(args.archive, aliases)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(products, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    receipt = {"source": "USDA FoodData Central SR Legacy, April 2018", "count": len(products), "archive_sha256": hashlib.sha256(args.archive.read_bytes()).hexdigest(), "converted_at": datetime.now(timezone.utc).isoformat(), "download": "https://fdc.nal.usda.gov/download-datasets/"}
    args.output.with_suffix(".source.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(f"Imported {len(products)} products into {args.output}. English names remain unless aliases are provided.")


if __name__ == "__main__":
    main()
