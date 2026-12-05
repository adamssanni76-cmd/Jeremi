
// ─── MOBILE PANEL ────────────────────────────────────────────
function isMobile(){ return window.innerWidth <= 900; }

function updateMobilePanel(){
  if(!isMobile()) return;
  const panel = document.getElementById("bottomPanel");
  if(!panel) return;
  panel.style.display = "block";

  // Score strip
  const strip = document.getElementById("scoreStrip");
  if(strip && G.players){
    strip.innerHTML = G.players.map((p,i)=>
      "<div class='sp"+(i===G.ci?" active":"")+"'>"+
      (p.isAI?"🤖 ":"")+p.name+": "+p.score+"</div>"
    ).join("");
  }

  // Mirror rack to mobile rack
  const mRack = document.getElementById("mobileRack");
  const desktopRack = document.getElementById("rack");
  if(mRack && desktopRack){
    mRack.innerHTML = desktopRack.innerHTML;
    // Re-attach click handlers
    mRack.querySelectorAll(".rtile").forEach((div,i)=>{
      div.onclick = ()=>selectTile(i);
      div.addEventListener("touchend",e=>{ e.preventDefault(); selectTile(i); },{passive:false});
    });
  }
}

// Patch renderAll/renderRack to also update mobile panel
const _origRenderAll = typeof renderAll !== "undefined" ? renderAll : null;
const _origRenderRack = typeof renderRack !== "undefined" ? renderRack : null;

window.addEventListener("load",()=>{
  // Override renderAll
  if(typeof renderAll !== "undefined"){
    const orig = renderAll;
    window.renderAll = function(){
      orig();
      updateMobilePanel();
    };
  }
  if(typeof renderRack !== "undefined"){
    const origR = renderRack;
    window.renderRack = function(){
      origR();
      updateMobilePanel();
    };
  }
  window.addEventListener("resize", updateMobilePanel);
});


// ─── TOUCH SUPPORT (mobile) ──────────────────────────────────
// On mobile, tap a rack tile to select it, then tap a board cell to place it
function addTouchToRackTile(div, i){
  div.addEventListener("touchend", e=>{
    e.preventDefault();
    selectTile(i);
  }, {passive:false});
}

function addTouchToCell(div, r, c){
  div.addEventListener("touchend", e=>{
    if(G.si>=0){ e.preventDefault(); onCell(r,c); }
    // No preventDefault when no tile selected — allows board to scroll
  }, {passive:false});
}

// ─── MULTIPLAYER ─────────────────────────────────────────────
let socket=null;
let MP={active:false,roomId:null,playerIndex:null};

window._startOnlineGame=function(){
  if(socket&&MP.roomId)socket.emit("start_game",{room_id:MP.roomId});
};

function sendChallenge(challenged){
  document.getElementById("ovInfo").classList.remove("show");
  if(socket&&MP.roomId!==null){
    socket.emit("challenge_response",{
      room_id: MP.roomId,
      player_index: MP.playerIndex,
      challenged: challenged
    });
  }
}

function toggleMP(){
  const modeEl=document.getElementById("mpMode");
  const fieldsEl=document.getElementById("mpFields");
  if(!modeEl||!fieldsEl) return;
  const m=modeEl.value;
  const isOnline=m==="online";
  fieldsEl.style.display=isOnline?"block":"none";

  // Online: each browser is one player — only show "Your Name", hide multi-player controls
  const numPlayersField=document.getElementById("numPlayersField");
  const aiDiffField=document.getElementById("aiDiffField");
  if(numPlayersField) numPlayersField.style.display=isOnline?"none":"block";
  if(aiDiffField) aiDiffField.style.display=isOnline?"none":"block";

  if(isOnline){
    const s=document.getElementById("mpServer");
    if(s&&!s.value)s.value=window.location.origin;
    // Replace player fields with single "Your Name" input
    document.getElementById("playerFields").innerHTML=
      `<div class="setup-field"><label>Your Name</label><input type="text" id="pn0" placeholder="Enter your name" value=""></div>`;
  } else {
    updateFields();
  }
}

