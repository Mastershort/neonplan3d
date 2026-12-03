var H=globalThis,I=H.ShadowRoot&&(H.ShadyCSS===void 0||H.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,V=Symbol(),ce=new WeakMap,M=class{constructor(e,n,t){if(this._$cssResult$=!0,t!==V)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=n}get styleSheet(){let e=this.o,n=this.t;if(I&&e===void 0){let t=n!==void 0&&n.length===1;t&&(e=ce.get(n)),e===void 0&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),t&&ce.set(n,e))}return e}toString(){return this.cssText}},ue=i=>new M(typeof i=="string"?i:i+"",void 0,V),j=(i,...e)=>{let n=i.length===1?i[0]:e.reduce((t,o,r)=>t+(s=>{if(s._$cssResult$===!0)return s.cssText;if(typeof s=="number")return s;throw Error("Value passed to 'css' function must be a 'css' function result: "+s+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(o)+i[r+1],i[0]);return new M(n,i,V)},de=(i,e)=>{if(I)i.adoptedStyleSheets=e.map(n=>n instanceof CSSStyleSheet?n:n.styleSheet);else for(let n of e){let t=document.createElement("style"),o=H.litNonce;o!==void 0&&t.setAttribute("nonce",o),t.textContent=n.cssText,i.appendChild(t)}},G=I?i=>i:i=>i instanceof CSSStyleSheet?(e=>{let n="";for(let t of e.cssRules)n+=t.cssText;return ue(n)})(i):i;var{is:Ie,defineProperty:Ne,getOwnPropertyDescriptor:De,getOwnPropertyNames:Ue,getOwnPropertySymbols:Be,getPrototypeOf:We}=Object,N=globalThis,pe=N.trustedTypes,Ve=pe?pe.emptyScript:"",je=N.reactiveElementPolyfillSupport,R=(i,e)=>i,K={toAttribute(i,e){switch(e){case Boolean:i=i?Ve:null;break;case Object:case Array:i=i==null?i:JSON.stringify(i)}return i},fromAttribute(i,e){let n=i;switch(e){case Boolean:n=i!==null;break;case Number:n=i===null?null:Number(i);break;case Object:case Array:try{n=JSON.parse(i)}catch{n=null}}return n}},me=(i,e)=>!Ie(i,e),he={attribute:!0,type:String,converter:K,reflect:!1,useDefault:!1,hasChanged:me};Symbol.metadata??=Symbol("metadata"),N.litPropertyMetadata??=new WeakMap;var f=class extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,n=he){if(n.state&&(n.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((n=Object.create(n)).wrapped=!0),this.elementProperties.set(e,n),!n.noAccessor){let t=Symbol(),o=this.getPropertyDescriptor(e,t,n);o!==void 0&&Ne(this.prototype,e,o)}}static getPropertyDescriptor(e,n,t){let{get:o,set:r}=De(this.prototype,e)??{get(){return this[n]},set(s){this[n]=s}};return{get:o,set(s){let a=o?.call(this);r?.call(this,s),this.requestUpdate(e,a,t)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??he}static _$Ei(){if(this.hasOwnProperty(R("elementProperties")))return;let e=We(this);e.finalize(),e.l!==void 0&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(R("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(R("properties"))){let n=this.properties,t=[...Ue(n),...Be(n)];for(let o of t)this.createProperty(o,n[o])}let e=this[Symbol.metadata];if(e!==null){let n=litPropertyMetadata.get(e);if(n!==void 0)for(let[t,o]of n)this.elementProperties.set(t,o)}this._$Eh=new Map;for(let[n,t]of this.elementProperties){let o=this._$Eu(n,t);o!==void 0&&this._$Eh.set(o,n)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){let n=[];if(Array.isArray(e)){let t=new Set(e.flat(1/0).reverse());for(let o of t)n.unshift(G(o))}else e!==void 0&&n.push(G(e));return n}static _$Eu(e,n){let t=n.attribute;return t===!1?void 0:typeof t=="string"?t:typeof e=="string"?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),this.renderRoot!==void 0&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){let e=new Map,n=this.constructor.elementProperties;for(let t of n.keys())this.hasOwnProperty(t)&&(e.set(t,this[t]),delete this[t]);e.size>0&&(this._$Ep=e)}createRenderRoot(){let e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return de(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,n,t){this._$AK(e,t)}_$ET(e,n){let t=this.constructor.elementProperties.get(e),o=this.constructor._$Eu(e,t);if(o!==void 0&&t.reflect===!0){let r=(t.converter?.toAttribute!==void 0?t.converter:K).toAttribute(n,t.type);this._$Em=e,r==null?this.removeAttribute(o):this.setAttribute(o,r),this._$Em=null}}_$AK(e,n){let t=this.constructor,o=t._$Eh.get(e);if(o!==void 0&&this._$Em!==o){let r=t.getPropertyOptions(o),s=typeof r.converter=="function"?{fromAttribute:r.converter}:r.converter?.fromAttribute!==void 0?r.converter:K;this._$Em=o;let a=s.fromAttribute(n,r.type);this[o]=a??this._$Ej?.get(o)??a,this._$Em=null}}requestUpdate(e,n,t,o=!1,r){if(e!==void 0){let s=this.constructor;if(o===!1&&(r=this[e]),t??=s.getPropertyOptions(e),!((t.hasChanged??me)(r,n)||t.useDefault&&t.reflect&&r===this._$Ej?.get(e)&&!this.hasAttribute(s._$Eu(e,t))))return;this.C(e,n,t)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(e,n,{useDefault:t,reflect:o,wrapped:r},s){t&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,s??n??this[e]),r!==!0||s!==void 0)||(this._$AL.has(e)||(this.hasUpdated||t||(n=void 0),this._$AL.set(e,n)),o===!0&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(n){Promise.reject(n)}let e=this.scheduleUpdate();return e!=null&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[o,r]of this._$Ep)this[o]=r;this._$Ep=void 0}let t=this.constructor.elementProperties;if(t.size>0)for(let[o,r]of t){let{wrapped:s}=r,a=this[o];s!==!0||this._$AL.has(o)||a===void 0||this.C(o,void 0,r,a)}}let e=!1,n=this._$AL;try{e=this.shouldUpdate(n),e?(this.willUpdate(n),this._$EO?.forEach(t=>t.hostUpdate?.()),this.update(n)):this._$EM()}catch(t){throw e=!1,this._$EM(),t}e&&this._$AE(n)}willUpdate(e){}_$AE(e){this._$EO?.forEach(n=>n.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(n=>this._$ET(n,this[n])),this._$EM()}updated(e){}firstUpdated(e){}};f.elementStyles=[],f.shadowRootOptions={mode:"open"},f[R("elementProperties")]=new Map,f[R("finalized")]=new Map,je?.({ReactiveElement:f}),(N.reactiveElementVersions??=[]).push("2.1.2");var ee=globalThis,ge=i=>i,D=ee.trustedTypes,fe=D?D.createPolicy("lit-html",{createHTML:i=>i}):void 0,we="$lit$",_=`lit$${Math.random().toFixed(9).slice(2)}$`,$e="?"+_,Ge=`<${$e}>`,w=document,T=()=>w.createComment(""),O=i=>i===null||typeof i!="object"&&typeof i!="function",te=Array.isArray,Ke=i=>te(i)||typeof i?.[Symbol.iterator]=="function",Y=`[ 	
\f\r]`,C=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,_e=/-->/g,be=/>/g,v=RegExp(`>|${Y}(?:([^\\s"'>=/]+)(${Y}*=${Y}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),ye=/'/g,ve=/"/g,ke=/^(?:script|style|textarea|title)$/i,ne=i=>(e,...n)=>({_$litType$:i,strings:e,values:n}),l=ne(1),Se=ne(2),lt=ne(3),$=Symbol.for("lit-noChange"),u=Symbol.for("lit-nothing"),xe=new WeakMap,x=w.createTreeWalker(w,129);function Ee(i,e){if(!te(i)||!i.hasOwnProperty("raw"))throw Error("invalid template strings array");return fe!==void 0?fe.createHTML(e):e}var Ye=(i,e)=>{let n=i.length-1,t=[],o,r=e===2?"<svg>":e===3?"<math>":"",s=C;for(let a=0;a<n;a++){let d=i[a],p,m,c=-1,h=0;for(;h<d.length&&(s.lastIndex=h,m=s.exec(d),m!==null);)h=s.lastIndex,s===C?m[1]==="!--"?s=_e:m[1]!==void 0?s=be:m[2]!==void 0?(ke.test(m[2])&&(o=RegExp("</"+m[2],"g")),s=v):m[3]!==void 0&&(s=v):s===v?m[0]===">"?(s=o??C,c=-1):m[1]===void 0?c=-2:(c=s.lastIndex-m[2].length,p=m[1],s=m[3]===void 0?v:m[3]==='"'?ve:ye):s===ve||s===ye?s=v:s===_e||s===be?s=C:(s=v,o=void 0);let g=s===v&&i[a+1].startsWith("/>")?" ":"";r+=s===C?d+Ge:c>=0?(t.push(p),d.slice(0,c)+we+d.slice(c)+_+g):d+_+(c===-2?a:g)}return[Ee(i,r+(i[n]||"<?>")+(e===2?"</svg>":e===3?"</math>":"")),t]},L=class i{constructor({strings:e,_$litType$:n},t){let o;this.parts=[];let r=0,s=0,a=e.length-1,d=this.parts,[p,m]=Ye(e,n);if(this.el=i.createElement(p,t),x.currentNode=this.el.content,n===2||n===3){let c=this.el.content.firstChild;c.replaceWith(...c.childNodes)}for(;(o=x.nextNode())!==null&&d.length<a;){if(o.nodeType===1){if(o.hasAttributes())for(let c of o.getAttributeNames())if(c.endsWith(we)){let h=m[s++],g=o.getAttribute(c).split(_),k=/([.?@])?(.*)/.exec(h);d.push({type:1,index:r,name:k[2],strings:g,ctor:k[1]==="."?J:k[1]==="?"?Z:k[1]==="@"?X:E}),o.removeAttribute(c)}else c.startsWith(_)&&(d.push({type:6,index:r}),o.removeAttribute(c));if(ke.test(o.tagName)){let c=o.textContent.split(_),h=c.length-1;if(h>0){o.textContent=D?D.emptyScript:"";for(let g=0;g<h;g++)o.append(c[g],T()),x.nextNode(),d.push({type:2,index:++r});o.append(c[h],T())}}}else if(o.nodeType===8)if(o.data===$e)d.push({type:2,index:r});else{let c=-1;for(;(c=o.data.indexOf(_,c+1))!==-1;)d.push({type:7,index:r}),c+=_.length-1}r++}}static createElement(e,n){let t=w.createElement("template");return t.innerHTML=e,t}};function S(i,e,n=i,t){if(e===$)return e;let o=t!==void 0?n._$Co?.[t]:n._$Cl,r=O(e)?void 0:e._$litDirective$;return o?.constructor!==r&&(o?._$AO?.(!1),r===void 0?o=void 0:(o=new r(i),o._$AT(i,n,t)),t!==void 0?(n._$Co??=[])[t]=o:n._$Cl=o),o!==void 0&&(e=S(i,o._$AS(i,e.values),o,t)),e}var q=class{constructor(e,n){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=n}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){let{el:{content:n},parts:t}=this._$AD,o=(e?.creationScope??w).importNode(n,!0);x.currentNode=o;let r=x.nextNode(),s=0,a=0,d=t[0];for(;d!==void 0;){if(s===d.index){let p;d.type===2?p=new F(r,r.nextSibling,this,e):d.type===1?p=new d.ctor(r,d.name,d.strings,this,e):d.type===6&&(p=new Q(r,this,e)),this._$AV.push(p),d=t[++a]}s!==d?.index&&(r=x.nextNode(),s++)}return x.currentNode=w,o}p(e){let n=0;for(let t of this._$AV)t!==void 0&&(t.strings!==void 0?(t._$AI(e,t,n),n+=t.strings.length-2):t._$AI(e[n])),n++}},F=class i{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,n,t,o){this.type=2,this._$AH=u,this._$AN=void 0,this._$AA=e,this._$AB=n,this._$AM=t,this.options=o,this._$Cv=o?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode,n=this._$AM;return n!==void 0&&e?.nodeType===11&&(e=n.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,n=this){e=S(this,e,n),O(e)?e===u||e==null||e===""?(this._$AH!==u&&this._$AR(),this._$AH=u):e!==this._$AH&&e!==$&&this._(e):e._$litType$!==void 0?this.$(e):e.nodeType!==void 0?this.T(e):Ke(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==u&&O(this._$AH)?this._$AA.nextSibling.data=e:this.T(w.createTextNode(e)),this._$AH=e}$(e){let{values:n,_$litType$:t}=e,o=typeof t=="number"?this._$AC(e):(t.el===void 0&&(t.el=L.createElement(Ee(t.h,t.h[0]),this.options)),t);if(this._$AH?._$AD===o)this._$AH.p(n);else{let r=new q(o,this),s=r.u(this.options);r.p(n),this.T(s),this._$AH=r}}_$AC(e){let n=xe.get(e.strings);return n===void 0&&xe.set(e.strings,n=new L(e)),n}k(e){te(this._$AH)||(this._$AH=[],this._$AR());let n=this._$AH,t,o=0;for(let r of e)o===n.length?n.push(t=new i(this.O(T()),this.O(T()),this,this.options)):t=n[o],t._$AI(r),o++;o<n.length&&(this._$AR(t&&t._$AB.nextSibling,o),n.length=o)}_$AR(e=this._$AA.nextSibling,n){for(this._$AP?.(!1,!0,n);e!==this._$AB;){let t=ge(e).nextSibling;ge(e).remove(),e=t}}setConnected(e){this._$AM===void 0&&(this._$Cv=e,this._$AP?.(e))}},E=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,n,t,o,r){this.type=1,this._$AH=u,this._$AN=void 0,this.element=e,this.name=n,this._$AM=o,this.options=r,t.length>2||t[0]!==""||t[1]!==""?(this._$AH=Array(t.length-1).fill(new String),this.strings=t):this._$AH=u}_$AI(e,n=this,t,o){let r=this.strings,s=!1;if(r===void 0)e=S(this,e,n,0),s=!O(e)||e!==this._$AH&&e!==$,s&&(this._$AH=e);else{let a=e,d,p;for(e=r[0],d=0;d<r.length-1;d++)p=S(this,a[t+d],n,d),p===$&&(p=this._$AH[d]),s||=!O(p)||p!==this._$AH[d],p===u?e=u:e!==u&&(e+=(p??"")+r[d+1]),this._$AH[d]=p}s&&!o&&this.j(e)}j(e){e===u?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}},J=class extends E{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===u?void 0:e}},Z=class extends E{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==u)}},X=class extends E{constructor(e,n,t,o,r){super(e,n,t,o,r),this.type=5}_$AI(e,n=this){if((e=S(this,e,n,0)??u)===$)return;let t=this._$AH,o=e===u&&t!==u||e.capture!==t.capture||e.once!==t.once||e.passive!==t.passive,r=e!==u&&(t===u||o);o&&this.element.removeEventListener(this.name,this,t),r&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}},Q=class{constructor(e,n,t){this.element=e,this.type=6,this._$AN=void 0,this._$AM=n,this.options=t}get _$AU(){return this._$AM._$AU}_$AI(e){S(this,e)}};var qe=ee.litHtmlPolyfillSupport;qe?.(L,F),(ee.litHtmlVersions??=[]).push("3.3.3");var Pe=(i,e,n)=>{let t=n?.renderBefore??e,o=t._$litPart$;if(o===void 0){let r=n?.renderBefore??null;t._$litPart$=o=new F(e.insertBefore(T(),r),r,void 0,n??{})}return o._$AI(i),o};var oe=globalThis,b=class extends f{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){let n=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=Pe(n,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return $}};b._$litElement$=!0,b.finalized=!0,oe.litElementHydrateSupport?.({LitElement:b});var Je=oe.litElementPolyfillSupport;Je?.({LitElement:b});(oe.litElementVersions??=[]).push("4.2.2");var re={natural:!0,signal:!0,shadows:!0,floors:1,cutDark:!0,sun:.45,ao:.45},U=[{id:"neon",base:"neon",group:"neon",aliases:["neon","standard"]},{id:"blueprint",base:"blueprint",group:"neon",aliases:["blueprint","bauplan","blaupause"]},{id:"day",base:"day",group:"neon",aliases:["tag","day","hell","light"]},{id:"focus",base:"neon",group:"neon",palette:{line:"#394150",dark:"#07090d",light:"#2c313a",hue:0,lift:.05,contrast:2.5},signal:!0,sun:.2,bg:["#030407","#0b0e14"],aliases:["fokus","focus","nacht","night","dunkel","dark"]},{id:"synth",base:"neon",group:"neon",palette:{line:"#ff3fd2",dark:"#12051f",light:"#3a1460",hue:.2,lift:.05,contrast:2.5},signal:!0,sun:.2,bg:["#08010f","#2a0838"],aliases:["synthwave","synth","retro","party"]},{id:"cozy",base:"day",group:"homely",...re,palette:null,bg:["#f1efeb","#d9d5ce"],aliases:["wohnlich","gem\xFCtlich","cozy","homely","echt","real"]},{id:"evening",base:"neon",group:"homely",...re,sun:.4,dim:.75,bg:["#14161c","#272630"],aliases:["wohnlich abend","abend","abendstimmung","evening","cozy evening"]},{id:"winter",base:"neon",group:"homely",...re,sun:.4,dim:.8,bg:["#0b1322","#1d2a40"],aliases:["winterabend","winter","advent","weihnachten","christmas"]},{id:"model",base:"day",group:"designed",palette:{line:"#8a8f98",dark:"#cfcac2",light:"#fbfaf7",hue:.08,lift:.35,contrast:3.2},signal:!0,sun:.3,ao:.3,shadows:!0,bg:["#eeece8","#d6d2cb"],aliases:["architekturmodell","modell","model","architect","wei\xDF","white"]},{id:"pastel",base:"day",group:"designed",palette:{line:"#3b3f5c",dark:"#b7c4e6",light:"#fff4ea",hue:.55,lift:.3,contrast:3},signal:!0,sun:.25,ao:.2,shadows:!0,bg:["#f4efe8","#e3e7f2"],aliases:["pastell","pastel","bunt","kids"]},{id:"warm",base:"day",group:"designed",palette:{line:"#5a4632",dark:"#b0906c",light:"#f4ead9",hue:.15,lift:.3,contrast:3},signal:!0,sun:.3,ao:.3,shadows:!0,bg:["#f0e7d7","#d9cbb3"],aliases:["warm","holz","papier","holz und papier","wood","paper"]}],xt=U.map(i=>i.id),wt=new Map(U.map(i=>[i.id,i])),ie=[];function Ae(i){ie=(i??[]).filter(e=>e&&typeof e.id=="string"&&e.id.startsWith("my_")&&typeof e.name=="string").map(e=>({...e,group:"custom",aliases:[e.name]}))}function Me(){return ie.length?[...U,...ie]:U}function Re(i,e,n={}){let t=["neon","homely","designed","custom"],o=Me();return l`${n.none?l`<option value="" ?selected=${!e}>${i("style_none")}</option>`:u}
    ${n.auto||n.house?l`<optgroup label=${i("style_group_auto")}>
          ${n.house?l`<option value="house" ?selected=${e==="house"}>${i("style_house")}</option>`:u}
          ${n.auto?l`<option value="auto" ?selected=${e==="auto"}>${i("theme_auto")}</option>`:u}
        </optgroup>`:u}
    ${t.filter(r=>o.some(s=>s.group===r)).map(r=>l`<optgroup label=${i(`style_group_${r}`)}>
            ${o.filter(s=>s.group===r).map(s=>l`<option value=${s.id} ?selected=${e===s.id}>${s.name??i(`style_${s.id}`)}</option>`)}
          </optgroup>`)}`}var y="main",Ze=i=>i&&i!==y?{plan:i}:{};async function Ce(i,e){return i.callWS({type:"neonplan3d/building/get",...Ze(e)})}async function Te(i){try{return await i.callWS({type:"neonplan3d/plans/list"})}catch{return{plans:[],trash:[],locate_plan:y}}}function Xe(i){return i==="hedge"||i==="fence"||i==="pergola"}function Qe(i){return(i.outdoor??[]).filter(e=>e.area_id&&e.points.length>=3&&!Xe(e.type)).map(e=>({id:e.id,name:(e.name??"").trim(),area_id:e.area_id??null,points:e.points,floor_material:"wood",outdoor:!0,panel:e.panel,hidden:e.hidden,no_state:e.no_state,decorative:e.decorative}))}function et(i){return i.decorative===!0?!0:i.rooms.length>0&&i.rooms.every(e=>e.decorative===!0)&&Qe(i).every(e=>e.decorative===!0)}function Oe(i){return i.floors.filter(e=>!et(e))}var tt={type:"none",pitch:35,overhang:.4},Mt={wall_exterior:.24,wall_interior:.12,grid:.05,north:0,roof:{...tt}};var nt=new Set(["lamp_ceiling","lamp_fan","lamp_downlight","lamp_spot","lamp_panel","lamp_pendant","lamp_floor","lamp_uplight","lamp_table","lamp_wall","led_strip","lamp_bollard","lamp_garden"]);var ot=new Set([...nt,"radiator","ac_unit","awning","robot_vacuum","inverter","home_battery","wallbox","meter","pool_pump","pool_heat_pump","pool_dosing","tv_board","tv_wall","neon_sign","desk","fridge","fridge_smart","stove","kitchen_tall","dishwasher","washer","dryer","kitchen","island","sink"]);var P=["pool","room_bar"];function A(){try{let i=new URLSearchParams(location.search).get("fp3d_lab");return i==="1"?localStorage.setItem("neonplan3d.lab","1"):i==="0"&&localStorage.removeItem("neonplan3d.lab"),localStorage.getItem("neonplan3d.lab")==="1"}catch{return!1}}var z=["walls","floors","temperature","humidity","co2"];function se(i,e){let n=e?.trim(),t=i?.card_templates;return n?t?.find(o=>o.id===n)??t?.find(o=>o.aliases?.includes(n)):void 0}var B=["fill","height","fullscreen_button","plan"];var W=()=>globalThis.__fp3dI18n||(()=>{throw new Error("NeonPlan 3D: the editor needs the main bundle loaded first")})(),Kt=W().EXTRA_LANGUAGES;var ae=(...i)=>W().languageReady(...i),Le=(...i)=>W().loadLanguage(...i);var Fe=(...i)=>W().translate(...i);var ze={height:420,walls:"auto",explode:!0,roof_fade:!0,roof:!0,plain:!1,room_bar:!1,room_bar_favorites:!1,camera_wall:!1,quality:"auto",stats:!1,markers:"important",heatmap:"none",theme:"neon",energy:!0,room_panel:!0,fill:!1,controls:!1,fullscreen_button:!1,room_names:!0,surroundings:!0,floor_stack:"dim",alerts:!0,alert_jump:!1,director:!1,voice:!1,scenes:!0,motion_trail:!1,time_travel:!1,household_card:!0,weather:!0,idle_return:0,controls_hidden:!1,controls_hide_after:0,marker_names:!1,view_only:!1,central:!0,pets:!0,ghost:!0,night:"off",idle_orbit:!1,angle_lock:!1,keep_view:!1,controls_side:"left",walk:!0,time_travel_range:"24h",time_travel_speed:360},le=class extends b{static properties={hass:{attribute:!1},_config:{state:!0},_floors:{state:!0},_templates:{state:!0},_plans:{state:!0},_mapFloor:{state:!0},_showForm:{state:!0},building:{attribute:!1},embedded:{type:Boolean},_tab:{state:!0}};fetchedPlan=null;plansAsked=!1;loading=!1;constructor(){super(),this._config={type:"custom:neonplan3d-card"},this._floors=[],this._templates=[],this._plans=[],this._mapFloor=null,this._showForm=!1,this.building=null,this.embedded=!1,this._tab="for"}setConfig(e){this._config=e}willUpdate(){if(this.hass&&!ae(this.hass.language)&&Le(this.hass.language).then(()=>this.requestUpdate()),this.building)this.takePlan(this.building);else if(this.hass&&!this.loading&&(!this._floors.length||this.fetchedPlan!==this.planOfCard)){let e=this.planOfCard;this.loading=!0,this.fetchedPlan=e,Ce(this.hass,e).then(n=>{this.loading=!1,this.takePlan(n.building)},()=>this.loading=!1)}this.hass&&!this.building&&!this.plansAsked&&(this.plansAsked=!0,Te(this.hass).then(e=>this._plans=e.plans))}plan=null;get planOfCard(){let e=this._config?.plan;return e&&e!=="site"?e:y}takePlan(e){e!==this.plan&&(this.plan=e,this._floors=Oe(e).map(n=>({id:n.id,name:n.name,rooms:[...n.rooms.filter(t=>!t.decorative).map(t=>({id:t.id,name:t.name??t.id,points:t.points,outdoor:!1})),...(n.outdoor??[]).filter(t=>t.area_id&&t.name&&!t.decorative).map(t=>({id:t.id,name:t.name??t.id,points:t.points,outdoor:!0}))]})),this._templates=(e.card_templates??[]).map(n=>({id:n.id,name:n.name})))}renderTemplate(){let e=this._config.template,n=se(this.plan,e),t=n?.id??e,o=this.hass?.user?.is_admin?l`<a class="more" href=${`/neonplan3d?settings=cards${this.planOfCard!==y?`&plan=${encodeURIComponent(this.planOfCard)}`:""}${n?`&template=${encodeURIComponent(n.id)}`:""}`} target="_blank" rel="noopener"
          >${this.t(n?"card_template_open":"card_template_make")} ↗</a
        >`:u;return l`<h3>${this.t("card_template")}</h3>
      <label class="field wide">
        <select @change=${r=>this.pickTemplate(r.target.value||void 0)}>
          <option value="" ?selected=${!e}>${this.t("card_template_none")}</option>
          ${this._templates.map(r=>l`<option value=${r.id} ?selected=${r.id===t}>${r.name}</option>`)}
          ${e&&!n?l`<option value=${e} selected>${e}</option>`:u}
        </select>
      </label>
      <p class="hint">${this.t(e?"card_template_on":"card_template_hint")}</p>
      ${e&&this.ownOptions().length?l`<div class="own">
            ${this.t("card_template_own",{list:this.ownOptions().join(", ")})}
            <button
              class="more"
              @click=${()=>this.emit({type:this._config.type,template:e,...Object.fromEntries(B.filter(r=>this._config[r]!==void 0).map(r=>[r,this._config[r]]))})}
            >
              ${this.t("card_template_own_clear")}
            </button>
          </div>`:u}
      <div class="links">
        ${o}

      </div>`}ownOptions(){return Object.keys(this._config).filter(e=>e!=="type"&&e!=="template"&&!B.includes(e))}pickTemplate(e){this._showForm=!1;let n=Object.fromEntries(B.filter(t=>this._config[t]!==void 0).map(t=>[t,this._config[t]]));this.emit(e?{type:this._config.type,template:e,...n}:{type:this._config.type,...n})}emit(e){this._config=e,this.dispatchEvent(new CustomEvent("config-changed",{detail:{config:e},bubbles:!0,composed:!0}))}get templateOptions(){return this.embedded?{}:se(this.plan,this._config.template)?.config??{}}t(e,n){return Fe(this.hass,e,n)}get value(){return{...ze,...this.templateOptions,...this._config}}set(e,n){let t={...this._config},o=this.templateOptions,r=e in o?o[e]:ze[e];n===void 0||n===""||r===n?delete t[e]:t[e]=n,this._config=t,this.dispatchEvent(new CustomEvent("config-changed",{detail:{config:t},bubbles:!0,composed:!0}))}select(e,n,t,o){return l`<label class="field"
      >${this.t(n)}
      <select @change=${r=>this.set(e,r.target.value)}>
        ${t.map(([r,s])=>l`<option value=${r} ?selected=${r===o}>${this.t(s)}</option>`)}
      </select>
    </label>`}styleSelect(e,n,t,o){return Ae((this.building??this.plan)?.settings.styles_custom),l`<label class="field"
      >${this.t(n)}
      <select @change=${r=>this.set(e,r.target.value||void 0)}>
        ${Re(r=>this.t(r),t,o)}
      </select>
    </label>`}toggle(e,n,t){let o=this.value[e];return l`<label class="toggle">
      <input type="checkbox" .checked=${o} @change=${r=>this.set(e,r.target.checked)} />
      <span>${this.t(n)}${t?l`<small>${this.t(t)}</small>`:u}</span>
    </label>`}renderStartRoom(){let e=this.value,n=e.floor?this._floors.filter(o=>o.id===e.floor):this._floors,t=n.flatMap(o=>o.rooms.map(r=>({id:r.id,name:n.length>1?`${o.name} \xB7 ${r.name}`:r.name})));return l`<label class="field wide"
      >${this.t("card_room")}
      <select @change=${o=>this.set("room",o.target.value||void 0)}>
        <option value="" ?selected=${!e.room}>${this.t("card_room_none")}</option>
        ${t.map(o=>l`<option value=${o.id} ?selected=${o.id===e.room}>${o.name}</option>`)}
        ${e.room&&!t.some(o=>o.id===e.room)?l`<option value=${e.room} selected>${e.room}</option>`:u}
      </select>
    </label>`}renderPlan(){if(this._plans.length<2)return u;let e=this._config.plan??y,n=t=>t.name||(t.id===y?this.t("plan_main"):t.id);return l`<label class="field wide"
      >${this.t("card_plan")}
      <select
        @change=${t=>{let o=t.target.value,r={...this._config};delete r.rooms,delete r.room,delete r.floor,delete r.template,o===y?delete r.plan:r.plan=o,this._config=r,this._floors=[],this.dispatchEvent(new CustomEvent("config-changed",{detail:{config:r},bubbles:!0,composed:!0}))}}
      >
        ${this._plans.map(t=>l`<option value=${t.id} ?selected=${t.id===e}>${t.icon||"\u{1F3E0}"} ${n(t)}</option>`)}
        ${this._plans.some(t=>t.site?.on)?l`<option value="site" ?selected=${e==="site"}>🏘 ${this.t("plan_site")}</option>`:u}
      </select>
    </label>`}renderRooms(){let e=this.value,n=new Set(this._config.rooms??[]),t=c=>{let h=n.has(c)?[...n].filter(g=>g!==c):[...n,c];this.set("rooms",h.length?h:void 0)},o=this._floors.find(c=>c.id===this._mapFloor)??this._floors.find(c=>c.rooms.some(h=>n.has(h.id)))??this._floors[0],r=o?.rooms.flatMap(c=>c.points)??[],s=r.map(c=>c[0]),a=r.map(c=>c[1]),d=.6,p=r.length?[Math.min(...s)-d,Math.min(...a)-d,Math.max(...s)-Math.min(...s)+2*d,Math.max(...a)-Math.min(...a)+2*d]:[0,0,1,1],m=c=>[c.reduce((h,g)=>h+g[0],0)/c.length,c.reduce((h,g)=>h+g[1],0)/c.length];return l`<div class="field wide rooms">
      <span>${this.t("card_rooms")}</span>
      <small>${this.t("card_rooms_hint")}</small>
      ${this._floors.length>1?l`<div class="tabs">
            ${this._floors.map(c=>l`<button type="button" aria-pressed=${c.id===o?.id} @click=${()=>this._mapFloor=c.id}>${c.name}</button>`)}
          </div>`:u}
      ${o?l`<svg class="map" viewBox=${p.join(" ")} role="group" aria-label=${this.t("card_rooms")}>
            ${o.rooms.filter(c=>c.points.length>=3).map(c=>{let[h,g]=m(c.points),k=n.has(c.id);return Se`<g class=${`room ${k?"on":""} ${c.outdoor?"out":""}`} @click=${()=>t(c.id)}>
                  <polygon points=${c.points.map(He=>He.join(",")).join(" ")}></polygon>
                  <text x=${h} y=${g} font-size=${Math.max(p[2],p[3])/32}>${c.name}</text>
                </g>`})}
          </svg>`:u}
      <div class="checks">
        ${this._floors.flatMap(c=>c.rooms.map(h=>l`<label class="check"
              ><input type="checkbox" .checked=${n.has(h.id)} @change=${()=>t(h.id)} />${this._floors.length>1?`${c.name} \xB7 `:""}${h.name}</label
            >`))}
      </div>
      ${n.size?l`<label class="toggle">
            <input type="checkbox" .checked=${e.rooms_lock===!1} @change=${c=>this.set("rooms_lock",c.target.checked?!1:void 0)} />
            <span>${this.t("card_rooms_leave")}<small>${this.t("card_rooms_leave_hint")}</small></span>
          </label>`:u}
    </div>`}renderTimeTravel(){let e=this.value,n=[[60,this.t("tt_speed",{s:"1 min"})],[360,this.t("tt_speed",{s:"10 s"})],[900,this.t("tt_speed",{s:"4 s"})],[3600,this.t("tt_speed",{s:"1 s"})],...e.time_travel_range==="7d"?[[14400,this.t("card_tt_speed_day")]]:[]];return l`<div class="grid">
      ${this.select("time_travel_range","card_tt_range",[["24h","card_tt_range_24h"],["7d","card_tt_range_7d"]],e.time_travel_range)}
      <label class="field"
        >${this.t("card_tt_speed")}
        <select @change=${t=>this.set("time_travel_speed",Number(t.target.value))}>
          ${n.map(([t,o])=>l`<option value=${t} ?selected=${t===e.time_travel_speed}>${o}</option>`)}
        </select>
      </label>
    </div>`}renderPurpose(){let e=this.value,n=e.phone===!0,t=new Set(this._config.phone_hide??this.templateOptions.phone_hide??[]),o=(r,s,a)=>l`<label class="toggle">
        <input
          type="checkbox"
          .checked=${!t.has(r)}
          @change=${d=>{let p=new Set(t);d.target.checked?p.delete(r):p.add(r),this.set("phone_hide",p.size?["rooms","covers","favorites"].filter(m=>p.has(m)):void 0)}}
        />
        <span>${this.t(s)}<small>${this.t(a)}</small></span>
      </label>`;return l`<h3>${this.t("card_for")}</h3>
      <div class="purpose">
        <button type="button" aria-pressed=${!n} @click=${()=>this.set("phone",void 0)}>🖥 ${this.t("card_for_large")}</button>
        <button
          type="button"
          aria-pressed=${n}
          @click=${()=>{this.set("phone",!0),this.set("fill",!0)}}
        >
          📱 ${this.t("card_for_phone")}
        </button>
      </div>
      <p class="hint">${this.t(n?"card_for_phone_hint":"card_for_large_hint")}</p>
      ${n?l`<h3>${this.t("card_section_phone")}</h3>
            ${o("rooms","card_phone_rooms","card_phone_rooms_hint")} ${o("covers","card_phone_covers","card_phone_covers_hint")}
            ${o("favorites","card_phone_favorites","card_phone_favorites_hint")}
            ${[0,1].map(r=>this.renderPlace(r))}
            <p class="hint">${this.t("card_phone_place_hint")}</p>
            <label class="toggle">
              <input type="checkbox" .checked=${e.phone_solo===!0} @change=${r=>this.set("phone_solo",r.target.checked||void 0)} />
              <span>${this.t("nav_solo")}<small>${this.t("card_phone_solo_hint")}</small></span>
            </label>
            <label class="toggle">
              <input type="checkbox" .checked=${e.phone_start==="now"} @change=${r=>this.set("phone_start",r.target.checked?"now":void 0)} />
              <span>${this.t("card_phone_start_now")}<small>${this.t("card_phone_start_now_hint")}</small></span>
            </label>`:u}`}renderPlace(e){let n=[...this._config.phone_places??this.templateOptions.phone_places??[]],t=n[e];if(e>0&&!n[e-1])return u;let o=s=>{s?n[e]=s:n.splice(e,1),this.set("phone_places",n.length?n:void 0)},r=Object.keys(this.hass?.states??{}).filter(s=>/^(scene|script)\./.test(s)).sort();return l`<div class="grid place">
      <label class="field"
        >${this.t("card_phone_place",{n:e+1})}
        <select
          @change=${s=>{let a=s.target.value;o(a?{kind:a,name:t?.name,icon:t?.icon,...a==="action"?{entity:r[0]}:a==="link"?{path:"/lovelace/0"}:{}}:null)}}
        >
          <option value="" ?selected=${!t}>${this.t("card_phone_place_none")}</option>
          ${["lights","climate","action","link"].map(s=>l`<option value=${s} ?selected=${t?.kind===s}>${this.t(`card_phone_place_${s}`)}</option>`)}
        </select>
      </label>
      ${t?l`<label class="field"
              >${this.t("card_phone_place_name")}
              <input type="text" maxlength="24" .value=${t.name??""} @change=${s=>o({...t,name:s.target.value.trim()||void 0})} />
            </label>
            <label class="field"
              >${this.t("card_phone_place_icon")}
              <input type="text" maxlength="4" placeholder="💡" .value=${t.icon??""} @change=${s=>o({...t,icon:s.target.value.trim()||void 0})} />
            </label>
            ${t.kind==="action"?l`<label class="field"
                  >${this.t("card_phone_place_entity")}
                  <select @change=${s=>o({...t,entity:s.target.value})}>
                    ${t.entity&&!r.includes(t.entity)?l`<option value=${t.entity} selected>${t.entity}</option>`:u}
                    ${r.map(s=>l`<option value=${s} ?selected=${s===t.entity}>${this.hass?.states[s]?.attributes.friendly_name??s}</option>`)}
                  </select>
                </label>`:t.kind==="link"?l`<label class="field"
                    >${this.t("card_phone_place_path")}
                    <input
                      type="text"
                      placeholder="/lovelace/energie"
                      .value=${t.path??""}
                      @change=${s=>{let a=s.target.value.trim();/^\/[^/]/.test(a)&&o({...t,path:a})}}
                    />
                  </label>`:u}`:u}
    </div>`}renderThumbsToggle(){let e=!this._config.floor,n=this._config.floor_thumbs??e;return l`<label class="toggle">
      <input
        type="checkbox"
        .checked=${n}
        @change=${t=>{let o=t.target.checked,r={...this._config};o===e?delete r.floor_thumbs:r.floor_thumbs=o,this._config=r,this.dispatchEvent(new CustomEvent("config-changed",{detail:{config:r},bubbles:!0,composed:!0}))}}
      />
      <span>${this.t("card_floor_thumbs")}<small>${this.t(this._config.floor?"card_floor_thumbs_hint_start":"card_floor_thumbs_hint")}</small></span>
    </label>`}renderControls(){let e=this._config.controls,n=!!e&&(e===!0||e.length>0),t=e===!0?[...z]:Array.isArray(e)?e:[],o=a=>this.set("controls",a.length===z.length?!0:a.length?a:void 0),r=this.value,s=[0,10,30,60,120];return l`<label class="toggle">
        <input type="checkbox" .checked=${n} @change=${a=>this.set("controls",a.target.checked?!0:void 0)} />
        <span>${this.t("card_controls")}<small>${this.t("card_controls_hint")}</small></span>
      </label>
      <label class="toggle">
        <input type="checkbox" .checked=${r.central} @change=${a=>this.set("central",a.target.checked?void 0:!1)} />
        <span>${this.t("card_central")}<small>${this.t("card_central_hint")}</small></span>
      </label>
      ${!P.includes("fun_pets")||A()?l`<label class="toggle">
            <input type="checkbox" .checked=${r.pets} @change=${a=>this.set("pets",a.target.checked?void 0:!1)} />
            <span>${this.t("card_pets")}<small>${this.t("card_pets_hint")}</small></span>
          </label>`:u}
      ${!P.includes("fun_halloween")||A()?l`<label class="toggle">
            <input type="checkbox" .checked=${r.ghost} @change=${a=>this.set("ghost",a.target.checked?void 0:!1)} />
            <span>${this.t("card_ghost")}<small>${this.t("card_ghost_hint")}</small></span>
          </label>`:u}
      <label class="toggle">
        <input type="checkbox" .checked=${r.marker_names} @change=${a=>this.set("marker_names",a.target.checked?!0:void 0)} />
        <span>${this.t("card_marker_names")}<small>${this.t("card_marker_names_hint")}</small></span>
      </label>
      <label class="toggle">
        <input type="checkbox" .checked=${r.view_only} @change=${a=>this.set("view_only",a.target.checked?!0:void 0)} />
        <span>${this.t("card_view_only")}<small>${this.t("card_view_only_hint")}</small></span>
      </label>
      <label class="toggle">
        <input type="checkbox" .checked=${r.controls_hidden} @change=${a=>this.set("controls_hidden",a.target.checked?!0:void 0)} />
        <span>${this.t("card_controls_hidden")}<small>${this.t("card_controls_hidden_hint")}</small></span>
      </label>
      <label class="field"
        >${this.t("card_controls_hide_after")}
        <select @change=${a=>this.set("controls_hide_after",Number(a.target.value)||void 0)}>
          ${s.map(a=>l`<option value=${a} ?selected=${r.controls_hide_after===a}>${a?this.t("card_hide_after_s",{n:a}):this.t("card_idle_off")}</option>`)}
        </select>
      </label>
      ${n?l`<div class="sub">
            ${z.map(a=>l`<label class="chip">
                <input
                  type="checkbox"
                  .checked=${t.includes(a)}
                  @change=${d=>o(d.target.checked?z.filter(p=>p===a||t.includes(p)):t.filter(p=>p!==a))}
                />
                ${this.t(`card_control_${a}`)}
              </label>`)}
          </div>`:u}`}renderKiosk(){let e=this.value,n=e.night==="off"||e.night==="sun"?e.night:"time",t=[0,1,2,5,10];return l`<h3>${this.t("card_section_kiosk")}</h3>
      <div class="grid">
        <label class="field"
          >${this.t("card_idle_return")}
          <select @change=${o=>this.set("idle_return",Number(o.target.value)||void 0)}>
            ${t.map(o=>l`<option value=${o*60} ?selected=${e.idle_return===o*60}>${o?this.t("card_idle_min",{n:o}):this.t("card_idle_off")}</option>`)}
          </select>
        </label>
        <label class="field"
          >${this.t("card_night")}
          <select @change=${o=>this.set("night",{off:void 0,sun:"sun",time:"22:00-06:00"}[o.target.value])}>
            <option value="off" ?selected=${n==="off"}>${this.t("card_night_off")}</option>
            <option value="sun" ?selected=${n==="sun"}>${this.t("card_night_sun")}</option>
            <option value="time" ?selected=${n==="time"}>${this.t("card_night_time")}</option>
          </select>
        </label>
        ${n==="time"?l`<label class="field wide"
              >${this.t("card_night_range")}
              <input
                type="text"
                pattern="\\d{1,2}:\\d{2}-\\d{1,2}:\\d{2}"
                placeholder="22:00-06:00"
                .value=${e.night}
                @change=${o=>this.set("night",o.target.value.trim()||void 0)}
              />
            </label>`:u}
      </div>
      <p class="hint">${this.t("card_idle_hint")}</p>
      ${this.toggle("idle_orbit","card_idle_orbit","card_idle_orbit_hint")}
      <div class="grid">
        <label class="field wide"
          >${this.t("card_dashboard")}
          <input type="text" placeholder="/lovelace/home" .value=${e.dashboard??""} @change=${o=>this.set("dashboard",o.target.value.trim()||void 0)} />
        </label>
        <label class="field wide"
          >${this.t("card_dashboard_label")}
          <input type="text" .value=${e.dashboard_label??""} @change=${o=>this.set("dashboard_label",o.target.value.trim()||void 0)} />
        </label>
      </div>
      <p class="hint">${this.t("card_dashboard_hint")}</p>`}renderFeatures(){let e=this.value,n=Object.keys(this.hass?.states??{}).filter(t=>t.startsWith("weather.")).sort();return l`<h3>${this.t("card_section_features")}</h3>
      ${this.toggle("alerts","card_alerts","card_alerts_hint")} ${this.toggle("alert_jump","card_alert_jump","card_alert_jump_hint")}
      ${this.toggle("director","card_director","card_director_hint")}
      ${this.toggle("voice","card_voice","card_voice_hint")}
      <div class="grid">
        <label class="field wide"
          >${this.t("screen_name")}
          <input type="text" placeholder=${this.t("screen_name_placeholder")} .value=${e.screen??""} @change=${t=>this.set("screen",t.target.value.trim()||void 0)} />
        </label>
      </div>
      <p class="hint">${this.t("screen_name_hint")}</p>
      <div class="grid">
        <label class="field wide"
          >${this.t("card_voice_area")}
          <select @change=${t=>this.set("voice_area",t.target.value||void 0)}>
            <option value="" ?selected=${!e.voice_area}>${this.t("card_voice_area_none")}</option>
            ${Object.values(this.hass?.areas??{}).sort((t,o)=>t.name.localeCompare(o.name)).map(t=>l`<option value=${t.area_id} ?selected=${t.area_id===e.voice_area}>${t.name}</option>`)}
            ${e.voice_area&&!this.hass?.areas?.[e.voice_area]?l`<option value=${e.voice_area} selected>${e.voice_area}</option>`:u}
          </select></label
        >
      </div>
      <p class="hint">${this.t("card_voice_area_hint")}</p>
      ${this.toggle("scenes","card_scenes","card_scenes_hint")}
      ${this.toggle("motion_trail","card_motion_trail","card_motion_trail_hint")} ${this.toggle("camera_wall","card_camera_wall","card_camera_wall_hint")}
      ${this.toggle("time_travel","card_time_travel","card_time_travel_hint")}
      ${e.time_travel?this.renderTimeTravel():u}
      ${!P.includes("household")||A()?this.toggle("household_card","card_household","card_household_hint"):u}
      ${this.toggle("weather","card_weather","card_weather_hint")}
      ${e.weather!==!1?l`<div class="grid">
            <label class="field wide"
              >${this.t("weather_entity")}
              <select @change=${t=>this.set("weather_entity",t.target.value||void 0)}>
                <option value="" ?selected=${!e.weather_entity}>${this.t("card_weather_plan")}</option>
                ${n.map(t=>l`<option value=${t} ?selected=${t===e.weather_entity}>${String(this.hass?.states[t]?.attributes.friendly_name??t)}</option>`)}
              </select>
            </label>
          </div>`:u}
      <p class="hint">${this.t("card_pro_hint")}</p>`}render(){if(this.hass&&!ae(this.hass.language))return u;let e=this.value,n=e.flows===void 0?"switch":e.flows?"on":"off",t=e.holograms===void 0?"switch":e.holograms?"on":"off";if(!this.embedded&&e.template)return l`${this.renderPlan()}${this.renderTemplate()}`;let o=[["for","card_tab_for"],["view","card_section_view"],["show","card_section_show"],["features","card_section_features"],["kiosk","card_section_kiosk"]].filter(([a])=>a!=="kiosk"||!e.phone),r=o.some(([a])=>a===this._tab)?this._tab:"for",s=a=>!this.embedded||r===a;return l`
      ${this.embedded?u:l`${this.renderPlan()}${this.renderTemplate()}`}
      ${this.embedded?l`<div class="tabs" role="tablist">
            ${o.map(([a,d])=>l`<button type="button" role="tab" aria-selected=${r===a} @click=${()=>this._tab=a}>${this.t(d)}</button>`)}
          </div>`:u}
      <section ?hidden=${!s("for")}>${this.renderPurpose()}</section>
      <section ?hidden=${!s("view")}>
      <h3>${this.t("card_section_view")}</h3>
      <div class="grid">
        <label class="field wide"
          >${this.t("card_floor")}
          <select @change=${a=>this.set("floor",a.target.value||void 0)}>
            <option value="" ?selected=${!e.floor}>${this.t("card_floor_house")}</option>
            ${this._floors.map(a=>l`<option value=${a.id} ?selected=${a.id===e.floor}>${a.name}</option>`)}
            ${e.floor&&!this._floors.some(a=>a.id===e.floor)?l`<option value=${e.floor} selected>${e.floor}</option>`:u}
          </select>
        </label>
        ${this.renderStartRoom()}
        ${this.renderRooms()}
        <label class="field"
          >${this.t("card_size")}
          <select @change=${a=>this.set("fill",a.target.value==="fill")}>
            <option value="fixed" ?selected=${!e.fill}>${this.t("card_size_fixed")}</option>
            <option value="fill" ?selected=${e.fill}>${this.t("card_size_fill")}</option>
          </select>
        </label>
        <label class="field" ?hidden=${e.fill}
          >${this.t("card_height")}
          <input
            type="number"
            min="150"
            max="2000"
            step="10"
            .value=${String(e.height)}
            @change=${a=>{let d=Math.round(Number(a.target.value));d>100&&this.set("height",d)}}
          />
        </label>
        ${this.styleSelect("theme","style",e.theme??"neon",{auto:!0,house:!0})}
        ${e.theme&&e.theme!=="house"&&e.theme!=="auto"?l`${this.styleSelect("theme_evening","theme_evening",this._config.theme_evening??"",{none:!0})}
              ${this.styleSelect("theme_night","theme_night",this._config.theme_night??"",{none:!0})}
              <p class="hint">${this.t("theme_schedule_hint")}</p>`:u}
        <label class="field"
          >${this.t("style_entity")}
          <input
            type="text"
            placeholder="input_select.neonplan_stil"
            .value=${this._config.style_entity??""}
            @change=${a=>this.set("style_entity",a.target.value.trim()||void 0)}
          />
        </label>
        ${this.styleSelect("zoom_style","zoom_style",this._config.zoom_style??"",{none:!0})}
        ${this._config.zoom_style?l`<label class="field" title=${this.t("zoom_late_hint")}
                >${this.t("zoom_late_early")} … ${this.t("zoom_late_late")}
                <input type="range" min="0" max="100" step="10" .value=${String(this._config.zoom_late??50)}
                  @change=${a=>{let d=Number(a.target.value);this.set("zoom_late",d===50?void 0:d)}} />
              </label>
              <label class="field" title=${this.t("zoom_scope_hint")}
                >${this.t("zoom_scope_all")} / ${this.t("zoom_scope_room")}
                <select @change=${a=>this.set("zoom_scope",a.target.value==="room"?"room":void 0)}>
                  <option value="all" ?selected=${this._config.zoom_scope!=="room"}>${this.t("zoom_scope_all")}</option>
                  <option value="room" ?selected=${this._config.zoom_scope==="room"}>${this.t("zoom_scope_room")}</option>
                </select>
              </label>
              <p class="hint">${this.t("zoom_style_hint")}</p>`:u}
        ${this.select("clock","clock",[["off","clock_off"],["tl","clock_tl"],["tr","clock_tr"],["bl","clock_bl"],["br","clock_br"]],e.clock??"off")}
        <label class="field"
          >${this.t("accent")}
          <input type="color" .value=${this._config.accent??"#37e0ff"} @input=${a=>this.set("accent",a.target.value)} />
          ${this._config.accent?l`<button type="button" class="link" @click=${()=>this.set("accent",void 0)}>${this.t("accent_reset")}</button>`:u}
        </label>
        ${this.select("walls","card_walls",[["auto","walls_auto"],["cut","walls_cut"]],e.walls)}
        ${this.select("quality","quality",[["auto","quality_auto"],["low","quality_low"],["high","quality_high"]],e.quality)}
        ${this.select("floor_stack","card_floor_stack",[["dim","floor_stack_dim"],["stacked","floor_stack_stacked"],["single","floor_stack_single"]],e.floor_stack)}
      </div>
      ${e.fill?l`<p class="hint">${this.t("card_fill_hint")}</p>`:u}
      <p class="hint">${this.t("card_quality_hint")}</p>
      </section>
      <section ?hidden=${!s("show")}>
      <h3>${this.t("card_section_show")}</h3>
      <div class="grid">
        ${this.select("markers","markers",[["none","markers_none"],["room","markers_room"],["important","markers_important"],["all","markers_all"]],e.markers)}
        ${this.select("marker_size","pin_size",[["small","pin_size_small"],["normal","pin_size_normal"],["large","pin_size_large"]],e.marker_size??"normal")}
        ${this.select("heatmap","heatmap",[["none","heat_off"],["temperature","heat_temperature"],["humidity","heat_humidity"],["co2","heat_co2"],["values","heat_values"]],e.heatmap)}
        <label class="field wide"
          >${this.t("flows")}
          <select @change=${a=>{let d=a.target.value;this.set("flows",d==="switch"?void 0:d==="on")}}>
            <option value="switch" ?selected=${n==="switch"}>${this.t("card_flows_switch")}</option>
            <option value="on" ?selected=${n==="on"}>${this.t("card_flows_on")}</option>
            <option value="off" ?selected=${n==="off"}>${this.t("card_flows_off")}</option>
          </select>
        </label>
        <label class="field wide"
          >${this.t("holos")}
          <select @change=${a=>{let d=a.target.value;this.set("holograms",d==="switch"?void 0:d==="on")}}>
            <option value="switch" ?selected=${t==="switch"}>${this.t("card_flows_switch")}</option>
            <option value="on" ?selected=${t==="on"}>${this.t("card_flows_on")}</option>
            <option value="off" ?selected=${t==="off"}>${this.t("card_flows_off")}</option>
          </select>
        </label>
      </div>
      ${e.phone?u:this.renderControls()}
      ${this.toggle("angle_lock","angle_lock","angle_lock_hint")} ${this.toggle("keep_view","keep_view","keep_view_hint")}
      ${e.phone?u:l`${this.toggle("walk","card_walk","card_walk_hint")}
            <div class="grid">${this.select("controls_side","controls_side",[["left","controls_left"],["right","controls_right"]],e.controls_side)}</div>
            ${this.renderThumbsToggle()}`}
      ${this.toggle("room_names","card_room_names")}
      ${(this.building??this.plan)?.settings.surroundings?this.toggle("surroundings","card_surroundings","card_surroundings_hint"):u}
      ${this.toggle("energy","card_energy")} ${this.toggle("room_panel","card_room_panel","card_room_panel_hint")}
      ${this.toggle("fullscreen_button","card_fullscreen_button","card_fullscreen_button_hint")}
      ${this.toggle("explode","card_explode")} ${this.toggle("roof","card_roof","card_roof_hint")} ${this.toggle("roof_fade","card_roof_fade","card_roof_fade_hint")} ${this.toggle("plain","card_plain","plain_hint")}
      ${!P.includes("room_bar")||A()?this.toggle("room_bar","card_room_bar","room_bar_hint"):u}
      ${this.value.room_bar&&(!P.includes("room_bar")||A())?this.toggle("room_bar_favorites","card_room_bar_favorites","card_room_bar_favorites_hint"):u} ${this.toggle("stats","card_stats","card_stats_hint")}
      </section>
      <section ?hidden=${!s("features")}>${this.renderFeatures()}</section>
      <section ?hidden=${!s("kiosk")}>${this.renderKiosk()}</section>
    `}static styles=j`
    :host {
      display: block;
      color: var(--primary-text-color);
    }
    h3 {
      margin: 18px 0 8px;
      font-size: 14px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--secondary-text-color);
    }
    h3:first-child {
      margin-top: 0;
    }
    /* only these rooms: the little map of a floor to tap them on, and the same as a list */
    .rooms {
      display: grid;
      gap: 6px;
    }
    .rooms small {
      color: var(--secondary-text-color);
      font-size: 12px;
    }
    .tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .tabs button {
      padding: 4px 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.4));
      border-radius: 14px;
      background: transparent;
      color: var(--primary-text-color);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .tabs button[aria-pressed="true"] {
      border-color: var(--primary-color);
      color: var(--primary-color);
    }
    .map {
      width: 100%;
      max-height: 260px;
      background: rgba(127, 127, 127, 0.08);
      border-radius: 8px;
    }
    .map .room {
      cursor: pointer;
    }
    .map polygon {
      fill: rgba(127, 127, 127, 0.18);
      stroke: var(--secondary-text-color);
      stroke-width: 0.05;
    }
    .map .out polygon {
      stroke-dasharray: 0.2 0.12;
    }
    .map .on polygon {
      fill: var(--primary-color);
      fill-opacity: 0.45;
      stroke: var(--primary-color);
    }
    .map text {
      fill: var(--primary-text-color);
      text-anchor: middle;
      dominant-baseline: middle;
      pointer-events: none;
    }
    .checks {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 14px;
      font-size: 13px;
    }
    .check {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .own {
      margin: 8px 0 0;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid rgba(255, 170, 60, 0.6);
      font-size: 13px;
    }
    .links {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    a.more {
      display: inline-block;
      text-decoration: none;
    }
    .more {
      margin: 8px 0 0;
      padding: 8px 12px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.4));
      border-radius: 8px;
      background: transparent;
      color: var(--primary-color);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px 12px;
    }
    [hidden] {
      display: none;
    }
    .wide {
      grid-column: 1 / -1;
    }
    .field {
      display: grid;
      gap: 4px;
      font-size: 13px;
      color: var(--secondary-text-color);
    }
    select,
    input[type="number"],
    input[type="text"] {
      box-sizing: border-box;
      width: 100%;
      min-height: 40px;
      padding: 8px 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.4));
      border-radius: 8px;
      background: var(--card-background-color, transparent);
      color: var(--primary-text-color);
      font: inherit;
      font-size: 14px;
    }
    select:hover,
    input[type="number"]:hover,
    input[type="text"]:hover {
      border-color: var(--primary-color);
    }
    select:focus,
    input[type="number"]:focus,
    input[type="text"]:focus {
      outline: none;
      border-color: var(--primary-color);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary-color) 30%, transparent);
    }
    /* the open list of a choice in the same colours as the field (else the browser's grey) */
    option,
    optgroup {
      background: var(--card-background-color, #fff);
      color: var(--primary-text-color);
    }
    /* inside NeonPlan's editor (card templates): neon headings, switches as rows that light up when on */
    :host([embedded]) h3 {
      color: var(--primary-color);
    }
    :host([embedded]) .toggle {
      padding: 8px 10px;
      margin: 2px 0;
      border-radius: 10px;
      border: 1px solid transparent;
    }
    :host([embedded]) .toggle:hover {
      background: var(--fp3d-field-hover, rgba(127, 127, 127, 0.08));
    }
    :host([embedded]) .toggle:has(input:checked) {
      border-color: color-mix(in srgb, var(--primary-color) 45%, transparent);
      background: color-mix(in srgb, var(--primary-color) 8%, transparent);
    }
    .toggle {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 8px 0;
      font-size: 14px;
      cursor: pointer;
    }
    .place {
      margin: 8px 0;
      padding: 10px;
      border: 1px dashed var(--divider-color, #8884);
      border-radius: 10px;
    }
    .tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-bottom: 14px;
      border-bottom: 1px solid var(--divider-color, #8884);
    }
    .tabs button {
      padding: 10px 14px;
      border: none;
      border-bottom: 2px solid transparent;
      margin-bottom: -1px;
      background: none;
      color: var(--secondary-text-color);
      font: inherit;
      font-size: 14px;
      cursor: pointer;
    }
    .tabs button[aria-selected="true"] {
      color: var(--primary-text-color);
      border-bottom-color: var(--primary-color);
      font-weight: 600;
    }
    :host([embedded]) section > h3:first-child {
      display: none;
    }
    .purpose {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .purpose button {
      flex: 1 1 160px;
      padding: 12px 10px;
      border: 1px solid var(--divider-color, #8884);
      border-radius: 10px;
      background: none;
      color: inherit;
      font: inherit;
      font-size: 14px;
      cursor: pointer;
    }
    .purpose button[aria-pressed="true"] {
      border-color: var(--primary-color);
      box-shadow: inset 0 0 0 1px var(--primary-color);
      font-weight: 600;
    }
    .toggle input {
      flex: none;
      width: 18px;
      height: 18px;
      margin: 1px 0 0;
      accent-color: var(--primary-color);
    }
    .sub {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 14px;
      margin: -2px 0 6px 28px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      cursor: pointer;
    }
    .chip input {
      width: 16px;
      height: 16px;
      margin: 0;
      accent-color: var(--primary-color);
    }
    .toggle small,
    .hint {
      display: block;
      margin: 2px 0 0;
      font-size: 12px;
      color: var(--secondary-text-color);
    }
    @media (max-width: 450px) {
      .grid {
        grid-template-columns: 1fr;
      }
    }
  `};customElements.get("neonplan3d-card-editor")||customElements.define("neonplan3d-card-editor",le);export{le as Floorplan3dCardEditor};
