import { analysisUI, noteScores, forecast, smoothWeight } from './habits.js';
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
  function cell(date,d,active=false,label='',noted=false) {
    const net=d?d.food-d.burned:0;
    const percent=d?Math.min(100,Math.max(0,100*net/d.target)):0;
    const color=!d?'transparent':!d.complete?'#aa91bb':net>d.target?'#ff859e':'#64e1c4';
    const title=date+(noted?' · Есть заметка':'')+(d?` · ${number(net)} из ${number(d.target)} ккал · ${d.complete?'заполнен':'не завершён'}`:' · без записей');
    return `<button data-date="${date}" aria-label="${title}" title="${title}" data-noted="${!!noted}" class="${active?'chosen':''}">${label}<b style="--pct:${percent}%;--tone:${color}"><span>${+date.slice(-2)}</span></b></button>`;
  }
  const groups = {
    'Настроение': {happy:'😊 Радость',calm:'😌 Спокойствие',sad:'😔 Грусть',anxious:'😟 Тревога',angry:'😠 Злость',inspired:'🤩 Вдохновение'},
    'Самочувствие': {well:'💪 Много сил',tired:'🥱 Усталость',head:'🤕 Болит голова',stomach:'🤢 Дискомфорт в животе',cold:'🤧 Простуда',pain:'🩹 Боль'},
    'Сон и события': {rested:'😴 Хороший сон',insomnia:'🌙 Недосып',stress:'⚡ Стресс',walk:'🌿 Прогулка',sport:'🏃 Тренировка',friends:'🤝 Встреча с близкими'}
  };
  const labels=Object.assign({},...Object.values(groups));
  const drafts=new Map();
  let noteRequest=0, noteDate='', epoch=0;
  $('.day-footer').insertAdjacentHTML('beforebegin',`<article class="panel extra journal">
    <div class="journal-head"><h2>Заметка дня</h2><span id="note-date"></span></div>
    <div id="note-saved"></div>
    <button class="secondary" id="note-edit" hidden>＋ Добавить заметку</button>
    <div id="note-editor" hidden>
      ${Object.entries(groups).map(([name,items])=>`<fieldset><legend>${name}</legend>${Object.entries(items).map(([id,label])=>`<button type="button" aria-pressed="false" data-tag="${id}">${label}</button>`).join('')}</fieldset>`).join('')}
      <label>Как прошёл день?<textarea maxlength="4000" rows="4" id="note-text" placeholder="Напиши пару слов или просто выбери отметки выше"></textarea></label>
      <div class="tools"><button id="note-save">Сохранить заметку</button><button id="note-cancel">Отменить</button><span id="note-count"></span></div>
    </div>
    <button id="note-delete" class="logout-button" hidden>Удалить заметку</button>
    <p id="note-error" role="status" class="error-text"></p></article>`);
  const tagButtons=()=>[...document.querySelectorAll('[data-tag]')];
  const analysis=analysisUI({$,state,number,localDate,busy},groups);
  const scores=noteScores($);
  const noteText=$('#note-text');
  function draft() {
    if(!noteDate) return;
    const tags=tagButtons().filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.dataset.tag);
    drafts.set(noteDate,{text:noteText.value,tags,...scores.read()});
    $('#note-count').textContent=noteText.value.length+' / 4000 · черновик';
  }
  $('#note-editor').oninput=draft;
  $('#note-editor').onclick=e=>{
    const button=e.target.closest('[data-tag]');
    if (!button) return;
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
    draft();
  };
  function present(note,editing=false) {
    const exists=note.text||note.tags.length||scores.describe(note);
    $('#note-saved').hidden=editing;
    $('#note-saved').textContent=[note.tags.map(t=>labels[t]).join('   '),scores.describe(note),note.text].filter(Boolean).join('\n');
    $('#note-editor').hidden=!editing;
    $('#note-edit').hidden=editing;
    $('#note-delete').hidden=editing||!exists;
    $('#note-edit').textContent=exists?'Изменить заметку':'＋ Добавить заметку';
    $('#note-edit').onclick=()=>present(note,true);
    $('#note-cancel').onclick=()=>{drafts.delete(noteDate);present(note);};
    const value=drafts.get(noteDate)||note;
    scores.fill(value);
    noteText.value=value.text;
    $('#note-count').textContent=value.text.length+' / 4000'+(drafts.has(noteDate)?' · черновик':'');
    for(const b of tagButtons()) b.setAttribute('aria-pressed',String(value.tags.includes(b.dataset.tag)));
  }
  function clearNote() {
    ++noteRequest;
    noteDate='';
    for(const id of ['#note-edit','#note-delete','#note-editor']) $(id).hidden=true;
    for(const id of ['#note-saved','#note-error','#note-date']) $(id).textContent='';
    scores.fill({});
    noteText.value='';
    for(const b of tagButtons()) b.setAttribute('aria-pressed','false');
  }
  async function loadNote(date) {
    clearNote();
    const request=noteRequest;
    noteDate=date;
    $('#note-date').textContent=new Date(date+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
    try {
      const note=await state.api('/api/notes/'+date);
      if(request===noteRequest) present(note,drafts.has(date));
    } catch(error) {
      if(request===noteRequest) $('#note-error').textContent=error.message;
    }
  }
  async function saveNote(remove) {
    const date=noteDate, generation=epoch;
    if(!date||date!==state.day?.date) return;
    if(remove && !confirm('Удалить заметку за выбранный день?')) return;
    if(!remove) draft();
    const body=remove?{text:'',tags:[]}:drafts.get(date);
    if(!remove&&$('#score-sleep').validity?.valid===false) throw Error('Укажи длительность сна от 0 до 24 часов.');
    if(!remove&&!body.text.trim()&&!body.tags.length&&!scores.describe(body)) throw Error('Выбери отметку или напиши текст. Для удаления нажми «Отменить», затем «Удалить заметку».');
    const saved=await state.api('/api/notes/'+date,'PUT',body);
    if(epoch!==generation) return;
    if(remove||drafts.get(date)===body) drafts.delete(date);
    if(noteDate===date&&state.day?.date===date) {
      ++noteRequest;
      present(saved,drafts.has(date));
    }
    if(state.day) week(state.day,false);
  }
  for(const id of ['#note-save','#note-delete']) $(id).onclick=e=>busy(e.currentTarget,()=>saveNote(id==='#note-delete'),$('#note-error'));
  window.addEventListener('beforeunload',event=>{
    if(drafts.size){event.preventDefault();event.returnValue=true;}
  });

  async function week(day,read=true) {
    const request=++weekSeq;
    if(read) loadNote(day.date);
    const a=shift(day.date,-3);
    $('#origin').value=shift(day.date,-1);
    const track=$('#week');
    try {
      const r=await get(a,shift(a,6));
      if(request!==weekSeq || state.day?.date!==day.date) return;
      const old=[...track.children].slice(0,7);
      const focus=track.contains(document.activeElement);
      const oldCenter=old[3]?.dataset.date;
      const delta=oldCenter?(Date.parse(day.date)-Date.parse(oldCenter))/86400000:0;
      const positions=new Map(old.map(el=>[el.dataset.date,el.getBoundingClientRect().left]));
      track.innerHTML=Array.from({length:7},(_,i)=>{
        const date=shift(a,i);
        return cell(date,r.days.find(d=>d.date===date),i===3,weekdays[(new Date(date).getUTCDay()+6)%7],r.noted?.includes(date));
      }).join('');
      if(focus) track.children[3].focus({preventScroll:true});
      if(!delta||matchMedia('(prefers-reduced-motion: reduce)').matches||!track.animate) return;
      const step=track.children[1].offsetLeft-track.children[0].offsetLeft;
      const distance=Math.sign(delta)*Math.min(7,Math.abs(delta))*step;
      const timing={duration:380,easing:'cubic-bezier(.22,.75,.22,1)'};
      for(const b of track.children) {
        const start=(positions.get(b.dataset.date)??(b.getBoundingClientRect().left+distance))-b.getBoundingClientRect().left;
        b.animate([{transform:`translateX(${start}px)`},{transform:'translateX(0)'}],timing);
      }
      const dates=new Set([...track.children].map(b=>b.dataset.date));
      const left=track.getBoundingClientRect().left;
      for(const b of old) {
        if(dates.has(b.dataset.date)) continue;
        const ghost=b.cloneNode(true);
        ghost.inert=true;
        ghost.className='leaving';
        ghost.style.left=(positions.get(b.dataset.date)-left)+'px';
        ghost.style.width=track.children[0].getBoundingClientRect().width+'px';
        track.append(ghost);
        ghost.animate([{transform:'translateX(0)'},{transform:`translateX(${-distance}px)`}],timing).onfinish=()=>ghost.remove();
      }
    } catch { if(request===weekSeq) track.innerHTML=''; }
  }
  let weightView='kg';
  const views={kg:'Замеры',rolling:'Среднее за 7 дней',both:'Обе линии'};
  function weightControls() {
    return `<section class="weight-chart" data-view="${weightView}">
      <div role="group" aria-label="График веса" class="view-switch">${Object.entries(views).map(([k,label])=>
        `<button type="button" data-weight-view="${k}" aria-pressed="${weightView===k}">${label}</button>`).join('')}</div>`;
  }
  function chart(values,keys,goal=null,kg=false) {
    if(!values.length) return '<p class="form-note">Нет данных за период</p>';
    const projection=kg?forecast(values):null;
    if(kg) {
      values=smoothWeight(values);
      keys={kg:'Вес, кг',rolling:'Среднее за 7 дней, кг'};
    }
    const colors=kg?['#ba9fd4','#70e2c6']:['#c8acff','#62e3cd','#ffa995'];
    const series=Object.entries(keys);
    const all=values.flatMap(v=>series.map(([k])=>v[k]));
    if(goal) all.push(goal);
    if(projection) all.push(...projection.points.flatMap(p=>[p.lo,p.hi]));
    const rawMin=kg?Math.min(...all)-.2:0;
    const rawMax=Math.max(...all)+(kg ? .2:0);
    const rough=Math.max((rawMax-rawMin)/4,kg ? .1:1);
    const power=10**Math.floor(Math.log10(rough));
    const step=[1,2,2.5,5,10].find(n=>n*power>=rough)*power;
    const min=Math.floor(rawMin/step)*step;
    const max=Math.max(min+step,Math.ceil(rawMax/step)*step);
    const ticks=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>max-i*step);
    const y=n=>100*(max-n)/(max-min);
    const first=Date.parse(values[0].date), span=Date.parse((projection?.points.at(-1)||values.at(-1)).date)-first;
    const x=v=>span?100*(Date.parse(v.date)-first)/span:50;
    const dateLabel=v=>v.date.slice(5).split('-').reverse().join('.');
    const projected=projection?.points;
    const path=(arr,key)=>arr.map(p=>x(p)*6+','+y(p[key])*1.8).join(' ');
    const future=projected?.at(-1);
    const describe=v=>[v.date.split('-').reverse().join('.'),...series.map(([key,label])=>{
      const [name,unit]=label.split(', ');
      return name+' · '+number(v[key])+' '+unit+(key==='rolling'?' ('+v.count+' зам.)':'');
    })].join('\n');
    return `${kg?weightControls():''}<div class="tools">${series.map(([key,label],i)=>`<span data-curve="${key}" style="color:${colors[i]}">${key==='rolling'?'┅':'●'} ${label}</span>`).join('')}${goal?' · Цель '+goal+' кг':''}</div>
    <div class="plot">
      ${ticks.map(t=>`<div class="level" style="top:${y(t)}%"><span>${Number(t.toFixed(2)).toLocaleString('ru-RU')}</span></div>`).join('')}
      <svg class="trend" viewBox="0 0 600 180" preserveAspectRatio="none">
      ${projection?`<polygon fill="#fcb98725" points="${path(projected,'hi')} ${path([...projected].reverse(),'lo')}"/>
      <polyline fill="none" stroke="#fcb987" stroke-width="2" stroke-dasharray="5 4" points="${path(projected,'mid')}"/>`:''}
    ${goal?`<path stroke="#64e1c4" stroke-dasharray="6 4" d="M0 ${1.8*y(goal)}h600"/>`:''}
      ${series.map(([key],i)=>`<polyline data-curve="${key}" vector-effect="non-scaling-stroke" stroke="${colors[i]}" stroke-width="${kg&&!i?2:2.5}" opacity="${kg&&!i ? .9:1}" fill="none" points="${values.map(v=>x(v)*6+','+y(v[key])*1.8).join(' ')}"/>`).join('')}</svg>
      ${values.map(v=>`<button class="point" data-date="${v.date}" data-info="${describe(v)}" aria-label="${describe(v)}" style="left:${x(v)}%;width:${Math.min(8,94/values.length)}%">
        ${series.map(([k],i)=>`<i data-curve="${k}" style="top:${y(v[k])}%;background:${colors[i]};--size:${values.length>70?4:9}px"></i>`).join('')}
      </button>`).join('')}
      ${[...new Set([0,Math.floor(values.length/2),values.length-1])].filter(i=>!i||i===values.length-1||(x(values[i])>20&&x(values[i])<80)).map(i=>`<small style="left:${x(values[i])}%">${dateLabel(values[i])}</small>`).join('')}
    </div>${kg?`<p class="form-note">В подсказке видны замер и среднее за 7 календарных дней. ${future?`Пунктирное продолжение на ${future.date} · ${number(future.mid)} кг (ориентир ${number(future.lo)}–${number(future.hi)}). Линейная экстраполяция по ${projection.n} замерам последних 28 дней, полоса ±2 расчётные ошибки прогноза. Фактический вес может выйти за эти границы.`:'Для продолжения тренда нужно от 8 замеров за последние 28 дней с охватом хотя бы двух недель.'}</p></section>`:''}`;
  }
  document.body.insertAdjacentHTML('beforeend','<div id="graph-tip" role="tooltip" hidden></div>');
  const tip=$('#graph-tip');
  function showTip(e) {
    const point=e.target.closest('[data-info]');
    if(!point) {tip.hidden=true;return;}
    tip.textContent=point.dataset.info;
    tip.hidden=false;
    const rect=point.getBoundingClientRect();
    const cx=e.clientX||rect.left+rect.width/2, cy=e.clientY||rect.top+rect.height/2;
    tip.style.left=Math.max(6,cx+tip.offsetWidth+20>innerWidth?cx-tip.offsetWidth-12:cx+12)+'px';
    tip.style.top=Math.max(6,Math.min(innerHeight-tip.offsetHeight-6,cy-tip.offsetHeight/2))+'px';
  }
  for(const id of ['#report','#history','#statistics-content','#relation','#difference']) {
    $(id).onpointermove=showTip;
    $(id).onfocusin=showTip;
    $(id).onpointerleave=$(id).onfocusout=()=>{tip.hidden=true;};
    $(id).addEventListener('click',()=>{tip.hidden=true;});
  }
  window.addEventListener('scroll',()=>{tip.hidden=true;},true);
  for(const id of ['#report','#history','#week','#relation']) {
    $(id).onclick=e=>{
      const choice=e.target.closest('[data-weight-view]');
      if(choice) {
        weightView=choice.dataset.weightView;
        for(const chart of document.querySelectorAll('.weight-chart')) {
          chart.dataset.view=weightView;
          for(const btn of chart.querySelectorAll('[data-weight-view]'))
            btn.setAttribute('aria-pressed', String(btn.dataset.weightView===weightView));
        }
        return;
      }
      const el=e.target.closest('[data-date]'); if(el) open(el.dataset.date);};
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
    tip.hidden=true;
    const id=++seq;
    analysis.clear();
    current=null;
    $('#from').value=a;
    $('#until').value=b;
    $('#report').innerHTML='<p class="loading">Собираем данные…</p>';
    try {
      const [r,prev]=await Promise.all([get(a,b),compare?get(...compare):null]);
      if(id!==seq) return;
      current={...r,a,b};
      analysis.update(r,a,b);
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
    tip.hidden=true;
    analysis.weekly().catch(()=>{ $('#digest').textContent='Не удалось загрузить неделю'; });
    const a=value+'-01';
    const end=first=>shift(shift(first,32).slice(0,7)+'-01',-1);
    previous=[a,end(a),[shift(a,-1).slice(0,7)+'-01',shift(a,-1)]];
    report(...previous);
    $('#monthCaption').textContent='Итоги месяца · '+value;
    get(a,end(a)).then(r=>{
      if(previous?.[0]!==a) return;
      $('#monthCaption').innerHTML=`Итоги месяца · ${value}<div class="calendar">${weekdays.map(x=>'<small>'+x+'</small>').join('')}${'<i></i>'.repeat((new Date(a).getUTCDay()+6)%7)}${Array.from({length:+end(a).slice(-2)},(_,i)=>cell(shift(a,i),r.days.find(d=>d.date===shift(a,i)),false,"",r.noted?.includes(shift(a,i)))).join('')}</div><p id="heat-key" class="form-note">Бирюзовый — день заполнен · розовый — выше цели · серый — не завершён</p>`;
      analysis.calendar(r);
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
    analysis.reset();
    ++epoch; drafts.clear(); clearNote(); tip.hidden=true;
    ++seq; ++weekSeq; clearTimeout(timer);
    current=previous=null;
    for(const id of ['#monitor','#history','#week','#report','#monthCaption']) $(id).innerHTML='';
    $('#monitor').hidden=true;
    $('#kg').value=$('#goalKg').value='';
  }
  return {week,month,account,reset,clearNote};
}
