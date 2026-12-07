/* Vero supplies all published content; this repository supplies the shared layout. */
const LIVE_BOARD_API='https://verra-ims-api-dev-eegmeab6c5haetdv.westus3-01.azurewebsites.net/api/consultation/public/';
let managedBoard=null,publishedBoardRecords=[],boardBaseline=null,boardPollBusy=false,boardRefreshPending=false,lastBoardFingerprint='',activeSourceKey=null;
const boardResourceTypes={eap:'Employee Assistance Program',emergency:'Emergency Assistance',map:'Emergency Evacuation Map',injury:'If You Are Injured',report:'Report an Event',ims:'IMS Policy'};
const boardKinds={minutes:['committee'],hsr:['hsr','election'],toolbox:['toolbox'],shares:['share'],feedback:['consultation']};
function boardText(tag,value){const n=document.createElement(tag);n.textContent=value??'';return n;}
function boardEscape(value){return boardText('span',value).innerHTML;}
function boardAttribute(value){return boardEscape(value).replaceAll('"','&quot;').replaceAll("'",'&#39;');}
function publicBoardItem(kind){return publishedBoardRecords.find(r=>r.kind===kind&&r.site_key===siteKey)||publishedBoardRecords.find(r=>r.kind===kind);}
function resourceFor(key){return managedBoard?.resources?.[key]||null;}
function mediaNode(url,type,title){const n=boardText(type==='pdf'?'iframe':type==='video'?'video':'img');n.src=url+(type==='pdf'?'#toolbar=0&navpanes=0&view=FitH':'');n.className='board-managed-media';if(type==='video'){n.controls=true;n.playsInline=true;}if(type==='pdf')n.title=title||'Board Document';else n.alt=title||'Board Information';return n;}
function boardPanel(title,intro){document.getElementById('panelTitle').textContent=title;document.getElementById('panelIntro').textContent=intro||'';const body=document.getElementById('panelBody');body.replaceChildren();document.getElementById('overlay').classList.add('active');resetInactivity();return body;}
let evacuationImage = null;

function prepareEvacuationImage() {
  const source = managedBoard.source_cards?.map;
  const resource = resourceFor('map');
  const url = source
    ? (source.available && source.type === 'image' && source.file_url)
    : (resource && resource.enabled !== false && resource.media_type === 'image' && resource.media_url);
  if (url && evacuationImage?.getAttribute('src') === url) return;
  const previous = evacuationImage;
  evacuationImage = null;
  if (url) {
    const image = new Image();
    image.className = 'board-managed-media';
    image.alt = source?.title || resource?.title || 'Emergency Evacuation Map';
    image.onerror = () => {
      if (evacuationImage === image) evacuationImage = null;
    };
    evacuationImage = image;
    image.src = url;
  }
  if (previous?.isConnected && document.getElementById('overlay').classList.contains('active')) {
    renderManagedResource('map');
  }
}

let policyDownload = null;

function preparePolicyPdf() {
  const source = managedBoard?.source_cards?.ims;
  const resource = resourceFor('ims');
  const url = source
    ? (source.available && source.type === 'pdf' && source.file_url)
    : (resource?.enabled !== false && resource?.media_type === 'pdf' && resource.media_url);
  const version = source?.version || '';
  if (url === policyDownload?.url && version === policyDownload?.version) return;
  const previous = policyDownload;
  policyDownload = null;
  if (previous) {
    previous.controller.abort();
    if (previous.objectUrl) URL.revokeObjectURL(previous.objectUrl);
  }
  if (url) {
    const entry = {url, version, controller: new AbortController(), objectUrl: null};
    policyDownload = entry;
    entry.ready = (async () => {
      try {
        const response = await fetch(url, {signal: entry.controller.signal});
        if (!response.ok) return null;
        const blob = await response.blob();
        const signature = await blob.slice(0, 5).text();
        if (signature !== '%PDF-' || policyDownload !== entry) return null;
        entry.objectUrl = URL.createObjectURL(new Blob([blob], {type: 'application/pdf'}));
        return entry.objectUrl;
      } catch {
        return null;
      }
    })();
  }
  if (previous && document.querySelector('#overlay.active [data-ims-policy]')) {
    renderManagedResource('ims');
  }
}

