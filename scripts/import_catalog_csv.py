"""Import the USDA SR Legacy subset from the CC0 normalized CSV mirror.

Original: USDA FoodData Central, SR Legacy April 2018.
Mirror: PRIYAN-A-1/FOOD-NUTRITION-DATASET-, food_nutrition_dataset/data/foods.csv.
Nutrient values are copied unchanged; missing values are rejected.
"""
import argparse
import csv
import hashlib
import json
import math
import re
from pathlib import Path

KEYWORDS = {
    'chicken': 'курица куриная куриный', 'turkey': 'индейка индейки', 'beef': 'говядина говяжий',
    'pork': 'свинина свиной', 'lamb': 'баранина', 'veal': 'телятина', 'duck': 'утка',
    'breast': 'грудка грудки', 'thigh': 'бедро бёдра', 'wing': 'крыло крылья', 'liver': 'печень',
    'fish': 'рыба', 'salmon': 'лосось сёмга', 'tuna': 'тунец', 'cod': 'треска', 'trout': 'форель',
    'sardine': 'сардины', 'sardines': 'сардины', 'herring': 'сельдь', 'mackerel': 'скумбрия',
    'shrimp': 'креветки', 'squid': 'кальмар', 'crab': 'краб', 'rice': 'рис рисовый',
    'buckwheat': 'гречка гречневая', 'oats': 'овёс овсянка', 'oatmeal': 'овсянка овсяная каша',
    'millet': 'пшено', 'quinoa': 'киноа', 'barley': 'перловка ячмень', 'pasta': 'макароны паста',
    'spaghetti': 'спагетти макароны', 'noodles': 'лапша', 'wheat': 'пшеница пшеничная',
    'bread': 'хлеб', 'flour': 'мука', 'rye': 'рожь ржаной', 'bran': 'отруби',
    'cheese': 'сыр', 'cottage': 'творог зернёный', 'yogurt': 'йогурт', 'milk': 'молоко',
    'cream': 'сливки', 'sour': 'кислый', 'butter': 'масло сливочное', 'egg': 'яйцо яйца', 'eggs': 'яйца',
    'oil': 'масло растительное', 'olive': 'оливковое', 'sunflower': 'подсолнечник подсолнечное семечки',
    'apple': 'яблоко яблочный', 'apples': 'яблоки яблоко', 'banana': 'банан', 'bananas': 'банан бананы',
    'orange': 'апельсин апельсиновый', 'oranges': 'апельсин апельсины', 'pear': 'груша', 'pears': 'груша груши',
    'strawberries': 'клубника', 'raspberries': 'малина', 'blueberries': 'черника голубика',
    'grapes': 'виноград', 'peaches': 'персик персики', 'apricots': 'абрикос абрикосы',
    'plums': 'слива сливы', 'cherries': 'вишня черешня', 'pineapple': 'ананас', 'kiwi': 'киви',
    'kiwifruit': 'киви', 'watermelon': 'арбуз', 'melon': 'дыня', 'mango': 'манго', 'avocados': 'авокадо',
    'lemon': 'лимон', 'lemons': 'лимон', 'potatoes': 'картофель картошка', 'potato': 'картофель',
    'tomatoes': 'помидор томат', 'tomato': 'томат помидор', 'cucumber': 'огурец', 'carrots': 'морковь',
    'broccoli': 'брокколи', 'cabbage': 'капуста', 'cauliflower': 'цветная капуста', 'onions': 'лук',
    'garlic': 'чеснок', 'spinach': 'шпинат', 'lettuce': 'салат листовой', 'peppers': 'перец',
    'beets': 'свёкла', 'pumpkin': 'тыква', 'squash': 'кабачок тыква', 'zucchini': 'кабачок цукини',
    'eggplant': 'баклажан', 'mushrooms': 'грибы шампиньоны', 'corn': 'кукуруза',
    'beans': 'фасоль бобы', 'peas': 'горох', 'lentils': 'чечевица', 'chickpeas': 'нут',
    'peanuts': 'арахис', 'walnuts': 'грецкий орех', 'almonds': 'миндаль', 'cashews': 'кешью',
    'hazelnuts': 'фундук', 'pistachio': 'фисташки', 'pistachios': 'фисташки', 'nuts': 'орехи',
    'seeds': 'семена семечки', 'flaxseed': 'лён льняные', 'sesame': 'кунжут',
    'coffee': 'кофе', 'tea': 'чай', 'juice': 'сок', 'water': 'вода', 'honey': 'мёд',
    'sugars': 'сахар', 'sugar': 'сахар', 'chocolate': 'шоколад', 'cocoa': 'какао',
    'sausage': 'колбаса сосиски', 'sausages': 'колбаса сосиски', 'frankfurter': 'сосиска',
    'pizza': 'пицца', 'soup': 'суп', 'soups': 'суп', 'sauce': 'соус', 'cookies': 'печенье',
    'crackers': 'крекер', 'cake': 'торт кекс', 'pancakes': 'блины панкейки', 'waffles': 'вафли',
    'raw': 'сырой сырая сырые свежий свежая', 'dry': 'сухой сухая сухие', 'uncooked': 'сухой сырой',
    'cooked': 'готовый приготовленный', 'boiled': 'варёный отварной', 'roasted': 'запечённый',
    'fried': 'жареный', 'stewed': 'тушёный', 'canned': 'консервированный', 'frozen': 'замороженный',
    'smoked': 'копчёный', 'salted': 'солёный', 'white': 'белый белая', 'brown': 'бурый коричневый',
}
FIELDS = {'energy_kcal_100g': 'calories', 'protein_g_100g': 'protein', 'fat_g_100g': 'fat', 'carbohydrate_g_100g': 'carbs'}


