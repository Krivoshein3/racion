from backend.dishes import tokens
import calendar
import json
import os
import sqlite3
import time
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Response, Depends, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator
from backend.auth import hash_password, verify_password, new_session, token_hash, RateLimiter

from backend.database import connect, initialize, normalized
from backend.nutrition import NUTRIENTS, estimate, portion, totals, walking_estimate

ROOT = Path(__file__).resolve().parents[1]
Meal = Literal["breakfast", "lunch", "dinner", "snack"]
ActivityKind = Literal["walk", "workout", "other"]
DUMMY_PASSWORD_HASH = hash_password('not-a-real-user-password')


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class LoginCredentials(StrictModel):
    username: str = Field(min_length=3, max_length=32, pattern=r'^[A-Za-z0-9][A-Za-z0-9_.-]*$')
    password: SecretStr = Field(min_length=1, max_length=128)

    @field_validator('username', mode='before')
    @classmethod
    def clean_username(cls, value):
        return value.strip() if isinstance(value, str) else value


class RegisterCredentials(LoginCredentials):
    password: SecretStr = Field(min_length=8, max_length=128)


class UserOut(BaseModel):
    id: int
    username: str


class AuthOut(BaseModel):
    user: UserOut
    access_token: str
    token_type: str = 'bearer'
    expires_at: int


class Profile(StrictModel):
    avatar: str = Field(default="", max_length=160000, description="Квадратное фото JPEG 256×256 в виде data URL")

    @field_validator("avatar")
    @classmethod
    def validate_avatar(cls, value):
        # Keep older profiles readable.
        if value in ("","🍏","🍇","🥑","🍓","🍊","🥝","🍒","🫐"):
            return value
        import base64
        from io import BytesIO
        from PIL import Image
        prefix = "data:image/jpeg;base64,"
        if not value.startswith(prefix):
            raise ValueError("Нужна фотография JPEG")
        try:
            raw = base64.b64decode(value[len(prefix):], validate=True)
            with Image.open(BytesIO(raw), formats=["JPEG"]) as image:
                if image.size != (256, 256):
                    raise ValueError("Нужен размер 256×256")
                image.load()
        except (ValueError, OSError, Image.DecompressionBombError) as exc:
            raise ValueError("Некорректная миниатюра фото") from exc
        return value

    name: str = Field(default="", max_length=60)
    age: int = Field(ge=18, le=100)
    sex: Literal["male", "female"]
    height: float = Field(ge=120, le=230)
    weight: float = Field(ge=35, le=350)
    activity: Literal["sedentary", "light", "moderate", "high"]
    goal: Literal["lose", "maintain", "gain"]
    target_override: int | None = Field(default=None, ge=1200, le=6000)


class Product(StrictModel):
    name: str = Field(min_length=1, max_length=160)
    calories: float = Field(ge=0, le=1000)
    protein: float = Field(ge=0, le=100)
    fat: float = Field(ge=0, le=100)
    carbs: float = Field(ge=0, le=100)

    @model_validator(mode="after")
    def clean_name(self):
        self.name = self.name.strip()
        if not self.name:
            raise ValueError("Название не может быть пустым")
        return self


class Ingredient(StrictModel):
    pid:int
    grams:float=Field(gt=0,le=50000)


class Recipe(StrictModel):
    name:str=Field(max_length=160)
    output:float=Field(gt=0,le=50000)
    items:list[Ingredient]=Field(min_length=1,max_length=100)


class Entry(StrictModel):
    date: date
    meal: Meal
    product_id: int | None = Field(default=None, ge=1)
    grams: float | None = Field(default=None, gt=0, le=10000)
    name: str | None = Field(default=None, max_length=160)
    calories: float | None = Field(default=None, ge=0, le=20000)
    protein: float | None = Field(default=None, ge=0, le=2000)
    fat: float | None = Field(default=None, ge=0, le=2000)
    carbs: float | None = Field(default=None, ge=0, le=2000)

    @model_validator(mode="after")
    def valid_mode(self):
        if self.product_id is not None:
            if self.grams is None:
                raise ValueError("Для продукта укажите массу порции")
            if self.name is not None or any(getattr(self, k) is not None for k in NUTRIENTS):
                raise ValueError("Для продукта КБЖУ рассчитывает сервер")
        else:
            if not self.name or not self.name.strip():
                raise ValueError("Укажите название порции")
            if any(getattr(self, k) is None for k in NUTRIENTS):
                raise ValueError("Укажите КБЖУ всей порции")
            self.name = self.name.strip()
        return self


class EntryUpdate(StrictModel):
    meal: Meal
    grams: float | None = Field(default=None, gt=0, le=10000)
    name: str | None = Field(default=None, max_length=160)
    calories: float | None = Field(default=None, ge=0, le=20000)
    protein: float | None = Field(default=None, ge=0, le=2000)
    fat: float | None = Field(default=None, ge=0, le=2000)
    carbs: float | None = Field(default=None, ge=0, le=2000)


