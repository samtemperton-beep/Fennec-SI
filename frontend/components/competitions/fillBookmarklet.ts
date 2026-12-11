// The "Fennec fill" bookmark: run on a competition's entry page, it fills the
// name, email, phone, address and birthday fields it recognises. It never
// ticks boxes (terms, consent, marketing), never submits, and skips fields
// that already have something in them. The details are baked into the
// bookmark when it's made, so nothing is fetched from Fennec on other sites.

export interface EntryDetails {
  first_name: string | null; last_name: string | null; email: string | null; phone: string | null
  street: string | null; suburb: string | null; city: string | null; postcode: string | null
  region: string | null; birth_date: string | null
}

// Plain ES5 so it runs anywhere. D is replaced with the person's details.
const SOURCE = `(function(D){
var MONTHS=['january','february','march','april','may','june','july','august','september','october','november','december'];
var b=D.birth_date?D.birth_date.split('-'):null;
var V={email:D.email,phone:D.phone,first:D.first_name,last:D.last_name,full:[D.first_name,D.last_name].filter(Boolean).join(' '),
street:D.street,suburb:D.suburb,city:D.city,postcode:D.postcode,region:D.region,
dob:b?b[2]+'/'+b[1]+'/'+b[0]:null,dobIso:D.birth_date,day:b?String(+b[2]):null,month:b?String(+b[1]):null,year:b?b[0]:null,
address:[D.street,D.suburb,D.city,D.postcode].filter(Boolean).join(', ')};
var AC={'email':'email','tel':'phone','tel-national':'phone','given-name':'first','family-name':'last','name':'full',
'address-line1':'street','street-address':'street','address-line2':'suburb','address-level2':'city','address-level1':'region',
'postal-code':'postcode','bday':'dob','bday-day':'day','bday-month':'month','bday-year':'year'};
var RULES=[['email',/e-?mail/],['phone',/phone|mobile|\\btel|cell/],
['birth',/birth|\\bdob\\b|birthday/],['postcode',/post.?code|postal|\\bzip/],
['first',/first|given|fname|forename/],['last',/last.?name|surname|family|lname/],['full',/full.?name|^name$|your.?name|\\bname\\b/],
['street',/street|address.?(line)?.?1|addr(ess)?1|^address$|\\baddress\\b/],['suburb',/suburb|address.?(line)?.?2|addr(ess)?2|district/],
['city',/city|town/],['region',/region|province|state/]];
function labelOf(el,doc){var t='';if(el.id){var l=doc.querySelector('label[for="'+(window.CSS&&CSS.escape?CSS.escape(el.id):el.id)+'"]');if(l)t=l.textContent}
if(!t&&el.closest&&el.closest('label'))t=el.closest('label').textContent;return t||''}
function keyFor(el,doc){var ac=(el.getAttribute('autocomplete')||'').toLowerCase().split(' ').pop();if(AC[ac])return AC[ac];
var hay=[el.name,el.id,el.placeholder,el.getAttribute('aria-label'),labelOf(el,doc)].join(' ').toLowerCase();
for(var i=0;i<RULES.length;i++){if(RULES[i][1].test(hay)){var k=RULES[i][0];
if(k==='birth'){if(el.type==='date')return 'dobIso';if(/dd.?mm.?yy/.test(hay))return 'dob';if(/(^|[^a-z])(day|dd)([^a-z]|$)/.test(hay))return 'day';if(/month|(^|[^a-z])mm([^a-z]|$)/.test(hay))return 'month';if(/year|yyyy/.test(hay))return 'year';return 'dob'}
if(k==='street'&&el.tagName==='TEXTAREA')return 'address';return k}}return null}
function setVal(el,v){var p=Object.getPrototypeOf(el);var d=Object.getOwnPropertyDescriptor(p,'value');if(d&&d.set)d.set.call(el,v);else el.value=v;
el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('blur',{bubbles:true}))}
function setSelect(el,v,key){var want=String(v).toLowerCase();var n=+v;
for(var i=0;i<el.options.length;i++){var o=el.options[i];var ov=String(o.value).toLowerCase(),ot=o.text.trim().toLowerCase();
if(ov===want||ot===want||(n&&(+ov===n||+ot===n))||(key==='month'&&n&&(ot.indexOf(MONTHS[n-1].slice(0,3))===0))||(key==='region'&&ot.indexOf(want)>=0&&want.length>2)){
el.selectedIndex=i;el.dispatchEvent(new Event('change',{bubbles:true}));return true}}return false}
var filled=0,docs=[document];
for(var f=0;f<window.frames.length;f++){try{if(window.frames[f].document)docs.push(window.frames[f].document)}catch(e){}}
docs.forEach(function(doc){doc.querySelectorAll('input,select,textarea').forEach(function(el){
var t=(el.type||'').toLowerCase();if(['hidden','checkbox','radio','submit','button','password','file','image','reset'].indexOf(t)>=0)return;
if(el.disabled||el.readOnly||(el.value&&el.tagName!=='SELECT'))return;
var k=keyFor(el,doc);if(!k)return;var v=V[k];if(!v)return;
if(el.tagName==='SELECT'){if(setSelect(el,v,k))filled++;return}
if(t==='date'&&k==='dob')v=V.dobIso;setVal(el,v);filled++;
el.style.outline='2px solid #2c6e6a'})});
var box=document.createElement('div');box.textContent=filled?('Fennec filled '+filled+' field'+(filled===1?'':'s')+'. Check them, tick the terms yourself, then submit.'):'Fennec found no fields it recognised here. If the form is in a box from another site, use the copy buttons in Fennec instead.';
box.style.cssText='position:fixed;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);background:#1f2937;color:#fff;padding:10px 14px;border-radius:10px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:90vw';
document.body.appendChild(box);setTimeout(function(){box.remove()},6000)})(__DATA__)`

export function makeBookmarklet(d: EntryDetails): string {
  const data = JSON.stringify(d).replace(/</g, '\\u003c')
  const code = SOURCE.replace('__DATA__', data).replace(/\n/g, '')
  return 'javascript:' + encodeURIComponent(code)
}
