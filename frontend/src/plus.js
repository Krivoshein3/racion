import { mealTools } from './habits.js';
import { trends } from './trends.js';

export function enhance(ctx) {
  const {state, $, esc, number, localDate, busy, notify, renderSelected, loadDay, updateActivityForm} = ctx;
  const stats = trends(ctx);
  const helpers=mealTools(ctx);
  const personal = personalization(ctx);
  const foodError = $('#food-error');
  let parts = [], sports = {}, generation = 0;
  const add = (at, html) => $(at).insertAdjacentHTML('beforebegin', html);
  $('#search-fields').insertAdjacentHTML('afterbegin', `
    <div id="shortcuts">
      <div class="tools">
        <select id="shelf" aria-label="Раздел каталога">
          <option value="all">Весь каталог</option><option value="dish">Домашние блюда</option>
          <option value="favorite">★ Избранное</option><option value="recent">Недавние</option><option value="mine">Мои продукты</option>
        </select>
        <button type="button" id="scan">Штрихкод</button>
        <input hidden id="photo" type="file" accept="image/*" capture="environment">
      </div>
      <div class="tools categories">${['Борщ','Котлеты','Супы','Салаты','Каши','Гарниры','Выпечка'].map(q=>`<button type="button" data-query="${q}">${q}</button>`).join('')}</div>
    </div>`);
  $('#product-search').placeholder = 'Борщ, котлеты, гречка или штрихкод';
  add('#food-error', `<div id="actions" class="tools" hidden><button type="button" id="star"></button><button type="button" id="part">＋ В рецепт</button><button type="button" id="link-code">Привязать код</button></div>
    <div id="recipe" hidden><h3>Моё блюдо</h3><div id="parts"></div>
    <div class="tools"><input id="dish" maxlength="160" placeholder="Название блюда"><input id="output" type="number" step="any" placeholder="Готовая масса, г"></div>
    <p class="form-note" id="summary"></p><button class="secondary" type="button" id="cook">Сохранить блюдо</button></div>`);
  const click = (id, fn) => $(id).onclick = e=>busy(e.currentTarget,fn,foodError);
  function query(q) {
    $('#product-search').value = q;
    $('#product-search').dispatchEvent(new Event('input'));
    $('#actions').hidden = true;
  }
  $('#product-search').addEventListener('input',()=>{ $('#actions').hidden=true; });
  $('#shelf').onchange = ()=>query('');
  $('.categories').onclick = e=>{
    if (e.target.dataset.query) {
      $('#shelf').value='dish';
      query(e.target.dataset.query);
    }
  };
  click('#star',async()=>{
    const p=state.selected;
    const r=await state.api(`/api/favorites/${p.id}?enabled=${!p.favorite}`,'PUT');
    p.favorite=r.favorite;
    if (state.selected===p) selected(p);
  });
  const code = raw=>{
    if (!/^\d{8,14}$/.test(raw)) throw Error('Нужны 8–14 цифр');
    return raw;
  };
  click('#link-code',async()=>{
    const value=prompt('Введи 8–14 цифр. Код будет закреплён за этим продуктом в твоём аккаунте.');
    if (!value) return;
    await state.api(`/api/barcodes/${state.selected.id}?code=${code(value.trim())}`,'PUT');
    $('#link-code').textContent='Код сохранён';
  });
  function findCode(value) {
    if (!value) return;
    $('#shelf').value='all';
    query(code(value.trim()));
  }
  click('#scan',()=>{
    if ('BarcodeDetector' in window) $('#photo').click();
    else findCode(prompt('Введи ранее привязанный штрихкод. Распознавание фото здесь недоступно.'));
  });
  $('#photo').onchange=()=>busy($('#scan'),async()=>{
    const file=$('#photo').files[0];
    if (!file) return;
    $('#photo').value='';
    const bitmap=await createImageBitmap(file);
    try {
      const result=await new BarcodeDetector().detect(bitmap);
      findCode(result[0]?.rawValue || prompt('Код не распознан. Введи цифры'));
    } finally { bitmap.close(); }
  },foodError);

  function totals() {
    const mass=Number($('#output').value);
    const sum=k=>parts.reduce((s,x)=>s+x.product[k]*x.grams/100,0);
    $('#summary').textContent=`Всего ${number(sum('calories'))} ккал. ${mass>0 ? 'На 100 г — '+['calories','protein','fat','carbs'].map((k,i)=>number(sum(k)*100/mass)+' '+['ккал','Б','Ж','У'][i]).join(' · ') : 'Укажи массу после приготовления.'}`;
  }
  function list() {
    $('#recipe').hidden=!parts.length;
    $('#parts').innerHTML=parts.map((x,i)=>`<div class="tools"><span>${esc(x.product.name)} · ${x.grams} г</span><button type="button" data-remove="${i}">Убрать</button></div>`).join('');
    $('#output').value=+parts.reduce((s,x)=>s+x.grams,0).toFixed(2);
    totals();
  }
  $('#parts').onclick=e=>{
    if (e.target.dataset.remove!=null) { parts.splice(+e.target.dataset.remove,1); list(); }
  };
  $('#output').oninput=totals;
  click('#part',()=>{
    const grams=+$('#portion-grams').value;
    if (!(grams>0 && grams<=10000)) throw Error('Укажи массу ингредиента');
    parts.push({product:state.selected,grams});
    list();
    $('#shelf').value='all';
    query('');
    $('#product-search').focus();
  });
  click('#cook',async()=>{
    const result=await state.api('/api/recipes','POST',{name:$('#dish').value,output:+$('#output').value,items:parts.map(x=>({pid:x.product.id,grams:x.grams}))});
    parts=[];
    list();
    state.searchRequest++;
    state.selected=result;
    $('#search-results').innerHTML='';
    $('#product-search').value='';
    $('#portion-grams').value=100;
    renderSelected();
  });
  function selected(p) {
    helpers.portion(p);
    $('#actions').hidden=!p || !!state.editing;
    $('#star').textContent=p?.favorite?'★ В избранном':'☆ В избранное';
    $('#link-code').textContent='Привязать код';
  }
  $('#food-modes').addEventListener('click',()=>{
    $('#actions').hidden=true;
    $('#recipe').hidden=state.mode!=='search'||!parts.length;
  });
  add('.day-footer',`<details class="panel extra"><summary>Скопировать приём пищи из другого дня</summary><div class="tools"><input id="origin" type="date" aria-label="Из какой даты"><select id="sourceMeal">${$('#food-meal').innerHTML}</select><button id="copy">Добавить в выбранный день</button></div></details>`);
  $('#copy').onclick=e=>busy(e.currentTarget,async()=>{
    const r=await state.api(`/api/copy/${state.day.date}?origin=${$('#origin').value}&meal=${$('#sourceMeal').value}`,'POST');
    await loadDay();
    notify('Скопировано записей — '+r.count);
  });

  add('#walking-mode-field','<label id="sport-label" hidden>Вид и интенсивность<select id="sport"><option value="">Ввести калории вручную</option></select></label>');
  const sport=$('#sport');
  function sportForm() {
    const workout=$('#activity-kind').value==='workout';
    $('#sport-label').hidden=!workout;
    const auto=workout && !!sport.value;
    $('#activity-name').disabled=auto;
    if (!auto) return false;
    $('#activity-minutes').required=true;
    $('#activity-calories-field').hidden=true;
    $('#activity-calories').disabled=true;
    const weight=state.editingActivity?.weight_kg || state.profile.weight;
    $('#walk-estimate').hidden=false;
    $('#walk-estimate').textContent='≈ '+number((sports[sport.value]-1)*weight*Number($('#activity-minutes').value)/60)+' ккал · активный расход при '+weight+' кг';
    return true;
  }
  function account() {
    const id=++generation;
    state.api('/api/sports').then(r=>{
      if (id!==generation) return;
      sports=r;
      sport.length=1;
      for (const key of Object.keys(r)) sport.add(new Option(key,key));
      if (state.editingActivity?.calculation==='sport') {
        sport.value=state.editingActivity.name;
        updateActivityForm();
      }
    }).catch(()=>notify('Доступен ручной расчёт тренировок'));
    stats.account(id,()=>generation);
  }
  return {...stats,...personal,...helpers,account,selected,sportForm,
    sportEdit(a){ sport.value=a?.calculation==='sport'?a.name:''; },
    sportSave(body){
      if (body.kind==='workout' && sport.value) {
        body.calculation='sport';
        body.name=sport.value;
        delete body.calories;
      }
    },
    food(entry){
      parts=[];
      selected(null);
      $('#recipe').hidden=true;
      $('#shortcuts').hidden=!!entry;
    },
    shelf:()=>$('#shelf').value,
    reset(){ helpers.resetMeals(); personal.configureTap(false); personal.showPhoto(null); generation++; parts=[]; stats.reset(); $('#parts').innerHTML=''; }
  };
}
function personalization({$,state,number}) {
  const menu=$('#nav-switch');
  const sidebar=$('#sidebar');
  const desktop=matchMedia('(min-width:851px)');
  function setLayout() {
    let hidden=false;
    try { hidden=localStorage.getItem('racion.hideMenu')==='yes'; } catch { /* use default */ }
    collapse(desktop.matches && hidden);
  }
  function collapse(hidden) {
    document.body.classList.toggle('menu-closed',hidden);
    sidebar.inert=hidden;
    menu.setAttribute('aria-expanded',String(!hidden));
    menu.title=hidden?'Показать меню':'Скрыть меню';
    menu.setAttribute('aria-label',menu.title);
  }
  menu.onclick=()=>{
    const hidden=menu.getAttribute('aria-expanded')==='true';
    collapse(hidden);
    try { localStorage.setItem('racion.hideMenu',hidden?'yes':'no'); } catch { /* session only */ }
  };
  desktop.addEventListener?.('change',setLayout);
  setLayout();

  const picker=$('#avatar-file');
  const hint=$('#photo-hint');
  const promptText=hint.textContent;
  const submit=$('#profile-form button[type=submit]');
  let avatar='', attempt=0, preparing=false;
  function paint(element,src,name) {
    element.textContent=name?.trim().charAt(0).toUpperCase()||'Я';
    if(src?.startsWith('data:image/jpeg;base64,')) {
      const img=document.createElement('img');
      img.alt='';
      img.src=src;
      element.replaceChildren(img);
    }
  }
  function preview() {
    paint($('#photo-preview'),avatar,$('#profile-name').value);
    $('#remove-avatar').hidden=!avatar;
    $('#pick-avatar').textContent=avatar?'Заменить фото':'Выбрать фото';
  }
  function showPhoto(profile) {
    ++attempt;
    preparing=false;
    submit.disabled=false;
    avatar=profile?.avatar?.startsWith('data:image/jpeg;base64,')?profile.avatar:'';
    picker.value='';
    hint.textContent=promptText;
    paint($('#profile-shortcut'),avatar,profile?.name);
    preview();
  }
  $('#profile-name').addEventListener('input',()=>{ if (!avatar) preview(); });
  $('#pick-avatar').onclick=()=>picker.click();
  $('#remove-avatar').onclick=()=>{
    ++attempt;
    avatar='';
    preparing=false;
    submit.disabled=false;
    preview();
    hint.textContent='Чтобы убрать фото, сохрани профиль.';
  };
  picker.onchange=async()=>{
    const file=picker.files[0];
    if(!file) return;
    picker.value='';
    const id=++attempt;
    preparing=true;
    submit.disabled=true;
    hint.textContent='Готовим миниатюру…';
    let bitmap;
    try {
      if(!['image/jpeg','image/webp','image/png'].includes(file.type)||file.size>10*1024*1024) {
        hint.textContent='Выбери JPG, PNG или WebP до 10 МБ.';
        return;
      }
      bitmap=await createImageBitmap(file);
      if(id!==attempt) return;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=256;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#412556';
      ctx.fillRect(0,0,256,256);
      const side=Math.min(bitmap.width,bitmap.height);
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256);
      avatar=canvas.toDataURL('image/jpeg',.88);
      preview();
      hint.textContent='Фото выбрано. Сохрани профиль, чтобы применить.';
    } catch {
      if(id===attempt) hint.textContent='Не удалось открыть фото. Попробуй другую картинку.';
    } finally {
      bitmap?.close();
      if(id===attempt) {preparing=false;submit.disabled=false;}
    }
  };

  // A separate overlay keeps taps out of diary data, API requests and the real ring.
  const tap=$('#tap-ring');
  const palette=['#d0acff','#78e8d2','#ffb18b','#ffa4da','#8dcfff'];
  let frame=0, from=0, peak=0, start=0, score=0;
  function stop() {
    cancelAnimationFrame(frame);
    frame=from=peak=score=0;
    tap.classList.remove('playing');
  }
  function configureTap(allowed) {
    stop();
    tap.hidden=!allowed;
  }
  function draw(now) {
    const elapsed=Math.max(0,now-start);
    const hold=340;
    const fall=Math.min(2600,520+Math.sqrt(peak)*16);
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(elapsed>=hold+fall) { stop(); return; }
    const raise=reduced?1:1-(1-Math.min(1,elapsed/135))**3;
    const decay=Math.max(0,(elapsed-hold)/fall);
    score=(from+(peak-from)*raise)*(reduced?1:1-decay*decay*(3-2*decay));
    const total=Math.max(1,Math.round(score));
    const target=state.day?.target||2200;
    const lap=Math.floor((total-1)/target);
    const fraction=(total-lap*target)/target;
    $('#tap-track').setAttribute('stroke',lap?palette[(lap-1)%palette.length]:'none');
    $('#tap-arc').setAttribute('stroke',palette[lap%palette.length]);
    $('#tap-arc').setAttribute('stroke-dasharray',`${fraction*100} 100`);
    $('#tap-value').textContent=number(total);
    $('#tap-lap').textContent=`Круг ${lap+1} · +100 за тап`;
    frame=requestAnimationFrame(draw);
  }
  tap.onclick=()=>{
    if(tap.hidden||!state.day||state.ringMode!=='calories') return;
    const now=performance.now();
    from=score;
    peak=(now-start<=340?peak:Math.round(score))+100;
    start=now;
    cancelAnimationFrame(frame);
    tap.classList.add('playing');
    draw(now);
  };
  return {configureTap,showPhoto,photo(){
    if(preparing) throw Error('Дождись загрузки фотографии');
    return avatar;
  }};
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