SPORTS = {"Бег трусцой":7.5,"Велосипед до 16 км/ч":4,"Велосипед 19–22 км/ч":8,
          "Плавание спокойное":5.8,"Плавание быстрое":9.8,"Силовая обычная":3.5,
          "Силовая интенсивная":6,"Футбол любительский":7,"Футбол соревновательный":9.5,
          "Баскетбол броски":5,"Баскетбол игра":8,"Лестница медленно":4.5,"Лестница подъём":6.8}


class ActivityDetails(StrictModel):
    kind: ActivityKind
    name: str = Field(min_length=1, max_length=120)
    minutes: int | None = Field(default=None, ge=1, le=1440)
    calories: float | None = Field(default=None, gt=0, le=10000, description="Только для ручного ввода; в авто-режимах рассчитывается сервером")
    calculation: Literal["manual", "duration", "steps", "sport"] = "manual"
    steps: int | None = Field(default=None, ge=1, le=100000)
    pace: Literal["slow", "normal", "brisk"] = "normal"

    @model_validator(mode="after")
    def clean_name(self):
        self.name = self.name.strip()
        if not self.name:
            raise ValueError("Укажите название активности")
        if self.calculation == "sport":
            if self.kind!="workout" or self.name not in SPORTS or not self.minutes or self.calories is not None or self.steps is not None:
                raise ValueError("Выбери тренировку и длительность")
        elif self.calculation == "manual":
            if self.calories is None or self.steps is not None:
                raise ValueError("Для ручного ввода укажите калории; шаги вводятся в отдельном режиме")
        else:
            if self.kind != "walk" or self.calories is not None:
                raise ValueError("Автоматический расчёт доступен для ходьбы; калории считает сервер")
            if self.calculation == "duration" and (self.minutes is None or self.steps is not None):
                raise ValueError("Укажите длительность ходьбы без количества шагов")
            if self.calculation == "steps" and (self.steps is None or self.minutes is not None):
                raise ValueError("Укажите количество шагов без длительности")
        return self


class Activity(ActivityDetails):
    date: date


class ActivityOut(BaseModel):
    id: int
    date: date
    kind: ActivityKind
    name: str
    minutes: int | None
    calories: float
    calculation: str
    steps: int | None
    pace: str | None
    weight_kg: float | None
    height_cm: float | None
    estimated_minutes: float | None
    distance_km: float | None
    met: float | None


class DayStatus(StrictModel):
    complete: bool


class NutrientsOut(BaseModel):
    calories: float = Field(description="Энергетическая ценность, ккал")
    protein: float = Field(description="Белки, г")
    fat: float = Field(description="Жиры, г")
    carbs: float = Field(description="Углеводы, г")


class ProfileOut(Profile):
    resting: int
    maintenance: int
    target: int


class ProductOut(NutrientsOut):
    unit: str | None = None
    unit_grams: float | None = None
    favorite:bool=False
    id: int
    name: str
    source: str
    source_id: str | None = None


class ProductPage(BaseModel):
    items: list[ProductOut]
    total: int


class EntryOut(NutrientsOut):
    id: int
    date: date
    meal: Meal
    product_id: int | None
    name: str
    grams: float | None


class Template(StrictModel):
    day: date
    name: str = Field(min_length=1,max_length=64)
    meal: Meal


class PortionSize(StrictModel):
    unit: Literal["шт.","ломтик","стакан","тарелка","ч. л.","ст. л.","мл","порция"]
    grams: float = Field(gt=0,le=10000)


class DayNote(StrictModel):
    sleep: float | None = Field(None,ge=0,le=24)
    quality: int | None = Field(None,ge=1,le=10)
    stress: int | None = Field(None,ge=1,le=10)
    energy: int | None = Field(None,ge=1,le=10)
    hunger: int | None = Field(None,ge=1,le=10)
    text: str = Field(default="", max_length=4000)
    tags: list[Literal["happy","calm","sad","anxious","angry","inspired","well","tired","head",
                       "stomach","cold","pain","rested","insomnia","stress","walk","sport","friends"]] = Field(
        default_factory=list, max_length=18)


class DayOut(BaseModel):
    date: date
    maintenance: float = Field(description="Снимок нормы поддержания без дополнительной активности")
    target: float = Field(description="Снимок базовой цели питания")
    complete: bool
    entries: list[EntryOut]
    activities: list[ActivityOut]
    totals: NutrientsOut
    activity_calories: float
    adjusted_target: float = Field(description="Базовая цель плюс дополнительный расход")
    adjusted_maintenance: float
    net_calories: float = Field(description="Съедено минус дополнительный расход")
    balance: float = Field(description="Поддержание + доп. активность − потребление; использовать только полные дни")


class AverageOut(BaseModel):
    calories: float | None
    protein: float | None
    fat: float | None
    carbs: float | None
    activity_calories: float | None


class StatisticsOut(BaseModel):
    month: str
    calendar_days: int
    complete_days: int
    days: list[DayOut]
    average: AverageOut
    activity_calories: float | None
    balance: float | None
    fat_equivalent_kg: float | None


class HealthOut(BaseModel):
    status: Literal["ok"]
    products: int
    version: str