function initMP(serverUrl,roomCode,playerName){
  loadSocketIO(()=>{
    if(!window.io){showToast("Socket.IO unavailable","err");MP.active=false;return;}
    socket=io(serverUrl,{transports:["websocket","polling"]});
    socket.on("connect",()=>showToast("Connected ✓","ok"));
    socket.on("connect_error",()=>{showToast("Cannot connect to server","err");MP.active=false;});
    socket.on("error",d=>showToast("⚠ "+d.msg,"err"));

    socket.on("room_created",d=>{
      MP.roomId=d.room_id;MP.playerIndex=d.player_index;
      showInfo("Room Created",
        "<p style='text-align:center;font-size:12px;color:#8b9099'>Share this code:</p>"+
        "<div style='text-align:center;font-size:40px;font-weight:bold;letter-spacing:10px;color:#c9a227;padding:12px'>"+d.room_id+"</div>"+
        "<p id='waitList' style='font-size:12px;color:#8b9099;text-align:center'>Waiting for players...</p>",
        null,null);
      document.getElementById("infoBtns").innerHTML=
        "<button class='btn primary' onclick='window._startOnlineGame()'>▶ Start Game</button>";
    });

    socket.on("room_joined",d=>{
      MP.roomId=d.room_id;MP.playerIndex=d.player_index;
      showInfo("Joined Room "+d.room_id,
        "<p style='text-align:center;color:#8b9099;font-size:13px'>Waiting for host to start...</p>",
        null,null);
    });

    socket.on("room_update",d=>{
      const el=document.getElementById("waitList");
      if(el)el.innerHTML=d.players.map((p,i)=>
        "<div style='padding:4px 0;font-size:13px'>"+(i===0?"👑 ":"")+p+(i===MP.playerIndex?" (You)":"")+"</div>"
      ).join("");
    });

    socket.on("your_index",d=>{
      MP.playerIndex = d.player_index;
      console.log("[DEBUG] playerIndex updated to", MP.playerIndex, "name:", d.name);
    });

    socket.on("game_started",d=>{
      document.getElementById("ovInfo").classList.remove("show");
      document.getElementById("ovSetup").classList.remove("show");
      G.players=d.players.map(name=>({name,score:0,hand:[],isAI:false}));
      G.ci=0; G.board=Array.from({length:15},()=>Array(15).fill(null));
      G.bht=false; G.placed=[]; G.hist=[]; G.tn=1;
      G.started=true;
      buildUI();renderAll();
      showToast(d.first+" goes first!","info");
      setTimeout(()=>{
        socket.emit("request_hand",{room_id:MP.roomId,player_index:MP.playerIndex});
      }, 800);
    });

    socket.on("game_state",d=>{
      if(d.board){
        for(let r=0;r<15;r++)for(let c=0;c<15;c++){
          const cell=d.board[r][c];
          G.board[r][c]=(cell&&cell.symbol)?{symbol:cell.symbol,points:cell.points,type:cell.type}:null;
        }
      }
      if(d.players)d.players.forEach((p,i)=>{if(G.players[i])G.players[i].score=p.score;});
      G.ci=d.current_turn;
      G.tn=d.turn_number||G.tn;
      renderBoard();renderSB();renderRack();
      const pill=document.getElementById("turnPill");
      if(pill)pill.textContent="Turn "+d.turn_number+" — "+G.players[G.ci].name;
      const bag=document.querySelector(".bag-info");
      if(bag)bag.textContent="🎴 "+d.bag_count+" in bag";
      // Show/hide action buttons based on whose turn it is
      const actions=document.querySelector(".action-row")||document.querySelector(".actions");
      if(actions){
        const isMyTurn=(G.ci===MP.playerIndex);
        actions.style.opacity=isMyTurn?"1":"0.4";
        actions.querySelectorAll("button").forEach(b=>b.disabled=!isMyTurn);
      }
    });

    socket.on("your_hand",d=>{
      if(d.player_index===MP.playerIndex&&G.players[d.player_index]){
        G.players[d.player_index].hand=d.hand;
        renderRack(); // always show rack regardless of whose turn
      }
    });

    socket.on("your_turn",d=>{
      if(d.player_index===MP.playerIndex){
        G.ci=MP.playerIndex;
        showToast("Your turn!","ok");
        renderAll();
      }
    });

    socket.on("word_played",d=>{
      const wordDisplay = d.words && d.words.length > 1
        ? d.words.join(" + ") + " ("+d.words.length+" words)"
        : d.word;
      showToast(d.player+": "+wordDisplay+" +"+d.score+"pts","ok");
      // Add each word to log
      if(d.words && d.words.length > 0){
        d.words.forEach((w,i)=>{
          G.hist.push({
            word: w.replace(/\//g,""),
            player: d.player,
            tn: G.tn || 1,
            score: i===0 ? d.score : "",
            processes: i===0 ? (d.processes||"") : ""
          });
        });
      } else {
        G.hist.push({
          word: d.word,
          player: d.player,
          tn: G.tn || 1,
          score: d.score,
          processes: d.processes || ""
        });
      }
      renderLog();
    });
    socket.on("player_passed",d=>showToast(d.player+" passed.","info"));
    socket.on("tiles_replaced",d=>{
      showToast(d.player+" replaced "+d.count+" tile(s).","info");
      // your_hand event will follow from server with new tiles
      // renderRack() will be called when your_hand arrives
    });
    socket.on("turn_skipped",d=>showToast(d.player+"'s turn skipped.","info"));

    socket.on("challenge_window",d=>{
      const isActingPlayer = d.player_index===MP.playerIndex;
      if(isActingPlayer){
        // Show word played confirmation to acting player
        showInfo("Word Submitted",
          "<div style='text-align:center;font-size:22px;font-weight:bold;color:#c9a227;padding:8px 0'>"+d.word+"</div>"+
          "<div style='text-align:center;font-size:26px;font-weight:bold'>"+d.score+" pts</div>"+
          (d.processes?"<p style='color:#4cc97a;font-size:12px;text-align:center;margin-top:6px'>Process: "+d.processes+"</p>":"")+
          "<p style='color:#8b9099;font-size:12px;text-align:center;margin-top:6px'>Waiting for other players to accept or challenge...</p>",
          null, null);
        document.getElementById("infoBtns").innerHTML="";
      } else {
        // Show challenge window to other players
        const _mpProc=d.processes?`<p style='color:#4cc97a;font-size:12px;text-align:center;margin-top:4px'>🗣 ${d.processes}</p>`:"";
        showInfo("Challenge?",
          "<div style='text-align:center;font-size:22px;font-weight:bold;color:#c9a227;padding:8px 0'>"+d.word+"</div>"+
          "<div style='text-align:center;font-size:26px;font-weight:bold'>"+d.score+" pts</div>"+
          _mpProc+
          "<p style='color:#8b9099;font-size:12px;text-align:center;margin-top:6px'>"+d.player+" played this word. Challenge or accept?</p>",
          null, null);
        document.getElementById("infoBtns").innerHTML=
          "<button class='btn' style='background:#a33;color:#fff;margin-right:8px' onclick='sendChallenge(true)'>✗ Challenge</button>"+
          "<button class='btn primary' onclick='sendChallenge(false)'>✓ Accept</button>";
      }
    });

    socket.on("challenge_result",d=>{
      document.getElementById("ovInfo").classList.remove("show");
      const msg = d.message || "";
      if(d.upheld){
        const isChallenger = d.challenger===G.players[MP.playerIndex]?.name;
        showToast(msg || "Challenge upheld! "+d.player+" loses "+d.score_lost+" pts.", isChallenger?"ok":"info");
      } else {
        showToast(msg || d.word+" accepted. +"+d.score+" pts.", "ok");
      }
    });

    
    socket.on("tile_placed", d=>{
      // Immediately update board for all players
      if(G.board && d.tile && d.tile.symbol){
        G.board[d.row][d.col] = {
          symbol: d.tile.symbol,
          points: d.tile.points,
          type:   d.tile.type
        };
        renderBoard();
      }
    });

    socket.on("game_over",d=>{
      const rows=d.final_scores.map((p,i)=>
        "<div style='display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #2a2f36;"+(i===0?"color:#c9a227;font-weight:bold":"")+"'>"+
        "<span>"+(i===0?"🥇":i===1?"🥈":"🥉")+" "+p.name+"</span><span>"+p.score+" pts</span></div>"
      ).join("");
      showInfo("🏆 "+d.winner+" Wins!",rows,"New Game",()=>location.reload());
    });

    if(roomCode){
      socket.emit("join_room_game",{name:playerName,room_id:roomCode});
    }else{
      socket.emit("create_room",{name:playerName});
    }
  });
}

// ============================================================
// JEREMI app.js — v2
// Fixes: correct quadrant colours, tile reference panel,
//        less rigid gameplay (hint system, relaxed AI)
// ============================================================

// ─── TILE DATA ───────────────────────────────────────────────
const T = {
  // CONSONANTS — c=tile count, p=points, t=type, f=frequency index (shown in ref panel)
  "m":{c:4,p:4,t:"C",f:2},"ɱ":{c:1,p:1,t:"C",f:8},"n":{c:4,p:4,t:"C",f:2},
  "ɲ":{c:2,p:2,t:"C",f:6},"ŋ":{c:3,p:3,t:"C",f:4},"ɴ":{c:1,p:1,t:"C",f:8},
  "ŋm":{c:1,p:1,t:"C",f:8},"p":{c:4,p:4,t:"C",f:2},"b":{c:4,p:4,t:"C",f:2},
  "t":{c:4,p:4,t:"C",f:2},"d":{c:4,p:4,t:"C",f:2},"c":{c:1,p:1,t:"C",f:8},
  "ɟ":{c:1,p:1,t:"C",f:8},"k":{c:4,p:4,t:"C",f:2},"g":{c:4,p:4,t:"C",f:2},
  "q":{c:1,p:1,t:"C",f:8},"ɢ":{c:1,p:1,t:"C",f:8},"ʔ":{c:1,p:1,t:"C",f:8},
  "kp":{c:4,p:4,t:"C",f:2},"gb":{c:3,p:3,t:"C",f:4},"pʼ":{c:1,p:1,t:"C",f:8},
  "tʼ":{c:1,p:1,t:"C",f:8},"cʼ":{c:1,p:1,t:"C",f:8},"kʼ":{c:1,p:1,t:"C",f:8},
  "qʼ":{c:1,p:1,t:"C",f:8},"ʘ":{c:1,p:1,t:"C",f:8},"[":{c:1,p:1,t:"C",f:8},
  "ǃ":{c:1,p:1,t:"C",f:8},"ǂ":{c:1,p:1,t:"C",f:8},"pɸ":{c:1,p:1,t:"C",f:8},
  "bβ":{c:1,p:1,t:"C",f:8},"ts":{c:1,p:1,t:"C",f:8},"dz":{c:1,p:1,t:"C",f:8},
  "tʃ":{c:1,p:1,t:"C",f:8},"dʒ":{c:1,p:1,t:"C",f:8},"kx":{c:1,p:1,t:"C",f:8},
  "gɣ":{c:1,p:1,t:"C",f:8},"ɸ":{c:1,p:1,t:"C",f:8},"β":{c:1,p:1,t:"C",f:8},
  "f":{c:3,p:3,t:"C",f:4},"v":{c:2,p:2,t:"C",f:6},"s":{c:4,p:4,t:"C",f:2},
  "z":{c:2,p:2,t:"C",f:6},"ʃ":{c:2,p:2,t:"C",f:6},"ʒ":{c:1,p:1,t:"C",f:8},
  "ç":{c:1,p:1,t:"C",f:8},"ʝ":{c:1,p:1,t:"C",f:8},"x":{c:1,p:1,t:"C",f:8},
  "ɣ":{c:1,p:1,t:"C",f:8},"χ":{c:1,p:1,t:"C",f:8},"ʁ":{c:1,p:1,t:"C",f:8},
  "ħ":{c:1,p:1,t:"C",f:8},"ʕ":{c:1,p:1,t:"C",f:8},"h":{c:1,p:1,t:"C",f:8},
  "ʋ":{c:1,p:1,t:"C",f:8},"r":{c:3,p:3,t:"C",f:4},"j":{c:4,p:4,t:"C",f:2},
  "w":{c:4,p:4,t:"C",f:2},"l":{c:4,p:4,t:"C",f:2},
  // VOWELS — c=tile count, p=points, f=frequency index
  "i":{c:20,p:20,t:"V",f:1},"e":{c:13,p:13,t:"V",f:3},"ɛ":{c:8,p:8,t:"V",f:5},
  "a":{c:20,p:20,t:"V",f:1},"ɔ":{c:16,p:16,t:"V",f:1},"o":{c:11,p:11,t:"V",f:3},
  "u":{c:14,p:14,t:"V",f:3},"ɪ":{c:2,p:2,t:"V",f:8},"ʊ":{c:3,p:3,t:"V",f:8},
  // DIACRITICS — c=tile count (shown directly), p=points
  "̃":{c:4,p:14,t:"D"},"ʷ":{c:12,p:2,t:"D"},"ʲ":{c:12,p:1,t:"D"},
  "ˬ":{c:6,p:8,t:"D"},"ː":{c:8,p:7,t:"D"},"ˀ":{c:4,p:10,t:"D"},
  "ˠ":{c:4,p:10,t:"D"},"ˤ":{c:12,p:1,t:"D"},"ø":{c:4,p:12,t:"D"},
  "̩":{c:12,p:2,t:"D"},
};

// ─── LEVEL / LANGUAGE SELECTOR ──────────────────────────────
let selectedLevel=1;
let selectedLanguage=null;

function setLevel(n){
  selectedLevel=n;
  [1,2,3,4].forEach(i=>{
    const b=document.getElementById(`lvl${i}`);
    if(b)b.classList.toggle("active",i===n);
  });
  // Show language selector only for L4
  const lsf=document.getElementById("langSelectField");
  if(lsf) lsf.style.display=n===4?"block":"none";
  // Reset language when leaving L4
  if(n!==4){
    selectedLanguage=null;
    document.querySelectorAll("[id^='lang-']").forEach(b=>b.classList.remove("active"));
  }
}

function setLanguage(lang){
  selectedLanguage=lang;
  document.querySelectorAll("[id^='lang-']").forEach(b=>b.classList.remove("active"));
  const btn=document.getElementById("lang-"+lang);
  if(btn)btn.classList.add("active");
}

// ─── YORUBA TILE DATA (Level 4 — IPA phonetic, pre-toned) ────────────────
// Tone is BAKED INTO every vowel tile from the onset — Yoruba is a tonal
// language and no vowel is ever toneless. 7 vowels × 3 tones = 21 tiles.
//   á é ɛ́ í ó ɔ́ ú  — High (acute)
//   ā ē ɛ̄ ī ō ɔ̄ ū  — Mid (macron)
//   à è ɛ̀ ì ò ɔ̀ ù  — Low (grave)
// Points by vowel frequency (like L1): a=3 · i=4 · o=4 · e=6 · u=8 · ɛ=11 · ɔ=11.
// All 3 tone variants of a vowel share the same point value.
// Nasalisation (̃) is the ONLY diacritic tile — applied on top of a toned vowel.
const YT={
  // High tone vowels (combining acute U+0301)
  // Points reflect Yoruba vowel frequency: a(3) i(4) o(4) e(6) u(8) ɛ(11) ɔ(11)
  "á":{c:5,p:3,t:"V"},"é":{c:4,p:6,t:"V"},"ɛ́":{c:3,p:11,t:"V"},
  "í":{c:5,p:4,t:"V"},"ó":{c:5,p:4,t:"V"},"ɔ́":{c:3,p:11,t:"V"},
  "ú":{c:3,p:8,t:"V"},
  // Mid tone vowels (combining macron U+0304)
  "ā":{c:5,p:3,t:"V"},"ē":{c:4,p:6,t:"V"},"ɛ̄":{c:3,p:11,t:"V"},
  "ī":{c:5,p:4,t:"V"},"ō":{c:5,p:4,t:"V"},"ɔ̄":{c:3,p:11,t:"V"},
  "ū":{c:3,p:8,t:"V"},
  // Low tone vowels (combining grave U+0300)
  "à":{c:5,p:3,t:"V"},"è":{c:4,p:6,t:"V"},"ɛ̀":{c:3,p:11,t:"V"},
  "ì":{c:5,p:4,t:"V"},"ò":{c:5,p:4,t:"V"},"ɔ̀":{c:3,p:11,t:"V"},
  "ù":{c:3,p:8,t:"V"},
  // Yoruba consonants (IPA phonetic representation)
  "b":{c:4,p:5,t:"C"},"d":{c:4,p:5,t:"C"},"f":{c:3,p:6,t:"C"},
  "g":{c:3,p:6,t:"C"},"gb":{c:3,p:7,t:"C"},"h":{c:2,p:8,t:"C"},
  "dʒ":{c:3,p:6,t:"C"},"k":{c:4,p:5,t:"C"},"kp":{c:2,p:8,t:"C"},
  "l":{c:5,p:4,t:"C"},"m":{c:4,p:5,t:"C"},"n":{c:4,p:5,t:"C"},
  "p":{c:3,p:6,t:"C"},"r":{c:4,p:5,t:"C"},"s":{c:5,p:4,t:"C"},
  "ʃ":{c:3,p:6,t:"C"},"t":{c:4,p:5,t:"C"},"w":{c:4,p:5,t:"C"},
  "j":{c:4,p:5,t:"C"},
  // Toned syllabic nasals — only for syllabic (non-onset) use, with place-assimilation:
  //   ɱ (labiodental) before /f/ only · m (bilabial) before /b/ only · n before all other Cs
  // Onset m/n (before a vowel) use the plain tiles above; ɱ never appears as an onset.
  "ḿ":{c:2,p:7,t:"C"},"m̄":{c:2,p:7,t:"C"},"m̀":{c:2,p:7,t:"C"},
  "ń":{c:2,p:7,t:"C"},"n̄":{c:2,p:7,t:"C"},"ǹ":{c:2,p:7,t:"C"},
  "ɱ́":{c:2,p:8,t:"C"},"ɱ̄":{c:2,p:8,t:"C"},"ɱ̀":{c:2,p:8,t:"C"},
  // Nasalisation diacritic — applied on top of any toned vowel (e.g. á+̃)
  "̃":{c:5,p:8,t:"D",cat:"NAS"},
};

function buildYorubaBag(){
  const bag=[];
  for(const[sym,info]of Object.entries(YT)){
    for(let i=0;i<info.c;i++){
      bag.push({symbol:sym,points:info.p,type:info.t,cat:info.cat||undefined});
    }
  }
  for(let i=0;i<4;i++)bag.push({symbol:null,points:0,type:"blank"});
  return shuffle(bag);
}

// ─── BONUS SQUARES ───────────────────────────────────────────
const BONUS = {
  "0,9":"TM","2,7":"TM","7,7":"TM","12,8":"TM","14,5":"TM",
  "12,0":"DS","2,14":"DS","13,1":"TL","1,13":"TL",
  "12,2":"DS","2,12":"DS","11,3":"DL","3,11":"DL",
  "10,4":"DS","4,10":"DS","8,4":"DM","6,10":"DM",
  "9,5":"DL","5,9":"DL","10,6":"DS","4,8":"DS",
  "10,8":"DS","4,6":"DS","9,9":"DM","5,5":"DM",
  "8,10":"DM","6,4":"DM","10,10":"DS","4,4":"DS",
  "11,11":"DL","3,3":"DL","12,12":"DM","2,2":"DM",
  "13,13":"TL","1,1":"TL","14,12":"DM","0,2":"DM",
};
const SR=7, SC=0;

// Quadrant colours — matches physical board exactly:
// upper-left=green, upper-right=blue, lower-left=purple, lower-right=yellow
function quadrant(r,c){
  if(r<=7&&c<=7) return "green";
  if(r<=7&&c>7)  return "blue";
  if(r>7&&c<=7)  return "purple";
  return "yellow";
}
function cellClass(r,c){
  const b=BONUS[`${r},${c}`];
  if(!b) return "";
  if(b==="TM") return "TM";
  return `${b}-${quadrant(r,c)}`;
}

// ─── PHONOLOGY ───────────────────────────────────────────────
const VOWELS=new Set(["i","e","ɛ","a","ɔ","o","u","ɪ","ʊ"]);
const GLIDES=new Set(["j","w"]);
const NASALS=new Set(["m","ɱ","n","ɲ","ŋ","ɴ","ŋm"]);
const ROUNDED=new Set(["u","o","ɔ"]);
const FRONT_V=new Set(["i","e"]);
const PHARYNGS=new Set(["ħ","ʕ"]);
const SYL_NAS=new Set(["m̩","ɱ̩","n̩","ɲ̩","ŋ̩","ŋm̩"]);
const EXT_V=new Set([...VOWELS,"iː","eː","ɛː","aː","ɔː","oː","uː","ĩ","ẽ","ɛ̃","ã","ɔ̃","õ","ũ"]);

function isVL(s){return EXT_V.has(s)||SYL_NAS.has(s);}
function isCons(s){return !isVL(s);}

function splitSyl(syms){
  const sl=[];let i=0;
  while(i<syms.length){
    const s=syms[i];
    if(SYL_NAS.has(s)){sl.push([s]);i++;continue;}
    if(i+2<syms.length&&isCons(s)&&GLIDES.has(syms[i+1])&&isVL(syms[i+2])){sl.push(syms.slice(i,i+3));i+=3;continue;}
    if(i+1<syms.length&&isCons(s)&&isVL(syms[i+1])){sl.push(syms.slice(i,i+2));i+=2;continue;}
    if(isVL(s)){sl.push([s]);i++;continue;}
    return null;
  }
  return sl;
}

function validateWord(tiles){
  const syms=tiles.filter(t=>t.type!=="boundary").map(t=>t.symbol);
  if(!syms.length) return{ok:false,r:"No tiles"};
  const sl=splitSyl(syms);
  if(!sl) return{ok:false,r:`Invalid syllable structure /${syms.join(" ")}/. Only CV, V, CGV.`};

  // Check for vowel hiatus — no two vowels consecutive
  // (glide formation: /i/ or /u/ before vowel must become /j/ or /w/)
  for(let i=0;i<syms.length-1;i++){
    const s1=syms[i],s2=syms[i+1];
    if(isVL(s1)&&isVL(s2)){
      if(s1==="i") return{ok:false,r:`Glide formation: /i/ before /${s2}/ must become /j/.`};
      if(s1==="u") return{ok:false,r:`Glide formation: /u/ before /${s2}/ must become /w/.`};
      return{ok:false,r:`Vowel hiatus: /${s1}${s2}/ — two vowels cannot appear together without a consonant.`};
    }
  }

  let root=[...syms];
  if(root[0]==="i"&&root.length>1) root=root.slice(1);
  if(root.length>=2&&root[root.length-2]==="n"&&root[root.length-1]==="ɛ") root=root.slice(0,-2);
  const rs=splitSyl(root);
  if(rs&&rs.length>3) return{ok:false,r:`Root has ${rs.length} syllables (max 3).`};
  if(syms[0]==="i"&&syms.length>1&&VOWELS.has(syms[1])) return{ok:false,r:"Negation [i] only on verbs."};
  for(let i=0;i<syms.length-1;i++){
    const s1=syms[i],s2=syms[i+1];
    if(isCons(s1)&&!SYL_NAS.has(s1)&&isCons(s2)&&!SYL_NAS.has(s2)){
      if(GLIDES.has(s2)&&i+2<syms.length&&isVL(syms[i+2])) continue;
      if(GLIDES.has(s1)&&!isVL(s2)) return{ok:false,r:`Glide /${s1}/ must precede a vowel.`};
      if(!GLIDES.has(s2)) return{ok:false,r:`Illegal cluster /${s1}${s2}/.`};
    }
  }
  return{ok:true};
}

// ─── YORUBA SYLLABLE VALIDATION (Level 4) ───────────────────
// Yoruba syllable structure: CV, V, or N (syllabic nasal) only.
// No codas, no consonant clusters. Tone is PRE-COMPOSED on every vowel tile.
// 7 vowels × 3 tones (H=acute, M=macron, L=grave) = 21 distinct vowel tiles.
const YORUBA_VOWELS=new Set(["a","e","ɛ","i","o","ɔ","u"]);
const YORUBA_TONE_DIACS=new Set(["ˊ","ˉ","ˋ"]);
// Three syllabic nasals — place-assimilated to the following consonant:
//   ɱ (labiodental) before /f/ only  |  m (bilabial) before /b/ only  |  n (alveolar) before anything else
const YORUBA_SYL_NAS=new Set(["m","n","ɱ"]);
const YORUBA_ATR_PLUS=new Set(["i","e","o","u"]);
const YORUBA_ATR_MINUS=new Set(["ɛ","ɔ"]);

// Map from diacritic tile symbol (modifier letter) → Unicode combining diacritic
const YORUBA_DIAC_COMBINING={
  "ˊ":"́", // modifier acute  → combining acute  (high tone)
  "ˉ":"̄", // modifier macron → combining macron (mid tone)
  "ˋ":"̀", // modifier grave  → combining grave  (low tone)
  "̃":"̃",  // combining tilde tile → combining tilde (nasalisation)
};

// Extract base vowel from any composed symbol.
// Handles precomposed Unicode (é→e), combining sequences (ɛ́→ɛ),
// and legacy modifier-letter form (aˊ→a).
function yorubaBaseVowel(sym){
  if(!sym) return sym;
  const stripped=sym.normalize("NFD").replace(/[̀-ͯ]/g,"");
  if(stripped!==sym) return stripped;
  const last=sym[sym.length-1];
  if(YORUBA_TONE_DIACS.has(last)&&sym.length>1) return sym.slice(0,-1);
  return sym;
}
function isYorubaVowel(sym){return YORUBA_VOWELS.has(yorubaBaseVowel(sym));}

// Compose a diacritic tile onto an existing board symbol.
// Uses Unicode NFD/NFC so é+̃ → ẽ́, ɛ+ˊ → ɛ́, etc.
function yorubaCompose(existingSym, diac){
  const combining=YORUBA_DIAC_COMBINING[diac];
  if(!combining) return existingSym+diac;
  return (existingSym.normalize("NFD")+combining).normalize("NFC");
}

// Split a word string into grapheme clusters (base char + any combining diacritics).
// Needed because ɛ́ is two code points but one logical segment.
function splitYorubaGraphemes(str){
  const g=[];
  let i=0;
  while(i<str.length){
    let ch=str[i++];
    while(i<str.length){
      const cp=str.codePointAt(i);
      if(cp>=0x0300&&cp<=0x036F){ch+=str[i];i++;}
      else break;
    }
    g.push(ch);
  }
  return g;
}

function validateYorubaWord(tiles){
  const tl=tiles.filter(t=>t.type!=="boundary");
  if(!tl.length) return{ok:false,r:"No tiles"};

  // Mandatory tone: every vowel must carry a tone.
  // Syllabic nasals (m/n/ɱ not before a vowel) also need a tone mark.
  // Plain onset m/n (before a vowel) need no tone.
  // ɱ is NEVER an onset — it is always syllabic (before /f/ only).
  for(let ti=0;ti<tl.length;ti++){
    const sym=tl[ti].symbol;
    const base=yorubaBaseVowel(sym);
    const hasTone=/[̀́̄]/.test(sym.normalize("NFD"));
    if(YORUBA_VOWELS.has(base)){
      if(!hasTone) return{ok:false,r:`/${base}/ has no tone — use a toned tile (á/ā/à, é/ē/è …). In Yoruba every vowel must carry a tone.`};
    } else if(YORUBA_SYL_NAS.has(base)){
      const nxt=ti+1<tl.length?tl[ti+1].symbol:null;
      const nxtIsVowel=nxt&&isYorubaVowel(nxt);
      // ɱ is never an onset — always requires tone
      if(base==="ɱ"||!nxtIsVowel){
        if(!hasTone) return{ok:false,r:`/${base}/ is a syllabic nasal here — use a toned tile (ḿ/m̄/m̀, ń/n̄/ǹ, or ɱ́/ɱ̄/ɱ̀).`};
      }
    }
  }

  // Syllable structure: CV, V, or syllabic nasal N
  let i=0;
  while(i<tl.length){
    const sym=tl[i].symbol;
    if(isYorubaVowel(sym)){
      i++;
    } else {
      const nextSym=i+1<tl.length?tl[i+1].symbol:null;
      if(nextSym&&isYorubaVowel(nextSym)){
        i+=2;
      } else if(YORUBA_SYL_NAS.has(yorubaBaseVowel(sym))){
        // Syllabic nasal — enforce place-assimilation co-occurrence:
        //   ɱ (labiodental) → must precede /f/ only
        //   m (bilabial)    → must precede /b/ only
        //   n (alveolar)    → must NOT precede /b/ or /f/
        const nasBase=yorubaBaseVowel(sym);
        const nextBase=nextSym?yorubaBaseVowel(nextSym):null;
        if(nextBase&&!YORUBA_VOWELS.has(nextBase)){
          if(nasBase==="ɱ"&&nextBase!=="f")
            return{ok:false,r:`Syllabic /ɱ/ (labiodental nasal) can only precede /f/ — it assimilates in place. Use /ń/ before /${nextBase}/.`};
          if(nasBase==="m"&&nextBase!=="b")
            return{ok:false,r:`Syllabic /m/ (bilabial nasal) can only precede /b/ — it assimilates in place. Use /ń/ before /${nextBase}/, or /ɱ́/ before /f/.`};
          if(nasBase==="n"&&(nextBase==="b"||nextBase==="f"))
            return{ok:false,r:`Syllabic /n/ cannot precede /${nextBase}/ — use /ḿ/ before /b/ or /ɱ́/ before /f/.`};
        }
        i++;
      } else {
        if(!nextSym)
          return{ok:false,r:`Coda consonant /${sym}/ — Yoruba syllables must be open: CV, V, or syllabic N only.`};
        return{ok:false,r:`Consonant cluster /${sym}${nextSym}/ — Yoruba has no consonant clusters.`};
      }
    }
  }
  return{ok:true};
}

// ─── LEVEL 2: DISCOVERY PROCEDURE ───────────────────────────
// Minimal SET scoring: escalating bonus based on connected-component size.
// 2 words = +10 · 3 words = +25 · 4 words = +45 · 5+ words = +70
// Phoneme / Allophone CLAIM system: players identify sound relationships
// and earn bonus points with phonological evidence from the board.

function getBoardWords(){
  const words=[];
  for(let r=0;r<15;r++){
    let run=[];
    for(let c=0;c<15;c++){
      const cell=G.board[r][c];
      if(cell?.symbol&&cell.type!=="boundary") run.push(cell.symbol);
      else{if(run.length>=2)words.push(run.join(""));run=[];}
    }
    if(run.length>=2)words.push(run.join(""));
  }
  for(let c=0;c<15;c++){
    let run=[];
    for(let r=0;r<15;r++){
      const cell=G.board[r][c];
      if(cell?.symbol&&cell.type!=="boundary") run.push(cell.symbol);
      else{if(run.length>=2)words.push(run.join(""));run=[];}
    }
    if(run.length>=2)words.push(run.join(""));
  }
  return [...new Set(words)];
}

function isMinimalPair(w1,w2){
  if(w1===w2)return false;
  if(w1.length!==w2.length)return false;
  let diff=0;
  for(let i=0;i<w1.length;i++){if(w1[i]!==w2[i])diff++;}
  return diff===1;
}

// Find the size of the minimal SET containing newWord (BFS in minimal-pair graph)
function findMinimalSetSize(newWord, allWords){
  const all=[...allWords.filter(w=>w!==newWord),newWord];
  const graph={};
  for(const w of all) graph[w]=[];
  for(let i=0;i<all.length;i++) for(let j=i+1;j<all.length;j++){
    if(isMinimalPair(all[i],all[j])){graph[all[i]].push(all[j]);graph[all[j]].push(all[i]);}
  }
  const visited=new Set();
  const queue=[newWord]; visited.add(newWord);
  while(queue.length){const cur=queue.shift();for(const nb of(graph[cur]||[])){if(!visited.has(nb)){visited.add(nb);queue.push(nb);}}}
  return visited.size;
}

function getDiscoveryBonus(setSize){
  if(setSize<2) return 0;
  if(setSize===2) return 10;
  if(setSize===3) return 25;
  if(setSize===4) return 45;
  return 70;
}

// ── Phoneme / Allophone claim system ──────────────────────────────────────
// getEnvironments: returns set of phonological environment labels for a sound
// across all words on the board: #_ _# _V V_ V_V
function getEnvironments(words, sound){
  const envs=new Set();
  const V=new Set(["a","e","ɛ","i","o","ɔ","u","ɪ","ʊ"]);
  for(const word of words){
    for(let i=0;i<word.length;i++){
      if(word[i]!==sound) continue;
      const prev=i>0?word[i-1]:null;
      const next=i<word.length-1?word[i+1]:null;
      if(!prev) envs.add("#_");
      if(!next) envs.add("_#");
      if(prev&&V.has(prev)) envs.add("V_");
      if(next&&V.has(next)) envs.add("_V");
      if(prev&&V.has(prev)&&next&&V.has(next)) envs.add("V_V");
    }
  }
  return envs;
}

function isComplementaryDistribution(words, soundA, soundB){
  const envA=getEnvironments(words,soundA);
  const envB=getEnvironments(words,soundB);
  if(!envA.size||!envB.size) return false;
  for(const e of envA) if(envB.has(e)) return false;
  return true;
}

function validateClaim(soundA, soundB, type){
  const words=getBoardWords();
  const hasA=words.some(w=>w.includes(soundA));
  const hasB=words.some(w=>w.includes(soundB));
  if(!hasA||!hasB) return{ok:false,r:`Both sounds must appear in words on the board.`};
  if(type==="phoneme"){
    const pairExists=words.some(wa=>words.some(wb=>isMinimalPair(wa,wb)&&wa.includes(soundA)&&wb.includes(soundB)));
    if(!pairExists) return{ok:false,r:`No minimal pair evidence for /${soundA}/ vs /${soundB}/ contrast on the board.`};
    return{ok:true,bonus:30,msg:`✓ /${soundA}/ and /${soundB}/ are contrastive phonemes — minimal pair found!`};
  }
  if(type==="allophone"){
    const compDist=isComplementaryDistribution(words,soundA,soundB);
    if(!compDist) return{ok:false,r:`/${soundA}/ and /${soundB}/ share environments — not complementary distribution.`};
    return{ok:true,bonus:40,msg:`✓ /${soundA}/ and /${soundB}/ are in complementary distribution — allophones!`};
  }
  return{ok:false,r:"Unknown claim type."};
}

function showClaimModal(){
  if(G.level!==2){showToast("Claims are only available in Level 2.","err");return;}
  const boardSounds=[...new Set(getBoardWords().join(""))].filter(s=>s.trim()).sort();
  if(boardSounds.length<2){showToast("Need at least 2 different sounds on the board.","err");return;}
  const opts=boardSounds.map(s=>`<option value="${s}">/${s}/</option>`).join("");
  const selStyle="width:100%;background:var(--panel2);border:1px solid var(--line);color:var(--ink);border-radius:5px;padding:7px;font-family:inherit;margin-top:3px";
  showInfo("🔍 Phonological Claim",`
    <p style="font-size:12px;color:var(--muted);margin-bottom:10px">Examine the sounds on the board and make a linguistic claim about their relationship. Supported by board evidence = bonus points!</p>
    <div class="setup-field"><label style="font-size:11px;color:var(--muted)">Sound A</label><select id="claimA" style="${selStyle}">${opts}</select></div>
    <div class="setup-field" style="margin-top:8px"><label style="font-size:11px;color:var(--muted)">Sound B</label><select id="claimB" style="${selStyle}">${opts}</select></div>
    <div class="setup-field" style="margin-top:8px"><label style="font-size:11px;color:var(--muted)">Claim</label>
      <select id="claimType" style="${selStyle}">
        <option value="phoneme">Contrastive phonemes (+30 pts) — minimal pair evidence</option>
        <option value="allophone">Allophones (+40 pts) — complementary distribution</option>
      </select></div>`,null,null);
  document.getElementById("infoBtns").innerHTML=`
    <button class="btn" onclick="document.getElementById('ovInfo').classList.remove('show')">Cancel</button>
    <button class="btn primary" onclick="submitClaim()">Submit Claim</button>`;
}

function submitClaim(){
  const soundA=document.getElementById("claimA").value;
  const soundB=document.getElementById("claimB").value;
  const type=document.getElementById("claimType").value;
  document.getElementById("ovInfo").classList.remove("show");
  if(soundA===soundB){showToast("Select two different sounds.","err");return;}
  if(!G.claims)G.claims=[];
  const already=G.claims.find(c=>(c.sA===soundA&&c.sB===soundB)||(c.sA===soundB&&c.sB===soundA));
  if(already){showToast(`/${soundA}/ ↔ /${soundB}/ already claimed this game.`,"err");return;}
  const res=validateClaim(soundA,soundB,type);
  G.claims.push({sA:soundA,sB:soundB,type,valid:res.ok,tn:G.tn,player:G.players[G.ci].name});
  if(!res.ok){showToast(`❌ Claim failed: ${res.r}`,"err");return;}
  G.players[G.ci].score+=res.bonus;
  G.hist.push({tn:G.tn,player:G.players[G.ci].name,word:`claim:/${soundA}/↔/${soundB}/`,score:res.bonus,
    processes:type==="phoneme"?"Contrastive phonemes":"Complementary distribution (allophones)"});
  renderSB();renderLog();
  setTimeout(()=>showToast(`${res.msg}  +${res.bonus}pts`,"ok"),100);
}

// ─── LEVEL 3: PROSODIES ─────────────────────────────────────
// Rule: every placed word must include ≥1 diacritic tile (type "D").
// This forces players to overlay a suprasegmental feature.
// Diacritic tiles score DOUBLE their face value in this level.

function validateL3Word(tiles){
  const tl=tiles.filter(t=>t.type!=="boundary");
  if(!tl.length)return{ok:false,r:"No tiles"};
  const hasDiac=tl.some(t=>t.type==="D");
  if(!hasDiac)return{ok:false,r:"Level 3 — Prosodies: every word must include at least one suprasegmental diacritic tile (ˈ ː ̃ ʲ ʷ …)."};
  return{ok:true};
}

function diacEnv(diac,r,c){
  const adj=[];
  const bc=G.board[r][c];
  const baseSym=bc?.symbol||"";
  const baseType=bc?.type||"";

  for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){
    const nr=r+dr,nc=c+dc;
    if(nr>=0&&nr<15&&nc>=0&&nc<15&&G.board[nr][nc]?.symbol) adj.push(G.board[nr][nc].symbol);
  }
  const has=set=>adj.some(s=>set.has(s));

  // ── Level 4 (Yoruba) guard ───────────────────────────────────────────────
  // Tone is baked into vowel tiles; only nasalisation (̃) can be applied.
  if(G.level===4){
    if(diac!=="̃")
      return "Level 4 (Yoruba) — tone is already on the vowel tile. Only nasalisation (̃) can be added.";
    const nfdBase=baseSym.normalize("NFD");
    const baseVow=yorubaBaseVowel(baseSym);
    if(!YORUBA_VOWELS.has(baseVow)&&!YORUBA_SYL_NAS.has(baseVow))
      return "Nasalisation applies to Yoruba vowels only (á, ā, à, etc.).";
    if(/̃/.test(nfdBase))
      return "This tile already has nasalisation.";
    return null;
  }
  // ────────────────────────────────────────────────────────────────────────

  const GLOTTALS=new Set(["ʔ","h","ħ","ʕ"]);
  const VELARS=new Set(["k","g","ŋ","x","ɣ","kp","gb"]);
  const BACK_V=new Set(["u","o","ɔ","ʊ"]);
  const SONORANTS=new Set([...NASALS,...["l","r","ʋ"]]);

  // 1. Nasalisation — vowel/nasal adjacent to nasal
  if(diac==="̃"){
    if(VOWELS.has(baseSym)&&!has(NASALS))
      return "Nasalisation: vowel must be adjacent to a nasal /m,n,ɲ,ŋ/.";
    if(!VOWELS.has(baseSym)&&!NASALS.has(baseSym))
      return "Nasalisation applies to vowels and nasals only.";
    return null;
  }
  // 4. Labialisation — any consonant before /u,o,ɔ/
  if(diac==="ʷ"){
    if(baseType!=="base_consonant"&&baseType!=="C")
      return "Labialisation applies to consonants only.";
    if(!has(ROUNDED))
      return "Labialisation: consonant must precede /u, o, ɔ/.";
    return null;
  }
  // 5. Palatalisation — non-sonorant consonant before /i,e/
  if(diac==="ʲ"){
    if(baseType!=="base_consonant"&&baseType!=="C")
      return "Palatalisation applies to consonants only.";
    if(!has(FRONT_V))
      return "Palatalisation: consonant must precede /i/ or /e/.";
    return null;
  }
  // 6. Voicing — obstruent consonant between two vowels
  if(diac==="ˬ"){
    if(baseType!=="base_consonant"&&baseType!=="C")
      return "Voicing applies to consonants only.";
    let leftV=false,rightV=false;
    for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){
      const nr=r+dr,nc=c+dc;
      if(nr>=0&&nr<15&&nc>=0&&nc<15&&G.board[nr][nc]?.symbol){
        const s=G.board[nr][nc].symbol;
        if(VOWELS.has(s)){
          if(dc===-1||dr===-1) leftV=true;
          else rightV=true;
        }
      }
    }
    if(!leftV&&!rightV) return "Voicing: consonant must be between two vowels.";
    return null;
  }
  // 7. Compensatory lengthening — vowel only
  if(diac==="ː"){
    if(!VOWELS.has(baseSym))
      return "Compensatory Lengthening applies to vowels only.";
    return null;
  }
  // 13. Glottalisation — consonant adjacent to glottal
  if(diac==="ˀ"){
    if(baseType!=="base_consonant"&&baseType!=="C")
      return "Glottalisation applies to consonants only.";
    if(!has(GLOTTALS))
      return "Glottalisation: consonant must be adjacent to /ʔ,h,ħ,ʕ/.";
    return null;
  }
  // 14. Velarization — consonant adjacent to velar or back vowel
  if(diac==="ˠ"){
    if(baseType!=="base_consonant"&&baseType!=="C")
      return "Velarization applies to consonants only.";
    if(!has(VELARS)&&!has(BACK_V))
      return "Velarization: consonant must be adjacent to /k,g,ŋ/ or back vowel /u,o,ɔ/.";
    return null;
  }
  // 15. Pharyngealisation — consonant adjacent to pharyngeal
  if(diac==="ˤ"){
    if(baseType!=="base_consonant"&&baseType!=="C")
      return "Pharyngealisation applies to consonants only.";
    if(!has(PHARYNGS))
      return "Pharyngealisation: consonant must be adjacent to /ħ/ or /ʕ/.";
    return null;
  }
  // 2. Elision — vowel at word boundary or adjacent vowel
  if(diac==="ø"){
    if(!VOWELS.has(baseSym))
      return "Elision applies to vowels only.";
    if(!adj.some(s=>VOWELS.has(s)))
      return "Elision: vowel must be adjacent to another vowel or at a word boundary.";
    return null;
  }
  // Syllabicity — nasals and liquids only
  if(diac==="̩"){
    if(!NASALS.has(baseSym)&&!["l","r","ʋ"].includes(baseSym))
      return "Syllabicity applies to nasals and liquids /l,r/ only.";
    return null;
  }
  return null;
}

