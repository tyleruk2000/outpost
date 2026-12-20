/**
 * The script the Kiwix proxy adds to an archive's page so that passages can be marked on
 * it (modules/kiwix, after its `BRIDGE`), kept here as text so that the web tests can run
 * it against a real page.
 *
 * The page is in a sandbox with an origin of its own and stays there. The script:
 *
 * - reports what is selected on the page up to the reader, as words with a few words
 *   either side (`outpost:selection`), only to a window at the page's own address;
 * - takes one kind of message, `outpost:marks`, and only from the window that frames the
 *   page when that window is at the page's own address (Outpost's reader): a list of
 *   passages (an id, the words, the words either side; never a note) to paint with the
 *   CSS Custom Highlight API, which changes nothing in the page but one `<style>`;
 * - answers which of them it found and which it did not (`outpost:marked`).
 *
 * It is written for old browsers as the bridge is (no arrow functions, no `let`), and each
 * part is in a `try` so that a page it cannot read is left as it was.
 */
export const READER_MARKS_SCRIPT = `(function(){try{
var O=location.protocol+"//"+location.host,CTX=48,MAX=8000,SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,TEXTAREA:1};
var up=function(m){try{parent.postMessage(m,O)}catch(e){}};
var index=function(){
  var nodes=[],total=0,root=document.body;
  if(root){var w=document.createTreeWalker(root,4);for(var n=w.nextNode();n;n=w.nextNode()){var p=n.parentNode;if(p&&SKIP[p.nodeName])continue;nodes.push(n);total+=n.data.length}}
  var node=new Int32Array(total+1),off=new Int32Array(total+1),parts=[],count=0,last=true;
  for(var i=0;i<nodes.length;i++){var d=nodes[i].data;for(var j=0;j<d.length;j++){var c=d.charAt(j),s=/\\s/.test(c);if(s&&last)continue;parts.push(s?" ":c);node[count]=i;off[count]=j;count++;last=s}}
  return{text:parts.join(""),nodes:nodes,node:node,off:off,count:count};
};
var first=function(ix,test){var lo=0,hi=ix.count;while(lo<hi){var mid=(lo+hi)>>1;if(test(ix.nodes[ix.node[mid]],ix.off[mid]))hi=mid;else lo=mid+1}return lo};
var quote=function(ix,range){
  var s=first(ix,function(n,o){return range.comparePoint(n,o)>=0}),e=first(ix,function(n,o){return range.comparePoint(n,o+1)>0});
  while(s<e&&ix.text.charAt(s)===" ")s++;
  while(e>s&&ix.text.charAt(e-1)===" ")e--;
  if(e<=s)return null;
  return{exact:ix.text.slice(s,e).slice(0,MAX),prefix:ix.text.slice(Math.max(0,s-CTX),s),suffix:ix.text.slice(e,e+CTX)};
};
var single=function(v){return String(v).replace(/\\s+/g," ")};
var locate=function(ix,q){
  var exact=single(q.exact).replace(/^ | $/g,"");if(!exact)return null;
  var pre=single(q.prefix),suf=single(q.suffix),best=null,score=-1,t=ix.text;
  for(var at=t.indexOf(exact);at>=0;at=t.indexOf(exact,at+1)){
    var a=0,b=0,end=at+exact.length;
    while(a<pre.length&&a<at&&t.charAt(at-1-a)===pre.charAt(pre.length-1-a))a++;
    while(b<suf.length&&end+b<t.length&&t.charAt(end+b)===suf.charAt(b))b++;
    if(a+b>score){best=[at,end];score=a+b}
  }
  return best;
};
var rangeOf=function(ix,at){var r=document.createRange(),l=at[1]-1;r.setStart(ix.nodes[ix.node[at[0]]],ix.off[at[0]]);r.setEnd(ix.nodes[ix.node[l]],ix.off[l]+1);return r};

var lastSent="";
var selected=function(){try{
  var s=window.getSelection?window.getSelection():null,q=null;
  if(s&&!s.isCollapsed&&s.rangeCount)q=quote(index(),s.getRangeAt(0));
  var m={type:"outpost:selection",path:location.pathname,exact:q?q.exact:"",prefix:q?q.prefix:"",suffix:q?q.suffix:""};
  var key=m.exact+"\\n"+m.prefix+"\\n"+m.suffix;if(key===lastSent)return;lastSent=key;up(m);
}catch(e){}};
var timer=0;
document.addEventListener("selectionchange",function(){clearTimeout(timer);timer=setTimeout(selected,150)});

var marks=null,current=null,shown=null,styled=false;
var paint=function(){try{
  if(!marks)return;
  var ix=index(),found=[],missing=[],ranges=[],cur=null;
  for(var i=0;i<marks.length;i++){var at=ix.count?locate(ix,marks[i]):null;if(!at){missing.push(marks[i].id);continue}found.push(marks[i].id);var r=rangeOf(ix,at);if(marks[i].id===current)cur=r;else ranges.push(r)}
  var painted=false;
  try{if(typeof Highlight!=="undefined"&&typeof CSS!=="undefined"&&CSS.highlights){
    if(!styled){var st=document.createElement("style");st.textContent="::highlight(outpost-highlight){background-color:#f3df7c;color:#1c1b17}::highlight(outpost-highlight-current){background-color:#ecc53a;color:#1c1b17;text-decoration:underline 2px}";(document.head||document.documentElement).appendChild(st);styled=true}
    var all=new Highlight();for(var k=0;k<ranges.length;k++)all.add(ranges[k]);CSS.highlights.set("outpost-highlight",all);
    if(cur){var one=new Highlight();one.add(cur);CSS.highlights.set("outpost-highlight-current",one)}else CSS.highlights["delete"]("outpost-highlight-current");
    painted=true;
  }}catch(e){}
  if(cur&&shown!==current){shown=current;var el=cur.startContainer.parentElement;if(el&&el.scrollIntoView)el.scrollIntoView({block:"center"})}
  up({type:"outpost:marked",path:location.pathname,found:found,missing:missing,painted:painted});
}catch(e){}};
addEventListener("message",function(e){try{
  if(e.source!==parent||e.origin!==O)return;
  var d=e.data;if(!d||d.type!=="outpost:marks"||d.path!==location.pathname||!Array.isArray(d.marks))return;
  var list=[];
  for(var i=0;i<d.marks.length&&list.length<500;i++){var m=d.marks[i];if(!m||typeof m.id!=="string"||typeof m.exact!=="string"||m.exact.length>MAX)continue;list.push({id:m.id.slice(0,64),exact:m.exact,prefix:typeof m.prefix==="string"?m.prefix.slice(0,200):"",suffix:typeof m.suffix==="string"?m.suffix.slice(0,200):""})}
  marks=list;var next=typeof d.current==="string"?d.current.slice(0,64):null;if(next!==current)shown=null;current=next;
  paint();
}catch(x){}});
addEventListener("DOMContentLoaded",paint);addEventListener("load",paint);
}catch(e){}})();`;