def convert_csv(path, aliases):
    result = []
    seen = set()
    with Path(path).open(encoding='utf-8-sig', newline='') as stream:
        for row in csv.DictReader(stream):
            if row['source_type'] != 'SR Legacy' or row['basis_unit'] != 'g' or float(row['basis_amount']) != 100:
                continue
            if any(not row[key] for key in FIELDS):
                continue
            values = {key: float(row[source]) for source, key in FIELDS.items()}
            if not all(math.isfinite(v) and v >= 0 for v in values.values()):
                raise ValueError(f"Invalid nutrient value: {row['fdc_id']}")
            source_id = 'usda-' + row['fdc_id']
            if source_id in seen:
                raise ValueError(f'Duplicate source ID: {source_id}')
            seen.add(source_id)
            original = row['name']
            words = re.findall(r'[a-z]+', original.lower())
            search_words = ' '.join(KEYWORDS[w] for w in dict.fromkeys(words) if w in KEYWORDS)
            translated = aliases.get(row['fdc_id'])
            result.append(dict(values, name=translated or original,
                aliases=original + ' ' + search_words,
                source='USDA SR Legacy · русское название' if translated else 'USDA SR Legacy',
                source_id=source_id))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv', type=Path)
    parser.add_argument('--output', type=Path, default=Path('data/products.json'))
    parser.add_argument('--aliases', type=Path, default=Path('data/usda_aliases.json'))
    args = parser.parse_args()
    aliases = json.loads(args.aliases.read_text(encoding='utf-8'))
    rows = convert_csv(args.csv, aliases)
    legacy = json.loads(args.output.read_text(encoding='utf-8')) if args.output.exists() else []
    legacy = [p for p in legacy if not p.get('source_id', '').startswith('usda-')]
    args.output.write_text(json.dumps(legacy + rows, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    receipt = {'source': 'USDA FoodData Central SR Legacy, April 2018', 'imported': len(rows),
        'translated': sum(p['source'].endswith('русское название') for p in rows),
        'source_url': 'https://fdc.nal.usda.gov/download-datasets/',
        'mirror': 'https://github.com/PRIYAN-A-1/FOOD-NUTRITION-DATASET-/blob/main/food_nutrition_dataset/data/foods.csv',
        'mirror_git_blob_sha': '1c54a7eb87ae4f5e9b296bac6820615326eed02d',
        'import_csv_sha256': hashlib.sha256(args.csv.read_bytes()).hexdigest(), 'license': 'CC0-1.0 / public domain'}
    args.output.with_suffix('.source.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(receipt, ensure_ascii=False))


if __name__ == '__main__':
    main()