// ─── YORUBA PROCESS DETECTION (Level 4) ──────────────────────
// Returns [{name, bonus}] for each detected Yoruba-specific phonological process.
// Tone is mandatory in L4, so the bonus is for TONAL PATTERNS, not mere presence.
function detectYorubaProcesses(wordStr){
  const found=[];
  const nfdWord=wordStr.normalize("NFD");
  const graphemes=splitYorubaGraphemes(wordStr);

  // Collect distinct tones present in the word
  const tones=new Set();
  for(const g of graphemes){
    const n=g.normalize("NFD");
    if(/́/.test(n)) tones.add("H");
    if(/̄/.test(n)) tones.add("M");
    if(/̀/.test(n)) tones.add("L");
  }
  // Tonal contrast (>1 distinct tone) earns more than a uniform tone spread
  if(tones.size>1) found.push({name:"Tonal contrast ("+[...tones].join("+")+")",bonus:15});
  else if(tones.size===1) found.push({name:"Uniform tone ["+[...tones][0]+"]",bonus:5});

  // Nasalisation: combining tilde U+0303 on any segment
  if(/̃/.test(nfdWord)) found.push({name:"Nasalisation",bonus:10});

  // Elision site: adjacent vowel graphemes (V·V sequence)
  for(let i=0;i<graphemes.length-1;i++){
    const a=yorubaBaseVowel(graphemes[i]),b=yorubaBaseVowel(graphemes[i+1]);
    if(YORUBA_VOWELS.has(a)&&YORUBA_VOWELS.has(b)){found.push({name:"Elision site (V·V)",bonus:10});break;}
  }

  return found; // [{name, bonus}]
}

