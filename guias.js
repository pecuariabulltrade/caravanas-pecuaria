// ============================================================
// GUÍAS SIGSA — pedidos de guía (DT-e) para cargar en SIGSA
// Módulo aparte: agrega su propia pestaña y no toca ninguna otra pantalla del portal.
// Usa el login, el cliente Supabase (sb) y los helpers ($, esc, toast, msg, modal, fechasDDMM…) de index.html.
// Tablas: guias_pedidos, guias_renspa, guias_destinos, guias_consignatarios (supabase/patch_2026-12-09_guias_sigsa.sql)
// ============================================================
(function(){
const G_TIPOS = {
  'EST-EST':{tipo:'Establecimiento a Establecimiento', destino:'Establecimiento de destino', motivos:['Invernada UE C. 481 (52)','Invernada UE (22)','Invernada (2)','Reproducción UE (1041)']},
  'EST-FRI':{tipo:'Establecimiento a Frigorífico',     destino:'Frigorífico de destino',     motivos:['Faena (4)','Faena UE - NO HILTON (208)','Faena UE Cuota 481 (53)']},
  'EST-REF':{tipo:'Establecimiento a Remate feria',    destino:'Remate feria de destino',    motivos:['Faena (4)','Mercado Concentrador (7)','Invernada (2)','Reproducción UE (1041)']},
};
// Movimientos que la carga automática en SIGSA ya cubre; el resto se guarda igual, con aviso.
const G_AUTOMATIZADOS = ['EST-FRI|Faena (4)','EST-FRI|Faena UE - NO HILTON (208)'];
const G_TRANSPORTES = ['Camión','Acoplado','Semi remolque','Camioneta','Trailer','Furgón','Playos','Embarcación','Avión'];
const G_CATS = ['Vaca','Ternero','Ternera','Vaquillona','Novillo','Novillito','Toro','Torito/MEJ'];
const G_EST = {borrador:'Borrador (falta pedir la guía)', pendiente:'Pendiente', en_carga:'En carga', emitida:'Emitida', frenada:'Frenada', anulada:'Anulada'};
const RENSPA_RE = /^\d{2}\.\d{3}\.\d\.\d{5}\/[0-9A-Z]{2}$/;   // los 2 últimos pueden ser letras
const esUE = m => (m||'').includes('UE');
const esFaenaConsumo = m => m === 'Faena (4)';
const G = { pedidos:[], renspa:[], destinos:[], consig:[], vista:'pedidos' };

// ---------- estilos (solo clases g-*, no pisan las del portal) ----------
document.head.insertAdjacentHTML('beforeend', `<style>
.gtag{display:inline-block;padding:2px 9px;border-radius:10px;font-size:12px;font-weight:700}
.gtag.borrador{background:var(--grey-l);color:var(--ink)}.gtag.pendiente{background:var(--blue-l);color:var(--blue)}.gtag.en_carga{background:var(--amber-l);color:var(--amber)}
.gtag.emitida{background:var(--green-l);color:var(--green)}.gtag.frenada{background:var(--red-l);color:var(--red)}
.gtag.anulada{background:var(--grey-l);color:var(--grey)}
.gped{border-left:6px solid var(--line)}.gped.borrador{border-left-style:dashed}.gped.pendiente{border-left-color:var(--blue)}.gped.en_carga{border-left-color:var(--amber)}
.gped.emitida{border-left-color:var(--green)}.gped.frenada{border-left-color:var(--red)}.gped.anulada{border-left-color:var(--grey);opacity:.8}
.gdl{display:grid;grid-template-columns:190px 1fr;gap:3px 12px;margin:8px 0;font-size:13px}.gdl dt{color:var(--grey)}.gdl dd{margin:0;white-space:pre-wrap;word-break:break-word}
.gsub{display:flex;gap:6px;margin-bottom:12px}.gsub button.on{background:var(--ink);color:#fff;border-color:var(--ink)}
.gcar{font-family:ui-monospace,Consolas,monospace;white-space:pre;max-height:320px;overflow:auto;background:var(--grey-l);padding:6px 10px;border-radius:5px;margin:4px 0}
.ganim{display:flex;gap:6px;align-items:center;margin-bottom:5px}
.gform{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px}
.gform textarea{min-height:140px;font-family:ui-monospace,Consolas,monospace}
.gres{background:var(--amber-l);border-radius:6px;padding:10px;margin-top:8px}
.grech{background:var(--red-l);border-radius:6px;padding:10px;margin-top:8px}
.grech .gcar{background:#fff;color:var(--red);font-weight:700}
.garch{display:flex;flex-wrap:wrap;gap:6px}
.garca{margin-top:6px;font-size:13px;color:var(--grey)}
</style>`);

// ---------- pestaña y sección ----------
const btnCfg = document.querySelector('#nav button[data-t="config"]');
btnCfg.insertAdjacentHTML('beforebegin', '<button data-t="guias">Guías SIGSA <span class="n" id="nGuias"></span></button>');
$('main').insertAdjacentHTML('beforeend', `
<section id="t-guias" class="tab hidden">
  <div class="gsub">
    <button class="b on" data-gv="pedidos">Pedidos</button>
    <button class="b" data-gv="nuevo">Nuevo pedido</button>
    <button class="b" data-gv="datos">Datos guardados</button>
  </div>

  <div id="gv-pedidos">
    <div class="card"><div class="row">
      <label class="f">Estado <select id="gFiltro"><option value="">Todos</option>${Object.entries(G_EST).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
      <button class="b" id="gActualizar">Actualizar</button>
      <button class="b" id="gAbrirTodas">Desplegar todas las caravanas</button>
      <span class="muted" id="gInfo"></span>
    </div></div>
    <div id="gLista"></div>
  </div>

  <div id="gv-nuevo" class="hidden">
    <div class="card">
      <h3>Nuevo pedido de guía</h3>
      <p class="msg warn hidden" id="gNotaTipo">Este tipo de movimiento todavía no está relevado en SIGSA. El pedido se guarda, pero la carga automática cubre por ahora Faena y Faena UE - No Hilton a frigorífico.</p>
      <div class="gform">
        <label class="f">Origen / Destino <select id="gTipo">${Object.entries(G_TIPOS).map(([k,v])=>`<option value="${k}" ${k==='EST-FRI'?'selected':''}>${v.tipo} (${k})</option>`).join('')}</select></label>
        <label class="f">Motivo <select id="gMotivo"></select></label>
        <label class="f">RENSPA de origen <select id="gOrigen"></select></label>
        <label class="f"><span id="gLblDestino">Destino</span> <select id="gDestino"></select></label>
        <label class="f">Fecha de carga <input type="date" id="gFecha"></label>
        <label class="f">Vence (carga + 4 días) <input id="gVence" disabled></label>
        <label class="f">Tipo de transporte <select id="gTransp">${G_TRANSPORTES.map(t=>`<option>${t}</option>`).join('')}</select></label>
        <label class="f">Consignatario <select id="gConsig"></select></label>
        <label class="f" style="flex-direction:row;align-items:center;gap:8px;margin-top:16px"><input type="checkbox" id="gFaenaUsr"> Faena usuario</label>
        <label class="f">N° ONCCA del usuario <input id="gOnccaUsr" disabled></label>
      </div>
      <h3>Animales</h3>
      <div id="gAnimales"></div>
      <button class="b s" id="gAddCat">+ Agregar categoría</button>
      <span style="margin-left:12px">Total: <b id="gTotal">0</b> animales</span>
      <div class="gform" style="margin-top:12px">
        <div><label class="f">Traer las caravanas de una baja ya guardada <select id="gBaja"><option value="">Elegí una baja…</option></select></label><span class="muted" id="gBajaInfo"></span>
        <label class="f" style="margin-top:8px">Caravanas (pegar desde Excel, una por renglón) <span class="muted" id="gHintCar"></span><textarea id="gCaravanas" placeholder="032…" style="width:100%"></textarea><span class="muted" id="gCarInfo"></span></label></div>
        <label class="f">Precintos (uno por renglón o separados por coma) <span class="muted" id="gHintPre"></span><textarea id="gPrecintos"></textarea><span class="muted" id="gPreInfo"></span></label>
        <label class="f">Observaciones <textarea id="gObs" style="font-family:inherit"></textarea></label>
      </div>
      <p class="muted" id="gReglas"></p>
      <button class="b p" id="gGuardar">Guardar pedido</button>
      <div id="gMsg"></div>
    </div>
  </div>

  <div id="gv-datos" class="hidden">
    <div class="card"><h3>RENSPA de origen</h3><p class="muted">Código con el formato 00.000.0.00000/00 (los dos últimos pueden ser letras).</p><div id="gdRenspa"></div></div>
    <div class="card"><h3>Destinos</h3><p class="muted">Establecimientos, frigoríficos y remates feria, con su RENSPA (00.000.0.00000/00).</p><div id="gdDestinos"></div></div>
    <div class="card"><h3>Consignatarios</h3><div id="gdConsig"></div></div>
  </div>
</section>`);
fechasDDMM($('t-guias'));

// ---------- navegación ----------
$('nav').addEventListener('click', e=>{ const b=e.target.closest('button'); if(b && b.dataset.t==='guias') cargarGuias(); });
document.querySelector('#t-guias .gsub').onclick = e=>{ const b=e.target.closest('button[data-gv]'); if(b) verGuias(b.dataset.gv); };
function verGuias(v){
  G.vista=v;
  document.querySelectorAll('#t-guias .gsub button').forEach(b=>b.classList.toggle('on', b.dataset.gv===v));
  ['pedidos','nuevo','datos'].forEach(x=>$('gv-'+x).classList.toggle('hidden', x!==v));
  if(v==='pedidos') cargarPedidos();
  if(v==='nuevo') prepararNuevo();
  if(v==='datos') pintarDatos();
}
async function cargarGuias(){ await cargarDatos(); verGuias(G.vista); }
sb.auth.onAuthStateChange((_e, s)=>{ if(s?.user) setTimeout(contarGuias, 0); });
async function contarGuias(){ try{ const {count}=await sb.from('guias_pedidos').select('*',{count:'exact',head:true}).eq('estado','pendiente'); $('nGuias').textContent=count||''; }catch(e){} }

// ---------- datos guardados ----------
async function cargarDatos(){
  const [r,d,c] = await Promise.all([
    sb.from('guias_renspa').select('*').order('nombre'),
    sb.from('guias_destinos').select('*').order('nombre'),
    sb.from('guias_consignatarios').select('*').order('nombre')]);
  const err=r.error||d.error||c.error; if(err){ toast(err.message,5000); return; }
  G.renspa=r.data||[]; G.destinos=d.data||[]; G.consig=c.data||[];
}
const DATOS = {
  renspa:   {tabla:'guias_renspa',         pk:'codigo', lbl:'Código RENSPA', box:'gdRenspa',   arr:()=>G.renspa},
  destinos: {tabla:'guias_destinos',       pk:'codigo', lbl:'Código',        box:'gdDestinos', arr:()=>G.destinos},
  consig:   {tabla:'guias_consignatarios', pk:'oncca',  lbl:'N° ONCCA',      box:'gdConsig',   arr:()=>G.consig, num:true},
};
function pintarDatos(){
  for(const [k,D] of Object.entries(DATOS)){
    $(D.box).innerHTML = `<table><tr><th>${D.lbl}</th><th>Nombre</th><th></th></tr>`+
      D.arr().map(x=>`<tr><td class="mono">${esc(x[D.pk])}</td><td><input data-nom value="${esc(x.nombre)}" style="width:320px"></td><td><button class="b s" data-gsave="${k}" data-pk="${esc(x[D.pk])}">Guardar</button> <button class="b s" data-gdel="${k}" data-pk="${esc(x[D.pk])}">Borrar</button></td></tr>`).join('')+
      `<tr><td><input data-newpk="${k}" class="mono" style="width:170px" placeholder="${D.num?'N° ONCCA':'00.000.0.00000/00'}" ${D.num?'inputmode="numeric"':''}></td><td><input data-newnom="${k}" style="width:320px" placeholder="Nombre"></td><td><button class="b s p" data-gadd="${k}">Agregar</button></td></tr></table>`;
  }
  document.querySelectorAll('#gv-datos input[data-newpk="renspa"],#gv-datos input[data-newpk="destinos"]').forEach(i=>i.addEventListener('input',()=>{ i.value=mascaraRenspa(i.value); }));
}
// Igual que el formulario de referencia: 11 dígitos y después 2 caracteres que pueden ser letras.
function mascaraRenspa(txt){ const c=txt.toUpperCase().replace(/[^0-9A-Z]/g,''), d=c.slice(0,11).replace(/[A-Z]/g,''), t=d.length===11?c.slice(11,13):''; let s=d.slice(0,2); if(d.length>2) s+='.'+d.slice(2,5); if(d.length>5) s+='.'+d.slice(5,6); if(d.length>6) s+='.'+d.slice(6,11); if(t) s+='/'+t; return s; }
$('gv-datos').onclick = async e=>{
  const b=e.target.closest('button'); if(!b) return;
  try{
    if(b.dataset.gadd){ const k=b.dataset.gadd, D=DATOS[k];
      const pk=document.querySelector(`#gv-datos [data-newpk="${k}"]`).value.trim(), nom=document.querySelector(`#gv-datos [data-newnom="${k}"]`).value.trim();
      if(!pk||!nom) throw new Error(`Completá ${D.lbl} y nombre`);
      if(!D.num && !RENSPA_RE.test(pk)) throw new Error('El código tiene que tener el formato 00.000.0.00000/00 (los dos últimos pueden ser letras)');
      const {error}=await sb.from(D.tabla).insert({[D.pk]:pk, nombre:nom}); if(error) throw new Error(error.code==='23505'?`Ya existe ${pk}`:error.message);
      toast('Agregado');
    } else if(b.dataset.gsave){ const D=DATOS[b.dataset.gsave]; const nom=b.closest('tr').querySelector('[data-nom]').value.trim(); if(!nom) throw new Error('El nombre no puede quedar vacío');
      const {error}=await sb.from(D.tabla).update({nombre:nom}).eq(D.pk,b.dataset.pk); if(error) throw new Error(error.message); toast('Guardado');
    } else if(b.dataset.gdel){ const D=DATOS[b.dataset.gdel];
      if(!await confirmar(`¿Borrar ${b.dataset.pk} de la lista? Los pedidos ya cargados no cambian.`)) return;
      const {error}=await sb.from(D.tabla).delete().eq(D.pk,b.dataset.pk); if(error) throw new Error(error.message); toast('Borrado');
    } else return;
    await cargarDatos(); pintarDatos();
  }catch(err){ toast(err.message,5000); }
};

// ---------- confirmación (modal del portal, no usa confirm() del navegador) ----------
function confirmar(texto){
  return new Promise(res=>{
    modal(`<h3>Confirmar</h3><p>${esc(texto)}</p><div class="row"><button class="b d" id="gcSi">Sí, confirmar</button><button class="b" id="gcNo">Cancelar</button></div>`);
    $('gcSi').onclick=()=>{ cerrarModal(); res(true); }; $('gcNo').onclick=()=>{ cerrarModal(); res(false); };
  });
}

// ---------- formulario Nuevo pedido ----------
const lineas = t => (t||'').split(/[\s,;]+/).map(s=>s.trim().toUpperCase()).filter(Boolean);
const repetidos = a => [...new Set(a.filter((x,i)=>a.indexOf(x)!==i))];
function opciones(arr, pk, vacio){ return (vacio?`<option value="">${vacio}</option>`:'') + arr.map(x=>`<option value="${esc(x[pk])}">${esc(x[pk])} — ${esc(x.nombre)}</option>`).join(''); }
// Bajas ya guardadas en el padrón (pestaña Altas y bajas), del establecimiento con el que se está trabajando. Solo lectura.
async function cargarBajas(){
  const sel=$('gBaja'), v=sel.value;
  const {data,error}=await sb.from('v_movimientos_dte').select('dte,fecha_desde,fecha_hasta,caravanas,propietarios,categorias,origen_destino').eq('establecimiento',EST).eq('tipo','baja').order('fecha_hasta',{ascending:false}).limit(300);
  if(error){ $('gBajaInfo').textContent='No se pudieron leer las bajas: '+error.message; return; }
  G.bajas=data||[];
  sel.innerHTML=`<option value="">${G.bajas.length?`Elegí una baja de ${esc(estNombre())}…`:`No hay bajas guardadas en ${esc(estNombre())}`}</option>`+G.bajas.map((b,i)=>`<option value="${i}">DTE ${esc(b.dte||'(sin DTE)')} · ${fmtF(b.fecha_hasta)} · ${b.caravanas} caravanas · ${esc(b.propietarios||'')} · ${esc(b.categorias||'')}${b.origen_destino?' · '+esc(b.origen_destino):''}</option>`).join('');
  if(v && G.bajas[v]) sel.value=v;
}
$('gBaja').onchange=async ()=>{
  const b=G.bajas?.[$('gBaja').value]; if(!b) return;
  try{
    let q=sb.from('caravanas').select('numero').eq('establecimiento',EST).eq('estado','baja').order('numero');
    q = b.dte ? q.eq('dte_baja',b.dte) : q.is('dte_baja',null);
    const rows=await all(q), nums=rows.map(r=>r.numero);
    const habia=lineas($('gCaravanas').value).length;
    $('gCaravanas').value=nums.join('\n');
    $('gBajaInfo').textContent=`${nums.length} caravanas de la baja DTE ${b.dte||'(sin DTE)'} (${b.categorias||'sin categoría'} en el padrón)${habia?`; reemplazaron las ${habia} que había`:''}. Cargá las categorías y cantidades de la guía arriba.`;
    actualizarForm();
  }catch(e){ toast(e.message,5000); }
};
function prepararNuevo(){
  cargarBajas();
  const keep = id => $(id).value;
  const [o,d,c] = [keep('gOrigen'),keep('gDestino'),keep('gConsig')];
  $('gOrigen').innerHTML = G.renspa.length ? opciones(G.renspa,'codigo','Elegí el RENSPA…') : '<option value="">(cargá RENSPA en Datos guardados)</option>';
  $('gDestino').innerHTML = G.destinos.length ? opciones(G.destinos,'codigo','Elegí el destino…') : '<option value="">(cargá destinos en Datos guardados)</option>';
  $('gConsig').innerHTML = opciones(G.consig,'oncca','Sin consignatario');
  $('gOrigen').value=o; $('gDestino').value=d; $('gConsig').value=c;
  if(!$('gMotivo').options.length) llenarMotivos();
  if(!$('gAnimales').children.length) agregarCat();
  if(!$('gFecha').value) $('gFecha').value=hoy();
  actualizarForm();
}
function llenarMotivos(){ const t=G_TIPOS[$('gTipo').value]; $('gMotivo').innerHTML = t.motivos.map(m=>`<option>${esc(m)}</option>`).join(''); $('gLblDestino').textContent=t.destino; actualizarForm(); }
function agregarCat(){
  const usadas = [...document.querySelectorAll('#gAnimales select')].map(s=>s.value);
  const cat = G_CATS.find(c=>!usadas.includes(c)) || G_CATS[0];
  $('gAnimales').insertAdjacentHTML('beforeend', `<div class="ganim"><select>${G_CATS.map(c=>`<option ${c===cat?'selected':''}>${c}</option>`).join('')}</select><input type="number" min="1" placeholder="Cantidad" style="width:100px"><button class="b s" data-quitar>Quitar</button></div>`);
  actualizarForm();
}
function animalesForm(){ return [...document.querySelectorAll('#gAnimales .ganim')].map(r=>({categoria:r.querySelector('select').value, cantidad:parseInt(r.querySelector('input').value,10)||0})).filter(a=>a.cantidad>0); }
function actualizarForm(){
  const an=animalesForm(), total=an.reduce((a,x)=>a+x.cantidad,0); $('gTotal').textContent=total;
  const f=$('gFecha').value; $('gVence').value = f ? fmtF(addDias(f,4)) : '';
  const car=lineas($('gCaravanas').value), pre=lineas($('gPrecintos').value), rc=repetidos(car), rp=repetidos(pre);
  $('gCarInfo').innerHTML = `${car.length} caravanas`+(car.length&&car.length!==total?` <b style="color:var(--red)">· no coincide con ${total} animales</b>`:'')+(rc.length?` <b style="color:var(--red)">· repetidas: ${esc(rc.slice(0,5).join(', '))}</b>`:'');
  $('gPreInfo').innerHTML = `${pre.length} precintos`+(rp.length?` <b style="color:var(--red)">· repetidos: ${esc(rp.slice(0,5).join(', '))}</b>`:'');
  $('gOnccaUsr').disabled = !$('gFaenaUsr').checked;
  const m=$('gMotivo').value, ue=esUE(m);
  $('gNotaTipo').classList.toggle('hidden', G_AUTOMATIZADOS.includes($('gTipo').value+'|'+m));
  $('gHintCar').textContent = ue?'· obligatorias en UE':'· opcionales en consumo';
  $('gHintPre').textContent = ue?'· obligatorios en UE':'· opcionales en consumo';
  if(!car.length) $('gCarInfo').textContent = ue?'Sin caravanas cargadas':'Sin caravanas: la guía va sin TRI';
  if(!pre.length) $('gPreInfo').textContent = 'Sin precintos';
  $('gReglas').textContent = ue ? 'Motivo UE: caravanas y precintos obligatorios.' : esFaenaConsumo(m) ? 'Faena consumo: caravanas y precintos opcionales.' : 'Caravanas y precintos opcionales.';
}
$('gTipo').onchange=llenarMotivos;
$('gAddCat').onclick=agregarCat;
$('gAnimales').onclick=e=>{ if(e.target.closest('[data-quitar]') && $('gAnimales').children.length>1){ e.target.closest('.ganim').remove(); actualizarForm(); } };
$('gFaenaUsr').addEventListener('change',()=>{ if(!$('gFaenaUsr').checked) $('gOnccaUsr').value=''; });
['gAnimales','gCaravanas','gPrecintos','gFecha','gMotivo','gFaenaUsr'].forEach(id=>{ $(id).addEventListener('input',actualizarForm); $(id).addEventListener('change',actualizarForm); });

function validarPedido(p){
  const err=[];
  if(!p.origen_codigo) err.push('Elegí el RENSPA de origen');
  if(!p.destino_codigo) err.push('Elegí el destino');
  if(!p.total) err.push('Cargá al menos una categoría con su cantidad');
  const rcat=repetidos(p.animales.map(a=>a.categoria)); if(rcat.length) err.push('Categoría repetida ('+rcat.join(', ')+'): juntá las cantidades en un solo renglón');
  if(!p.fecha_carga) err.push('La fecha de carga es obligatoria');
  const rc=repetidos(p.caravanas), rp=repetidos(p.precintos);
  if(rc.length) err.push(`Caravanas repetidas: ${rc.slice(0,10).join(', ')}${rc.length>10?'…':''}`);
  if(rp.length) err.push(`Precintos repetidos: ${rp.slice(0,10).join(', ')}${rp.length>10?'…':''}`);
  const mal=p.caravanas.filter(c=>!/^\d+$/.test(c)); if(mal.length) err.push(`Estas caravanas tienen caracteres que no son números: ${mal.slice(0,5).join(', ')}`);
  if(p.caravanas.length && p.caravanas.length!==p.total) err.push(`Hay ${p.caravanas.length} caravanas y ${p.total} animales: tienen que coincidir`);
  if(esUE(p.motivo)){ if(!p.caravanas.length) err.push('Motivo UE: las caravanas son obligatorias'); if(!p.precintos.length) err.push('Motivo UE: los precintos son obligatorios'); }
  if(p.faena_usuario && !p.oncca_usuario) err.push('Faena usuario tildado: falta el N° ONCCA del usuario');
  return err;
}
$('gGuardar').onclick = async ()=>{
  const tc=$('gTipo').value, o=G.renspa.find(x=>x.codigo===$('gOrigen').value), d=G.destinos.find(x=>x.codigo===$('gDestino').value), c=G.consig.find(x=>x.oncca===$('gConsig').value);
  const animales=animalesForm();
  const p = {
    tipo_cod:tc, tipo:G_TIPOS[tc].tipo, motivo:$('gMotivo').value,
    origen_codigo:o?.codigo||'', origen_nombre:o?.nombre||'', destino_codigo:d?.codigo||'', destino_nombre:d?.nombre||'',
    animales, total:animales.reduce((a,x)=>a+x.cantidad,0),
    caravanas:lineas($('gCaravanas').value), precintos:lineas($('gPrecintos').value),
    consignatario_oncca:c?.oncca||null, consignatario_nombre:c?.nombre||null,
    faena_usuario:$('gFaenaUsr').checked, oncca_usuario:$('gFaenaUsr').checked ? ($('gOnccaUsr').value.trim()||null) : null,
    fecha_carga:$('gFecha').value||null, transporte:$('gTransp').value||'Camión', observaciones:$('gObs').value.trim()||null,
  };
  const err=validarPedido(p);
  if(err.length){ $('gMsg').innerHTML=`<div class="msg err">${err.map(esc).join('<br>')}</div>`; return; }
  $('gGuardar').disabled=true;
  const {data,error}=await sb.from('guias_pedidos').insert({...p, estado:'borrador', creado_por:USER}).select('id').single();
  $('gGuardar').disabled=false;
  if(error) return msg('gMsg','err','No se pudo guardar: '+error.message);
  $('gMsg').innerHTML=`<div class="msg ok">Pedido #${data.id} guardado como borrador. Cuando esté listo tocá <b>Pedir guía</b>: se abre SIGSA en la PC y te llega el aviso para hacer la guía.
    <button class="b p s" data-gpedir="${data.id}" style="margin-left:8px">Pedir guía #${data.id}</button></div>`;
  $('gCaravanas').value=$('gPrecintos').value=$('gObs').value=$('gOnccaUsr').value=''; $('gFaenaUsr').checked=false; $('gAnimales').innerHTML=''; agregarCat();
  contarGuias(); toast(`Pedido #${data.id} guardado`);
};

// ---------- lista Pedidos ----------
async function cargarPedidos(){
  let q=sb.from('guias_pedidos').select('*').order('creado',{ascending:false});
  if($('gFiltro').value) q=q.eq('estado',$('gFiltro').value);
  try{ G.pedidos=await all(q); }catch(e){ return toast(e.message,5000); }
  await arcaLeer(G.pedidos.filter(p=>['pendiente','en_carga'].includes(p.estado)).map(p=>p.id));
  pintarPedidos(); contarGuias();
}
const si = v => v ? 'Sí' : 'No';
const dd = (k,v) => `<dt>${k}</dt><dd>${v===null||v===undefined||v===''?'—':esc(v)}</dd>`;
function pintarPedidos(){
  const ps=G.pedidos, cnt={}; ps.forEach(p=>cnt[p.estado]=(cnt[p.estado]||0)+1);
  $('gInfo').textContent = `${ps.length} pedidos` + (ps.length?' · '+Object.entries(cnt).map(([k,n])=>`${G_EST[k]}: ${n}`).join(' · '):'');
  $('gLista').innerHTML = ps.length ? ps.map(p=>`
  <div class="card gped ${p.estado}" data-gid="${p.id}">
    <div class="row" style="align-items:center"><h3 style="margin:0">Pedido #${p.id}</h3><span class="gtag ${p.estado}">Estado: ${G_EST[p.estado]||p.estado}</span>
      <span class="muted">Creado ${fmtTs(p.creado)} por ${esc(p.creado_por||'—')}</span></div>
    <dl class="gdl">
      ${dd('Estado', G_EST[p.estado]||p.estado)}
      ${dd('Origen / Destino', `${p.tipo} (${p.tipo_cod})`)}
      ${dd('Motivo', p.motivo)}
      ${dd('RENSPA de origen', `${p.origen_codigo} — ${p.origen_nombre}`)}
      ${dd('Destino', `${p.destino_codigo} — ${p.destino_nombre}`)}
      ${dd('Animales', (p.animales||[]).map(a=>`${a.categoria}: ${a.cantidad}`).join('\n'))}
      ${dd('Total de animales', p.total)}
      ${dd('Consignatario', p.consignatario_oncca ? `ONCCA ${p.consignatario_oncca} — ${p.consignatario_nombre||''}` : 'Sin consignatario')}
      ${dd('Faena usuario', si(p.faena_usuario))}
      ${dd('ONCCA del usuario', p.oncca_usuario)}
      ${dd('Fecha de carga', fmtF(p.fecha_carga))}
      ${dd('Fecha de vencimiento', fmtF(p.fecha_vencimiento))}
      ${dd('Transporte', p.transporte)}
      ${dd(`Precintos (${(p.precintos||[]).length})`, (p.precintos||[]).length ? p.precintos.join('\n') : 'Sin precintos')}
      <dt>Caravanas (${(p.caravanas||[]).length})</dt><dd>${(p.caravanas||[]).length?`<details class="gdet" ${G.abiertas?'open':''}><summary>Ver las ${p.caravanas.length} caravanas</summary><div class="gcar">${esc(p.caravanas.map(c=>(p.caravanas_rechazadas||[]).includes(c)?c+'   ✗ NO ANDUVO':c).join('\n'))}</div></details>`:'Sin caravanas (sin TRI)'}</dd>
      ${dd('Observaciones', p.observaciones)}
      ${dd('Predespacho', p.predespacho)}
      ${dd('DT-e', p.dte)}
      ${dd('Guía provincial', p.guia_provincial)}
      ${dd('Nota del resultado', p.nota_resultado)}
      ${p.cuit_sigsa?dd('CUIT con que se emitió', p.cuit_sigsa):''}
      <dt>PDF (${(p.archivos||[]).length})</dt><dd>${(p.archivos||[]).length?`<span class="garch">${p.archivos.map((a,i)=>`<button class="b s" data-pdf="${p.id}" data-i="${i}">Descargar ${esc(a.nombre)}</button>`).join('')}</span>`:'—'}</dd>
      ${p.pedido_por?dd('Guía pedida por', `${p.pedido_por} el ${fmtTs(p.pedido_en)}`):''}
      ${p.tomado_por?dd('Tomado por', `${p.tomado_por} el ${fmtTs(p.tomado_en)}`):''}
      ${p.resultado_por?dd('Resultado cargado por', `${p.resultado_por} el ${fmtTs(p.resultado_en)}`):''}
      ${p.anulado_por?dd('Anulado por', `${p.anulado_por} el ${fmtTs(p.anulado_en)}`):''}
    </dl>
    ${(p.caravanas_rechazadas||[]).length?`<div class="grech"><b>Caravanas que no anduvieron en SIGSA (${p.caravanas_rechazadas.length}): hay que cambiarlas</b>
      <div class="gcar">${esc(p.caravanas_rechazadas.join('\n'))}</div>
      ${['frenada','pendiente'].includes(p.estado)?`<label class="f">Caravanas corregidas (la lista completa, una por renglón; las rechazadas ya están sacadas)
        <textarea data-corr="${p.id}" style="width:100%;min-height:120px;font-family:ui-monospace,Consolas,monospace">${esc((p.caravanas||[]).filter(c=>!p.caravanas_rechazadas.includes(c)).join('\n'))}</textarea></label>
      <button class="b p" data-corregir="${p.id}">Guardar caravanas y volver a pendiente</button>`:''}</div>`:''}
    <div class="row">
      ${p.estado==='borrador'?`<button class="b p" data-gpedir="${p.id}">Pedir guía</button><button class="b d" data-anular="${p.id}">Anular</button>`:''}
      ${p.estado==='pendiente'?`<button class="b p" data-tomar="${p.id}">Tomar pedido</button><button class="b d" data-anular="${p.id}">Anular</button>`:''}
      <button class="b d s" data-eliminar="${p.id}" style="margin-left:auto">Eliminar pedido</button>
    </div>
    ${p.estado==='en_carga'?`<div class="gres"><b>Registrar resultado</b><div class="row" style="margin-top:6px">
      <label class="f">Predespacho <input data-r="predespacho" value="${esc(p.predespacho||'')}"></label>
      <label class="f">DT-e <input data-r="dte" value="${esc(p.dte||'')}"></label>
      <label class="f">Guía provincial <input data-r="guia_provincial" value="${esc(p.guia_provincial||'')}"></label>
      <label class="f" style="flex:1;min-width:240px">Nota <input data-r="nota_resultado" value="${esc(p.nota_resultado||'')}"></label>
      <label class="f">Estado final <select data-r="estado"><option value="emitida">Emitida</option><option value="frenada">Frenada</option></select></label>
      <label class="f" style="flex-basis:100%">Caravanas que no anduvieron (si SIGSA rechazó alguna; una por renglón) <textarea data-r="caravanas_rechazadas" style="width:100%;min-height:60px;font-family:ui-monospace,Consolas,monospace">${esc((p.caravanas_rechazadas||[]).join('\n'))}</textarea></label>
      <label class="f" style="flex-basis:100%">PDF de la guía (hasta 6, quedan en el pedido y salen por mail) <input type="file" data-r="pdf" accept=".pdf,application/pdf" multiple></label>
      <button class="b p" data-resultado="${p.id}">Guardar resultado</button></div></div>`:''}
    ${['emitida','frenada'].includes(p.estado)?`<div class="row" style="margin-top:6px;align-items:flex-end">
      <label class="f">Agregar PDF de la guía (hasta 6, quedan en el pedido y salen por mail) <input type="file" data-pdfnuevo="${p.id}" accept=".pdf,application/pdf" multiple></label>
      <button class="b s" data-adjuntar="${p.id}">Agregar PDF</button></div>`:''}
    ${['pendiente','en_carga'].includes(p.estado) && (G_ARCA.puedo || G_ARCA.ult[p.id])?`<div class="row" style="margin-top:6px;align-items:center">
      ${G_ARCA.puedo?`<button class="b s" data-arca="${p.id}">Abrir ARCA en la PC</button>`:''}
      <span class="garca" data-arcalin="${p.id}">${esc(arcaTexto(G_ARCA.ult[p.id]))}</span></div>`:''}
  </div>`).join('') : '<div class="card muted">No hay pedidos con ese filtro.</div>';
}
$('gFiltro').onchange=cargarPedidos;
$('gActualizar').onclick=cargarPedidos;
$('gAbrirTodas').onclick=()=>{ G.abiertas=!G.abiertas; document.querySelectorAll('#gLista details.gdet').forEach(d=>d.open=G.abiertas); $('gAbrirTodas').textContent=G.abiertas?'Plegar todas las caravanas':'Desplegar todas las caravanas'; };

// Cambio de estado solo si el pedido sigue en el estado esperado (evita pisar lo que hizo otro usuario).
async function cambiarEstado(id, desde, cambios, okTxt){
  const {data,error}=await sb.from('guias_pedidos').update(cambios).eq('id',id).eq('estado',desde).select('id');
  if(error) throw new Error(error.message);
  if(!data?.length) toast('El pedido ya había cambiado de estado; actualicé la lista',4000); else toast(okTxt);
  await cargarPedidos();
  return !!data?.length;
}

// ---------- PDF de la guía: se suben al depósito guias-pdf y guias_adjuntar los agrega al pedido y pide el mail ----------
function controlarPdf(fs){
  if(fs.length>6) throw new Error('Se pueden agregar hasta 6 PDF por vez.');
  if(new Set(fs.map(f=>f.name)).size!==fs.length) throw new Error('Hay dos PDF con el mismo nombre.');
  fs.forEach(f=>{ if(!/\.pdf$/i.test(f.name)) throw new Error(`"${f.name}" no es un PDF.`);
    if(f.size>10*1024*1024) throw new Error(`"${f.name}" pesa más de 10 MB.`); });
}
async function subirPdf(id, fs, antes){
  const sub=[];
  for(let i=0;i<fs.length;i++){ const f=fs[i];
    const limpio=f.name.normalize('NFD').replace(/[^\w.-]+/g,'_');
    const ruta=`${id}/${Date.now()}-${i}-${limpio}`;
    const {error}=await sb.storage.from('guias-pdf').upload(ruta,f,{contentType:'application/pdf'});
    if(error) throw new Error(`${antes}no se subió "${f.name}": ${error.message}`);
    sub.push({nombre:f.name,ruta});
  }
  const {error}=await sb.rpc('guias_adjuntar',{p_id:id,p_pdfs:sub});
  if(error) throw new Error(`${antes}los PDF no se agregaron al pedido: ${error.message}`);
}

// ---------- Abrir ARCA en la PC: el botón lo ve solo quien está autorizado; lo atiende el programa de la PC ----------
let G_ARCA={puedo:false, ult:{}};
async function arcaLeer(ids){
  G_ARCA={puedo:false, ult:{}};
  try{
    const p=await sb.rpc('guias_arca_puedo'); if(p.error) return;   // sin el patch SQL no hay botón
    G_ARCA.puedo=p.data===true;
    if(!ids.length) return;
    const q=await sb.from('guias_arca_pedidos').select('*').in('pedido_id',ids).order('id',{ascending:false});
    if(q.error) return;
    q.data.forEach(r=>{ if(!G_ARCA.ult[r.pedido_id]) G_ARCA.ult[r.pedido_id]=r; });
  }catch(e){}
}
function arcaTexto(r){
  if(!r) return '';
  const h=fmtTs(r.atendido_en||r.pedido_en);
  if(r.estado==='abierto') return `ARCA abierto en la PC · ${h}`;
  if(r.estado==='fallo') return `No se pudo abrir ARCA en la PC · ${h}`+(r.detalle?` · ${r.detalle}`:'');
  if(r.estado==='abriendo') return 'La PC está abriendo ARCA…';
  return 'Aviso enviado a la PC, esperando que lo tome…';
}
async function abrirArca(id, b){
  b.disabled=true;
  try{
    const res=await sb.rpc('guias_abrir_arca',{p_id:id});
    if(res.error) throw new Error(res.error.message);
    await seguirArca(id, res.data);
  }finally{ const bb=document.querySelector(`[data-arca="${id}"]`); if(bb) bb.disabled=false; }
}
// Sigue el pedido de abrir ARCA hasta que la PC lo atiende (o 2 minutos)
async function seguirArca(id, r){
  const lin=()=>document.querySelector(`[data-arcalin="${id}"]`);
  const poner=r=>{ G_ARCA.ult[id]=r; const l=lin(); if(l) l.textContent=arcaTexto(r); };
  poner(r);
  for(let i=0;i<40 && ['pendiente','abriendo'].includes(r.estado);i++){
    await new Promise(s=>setTimeout(s,3000));
    if(!lin()) return;
    const q=await sb.from('guias_arca_pedidos').select('*').eq('id',r.id).maybeSingle();
    if(q.data){ r=q.data; poner(r); }
  }
  if(r.estado==='pendiente'){ const l=lin(); if(l) l.textContent='La PC no respondió. Fijate que esté prendida y con el programa de guías activo.'; }
}
// "Pedir guía": borrador -> pendiente y, en el mismo paso, la PC abre ARCA/SIGSA (función guias_pedir)
async function pedirGuia(id, b){
  b.disabled=true;
  const res=await sb.rpc('guias_pedir',{p_id:id});
  if(res.error){ b.disabled=false; throw new Error(res.error.message.includes('guias_pedir')?'Falta correr el patch SQL del 14/12 (patch_2026-12-14_guias_pedir.sql)':res.error.message); }
  const arca=res.data?.arca;
  toast(arca?`Guía #${id} pedida: se abre SIGSA en la PC y llega el aviso`:`Guía #${id} pedida. ${res.data?.arca_motivo||''}`,5000);
  if($('gMsg').querySelector(`[data-gpedir="${id}"]`)) $('gMsg').innerHTML=`<div class="msg ok">Guía #${id} pedida.</div>`;
  await cargarPedidos();
  if(arca) await seguirArca(id, arca);
}
// Botón "Pedir guía #N" que aparece al guardar el pedido
$('gMsg').onclick = async e=>{
  const b=e.target.closest('button[data-gpedir]'); if(!b) return;
  try{ await pedirGuia(+b.dataset.gpedir, b); }catch(err){ b.disabled=false; toast(err.message,5000); }
};
$('gLista').onclick = async e=>{
  const b=e.target.closest('button'); if(!b) return;
  const ahora=new Date().toISOString();
  try{
    if(b.dataset.tomar){ const id=+b.dataset.tomar;
      await cambiarEstado(id,'pendiente',{estado:'en_carga',tomado_por:USER,tomado_en:ahora},`Pedido #${id} en carga`); }
    else if(b.dataset.anular){ const id=+b.dataset.anular;
      if(!b.dataset.confirmado){ b.dataset.confirmado='1'; b.textContent=`Confirmar anulación del pedido #${id}`; return; }
      const desde=G.pedidos.find(x=>x.id===id)?.estado||'pendiente';
      await cambiarEstado(id,desde,{estado:'anulada',anulado_por:USER,anulado_en:ahora},`Pedido #${id} anulado`); }
    else if(b.dataset.resultado){ const id=+b.dataset.resultado, box=b.closest('.gres'), v=k=>box.querySelector(`[data-r="${k}"]`).value.trim();
      const est=v('estado');
      if(est==='emitida' && !v('dte')) throw new Error('Para marcar la guía como emitida cargá el N° de DT-e');
      if(est==='frenada' && !v('nota_resultado')) throw new Error('Para marcar la guía como frenada contá el motivo en la nota');
      const rech=lineas(v('caravanas_rechazadas'));
      const p=G.pedidos.find(x=>x.id===id), ajenas=rech.filter(c=>!(p?.caravanas||[]).includes(c.toUpperCase()));
      if(ajenas.length) throw new Error('Estas caravanas no están en el pedido: '+ajenas.join(', '));
      const fs=[...box.querySelector('[data-r="pdf"]').files]; controlarPdf(fs);
      b.disabled=true;
      const ok=await cambiarEstado(id,'en_carga',{estado:est,predespacho:v('predespacho')||null,dte:v('dte')||null,guia_provincial:v('guia_provincial')||null,nota_resultado:v('nota_resultado')||null,caravanas_rechazadas:rech,resultado_por:USER,resultado_en:ahora},`Pedido #${id}: ${G_EST[est].toLowerCase()}`);
      if(ok && fs.length){ await subirPdf(id,fs,'El resultado quedó guardado, pero '); toast(`Pedido #${id}: ${G_EST[est].toLowerCase()}, con ${fs.length} PDF (sale el mail)`,4000); await cargarPedidos(); } }
    else if(b.dataset.adjuntar){ const id=+b.dataset.adjuntar, fs=[...document.querySelector(`[data-pdfnuevo="${id}"]`).files];
      if(!fs.length) throw new Error('Elegí uno o más PDF');
      controlarPdf(fs); b.disabled=true;
      await subirPdf(id,fs,''); toast(`Pedido #${id}: ${fs.length} PDF agregado(s) (sale el mail)`,4000); await cargarPedidos(); }
    else if(b.dataset.arca){ await abrirArca(+b.dataset.arca, b); }
    else if(b.dataset.gpedir){ await pedirGuia(+b.dataset.gpedir, b); }
    else if(b.dataset.corregir){ const id=+b.dataset.corregir, p=G.pedidos.find(x=>x.id===id);
      const nuevas=lineas(document.querySelector(`[data-corr="${id}"]`).value).map(c=>c.toUpperCase());
      const siguen=nuevas.filter(c=>p.caravanas_rechazadas.includes(c));
      if(siguen.length) throw new Error('Todavía están las que no anduvieron: '+siguen.join(', '));
      if(nuevas.length!==p.total) throw new Error(`Hay ${nuevas.length} caravanas y el pedido es de ${p.total} animales: tienen que coincidir`);
      const nota=`${ahora.slice(0,10)}: ${USER} cambió ${p.caravanas_rechazadas.length} caravana(s) que no anduvieron (${p.caravanas_rechazadas.join(', ')})`;
      await cambiarEstado(id,p.estado,{caravanas:nuevas,caravanas_rechazadas:[],estado:'pendiente',tomado_por:null,tomado_en:null,
        resultado_por:null,resultado_en:null,observaciones:[p.observaciones,nota].filter(Boolean).join('\n')},`Pedido #${id} corregido: vuelve a pendiente`); }
    else if(b.dataset.pdf){ const p=G.pedidos.find(x=>x.id===+b.dataset.pdf), a=p.archivos[+b.dataset.i];
      const {data,error}=await sb.storage.from('guias-pdf').createSignedUrl(a.ruta, 300, {download:a.nombre});
      if(error) throw new Error('No se pudo bajar el PDF: '+error.message);
      location.href=data.signedUrl; }
    else if(b.dataset.eliminar){ const id=+b.dataset.eliminar, p=G.pedidos.find(x=>x.id===id);
      if(!b.dataset.confirmado){ b.dataset.confirmado='1'; b.textContent=`Confirmar: eliminar el pedido #${id} para siempre`; return; }
      const rutas=(p?.archivos||[]).map(a=>a.ruta);
      if(rutas.length){ const {error}=await sb.storage.from('guias-pdf').remove(rutas); if(error) throw new Error('No se pudieron borrar los PDF: '+error.message); }
      const {data,error}=await sb.from('guias_pedidos').delete().eq('id',id).select('id');
      if(error) throw new Error(error.message);
      toast(data?.length?`Pedido #${id} eliminado`:'El pedido ya no estaba'); await cargarPedidos(); }
  }catch(err){ b.disabled=false; toast(err.message,5000); }
};
})();
