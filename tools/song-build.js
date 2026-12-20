#!/usr/bin/env node
// Builds a course song for Fermata from a public-domain LilyPond score.
//   node tools/song-build.js            convert, check against the MIDI, write the .musicxml, update Fermata.html
//   node tools/song-build.js --check    convert and check only (writes nothing)
//
// The Entertainer comes from the Mutopia Project (public domain): songs/entertainer/entertainer.ly. This reads the
// part of LilyPond that the file uses (\relative pitches, chords, ties, two voices, staff changes, repeats with
// endings, dynamics, hairpins, slurs, marcato, 8va, key changes), writes MusicXML, and checks every note's pitch,
// start and length against Mutopia's own MIDI of the same score (entertainer.mid). Any difference stops the build.
// No packages needed: Node's own zlib compresses the result for Fermata.html.
'use strict';
const fs=require('fs'), path=require('path'), zlib=require('zlib');

const ROOT=path.join(__dirname,'..');
const SONG={
  id:'entertainer',
  ly:path.join(ROOT,'songs/entertainer/entertainer.ly'),
  mid:path.join(ROOT,'songs/entertainer/entertainer.mid'),
  out:path.join(ROOT,'songs/entertainer/entertainer.musicxml'),
  title:'The Entertainer', subtitle:'A Ragtime Two Step', composer:'Scott Joplin',
  rights:'Public domain. Score from the Mutopia Project (Mutopia-2008/12/21-263), from the 1902 John Stark & Son edition.',
  tempo:72,
  fingering:path.join(ROOT,'songs/entertainer/fingering.txt'),
};
const DIV=12;                 // MusicXML divisions per quarter note
const BAR=DIV*2;              // 2/4

// ---------- reading the LilyPond text ----------
const NAT={c:0,d:2,e:4,f:5,g:7,a:9,b:11}, LET='cdefgab';
function stripComments(s){ return s.split('\n').map(l=>{ let q=false; for(let i=0;i<l.length;i++){ if(l[i]==='"') q=!q; if(!q && l[i]==='%') return l.slice(0,i); } return l; }).join('\n'); }

