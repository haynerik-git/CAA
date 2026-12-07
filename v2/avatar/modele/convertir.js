// FBX Rocketbox -> GLB léger pour l'avatar : 2 maillages (corps, tête), seules les expressions utiles, textures 1024
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');
const [,,DIR,FBX,OUT,PFX0]=process.argv;const PFX=PFX0||'cm001';const TEX='/tmp/claude-0/s/573354214514/scratchpad/rb/tex';
const KEEP=['AK_01_BrowDownLeft','AK_02_BrowDownRight','AK_03_BrowInnerUp','AK_04_BrowOuterUpLeft','AK_05_BrowOuterUpRight','AK_06_CheekPuff',
 'AK_07_CheekSquintLeft','AK_08_CheekSquintRight','AK_09_EyeBlinkLeft','AK_10_EyeBlinkRight','AK_19_EyeSquintLeft','AK_20_EyeSquintRight',
 'AK_21_EyeWideLeft','AK_22_EyeWideRight','AK_25_JawOpen','AK_30_MouthFrownLeft','AK_31_MouthFrownRight','AK_32_MouthFunnel','AK_38_MouthPucker',
 'AK_44_MouthSmileLeft','AK_45_MouthSmileRight','AK_27_MouthClose','AU_45_Blink','SR_12_Eye_Right_Blink','SR_05_Eye_Left_Blink','AU_13_CheekPuffer','HB_07_MouthSmile','AU_12_LipCornerPuller','AK_52_TongueOut'];
(async()=>{const b=await chromium.launch();const pg=await b.newPage();
await pg.route('http://x/**',r=>{const u=decodeURIComponent(new URL(r.request().url()).pathname);let f;
  if(u==='/outils.js')f=path.join(__dirname,'outils.js');else if(u.startsWith('/tex/'))f=path.join(TEX,u.slice(5));else f=path.join(DIR,u);
  if(!fs.existsSync(f))return r.fulfill({status:404,body:''});r.fulfill({body:fs.readFileSync(f),contentType:f.endsWith('.js')?'text/javascript':f.endsWith('.jpg')?'image/jpeg':'application/octet-stream'})});
await pg.goto('http://x/vide');await pg.setContent('<script src="http://x/outils.js"></script>');await pg.waitForFunction(()=>window.FBXLoader);
pg.on('console',m=>console.log('page:',m.text()));
const b64=await pg.evaluate(async({FBX,KEEP,PFX})=>{
  const o=await new FBXLoader().loadAsync('http://x/'+FBX);let src=null;o.traverse(n=>{if(n.isSkinnedMesh)src=n});
  const g=src.geometry,dict=src.morphTargetDictionary||{};const tl=new THREE.TextureLoader();
  const tex=async(n,srgb)=>{const t=await tl.loadAsync('http://x/tex/'+n);if(srgb)t.colorSpace=THREE.SRGBColorSpace;t.userData.mimeType='image/jpeg';return t};
  // un maillage par matériau, avec seulement ses sommets
  const parts=[];
  const mats=[].concat(src.material);const byKind={corps:[],tete:[]};
  for(const grp of g.groups){const head=/head/.test(mats[grp.materialIndex].name);const ix=g.index?Array.from(g.index.array.slice(grp.start,grp.start+grp.count)):Array.from({length:grp.count},(_,k)=>grp.start+k);byKind[head?'tete':'corps'].push(...ix)}
  for(const [kind,list] of Object.entries(byKind)){const head=kind==='tete';
    const idx=Uint32Array.from(list);
    const map=new Map();const old=[];for(const v of idx){if(!map.has(v)){map.set(v,old.length);old.push(v)}}
    const ng=new THREE.BufferGeometry();
    for(const [name,att] of Object.entries(g.attributes)){const it=att.itemSize;const A=new att.array.constructor(old.length*it);old.forEach((v,k)=>{for(let c=0;c<it;c++)A[k*it+c]=att.array[v*it+c]});ng.setAttribute(name,new THREE.BufferAttribute(A,it,att.normalized))}
    ng.setIndex(Array.from(idx,v=>map.get(v)));
    if(head){const keep=[];const names=[];for(const k of KEEP){const full=Object.keys(dict).find(n=>n.endsWith('.'+k)||n===k);if(full===undefined)continue;const att=g.morphAttributes.position[dict[full]];
        const A=new Float32Array(old.length*3);old.forEach((v,j)=>{for(let c=0;c<3;c++)A[j*3+c]=att.array[v*3+c]});keep.push(new THREE.BufferAttribute(A,3));names.push(k.replace(/^[A-Z]+_\d+_/,''))}
      ng.morphAttributes.position=keep;ng.morphTargetsRelative=g.morphTargetsRelative}
    const mat=new THREE.MeshStandardMaterial({name:head?'tete':'corps',roughness:0.75,metalness:0,
      map:await tex(PFX+(head?'_head_color.jpg':'_body_color.jpg'),true),normalMap:await tex(PFX+(head?'_head_normal.jpg':'_body_normal.jpg'),false)});
    const m=new THREE.SkinnedMesh(ng,mat);m.name=head?'tete':'corps';
    if(head){m.morphTargetDictionary={};ng.morphAttributes.position.forEach((_,k)=>{});m.updateMorphTargets();}
    parts.push({m,head,names:head?ng.morphAttributes.position.map((_,k)=>k):null,old:old.length});
    if(head){m.userData.expressions=KEEP.filter(k=>Object.keys(dict).some(n=>n.endsWith('.'+k))).map(k=>k.replace(/^[A-Z]+_\d+_/,''));
      m.morphTargetDictionary=Object.fromEntries(m.userData.expressions.map((n,k)=>[n,k]));m.morphTargetInfluences=new Array(m.userData.expressions.length).fill(0)}
  }
  const parent=src.parent;src.removeFromParent();for(const p of parts){parent.add(p.m);p.m.bind(src.skeleton,src.bindMatrix)}
  // enlever les autres objets non utiles
  console.log('maillages',parts.map(p=>p.m.name+':'+p.old+' sommets').join(', '));
  const glb=await new Promise((res,rej)=>new GLTFExporter().parse(o,res,rej,{binary:true,onlyVisible:true}));
  let s='';const u=new Uint8Array(glb);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(s)},{FBX,KEEP,PFX});
fs.writeFileSync(OUT,Buffer.from(b64,'base64'));console.log(OUT,fs.statSync(OUT).size);await b.close()})();
