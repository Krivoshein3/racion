export function shift(date,n) {
  const d=new Date(date+'T12:00:00Z');
  d.setUTCDate(d.getUTCDate()+n);
  return d.toISOString().slice(0,10);
}

export function trends({state,$,busy,number,showTab,localDate,notify}) {
  let seq=0, weekSeq=0, current, previous, timer;
  const today=localDate();
  const get=(a,b)=>state.api(`/api/trends?start=${a}&end=${b}`);
  const open=date=>busy($('#day'),async()=>{ $('#day').value=date; await showTab('diary'); });
  $('#diary .page-heading').insertAdjacentHTML('afterend','<div id="week" class="calendar"></div>');
  $('#profile').insertAdjacentHTML('beforeend',`<article class="panel extra" id="weightPanel"><h2>История веса</h2>
    <p class="form-note">Замеры для графика. Для пересчёта нормы измени вес в профиле выше.</p>
    <div class="tools"><label>Дата<input type="date" id="weighed" value="${today}"></label>
    <label>Вес, кг<input id="kg" type="number" step=".1"></label>
    <label>Цель, кг<input id="goalKg" type="number" step=".1"></label><button id="weigh">Записать</button></div><div id="history"></div></article>
    <article id="monitor" class="panel extra" hidden></article>`);
  $('#statistics-content').insertAdjacentHTML('beforebegin',`<article class="panel extra">
    <h2>Динамика за период</h2><div class="tools">
    <button id="seven">7 дней</button><button id="monthly">Месяц</button><button id="annual">Год</button>
    <input type="date" id="from" aria-label="Начало"><input type="date" id="until" aria-label="Конец">
    <button id="apply">Показать</button><button id="csv">CSV ↓</button><button id="excel">Excel ↓</button></div>
    <div id="report"></div></article><h2 id="monthCaption"></h2>`);
  const weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
  function cell(date,d,active=false,label='') {
    const net=d?d.food-d.burned:0;
    const percent=d?Math.min(100,Math.max(0,100*net/d.target)):0;
    const color=!d?'transparent':!d.complete?'#aa91bb':net>d.target?'#ff859e':'#64e1c4';
    const title=date+(d?` · ${number(net)} из ${number(d.target)} ккал · ${d.complete?'заполнен':'не завершён'}`:' · без записей');
    return `<button data-date="${date}" aria-label="${title}" title="${title}" class="${active?'chosen':''}">${label}<b style="--pct:${percent}%;--tone:${color}"><span>${+date.slice(-2)}</span></b></button>`;
  }
  async function week(day) {
    const request=++weekSeq;
    const a=shift(day.date,-3);
    $('#origin').value=shift(day.date,-1);
    try {
      const r=await get(a,shift(a,6));
      if (request!==weekSeq) return;
      $('#week').innerHTML=Array.from({length:7},(_,i)=>{
        const date=shift(a,i);
        return cell(date,r.days.find(d=>d.date===date),i===3,weekdays[(new Date(date).getUTCDay()+6)%7]);
      }).join('');
    } catch { if(request===weekSeq) $('#week').innerHTML=''; }
  }
  function chart(values,keys,goal=null,kg=false) {
    if (!values.length) return '<p class="form-note">Нет данных за период</p>';
    const colors=['#c8acff','#62e3cd','#ffa995'];
    const all=values.flatMap(v=>Object.keys(keys).map(k=>v[k]));
    if (goal) all.push(goal);
    const min=kg?Math.min(...all)-1:0;
    const max=Math.max(...all)+1;
    const y=n=>126-(n-min)/(max-min)*110;
    const first=Date.parse(values[0].date);
    const x=v=>14+570*(Date.parse(v.date)-first)/(Date.parse(values.at(-1).date)-first||1);
    const labels=Object.entries(keys);
    return `<div class="tools">${labels.map(([,label],i)=>`<span style="color:${colors[i]}">● ${label}</span>`).join('')}${goal?' · Цель '+goal+' кг':''}</div>
    <svg class="trend" viewBox="0 0 600 140" preserveAspectRatio="none">
    ${[16,71,126].map(n=>`<path stroke="#ffffff20" d="M0 ${n}h600"/>`).join('')}
    ${goal?`<path stroke="#64e1c4" stroke-dasharray="6 4" d="M0 ${y(goal)}h600"/>`:''}
    ${labels.map(([k],i)=>`<polyline stroke="${colors[i]}" stroke-width="2.5" fill="none" points="${values.map(v=>x(v)+','+y(v[k])).join(' ')}"/>`).join('')}
    ${values.map(v=>`<g data-date="${v.date}" data-info="${v.date} · ${labels.map(([k,l])=>l+' '+number(v[k],1)).join(' · ')}">
    ${labels.map(([k],i)=>`<circle cx="${x(v)}" cy="${y(v[k])}" r="${values.length>70?1.7:4}" fill="${colors[i]}"/>`).join('')}
    <rect x="${x(v)-Math.min(9,280/values.length)}" y="0" height="140" width="${Math.min(18,560/values.length)}" fill="transparent"/></g>`).join('')}</svg>
    <p class="form-note">${values[0].date} → ${values.at(-1).date} · ${labels.map(([k,l])=>l+' '+number(values.at(-1)[k],1)).join(' · ')}</p>`;
  }
  for(const id of ['#report','#history','#week']) {
    $(id).onclick=e=>{const el=e.target.closest('[data-date]'); if(el) open(el.dataset.date);};
    $(id).onpointerover=e=>{const g=e.target.closest('[data-info]'); if(g) g.closest('svg').nextElementSibling.textContent=g.dataset.info;};
  }
  async function history() {
    const id=state.user?.id, api=state.api;
    const r=await get(shift(today,-365),today);
    if(id!==state.user?.id||api!==state.api) return;
    $('#goalKg').value=r.goal||'';
    $('#history').innerHTML=chart(r.weights,{kg:'Вес, кг'},r.goal,true);
  }
  $('#weigh').onclick=e=>busy(e.currentTarget,async()=>{
    const goal=$('#goalKg').value;
    if(!$('#kg').value || !$('#weighed').value || $('#weighed').value>today) throw Error('Укажи вес и дату не позже сегодняшней');
    await state.api(`/api/weight/${$('#weighed').value}?kg=${$('#kg').value}${goal?'&goal='+goal:''}`,'PUT');
    await history();
    notify('Замер сохранён');
  });
  async function report(a,b,compare) {
    const id=++seq;
    current=null;
    $('#from').value=a;
    $('#until').value=b;
    $('#report').innerHTML='<p class="loading">Собираем данные…</p>';
    try {
      const [r,prev]=await Promise.all([get(a,b),compare?get(...compare):null]);
      if(id!==seq) return;
      current={...r,a,b};
      const days=r.days.filter(d=>d.complete);
      const avg=(arr,f)=>arr.reduce((s,d)=>s+f(d),0)/arr.length;
      const old=prev?.days.filter(d=>d.complete);
      const delta=old?.length&&days.length?avg(days,d=>d.food)-avg(old,d=>d.food):null;
      const deficit=avg(days,d=>d.maintenance+d.burned-d.food);
      $('#report').innerHTML=`<p>Полных дней — ${days.length}${days.length?' · Средний '+(deficit>=0?'дефицит ':'избыток ')+number(Math.abs(deficit))+' ккал/день':''}</p>
      ${delta===null?'':`<p>Питание к прошлому месяцу · ${delta>0?'+':''}${number(delta)} ккал/день</p>`}
      ${chart(days,{food:'Съедено, ккал',burned:'Активность, ккал'})}
      ${chart(days,{protein:'Белки, г',fat:'Жиры, г',carbs:'Углеводы, г'})}
      ${r.weights.length?chart(r.weights,{kg:'Вес, кг'},r.goal,true):''}
      <small>Графики питания учитывают только полные дни. Нажми на точку, чтобы открыть день.</small>`;
    } catch(e) { if(id===seq) $('#report').textContent=e.message; }
  }
  function month(value) {
    const a=value+'-01';
    const end=first=>shift(shift(first,32).slice(0,7)+'-01',-1);
    previous=[a,end(a),[shift(a,-1).slice(0,7)+'-01',shift(a,-1)]];
    report(...previous);
    $('#monthCaption').textContent='Итоги месяца · '+value;
    get(a,end(a)).then(r=>{
      if(previous?.[0]!==a) return;
      $('#monthCaption').innerHTML=`Итоги месяца · ${value}<div class="calendar">${weekdays.map(x=>'<small>'+x+'</small>').join('')}${'<i></i>'.repeat((new Date(a).getUTCDay()+6)%7)}${Array.from({length:+end(a).slice(-2)},(_,i)=>cell(shift(a,i),r.days.find(d=>d.date===shift(a,i)))).join('')}</div><p class="form-note">Бирюзовый — день заполнен · розовый — выше цели · серый — не завершён</p>`;
    }).catch(()=>{});
  }
  $('#monthCaption').onclick=e=>{ const el=e.target.closest('[data-date]'); if(el) open(el.dataset.date); };
  $('#seven').onclick=()=>report(shift(today,-6),today);
  $('#annual').onclick=()=>report(shift(today,-364),today);
  $('#monthly').onclick=()=>previous&&report(...previous);
  $('#apply').onclick=()=>report($('#from').value,$('#until').value);
  $('#excel').onclick=e=>busy(e.currentTarget,async()=>{
    if(!current) throw Error('Выбери период');
    const range=current;
    const file=await state.api(`/api/excel?start=${range.a}&end=${range.b}`);
    if (range!==current) return;
    const link=document.createElement('a');
    link.download=`Рацион_${range.a}_${range.b}.xlsx`;
    link.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  });
  $('#csv').onclick=()=>{
    if(!current) return;
    const rows=[['Дата','Полный день','Съедено','Активность','Баланс','Цель','Белки','Жиры','Углеводы','Вес']];
    const dates=new Set([...current.days,...current.weights].map(v=>v.date));
    for (const date of [...dates].sort()) {
      const d=current.days.find(v=>v.date===date);
      rows.push([date,...(d?[d.complete?'Да':'Нет',d.food,d.burned,d.food-d.burned,d.target,d.protein,d.fat,d.carbs]:Array(8).fill('')),current.weights.find(w=>w.date===date)?.kg??'']);
    }
    const csv=rows.map(row=>row.map(v=>typeof v==='number'?String(+v.toFixed(2)).replace('.',','):v).join(';')).join('\r\n');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
    a.download='Рацион.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  function account(id,active) {
    history().catch(()=>{});
    async function refresh() {
      const m=await state.api('/api/monitor');
      if(id!==active()) return;
      $('#monitor').hidden=false;
      $('#monitor').innerHTML=`<h2>Сервер · ${m.version}</h2><p>${m.users} пользователей · ${m.requests} запросов · ${m.errors} ошибок HTTP</p>${number(m.ms/m.requests,1)} мс в среднем · ${number(m.bytes/1048576,2)} МБ · ${m.seconds} с работы`;
      timer=setTimeout(()=>refresh().catch(()=>{}),30000);
    }
    refresh().catch(()=>{});
  }
  function reset() {
    ++seq; ++weekSeq; clearTimeout(timer);
    current=previous=null;
    for(const id of ['#monitor','#history','#week','#report','#monthCaption']) $(id).innerHTML='';
    $('#monitor').hidden=true;
    $('#kg').value=$('#goalKg').value='';
  }
  return {week,month,account,reset};
}