// ─── SCORING ─────────────────────────────────────────────────
function scoreTiles(tiles,pset){
  const notBnd=tiles.filter(t=>t.type!=="boundary");
  // DS on individual tiles
  for(const t of tiles){
    const b=BONUS[`${t.row},${t.col}`];
    t._s=t.points;
    if(pset.has(`${t.row},${t.col}`)&&b==="DS") t._s*=2;
  }
  // Identify morphemes
  const syms=notBnd.map(t=>t.symbol);
  let s=0,e=notBnd.length;
  const morphs=[];
  if(syms[0]==="i"&&syms.length>1){morphs.push([notBnd[0]]);s=1;}
  const hasSuf=syms.length>=2&&syms[syms.length-2]==="n"&&syms[syms.length-1]==="ɛ";
  if(hasSuf) e=notBnd.length-2;
  morphs.push(notBnd.slice(s,e));
  if(hasSuf) morphs.push(notBnd.slice(-2));
  let total=0;
  for(const m of morphs){
    let ms=m.reduce((a,t)=>a+t._s,0),mm=1;
    for(const t of m){
      const b=BONUS[`${t.row},${t.col}`];
      if(!pset.has(`${t.row},${t.col}`)) continue;
      if(b==="TM"&&mm<3)mm=3;else if(b==="DM"&&mm<2)mm=2;
    }
    total+=ms*mm;
  }
  let wm=1;
  for(const t of tiles){
    const b=BONUS[`${t.row},${t.col}`];
    if(!pset.has(`${t.row},${t.col}`)) continue;
    if(b==="TL"&&wm<3)wm=3;else if(b==="DL"&&wm<2)wm=2;
  }
  return total*wm;
}

function getConn(r,c,dir){
  const tiles=[];
  if(dir==="h"){let col=c;while(col>0&&G.board[r][col-1]?.symbol&&G.board[r][col-1].type!=="boundary")col--;while(col<15&&G.board[r][col]?.symbol&&G.board[r][col].type!=="boundary"){tiles.push({...G.board[r][col],row:r,col});col++;}}
  else{let row=r;while(row>0&&G.board[row-1][c]?.symbol&&G.board[row-1][c].type!=="boundary")row--;while(row<15&&G.board[row][c]?.symbol&&G.board[row][c].type!=="boundary"){tiles.push({...G.board[row][c],row,col:c});row++;}}
  return tiles;
}

function getAllWords(rp){
  if(!rp.length) return[];
  const rows=rp.map(p=>p.row),cols=rp.map(p=>p.col);
  let md,cd;
  if(rp.length===1){md="h";cd="v";}
  else if(new Set(rows).size===1){md="h";cd="v";}
  else{md="v";cd="h";}
  const words=[];
  const mw=md==="h"?getConn(rows[0],Math.min(...cols),"h"):getConn(Math.min(...rows),cols[0],"v");
  if(mw.length>1)words.push(mw);
  else if(rp.length===1){
    const v=getConn(rp[0].row,rp[0].col,"v"),h=getConn(rp[0].row,rp[0].col,"h");
    if(v.length>1)words.push(v);if(h.length>1)words.push(h);return words;
  }
  const seen=new Set();
  for(const p of rp){
    const cw=getConn(p.row,p.col,cd);
    if(cw.length>1){const key=`${cw[0].row},${cw[0].col}|${cw[cw.length-1].row},${cw[cw.length-1].col}`;if(!seen.has(key)){seen.add(key);words.push(cw);}}
  }
  return words;
}

// ─── GAME STATE ───────────────────────────────────────────────
let G={board:null,bag:[],players:[],ci:0,tn:1,hist:[],bht:false,placed:[],si:-1,dragIdx:-1,repSel:[],blankIdx:-1,level:1,claims:[]};

function buildBag(){
  const bag=[];
  for(const[sym,info]of Object.entries(T))for(let i=0;i<info.c;i++)bag.push({symbol:sym,points:info.p,type:info.t});
  for(let i=0;i<6;i++)bag.push({symbol:null,points:0,type:"blank"});
  return shuffle(bag);
}

function drawTiles(n,initial=false){
  const hand=[];
  if(initial&&G.bag.length>=9){
    const pickType=type=>{const idx=G.bag.reduce((a,t,i)=>t.type===type?[...a,i]:a,[]);const ci=idx[~~(Math.random()*idx.length)];return G.bag.splice(ci,1)[0];};
    for(let i=0;i<3;i++)hand.push(pickType("V"));
    for(let i=0;i<2;i++)hand.push(pickType("C"));
    while(hand.length<9&&G.bag.length)hand.push(G.bag.splice(~~(Math.random()*G.bag.length),1)[0]);
  }else{
    for(let i=0;i<n&&G.bag.length;i++)hand.push(G.bag.splice(~~(Math.random()*G.bag.length),1)[0]);
  }
  return shuffle(hand);
}

