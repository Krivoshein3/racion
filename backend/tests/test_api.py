from contextlib import closing
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from fastapi.testclient import TestClient
from backend.main import create_app
from backend.auth import hash_password, new_session
from backend.database import connect
from backend.legacy import claim_legacy

PROFILE = {"name": "Тест", "age": 30, "sex": "male", "height": 180, "weight": 80, "activity": "sedentary", "goal": "maintain"}
TEST_PASSWORD_HASH = hash_password('fixture-password-123')


def authorize(client, path, username='fixture'):
    with connect(path) as db:
        cursor = db.execute('INSERT INTO users(username,username_key,password_hash,created_at) VALUES(?,?,?,1)', (username, username, TEST_PASSWORD_HASH))
        token, _ = new_session(db, cursor.lastrowid)
    client.headers['Authorization'] = 'Bearer ' + token
    return token


class DiaryTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = Path(self.directory.name) / "test.db"
        self.seed = Path(self.directory.name) / "seed.json"
        self.seed.write_text(json.dumps([{"name": "Тестовый творог", "calories": 120, "protein": 17, "fat": 5, "carbs": 2, "source": "Test", "source_id": "test-1"}]), encoding="utf-8")
        self.client = TestClient(create_app(self.path, self.seed))
        self.client.__enter__()
        authorize(self.client, self.path)

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.directory.cleanup()

    def profile(self, **changes):
        result = self.client.put("/api/profile", json=PROFILE | changes)
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def food(self, **changes):
        return self.client.post("/api/entries", json={"date": "2026-12-01", "meal": "breakfast", "product_id": 1, "grams": 150} | changes)

    def activity(self, **changes):
        return self.client.post("/api/activities", json={"date": "2026-12-01", "kind": "walk", "name": "Прогулка", "minutes": 45, "calories": 200} | changes)

    def day(self, value="2026-12-01"):
        return self.client.get("/api/days/" + value).json()

    def close_day(self, value="2026-12-01"):
        return self.client.put(f"/api/days/{value}/status", json={"complete": True})

    def stats(self):
        return self.client.get("/api/statistics?month=2026-12").json()

    def test_metrics_and_complete_day(self):
        self.profile()
        c=self.client
        url='/api/notes/2026-12-01'
        c.put(url,json={'sleep':0,'stress':1,'quality':5,'energy':6,'hunger':9})
        self.assertEqual(c.get(url).json()['sleep'],0)
        for k,v in [('sleep',25),('stress',0),('energy',11),('quality',-1),('hunger',3.3)]:
            self.assertEqual(c.put(url,json={k:v}).status_code,422)
        self.food(meal='snack')
        self.food(meal='dinner')
        self.close_day()
        result=c.get('/api/trends?start=2026-12-01&end=2026-12-01').json()
        self.assertEqual(result['days'][0]['snacks'],1)
        self.assertEqual(result['days'][0]['dinner'],180)
        self.assertEqual(result['notes']['2026-12-01']['hunger'],9)
        self.assertNotIn('text',result['notes']['2026-12-01'])

    def test_meal_templates_undo_portions_and_order(self):
        self.profile()
        c=self.client
        id1=self.food().json()['id']
        c.post('/api/products',json=dict(name='Каша',protein=2,fat=0,carbs=13,calories=60))
        c.put('/api/portions/1',json={'unit':'стакан','grams':210})
        self.assertEqual(c.get('/api/products?meal=breakfast').json()['items'][0]['unit_grams'],210)
        self.assertEqual(c.get('/api/products?meal=dinner').json()['items'][0]['name'],'Каша')
        tid=c.post('/api/templates',json=dict(day='2026-12-01',name='Утро',meal='breakfast')).json()['id']
        key=c.post(f'/api/entries/{id1}/remove').json()['undo']
        self.assertEqual(len(self.day()['entries']),0)
        auth=c.headers['Authorization']
        authorize(c,self.path,'second')
        self.assertEqual(c.get('/api/templates').json(),[])
        apply=f'/api/templates/{tid}?day=2026-12-03&meal=lunch'
        self.assertEqual(c.post(apply).status_code,404)
        self.assertEqual(c.post(f'/api/undo/{key}').status_code,404)
        self.assertIsNone(c.get('/api/products').json()['items'][0]['unit_grams'])
        c.headers['Authorization']=auth
        self.assertEqual(c.post(f'/api/undo/{key}').status_code,200)
        self.assertEqual(c.post(f'/api/undo/{key}').status_code,404)
        self.assertEqual(c.post(apply).json()['count'],1)
        self.assertEqual(self.day('2026-12-03')['totals']['calories'],180)
        c.delete(f'/api/templates/{tid}')
        self.assertEqual(c.get('/api/templates').json(),[])

    def test_profile_photo(self):
        import base64
        from io import BytesIO
        from PIL import Image
        buf = BytesIO()
        Image.new("RGB", (256, 256), "teal").save(buf, "JPEG")
        avatar = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
        self.profile(avatar=avatar)
        c = self.client
        self.assertEqual(c.get("/api/profile").json()["avatar"], avatar)
        for bad in ["https://example.com/a.jpg", "data:image/jpeg;base64,AAAA", "x"*160001]:
            self.assertEqual(c.put("/api/profile", json=PROFILE | {"avatar":bad}).status_code,422)
        auth = c.headers["Authorization"]
        authorize(c,self.path,"second_photo")
        self.assertEqual(self.profile()["avatar"],"")
        c.headers["Authorization"] = auth
        self.assertEqual(self.profile(avatar="")["avatar"],"")

    def test_export_and_avatar(self):
        import base64
        import io
        import zipfile
        self.assertEqual(self.profile(avatar="🍒")["avatar"],"🍒")
        self.food()
        url="/api/excel?start=2026-12-01&end=2026-12-31"
        res=self.client.get(url).json()
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(res["base64"]))) as export:
            xml=export.read("xl/sheet.xml")
            self.assertIn(b"2026-12-01",xml)
            self.assertIn(b"<v>180",xml)
        self.assertEqual(self.client.get("/api/excel?start=2023-01-01&end=2026-12-31").status_code,422)

    def test_catalog_snapshots(self):
        from backend.database import initialize
        from backend.dishes import dishes
        recipes=list(dishes())
        self.assertEqual(len({p["source_id"] for p in recipes}),len(recipes))
        self.assertGreaterEqual(len(recipes),361)
        self.profile()
        seed=self.path.parent/"products.json"
        seed.write_text("[]",encoding="utf-8")
        initialize(self.path,seed)
        result=self.client.get("/api/products",params={"q":"борщ","shelf":"dish"}).json()
        self.assertGreaterEqual(result["total"],12)
        pid=result["items"][0]["id"]
        self.food(product_id=pid,grams=250)
        before=self.day()["entries"]
        with connect(self.path) as db:
            db.execute("UPDATE products SET calories=0 WHERE id=?",(pid,))
        initialize(self.path,seed)
        self.assertEqual(before,self.day()["entries"])
        with connect(self.path) as db:
            self.assertGreater(db.execute("SELECT calories FROM products WHERE id=?",(pid,)).fetchone()[0],0)

    def test_notes_are_private_and_independent_of_food(self):
        self.profile()
        c = self.client
        url = '/api/notes/2026-12-01'
        trends = '/api/trends?start=2026-12-01&end=2026-12-31'
        note = dict(text="Сегодня всё хорошо 🌿", tags=["well", "happy"])
        self.assertEqual(c.put(url,json=note).json(),note)
        self.assertEqual(c.get(trends).json()["days"],[])
        self.assertEqual(c.get(trends).json()["noted"],["2026-12-01"])
        self.assertNotIn(note['text'],c.get(trends).text)
        self.food()
        self.close_day()
        self.assertEqual(c.put(url,json={"tags":["sad","sad"]}).json()["tags"],["sad"])
        self.assertTrue(self.day()["complete"])
        self.assertEqual(c.put(url,json={"tags":["bad"]}).status_code,422)
        self.assertEqual(c.put(url,json={"text":"а"*4001}).status_code,422)
        self.assertEqual(c.put(url,json=note).json(),note)
        self.assertEqual(c.get('/api/notes/2026-12-02').json()["text"],"")
        auth=c.headers["Authorization"]
        authorize(c,self.path,"another")
        self.assertEqual(c.get(url).json(),{"text":"","tags":[]})
        self.assertEqual(c.get(trends).json()["noted"],[])
        c.put(url,json={})
        c.headers["Authorization"]=auth
        self.assertEqual(c.get(url).json(),note)
        c.put(url,json={})
        self.assertEqual(c.get(trends).json()["noted"],[])

    def test_sport_estimate(self):
        self.profile()
        res=self.activity(kind='workout',calculation='sport',name='Бег трусцой',minutes=30,calories=None)
        self.assertEqual(res.json()['calories'],260)
        self.assertEqual(self.activity(kind='workout',calculation='sport',name='Бег трусцой').status_code,422)

    def test_personal_tools(self):
        self.profile()
        c=self.client
        self.food()
        self.assertEqual(c.post('/api/copy/2026-12-02?origin=2026-12-01&meal=breakfast').json()['count'],1)
        c.put('/api/weight/2026-12-02?kg=82&goal=75')
        r=c.get('/api/trends?start=2026-12-01&end=2026-12-02').json()
        self.assertEqual([x['food'] for x in r['days']],[180,180])
        self.assertEqual(r['weights'][0]['kg'],82)
        self.assertEqual(r['goal'],75)
        body=dict(name='Сырники',output=200,items=[dict(pid=1,grams=250)])
        p=c.post('/api/recipes',json=body).json()
        self.assertEqual(p['calories'],150)
        pid=p['id']
        c.put(f'/api/favorites/{pid}?enabled=true')
        c.put(f'/api/barcodes/{pid}?code=12345678')
        self.assertEqual(c.get('/api/products?q=12345678&shelf=favorite').json()['total'],1)
        authorize(c,self.path,'second')
        self.assertEqual(c.get('/api/products?shelf=favorite').json()['total'],0)
        self.assertEqual(c.put(f'/api/favorites/{pid}?enabled=true').status_code,404)
        self.assertEqual(c.get('/api/trends?start=2026-12-01&end=2026-12-02').json()['days'],[])
        self.assertEqual(c.get('/api/monitor').status_code,403)
        body['items'][0]['pid']=pid
        self.assertEqual(c.post('/api/recipes',json=body).status_code,404)

    def test_profile_formula_and_requirement(self):
        self.assertEqual(self.client.get("/api/profile").status_code, 409)
        p = self.profile()
        self.assertEqual((p["resting"], p["maintenance"], p["target"]), (1780, 2136, 2136))
        self.assertEqual(self.profile(sex="female")["resting"], 1614)

    def test_goals_and_override(self):
        self.assertEqual(self.profile(goal="gain")["target"], round(2136 * 1.1))
        self.assertEqual(self.profile(goal="lose")["target"], round(2136 * .85))
        self.assertEqual(self.profile(target_override=2300)["target"], 2300)

    def test_invalid_profiles(self):
        for change in [{"age": 17}, {"height": 0}, {"weight": -1}, {"activity": "bad"}, {"target_override": 500}]:
            self.assertEqual(self.client.put("/api/profile", json=PROFILE | change).status_code, 422)

    def test_portion_and_day_totals(self):
        self.profile()
        result = self.food()
        self.assertEqual(result.status_code, 201)
        self.assertEqual(self.day()["totals"], {"calories": 180, "protein": 25.5, "fat": 7.5, "carbs": 3})

    def test_custom_product_and_quick_entry(self):
        self.profile()
        p = self.client.post("/api/products", json={"name": " Домашний суп ", "calories": 60, "protein": 2, "fat": 3, "carbs": 6})
        self.assertEqual(p.status_code, 201)
        self.assertEqual(p.json()["name"], "Домашний суп")
        response = self.client.post("/api/entries", json={"date": "2026-12-01", "meal": "lunch", "name": "Суп", "calories": 180, "protein": 6, "fat": 9, "carbs": 18})
        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.json()["product_id"])

    def test_invalid_entry_and_atomicity(self):
        self.profile()
        for change in [{"grams": 0}, {"meal": "bad"}, {"date": "bad"}, {"calories": 10}]:
            self.assertEqual(self.food(**change).status_code, 422)
        self.assertEqual(self.food(product_id=999).status_code, 404)
        self.assertEqual(self.stats()["days"], [])

    def test_missing_and_incomplete_days_do_not_count(self):
        self.profile()
        self.food()
        self.assertIsNone(self.stats()["balance"])
        self.close_day()
        self.food(date="2026-12-02")
        stats = self.stats()
        self.assertEqual(stats["complete_days"], 1)
        self.assertEqual(stats["balance"], 1956)
        self.assertEqual(stats["average"]["calories"], 180)

    def test_profile_update_preserves_day_snapshot(self):
        self.profile()
        self.food()
        self.profile(weight=100, goal="gain")
        self.assertEqual(self.day()["target"], 2136)
        self.assertNotEqual(self.day("2026-12-02")["target"], 2136)

    def test_edit_and_delete_food_reopen_day(self):
        self.profile()
        entry = self.food().json()
        self.close_day()
        result = self.client.patch(f'/api/entries/{entry["id"]}', json={"grams": 200, "meal": "dinner"})
        self.assertEqual(result.json()["calories"], 240)
        self.assertFalse(self.day()["complete"])
        self.close_day()
        self.assertEqual(self.client.delete(f'/api/entries/{entry["id"]}').status_code, 204)
        self.assertFalse(self.day()["complete"])
        self.assertEqual(self.day()["totals"]["calories"], 0)

    def test_manual_update(self):
        self.profile()
        body = {"date": "2026-12-01", "meal": "lunch", "name": "Обед", "calories": 500, "protein": 20, "fat": 20, "carbs": 50}
        item = self.client.post("/api/entries", json=body).json()
        del body["date"]
        body.update(name="Ужин", meal="dinner", calories=300)
        response = self.client.patch(f'/api/entries/{item["id"]}', json=body)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["calories"], 300)

    def test_search_unicode_and_literals(self):
        for query in ["ТВОРОГ", "творог", "Творог"]:
            self.assertEqual(self.client.get("/api/products", params={"q": query}).json()["total"], 1)
        for query in ["%", "_", "' OR 1=1 --"]:
            self.assertEqual(self.client.get("/api/products", params={"q": query}).json()["total"], 0)

    def test_invalid_products(self):
        for change in [{"name": " "}, {"calories": -1}, {"protein": 101}]:
            body = {"name": "Суп", "calories": 60, "protein": 2, "fat": 3, "carbs": 6} | change
            self.assertEqual(self.client.post("/api/products", json=body).status_code, 422)

    def test_cors_preflight(self):
        result = self.client.options("/api/activities", headers={"Origin": "https://example.github.io", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.headers["access-control-allow-origin"], "*")

    def test_restart_preserves_all_data(self):
        self.profile()
        self.food()
        self.activity()
        with TestClient(create_app(self.path, self.seed)) as client:
            client.headers['Authorization'] = self.client.headers['Authorization']
            day = client.get("/api/days/2026-12-01").json()
            self.assertEqual(len(day["entries"]), 1)
            self.assertEqual(len(day["activities"]), 1)
            self.assertEqual(client.get("/health").json()["products"], 1)

    def test_month_validation_and_leap_year(self):
        self.profile()
        for month in ["2026-13", "0000-01", "2026-1", "abc"]:
            self.assertEqual(self.client.get("/api/statistics", params={"month": month}).status_code, 422)
        self.assertEqual(self.client.get("/api/statistics?month=2024-02").json()["calendar_days"], 29)

    def test_openapi_documents_activity_contract(self):
        schema = self.client.get("/openapi.json").json()
        self.assertIn("/api/activities", schema["paths"])
        self.assertIn("/api/activities/{activity_id}", schema["paths"])
        self.assertIn("ActivityOut", schema["components"]["schemas"])

    def test_activity_increases_target_without_changing_food(self):
        self.profile()
        self.food()
        response = self.activity()
        self.assertEqual(response.status_code, 201)
        day = self.day()
        self.assertEqual(day["activity_calories"], 200)
        self.assertEqual(day["target"], 2136)
        self.assertEqual(day["adjusted_target"], 2336)
        self.assertEqual(day["totals"]["calories"], 180)
        self.assertEqual(day["net_calories"], -20)
        self.assertEqual(day["balance"], 2156)

    def test_activity_only_day_and_optional_duration(self):
        self.profile()
        self.assertEqual(self.activity(minutes=None).status_code, 201)
        self.assertEqual(len(self.day()["activities"]), 1)
        self.assertEqual(self.day()["entries"], [])
        self.assertEqual(self.day("2026-12-02")["activity_calories"], 0)

    def test_invalid_activity_does_not_create_days(self):
        self.profile()
        for change in [{"calories": 0}, {"calories": -5}, {"calories": 10001}, {"minutes": 0}, {"minutes": 1.5}, {"kind": "invalid"}, {"name": " "}]:
            self.assertEqual(self.activity(**change).status_code, 422)
        self.assertEqual(self.stats()["days"], [])

    def test_activity_edit_and_delete_restore_balance_and_reopen(self):
        self.profile()
        self.food()
        item = self.activity().json()
        self.close_day()
        result = self.client.patch(f'/api/activities/{item["id"]}', json={"kind": "workout", "name": "Зал", "minutes": 60, "calories": 350})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.day()["adjusted_target"], 2486)
        self.assertFalse(self.day()["complete"])
        self.close_day()
        self.assertEqual(self.client.delete(f'/api/activities/{item["id"]}').status_code, 204)
        self.assertEqual(self.day()["adjusted_target"], 2136)
        self.assertFalse(self.day()["complete"])
        self.assertEqual(self.client.delete(f'/api/activities/{item["id"]}').status_code, 404)
        self.assertEqual(self.client.patch('/api/activities/999', json={"kind": "walk", "name": "Зал", "calories": 20}).status_code, 404)

    def test_month_accounts_for_activity_once_and_only_on_complete_days(self):
        self.profile()
        self.food()
        self.activity()
        self.close_day()
        self.activity(date="2026-12-02", calories=900)
        stats = self.stats()
        self.assertEqual(stats["activity_calories"], 200)
        self.assertEqual(stats["average"]["activity_calories"], 200)
        self.assertEqual(stats["balance"], 2156)
        self.assertEqual(stats["fat_equivalent_kg"], round(2156 / 7700, 3))

    def test_profile_and_activity_changes_keep_historical_norm(self):
        self.profile()
        self.food()
        self.profile(weight=100, target_override=2700)
        self.activity(calories=300)
        self.assertEqual(self.day()["maintenance"], 2136)
        self.assertEqual(self.day()["adjusted_target"], 2436)
        self.assertEqual(self.day("2026-12-02")["target"], 2700)

    def test_walking_duration_calculated_by_server(self):
        self.profile()
        result = self.activity(calories=None, calculation="duration", minutes=60, pace="normal")
        self.assertEqual(result.status_code, 201, result.text)
        item = result.json()
        self.assertEqual(item["calories"], 224)
        self.assertEqual(item["weight_kg"], 80)
        self.assertEqual(item["met"], 3.8)
        self.assertEqual(self.day()["adjusted_target"], 2360)

    def test_walking_steps_and_estimate_endpoint(self):
        self.profile()
        body = {"kind": "walk", "name": "Шаги", "calculation": "steps", "steps": 6000, "pace": "normal"}
        estimate = self.client.post('/api/activities/estimate', json=body)
        self.assertEqual(estimate.status_code, 200, estimate.text)
        self.assertEqual(estimate.json()["calories"], 200.79)
        self.assertEqual(estimate.json()["distance_km"], 4.482)
        self.assertEqual(self.stats()["days"], [])
        saved = self.client.post('/api/activities', json=body | {"date": "2026-12-01"})
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["steps"], 6000)
        self.assertEqual(saved.json()["calories"], estimate.json()["calories"])

    def test_walking_rejects_mixed_inputs_and_client_calorie_override(self):
        self.profile()
        base = {"date": "2026-12-01", "kind": "walk", "name": "Ходьба", "calculation": "steps", "steps": 6000}
        for change in [{"steps": 0}, {"steps": 1.5}, {"minutes": 30}, {"calories": 999}, {"kind": "workout"}, {"pace": "bad"}]:
            self.assertEqual(self.client.post('/api/activities', json=base | change).status_code, 422)
        self.assertEqual(self.stats()["days"], [])

    def test_edit_auto_activity_uses_original_weight_snapshot(self):
        self.profile()
        item = self.activity(calories=None, calculation="duration", minutes=60).json()
        self.profile(weight=100)
        result = self.client.patch(f'/api/activities/{item["id"]}', json={"kind": "walk", "name": "Ходьба", "calculation": "duration", "minutes": 120})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["calories"], 448)
        self.assertEqual(result.json()["weight_kg"], 80)

    def test_auto_walk_can_change_to_manual_and_clear_estimate(self):
        self.profile()
        item = self.activity(calories=None, calculation="duration", minutes=60).json()
        result = self.client.patch(f'/api/activities/{item["id"]}', json={"kind": "workout", "name": "Тренировка", "calories": 300})
        self.assertEqual(result.status_code, 200)
        self.assertIsNone(result.json()["met"])
        self.assertIsNone(result.json()["weight_kg"])

    def test_extreme_step_estimate_rejected_without_partial_day(self):
        self.profile(height=230)
        result = self.activity(calories=None, minutes=None, calculation="steps", steps=100000, pace="slow")
        self.assertEqual(result.status_code, 422)
        self.assertEqual(self.stats()["days"], [])

    def test_server_serves_interface_and_javascript_together(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        self.assertIn('nutrition-ring', response.text)
        self.assertEqual(self.client.get('/src/app.js').status_code, 200)


class CatalogTests(unittest.TestCase):
    def test_complete_real_catalogue_and_russian_search(self):
        root = Path(__file__).resolve().parents[2]
        products = json.loads((root / 'data/products.json').read_text(encoding='utf-8'))
        imported = [p for p in products if p.get('source_id', '').startswith('usda-')]
        self.assertEqual(len(imported), 7793)
        self.assertEqual(len({p['source_id'] for p in imported}), len(imported))
        self.assertTrue(all(all(k in p and p[k] >= 0 for k in ['calories', 'protein', 'fat', 'carbs']) for p in imported))
        with tempfile.TemporaryDirectory() as directory:
            with TestClient(create_app(Path(directory) / 'catalog.db')) as client:
                authorize(client, Path(directory) / 'catalog.db')
                for q in ["борщ","борш","котлеты","куриная котлета","котлета куриная"]:
                    results=client.get("/api/products",params={"q":q,"shelf":"dish"}).json()
                    self.assertGreater(results["total"],1,q)
                result = client.get('/api/products', params={'q': 'гречка'}).json()
                self.assertGreater(result['total'], 1)
                self.assertTrue(result['items'][0]['source_id'].startswith('usda-'))
                first = client.get('/api/products', params={'q': 'курица', 'limit': 30}).json()
                second = client.get('/api/products', params={'q': 'курица', 'limit': 30, 'offset': 30}).json()
                self.assertGreater(first['total'], 30)
                self.assertFalse({p['id'] for p in first['items']} & {p['id'] for p in second['items']})


class MigrationTests(unittest.TestCase):
    def test_v1_database_retains_profile_products_entries_and_snapshots(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "legacy.db"
            seed = Path(directory) / "seed.json"
            seed.write_text("[]")
            with closing(sqlite3.connect(path)) as db, db:
                db.executescript('''
                  CREATE TABLE profile(id INTEGER PRIMARY KEY,body TEXT NOT NULL);
                  CREATE TABLE products(id INTEGER PRIMARY KEY,name TEXT,search TEXT,calories REAL,protein REAL,fat REAL,carbs REAL,source TEXT,source_id TEXT UNIQUE);
                  CREATE TABLE days(date TEXT PRIMARY KEY,maintenance REAL,target REAL,complete INTEGER DEFAULT 0);
                  CREATE TABLE entries(id INTEGER PRIMARY KEY,date TEXT,meal TEXT,product_id INTEGER,name TEXT,grams REAL,calories REAL,protein REAL,fat REAL,carbs REAL);
                  INSERT INTO days VALUES('2026-11-30',2400,2000,1);
                  INSERT INTO products VALUES(55,'Мой продукт','мой продукт',100,10,5,5,'Пользователь',NULL);
                  INSERT INTO entries VALUES(77,'2026-11-30','lunch',55,'Мой продукт',150,150,15,7.5,7.5);
                ''')
                db.execute("INSERT INTO profile VALUES(1,?)", (json.dumps(PROFILE),))
            with TestClient(create_app(path, seed)) as client:
                self.assertEqual(client.get('/api/days/2026-11-30').status_code, 401)
                authorize(client, path)
                self.assertEqual(client.get('/api/profile').status_code, 409)
                claim_legacy(path, 'fixture')
                day = client.get("/api/days/2026-11-30").json()
                self.assertEqual(day["entries"][0]["name"], 'Мой продукт')
                self.assertEqual(day["target"], 2000)
                self.assertEqual(day["adjusted_target"], 2000)
                self.assertEqual(day["activities"], [])
                self.assertTrue(day["complete"])
                self.assertEqual(client.get("/health").json()["products"], 0)
                self.assertEqual(client.get('/api/products').json()['total'], 1)
                result = client.post("/api/activities", json={"date": "2026-11-30", "kind": "walk", "name": "Прогулка", "calories": 200})
                self.assertEqual(result.status_code, 201)
                self.assertEqual(client.get("/api/days/2026-11-30").json()["adjusted_target"], 2200)


if __name__ == "__main__":
    unittest.main()
