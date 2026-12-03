import json
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from fastapi.testclient import TestClient
from backend.main import create_app
from backend.database import connect
from backend.auth import hash_password, verify_password, new_session, token_hash
from backend.legacy import claim_legacy

PASSWORD = 'correct-horse-42'
PROFILE = {'name': 'Alice', 'age': 30, 'sex': 'female', 'height': 170, 'weight': 65, 'activity': 'light', 'goal': 'maintain'}
FIXTURE_HASH = hash_password(PASSWORD)


class AuthTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = Path(self.directory.name) / 'auth.db'
        seed = Path(self.directory.name) / 'seed.json'
        seed.write_text(json.dumps([{'name': 'Общий продукт', 'calories': 100, 'protein': 10, 'fat': 4, 'carbs': 6, 'source': 'Test', 'source_id': 'global-1'}]))
        self.client = TestClient(create_app(self.path, seed))
        self.client.__enter__()
        self.alice, self.bob = self.fixture('alice'), self.fixture('bob')

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.directory.cleanup()

    def fixture(self, name):
        with connect(self.path) as db:
            user_id = db.execute('INSERT INTO users(username,username_key,password_hash,created_at) VALUES(?,?,?,?)', (name, name, FIXTURE_HASH, int(time.time()))).lastrowid
            token, _ = new_session(db, user_id)
        return {'Authorization': 'Bearer ' + token}

    def test_registration_login_case_insensitive_and_no_plaintext_secrets(self):
        response = self.client.post('/api/auth/register', json={'username': 'Charlie', 'password': PASSWORD})
        self.assertEqual(response.status_code, 201, response.text)
        body = response.json()
        self.assertEqual(body['user']['username'], 'Charlie')
        self.assertNotIn(PASSWORD, response.text)
        login = self.client.post('/api/auth/login', json={'username': 'CHARLIE', 'password': PASSWORD})
        self.assertEqual(login.status_code, 200)
        self.assertNotEqual(body['access_token'], login.json()['access_token'])
        with connect(self.path) as db:
            row = db.execute("SELECT password_hash FROM users WHERE username_key='charlie'").fetchone()
            self.assertNotEqual(row[0], PASSWORD)
            self.assertTrue(row[0].startswith('scrypt$'))
            self.assertTrue(verify_password(PASSWORD, row[0]))
            stored = db.execute('SELECT token_hash FROM sessions').fetchall()
            self.assertNotIn(body['access_token'], [r[0] for r in stored])
            self.assertIn(token_hash(body['access_token']), [r[0] for r in stored])

    def test_duplicate_and_invalid_registration(self):
        self.assertEqual(self.client.post('/api/auth/register', json={'username': 'ALICE', 'password': PASSWORD}).status_code, 409)
        for username, password in [('ab', PASSWORD), ('bad name', PASSWORD), ('кириллица', PASSWORD), ('valid', 'short')]:
            self.assertEqual(self.client.post('/api/auth/register', json={'username': username, 'password': password}).status_code, 422)

    def test_wrong_password_and_unknown_login_have_same_error(self):
        existing = self.client.post('/api/auth/login', json={'username': 'alice', 'password': 'wrong'})
        missing = self.client.post('/api/auth/login', json={'username': 'nobody', 'password': 'wrong'})
        self.assertEqual(existing.status_code, 401)
        self.assertEqual(existing.json(), missing.json())

    def test_auth_required_and_invalid_tokens(self):
        for route in ['/api/profile', '/api/days/2026-12-03', '/api/products', '/api/statistics?month=2026-12', '/api/auth/me']:
            self.assertEqual(self.client.get(route).status_code, 401, route)
            self.assertEqual(self.client.get(route, headers={'Authorization': 'Bearer ' + 'x' * 43}).status_code, 401)
        self.assertEqual(self.client.get('/health').status_code, 200)
        self.assertEqual(self.client.get('/').status_code, 200)

    def test_expired_session_and_logout_revocation(self):
        token = self.alice['Authorization'].split()[1]
        self.assertEqual(self.client.post('/api/auth/logout', headers=self.alice).status_code, 204)
        self.assertEqual(self.client.get('/api/auth/me', headers=self.alice).status_code, 401)
        self.assertEqual(self.client.get('/api/auth/me', headers=self.bob).status_code, 200)
        with connect(self.path) as db:
            self.assertIsNone(db.execute('SELECT 1 FROM sessions WHERE token_hash=?', (token_hash(token),)).fetchone())
            db.execute('UPDATE sessions SET expires_at=1')
        self.assertEqual(self.client.get('/api/auth/me', headers=self.bob).status_code, 401)

    def test_profiles_and_same_date_diaries_are_isolated(self):
        for auth, name in [(self.alice, 'Alice'), (self.bob, 'Bob')]:
            self.assertEqual(self.client.put('/api/profile', headers=auth, json=PROFILE | {'name': name}).status_code, 200)
        body = {'date': '2026-12-03', 'meal': 'lunch', 'name': 'Личный обед', 'calories': 500, 'protein': 20, 'fat': 20, 'carbs': 60}
        entry = self.client.post('/api/entries', headers=self.alice, json=body).json()
        self.assertEqual(self.client.get('/api/profile', headers=self.bob).json()['name'], 'Bob')
        self.assertEqual(self.client.get('/api/days/2026-12-03', headers=self.bob).json()['entries'], [])
        self.assertEqual(self.client.patch(f'/api/entries/{entry["id"]}', headers=self.bob, json={k: v for k, v in body.items() if k != 'date'}).status_code, 404)
        self.assertEqual(self.client.delete(f'/api/entries/{entry["id"]}', headers=self.bob).status_code, 404)
        self.assertEqual(len(self.client.get('/api/days/2026-12-03', headers=self.alice).json()['entries']), 1)
        self.client.put('/api/days/2026-12-03/status', headers=self.bob, json={'complete': True})
        self.assertFalse(self.client.get('/api/days/2026-12-03', headers=self.alice).json()['complete'])

    def test_custom_products_private_and_other_users_cannot_use_id(self):
        self.client.put('/api/profile', headers=self.bob, json=PROFILE)
        product = self.client.post('/api/products', headers=self.alice, json={'name': 'Секретный рецепт', 'calories': 100, 'protein': 5, 'fat': 4, 'carbs': 11}).json()
        self.assertEqual(self.client.get('/api/products?q=Секретный', headers=self.bob).json()['total'], 0)
        self.assertEqual(self.client.get('/api/products?q=Секретный', headers=self.alice).json()['total'], 1)
        result = self.client.post('/api/entries', headers=self.bob, json={'date': '2026-12-03', 'meal': 'lunch', 'product_id': product['id'], 'grams': 100})
        self.assertEqual(result.status_code, 404)
        self.assertEqual(self.client.get('/api/products?q=Общий', headers=self.bob).json()['total'], 1)

    def test_activities_estimates_and_month_statistics_private(self):
        self.client.put('/api/profile', headers=self.alice, json=PROFILE)
        self.client.put('/api/profile', headers=self.bob, json=PROFILE | {'weight': 100})
        body = {'date': '2026-12-03', 'kind': 'walk', 'name': 'Прогулка', 'calculation': 'duration', 'minutes': 60}
        item = self.client.post('/api/activities', headers=self.alice, json=body).json()
        patch = {k: v for k, v in body.items() if k != 'date'}
        self.assertEqual(self.client.patch(f'/api/activities/{item["id"]}', headers=self.bob, json=patch).status_code, 404)
        self.assertEqual(self.client.delete(f'/api/activities/{item["id"]}', headers=self.bob).status_code, 404)
        self.client.put('/api/days/2026-12-03/status', headers=self.alice, json={'complete': True})
        self.assertEqual(self.client.get('/api/statistics?month=2026-12', headers=self.bob).json()['days'], [])
        estimate = self.client.post('/api/activities/estimate', headers=self.bob, json=patch).json()
        self.assertEqual(estimate['calories'], 280)
        self.assertEqual(item['calories'], 182)

    def test_legacy_not_claimed_by_first_registered_account(self):
        with connect(self.path) as db:
            db.execute('INSERT INTO profile(id,body) VALUES(1,?)', (json.dumps(PROFILE),))
            db.execute("INSERT INTO days VALUES('2026-11-30',2200,1800,1)")
            db.execute("INSERT INTO entries(date,meal,name,calories,protein,fat,carbs) VALUES('2026-11-30','lunch','Старые данные',500,20,20,60)")
        self.assertEqual(self.client.get('/api/profile', headers=self.alice).status_code, 409)
        self.assertEqual(self.client.get('/api/profile', headers=self.bob).status_code, 409)
        result = claim_legacy(self.path, 'alice')
        self.assertEqual(result['entries'], 1)
        self.assertEqual(len(self.client.get('/api/days/2026-11-30', headers=self.alice).json()['entries']), 1)
        self.assertEqual(self.client.get('/api/profile', headers=self.bob).status_code, 409)
        with self.assertRaises(ValueError):
            claim_legacy(self.path, 'bob')

    def test_auth_throttling_and_private_cache_headers(self):
        for _ in range(10):
            result = self.client.post('/api/auth/login', json={'username': 'alice', 'password': 'wrong'})
            self.assertEqual(result.status_code, 401)
        result = self.client.post('/api/auth/login', json={'username': 'alice', 'password': PASSWORD})
        self.assertEqual(result.status_code, 429)
        self.assertIn('Retry-After', result.headers)
        self.assertEqual(self.client.get('/api/auth/me', headers=self.bob).headers['cache-control'], 'no-store')

    def test_bearer_auth_documented_and_cors_allows_authorization(self):
        schema = self.client.get('/openapi.json').json()
        self.assertEqual(schema['components']['securitySchemes']['HTTPBearer']['scheme'], 'bearer')
        self.assertTrue(schema['paths']['/api/entries']['post']['security'])
        result = self.client.options('/api/profile', headers={'Origin': 'https://example.github.io', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization'})
        self.assertEqual(result.status_code, 200)


if __name__ == '__main__':
    unittest.main()