// ─── AI ──────────────────────────────────────────────────────
function aiTurn(){
  const p=G.players[G.ci];
  showToast(`🤖 ${p.name} thinking...`,"info");
  setTimeout(()=>{
    const move=findMove(p);
    if(!move){
      // AI tries replacing tiles before passing
      if(G.bag.length>=3){
        const vowels=p.hand.filter(t=>t.type==="V");
        const toRep=vowels.length<2?p.hand.filter(t=>t.type==="C").slice(0,3):[];
        if(toRep.length){
          const idxs=toRep.map(t=>p.hand.indexOf(t)).sort((a,b)=>b-a);
          const removed=idxs.map(i=>p.hand.splice(i,1)[0]);
          p.hand.push(...drawTiles(removed.length));
          G.bag.push(...removed);shuffle(G.bag);
          G.hist.push({tn:G.tn,player:p.name,word:"replaced",score:""});
          showToast(`🤖 ${p.name} replaces tiles.`,"info");
          advanceTurn();return;
        }
      }
      G.hist.push({tn:G.tn,player:p.name,word:"pass",score:""});
      showToast(`🤖 ${p.name} passes.`,"info");
      advanceTurn();return;
    }
    execMove(p,move);
    p.score+=move.score;
    G.bht=true;
    const ws=move.word.join("");
    G.hist.push({tn:G.tn,player:p.name,word:ws,score:move.score});
    const needed=9-p.hand.length;
    if(needed>0)p.hand.push(...drawTiles(needed));
    showToast(`🤖 ${p.name}: /${ws}/ +${move.score}pts`,"ok");
    advanceTurn();
  },600);
}

function execMove(player,move){
  let r=move.sr,c=move.sc;
  const dr=move.dir==="v"?1:0,dc=move.dir==="h"?1:0;
  const hand=[...player.hand];
  for(const sym of move.word){
    if(!G.board[r][c]){
      let idx=hand.findIndex(t=>t.symbol===sym);
      let tile;
      if(idx>=0){tile=hand.splice(idx,1)[0];}
      else{const bi=hand.findIndex(t=>t.type==="blank");if(bi>=0){tile={...hand.splice(bi,1)[0],symbol:sym,type:T[sym]?.t||"C",points:0};}}
      if(tile)G.board[r][c]={symbol:sym,points:tile.points,type:tile.type};
    }
    r+=dr;c+=dc;
  }
  player.hand=hand;
}

// ─── YORUBA AI CANDIDATE GENERATOR ──────────────────────────
// Generates only CV / V / syllabic-N sequences from the Yoruba hand.
// Diacritic tiles (tone marks, nasalisation) are excluded from word structure.
function validYorubaStruct(syms){
  let i=0;
  while(i<syms.length){
    const s=syms[i];
    if(isYorubaVowel(s)){i++;continue;}
    const nxt=i+1<syms.length?syms[i+1]:null;
    if(nxt&&isYorubaVowel(nxt)){i+=2;continue;}
    if(YORUBA_SYL_NAS.has(yorubaBaseVowel(s))){
      // Enforce place-assimilation: ɱ→f only, m→b only, n→not b/f
      const nb=yorubaBaseVowel(s);
      const nxtb=nxt?yorubaBaseVowel(nxt):null;
      if(nxtb&&!YORUBA_VOWELS.has(nxtb)){
        if(nb==="ɱ"&&nxtb!=="f") return false;
        if(nb==="m"&&nxtb!=="b") return false;
        if(nb==="n"&&(nxtb==="b"||nxtb==="f")) return false;
      }
      i++;continue;
    }
    return false; // coda or cluster → reject
  }
  return true;
}

function genYorubaCands(hand){
  // Only base tiles (V, C) form word structure — diacritics placed separately
  const base=hand.filter(t=>t.symbol&&(t.type==="V"||t.type==="C"));
  const blanks=hand.filter(t=>t.type==="blank").length;
  const syms=base.map(t=>t.symbol);
  // Blanks can become any IPA Yoruba vowel (no tone marks — tone placed separately)
  const yorubaBlankOpts=["a","e","ɛ","i","o","ɔ","u"];
  const pools=[syms];
  for(let b=0;b<blanks;b++) pools.forEach((_,idx,arr)=>{
    yorubaBlankOpts.forEach(v=>{const ns=[...arr[idx],v];if(!arr.some(a=>a.join()===ns.join()))arr.push(ns);});
  });
  const cands=new Set();
  for(const pool of pools.slice(0,5)){
    for(let len=2;len<=Math.min(8,pool.length);len++){
      for(const perm of perms(pool,len)){
        if(validYorubaStruct(perm))cands.add(perm.join("|"));
      }
      if(cands.size>600)break;
    }
    if(cands.size>600)break;
  }
  return shuffle([...cands].map(s=>s.split("|")));
}

function findMove(player){
  const diff=player.difficulty||"medium";
  const cands=G.level===4?genYorubaCands(player.hand):genCands(player.hand);
  const anchors=getAnchors();
  const all=[];
  const maxC=diff==="soft"?60:diff==="medium"?200:cands.length;
  for(const word of cands.slice(0,maxC)){
    for(const[ar,ac]of anchors){
      for(const dir of["h","v"]){
        const dr=dir==="v"?1:0,dc=dir==="h"?1:0;
        for(let off=0;off<word.length;off++){
          const sr=ar-off*dr,sc=ac-off*dc;
          const score=simScore(word,sr,sc,dir,player.hand);
          if(score>0)all.push({word,sr,sc,dir,score});
        }
      }
    }
    if(all.length>1000)break;
  }
  if(!all.length)return null;
  all.sort((a,b)=>b.score-a.score);
  if(diff==="soft"){const pool=all.slice(Math.max(0,Math.floor(all.length*.5)));return pool[~~(Math.random()*pool.length)];}
  if(diff==="medium"){const pool=all.slice(0,Math.max(1,Math.floor(all.length*.4)));return pool[~~(Math.random()*pool.length)];}
  const best=all[0].score;
  const top=all.filter(m=>m.score>=best*.9);
  return top[~~(Math.random()*top.length)];
}

function genCands(hand){
  const base=hand.filter(t=>t.symbol&&t.type!=="D"&&t.type!=="blank");
  const blanks=hand.filter(t=>t.type==="blank").length;
  const syms=base.map(t=>t.symbol);
  // Blanks become best vowel available
  const blankOpts=["a","e","i","o","u","ɛ","ɔ"];
  const pools=[syms];
  for(let b=0;b<blanks;b++) pools.forEach((_,i,arr)=>{
    blankOpts.forEach(v=>{const ns=[...arr[i],v];if(!arr.some(a=>a.join()===ns.join()))arr.push(ns);});
  });
  const cands=new Set();
  for(const pool of pools.slice(0,5)){
    for(let len=2;len<=Math.min(9,pool.length);len++){
      for(const perm of perms(pool,len)){
        const base2=perm.map(s=>s.length>1?s.normalize("NFD")[0]:s);
        if(validStruct(base2))cands.add(perm.join("|"));
      }
      if(cands.size>600)break;
    }
    if(cands.size>600)break;
  }
  return shuffle([...cands].map(s=>s.split("|")));
}

function validStruct(syms){
  if(!syms||!syms.length)return false;
  const VOWELS_SET=new Set(["i","e","ɛ","a","ɔ","o","u","ɪ","ʊ"]);
  const HIGH_V=new Set(["i","u"]);
  const GLIDES_SET=new Set(["j","w"]);

  // Check glide formation: high vowel /i/ or /u/ before another vowel is INVALID
  // unless it is already a glide
  for(let k=0;k<syms.length-1;k++){
    if(HIGH_V.has(syms[k])&&VOWELS_SET.has(syms[k+1])){
      return false; // should be j or w
    }
    // Also no two consecutive vowels (vowel hiatus)
    if(VOWELS_SET.has(syms[k])&&VOWELS_SET.has(syms[k+1])&&
       !HIGH_V.has(syms[k])){
      return false;
    }
  }

  let root=[...syms];
  // Strip negation prefix /i/
  if(root[0]==="i"&&root.length>1&&!VOWELS_SET.has(root[1]))root=root.slice(1);
  // Strip progressive suffix /nɛ/
  if(root.length>=2&&root[root.length-2]==="n"&&root[root.length-1]==="ɛ")root=root.slice(0,-2);
  if(!root.length)return false;

  const sl=splitSyl(root);
  return sl!==null&&sl.length<=3;
}

function*perms(arr,len){
  if(len===1){for(const x of arr)yield[x];return;}
  for(let i=0;i<arr.length;i++){const rest=[...arr.slice(0,i),...arr.slice(i+1)];for(const p of perms(rest,len-1))yield[arr[i],...p];}
}

function getAnchors(){
  if(!G.bht)return[[SR,SC]];
  const a=[];
  for(let r=0;r<15;r++)for(let c=0;c<15;c++){
    if(G.board[r][c])continue;
    for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){
      const nr=r+dr,nc=c+dc;
      if(nr>=0&&nr<15&&nc>=0&&nc<15&&G.board[nr][nc]?.symbol&&G.board[nr][nc].type!=="boundary"){a.push([r,c]);break;}
    }
  }
  return shuffle(a);
}

function simScore(word,sr,sc,dir,hand){
  const dr=dir==="v"?1:0,dc=dir==="h"?1:0;
  const er=sr+dr*(word.length-1),ec=sc+dc*(word.length-1);
  if(sr<0||sc<0||er>14||ec>14)return -1;
  const hc=[...hand];const np=[];
  let r=sr,c=sc;
  for(const sym of word){
    const cell=G.board[r][c];
    if(cell?.symbol){if(cell.symbol!==sym)return -1;}
    else{
      const info=T[sym];if(!info)return -1;
      const ti=hc.findIndex(t=>t.symbol===sym);
      if(ti>=0)hc.splice(ti,1);
      else{const bi=hc.findIndex(t=>t.type==="blank");if(bi>=0)hc.splice(bi,1);else return -1;}
      np.push({row:r,col:c,sym,points:info.p});
    }
    r+=dr;c+=dc;
  }
  if(!np.length)return -1;
  if(!G.bht&&!np.some(p=>p.row===SR&&p.col===SC))return -1;
  if(G.bht){
    const ps=new Set(np.map(p=>`${p.row},${p.col}`));
    let con=false;
    for(const p of np){for(const[dr2,dc2]of[[-1,0],[1,0],[0,-1],[0,1]]){const nr=p.row+dr2,nc=p.col+dc2;if(nr>=0&&nr<15&&nc>=0&&nc<15&&!ps.has(`${nr},${nc}`)&&G.board[nr][nc]?.symbol){con=true;break;}}if(con)break;}
    if(!con)return -1;
  }
  // Validate
  const tb=G.board.map(row=>[...row]);
  for(const p of np)tb[p.row][p.col]={symbol:p.sym,points:p.points,type:T[p.sym]?.t||"C"};
  const pset=new Set(np.map(p=>`${p.row},${p.col}`));
  const words=getAllWordsOn(tb,np,dir);
  for(const wt of words){const res=validateWord(wt);if(!res.ok)return -1;}
  return words.reduce((s,wt)=>s+scoreTiles(wt,pset),0)+(np.length===9?30:0);
}

function getAllWordsOn(board,np,dir){
  if(!np.length)return[];
  const rows=np.map(p=>p.row),cols=np.map(p=>p.col);
  const md=dir==="h"?"h":"v",cd=dir==="h"?"v":"h";
  const getC=(r,c,d)=>{const tiles=[];if(d==="h"){let col=c;while(col>0&&board[r][col-1]?.symbol&&board[r][col-1].type!=="boundary")col--;while(col<15&&board[r][col]?.symbol&&board[r][col].type!=="boundary"){tiles.push({...board[r][col],row:r,col});col++;}}else{let row=r;while(row>0&&board[row-1][c]?.symbol&&board[row-1][c].type!=="boundary")row--;while(row<15&&board[row][c]?.symbol&&board[row][c].type!=="boundary"){tiles.push({...board[row][c],row,col:c});row++;}}return tiles;};
  const words=[];
  const mw=md==="h"?getC(rows[0],Math.min(...cols),"h"):getC(Math.min(...rows),cols[0],"v");
  if(mw.length>1)words.push(mw);
  const seen=new Set();
  for(const p of np){const cw=getC(p.row,p.col,cd);if(cw.length>1){const key=`${cw[0].row},${cw[0].col}|${cw[cw.length-1].row},${cw[cw.length-1].col}`;if(!seen.has(key)){seen.add(key);words.push(cw);}}}
  return words;
}

// ─── SETUP ───────────────────────────────────────────────────
function updateFields(){
  const n=+document.getElementById("numPlayers").value;
  const aiDiff=document.getElementById("aiDiff")?.value||"none";
  const hasAI=aiDiff!=="none";
  // Human slots only — AI names itself
  const humanCount=hasAI?n-1:n;
  const humanFields=Array.from({length:humanCount},(_,i)=>
    `<div class="setup-field"><label>Player ${i+1} Name</label><input type="text" id="pn${i}" value="Player ${i+1}"></div>`
  ).join("");
  const aiField=hasAI
    ?`<div class="setup-field"><label>AI Player</label><input type="text" disabled value="dʒèrèmī-AI" style="color:var(--accent);opacity:.7"></div>`
    :"";
  document.getElementById("playerFields").innerHTML=humanFields+aiField;
}

