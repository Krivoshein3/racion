const measures = {
  sleep:['Сон','ч'],quality:['Качество сна','из 10'],stress:['Стресс','из 10'],
  energy:['Энергия','из 10'],hunger:['Голод','из 10']
};
const metrics = {
  food:['Питание','ккал'],burned:['Активность','ккал'],balance:['Дефицит (+) / избыток (−)','ккал'],
  protein:['Белки','г'],fat:['Жиры','г'],carbs:['Углеводы','г'],snacks:['Записи перекусов','шт.'],
  dinner:['Ужин','ккал'],kg:['Вес','кг'],...measures
};
const isoDay = (d,n=0)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
const fmtDate = d=>d.split('-').reverse().join('.');
const mean = xs=>xs.length?xs.reduce((s,x)=>s+x,0)/xs.length:null;
const numeric = (rows,k)=>rows.map(d=>d[k]).filter(Number.isFinite);
const weekday = d=>(new Date(d).getUTCDay()+6)%7;
const names=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];

export function summaryRows(r) {
  const byDate=new Map();
  function add(date,obj) {byDate.set(date,{...byDate.get(date),date,...obj});}
  for(const d of r.days) if(d.complete) add(d.date,{...d,balance:d.maintenance+d.burned-d.food});
  for(const w of r.weights) add(w.date,{kg:w.kg});
  for(const [date,note] of Object.entries(r.notes||{})) add(date,{...note});
  return [...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export function fit(pairs) {
  const n=pairs.length;
  if(n<2) return null;
  const x=mean(pairs.map(p=>p[0])), y=mean(pairs.map(p=>p[1]));
  let xx=0,yy=0,xy=0;
  for(const [a,b] of pairs){xx+=(a-x)**2;yy+=(b-y)**2;xy+=(a-x)*(b-y);}
  if(!xx) return null;
  const slope=xy/xx;
  const line=t=>y+slope*(t-x);
  const residual=Math.sqrt(Math.max(0,yy-slope*xy)/Math.max(1,n-2));
  return {r:yy?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null,line,
    spread:t=>2*residual*Math.sqrt(1+1/n+(t-x)**2/xx)};
}
export function smoothWeight(weights) {
  return weights.map(w=>{
    const week=weights.filter(x=>x.date>=isoDay(w.date,-6)&&x.date<=w.date);
    return {...w,rolling:mean(week.map(x=>x.kg)),count:week.length};
  });
}
export function forecast(weights) {
  if(weights.length<8) return null;
  const end=weights.at(-1).date;
  const sample=weights.filter(w=>w.date>=isoDay(end,-27));
  if(sample.length<8||sample[0].date>isoDay(end,-13)) return null;
  const model=fit(sample.map(w=>[(Date.parse(w.date)-Date.parse(end))/86400000,w.kg]));
  if(!model) return null;
  const points=Array.from({length:8},(_,i)=>({date:isoDay(end,i),mid:model.line(i),lo:model.line(i)-model.spread(i),hi:model.line(i)+model.spread(i)}));
  return {points,n:sample.length};
}

export function noteScores($) {
  $('#note-text').closest('label').insertAdjacentHTML('beforebegin',`<div class="measures">${Object.entries(measures).map(([k,[name]])=>
    `<label>${name}${k==='sleep'?', ч':''}${k==='sleep'?'<input id="score-sleep" type="number" min="0" max="24" step="any" placeholder="7,5">':
    `<select id="score-${k}"><option value="">—</option>${Array.from({length:10},(_,i)=>`<option>${i+1}</option>`).join('')}</select>`}</label>`).join('')}</div>
    <p class="form-note">1 — минимум, 10 — максимум. Оставь пустым, если не помнишь. Сон относится к ночи перед этим днём.</p>`);
  const keys=Object.keys(measures);
  return {
    read:()=>Object.fromEntries(keys.filter(k=>$('#score-'+k).value!=='').map(k=>[k,Number($('#score-'+k).value)])),
    fill:v=>keys.forEach(k=>{ $('#score-'+k).value=v[k]??''; }),
    describe:v=>keys.filter(k=>Number.isFinite(v[k])).map(k=>metrics[k][0]+' '+v[k]+' '+metrics[k][1]).join(' · ')
  };
}

export function analysisUI({$,state,number,localDate,busy},groups) {
  const today=localDate();
  const api=(a,b)=>state.api(`/api/trends?start=${a}&end=${b}`);
  const val=(v,unit='')=>Number.isFinite(v)?number(v)+' '+unit:'—';
  const signed=x=>(x>0?'+':'')+number(x);
  const options=(set,key)=>Object.entries(set).map(([k,v])=>`<option value="${k}" ${k===key?'selected':''}>${v[0]}</option>`).join('');
  const moods=groups['Настроение'], health=groups['Самочувствие'];
  const tags=(row,dict)=>(row.tags||[]).filter(t=>dict[t]).map(t=>dict[t]);
  const moodTop=rows=>{
    const counts=Object.entries(moods).map(([k,name])=>[name,rows.filter(r=>r.tags?.includes(k)).length]).sort((a,b)=>b[1]-a[1]);
    return counts[0][1]?counts.filter(x=>x[1]===counts[0][1]).map(x=>x[0]).join(', '):'—';
  };
  let data=[], compareId=0, weekId=0;
  $('#report').insertAdjacentHTML('afterend',`<section class="study">
    <h2>Наблюдения</h2><p class="form-note">За выбранный период. В расчётах питания только завершённые дни. Совпадения не доказывают причину.</p>
    <div id="findings"></div>
    <details open><summary>Что связано между собой?</summary>
      <div class="tools"><label>Сопоставить<select id="factor">${options({...metrics,weekday:['День недели'],mood:['Настроение'],health:['Самочувствие']},'sleep')}</select></label>
      <label>С показателем<select id="outcome">${options(metrics,'food')}</select></label></div><div id="relation"></div>
    </details>
    <details id="compare-box"><summary>Сравнить два периода</summary>
      <p class="form-note" id="period-a"></p>
      <div class="tools"><label>Второй период с<input id="other-a" type="date"></label><label>по<input id="other-b" type="date"></label>
      <button id="compare-now">Сравнить</button></div><div id="difference"></div>
    </details>
  </section>`);
  $('#statistics .page-heading').insertAdjacentHTML('afterend',`<details class="panel extra" id="weekly"><summary>Итоги недели</summary><div id="digest"></div></details>`);
  $('#monthCaption').insertAdjacentHTML('beforebegin',`<label class="heat-select">Календарь привычек<select id="heat">${options({normal:['Заполнение дневника'],...metrics,mood:['Настроение'],health:['Самочувствие']},'normal')}</select></label>`);
  function observations(rows) {
    const cards=[];
    const complete=rows.filter(d=>d.complete);
    function compare(label,subset,test,k,yes,no) {
      const known=subset.filter(d=>Number.isFinite(d[k]));
      const a=known.filter(test),b=known.filter(d=>!test(d));
      if(Math.min(a.length,b.length)<3) return;
      const x=mean(numeric(a,k)),y=mean(numeric(b,k));
      cards.push(`<article><b>${label}</b><strong>${signed(x-y)} ${metrics[k][1]}/день</strong>${yes} · ${number(x)} (${a.length} дн.)<br>${no} · ${number(y)} (${b.length} дн.)</article>`);
    }
    compare('Выходные и будни',complete,d=>weekday(d.date)>4,'food','Выходные','Будни');
    const hours=numeric(complete,'sleep').sort((a,b)=>a-b);
    const mid=hours[Math.floor(hours.length/2)];
    compare('Сон и питание',complete.filter(d=>Number.isFinite(d.sleep)),d=>d.sleep<mid,'food','Сон менее '+number(mid)+' ч','От '+number(mid)+' ч');
    compare('Стресс и перекусы',complete.filter(d=>Number.isFinite(d.stress)),d=>d.stress>=6,'snacks','Стресс 6–10','Стресс 1–5');
    const ratio=complete.filter(d=>d.food>0).map(d=>100*d.dinner/d.food);
    if(ratio.length>=3) cards.push(`<article><b>Доля ужина</b><strong>${number(mean(ratio))}%</strong>Средняя доля калорий ужина за ${ratio.length} дн. Перекусы отдельно.</article>`);
    const weights=rows.filter(d=>Number.isFinite(d.kg));
    if(weights.length>=4) {
      const end=weights.at(-1).date;
      const early=weights.filter(d=>d.date>=isoDay(end,-27)&&d.date<=isoDay(end,-21)),late=weights.filter(d=>d.date>=isoDay(end,-6));
      if(early.length>=2&&late.length>=2) cards.push(`<article><b>Вес за четыре недели</b><strong>${signed(mean(numeric(late,'kg'))-mean(numeric(early,'kg')))} кг</strong>Средние первой и последней недели · ${early.length} и ${late.length} замеров</article>`);
    }
    $('#findings').innerHTML=cards.join('')||'<p class="form-note">Для сравнения нужно минимум по три дня в каждой группе. Заполняй оценки и отмечай полные дни.</p>';
  }
  function relation() {
    const x=$('#factor').value,y=$('#outcome').value,box=$('#relation');
    if(x===y){box.textContent='Выбери два разных показателя.';return;}
    const valid=data.filter(d=>Number.isFinite(d[y]));
    const [label,unit]=metrics[y];
    if(!metrics[x]) {
      const dict=x==='weekday'?names:Object.values(x==='mood'?moods:health);
      const groups=dict.map(name=>{
        const entries=valid.filter(d=>x==='weekday'?names[weekday(d.date)]===name:tags(d,x==='mood'?moods:health).includes(name));
        return {name,n:entries.length,v:mean(numeric(entries,y))};
      }).filter(g=>g.n);
      const high=Math.max(1,...groups.map(g=>Math.abs(g.v)));
      box.innerHTML=groups.length?`<p>${label} · среднее за день</p>${groups.map(g=>`<div class="mean-row"><span>${g.name} · ${g.n} дн.</span><i style="--pct:${100*Math.abs(g.v)/high}%;--bar:${g.v<0?'#ffacbd':'#c6a9ff'}"></i><b>${val(g.v,unit)}</b></div>`).join('')}<small>${x==='weekday'?'':'При нескольких отметках день входит в каждую выбранную группу.'}</small>`:'Пока нет общих дат с этими показателями.';
      return;
    }
    const pairs=valid.filter(d=>Number.isFinite(d[x]));
    const model=fit(pairs.map(d=>[d[x],d[y]]));
    const r=pairs.length>=7?model?.r:null;
    const axis=k=>{
      const a=numeric(pairs,k),lo=Math.min(...a),hi=Math.max(...a);
      return {lo,hi,pos:v=>hi===lo?50:(v-lo)*100/(hi-lo)};
    };
    const a=axis(x),b=axis(y);
    box.innerHTML=`<p>Общих дат · ${pairs.length} ${r!=null?' · Корреляция Пирсона r = '+r.toFixed(2):pairs.length<7?' · Для корреляции нужно 7 пар':' · Один показатель постоянный'}</p>
    ${pairs.length?`<small>↑ ${label}, ${unit}</small><div class="scatter">
    <small>${number(b.hi)}</small><small>${number(b.lo)}</small>
    ${pairs.map(d=>`<button data-date="${d.date}" data-info="${fmtDate(d.date)}&#10;${metrics[x][0]} · ${val(d[x],metrics[x][1])}&#10;${label} · ${val(d[y],unit)}" aria-label="${fmtDate(d.date)}, ${d[x]}, ${d[y]}" style="left:${a.pos(d[x])}%;bottom:${b.pos(d[y])}%"></button>`).join('')}</div>
    <div class="scale-end"><span>${number(a.lo)}</span>${metrics[x][0]}, ${metrics[x][1]} →<span>${number(a.hi)}</span></div>`:''}
    <p class="form-note">Одна точка — одна дата. r от −1 до +1 описывает линейную связь. При малом числе дат результат неустойчив.</p>`;
  }
  $('#factor').onchange=$('#outcome').onchange=relation;
  function difference(a,b) {
    const fields=Object.entries(metrics);
    return `<div class="compare-scroll"><table><thead><tr><th>В среднем</th><th>A</th><th>Б</th><th>Б − А</th></tr></thead><tbody>
    ${fields.map(([k,[label,unit]])=>{
      const av=numeric(a,k),bv=numeric(b,k),x=mean(av),y=mean(bv);
      return `<tr><td>${label}, ${unit}</td><td>${val(x)} <small>${av.length} дн.</small></td><td>${val(y)} <small>${bv.length} дн.</small></td>
      <td>${x==null||y==null?'—':signed(y-x)+(x>0&&k!=='kg'&&k!=='balance'?' ('+signed(100*(y-x)/x)+'%)':'')}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  let active;
  function overlay() {
    const k=$('#compare-key').value;
    const a=active,b=active.other;
    const size=p=>Math.round((Date.parse(p.b)-Date.parse(p.a))/86400000)+1;
    const n=Math.max(size(a),size(b));
    const all=[...numeric(a.rows,k),...numeric(b.rows,k)];
    const low=Math.min(...all),high=Math.max(...all);
    const series=[a,b].map((p,i)=>{
      const points=p.rows.filter(d=>Number.isFinite(d[k])).map(d=>{
        const dx=(Date.parse(d.date)-Date.parse(p.a))/86400000;
        const x=10+580*dx/Math.max(1,n-1),y=high===low?70:126-110*(d[k]-low)/(high-low);
        return {x,y,d,dx};
      });
      return `<g stroke="${i?'#62e3cd':'#d4afff'}"><polyline fill="none" stroke-width="2" stroke-dasharray="${i?'6 4':'none'}" points="${points.map(v=>v.x+','+v.y).join(' ')}"/>${points.map(v=>`<circle cx="${v.x}" cy="${v.y}" r="3" data-info="${i?'Б':'А'} · ${fmtDate(v.d.date)} · ${val(v.d[k],metrics[k][1])}"/>`).join('')}</g>`;
    });
    $('#overlay').innerHTML=all.length?`<div class="compare-lines"><small>${number(high)}</small><small>${number(low)}</small><svg viewBox="0 0 600 140" preserveAspectRatio="none">${series.join('')}</svg></div><small>Дни 1–${n} от начала периода · А сплошная, Б пунктир · ${metrics[k][1]}</small>`:'Нет измерений.';
  }
  $('#compare-now').onclick=e=>busy(e.currentTarget,async()=>{
    const a=$('#other-a').value,b=$('#other-b').value,id=++compareId;
    if(!active||!a||!b||b<a||Date.parse(b)-Date.parse(a)>365*86400000) throw Error('Укажи период от 1 до 366 дней');
    const rows=summaryRows(await api(a,b));
    if(id!==compareId) return;
    active.other={a,b,rows};
    $('#difference').innerHTML=`<p>Б · ${fmtDate(a)} — ${fmtDate(b)}</p><select aria-label="Сравнить на графике" id="compare-key">${options(metrics,'food')}</select><div id="overlay"></div>`+difference(data,rows);
    $('#compare-key').onchange=overlay;
    overlay();
  });
  async function weekly() {
    const id=++weekId;
    const sunday=isoDay(today,-((weekday(today)+1)%7));
    const from=isoDay(sunday,-6);
    const r=summaryRows(await api(isoDay(from,-7),sunday));
    if(weekId!==id) return;
    const now=r.filter(d=>d.date>=from),before=r.filter(d=>d.date<from);
    const days=now.filter(d=>d.complete);
    const detail=['food','protein','burned','sleep','stress','kg'].map(k=>{
      const a=numeric(now,k),b=numeric(before,k),x=mean(a),y=mean(b);
      return `<div><small>${metrics[k][0]} · ${a.length} дн.</small><b>${val(x,metrics[k][1])}</b><small>${x!=null&&y!=null?signed(x-y)+' к прошлой неделе':'Сравнения пока нет'}</small></div>`;
    });
    const sum=k=>days.reduce((s,d)=>s+d[k],0);
    $('#digest').innerHTML=`<p>${fmtDate(from)} — ${fmtDate(sunday)} · заполнено ${days.length} из 7 дней</p><div class="week-stat">${detail.join('')}</div>
    <p>${days.length?`Расчётный ${sum('balance')>=0?'дефицит':'избыток'} · ${number(Math.abs(sum('balance')))} ккал. Активность · ${number(sum('burned'))} ккал. Тренировок · ${sum('workouts')}.`:'Пока нет полных дней.'}</p>Частое настроение · ${moodTop(now)}`;
  }
  let calendar;
  function heat() {
    if(!calendar) return;
    const {result,base}=calendar;
    const key=$('#heat').value;
    const rows=summaryRows(result);
    const vals=numeric(rows,key);
    const high=Math.max(1,...vals.map(Math.abs));
    const buttons=document.querySelectorAll('#monthCaption [data-date]');
    buttons.forEach((b,i)=>{
      b.innerHTML=base[i].html;
      b.title=base[i].title;
      b.style.removeProperty('--shade');
      if(key!=='normal'){
        const day=rows.find(d=>d.date===b.dataset.date)||{};
        const icons=key==='mood'||key==='health';
        const list=icons?tags(day,key==='mood'?moods:health):[];
        const value=day[key];
        const exists=icons?list.length:Number.isFinite(value);
        const text=icons?list.map(t=>t.split(' ')[0]).join(''):number(value);
        b.title=fmtDate(b.dataset.date)+' · '+(!exists?'Нет данных':icons?list.join(', '):val(value,metrics[key][1]));
        b.innerHTML=`<span>${+b.dataset.date.slice(-2)}</span><strong>${exists?text:'·'}</strong>`;
        if(exists) b.style.setProperty('--shade',`rgba(${value<0?'244,136,157':'161,121,242'},${icons ? .28:.12+.58*Math.abs(value)/high})`);
      }
      b.setAttribute('aria-label',b.title);
    });
    $('#heat-key').textContent=key==='normal'?'Бирюзовый — день заполнен · розовый — выше цели · серый — не завершён':
      (metrics[key]?metrics[key].join(', ')+' · насыщенность по величине'+(key==='balance'?' · розовый — избыток':''):'Отметки из заметок')+' · точка — нет данных';
  }
  $('#heat').onchange=heat;
  return {
    calendar(result){calendar={result,base:[...document.querySelectorAll('#monthCaption [data-date]')].map(b=>({html:b.innerHTML,title:b.title}))};heat();},
    weekly,
    clear(){++compareId;data=[];active=null;for(const id of ['#findings','#relation','#difference','#period-a']) $(id).innerHTML='';},
    reset(){this.clear();++weekId;calendar=null;$('#digest').innerHTML='';},
    update(r,a,b) {
      data=summaryRows(r);
      active={a,b,rows:data};
      observations(data);relation();
      $('#period-a').textContent='А · '+fmtDate(a)+' — '+fmtDate(b)+' · основной период выше';
      $('#other-b').value=isoDay(a,-1);
      $('#other-a').value=isoDay(a,-1-Math.round((Date.parse(b)-Date.parse(a))/86400000));
    }
  };
}
export function mealTools({$,state,busy,notify,esc,number,loadDay,renderSelected,searchProducts}) {
  const meal=$('#food-meal'),grams=$('#portion-grams');
  const error=$('#food-error');
  let previous=null,serial=0;
  const units={'шт.':70,'ломтик':30,'стакан':250,'тарелка':300,'ч. л.':5,'ст. л.':15,'мл':1,'порция':100};
  grams.closest('label').insertAdjacentHTML('beforebegin',`<div id="serving" hidden>
    <div class="tools"><label>Единица<select id="unit"><option value="">Граммы</option>${Object.keys(units).map(u=>`<option>${u}</option>`).join('')}</select></label>
    <label id="qty-field" hidden>Количество<input id="qty" type="number" step="any" min="0.001"></label></div>
    <div id="conversion" hidden><div class="tools"><label>Граммов в единице<input type="number" id="unit-size" min="0.001" max="10000" step="any"></label>
    <button type="button" id="remember-unit">Запомнить</button></div><small>Масса приблизительная. Уточни по весам или упаковке, особенно для жидкостей.</small></div></div>`);
  const unit=$('#unit'),qty=$('#qty'),size=$('#unit-size');
  function calculate() {
    if(!unit.value) return;
    grams.value=Math.round(+qty.value*+size.value*10)/10;
    renderSelected();
  }
  function changeUnit() {
    const active=!!unit.value;
    $('#qty-field').hidden=$('#conversion').hidden=!active;
    qty.disabled=size.disabled=!active;
    grams.readOnly=active;
    if(active) {
      size.value=state.selected?.unit===unit.value?state.selected.unit_grams:units[unit.value];
      qty.value=unit.value==='мл'?200:1;
      calculate();
    }
  }
  unit.onchange=changeUnit;
  qty.oninput=size.oninput=calculate;
  $('#remember-unit').onclick=e=>busy(e.currentTarget,async()=>{
    const p=state.selected;
    const r=await state.api('/api/portions/'+p.id,'PUT',{unit:unit.value,grams:+size.value});
    p.unit=r.unit;p.unit_grams=r.grams;
    if(state.selected===p) $('#remember-unit').textContent='Сохранено ✓';
  },error);
  function portion(p) {
    if(p===previous&&p) return;
    previous=p;
    $('#serving').hidden=!p;
    $('#remember-unit').textContent='Запомнить';
    unit.value=(!state.editing&&p?.unit)||'';
    changeUnit();
  }
  $('#product-search').addEventListener('input',()=>portion(null));
  meal.onchange=()=>{
    if(!state.editing&&state.mode==='search'&&!state.selected) searchProducts().catch(err=>error.textContent=err.message);
  };
  $('#meals').insertAdjacentHTML('afterend',`<details id="templates" class="extra panel"><summary>Мои шаблоны приёмов пищи</summary>
    <p class="form-note">Сохрани состав выбранного приёма за этот день. При добавлении шаблона каждую позицию можно изменить отдельно.</p>
    <div class="tools"><select aria-label="Приём для шаблона" id="template-meal">${meal.innerHTML}</select><input id="template-name" maxlength="64" placeholder="Например, перед парами"><button id="template-save">Сохранить шаблон</button></div>
    <div id="template-list"></div><p class="error-text" id="template-error"></p></details>`);
  const target=$('#template-meal'),list=$('#template-list'),issue=$('#template-error');
  async function refresh() {
    const id=++serial;
    const templates=await state.api('/api/templates');
    if(id!==serial) return;
    list.innerHTML=templates.filter(t=>t.meal===target.value).map(t=>`<div class="template-item"><b>${esc(t.name)} · ${number(t.items.reduce((s,x)=>s+x.calories,0))} ккал</b>
      <p>${t.items.map(x=>esc(x.name)+(x.grams?' · '+number(x.grams)+' г':'')).join(', ')}</p>
      <div class="tools"><button data-apply="${t.id}">＋ Добавить</button><button data-drop="${t.id}">Удалить шаблон</button></div></div>`).join('')||'<p class="form-note">Для этого приёма пока нет шаблонов.</p>';
  }
  function show() {refresh().catch(err=>issue.textContent=err.message);}
  $('#templates').ontoggle=()=>{if($('#templates').open) show();};
  target.onchange=show;
  $('#template-save').onclick=e=>busy(e.currentTarget,async()=>{
    await state.api('/api/templates','POST',{meal:target.value,name:$('#template-name').value.trim(),day:state.day.date});
    $('#template-name').value='';
    await refresh();
  },issue);
  list.onclick=e=>{
    const b=e.target.closest('button');
    if(!b) return;
    busy(b,async()=>{
      if(b.dataset.apply){
        const r=await state.api(`/api/templates/${b.dataset.apply}?day=${state.day.date}&meal=${target.value}`,'POST');
        await loadDay();notify('Добавлено записей · '+r.count);
      } else if(b.dataset.drop&&confirm('Удалить шаблон? Записи в дневнике останутся.')){
        await state.api('/api/templates/'+b.dataset.drop,'DELETE');await refresh();
      }
    },issue);
  };
  document.body.insertAdjacentHTML('beforeend','<div id="undo-box" role="status"></div>');
  async function removeEntry(id) {
    const user=state.user;
    const r=await state.api('/api/entries/'+id+'/remove','POST');
    if(user!==state.user) return;
    const row=document.createElement('div');
    row.innerHTML='Запись удалена <button>Отменить ↶</button>';
    $('#undo-box').append(row);
    const timer=setTimeout(()=>row.remove(),5000);
    row.querySelector('button').onclick=e=>busy(e.currentTarget,async()=>{
      clearTimeout(timer);
      try {
        await state.api('/api/undo/'+r.undo,'POST');
        if(user===state.user) await loadDay();
      } finally {row.remove();}
    });
    await loadDay();
  }
  return {portion,removeEntry,resetMeals(){
    ++serial;previous=null;list.innerHTML='';issue.textContent='';
    $('#templates').open=false;$('#template-name').value='';$('#undo-box').innerHTML='';
  }};
}
