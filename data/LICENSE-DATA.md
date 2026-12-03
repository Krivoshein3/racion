# Food catalogue provenance

USDA FoodData Central, Agricultural Research Service, United States Department of Agriculture.
SR Legacy release: April 2018. Original data are public domain.

- Official source: https://fdc.nal.usda.gov/download-datasets/
- Terms: https://fdc.nal.usda.gov/api-guide/
- Acquisition mirror: https://github.com/PRIYAN-A-1/FOOD-NUTRITION-DATASET-/blob/main/food_nutrition_dataset/data/foods.csv
- Mirror maintainer: Priyan A; normalized dataset distributed under CC0-1.0.
- Mirror Git blob: `1c54a7eb87ae4f5e9b296bac6820615326eed02d`.

The imported subset contains all 7,793 SR Legacy records with energy, protein, fat and carbohydrate values on a 100 g edible portion basis. Values are retained unchanged. Source FDC IDs are retained as `usda-<fdc_id>`. No endorsement by USDA is implied.

Russian names for 99 common records and Russian search keywords are local additions. Original descriptions remain in search aliases. Records without an exact translated label retain the original English name. The 42 older demonstration records remain explicitly marked to preserve compatibility with existing journals; they are not described as USDA records.

`products.source.json` records acquisition metadata and SHA-256 of the transferred CSV subset. Conversion is implemented in `scripts/import_catalog_csv.py`. Search keywords are aids, not substitutes for reading the full preparation, species and fat-content description.
