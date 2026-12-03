"""Explicit, local-only import of the old single-user diary into a named account."""
from backend.database import connect


def claim_legacy(path, username):
    with connect(path) as db:
        user = db.execute('SELECT id FROM users WHERE username_key=?', (username.strip().lower(),)).fetchone()
        if not user:
            raise ValueError('Сначала зарегистрируйте этот логин в приложении')
        user_id = user['id']
        if db.execute("SELECT 1 FROM app_meta WHERE key='legacy_claimed_by'").fetchone():
            raise ValueError('Старый дневник уже перенесён; повторный импорт запрещён')
        if db.execute('SELECT 1 FROM user_profiles WHERE user_id=?', (user_id,)).fetchone() or db.execute('SELECT 1 FROM user_days WHERE user_id=?', (user_id,)).fetchone():
            raise ValueError('В аккаунте уже есть данные. Используйте пустой аккаунт, чтобы не перезаписать их')
        profile = db.execute('SELECT body FROM profile WHERE id=1').fetchone()
        if profile:
            db.execute('INSERT INTO user_profiles(user_id,body) VALUES(?,?)', (user_id, profile['body']))
        days = db.execute('SELECT * FROM days').fetchall()
        for day in days:
            db.execute('INSERT INTO user_days(user_id,date,maintenance,target,complete) VALUES(?,?,?,?,?)',
                       (user_id, day['date'], day['maintenance'], day['target'], day['complete']))
        entries = db.execute('SELECT * FROM entries ORDER BY id').fetchall()
        for entry in entries:
            data = dict(entry, user_id=user_id)
            db.execute('''INSERT INTO user_entries(user_id,date,meal,product_id,name,grams,calories,protein,fat,carbs)
              VALUES(:user_id,:date,:meal,:product_id,:name,:grams,:calories,:protein,:fat,:carbs)''', data)
        activities = db.execute('SELECT * FROM activities ORDER BY id').fetchall()
        for activity in activities:
            data = dict(activity, user_id=user_id)
            db.execute('''INSERT INTO user_activities(user_id,date,kind,name,minutes,calories,calculation,steps,pace,weight_kg,height_cm,estimated_minutes,distance_km,met)
              VALUES(:user_id,:date,:kind,:name,:minutes,:calories,:calculation,:steps,:pace,:weight_kg,:height_cm,:estimated_minutes,:distance_km,:met)''', data)
        db.execute('UPDATE products SET owner_id=? WHERE source_id IS NULL AND owner_id IS NULL', (user_id,))
        db.execute("INSERT INTO app_meta(key,value) VALUES('legacy_claimed_by',?)", (str(user_id),))
        return {'username': username, 'days': len(days), 'entries': len(entries), 'activities': len(activities)}
