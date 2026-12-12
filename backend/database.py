"""Schema is compatible with v1. New activity table does not modify existing rows."""
import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS barcodes(user_id INTEGER,code TEXT,pid INTEGER,PRIMARY KEY(user_id,code));
CREATE TABLE IF NOT EXISTS meal_templates(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),name TEXT,meal TEXT,items TEXT);
CREATE TABLE IF NOT EXISTS removed_entries(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),body TEXT,expires REAL);
CREATE TABLE IF NOT EXISTS portions(user_id INTEGER REFERENCES users(id),pid INTEGER REFERENCES products(id),unit TEXT,grams REAL,PRIMARY KEY(user_id,pid));
CREATE TABLE IF NOT EXISTS day_notes(
 user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL, body TEXT NOT NULL,
 PRIMARY KEY(user_id,date));
CREATE TABLE IF NOT EXISTS favorites(user_id INTEGER,product_id INTEGER,PRIMARY KEY(user_id,product_id));
CREATE TABLE IF NOT EXISTS recipes(product_id INTEGER PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS weights(user_id INTEGER,date TEXT,kg REAL,PRIMARY KEY(user_id,date));
CREATE TABLE IF NOT EXISTS goals(user_id INTEGER PRIMARY KEY,kg REAL);
CREATE TABLE IF NOT EXISTS profile(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, search TEXT NOT NULL,
 calories REAL NOT NULL, protein REAL NOT NULL, fat REAL NOT NULL, carbs REAL NOT NULL,
 source TEXT NOT NULL, source_id TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS days(
 date TEXT PRIMARY KEY, maintenance REAL NOT NULL, target REAL NOT NULL,
 complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN (0,1)));
CREATE TABLE IF NOT EXISTS entries(
 id INTEGER PRIMARY KEY, date TEXT NOT NULL REFERENCES days(date),
 meal TEXT NOT NULL, product_id INTEGER REFERENCES products(id), name TEXT NOT NULL,
 grams REAL, calories REAL NOT NULL, protein REAL NOT NULL, fat REAL NOT NULL, carbs REAL NOT NULL);
CREATE INDEX IF NOT EXISTS entries_date ON entries(date);
CREATE TABLE IF NOT EXISTS activities(
 id INTEGER PRIMARY KEY, date TEXT NOT NULL REFERENCES days(date),
 kind TEXT NOT NULL CHECK(kind IN ('walk','workout','other')), name TEXT NOT NULL,
 minutes INTEGER CHECK(minutes>0), calories REAL NOT NULL CHECK(calories>0));
CREATE INDEX IF NOT EXISTS activities_date ON activities(date);
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
 token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS user_profiles(
 user_id INTEGER PRIMARY KEY REFERENCES users(id), body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS user_days(
 user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
 maintenance REAL NOT NULL, target REAL NOT NULL,
 complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN (0,1)), PRIMARY KEY(user_id,date));
CREATE TABLE IF NOT EXISTS user_entries(
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
 meal TEXT NOT NULL, product_id INTEGER REFERENCES products(id), name TEXT NOT NULL,
 grams REAL, calories REAL NOT NULL, protein REAL NOT NULL, fat REAL NOT NULL, carbs REAL NOT NULL,
 FOREIGN KEY(user_id,date) REFERENCES user_days(user_id,date));
CREATE INDEX IF NOT EXISTS user_entries_date ON user_entries(user_id,date);
CREATE TABLE IF NOT EXISTS user_activities(
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('walk','workout','other')), name TEXT NOT NULL,
 minutes INTEGER CHECK(minutes>0), calories REAL NOT NULL CHECK(calories>0),
 calculation TEXT NOT NULL DEFAULT 'manual', steps INTEGER, pace TEXT, weight_kg REAL, height_cm REAL,
 estimated_minutes REAL, distance_km REAL, met REAL,
 FOREIGN KEY(user_id,date) REFERENCES user_days(user_id,date));
CREATE INDEX IF NOT EXISTS user_activities_date ON user_activities(user_id,date);
CREATE TABLE IF NOT EXISTS app_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


def normalized(value):
    return value.casefold().replace("ё", "е").strip()


@contextmanager
def connect(path):
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        with db:
            yield db
    finally:
        db.close()


def initialize(path, seed_path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with connect(path) as db:
        db.executescript(SCHEMA)
        product_columns = {row[1] for row in db.execute("PRAGMA table_info(products)")}
        if "owner_id" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN owner_id INTEGER REFERENCES users(id)")
        db.execute("CREATE INDEX IF NOT EXISTS products_owner ON products(owner_id)")
        # Additive migration: preserve all v1/v1.1 activities and diary snapshots.
        columns = {row[1] for row in db.execute("PRAGMA table_info(activities)")}
        for column, definition in {
            "calculation": "TEXT NOT NULL DEFAULT 'manual'", "steps": "INTEGER",
            "pace": "TEXT", "weight_kg": "REAL", "height_cm": "REAL",
            "estimated_minutes": "REAL", "distance_km": "REAL", "met": "REAL",
        }.items():
            if column not in columns:
                db.execute(f"ALTER TABLE activities ADD COLUMN {column} {definition}")
        products = json.loads(Path(seed_path).read_text(encoding="utf-8"))
        if Path(seed_path).name == "products.json":
            from backend.dishes import dishes
            products.extend(dishes())
        db.executemany("""INSERT INTO products
          (name,search,calories,protein,fat,carbs,source,source_id)
          VALUES (:name,:search,:calories,:protein,:fat,:carbs,:source,:source_id)
          ON CONFLICT(source_id) DO UPDATE SET name=excluded.name,search=excluded.search,
          calories=excluded.calories,protein=excluded.protein,fat=excluded.fat,carbs=excluded.carbs,
          source=excluded.source WHERE products.source_id LIKE 'dish-%' AND products.owner_id IS NULL""",
          [dict(p, search=normalized(p["name"] + " " + p.get("aliases", ""))) for p in products])
