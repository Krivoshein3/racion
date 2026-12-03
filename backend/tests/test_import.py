import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from scripts.import_usda import convert


class ImportTests(unittest.TestCase):
    def test_import_maps_nutrients_and_excludes_missing_values(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "usda.zip"
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr("dataset/food.csv", 'fdc_id,description\n1,"Rice, cooked"\n2,Unknown\n')
                archive.writestr("dataset/food_nutrient.csv", 'fdc_id,nutrient_id,amount\n1,1008,130\n1,1003,2.7\n1,1004,0.3\n1,1005,28.2\n2,1008,20\n')
            result = convert(path, {"1": "Рис варёный"})
            self.assertEqual(len(result), 1)
            self.assertEqual(result[0]["calories"], 130)
            self.assertEqual(result[0]["carbs"], 28.2)
            self.assertEqual(result[0]["name"], "Рис варёный")
            self.assertEqual(result[0]["aliases"], "Rice, cooked")

    def test_incomplete_archive_is_rejected(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("food.csv", "fdc_id,description\n")
        stream.seek(0)
        with self.assertRaises(ValueError):
            convert(stream)