function startGame(){
  const mode=document.getElementById("mpMode")?.value||"local";
  if(mode==="online"){
    const serverUrl=document.getElementById("mpServer").value.trim()||window.location.origin;
    const roomCode=document.getElementById("mpRoom").value.trim().toUpperCase();
    const name=document.getElementById("pn0")?.value.trim()||"Player 1";
    MP.active=true;
    initMP(serverUrl,roomCode,name);
    return;
  }
  const n=+document.getElementById("numPlayers").value;
  const aiDiff=document.getElementById("aiDiff").value;
  const players=[];
  for(let i=0;i<n;i++){
    const name=document.getElementById(`pn${i}`)?.value.trim()||`Player ${i+1}`;
    const isAI=aiDiff!=="none"&&i===n-1;
    players.push({name:isAI?"dʒèrèmī-AI":name,hand:[],score:0,isAI,difficulty:aiDiff,skipNext:false});
  }
  G.level=selectedLevel;
  if(G.level===4&&!selectedLanguage){showToast("Please select a language for Level 4.","err");return;}
  G.language=selectedLanguage||null;
  G.bag=G.level===4?buildYorubaBag():buildBag();
  G.board=Array.from({length:15},()=>Array(15).fill(null));
  G.players=players;G.ci=0;G.tn=1;G.hist=[];G.bht=false;G.placed=[];G.si=-1;G.claims=[];
  for(const p of G.players)p.hand=drawTiles(9,true);
  // Draw for first
  const draws=G.players.map((p,i)=>{const bi=~~(Math.random()*G.bag.length);return{pi:i,name:p.name,tile:G.bag[bi]};}).sort((a,b)=>b.tile.points-a.tile.points);
  G.ci=draws[0].pi;
  const drawHtml=draws.map(d=>`<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #2a2f36;font-size:13px"><span>${d.name}</span><span style="color:#c9a227;font-weight:bold">${d.tile.symbol||"BLANK"} (${d.tile.points}pts)</span></div>`).join("")+`<div style="text-align:center;margin-top:10px;color:#3fae3f;font-weight:bold">${draws[0].name} goes first!</div>`;
  showInfo("Draw for First Player",drawHtml,"Start!",()=>{
    document.getElementById("ovSetup").classList.remove("show");
    buildUI();renderAll();
    if(G.players[G.ci].isAI)aiTurn();
  });
}

// ─── BUILD UI ─────────────────────────────────────────────────
function buildUI(){
  const app=document.getElementById("app");
  app.innerHTML=`
    <div class="topbar">
      <div class="brand">dʒèrèmī</div>
      <div class="turn-pill" id="turnPill">Turn 1</div>
      <span class="level-badge">${G.level===4?`L4 · ${G.language||"Language-Specific"}`:G.level===3?"L3 · Prosodies":G.level===2?"L2 · Discovery Procedure":"L1 · Phonological Processes"}</span>
      <div class="topbar-actions">
        <button onclick="showLevelHelp()" title="How to play this level">? Help</button>
        <button onclick="showHist()">📜 History</button>
        <button onclick="saveGame()">💾 Save</button>
        <button onclick="showInsights()">🧠 AI</button>
      </div>
    </div>
    <div class="main-layout">
      <div class="scoreboard" id="sb"></div>
      <div class="board-outer">
        <div class="jeremi-side">dʒèrèmī</div>
        <div class="board" id="board"></div>
        <div class="tile-ref" id="tileRef"></div>
      </div>
      <div class="word-log" id="wlog"><h3>Word Log</h3><div id="logEntries"></div></div>
    </div>
    <div class="rack-area">
      <div class="rack-label" id="rackLbl">Your Rack</div>
      <div class="rack" id="rack" ondragover="event.preventDefault()" ondrop="dropToRack(event)"></div>
      <div class="action-row">
        <button class="btn primary" onclick="confirmPlay()">✓ Done</button>
        <button class="btn" onclick="undoLast()">↩ Undo</button>
        <button class="btn" onclick="placeBoundary()"># Bnd</button>
        <button class="btn" onclick="doPass()">Pass</button>
        <button class="btn" onclick="openReplace()">Replace</button>
        <button class="btn" onclick="showHint()" style="color:#c9a227">💡 Hint</button>
        ${G.level===2?`<button class="btn" onclick="showClaimModal()" style="color:#4d8fd1;border-color:#4d8fd1">🔍 Claim</button>`:""}
      </div>
    </div>`;
  buildTileRef();
}

// ─── TILE REFERENCE PANEL ────────────────────────────────────
function buildTileRef(){
  const el=document.getElementById("tileRef");
  if(!el)return;
  const cons=Object.entries(T).filter(([,i])=>i.t==="C");
  const vows=Object.entries(T).filter(([,i])=>i.t==="V");
  const dias=Object.entries(T).filter(([,i])=>i.t==="D");

  const cs=`border:1px solid #4a8a96;padding:0 4px;text-align:center;font-size:9px;color:#0a1a22;background:#bfe3ea;line-height:12px;`;
  const title=`color:#7a1f3d;font-family:Georgia,serif;font-weight:bold;font-size:11px;margin:4px 0 2px`;

  // Consonants in 2 columns — show frequency index (f) as on physical game
  const half=Math.ceil(cons.length/2);
  const L=cons.slice(0,half),R=cons.slice(half);
  let rows="";
  for(let i=0;i<half;i++){
    const [ls,li]=L[i]||["",""];
    const [rs,ri]=R[i]||["",""];
    const lf=li.f!=null?li.f:li.c;
    const rf=ri&&ri.f!=null?ri.f:ri?.c;
    rows+=`<tr><td class="sym" style="${cs}font-weight:bold">${ls}</td><td style="${cs}">${lf||""}</td>${rs?`<td class="sym" style="${cs}font-weight:bold">${rs}</td><td style="${cs}">${rf||""}</td>`:`<td style="${cs}"></td><td style="${cs}"></td>`}</tr>`;
  }

  // Diacritics 4 per row — show actual tile count (c)
  let drows="";
  for(let i=0;i<dias.length;i+=4){
    drows+=`<tr>${dias.slice(i,i+4).map(([s,info])=>`<td class="sym" style="${cs}font-weight:bold">${s}</td><td style="${cs}">${info.c}</td>`).join("")}</tr>`;
  }

  el.innerHTML=`
    <div class="ref-title" style="${title}">CONSONANTS</div>
    <table>${rows}</table>
    <div class="ref-title" style="${title}">VOWELS</div>
    <table><tr>${vows.map(([s,i])=>`<td class="sym" style="${cs}font-weight:bold">${s}</td><td style="${cs}">${i.f!=null?i.f:i.c}</td>`).join("")}</tr></table>
    <div class="ref-title" style="${title}">DIACRITICS</div>
    <table>${drows}</table>`;

  // Size to match board height
  const boardH=15*32;
  el.style.height=boardH+"px";
}

// ─── RENDER ──────────────────────────────────────────────────
function renderAll(){
  if(!G.board)return;
  renderBoard();renderRack();renderSB();renderLog();
  const p=G.players[G.ci];
  const pl=document.getElementById("turnPill");
  if(pl)pl.textContent=`Turn ${G.tn} — ${p.name}`;
  const rl=document.getElementById("rackLbl");
  if(rl)rl.textContent=`${p.name}'s Rack`;
}

function renderBoard(){
  const el=document.getElementById("board");if(!el)return;el.innerHTML="";
  const selTile=G.si>=0?G.players[G.ci].hand[G.si]:null;
  const pset=new Set(G.placed.filter(p=>!p.isDiac&&!p.isBnd).map(p=>`${p.row},${p.col}`));

  for(let r=0;r<15;r++)for(let c=0;c<15;c++){
    const div=document.createElement("div");
    div.className="cell";
    const bc=G.board[r][c];
    const isStart=r===SR&&c===SC;

    if(bc?.symbol){
      div.classList.add("placed");
      if(pset.has(`${r},${c}`))div.classList.add("placed-now");
      const bt=document.createElement("div");
      bt.className="board-tile locked";bt.textContent=bc.symbol;
      const pb=document.createElement("span");pb.className="pb";pb.textContent=bc.points;
      bt.appendChild(pb);div.appendChild(bt);
    } else if(isStart){
      div.classList.add("start");
      div.style.background=`conic-gradient(from 315deg at 50% 50%,#3fae3f 0deg 90deg,#4d8fd1 90deg 180deg,#d4c736 180deg 270deg,#9b4fb0 270deg 360deg)`;
    } else {
      const cc=cellClass(r,c);
      if(cc)div.classList.add(cc);
      if(cc)div.textContent=cc.split("-")[0]; // show bonus label
      // Drop highlights
      if(selTile){
        if(selTile.type!=="D"&&(!bc||!bc.symbol))div.classList.add("drop-ok");
        if(selTile.type==="D"&&bc?.symbol)div.classList.add("drop-diac");
      }
    }

    div.addEventListener("click",()=>onCell(r,c));
    div.addEventListener("dragover",e=>{
      e.preventDefault();e.stopPropagation();
      const st=G.dragIdx>=0?G.players[G.ci].hand[G.dragIdx]:null;
      if(st){
        const bc=G.board[r][c];
        if(st.type==="D"&&bc&&bc.symbol)div.classList.add("drop-diac");
        else if(st.type!=="D"&&!(bc&&bc.symbol))div.classList.add("drop-ok");
      }
    });
    div.addEventListener("dragleave",e=>{
      if(!div.contains(e.relatedTarget))div.classList.remove("drop-ok","drop-diac");
    });
    div.addEventListener("drop",e=>{
      e.preventDefault();
      div.classList.remove("drop-ok","drop-diac");
      if(G.dragIdx>=0){G.si=G.dragIdx;onCell(r,c);G.dragIdx=-1;}
    });
    addTouchToCell(div, r, c);
    el.appendChild(div);
  }
}

function renderRack(){
  const el=document.getElementById("rack");if(!el)return;el.innerHTML="";
  const hand=G.players[G.ci].hand;
  const myTurn=!G.players[G.ci].isAI;
  for(let i=0;i<hand.length;i++){
    const tile=hand[i];
    const div=document.createElement("div");
    div.className="rack-tile";
    if(tile.type==="D")div.classList.add("diac");
    if(tile.type==="blank")div.classList.add("blank");
    if(i===G.si)div.classList.add("sel");
    div.textContent=tile.symbol||"?";
    const pb=document.createElement("span");pb.className="pb";pb.textContent=tile.points;
    div.appendChild(pb);
    if(myTurn){
      div.draggable=true;
      div.addEventListener("dragstart",e=>{
        G.dragIdx=i;G.si=i;div.classList.add("drag");
        e.dataTransfer.effectAllowed="move";
        e.dataTransfer.setData("text/plain",String(i));
      });
      div.addEventListener("dragend",()=>{
        div.classList.remove("drag");
        document.querySelectorAll(".drop-ok,.drop-diac").forEach(el=>el.classList.remove("drop-ok","drop-diac"));
        G.dragIdx=-1;
      });
      div.addEventListener("click",()=>onTile(i));
    }
    el.appendChild(div);
  }
}

function renderSB(){
  const el=document.getElementById("sb");if(!el)return;
  el.innerHTML=`<h3>Scores</h3>`+G.players.map((p,i)=>`
    <div class="score-row ${i===G.ci?"active":""}">
      <span>${p.name}${p.isAI?" 🤖":""}</span>
      <span class="pts">${p.score}</span>
    </div>`).join("")+`<div class="bag-info">🎴 ${G.bag.length} in bag</div>`;
}

function renderLog(){
  const el=document.getElementById("logEntries");if(!el)return;
  const entries=[...G.hist].reverse().slice(0,15);
  el.innerHTML=entries.length?entries.map(h=>`
    <div class="log-entry">
      <div class="log-word">/${h.word}/</div>
      <div class="log-meta">${h.player} · T${h.tn}${h.score?" · +"+h.score+"pts":""}</div>
      ${h.processes?`<div class="log-proc">${h.processes}</div>`:""}
    </div>`).join(""):`<div style="color:var(--muted);font-size:11px;padding:6px">No words yet</div>`;
}

// ─── INTERACTION ─────────────────────────────────────────────
function onTile(idx){
  if(G.players[G.ci].isAI)return;
  if(G.si===idx){G.si=-1;renderBoard();renderRack();return;}
  const tile=G.players[G.ci].hand[idx];
  if(!tile)return;
  if(tile.type==="blank"&&!tile.symbol){G.si=idx;G.blankIdx=idx;openBlank();return;}
  G.si=idx;renderBoard();renderRack();
}

function onCell(r,c){
  if(G.players[G.ci].isAI)return;
  if(G.si<0){return;}
  const hand=G.players[G.ci].hand;
  const tile=hand[G.si];if(!tile)return;
  const bc=G.board[r][c];

  // MULTIPLAYER — send to server, it will broadcast back to all players
  if(MP.active&&socket){
    // A cell has a tile if it has a symbol property (not just a bonus string)
    const hasSymbol = bc && typeof bc === "object" && bc.symbol;
    if(tile.type==="D"||tile.type==="diacritic"){
      if(!hasSymbol){return;}
      // Client-side environment check before sending to server
      const envErr=diacEnv(tile.symbol,r,c);
      if(envErr){return;}
      // Optimistic board update so subsequent diacritic checks see accurate adjacency
      const _mpNewSym=G.level===4?yorubaCompose(G.board[r][c].symbol,tile.symbol):G.board[r][c].symbol+tile.symbol;
      G.board[r][c]={...G.board[r][c],symbol:_mpNewSym,points:G.board[r][c].points+tile.points};
    } else {
      if(hasSymbol){return;}
      // Optimistic board update so diacEnv checks on the next tile are accurate
      G.board[r][c]={symbol:tile.symbol,points:tile.points,type:tile.type};
    }
    renderBoard();
    socket.emit("place_tile",{room_id:MP.roomId,player_index:MP.playerIndex,tile_index:G.si,row:r,col:c});
    G.si=-1;
    document.querySelectorAll(".rtile.sel,.rtile.selD").forEach(el=>el.classList.remove("sel","selD"));
    return;
  }

  // DIACRITIC (local)
  if(tile.type==="D"||tile.type==="diacritic"){
    if(!(bc && typeof bc === "object" && bc.symbol)){return;}
    const envErr=diacEnv(tile.symbol,r,c);
    if(envErr){return;}
    const prev={sym:bc.symbol,pts:bc.points};
    const newSym=G.level===4?yorubaCompose(bc.symbol,tile.symbol):bc.symbol+tile.symbol;
    G.board[r][c]={...bc,symbol:newSym,points:bc.points+tile.points,diac:tile.symbol};
    G.placed.push({row:r,col:c,isDiac:true,isBnd:false,prevSym:prev.sym,prevPts:prev.pts,tile:{...tile},hi:G.si});
    hand.splice(G.si,1);G.si=-1;
    showToast(`Applied → ${newSym}`,"ok");
    renderAll();return;
  }

  // BASE TILE (local)
  if(bc?.symbol){return;}
  const rp=G.placed.filter(p=>!p.isDiac&&!p.isBnd);
  if(!G.bht&&rp.length===0&&r!==SR){return;}
  if(rp.length>=1){
    const rows=rp.map(p=>p.row),cols=rp.map(p=>p.col);
    if(rp.length===1){if(r!==rows[0]&&c!==cols[0]){return;}}
    else{
      const sR=rows.every(v=>v===rows[0]),sC=cols.every(v=>v===cols[0]);
      if(sR&&r!==rows[0]){return;}
      if(sC&&c!==cols[0]){return;}
    }
  }
  G.board[r][c]={symbol:tile.symbol,points:tile.points,type:tile.type};
  G.placed.push({row:r,col:c,isDiac:false,isBnd:false,tile:{...tile},hi:G.si});
  hand.splice(G.si,1);G.si=-1;renderAll();
}