function parseScore(src){
  src=stripComments(src);
  const vars={};
  const re=/^(\w+)\s*=\s*\\relative\s+([a-g][',]*)\s*\{/mg; let m;
  while((m=re.exec(src))){
    let i=re.lastIndex, depth=1;
    while(depth && i<src.length){ if(src[i]==='{') depth++; else if(src[i]==='}') depth--; i++; }
    vars[m[1]]={start:m[2], body:src.slice(re.lastIndex, i-1)};
  }
  return vars;
}

// A pitch {L (0-6 letter index), alt, oct (scientific: C4 = middle C)} → MIDI number
const midiOf=p=>12*(p.oct+1)+NAT[LET[p.L]]+p.alt;
const stepNum=p=>p.oct*7+p.L;
// LilyPond \relative: the new note goes to the octave nearest the last one (a 4th or less, by letter), then ' and ,
function relPitch(prev, L, alt, marks){
  let best=null;
  for(let o=prev.oct-1;o<=prev.oct+1;o++){ const d=o*7+L-stepNum(prev); if(d>=-3 && d<=3){ best=o; break; } }
  let oct=best;
  for(const c of marks) oct+=c==='\''?1:-1;
  return {L, alt, oct};
}
function absPitch(tok){ // "c'" in \relative c' : c = C3, c' = C4
  const L=LET.indexOf(tok[0]); let oct=3; for(const c of tok.slice(1)) oct+=c==='\''?1:-1; return {L, alt:0, oct};
}

function parsePart(name, v, opts){
  const s=v.body; let i=0;
  const st={ staff:opts.staff, blank:false, ottava:0, prev:absPitch(v.start), lastDur:DIV };
  const events=[], marks=[], repeats=[];
  let pendingDir=[];   // markings that wait for the next note
  const ws=()=>{ while(i<s.length && /\s/.test(s[i])) i++; };
  const word=()=>{ ws(); const m=/^[A-Za-z]+/.exec(s.slice(i)); if(!m) throw new Error(name+': word expected at '+i+': '+s.slice(i,i+30)); i+=m[0].length; return m[0]; };
  const scheme=()=>{ // a # value: #'sym, ##t, #2, #UP, #(...)
    ws(); if(s[i]!=='#') return null; i++;
    if(s[i]==='('){ let d=0, j=i; do{ if(s[j]==='(') d++; else if(s[j]===')') d--; j++; }while(d && j<s.length); const v=s.slice(i,j); i=j; return v; }
    const m=/^[^\s{}|]+/.exec(s.slice(i)); i+=m[0].length; return m[0];
  };
  const str=()=>{ ws(); if(s[i]!=='"') throw new Error('string expected'); const j=s.indexOf('"',i+1); const v=s.slice(i+1,j); i=j+1; return v; };
  const markup=()=>{ ws(); if(s[i]!=='{') return word(); let d=0, j=i; do{ if(s[j]==='{') d++; else if(s[j]==='}') d--; j++; }while(d); const inner=s.slice(i+1,j-1); i=j; const q=/"([^"]*)"/.exec(inner); return {text:q?q[1]:'', italic:/\\italic/.test(inner)}; };
  const duration=()=>{
    const m=/^(16|32|1|2|4|8)(\.*)(\*(\d+)\/(\d+))?/.exec(s.slice(i));
    if(!m) return null; i+=m[0].length;
    let d=DIV*4/(+m[1]), shown={1:'whole',2:'half',4:'quarter',8:'eighth',16:'16th',32:'32nd'}[m[1]], add=d/2, dots=m[2].length;
    for(let k=0;k<dots;k++){ d+=add; add/=2; }
    const full=d; if(m[3]) d=d*(+m[4])/(+m[5]);
    return {d, type:shown, dots, scaled:!!m[3], full};
  };
  const pitchTok=()=>{
    const m=/^([a-g])((?:is)+|(?:es)+|s)?([',]*)([!?]?)/.exec(s.slice(i));
    if(!m) return null; if(m[2]==='s' && m[1]!=='a' && m[1]!=='e') return null;
    i+=m[0].length;
    const suf=m[2]||'', alt=suf==='s'?-1:suf.startsWith('is')?suf.length/2:suf.startsWith('es')?-suf.length/2:0;
    return {L:LET.indexOf(m[1]), alt, marks:m[3], force:m[4]==='!'};
  };
  // Post-events after a note or chord: dynamics, hairpins, slurs, beams, marcato, text
  const post=ev=>{
    for(;;){
      ws();
      const c=s[i];
      if(c==='-' || c==='^' || c==='_'){
        const n=s[i+1];
        if(n==='\\'){ i+=2; if('<>!'.includes(s[i])){ cmdMark(ev,s[i]); i++; continue; } const w=word(); if(w==='markup'){ const mk=markup(); ev.words=(ev.words||[]).concat([mk]); } else cmdMark(ev,w); continue; }
        if(n==='(' ){ i+=2; ev.slurStart=true; continue; }
        if(n===')' ){ i+=2; ev.slurStop=true; continue; }
        if(n==='[' || n===']'){ i+=2; continue; }   // written beams: beams are worked out by beat instead
        if(n==='^'){ i+=2; ev.marcato=true; continue; }
        if(n==='>'){ i+=2; ev.accent=true; continue; }
        if(n==='.'){ i+=2; ev.staccato=true; continue; }
        if(n==='"'){ i++; const t=str(); ev.words=(ev.words||[]).concat([{text:t}]); continue; }
        break;
      }
      if(c==='\\'){
        const m=/^\\(p|pp|mp|mf|f|ff|fz|sfz|<|>|!)(?![A-Za-z])/.exec(s.slice(i));
        if(m){ i+=m[0].length; cmdMark(ev,m[1]); continue; }
      }
      break;
    }
  };
  const cmdMark=(ev,w)=>{
    if(['p','pp','mp','mf','f','ff','fz','sfz'].includes(w)) ev.dyn=w;
    else if(w==='<') ev.wedge='crescendo';
    else if(w==='>') ev.wedge='diminuendo';
    else if(w==='!') ev.wedgeStop=true;
    else throw new Error(name+': unknown mark \\'+w);
  };

  // pos: the written tick; voice: 'main' or 'v1'/'v2' inside << \\ >>
  function seq(pos, voice, endCh){
    for(;;){
      ws();
      if(i>=s.length){ if(endCh) throw new Error(name+': missing '+endCh); return pos; }
      const c=s[i];
      if(c===endCh){ i++; return pos; }
      if(c==='|'){ i++; if(pos%BAR) throw new Error(name+': bar check failed at tick '+pos+' (bar '+(pos/BAR+1)+')'); continue; }
      if(c==='~'){ i++; const last=lastIn(voice); if(!last) throw new Error('tie with no note'); last.tie=true; continue; }
      if(c==='{'){ i++; pos=seq(pos, voice, '}'); continue; }
      if(c==='<' && s[i+1]==='<'){ i+=2; pos=simul(pos); continue; }
      if(c==='<'){ i++; pos=chord(pos, voice); continue; }
      if(c==='#'){ const v=scheme(); const om=/set-octavation\s+(-?\d)/.exec(v||''); if(om) st.ottava=+om[1]; continue; }
      if(c==='\\'){ i++; pos=command(pos, voice); continue; }
      if(c==='r' || c==='s'){
        const look=/^[rs](?![a-z])/.exec(s.slice(i));
        if(look){ i++; const du=duration()||{d:st.lastDur.d, type:st.lastDur.type, dots:st.lastDur.dots}; st.lastDur=du;
          const ev={part:name, voice, staff:st.staff, pos, dur:du.d, type:du.type, dots:du.dots, rest:c==='r', space:c==='s', notes:[]};
          post(ev); flushDir(ev); events.push(ev); pos+=du.d; continue; }
      }
      const p=pitchTok();
      if(p){
        const pitch=relPitch(st.prev, p.L, p.alt, p.marks); if(p.force) pitch.force=true; st.prev=pitch;
        const du=duration()||st.lastDur; st.lastDur=du;
        const ev={part:name, voice, staff:st.staff, pos, dur:du.d, type:du.type, dots:du.dots, notes:[pitch], hidden:st.blank, ottava:st.ottava};
        post(ev); flushDir(ev); events.push(ev); pos+=du.d; continue;
      }
      throw new Error(name+': cannot read at '+i+': '+JSON.stringify(s.slice(i,i+40)));
    }
  }
  function lastIn(voice){ for(let k=events.length-1;k>=0;k--) if(events[k].voice===voice && !events[k].rest && !events[k].space) return events[k]; return null; }
  function flushDir(ev){ if(pendingDir.length){ ev.before=pendingDir; pendingDir=[]; } }
  function chord(pos, voice){
    const notes=[]; let ref=st.prev, first=null;
    for(;;){
      ws(); if(s[i]==='>'){ i++; break; }
      const p=pitchTok(); if(!p) throw new Error(name+': chord note expected at '+i+': '+s.slice(i,i+20));
      const pitch=relPitch(ref, p.L, p.alt, p.marks); if(p.force) pitch.force=true; ref=pitch; if(!first) first=pitch; notes.push(pitch);
    }
    st.prev=first;
    const du=duration()||st.lastDur; st.lastDur=du;
    const ev={part:name, voice, staff:st.staff, pos, dur:du.d, type:du.type, dots:du.dots, notes, hidden:st.blank, ottava:st.ottava};
    post(ev); flushDir(ev); events.push(ev); return pos+du.d;
  }
  // << { a } \\ { b } >> : two voices. As LilyPond 2.10 does it (checked against Mutopia's MIDI), each element starts
  // from the pitch the one before ended on, and the music after the << >> carries on from where the last one ended.
  function simul(pos){
    const ends=[]; let n=0, afterFirst=null; const staff0=st.staff;
    for(;;){
      ws();
      if(s[i]==='>' && s[i+1]==='>'){ i+=2; break; }
      if(s[i]==='\\' && s[i+1]==='\\'){ i+=2; continue; }
      if(s[i]==='{'){ i++; n++; st.staff=staff0; ends.push(seq(pos, 'v'+n, '}')); if(n===1) afterFirst=st.prev; continue; }
      throw new Error(name+': << >> element expected');
    }
    st.staff=staff0;
    return Math.max(...ends);
  }
  function command(pos, voice){
    const w=word();
    switch(w){
      case 'key': { const k=word(); ws(); if(s[i]==='\\') i++; const mode=word(); ws(); const t=k==='c'?0:k==='f'?-1:k==='g'?1:null; if(t===null) throw new Error('key '+k); marks.push({pos, key:t, mode}); return pos; }
      case 'time': { ws(); const m=/^(\d+)\/(\d+)/.exec(s.slice(i)); i+=m[0].length; if(m[0]!=='2/4') throw new Error('time '+m[0]); return pos; }
      case 'clef': word(); return pos;
      case 'change': { word(); ws(); if(s[i]==='=') i++; st.staff=str()==='up'?1:2; return pos; }
      case 'override': { word(); scheme(); ws(); if(s[i]==='=') i++; scheme(); return pos; }
      case 'revert': word(); scheme(); return pos;
      case 'once': return pos;
      case 'stemUp': case 'stemDown': case 'stemNeutral': case 'break': return pos;
      case 'blanknotes': st.blank=true; return pos;
      case 'unblanknotes': st.blank=false; return pos;
      case 'bar': { const b=str(); marks.push({pos, bar:b}); return pos; }
      case 'repeat': {
        const kind=word(); ws(); const m=/^\d+/.exec(s.slice(i)); i+=m[0].length;
        if(kind!=='volta' || m[0]!=='2') throw new Error('repeat '+kind+' '+m[0]);
        ws(); if(s[i]!=='{') throw new Error('repeat body');
        i++; const start=pos; pos=seq(pos, voice, '}');
        const rep={start, bodyEnd:pos, alts:[]};
        ws();
        if(s.slice(i,i+12)==='\\alternative'){
          i+=12; ws(); if(s[i]!=='{') throw new Error('alternative'); i++;
          for(;;){ ws(); if(s[i]==='}'){ i++; break; } if(s[i]!=='{') throw new Error('alternative element'); i++; const a=pos; pos=seq(pos, voice, '}'); rep.alts.push({start:a, end:pos}); }
        }
        rep.end=pos; repeats.push(rep); return pos;
      }
      case 'f': case 'p': case 'mf': case 'mp': case 'ff': case 'pp': case 'fz': {
        const last=events[events.length-1]; cmdMark(last,w); return pos;
      }
      default: throw new Error(name+': unknown command \\'+w);
    }
  }
  const end=seq(0, 'main', null);
  return {events, marks, repeats, end};
}

// ---------- unfolding repeats (for the MIDI check and for analysis) ----------
// Returns [{from, to, shift}] spans of written ticks in playing order
function playOrder(repeats, end){
  const reps=repeats.slice().sort((a,b)=>a.start-b.start), spans=[]; let t=0;
  for(const r of reps){
    if(r.start>t) spans.push([t, r.start]);
    if(r.alts.length===2){ spans.push([r.start, r.bodyEnd], [r.alts[0].start, r.alts[0].end], [r.start, r.bodyEnd], [r.alts[1].start, r.alts[1].end]); }
    else if(!r.alts.length){ spans.push([r.start, r.bodyEnd], [r.start, r.bodyEnd]); }
    else throw new Error('alternatives: '+r.alts.length);
    t=r.end;
  }
  if(t<end) spans.push([t, end]);
  return spans;
}
// Sounding notes in playing order, ties joined: [{t, midi, dur}]
function soundingNotes(parts, spans){
  const out=[];
  for(const P of parts){
    const byVoice={};
    for(const ev of P.events) (byVoice[ev.voice]=byVoice[ev.voice]||[]).push(ev);
    for(const v of Object.values(byVoice)){
      // the voice in playing order, with played positions
      const evs=[]; let off=0;
      for(const [a,b] of spans){
        for(const e of v.filter(e=>e.pos>=a && e.pos<b && e.notes.length).sort((x,y)=>x.pos-y.pos)) evs.push({e, t:off+e.pos-a});
        off+=b-a;
      }
      // tie chains: a note tied to the same pitch in the next event of the same voice
      const open=new Map();
      for(let k=0;k<evs.length;k++){
        const {e,t}=evs[k], next=evs[k+1];
        for(const p of e.notes){
          const m=midiOf(p);
          let n=open.get(m);
          if(n){ n.dur+=e.dur; open.delete(m); }
          else { n={t, midi:m, dur:e.dur}; out.push(n); }
          if(e.tie && next && next.t===t+e.dur && next.e.notes.some(q=>midiOf(q)===m)) open.set(m,n);
        }
      }
    }
  }
  return out.sort((x,y)=>x.t-y.t||x.midi-y.midi||x.dur-y.dur);
}

// ---------- reading the MIDI ----------
function readMidi(buf){
  let p=0; const u32=()=>{ const v=buf.readUInt32BE(p); p+=4; return v; }, u16=()=>{ const v=buf.readUInt16BE(p); p+=2; return v; };
  if(buf.toString('ascii',0,4)!=='MThd') throw new Error('not a MIDI file');
  p=4; const hl=u32(); const fmt=u16(), ntr=u16(), div=u16(); p=8+hl;
  const notes=[];
  for(let k=0;k<ntr;k++){
    if(buf.toString('ascii',p,p+4)!=='MTrk') throw new Error('track'); p+=4; const len=u32(), end=p+len;
    let t=0, run=0; const on=new Map();
    const vlq=()=>{ let v=0, b; do{ b=buf[p++]; v=(v<<7)|(b&0x7f); }while(b&0x80); return v; };
    while(p<end){
      t+=vlq(); let st=buf[p];
      if(st&0x80) p++; else st=run;
      if(st===0xff){ const type=buf[p++]; const l=vlq(); p+=l; continue; }
      if(st===0xf0 || st===0xf7){ const l=vlq(); p+=l; continue; }
      run=st; const cmd=st&0xf0;
      const a=buf[p++], b=(cmd===0xc0||cmd===0xd0)?0:buf[p++];
      if(cmd===0x90 && b>0){ if(!on.has(a)) on.set(a,[]); on.get(a).push(t); }
      else if(cmd===0x80 || (cmd===0x90 && b===0)){ const q=on.get(a); if(q && q.length){ const t0=q.shift(); notes.push({t:t0, midi:a, dur:t-t0}); } }
    }
    p=end;
  }
  return {div, fmt, notes};
}

// ---------- writing MusicXML ----------
const STEP='CDEFGAB';
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
function typeOf(d){ return {48:['whole',0],36:['half',1],24:['half',0],18:['quarter',1],12:['quarter',0],9:['eighth',1],6:['eighth',0],3:['16th',0]}[d]; }

function writeXml(parts, marks, repeats, end){
  const nBars=end/BAR;
  // voice numbers: right hand 1-4, left hand 5-8, whatever staff the notes are written on
  const vnum=(ev)=>{ const base=ev.part==='top'?1:5, home=ev.part==='top'?1:2; if(ev.staff!==home) return base+3; return base+(ev.voice==='v2'?1:0); };
  const all=[].concat(...parts.map(P=>P.events));
  // ties: which pitches carry on into the next event of the same voice
  for(const P of parts){
    const byVoice={}; for(const ev of P.events) (byVoice[ev.voice]=byVoice[ev.voice]||[]).push(ev);
    for(const v of Object.values(byVoice)){
      v.sort((a,b)=>a.pos-b.pos);
      for(let k=0;k<v.length;k++){ const e=v[k], n=v[k+1]; if(!e.tie || !n) continue;
        // a tie into an ending (written later) goes to the first ending's first event; the repeat's own tie is in the same voice
        e.tieTo=e.notes.filter(p=>n.notes.some(q=>midiOf(q)===midiOf(p))).map(midiOf);
        n.tieFrom=(n.tieFrom||[]).concat(e.tieTo);
      }
    }
  }
  // a tie at the end of a repeat's body also goes into the second ending's first notes
  for(const P of parts) for(const r of P.repeats) if(r.alts.length===2){
    const byVoice={}; for(const ev of P.events) (byVoice[ev.voice]=byVoice[ev.voice]||[]).push(ev);
    for(const v of Object.values(byVoice)){
      const last=v.filter(e=>e.pos<r.bodyEnd && e.pos+e.dur===r.bodyEnd && e.notes.length)[0], first=v.find(e=>e.pos===r.alts[1].start && e.notes.length);
      if(last && last.tie && first){ const m=first.notes.map(midiOf).filter(q=>last.notes.some(p=>midiOf(p)===q)); first.tieFrom=(first.tieFrom||[]).concat(m); }
    }
  }
  let x='<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n';
  x+='<score-partwise version="3.1">\n';
  x+=`  <work><work-title>${esc(SONG.title)}</work-title></work>\n`;
  x+=`  <identification><creator type="composer">${esc(SONG.composer)}</creator><rights>${esc(SONG.rights)}</rights><encoding><software>Fermata tools/song-build.js</software><source>Mutopia Project, entertainer.ly (LilyPond 2.10.33)</source></encoding></identification>\n`;
  x+=`  <credit page="1"><credit-type>title</credit-type><credit-words justify="center" valign="top" font-size="22">${esc(SONG.title)}</credit-words></credit>\n`;
  x+=`  <credit page="1"><credit-type>subtitle</credit-type><credit-words justify="center" valign="top" font-size="14">${esc(SONG.subtitle)}</credit-words></credit>\n`;
  x+=`  <credit page="1"><credit-type>composer</credit-type><credit-words justify="right" valign="top">${esc(SONG.composer)}</credit-words></credit>\n`;
  x+='  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>\n  <part id="P1">\n';
  const keyAt=pos=>{ let k=0; for(const m of marks.filter(m=>m.key!=null && m.pos<=pos)) k=m.key; return k; };
  const repStart=new Set(repeats.map(r=>r.start/BAR)), repEndBody=new Map(), altInfo=new Map();
  for(const r of repeats){
    if(!r.alts.length) repEndBody.set(r.bodyEnd/BAR-1, true);
    r.alts.forEach((a,k)=>{ altInfo.set(a.start/BAR, {n:k+1, last:a.end/BAR-1, back:k===0}); });
  }
  const barMarks=new Map(); for(const m of marks) if(m.bar) barMarks.set(m.pos/BAR, m.bar);
  for(let b=0;b<nBars;b++){
    const t0=b*BAR, t1=t0+BAR;
    x+=`    <measure number="${b+1}">\n`;
    // left barline: a forward repeat, an ending starting
    const alt=altInfo.get(b);
    if(repStart.has(b) || alt){
      x+='      <barline location="left">';
      if(repStart.has(b)) x+='<bar-style>heavy-light</bar-style><repeat direction="forward"/>';
      if(alt) x+=`<ending number="${alt.n}" type="start">${alt.n}.</ending>`;
      x+='</barline>\n';
    }
    if(b===0){
      x+=`      <attributes><divisions>${DIV}</divisions><key><fifths>0</fifths></key><time><beats>2</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>\n`;
      x+=`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${SONG.tempo}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${SONG.tempo}"/></direction>\n`;
    } else if(keyAt(t0)!==keyAt(t0-1)){
      x+=`      <attributes><key><fifths>${keyAt(t0)}</fifths></key></attributes>\n`;
    }
    // per staff, per voice
    for(const staff of [1,2]){
      const evs=all.filter(e=>e.staff===staff && e.pos>=t0 && e.pos<t1);
      const voices={}; for(const e of evs) (voices[vnum(e)]=voices[vnum(e)]||[]).push(e);
      const vs=Object.keys(voices).map(Number).sort((a,b)=>a-b);
      if(!vs.length){ x+=`      <note><rest measure="yes"/><duration>${BAR}</duration><voice>${staff===1?1:5}</voice><staff>${staff}</staff></note>\n      <backup><duration>${BAR}</duration></backup>\n`; continue; }
      // two voices sounding together on a staff: stems apart
      const multi=vs.length>1;
      vs.forEach((v,vi)=>{
        const list=voices[v].sort((a,b)=>a.pos-b.pos); let at=t0;
        const beams=beamsFor(list, t0);
        for(const e of list){
          if(e.pos>at) x+=`      <forward><duration>${e.pos-at}</duration><voice>${v}</voice><staff>${staff}</staff></forward>\n`;
          x+=noteXml(e, v, staff, multi?(vi===0?'up':'down'):null, beams.get(e));
          at=e.pos+e.dur;
        }
        x+=`      <backup><duration>${at-t0}</duration></backup>\n`;
      });
    }
    // right barline
    const altEnd=[...altInfo.values()].find(a=>a.last===b);
    const bm=barMarks.get(b+1) || (b===nBars-1?'|.':null);
    if(repEndBody.get(b) || altEnd || bm){
      x+='      <barline location="right">';
      if(altEnd && altEnd.back) x+='<bar-style>light-heavy</bar-style>';
      else if(bm==='|.') x+='<bar-style>light-heavy</bar-style>';
      else if(bm==='||') x+='<bar-style>light-light</bar-style>';
      if(altEnd) x+=`<ending number="${altEnd.n}" type="${altEnd.back?'stop':'discontinue'}"/>`;
      if(repEndBody.get(b) || (altEnd && altEnd.back)) x+='<repeat direction="backward"/>';
      x+='</barline>\n';
    }
    x+='    </measure>\n';
  }
  x+='  </part>\n</score-partwise>\n';
  return x;
}
// Beams by beat (a quarter in 2/4); rests and notes a quarter or longer break them
function beamsFor(list, t0){
  const out=new Map(), groups=new Map();
  for(const e of list){
    if(e.dur>=DIV || e.rest || e.space || e.type==='quarter' || e.type==='half') continue;
    const beat=Math.floor((e.pos-t0)/DIV), endBeat=Math.floor((e.pos-t0+e.dur-1)/DIV);
    const g=beat===endBeat?beat:'x'+e.pos; (groups.get(g)||groups.set(g,[]).get(g)).push(e);
  }
  for(const g of groups.values()){
    if(g.length<2) continue;
    g.forEach((e,k)=>{
      const b1=k===0?'begin':k===g.length-1?'end':'continue';
      let b2=null;
      if(e.type==='16th'){
        const prev=g[k-1], next=g[k+1], p16=prev && prev.type==='16th', n16=next && next.type==='16th';
        b2=p16 && n16?'continue':p16?'end':n16?'begin':(k===0?'forward hook':'backward hook');
      }
      out.set(e,[b1,b2]);
    });
  }
  return out;
}
const DYN={p:'p',pp:'pp',mp:'mp',mf:'mf',f:'f',ff:'ff',fz:'fz',sfz:'sfz'};
function noteXml(e, v, staff, stem, beam){
  let x='';
  const dirs=[];
  if(e.words) for(const w of e.words) dirs.push(`<direction placement="above"><direction-type><words${w.italic?' font-style="italic"':''}>${esc(w.text)}</words></direction-type><staff>${staff}</staff></direction>`);
  if(e.dyn) dirs.push(`<direction placement="${e.part==='top'?'below':'above'}"><direction-type><dynamics><${DYN[e.dyn]}/></dynamics></direction-type><staff>${staff}</staff></direction>`);
  if(e.wedgeStop) dirs.push(`<direction><direction-type><wedge type="stop"/></direction-type><staff>${staff}</staff></direction>`);
  if(e.wedge) dirs.push(`<direction placement="below"><direction-type><wedge type="${e.wedge}"/></direction-type><staff>${staff}</staff></direction>`);
  if(e.ottavaStart) dirs.push(`<direction placement="above"><direction-type><octave-shift type="down" size="8"/></direction-type><staff>${staff}</staff></direction>`);
  for(const d of dirs) x+='      '+d+'\n';
  const ty=e.type, dots='<dot/>'.repeat(e.dots||0);
  if(e.rest || e.space){
    const ott=e.ottavaStop?`      <direction placement="above"><direction-type><octave-shift type="stop" size="8"/></direction-type><staff>${staff}</staff></direction>\n`:'';
    if(e.space){ return x+`      <forward><duration>${e.dur}</duration><voice>${v}</voice><staff>${staff}</staff></forward>\n`+ott; }
    return x+`      <note><rest/><duration>${e.dur}</duration><voice>${v}</voice><type>${ty}</type>${dots}<staff>${staff}</staff></note>\n`+ott;
  }
  const notes=e.notes.slice().sort((a,b)=>midiOf(a)-midiOf(b));
  notes.forEach((p,k)=>{
    const m=midiOf(p), tStop=(e.tieFrom||[]).includes(m), tStart=(e.tieTo||[]).includes(m);
    let n=`      <note${e.hidden?' print-object="no"':''}>`;
    if(k) n+='<chord/>';
    n+=`<pitch><step>${STEP[p.L]}</step>${p.alt?`<alter>${p.alt}</alter>`:''}<octave>${p.oct}</octave></pitch><duration>${e.dur}</duration>`;
    if(tStop) n+='<tie type="stop"/>'; if(tStart) n+='<tie type="start"/>';
    n+=`<voice>${v}</voice><type>${ty}</type>${dots}`;
    if(p.force) n+=`<accidental>${p.alt===1?'sharp':p.alt===-1?'flat':'natural'}</accidental>`;
    if(stem) n+=`<stem>${stem}</stem>`;
    n+=`<staff>${staff}</staff>`;
    if(!k && beam){ n+=`<beam number="1">${beam[0]}</beam>`; if(beam[1]) n+=`<beam number="2">${beam[1]}</beam>`; }
    const nots=[];
    if(tStop) nots.push('<tied type="stop"/>'); if(tStart) nots.push('<tied type="start"/>');
    if(p.finger && !tStop) nots.push('<technical><fingering>'+p.finger+'</fingering></technical>');
    if(!k){ if(e.slurStart) nots.push('<slur type="start" number="1"/>'); if(e.slurStop) nots.push('<slur type="stop" number="1"/>');
      const arts=[]; if(e.marcato) arts.push('<strong-accent type="up"/>'); if(e.accent) arts.push('<accent/>'); if(e.staccato) arts.push('<staccato/>');
      if(arts.length) nots.push('<articulations>'+arts.join('')+'</articulations>'); }
    if(nots.length) n+='<notations>'+nots.join('')+'</notations>';
    n+='</note>\n';
    x+=n;
  });
  if(e.ottavaStop) x+=`      <direction placement="above"><direction-type><octave-shift type="stop" size="8"/></direction-type><staff>${staff}</staff></direction>\n`;
  return x;
}

// ---------- fingering for the tricky bars (Fermata's own; the 1902 edition has none) ----------
// songs/<id>/fingering.txt, one line per bar and hand:  13 R: E5@0=3 C5@1=1 ...
// note@sixteenth=finger, the sixteenth counted 0-7 from the start of the 2/4 bar. Every entry must name a note
// that's really there (that hand, that moment, that pitch), or the build stops.
const NAME_RE=/^([A-G])(#|b)?(-?\d)$/;
function applyFingering(parts, file){
  if(!fs.existsSync(file)) return {bars:[], count:0};
  const byHand={R:parts[0], L:parts[1]}, bars=new Set(); let count=0;
  fs.readFileSync(file,'utf8').split(/\r?\n/).forEach((line,ln)=>{
    line=line.replace(/(^|\s)#.*$/,'').trim(); if(!line) return;   // a comment starts with # (D#4 is a note)
    const m=/^(\d+)\s+([RL]):\s*(.*)$/.exec(line); if(!m) throw new Error('fingering line '+(ln+1)+': '+line);
    const bar=+m[1], P=byHand[m[2]], t0=(bar-1)*BAR;
    for(const tok of m[3].split(/\s+/).filter(Boolean)){
      const q=/^([^@]+)@(\d)=([1-5])$/.exec(tok); if(!q) throw new Error('fingering line '+(ln+1)+': '+tok);
      const nm=NAME_RE.exec(q[1]); if(!nm) throw new Error('fingering note '+q[1]);
      const want={L:'CDEFGAB'.indexOf(nm[1]), alt:nm[2]==='#'?1:nm[2]==='b'?-1:0, oct:+nm[3]}, pos=t0+(+q[2])*3;
      const e=P.events.find(e=>e.pos===pos && e.notes.some(p=>midiOf(p)===midiOf(want) && p.L===want.L));
      if(!e) throw new Error('fingering: bar '+bar+' '+m[2]+' has no '+q[1]+' at sixteenth '+q[2]);
      e.notes.find(p=>midiOf(p)===midiOf(want) && p.L===want.L).finger=+q[3]; count++; bars.add(bar);
    }
  });
  return {bars:[...bars].sort((a,b)=>a-b), count};
}

// ---------- the practice versions ("rungs"), made from the score ----------
// melody  the right hand's top line: at each moment the highest note starting, unless a higher one is still held
// bass    the left hand's bass notes: on each beat the lowest note; between the beats single notes and octaves
//         (their lowest note), so a walking line stays; the chords on the "and" are left out
// lh      the left hand as written · rh the right hand as written (the treble staff) · ht1 melody + bass
// ht2     melody + left hand
// A voice that loses notes but keeps others gets rests (or, sharing its staff, invisible space); a voice left with
// nothing in a bar is dropped there. Marks on dropped notes move to the nearest note kept. Slurs are left out.
const RUNGS=['melody','bass','lh','rh','ht1','ht2'];
function rungParts(parts, rung){
  const clone=P=>Object.assign({}, P, {events:P.events.map(e=>{ const c=Object.assign({}, e, {notes:e.notes.map(p=>Object.assign({},p))}); delete c.tieTo; delete c.tieFrom; delete c.slurStart; delete c.slurStop; return c; })});
  const T=clone(parts[0]), B=clone(parts[1]), keep=new Set();
  const sounding=P=>P.events.filter(e=>e.notes.length);
  const melody=()=>{
    const ev=sounding(T), done=new Set();
    for(const e of ev){
      if(done.has(e.pos)) continue;
      const start=ev.filter(o=>o.pos===e.pos), held=ev.filter(o=>o.pos<e.pos && o.pos+o.dur>e.pos);
      const vis=[].concat(...start.map(o=>o.hidden?[]:o.notes)); if(!vis.length) continue;
      const top=Math.max(...vis.map(midiOf));
      done.add(e.pos);
      if(held.some(o=>o.notes.some(p=>midiOf(p)>top))) continue;
      for(const o of start){ const p=o.hidden?null:o.notes.find(p=>midiOf(p)===top); if(p){ keep.add(p); break; } }
    }
  };
  const bass=()=>{
    const byPos=new Map();
    for(const e of sounding(B)) if(!e.hidden) (byPos.get(e.pos)||byPos.set(e.pos,[]).get(e.pos)).push(e);
    for(const [pos,es] of byPos){
      const ps=[].concat(...es.map(e=>e.notes)), ms=ps.map(midiOf), lo=Math.min(...ms), hi=Math.max(...ms), n=new Set(ms).size;
      if(pos%DIV!==0 && !(n===1 || (n===2 && hi-lo===12))) continue;
      keep.add(ps.find(p=>midiOf(p)===lo));
    }
  };
  const all=P=>sounding(P).forEach(e=>e.notes.forEach(p=>keep.add(p)));
  if(rung==='melody'||rung==='ht1'||rung==='ht2') melody();
  if(rung==='bass'||rung==='ht1') bass();
  if(rung==='lh'||rung==='ht2') all(B);
  if(rung==='rh') all(T);
  const vkey=e=>(e.part)+':'+e.voice+':'+e.staff+':'+Math.floor(e.pos/BAR);
  for(const P of [T,B]){
    for(const e of P.events) if(e.notes.length){ const had=e.notes.length; e.notes=e.notes.filter(p=>keep.has(p)); if(had && !e.notes.length) e.emptied=true; }
    // which voices still have notes in each bar
    const live=new Set(P.events.filter(e=>e.notes.length).map(vkey));
    const dropped=[], kept=[];
    for(const e of P.events) (live.has(vkey(e))?kept:dropped).push(e);
    // per staff and bar: how many voices are left
    const vc=new Map(); for(const k of live){ const [part,v,st,bar]=k.split(':'); const kk=st+':'+bar; vc.set(kk,(vc.get(kk)||0)+1); }
    for(const e of kept) if(e.emptied){ if((vc.get(e.staff+':'+Math.floor(e.pos/BAR))||0)>1) e.space=true; else e.rest=true; delete e.marcato; delete e.tie; }
    // marks from dropped notes go to the nearest kept note: starts forward, ends back
    const order=kept.slice().sort((a,b)=>a.pos-b.pos);
    const next=pos=>order.find(e=>e.pos>=pos), prev=pos=>{ for(let k=order.length-1;k>=0;k--) if(order[k].pos<=pos) return order[k]; return null; };
    for(const e of dropped){
      const n=next(e.pos), p=prev(e.pos+e.dur-1);
      if(e.dyn && n && !n.dyn) n.dyn=e.dyn;
      if(e.words && n) n.words=(n.words||[]).concat(e.words);
      if(e.wedge && n && !n.wedge) n.wedge=e.wedge;
      if(e.wedgeStop && p) p.wedgeStop=true;
      if(e.ottavaStart && n) n.ottavaStart=true;
      if(e.ottavaStop && p) p.ottavaStop=true;
    }
    P.events=kept;
  }
  return [T,B];
}
// Checks a rung against the score: every note it plays is in the score (same moment, same key, repeats unfolded),
// and the one-line versions never play two notes at once in a hand
function checkRung(rung, rparts, fullNotes, spans){
  const mine=soundingNotes(rparts, spans), have=new Map();
  for(const n of fullNotes){ const k=n.t+':'+n.midi; have.set(k,(have.get(k)||0)+1); }
  const bad=mine.filter(n=>{ const k=n.t+':'+n.midi, c=have.get(k)||0; if(!c) return true; have.set(k,c-1); return false; });
  if(bad.length) throw new Error('rung '+rung+': '+bad.length+' notes not in the score, first at played bar '+(Math.floor(bad[0].t/BAR)+1));
  const one=(P)=>{ const m=new Map(); for(const n of soundingNotes([P], spans)) m.set(n.t,(m.get(n.t)||0)+1); return [...m.values()].filter(c=>c>1).length; };
  if(rung==='melody' && one(rparts[0])) throw new Error('rung melody: two notes at once in '+one(rparts[0])+' places');
  if(rung==='bass' && one(rparts[1])) throw new Error('rung bass: two notes at once in '+one(rparts[1])+' places');
  return mine.length;
}

// ---------- build ----------
function build(){
  const vars=parseScore(fs.readFileSync(SONG.ly,'utf8'));
  const top=parsePart('top', vars.top, {staff:1}), bottom=parsePart('bottom', vars.bottom, {staff:2});
  if(top.end!==bottom.end) throw new Error('the hands are different lengths: '+top.end+' and '+bottom.end);
  // 8va spans: mark where each run of ottava notes starts and stops
  for(const P of [top,bottom]){ let prev=null; for(const e of P.events){ const on=!!e.ottava; if(on && !(prev && prev.ottava)) e.ottavaStart=true; if(!on && prev && prev.ottava) prev.ottavaStop=true; prev=e; } if(prev && prev.ottava) prev.ottavaStop=true; }
  const spans=playOrder(top.repeats, top.end);
  const mine=soundingNotes([top,bottom], spans);
  // the MIDI check
  const mid=readMidi(fs.readFileSync(SONG.mid)), k=mid.div/DIV;
  const theirs=mid.notes.map(n=>({t:n.t/k, midi:n.midi, dur:n.dur/k})).sort((x,y)=>x.t-y.t||x.midi-y.midi||x.dur-y.dur);
  const key=n=>n.t+':'+n.midi+':'+n.dur;
  // Where two voices strike the same key at the same moment (written that way in the score), LilyPond's MIDI keeps
  // only the longer note. Compare the same way; the score keeps both.
  const same=new Map(); for(const n of mine){ const kk=n.t+':'+n.midi, o=same.get(kk); if(!o || n.dur>o.dur) same.set(kk,n); }
  const merged=mine.length-same.size; const minePlayed=[...same.values()];
  const count=list=>{ const m=new Map(); for(const n of list){ const kk=key(n); m.set(kk,(m.get(kk)||0)+1); } return m; };
  const a=count(minePlayed), b=count(theirs), diffs=[];
  for(const [kk,v] of a) if((b.get(kk)||0)!==v) diffs.push('ours '+kk+' x'+v+' / MIDI x'+(b.get(kk)||0));
  for(const [kk,v] of b) if(!a.has(kk)) diffs.push('MIDI only '+kk+' x'+v);
  const bars=top.end/BAR;
  console.log(`Read ${bars} written bars; ${mine.length} notes played (repeats unfolded); the MIDI has ${theirs.length}.`);
  if(diffs.length){
    const show=diffs.slice(0,30).map(d=>{ const t=+d.split(' ')[d.startsWith('MIDI')?2:1].split(':')[0]; return d+'  (played bar '+(Math.floor(t/BAR)+1)+')'; });
    console.error('MISMATCH with the MIDI ('+diffs.length+'):\n  '+show.join('\n  '));
    process.exit(1);
  }
  console.log('Every note matches the MIDI: pitch, start and length'+(merged?' ('+merged+' unisons between two voices counted once, as the MIDI does)':'')+'.');
  // Fermata's fingering for the tricky bars, then the score and its practice versions
  const fing=applyFingering([top,bottom], SONG.fingering);
  if(fing.count) console.log('Fingering: '+fing.count+' notes in bars '+fing.bars.join(', ')+'.');
  const xml=writeXml([top,bottom], top.marks, top.repeats, top.end);
  const rungs={};
  for(const r of RUNGS){
    const rp=rungParts([top,bottom], r), n=checkRung(r, rp, mine, spans);
    rungs[r]=writeXml(rp, top.marks, top.repeats, top.end);
    console.log('Practice version "'+r+'": '+n+' notes played, every one in the score.');
  }
  return {xml, rungs, bars, notes:mine.length};
}

const r=build();
if(process.argv.includes('--check')) process.exit(0);
fs.writeFileSync(SONG.out, r.xml);
console.log('Wrote '+path.relative(ROOT,SONG.out)+' ('+r.xml.length+' bytes).');
// Into Fermata.html, compressed, between the song's markers
const html=path.join(ROOT,'Fermata.html'), src=fs.readFileSync(html,'utf8');
const b64=zlib.gzipSync(Buffer.from(r.xml,'utf8'),{level:9}).toString('base64');
const begin='/*SONG-DATA:'+SONG.id+':BEGIN*/', end='/*SONG-DATA:'+SONG.id+':END*/';
const i0=src.indexOf(begin), i1=src.indexOf(end);
if(i0<0 || i1<0){ console.log('Fermata.html has no '+begin+' marker yet; not updated.'); process.exit(0); }
let out=src.slice(0,i0+begin.length)+"'"+b64+"'"+src.slice(i1);
// The practice versions, all in one compressed block (they share most of their text)
const rb64=zlib.gzipSync(Buffer.from(JSON.stringify(r.rungs),'utf8'),{level:9}).toString('base64');
const rbegin='/*SONG-RUNGS:'+SONG.id+':BEGIN*/', rend='/*SONG-RUNGS:'+SONG.id+':END*/';
const j0=out.indexOf(rbegin), j1=out.indexOf(rend);
if(j0>=0 && j1>=0) out=out.slice(0,j0+rbegin.length)+"'"+rb64+"'"+out.slice(j1);
else console.log('Fermata.html has no '+rbegin+' marker yet; practice versions not added.');
if(out!==src){ fs.writeFileSync(html,out); console.log('Updated Fermata.html ('+b64.length+' characters of song data, '+rb64.length+' of practice versions).'); }
else console.log('Fermata.html already up to date.');
