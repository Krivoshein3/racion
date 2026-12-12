"""Create a separate demo in an unused DB, with no default password."""
import json
import secrets
import sys
from datetime import date,timedelta
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend.auth import hash_password
from backend.database import initialize,connect
from backend.main import ensure_day
from backend.nutrition import portion

path=ROOT/'tmp'/'demo.db'
path.parent.mkdir(exist_ok=True)
path.touch(exist_ok=False)
initialize(path,ROOT/'data'/'products.json')
password=secrets.token_urlsafe(15)
with connect(path) as db:
    db.execute("INSERT INTO users VALUES(1,'demo','demo',?,1)",(hash_password(password),))
    profile=dict(name='Демо · учебные данные',age=27,sex='male',weight=78,height=180,activity='light',goal='lose',target_override=2200)
    db.execute("INSERT INTO user_profiles VALUES(1,?)",(json.dumps(profile),))
    db.execute("INSERT INTO goals VALUES(1,75)")
    for i in range(90):
        day=(date.today()-timedelta(days=i)).isoformat()
        ensure_day(db,day,1)
        stress=1+(7*i)%10
        note=dict(text="",tags=["calm","well"] if stress<6 else ["anxious","tired"],
                  sleep=round(8.7-stress*.23+(i%3)*.2,1),quality=10-stress//2,
                  stress=stress,energy=9-stress//2,hunger=3+i%7)
        db.execute("INSERT INTO day_notes VALUES(1,?,?)",(day,json.dumps(note)))
        if i%2==0:
            db.execute("INSERT INTO weights VALUES(1,?,?)",(day,round(78+i*.03+(i%7)*.09,1)))
        if i%3==0:
            db.execute("INSERT INTO user_activities(user_id,date,kind,name,minutes,calories) VALUES(1,?,'walk','Прогулка',45,165)",(day,))
        for meal,pattern,grams in [('breakfast','Сырники%',200),('lunch','Борщ%',350),('lunch','Котлеты%',165),('dinner','Плов%',350),('snack','Блины%',125)]:
            group=db.execute("SELECT * FROM products WHERE name LIKE ? AND source_id LIKE 'dish-%'",(pattern,)).fetchall()
            product=group[i%len(group)]
            g=grams+(i%5)*8
            db.execute("""INSERT INTO user_entries(user_id,date,meal,product_id,name,grams,calories,protein,fat,carbs)
              VALUES(1,?,?,?,?,?,?,?,?,?)""",(day,meal,product['id'],product['name'],g,*portion(product,g).values()))
        db.execute("UPDATE user_days SET complete=? WHERE date=?",(int(i%11!=0),day))
print("demo",password)