function policyViewer(entry, title) {
  const pages = document.createElement('div');
  pages.dataset.imsPolicy = '';
  pages.textContent = 'Loading policy…';
  async function display() {
    let doc;
    try {
      const url = await entry.ready;
      if (!pages.isConnected || policyDownload !== entry) return;
      doc = await window.pdfjsLib.getDocument({url: url || entry.url, isEvalSupported: false}).promise;
      const sheet = document.createElement('div');
      sheet.className = 'policy-sheet';
      pages.replaceChildren(sheet);
      let currentPage = 1;
      if (doc.numPages > 1) {
        const controls = document.createElement('nav');
        controls.className = 'policy-page-controls';
        const previous = boardText('button', 'Previous');
        const next = boardText('button', 'Next');
        const label = boardText('span');
        function selectPage(number) {
          currentPage = number;
          for (const canvas of sheet.children) canvas.hidden = Number(canvas.dataset.page) !== number;
          previous.disabled = number === 1;
          next.disabled = number === doc.numPages;
          label.textContent = 'Page ' + number + ' of ' + doc.numPages;
        }
        previous.onclick = () => selectPage(currentPage - 1);
        next.onclick = () => selectPage(currentPage + 1);
        controls.append(previous, label, next);
        pages.append(controls);
        selectPage(1);
      }
      for (let number = 1; number <= doc.numPages; number++) {
        if (!pages.isConnected || policyDownload !== entry) break;
        const page = await doc.getPage(number);
        const base = page.getViewport({scale: 1});
        const scale = Math.min(2.5, Math.max(1, pages.clientWidth / base.width));
        const viewport = page.getViewport({scale});
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.dataset.page = number;
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', (title || 'IMS Policy') + ', page ' + number + ' of ' + doc.numPages);
        await page.render({canvasContext:canvas.getContext('2d'), viewport}).promise;
        if (!pages.isConnected || policyDownload !== entry) break;
        canvas.hidden = number !== currentPage;
        sheet.append(canvas);
        page.cleanup();
      }
    } catch {
      pages.textContent = 'The policy could not be displayed. Close and reopen it to try again.';
    } finally {
      if (doc) await doc.destroy();
    }
  }
  display();
  return pages;
}

function tileMedia(key, url, type, title) {
  if (key === 'ims' && type === 'pdf' && policyDownload?.url === url) {
    return policyViewer(policyDownload, title);
  }
  if (key === 'map' && type === 'image') {
    prepareEvacuationImage();
    if (evacuationImage?.getAttribute('src') === url) {
      evacuationImage.alt = title || 'Emergency Evacuation Map';
      return evacuationImage;
    }
  }
  return mediaNode(url, type, title);
}