function dropToRack(e){e.preventDefault();if(G.dragIdx>=0){undoLast();G.dragIdx=-1;}}

function undoLast(){
  if(MP.active&&socket){
    socket.emit("undo_tile",{room_id:MP.roomId,player_index:MP.playerIndex});
    return;
  }
  if(!G.placed.length){showToast("Nothing to undo.");return;}
  const last=G.placed.pop();
  const hand=G.players[G.ci].hand;
  if(last.isDiac){
    G.board[last.row][last.col].symbol=last.prevSym;
    G.board[last.row][last.col].points=last.prevPts;
    delete G.board[last.row][last.col].diac;
    hand.splice(last.hi,0,last.tile);
  }else if(!last.isBnd){G.board[last.row][last.col]=null;hand.splice(last.hi,0,last.tile);}
  else G.board[last.row][last.col]=null;
  G.si=-1;renderAll();
}

// ─── HINT SYSTEM ─────────────────────────────────────────────
function showHint(){
  if(G.players[G.ci].isAI)return;
  showToast("Finding a move...","info");
  setTimeout(()=>{
    const p=G.players[G.ci];
    const move=findMove({...p,difficulty:"medium"});
    if(!move){showToast("No valid moves found. Try replacing tiles.","info");return;}
    const ws=move.word.join("");
    showInfo("💡 Hint",`<div style="font-size:14px;line-height:1.8">
      <div>Try playing: <b style="color:#c9a227">/${ws}/</b></div>
      <div>Position: Row ${move.sr+1}, Col ${move.sc+1} going ${move.dir==="h"?"→ horizontal":"↓ vertical"}</div>
      <div>Estimated score: <b style="color:#c9a227">+${move.score} pts</b></div>
      <div style="color:#8b9099;font-size:12px;margin-top:8px">This is a suggestion — you can play anything valid!</div>
    </div>`,"OK",null);
  },400);
}

// ─── CONFIRM PLAY ─────────────────────────────────────────────
function confirmPlay(){
  if(G.players[G.ci].isAI)return;

  // MULTIPLAYER — let server validate, just submit
  if(MP.active&&socket){
    socket.emit("submit_word",{room_id:MP.roomId,player_index:MP.playerIndex});
    return;
  }

  const rp=G.placed.filter(p=>!p.isDiac&&!p.isBnd);  // base tiles only
  const dp=G.placed.filter(p=>p.isDiac);              // diacritic tiles
  const allp=G.placed.filter(p=>!p.isBnd);            // all placed (base + diac)

  // Must have placed at least one tile (base OR diacritic)
  if(!allp.length){showToast("Place at least one tile.","err");return;}

  // If ONLY diacritics placed — find the word from diacritic position and score it
  if(!rp.length && dp.length){
    const diacPos=dp[0];
    const wordH=getConn(diacPos.row,diacPos.col,"h");
    const wordV=getConn(diacPos.row,diacPos.col,"v");
    const word=wordH.length>=wordV.length?wordH:wordV;
    if(word.length<1){showToast("Diacritic must be on a tile that forms a word.","err");return;}
    const ws=word.filter(t=>t.type!=="boundary").map(t=>t.symbol).join("");
    const pset=new Set(dp.map(p=>`${p.row},${p.col}`));
    let total=scoreTiles(word,pset);
    const res=G.level===4?validateYorubaWord(word):G.level===3?validateL3Word(word):validateWord(word);
    if(!res.ok){
      // Penalty: deduct the turn's score (minimum 0) instead of blocking
      const penalty=Math.max(0,total);
      G.players[G.ci].score-=penalty;
      G.hist.push({tn:G.tn,player:G.players[G.ci].name,word:`❌ ${ws}`,score:-penalty});
      showToast(`❌ Invalid — −${penalty} pts`,"err");
      // vs AI: also skip the player's next turn
      const ni2=(G.ci+1)%G.players.length;
      if(G.players[ni2].isAI){G.players[G.ci].skipNext=true;}
      G.placed=[];
      const needed=9-G.players[G.ci].hand.length;
      if(needed>0)G.players[G.ci].hand.push(...drawTiles(needed));
      advanceTurn();return;
    }
    let _l4procs=[];
    if(G.level===4){_l4procs=detectYorubaProcesses(ws);total+=_l4procs.reduce((s,p)=>s+p.bonus,0);}
    const ni=(G.ci+1)%G.players.length;
    if(G.players[ni].isAI){finalise(ws,total,pset,_l4procs);return;}
    const _procInfo=_l4procs.length?`<p style="color:#4cc97a;font-size:12px;text-align:center;margin-top:4px">${_l4procs.map(p=>`🗣 ${p.name} +${p.bonus}pts`).join(" · ")}</p>`:"";
    showInfo("Challenge?",
      `<div style="text-align:center;font-size:22px;font-weight:bold;color:#c9a227;padding:8px 0">/${ws}/</div>
      <div style="text-align:center;font-size:26px;font-weight:bold">${total} pts</div>
      ${_procInfo}
      <p style="color:#8b9099;font-size:12px;margin-top:6px">${G.players[ni].name}: challenge or accept?</p>`,
      null,null);
    document.getElementById("infoBtns").innerHTML=`
      <button class="btn" style="background:#a33;color:#fff" onclick="doChallenge(true)">✗ Challenge</button>
      <button class="btn primary" onclick="doChallenge(false)">✓ Accept</button>`;
    window._pp={ws,total,pset,_l4procs,words:[word]};
    return;
  }

  if(!G.bht&&!rp.some(p=>p.row===SR&&p.col===SC)){showToast("First word must cover ★ (R8 C1).","err");return;}

  if(G.bht){
    const ps=new Set(rp.map(p=>`${p.row},${p.col}`));
    let con=false;
    for(const p of rp){for(const[dr,dc]of[[-1,0],[1,0],[0,-1],[0,1]]){const nr=p.row+dr,nc=p.col+dc;if(nr>=0&&nr<15&&nc>=0&&nc<15&&!ps.has(`${nr},${nc}`)&&G.board[nr][nc]?.symbol){con=true;break;}}if(con)break;}
    if(!con){showToast("Word must connect to existing tiles.","err");return;}
  }

  if(rp.length>1){
    const rows=rp.map(p=>p.row),cols=rp.map(p=>p.col);
    if(new Set(rows).size===1){for(let c2=Math.min(...cols);c2<=Math.max(...cols);c2++){if(!G.board[rows[0]][c2]){showToast("Gap between tiles.","err");return;}}}
    else{for(let r2=Math.min(...rows);r2<=Math.max(...rows);r2++){if(!G.board[r2][cols[0]]){showToast("Gap between tiles.","err");return;}}}
  }

  const words=getAllWords(rp);
  if(!words.length){showToast("No word formed.","err");return;}

  // Check validity — but allow invalid words through with a point penalty
  const pset=new Set(rp.map(p=>`${p.row},${p.col}`));
  let total=words.reduce((s,wt)=>s+scoreTiles(wt,pset),0);
  let wordInvalid=false;
  let invalidReason="";
  for(const wt of words){
    const res=G.level===4?validateYorubaWord(wt):G.level===3?validateL3Word(wt):validateWord(wt);
    if(!res.ok){wordInvalid=true;invalidReason=res.r;break;}
  }

  if(wordInvalid){
    // Penalty: deduct the turn's score (minimum 0)
    const penalty=Math.max(0,total);
    G.players[G.ci].score-=penalty;
    const ws0=words[0].filter(t=>t.type!=="boundary").map(t=>t.symbol).join("");
    G.hist.push({tn:G.tn,player:G.players[G.ci].name,word:`❌ ${ws0}`,score:-penalty});
    showToast(`❌ Invalid — −${penalty} pts`,"err");
    // vs AI: also skip the player's next turn
    const niChk=(G.ci+1)%G.players.length;
    if(G.players[niChk].isAI){G.players[G.ci].skipNext=true;}
    rollback();
    const needed=9-G.players[G.ci].hand.length;
    if(needed>0)G.players[G.ci].hand.push(...drawTiles(needed));
    advanceTurn();return;
  }
  // Level 3: diacritic tiles score double
  if(G.level===3){
    const diacBonus=words[0].filter(t=>pset.has(`${t.row},${t.col}`)&&t.type==="D").reduce((s,t)=>s+t.points,0);
    total+=diacBonus; // adds diacritic points a second time
  }
  if(rp.length===9)total+=30;
  const ws=words[0].filter(t=>t.type!=="boundary").map(t=>t.symbol).join("");
  let _l4procs=[];
  if(G.level===4){_l4procs=detectYorubaProcesses(ws);total+=_l4procs.reduce((s,p)=>s+p.bonus,0);}
  const ni=(G.ci+1)%G.players.length;

  if(G.players[ni].isAI){finalise(ws,total,pset,_l4procs);return;}

  const _procInfo=_l4procs.length?`<p style="color:#4cc97a;font-size:12px;text-align:center;margin-top:4px">${_l4procs.map(p=>`🗣 ${p.name} +${p.bonus}pts`).join(" · ")}</p>`:"";
  showInfo("Challenge?",`
    <div style="text-align:center;font-size:22px;font-weight:bold;color:#c9a227;padding:8px 0">/${ws}/</div>
    <div style="text-align:center;font-size:26px;font-weight:bold">${total} pts${rp.length===9?" (+30 bingo)":""}</div>
    ${_procInfo}
    <p style="color:#8b9099;font-size:12px;margin-top:6px">${G.players[ni].name}: challenge or accept?</p>`,
    null,null);
  document.getElementById("infoBtns").innerHTML=`
    <button class="btn" style="background:#a33;color:#fff" onclick="doChallenge(true)">✗ Challenge</button>
    <button class="btn primary" onclick="doChallenge(false)">✓ Accept</button>`;
  window._pp={ws,total,pset,_l4procs,words};
}

function doChallenge(ch){
  document.getElementById("ovInfo").classList.remove("show");
  const{ws,total,pset,_l4procs,words}=window._pp;

  if(!ch){
    // Challenger accepted the word — word stands regardless of validity
    finalise(ws,total,pset,_l4procs);
    return;
  }

  // Challenger pressed "Challenge" — now we find out who was wrong
  // Re-validate the word to settle the challenge
  let wordIsValid=true;
  if(words&&words.length){
    for(const wt of words){
      const res=G.level===4?validateYorubaWord(wt):G.level===3?validateL3Word(wt):validateWord(wt);
      if(!res.ok){wordIsValid=false;break;}
    }
  }

  if(!wordIsValid){
    // Challenge UPHELD — word player (G.ci) was wrong
    // They lose the turn's points and their next turn
    const penalty=Math.max(0,total);
    G.players[G.ci].score-=penalty;
    G.hist.push({tn:G.tn,player:G.players[G.ci].name,word:`❌ ${ws}`,score:-penalty});
    rollback();
    // Skip the word player's next turn as extra penalty
    G.players[G.ci].skipNext=true;
    showToast(`✓ Challenge correct — ${G.players[G.ci].name} loses ${penalty} pts & next turn`,"info");
    advanceTurn();
  } else {
    // Challenge FAILED — the word was actually valid, challenger was wrong
    // Word stands and scores normally; challenger loses their next turn
    const ni=(G.ci+1)%G.players.length;
    G.players[ni].skipNext=true;
    showToast(`✗ Challenge failed — ${G.players[ni].name} loses next turn`,"info");
    finalise(ws,total,pset,_l4procs);
  }
}

function finalise(ws,total,pset,l4procs){
  // Local game only - MP is handled in confirmPlay
  if(MP.active){return;}

  // Level 2 — Discovery Procedure: escalating minimal-set bonus
  let discoveryBonus=0;
  if(G.level===2){
    const allWords=getBoardWords();
    const setSize=findMinimalSetSize(ws,allWords);
    if(setSize>=2){
      discoveryBonus=getDiscoveryBonus(setSize);
      total+=discoveryBonus;
      setTimeout(()=>showToast(`🔍 Minimal set (${setSize} words)  +${discoveryBonus}pts`,"ok"),400);
    }
  }

  // Level 4 — Yoruba: process bonuses were added in confirmPlay; toast and log here
  let processes=undefined;
  if(G.level===4){
    const procs=l4procs&&l4procs.length?l4procs:detectYorubaProcesses(ws);
    if(procs.length){
      processes=procs.map(p=>p.name).join(" · ");
      setTimeout(()=>{
        procs.forEach((p,idx)=>setTimeout(()=>showToast(`🗣 ${p.name}  +${p.bonus}pts`,"ok"),idx*700));
      },400);
    }
  }

  G.players[G.ci].score+=total;G.bht=true;
  G.hist.push({tn:G.tn,player:G.players[G.ci].name,word:ws,score:total,discovery:discoveryBonus||undefined,processes});
  const needed=9-G.players[G.ci].hand.length;
  if(needed>0)G.players[G.ci].hand.push(...drawTiles(needed));
  G.placed=[];
  const silentToast=(discoveryBonus)||(G.level===4&&l4procs&&l4procs.length);
  if(!silentToast)showToast(`+${total} pts ✓`,"ok");
  advanceTurn();
}