def get_profile(db, user_id):
    row = db.execute("SELECT body FROM user_profiles WHERE user_id=?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(409, "Сначала заполните профиль")
    body = json.loads(row["body"])
    return dict(body, **estimate(body))


def resolve_activity(body, db, user_id, original=None):
    values = body.model_dump(exclude={"date"})
    values.update(pace=None, weight_kg=None, height_cm=None, estimated_minutes=None, distance_km=None, met=None)
    if body.calculation != "manual":
        profile = get_profile(db, user_id)
        weight = original["weight_kg"] if original and original["weight_kg"] else profile["weight"]
        if body.calculation=="sport":
            met=SPORTS[body.name]
            calories=round((met-1)*weight*body.minutes/60,2)
            if calories>10000:
                raise HTTPException(422,"Проверь длительность")
            return dict(values,met=met,calories=calories,weight_kg=weight,estimated_minutes=body.minutes)
        height = original["height_cm"] if original and original["height_cm"] else profile["height"]
        try:
            values.update(walking_estimate(weight, height, body.pace, minutes=body.minutes, steps=body.steps))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        values["pace"] = body.pace
    return values


def ensure_day(db, day, user_id):
    if not db.execute("SELECT date FROM user_days WHERE user_id=? AND date=?", (user_id, day)).fetchone():
        profile = get_profile(db, user_id)
        db.execute("INSERT INTO user_days(user_id,date,maintenance,target) VALUES (?,?,?,?)",
                   (user_id, day, profile["maintenance"], profile["target"]))


def serialize_day(db, day, user_id):
    row = db.execute("SELECT * FROM user_days WHERE user_id=? AND date=?", (user_id, day)).fetchone()
    if row:
        result = dict(row)
    else:
        profile = get_profile(db, user_id)
        result = {"date": day, "maintenance": profile["maintenance"], "target": profile["target"], "complete": False}
    entries = [dict(r) for r in db.execute("SELECT * FROM user_entries WHERE user_id=? AND date=? ORDER BY id", (user_id, day))]
    activities = [dict(r) for r in db.execute("SELECT * FROM user_activities WHERE user_id=? AND date=? ORDER BY id", (user_id, day))]
    food = totals(entries)
    burned = round(sum(item["calories"] for item in activities), 2)
    result.update(complete=bool(result["complete"]), entries=entries, activities=activities, totals=food,
                  activity_calories=burned, adjusted_target=result["target"] + burned,
                  adjusted_maintenance=result["maintenance"] + burned,
                  net_calories=round(food["calories"] - burned, 2),
                  balance=round(result["maintenance"] + burned - food["calories"], 2))
    return result


def create_app(db_path=None, seed_path=None):
    database = str(db_path or os.environ.get("DATABASE_PATH", ROOT / "tmp" / "nutrition.db"))
    seed = seed_path or ROOT / "data" / "products.json"

    @asynccontextmanager
    async def lifespan(app):
        initialize(database, seed)
        if db_path is None and os.getenv("DIARY_BACKUP","1")=="1":
            from backend.storage import daily
            daily(database)
        yield

    app = FastAPI(title="Рацион · Дневник питания API", version="2.3.1", lifespan=lifespan,
                  description="Многопользовательский дневник: регистрация, вход, личные профиль и история, общий справочник и личные продукты. Для защищённых запросов укажите Bearer-токен из ответа входа.")
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False,
                       allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["Content-Type", "Authorization"])
    bearer = HTTPBearer(auto_error=False)
    limiter = RateLimiter()

    metrics=dict(requests=0,errors=0,ms=0.)
    started=time.monotonic()

    @app.middleware('http')
    async def private_responses(request: Request, call_next):
        before=time.monotonic()
        metrics["requests"]+=1
        try:
            response = await call_next(request)
            metrics["errors"]+=int(response.status_code>=400)
        except Exception:
            metrics["errors"]+=1
            raise
        finally:
            metrics["ms"]+=(time.monotonic()-before)*1000
        if request.url.path.startswith('/api/'):
            response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        if not credentials or credentials.scheme.lower() != 'bearer':
            raise HTTPException(401, 'Войдите в аккаунт', headers={'WWW-Authenticate': 'Bearer'})
        token = credentials.credentials
        if len(token) != 43 or not token.isascii():
            raise HTTPException(401, 'Сессия недействительна', headers={'WWW-Authenticate': 'Bearer'})
        with connect(database) as db:
            row = db.execute('''SELECT sessions.user_id FROM sessions JOIN users ON users.id=sessions.user_id
                WHERE token_hash=? AND expires_at>?''', (token_hash(token), int(time.time()))).fetchone()
        if not row:
            raise HTTPException(401, 'Сессия истекла. Войдите снова', headers={'WWW-Authenticate': 'Bearer'})
        return row['user_id']

    def check_rate(request, username):
        ip = request.client.host if request.client else 'unknown'
        if not limiter.allow('ip:' + ip, 20, 60) or not limiter.allow('account:' + ip + ':' + username.lower(), 10, 300):
            raise HTTPException(429, 'Слишком много попыток. Попробуйте позже', headers={'Retry-After': '60'})

    @app.post('/api/auth/register', status_code=201, tags=['Аккаунт'], response_model=AuthOut)
    def register(body: RegisterCredentials, request: Request):
        check_rate(request, body.username)
        encoded = hash_password(body.password.get_secret_value())
        with connect(database) as db:
            try:
                cursor = db.execute('INSERT INTO users(username,username_key,password_hash,created_at) VALUES(?,?,?,?)',
                    (body.username, body.username.lower(), encoded, int(time.time())))
            except sqlite3.IntegrityError as exc:
                raise HTTPException(409, 'Этот логин уже занят') from exc
            user_id = cursor.lastrowid
            token, expires = new_session(db, user_id)
        return {'user': {'id': user_id, 'username': body.username}, 'access_token': token, 'expires_at': expires}

    @app.post('/api/auth/login', tags=['Аккаунт'], response_model=AuthOut)
    def login(body: LoginCredentials, request: Request):
        check_rate(request, body.username)
        with connect(database) as db:
            row = db.execute('SELECT * FROM users WHERE username_key=?', (body.username.lower(),)).fetchone()
        valid = verify_password(body.password.get_secret_value(), row['password_hash'] if row else DUMMY_PASSWORD_HASH)
        if not row or not valid:
            raise HTTPException(401, 'Неверный логин или пароль')
        with connect(database) as db:
            token, expires = new_session(db, row['id'])
        return {'user': {'id': row['id'], 'username': row['username']}, 'access_token': token, 'expires_at': expires}

    @app.get('/api/auth/me', tags=['Аккаунт'], response_model=UserOut)
    def me(user_id: int = Depends(current_user)):
        with connect(database) as db:
            return dict(db.execute('SELECT id,username FROM users WHERE id=?', (user_id,)).fetchone())

    @app.post('/api/auth/logout', status_code=204, tags=['Аккаунт'])
    def logout(user_id: int = Depends(current_user), credentials: HTTPAuthorizationCredentials = Depends(bearer)):
        with connect(database) as db:
            db.execute('DELETE FROM sessions WHERE token_hash=? AND user_id=?', (token_hash(credentials.credentials), user_id))
        return Response(status_code=204)

    @app.get("/health", tags=["Состояние"], response_model=HealthOut)
    def health():
        with connect(database) as db:
            count = db.execute("SELECT COUNT(*) FROM products WHERE source_id IS NOT NULL AND owner_id IS NULL").fetchone()[0]
        return {"status": "ok", "products": count, "version": "2.3.1"}

    @app.get("/api/profile", tags=["Профиль"], response_model=ProfileOut)
    def read_profile(user_id: int = Depends(current_user)):
        with connect(database) as db:
            return get_profile(db, user_id)

    @app.put("/api/profile", tags=["Профиль"], response_model=ProfileOut)
    def save_profile(body: Profile, user_id: int = Depends(current_user)):
        with connect(database) as db:
            db.execute("INSERT INTO user_profiles(user_id,body) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET body=excluded.body",
                       (user_id, json.dumps(body.model_dump(), ensure_ascii=False)))
            return get_profile(db, user_id)

    @app.get("/api/sports",tags=["Активность"])
    def sports():
        return SPORTS

    @app.put("/api/barcodes/{pid}",tags=["Продукты"])
    def barcode(pid:int,code:str=Query(pattern=r"^[0-9]{8,14}$"),user_id:int=Depends(current_user)):
        with connect(database) as db:
            accessible(db,user_id,pid)
            db.execute("INSERT OR REPLACE INTO barcodes VALUES(?,?,?)",(user_id,code,pid))
            return {"code":code}

    @app.get("/api/products", tags=["Продукты"], response_model=ProductPage)
    def search_products(q: str = Query(default="", max_length=160), limit: int = Query(default=30, ge=1, le=100),
                        offset: int = Query(default=0, ge=0), meal: Meal | None = None, shelf: Literal["all","favorite","recent","mine","dish"]="all",
                        user_id: int = Depends(current_user)):
        query = normalized(q)
        words = tokens(query)
        conditions = ' AND '.join('instr(search,?)>0' for _ in words)
        filters = {"favorite":"f.product_id IS NOT NULL","recent":"r.last_id IS NOT NULL",
                   "mine":"owner_id IS NOT NULL","dish":"source_id LIKE 'dish-%'","all":"1"}
        order = 'r.last_id DESC,' if shelf == 'recent' else 'coalesce(r.uses,0) DESC,'
        sql = f""" FROM products p
            LEFT JOIN favorites f ON p.id=f.product_id AND f.user_id=?
            LEFT JOIN (SELECT product_id,max(id) last_id,sum(CASE WHEN meal=? THEN 1 ELSE 0 END) uses FROM user_entries WHERE user_id=? GROUP BY product_id) r ON p.id=r.product_id
            LEFT JOIN portions u ON p.id=u.pid AND u.user_id=?
            WHERE ((source_id IS NOT NULL AND owner_id IS NULL) OR owner_id=?) AND {filters[shelf]}
            AND (p.id IN (SELECT pid FROM barcodes WHERE user_id=? AND code=?) OR instr(search,?)>0 OR (source_id LIKE 'dish-%' AND {conditions}))"""
        args = (user_id,meal,user_id,user_id,user_id,user_id,query,query,*words)
        with connect(database) as db:
            count = db.execute("SELECT COUNT(*)"+sql,args).fetchone()[0]
            rows = db.execute("SELECT p.*,u.unit,u.grams unit_grams, f.product_id IS NOT NULL favorite"+sql+f"""
                ORDER BY {order} CASE WHEN owner_id IS NOT NULL THEN 0
                WHEN source='USDA SR Legacy · русское название' THEN 1 WHEN source_id LIKE 'dish-%' THEN 2 ELSE 3 END,
                instr(search,?)=1 DESC,length(name),id LIMIT ? OFFSET ?""", (*args,query,limit,offset))
            return {"items": [dict(r) for r in rows], "total": count}

    def accessible(db, uid, pid):
        row = db.execute("SELECT * FROM products WHERE id=? AND ((source_id IS NOT NULL AND owner_id IS NULL) OR owner_id=?)",(pid,uid)).fetchone()
        if not row:
            raise HTTPException(404,"Продукт не найден")
        return row

    @app.put("/api/favorites/{pid}",tags=["Продукты"])
    def favorite(pid:int, enabled:bool, user_id:int=Depends(current_user)):
        with connect(database) as db:
            accessible(db,user_id,pid)
            db.execute("INSERT OR IGNORE INTO favorites VALUES(?,?)" if enabled else
                       "DELETE FROM favorites WHERE user_id=? AND product_id=?", (user_id,pid))
            return {"favorite":enabled}

    @app.post("/api/recipes",tags=["Продукты"],response_model=ProductOut)
    def recipe(body:Recipe,user_id:int=Depends(current_user)):
        with connect(database) as db:
            ingredients = [(accessible(db,user_id,x.pid),x.grams) for x in body.items]
            values = [round(sum(p[k]*g for p,g in ingredients)/body.output,2) for k in NUTRIENTS]
            if values[0]>1000 or sum(values[1:])>101:
                raise HTTPException(422,"Проверь массу готового блюда")
            name = body.name.strip()
            if not name:
                raise HTTPException(422,"Укажи название")
            pid = db.execute("""INSERT INTO products(name,search,calories,protein,fat,carbs,source,owner_id)
                              VALUES(?,?,?,?,?,?,'Мой рецепт',?)""",(name,normalized(name),*values,user_id)).lastrowid
            db.execute("INSERT INTO recipes VALUES(?,?)",(pid,body.model_dump_json()))
            return dict(accessible(db,user_id,pid))

    @app.post("/api/copy/{destination}",tags=["Дневник"])
    def copy_meal(destination:date, origin:date, meal:Meal, user_id:int=Depends(current_user)):
        if destination==origin:
            raise HTTPException(422,"Выбери другую дату")
        with connect(database) as db:
            ensure_day(db,destination.isoformat(),user_id)
            n = db.execute("""INSERT INTO user_entries(user_id,date,meal,product_id,name,grams,calories,protein,fat,carbs)
              SELECT user_id,?,meal,product_id,name,grams,calories,protein,fat,carbs FROM user_entries
              WHERE user_id=? AND date=? AND meal=?""",(destination.isoformat(),user_id,origin.isoformat(),meal)).rowcount
            if not n:
                raise HTTPException(404,"В этом приёме пищи нет записей")
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?",(user_id,destination.isoformat()))
            return {"count":n}

    @app.put("/api/weight/{day}",tags=["Профиль"])
    def weight(day:date, kg:float=Query(ge=35,le=350), goal:float|None=Query(None,ge=35,le=350), user_id:int=Depends(current_user)):
        with connect(database) as db:
            db.execute("INSERT OR REPLACE INTO weights VALUES(?,?,?)",(user_id,day.isoformat(),kg))
            if goal is not None:
                db.execute("INSERT OR REPLACE INTO goals VALUES(?,?)",(user_id,goal))
            return {"kg":kg}

    @app.get("/api/templates", tags=["Шаблоны"])
    def templates(user_id: int = Depends(current_user)):
        with connect(database) as db:
            return [dict(id=r["id"], name=r["name"], meal=r["meal"], items=json.loads(r["items"]))
                    for r in db.execute("SELECT * FROM meal_templates WHERE user_id=? ORDER BY id DESC", (user_id,))]

    @app.post("/api/templates", tags=["Шаблоны"])
    def save_template(body: Template, user_id: int = Depends(current_user)):
        with connect(database) as db:
            items = [dict(r) for r in db.execute("""SELECT name,grams,product_id,calories,protein,fat,carbs
                FROM user_entries WHERE user_id=? AND date=? AND meal=? ORDER BY id""",
                (user_id,body.day.isoformat(),body.meal))]
            if not items or not body.name.strip():
                raise HTTPException(422,"Укажи название и выбери заполненный приём пищи")
            cur = db.execute("INSERT INTO meal_templates(user_id,name,meal,items) VALUES(?,?,?,?)",
                             (user_id,body.name.strip(),body.meal,json.dumps(items,ensure_ascii=False)))
            return {"id":cur.lastrowid}

    def append_items(db, uid, day, meal, items):
        ensure_day(db,day,uid)
        db.executemany("""INSERT INTO user_entries(user_id,date,meal,name,grams,product_id,calories,protein,fat,carbs)
          VALUES(:uid,:day,:meal,:name,:grams,:product_id,:calories,:protein,:fat,:carbs)""",
          [dict(item,uid=uid,day=day,meal=meal) for item in items])
        db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?",(uid,day))
        return {"count":len(items)}

    @app.post("/api/templates/{tid}", tags=["Шаблоны"])
    def apply_template(tid:int, day:date, meal:Meal, user_id:int=Depends(current_user)):
        with connect(database) as db:
            row=db.execute("SELECT items FROM meal_templates WHERE user_id=? AND id=?",(user_id,tid)).fetchone()
            if not row:
                raise HTTPException(404,"Шаблон не найден")
            return append_items(db,user_id,day.isoformat(),meal,json.loads(row[0]))

    @app.delete("/api/templates/{tid}", tags=["Шаблоны"])
    def remove_template(tid:int, user_id:int=Depends(current_user)):
        with connect(database) as db:
            db.execute("DELETE FROM meal_templates WHERE id=? AND user_id=?",(tid,user_id))
        return Response(status_code=204)

    @app.put("/api/portions/{pid}",tags=["Продукты"])
    def save_portion(pid:int, body:PortionSize, user_id:int=Depends(current_user)):
        with connect(database) as db:
            accessible(db,user_id,pid)
            db.execute("INSERT OR REPLACE INTO portions VALUES(?,?,?,?)",(user_id,pid,body.unit,body.grams))
            return body

    @app.post("/api/entries/{entry_id}/remove",tags=["Дневник"])
    def remove_temporarily(entry_id:int,user_id:int=Depends(current_user)):
        with connect(database) as db:
            db.execute("DELETE FROM removed_entries WHERE expires<?",(time.time(),))
            row=db.execute("SELECT * FROM user_entries WHERE id=? AND user_id=?",(entry_id,user_id)).fetchone()
            if not row:
                raise HTTPException(404,"Запись не найдена")
            cur=db.execute("INSERT INTO removed_entries(user_id,body,expires) VALUES(?,?,?)",
                           (user_id,json.dumps(dict(row)),time.time()+15))
            db.execute("DELETE FROM user_entries WHERE id=? AND user_id=?",(entry_id,user_id))
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?",(user_id,row["date"]))
            return {"undo":cur.lastrowid}

    @app.post("/api/undo/{key}",tags=["Дневник"])
    def undo_removal(key:int,user_id:int=Depends(current_user)):
        with connect(database) as db:
            row=db.execute("DELETE FROM removed_entries WHERE id=? AND user_id=? AND expires>=? RETURNING body",
                           (key,user_id,time.time())).fetchone()
            if not row:
                raise HTTPException(404,"Время отмены истекло")
            item=json.loads(row[0])
            return append_items(db,user_id,item["date"],item["meal"],[item])

    @app.get("/api/trends",tags=["Статистика"])
    def trends(start:date,end:date,user_id:int=Depends(current_user)):
        if not 0 <= (end-start).days <= 365:
            raise HTTPException(422,"Выбери период до 366 дней")
        with connect(database) as db:
            args=(user_id,start.isoformat(),end.isoformat())
            days = [dict(r) for r in db.execute("""SELECT d.date,d.complete,d.target,d.maintenance,
                coalesce(sum(e.calories),0) food,coalesce(sum(e.protein),0) protein,
                sum(CASE WHEN e.meal='snack' THEN 1 ELSE 0 END) snacks,
                sum(CASE WHEN e.meal='dinner' THEN e.calories ELSE 0 END) dinner,
                (SELECT count(*) FROM user_activities a WHERE a.date=d.date AND a.user_id=d.user_id AND a.kind='workout') workouts,
                coalesce(sum(e.fat),0) fat,coalesce(sum(e.carbs),0) carbs,
                (SELECT coalesce(sum(calories),0) FROM user_activities a WHERE a.date=d.date AND a.user_id=d.user_id) burned
                FROM user_days d LEFT JOIN user_entries e USING(user_id,date)
                WHERE d.user_id=? AND d.date BETWEEN ? AND ? GROUP BY d.date ORDER BY d.date""",args)]
            weights = [dict(r) for r in db.execute("SELECT date,kg FROM weights WHERE user_id=? AND date BETWEEN ? AND ? ORDER BY date",args)]
            goal=db.execute("SELECT kg FROM goals WHERE user_id=?",(user_id,)).fetchone()
            notes = {}
            for row in db.execute("SELECT date,body FROM day_notes WHERE user_id=? AND date BETWEEN ? AND ? ORDER BY date",args):
                notes[row[0]] = DayNote.model_validate_json(row[1]).model_dump(exclude={"text"},exclude_none=True)
            return dict(days=days,weights=weights,noted=list(notes),notes=notes,goal=goal[0] if goal else None)

    @app.get("/api/excel",tags=["Статистика"])
    def export_excel(start:date,end:date,user_id:int=Depends(current_user)):
        """Книга Excel за период. Файл передаётся в Base64."""
        from backend.excel import workbook
        return {"base64":workbook(trends(start,end,user_id))}

    @app.get("/api/monitor",tags=["Администрирование"])
    def monitor(user_id:int=Depends(current_user)):
        with connect(database) as db:
            admin=os.getenv("DIARY_ADMIN_ID")
            if not admin or admin!=str(user_id):
                raise HTTPException(403,"Только для администратора")
            return dict(metrics,seconds=int(time.monotonic()-started),users=db.execute("SELECT count(*) FROM users").fetchone()[0],
                        bytes=Path(database).stat().st_size,version=app.version)

    @app.post("/api/products", status_code=201, tags=["Продукты"], response_model=ProductOut)
    def add_product(body: Product, user_id: int = Depends(current_user)):
        with connect(database) as db:
            values = body.model_dump()
            cursor = db.execute("""INSERT INTO products(name,search,calories,protein,fat,carbs,source,owner_id)
                VALUES (:name,:search,:calories,:protein,:fat,:carbs,'Пользователь',:owner_id)""",
                dict(values, search=normalized(body.name), owner_id=user_id))
            return dict(values, id=cursor.lastrowid, source="Пользователь", source_id=None)

    @app.get("/api/notes/{day}", tags=["Заметки"], response_model=DayNote, response_model_exclude_none=True)
    def read_note(day: date, user_id: int = Depends(current_user)):
        with connect(database) as db:
            row = db.execute("SELECT body FROM day_notes WHERE user_id=? AND date=?",
                             (user_id, day.isoformat())).fetchone()
            return json.loads(row[0]) if row else DayNote()

    @app.put("/api/notes/{day}", tags=["Заметки"], response_model=DayNote, response_model_exclude_none=True)
    def save_note(day: date, body: DayNote, user_id: int = Depends(current_user)):
        """Пустая заметка удаляет запись. Итоги питания и отметка полного дня сохраняются."""
        key = (user_id, day.isoformat())
        body.tags = list(dict.fromkeys(body.tags))
        body.text = body.text.strip()
        with connect(database) as db:
            if body.text or body.tags or any(v is not None for v in (body.sleep,body.quality,body.stress,body.energy,body.hunger)):
                db.execute("INSERT OR REPLACE INTO day_notes(user_id,date,body) VALUES(?,?,?)",
                           (*key, body.model_dump_json()))
            else:
                db.execute("DELETE FROM day_notes WHERE user_id=? AND date=?", key)
        return body

    @app.get("/api/days/{day}", tags=["Дневник"], response_model=DayOut)
    def read_day(day: date, user_id: int = Depends(current_user)):
        with connect(database) as db:
            return serialize_day(db, day.isoformat(), user_id)

    @app.put("/api/days/{day}/status", tags=["Дневник"], response_model=DayOut)
    def set_status(day: date, body: DayStatus, user_id: int = Depends(current_user)):
        with connect(database) as db:
            ensure_day(db, day.isoformat(), user_id)
            db.execute("UPDATE user_days SET complete=? WHERE user_id=? AND date=?", (body.complete, user_id, day.isoformat()))
            return serialize_day(db, day.isoformat(), user_id)

    @app.post("/api/entries", status_code=201, tags=["Дневник"], response_model=EntryOut,
              description="Либо product_id + grams, либо name + КБЖУ всей порции. Изменение снимает отметку полного дня.")
    def add_entry(body: Entry, user_id: int = Depends(current_user)):
        with connect(database) as db:
            day = body.date.isoformat()
            ensure_day(db, day, user_id)
            if body.product_id is not None:
                product = db.execute("SELECT * FROM products WHERE id=? AND ((source_id IS NOT NULL AND owner_id IS NULL) OR owner_id=?)", (body.product_id, user_id)).fetchone()
                if not product:
                    raise HTTPException(404, "Продукт не найден")
                name, nutrients = product["name"], portion(product, body.grams)
            else:
                name, nutrients = body.name, {k: getattr(body, k) for k in NUTRIENTS}
            cursor = db.execute("""INSERT INTO user_entries(user_id,date,meal,product_id,name,grams,calories,protein,fat,carbs)
                VALUES (:user_id,:date,:meal,:product_id,:name,:grams,:calories,:protein,:fat,:carbs)""",
                dict(nutrients, user_id=user_id, date=day, meal=body.meal, product_id=body.product_id, name=name, grams=body.grams))
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?", (user_id, day))
            return dict(db.execute("SELECT * FROM user_entries WHERE id=? AND user_id=?", (cursor.lastrowid, user_id)).fetchone())

    @app.patch("/api/entries/{entry_id}", tags=["Дневник"], response_model=EntryOut)
    def update_entry(entry_id: int, body: EntryUpdate, user_id: int = Depends(current_user)):
        with connect(database) as db:
            row = db.execute("SELECT * FROM user_entries WHERE id=? AND user_id=?", (entry_id, user_id)).fetchone()
            if not row:
                raise HTTPException(404, "Запись не найдена")
            values = dict(row)
            if row["product_id"]:
                if body.grams is None or body.name is not None or any(getattr(body, k) is not None for k in NUTRIENTS):
                    raise HTTPException(422, "Для продукта укажите массу и приём пищи")
                values.update({k: row[k] * body.grams / row["grams"] for k in NUTRIENTS})
                values["grams"] = body.grams
            else:
                if not body.name or not body.name.strip() or any(getattr(body, k) is None for k in NUTRIENTS):
                    raise HTTPException(422, "Укажите название и КБЖУ всей порции")
                values.update(body.model_dump(exclude_none=True))
                values["name"] = body.name.strip()
            values["meal"] = body.meal
            db.execute("""UPDATE user_entries SET meal=:meal,name=:name,grams=:grams,calories=:calories,
                protein=:protein,fat=:fat,carbs=:carbs WHERE id=:id AND user_id=:user_id""", values)
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?", (user_id, row["date"]))
            return values

    @app.delete("/api/entries/{entry_id}", status_code=204, tags=["Дневник"])
    def delete_entry(entry_id: int, user_id: int = Depends(current_user)):
        with connect(database) as db:
            row = db.execute("SELECT date FROM user_entries WHERE id=? AND user_id=?", (entry_id, user_id)).fetchone()
            if not row:
                raise HTTPException(404, "Запись не найдена")
            db.execute("DELETE FROM user_entries WHERE id=? AND user_id=?", (entry_id, user_id))
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?", (user_id, row["date"]))
        return Response(status_code=204)

    @app.post("/api/activities/estimate", tags=["Активность"])
    def estimate_activity(body: ActivityDetails, user_id: int = Depends(current_user)):
        with connect(database) as db:
            return resolve_activity(body, db, user_id)

    @app.post("/api/activities", status_code=201, tags=["Активность"], response_model=ActivityOut,
              description="Ходьба по минутам или шагам: сервер оценивает активные калории по весу и темпу. Также доступен ручной ввод. Только дополнительная нагрузка сверх профиля.")
    def add_activity(body: Activity, user_id: int = Depends(current_user)):
        with connect(database) as db:
            values = resolve_activity(body, db, user_id)
            values['user_id'] = user_id
            values["date"] = body.date.isoformat()
            ensure_day(db, values["date"], user_id)
            cursor = db.execute("""INSERT INTO user_activities(user_id,date,kind,name,minutes,calories,calculation,steps,pace,weight_kg,height_cm,estimated_minutes,distance_km,met)
                VALUES (:user_id,:date,:kind,:name,:minutes,:calories,:calculation,:steps,:pace,:weight_kg,:height_cm,:estimated_minutes,:distance_km,:met)""", values)
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?", (user_id, values["date"]))
            return dict(values, id=cursor.lastrowid)

    @app.patch("/api/activities/{activity_id}", tags=["Активность"], response_model=ActivityOut)
    def update_activity(activity_id: int, body: ActivityDetails, user_id: int = Depends(current_user)):
        with connect(database) as db:
            row = db.execute("SELECT * FROM user_activities WHERE id=? AND user_id=?", (activity_id, user_id)).fetchone()
            if not row:
                raise HTTPException(404, "Активность не найдена")
            values = dict(resolve_activity(body, db, user_id, row), id=activity_id, date=row["date"], user_id=user_id)
            db.execute("""UPDATE user_activities SET kind=:kind,name=:name,minutes=:minutes,calories=:calories,
                calculation=:calculation,steps=:steps,pace=:pace,weight_kg=:weight_kg,height_cm=:height_cm,
                estimated_minutes=:estimated_minutes,distance_km=:distance_km,met=:met WHERE id=:id AND user_id=:user_id""", values)
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?", (user_id, row["date"]))
            return values

    @app.delete("/api/activities/{activity_id}", status_code=204, tags=["Активность"])
    def delete_activity(activity_id: int, user_id: int = Depends(current_user)):
        with connect(database) as db:
            row = db.execute("SELECT date FROM user_activities WHERE id=? AND user_id=?", (activity_id, user_id)).fetchone()
            if not row:
                raise HTTPException(404, "Активность не найдена")
            db.execute("DELETE FROM user_activities WHERE id=? AND user_id=?", (activity_id, user_id))
            db.execute("UPDATE user_days SET complete=0 WHERE user_id=? AND date=?", (user_id, row["date"]))
        return Response(status_code=204)

    @app.get("/api/statistics", tags=["Статистика"], response_model=StatisticsOut)
    def statistics(month: str = Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$"), user_id: int = Depends(current_user)):
        year, month_number = map(int, month.split("-"))
        if not 2000 <= year <= 2100:
            raise HTTPException(422, "Год должен быть от 2000 до 2100")
        with connect(database) as db:
            get_profile(db, user_id)
            dates = db.execute("SELECT date FROM user_days WHERE user_id=? AND substr(date,1,7)=? ORDER BY date", (user_id, month)).fetchall()
            days = [serialize_day(db, r[0], user_id) for r in dates]
        complete = [d for d in days if d["complete"]]
        count = len(complete)
        balance = round(sum(d["balance"] for d in complete), 2)
        activity_sum = round(sum(d["activity_calories"] for d in complete), 2)
        averages = {k: round(sum(d["totals"][k] for d in complete) / count, 2) if count else None for k in NUTRIENTS}
        averages["activity_calories"] = round(activity_sum / count, 2) if count else None
        return {"month": month, "calendar_days": calendar.monthrange(year, month_number)[1],
                "complete_days": count, "days": days, "average": averages,
                "activity_calories": activity_sum if count else None,
                "balance": balance if count else None,
                "fat_equivalent_kg": round(balance / 7700, 3) if count else None}

    # One local process serves both interface and API; Pages can still host the frontend separately.
    app.mount("/", StaticFiles(directory=ROOT / "frontend", html=True), name="interface")
    return app


app = create_app()