function renderSource(key){activeSourceKey=key;const source=managedBoard?.source_cards?.[key];if(!source)return false;const body=boardPanel(source.title,source.available?[source.source,source.reference,source.version?'Version '+source.version:'',source.date].filter(Boolean).join(' · '):'Linked Source Unavailable');body.append(boardText('p',source.text));if(source.available&&source.file_url)body.append(tileMedia(key,source.file_url,source.type,source.title));return true;}
function publicCard(r){const card=boardText('section');card.className='content-box';card.append(boardText('h3',r.title),boardText('p',r.public_summary),boardText('small','Posted '+new Date(r.posted_at).toLocaleDateString('en-AU')+' · Remove '+r.expires_on+' · Contact: '+r.contact));if(r.link){const a=boardText('a','View Information ↗');a.className='open-link';a.href=r.link;a.target='_blank';a.rel='noopener noreferrer';card.append(a);}return card;}
function renderPublishedRecords(records,title){const body=boardPanel(title,'Published information for '+(site?.name||'This Site'));if(!records.length)body.append(boardText('p','No current published information is available for this section.'));for(const r of records)body.append(publicCard(r));}
function renderManagedResource(key){activeSourceKey=key;if(renderSource(key))return;const r=resourceFor(key),body=boardPanel(r?.title||managedBoard?.tiles?.[key]?.title||'Site Information','Published information for '+(site?.name||'This Site'));if(!r||r.enabled===false){body.append(boardText('p','No current published information is available for this section.'));return;}if(r.text)body.append(boardText('p',r.text));for(const[label,people]of[['Emergency Contacts',r.contacts],['Emergency Wardens',r.wardens]])if(people?.length){const card=boardText('section');card.className='content-box';card.append(boardText('h3',label));for(const p of people)card.append(boardText('p',[p.name,p.role,p.phone,p.email].filter(Boolean).join(' · ')));body.append(card);}if(r.media_url)body.append(tileMedia(key,r.media_url,r.media_type,r.title));if(r.qr_url){const img=mediaNode(r.qr_url,'image',r.title+' QR Code');img.classList.add('board-qr-detail');body.append(img,boardText('p','Scan the QR code to open this information.'));}for(const d of r.documents||[]){const b=boardText('button',d.title);b.type='button';b.className='open-link';b.onclick=()=>boardPanel(d.title,site?.name||'This Site').append(mediaNode(d.url,'pdf',d.title));body.append(b);}if(r.link){const a=boardText('a','Open Information ↗');a.href=r.link;a.target='_blank';a.rel='noopener noreferrer';a.className='open-link';body.append(a);}const meta=[r.posted_on?'Posted '+r.posted_on:'',r.remove_on?'Remove '+r.remove_on:'',r.contact?'Contact: '+r.contact:''].filter(Boolean).join(' · ');if(meta)body.append(boardText('p',meta));}
function renderManagedHSRs(){activeSourceKey='hsr';if(renderSource('hsr'))return;const records=publishedBoardRecords.filter(r=>['hsr','election'].includes(r.kind)),body=boardPanel(managedBoard.tiles?.hsr?.title||'Your HSRs','Published information for '+(site?.name||'This Site')),people=(managedBoard.hsrs||[]).filter(p=>p.name&&p.name!=='HSR Name');if(!people.length&&!records.length)body.append(boardText('p','No HSR register is linked for this site.'));for(const p of people){const card=boardText('section');card.className='content-box';card.append(boardText('h3',p.name),boardText('p',[p.role,p.email,p.phone].filter(Boolean).join(' · ')));if(p.term_start||p.term_end)card.append(boardText('small','Term: '+(p.term_start||'Not Recorded')+' – '+(p.term_end||'Not Recorded')));body.append(card);}for(const r of records)body.append(publicCard(r));}
function updateBoardPlaylist(){if(!boardBaseline)return;const notices=publishedBoardRecords.filter(r=>['share','focus'].includes(r.kind)).map(r=>({kicker:r.kind==='share'?'HSEQ Share':'Current Focus',title:r.title,text:r.public_summary+' · Contact: '+r.contact+' · Remove: '+r.expires_on,sites:[r.site_key],duration:22,type:'text'}));adverts=[...notices,...structuredClone(managedBoard.playlist||[])].map(a=>({...a,kicker:boardEscape(a.kicker||''),title:boardEscape(a.title||''),text:boardEscape(a.text||''),file:a.file||''}));if(document.getElementById('adOverlay').classList.contains('active')){clearTimeout(advertTimer);document.getElementById('adOverlay').classList.remove('active');resetInactivity();}}
function renderManagedBoard(){
 if(!managedBoard)return;const a=managedBoard.appearance||{};document.getElementById('siteName').textContent=site.name;const h=document.querySelector('.brand-copy h1');if(h)h.textContent=a.title||'HSE Noticeboard';document.title=a.title||'HSE Noticeboard';const welcome=document.querySelector('.hero-top>.eyebrow');if(welcome)welcome.textContent=a.welcome||'Welcome';const intro=document.querySelector('.hero-touch-hint');if(intro)intro.textContent=a.intro||'';document.getElementById('focusMessage').textContent=site.focus||'';renderCurrentFocus();if(globalContent.currentFocus.type==='pdf'&&globalContent.currentFocus.src){const slot=document.getElementById('currentFocusMedia');slot.replaceChildren(mediaNode(globalContent.currentFocus.src,'pdf',globalContent.currentFocus.title));slot.style.display='flex';}document.querySelector('.screen').classList.toggle('has-live-focus',!!globalContent.currentFocus.show_copy||globalContent.currentFocus.type==='text');let message=document.getElementById('managedFocusMessage');if(!message){message=boardText('p');message.id='managedFocusMessage';document.getElementById('currentFocusCopy').prepend(message);}message.textContent=site.focus||'';
 const scope=managedBoard.performance_scope==='site'?'This Site':'All Sites';
 for(const[key,ids]of[['tifr',['tifrMetric','tifrTarget','tifrStatus']],['hazards',['hazardMetric','hazardTarget','hazardsStatus']]]){const d=globalContent[key];document.getElementById(ids[0]).textContent=Number.isFinite(d.lastMonth)?key==='tifr'?Number(d.lastMonth).toFixed(1):String(d.lastMonth):'—';document.getElementById(ids[1]).textContent=Number.isFinite(d.target)?key==='tifr'?Number(d.target).toFixed(1):String(d.target):'—';const good=key==='tifr'?d.lastMonth<=d.target:d.lastMonth>=d.target;document.getElementById(ids[2]).textContent=Number.isFinite(d.lastMonth)?good?'On Target':key==='tifr'?'Above Target':'Below Target':'No Published Data';const tile=document.querySelector('.'+(key==='tifr'?'tifr':'hazards')+'-tile');tile.classList.toggle(key+'-good',good);tile.classList.toggle(key+'-bad',!good);tile.querySelector('.'+(key==='tifr'?'tifr':'hazards')+'-view').textContent=scope+' · '+(d.period||d.history?.at(-1)?.month||'Reporting Period');}
 for(const tile of document.querySelectorAll('.tiles [data-content]')){const label=managedBoard.tiles?.[tile.dataset.content],h=tile.querySelector('h3');if(label?.title&&h)h.textContent=label.title;const p=tile.querySelector(':scope > p');if(p&&label)p.textContent=label.text||'';}
 for(const[key,selector]of[['minutes','#imsCommitteeQR'],['report','[data-content="report"] .home-qr']]){const img=document.querySelector(selector),r=resourceFor(key);if(img){img.hidden=!r?.qr_url||r.enabled===false;if(!img.hidden)img.src=r.qr_url;else img.removeAttribute('src');}}
 const tile=document.getElementById('emergencyTile'),r=resourceFor('emergency');tile.replaceChildren();tile.dataset.content='emergency';const head=boardText('div');head.className='tile-head';const icon=boardText('span','☎');icon.className='icon';head.append(icon,boardText('h3',managedBoard.tiles?.emergency?.title||r?.title||'Emergency Assistance'));tile.append(head);tile.classList.toggle('report-event-tile',!!r?.qr_url);tile.classList.toggle('emergency-beacon-tile',!r?.qr_url);if(r?.qr_url&&r.enabled!==false){const img=boardText('img');img.src=r.qr_url;img.alt='Emergency Assistance QR Code';img.className='home-qr';tile.append(img);}else{tile.append(boardText('p',managedBoard.tiles?.emergency?.text||''));const art=boardText('div');art.className='emergency-beacon-art';const img=boardText('img');img.src='./assets/emergency-beacon.png';img.alt='';art.append(img);tile.append(art);}SHOW_AD_AFTER_MS=(a.idle_seconds||180)*1000;RETURN_HOME_MS=(a.return_seconds||75)*1000;AD_DURATION_MS=(a.duration_seconds||22)*1000;
}
function mountBoardConsultation(){
 const tiles=document.querySelector('.tiles');if(!tiles||tiles.dataset.consultation)return;tiles.dataset.consultation='true';for(const[selector,key]of[['[aria-label="IMS Committee QR code"]','minutes'],['[aria-label="Report an Event QR code"]','report']]){const old=document.querySelector(selector);if(old){const b=boardText('button');b.type='button';b.className=old.className;b.dataset.content=key;b.innerHTML=old.innerHTML;old.replaceWith(b);}}
 tiles.addEventListener('click',e=>{const tile=e.target.closest('[data-content]');if(!tile)return;if(!managedBoard){e.preventDefault();e.stopImmediatePropagation();boardPanel('Board Content Unavailable','The board will retry automatically.');return;}const key=tile.dataset.content;if(managedBoard.source_cards?.[key]){e.preventDefault();e.stopImmediatePropagation();renderSource(key);return;}if(key==='hsr'){e.preventDefault();e.stopImmediatePropagation();renderManagedHSRs();return;}const resource=resourceFor(key),records=publishedBoardRecords.filter(r=>(boardKinds[key]?.includes(r.kind))||(r.kind==='resource'&&r.display?.resource_type===boardResourceTypes[key]));if(resource||['eap','minutes','report','emergency','map','injury','ims'].includes(key)){e.preventDefault();e.stopImmediatePropagation();if(records.length)renderPublishedRecords(records,tile.querySelector('h3').textContent);else renderManagedResource(key);return;}if(['toolbox','shares','feedback'].includes(key)){e.preventDefault();e.stopImmediatePropagation();renderPublishedRecords(records,tile.querySelector('h3').textContent);}},true);
 document.querySelector('.header-policy-button')?.addEventListener('click',e=>{e.preventDefault();e.stopImmediatePropagation();renderManagedResource('ims');},true);const status=boardText('span','Connecting to Vero…');status.id='liveBoardStatus';document.querySelector('.screen footer')?.append(status);
}
function applyManagedResponse(data){
 if(!data?.board||data.site?.id!==siteKey)throw Error('Published Vero board content is unavailable');managedBoard=structuredClone(data.board);publishedBoardRecords=data.records||[];site={name:data.site.name,focus:managedBoard.appearance?.focus_message||'',hsrs:[],links:{},qrImages:{}};const metric=()=>({lastMonth:NaN,target:NaN,history:[]});globalContent={currentFocus:managedBoard.focus||{type:'text',src:'',title:'',text:'',action:'',show_copy:false},tifr:structuredClone(managedBoard.performance?.tifr||metric()),hazards:structuredClone(managedBoard.performance?.hazards||metric())};boardBaseline={site:structuredClone(site),global:structuredClone(globalContent)};
 const focus=publicBoardItem('focus');if(focus&&!managedBoard.source_cards?.focus){site.focus=focus.display.message||focus.public_summary;globalContent.currentFocus={type:focus.display.image_url?'image':'text',src:focus.display.image_url||'',title:focus.title,text:focus.public_summary,action:focus.display.action,show_copy:true};}const performance=publicBoardItem('performance');if(performance){for(const key of['tifr','hazards']){const history=new Map((managedBoard.performance_scope===(performance.site_key==='all'?'all':'site')?globalContent[key].history:[]).map(r=>[r.month,r]));for(const r of publishedBoardRecords.filter(r=>r.kind==='performance'&&r.site_key===performance.site_key).reverse())history.set(r.display.period,{month:r.display.period,value:Number(r.display[key])});globalContent[key]={period:performance.display.period,lastMonth:Number(performance.display[key]),target:Number(performance.display[key+'_target']),history:[...history.values()].slice(-12)};}managedBoard.performance_scope=performance.site_key==='all'?'all':'site';}updateBoardPlaylist();applySite();prepareEvacuationImage();preparePolicyPdf();if(activeSourceKey&&document.getElementById('overlay').classList.contains('active'))renderSource(activeSourceKey);
}
async function refreshPublicBoard(){
 if(boardPollBusy){boardRefreshPending=true;return;}boardPollBusy=true;const key='vero-published-board:'+siteKey;
 try{const response=await fetch(LIVE_BOARD_API+encodeURIComponent(siteKey),{cache:'no-store',signal:AbortSignal.timeout(12000)});if(!response.ok)throw Error('Live updates unavailable');const data=await response.json();if(!data.board)throw Error('Published board unavailable');const fingerprint=JSON.stringify(data);if(fingerprint!==lastBoardFingerprint){applyManagedResponse(data);lastBoardFingerprint=fingerprint;}try{localStorage.setItem(key,JSON.stringify(data));}catch{}document.getElementById('liveBoardStatus').textContent='Live Updates · '+new Date().toLocaleTimeString('en-AU',{hour:'2-digit',minute:'2-digit'});parent.postMessage({type:'hse-board-ready',site:siteKey,fresh:true},'*');}
 catch(e){try{const cached=JSON.parse(localStorage.getItem(key)||'null');if(cached?.board){const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Sydney',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());cached.records=(cached.records||[]).filter(r=>!r.expires_on||r.expires_on>=today);for(const[k,r]of Object.entries(cached.board.resources||{}))if(r.remove_on&&r.remove_on<today)cached.board.resources[k]={title:r.title,enabled:false};applyManagedResponse(cached);lastBoardFingerprint='',activeSourceKey=null;}}catch{}document.getElementById('liveBoardStatus').textContent=managedBoard?'Offline · Last Published Vero Content':'Vero Board Unavailable · Retrying';parent.postMessage({type:'hse-board-ready',site:siteKey,fresh:false},'*');}
 finally{boardPollBusy=false;if(boardRefreshPending){boardRefreshPending=false;refreshPublicBoard();}}
}
window.addEventListener('message',e=>{if(e.source===parent&&e.origin==='https://agreeable-bush-0f38b9c10.5.azurestaticapps.net'&&e.data?.type==='vero-board-refresh')refreshPublicBoard();});setInterval(refreshPublicBoard,30000);