function rollback(){
  for(let i=G.placed.length-1;i>=0;i--){
    const p=G.placed[i];
    if(p.isDiac){G.board[p.row][p.col].symbol=p.prevSym;G.board[p.row][p.col].points=p.prevPts;delete G.board[p.row][p.col].diac;G.players[G.ci].hand.push(p.tile);}
    else if(!p.isBnd){G.board[p.row][p.col]=null;G.players[G.ci].hand.push(p.tile);}
    else G.board[p.row][p.col]=null;
  }
  G.placed=[];
}

function doPass(){
  if(G.players[G.ci].isAI)return;
  if(G.placed.length){showToast("Undo tiles first.","err");return;}
  if(MP.active&&socket){
    socket.emit("pass_turn",{room_id:MP.roomId,player_index:MP.playerIndex});
    return;
  }
  G.hist.push({tn:G.tn,player:G.players[G.ci].name,word:"pass",score:""});
  advanceTurn();
}

function openReplace(){
  if(G.players[G.ci].isAI)return;
  if(G.placed.length){showToast("Undo tiles first.","err");return;}
  G.repSel=[];
  const hand=G.players[G.ci].hand;
  const rackHtml=`<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">${hand.map((t,i)=>`<div id="rt${i}" class="rack-tile${t.type==="D"?" diac":""}${t.type==="blank"?" blank":""}" onclick="togRep(${i})" style="cursor:pointer">${t.symbol||"?"}<span class="pb">${t.points}</span></div>`).join("")}</div>`;
  showInfo("Replace Tiles","<p style='color:var(--muted);font-size:12px'>Tap tiles to select.</p>"+rackHtml,null,null);
  document.getElementById("infoBtns").innerHTML=`
    <button class="btn primary" onclick="confReplace()">Replace</button>
    <button class="btn" onclick="document.getElementById('ovInfo').classList.remove('show')">Cancel</button>`;
}

function togRep(i){
  const el=document.getElementById(`rt${i}`);
  if(G.repSel.includes(i)){G.repSel=G.repSel.filter(x=>x!==i);el.classList.remove("sel");}
  else{G.repSel.push(i);el.classList.add("sel");}
}

function confReplace(){
  if(!G.repSel.length){showToast("Select tiles.","err");return;}
  document.getElementById("ovInfo").classList.remove("show");

  // MULTIPLAYER — send to server
  if(MP.active&&socket){
    const indices=[...G.repSel];
    socket.emit("replace_tiles",{room_id:MP.roomId,player_index:MP.playerIndex,indices});
    G.repSel=new Set();
    return;
  }

  const hand=G.players[G.ci].hand;
  const idxs=[...G.repSel].sort((a,b)=>b-a);
  const removed=idxs.map(i=>hand.splice(i,1)[0]);
  hand.push(...drawTiles(removed.length));
  G.bag.push(...removed);shuffle(G.bag);
  G.hist.push({tn:G.tn,player:G.players[G.ci].name,word:"replaced",score:""});
  advanceTurn();
}

function placeBoundary(){
  if(G.players[G.ci].isAI)return;
  const r=+prompt("Boundary [#] at row (1-15):")-1;
  const c=+prompt("Boundary [#] at col (1-15):")-1;
  if(isNaN(r)||isNaN(c)||r<0||r>14||c<0||c>14){showToast("Invalid.","err");return;}
  if(G.board[r][c]){showToast("Occupied.","err");return;}
  G.board[r][c]={symbol:"#",points:0,type:"boundary"};
  G.placed.push({row:r,col:c,isDiac:false,isBnd:true,tile:{symbol:"#",points:0,type:"boundary"},hi:-1});
  renderAll();showToast(`[#] at R${r+1} C${c+1}`,"ok");
}

function advanceTurn(){
  G.placed=[];G.si=-1;G.tn++;
  let next=(G.ci+1)%G.players.length,att=0;
  while(G.players[next].skipNext&&att<G.players.length){G.players[next].skipNext=false;next=(next+1)%G.players.length;att++;}
  G.ci=next;
  if(checkEnd()){endGame();return;}
  renderAll();
  if(G.players[G.ci].isAI)aiTurn();
}

function checkEnd(){
  if(!G.bag.length&&G.players.some(p=>p.hand.length===0))return true;
  const recent=G.hist.slice(-G.players.length*2);
  if(recent.length>=G.players.length*2&&recent.every(h=>h.word==="pass"))return true;
  return false;
}

function endGame(){
  let fin=G.players.find(p=>p.hand.length===0)||null,lv=0;
  for(const p of G.players){if(p.hand.length){const l=p.hand.reduce((s,t)=>s+t.points,0);p.score-=l;lv+=l;}}
  if(fin)fin.score+=lv;
  const sorted=[...G.players].sort((a,b)=>b.score-a.score);
  showInfo(`🏆 ${sorted[0].name} Wins!`,
    sorted.map((p,i)=>`<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #2a2f36;${i===0?"color:#c9a227;font-weight:bold":""}"><span>${i+1}. ${p.name}</span><span>${p.score}pts</span></div>`).join(""),
    "New Game",()=>location.reload());
}

// ─── BLANK ───────────────────────────────────────────────────
function openBlank(){
  const grid=document.getElementById("blankGrid");
  grid.innerHTML=Object.keys(T).map(s=>`<button onclick="declareBlank('${s}')">${s}</button>`).join("");
  document.getElementById("ovBlank").classList.add("show");
}
function declareBlank(sym){
  document.getElementById("ovBlank").classList.remove("show");
  const tile=G.players[G.ci].hand[G.blankIdx];
  if(tile){tile.symbol=sym;tile.type=T[sym].t;}
  G.si=G.blankIdx;renderRack();renderBoard();
}
function cancelBlank(){document.getElementById("ovBlank").classList.remove("show");G.si=-1;renderRack();}

// ─── HISTORY / INSIGHTS ──────────────────────────────────────
function showHist(){
  showInfo("Game History",G.hist.length?G.hist.map(h=>`
    <div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #2a2f36;font-size:12px">
      <div><span style="color:#c9a227;font-weight:bold">/${h.word}/</span><br><span style="color:#8b9099;font-size:10px">${h.player} · T${h.tn}</span></div>
      <span style="color:#c9a227">${h.score?"+"+h.score+"pts":""}</span></div>`).join(""):`<p>No moves yet.</p>`,"Close",null);
}
function showInsights(){
  const d=JSON.parse(localStorage.getItem("jeremi_ml")||"null");
  if(!d||d.total_turns<3){showInfo("AI Insights","<p style='color:var(--muted)'>Play more turns to generate insights.</p>","Close",null);return;}
  showInfo("🧠 AI Insights",`<div style="font-size:13px;line-height:1.9">
    <div>Turns observed: <b>${d.total_turns}</b></div>
    <div>Avg score/turn: <b>${d.avg_score}</b></div>
    <div>Preferred length: <b>${d.pref_len}</b></div>
    <div>Bonus usage: <b>${Math.round((d.bonus_rate||0)*100)}%</b></div>
  </div>`,"Close",null);
}

// ─── SAVE / LOAD ─────────────────────────────────────────────
function saveGame(){
  try{localStorage.setItem("jeremi_save",JSON.stringify({board:G.board,bag:G.bag,players:G.players,ci:G.ci,tn:G.tn,hist:G.hist,bht:G.bht,level:G.level||1,language:G.language||null}));showToast("Saved ✓","ok");}
  catch(e){showToast("Could not save.","err");}
}
function loadGame(){
  try{
    const raw=localStorage.getItem("jeremi_save");
    if(!raw){showToast("No saved game.","err");return;}
    const s=JSON.parse(raw);
    Object.assign(G,{board:s.board,bag:s.bag,players:s.players,ci:s.ci,tn:s.tn,hist:s.hist,bht:s.bht,level:s.level||1,placed:[],si:-1});
    document.getElementById("ovSetup").classList.remove("show");
    buildUI();renderAll();showToast("Loaded ✓","ok");
    if(G.players[G.ci].isAI)aiTurn();
  }catch(e){showToast("Could not load.","err");}
}

// ─── LEVEL HELP ──────────────────────────────────────────────
const LEVEL_HELP = {
  1: {
    title: "Level 1 — Phonological Processes",
    rules: [
      "Form words using IPA tiles on the board.",
      "Words must follow English syllable structure: no consonant clusters, no coda, no vowel hiatus.",
      "Diacritic tiles (ñ, ʷ, ʲ, ː…) can be placed on a base tile already on the board — but only if the phonological environment is correct.",
      "Invalid words can be challenged by other players. A successful challenge costs the submitter their score and next turn. A failed challenge costs the challenger their next turn.",
      "Use all 9 rack tiles in one turn for a 30-point bonus."
    ]
  },
  2: {
    title: "Level 2 — Discovery Procedure",
    rules: [
      "All Level 1 rules apply.",
      "After each word, the board is scanned for minimal sets — groups of words that differ by exactly one segment. The more words in a set, the higher the bonus: 2 words +10, 3 words +25, 4 words +45, 5+ words +70.",
      "🔍 Claim button: declare a phonemic or allophonic relationship between two sounds on the board. Contrastive phonemes (via minimal pair evidence) earn +30. Allophones in complementary distribution earn +40.",
      "Strategy tip: build words that extend existing minimal sets, and use the Claim button to earn bonus points for phonemic/allophonic analysis."
    ]
  },
  3: {
    title: "Level 3 — Prosodies",
    rules: [
      "All Level 1 rules apply.",
      "Every word played MUST include at least one diacritic tile. Words with no diacritic marker are rejected.",
      "Diacritic tiles score double their face value.",
      "Focus on suprasegmental features: nasalisation (̃), compensatory lengthening (ː), labialisation (ʷ), palatalisation (ʲ)."
    ]
  },
  4: {
    title: "Level 4 — Language-Specific (Yoruba)",
    rules: [
      "Only Yoruba consonants and vowels are in the tile bag. Tiles are in IPA phonetic representation.",
      "Only strictly open syllables are allowed: CV, V, or syllabic nasal. No codas, no consonant clusters.",
      "7 IPA vowels: a  e  ɛ  i  o  ɔ  u — any vowel can appear freely in any syllable.",
      "Tone is built into every vowel tile — á é ɛ́ í ó ɔ́ ú (High) · ā ē ɛ̄ ī ō ɔ̄ ū (Mid) · à è ɛ̀ ì ò ɔ̀ ù (Low). Points reflect Yoruba frequency: à/á/ā=3 · ì/í/ī & ò/ó/ō=4 · è/é/ē=6 · ù/ú/ū=8 · ɛ̀/ɛ́/ɛ̄ & ɔ̀/ɔ́/ɔ̄=11. All 3 tones of a vowel share the same value.",
      "Syllabic nasals assimilate in place: /ɱ/ (labiodental) before /f/ only · /m/ (bilabial) before /b/ only · /n/ (alveolar) before all other consonants. Each needs a toned tile when syllabic (ɱ́/ɱ̄/ɱ̀, ḿ/m̄/m̀, ń/n̄/ǹ). Plain m/n as CV onsets (before a vowel) need no tone.",
      "Nasalisation (̃) is the only diacritic tile in L4 — apply it on top of any toned vowel (e.g. á+̃ → ã́).",
      "Process bonuses: Tonal contrast (>1 tone in word) +15 · Uniform tone +5 · Nasalisation +10 · Elision site V·V +10 · Play all 9 tiles: +30 bingo bonus."
    ]
  }
};

function showLevelHelp(){
  const lvl = G.level || 1;
  const h = LEVEL_HELP[lvl];
  if(!h) return;
  const listItems = h.rules.map(r=>`<li style="margin-bottom:6px">${r}</li>`).join('');
  showInfo(h.title,
    `<ul style="padding-left:18px;margin:0;font-size:12px;line-height:1.6">${listItems}</ul>`,
    "Got it", null);
}

// ─── MODALS / TOAST ──────────────────────────────────────────
function showInfo(title,body,btnLabel,cb){
  document.getElementById("infoTitle").textContent=title;
  document.getElementById("infoBody").innerHTML=body;
  const btns=document.getElementById("infoBtns");
  if(btnLabel){btns.innerHTML=`<button class="btn primary" id="iob">${btnLabel}</button>`;document.getElementById("iob").onclick=()=>{document.getElementById("ovInfo").classList.remove("show");if(cb)cb();};}
  else if(btns.innerHTML==="")btns.innerHTML=`<button class="btn" onclick="document.getElementById('ovInfo').classList.remove('show')">Close</button>`;
  document.getElementById("ovInfo").classList.add("show");
}
let _tt;
function showToast(msg,type){
  const el=document.getElementById("toast");
  el.textContent=msg;el.className=`toast show${type?" "+type:""}`;
  clearTimeout(_tt);_tt=setTimeout(()=>el.className="toast",3000);
}
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=~~(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}

// ─── INIT ────────────────────────────────────────────────────
function init(){
  try{ updateFields(); }catch(e){ console.warn("updateFields error:", e); }
  window.addEventListener("resize",()=>{if(G.board)renderAll();});
}
if(document.readyState==="loading"){
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
