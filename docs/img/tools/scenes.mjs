// The README showcase pictures: one scene per file in docs/img/, run by showcase.mjs with its page helpers.

/**
 * Color Blocks: each piece turned `turns` times, moved `shift` columns (negative: left) and dropped. The shifts walk
 * across the well so the pieces spread out instead of piling up in the middle.
 */
async function playBlocks(h, pieces) {
  for (const [turns, shift] of pieces) {
    for (let i = 0; i < turns; i++) {
      await h.hold('rv_btn_a', 80);
      await h.sleep(120);
    }
    for (let i = 0; i < Math.abs(shift); i++) {
      await h.hold(shift < 0 ? 'rv_btn_left' : 'rv_btn_right', 80);
      await h.sleep(120);
    }
    await h.hold('rv_btn_b', 80);
    await h.sleep(450);
  }
}

/** Opens the C / C++ program window on a sample, compiles and loads it, closes the window */
async function programSample(h, sample) {
  await h.toolsItem('data-rv32i-program-open-menu');
  await h.setValue('[data-rv32i-program="samples"]', sample);
  await h.sleep(500);
  await h.ev(`document.querySelector('[data-rv32i-program="sample-replace"]')?.click()`);
  await h.sleep(800);
  await h.clickSel('[data-rv32i-program="compile"]');
  for (let i = 0; i < 400; i++) {
    const t = await h.ev(`document.querySelector('[data-rv32i-program="notice"]')?.textContent||''`);
    if (/ELF/.test(t)) break;
    if (/error|hata/i.test(t)) throw new Error(`compile: ${t}`);
    await h.sleep(300);
  }
  await h.sleep(600);
  // the offer to switch to the fast timing mode, when it comes
  await h.ev(`document.querySelector('[data-rv32i-program="fast-switch"]')?.click()`);
  await h.sleep(300);
  await h.clickSel('[data-rv32i-program="close"]');
  await h.sleep(500);
}

/** Waits until the screen part `id` shows colour (a running program draws), for at most `ms` */
async function waitColour(h, id, ms = 60000) {
  for (let t = 0; t < ms; t += 500) {
    const n = await h.ev(`(()=>{let n=0;const g=document.querySelector('[data-comp-id="${id}"]');for(const c of g?.querySelectorAll('canvas')??[]){const d=c.getContext('2d')?.getImageData(0,0,c.width,c.height).data;if(!d)continue;for(let i=0;i<d.length;i+=16)if(Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>60)n++}return n})()`);
    if (n > 0) return n;
    await h.sleep(500);
  }
  throw new Error(`waitColour: ${id} stayed dark`);
}

/** The ids of the parts on the sheet in view */
const allParts = (h) => h.ev(`[...document.querySelectorAll('[data-comp-id]')].map(e=>e.dataset.compId)`);

/** The toolbar's Run / Stop button: starts or pauses the simulation */
async function toggleRun(h) {
  await h.clickSel('[data-toolbar-run]');
  await h.sleep(300);
}

/** Runs (on) or pauses the simulation, from the toolbar's Run / Stop button */
async function running(h, on) {
  const now = await h.ev(`document.querySelector('[data-toolbar-run]')?.dataset.toolbarRun === 'running'`);
  if (now !== on) await toggleRun(h);
}

/** The global clock rate from the Simulation menu (one of its listed rates) */
async function menuClock(h, hz) {
  await h.clickSel('[data-desktop-menu="sim"]');
  await h.clickSel(`[data-menu-clock-hz="${hz}"]`);
  await h.sleep(300);
}

/**
 * Selects the part `id` with a real click on the middle of its box (in view). (h.select's synthetic press leaves the
 * canvas dragging the part with the next mouse move)
 */
async function clickPart(h, id) {
  const b = await h.box(id);
  if (!b) throw new Error(`clickPart: no part ${id}`);
  await h.mouse(b.x + b.w / 2, b.y + b.h / 2);
  await h.sleep(300);
}

/** The clock part `id` follows the global clock (its "Rate" box set to Global) */
async function clockToGlobal(h, id) {
  await clickPart(h, id);
  const r = await h.ev(`(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='global'));if(!s)return 'none';Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'global');s.dispatchEvent(new Event('change',{bubbles:true}));return 'ok'})()`);
  if (r !== 'ok') throw new Error(`clockToGlobal: no rate box for ${id}`);
  await h.sleep(400);
  await h.key('Escape');
}

/**
 * A Snake autopilot in the page: every 40 ms it reads the console's 32 x 32 screen (head lime, body green, food red,
 * walls gray), picks the safe direction that brings the head nearer the food and presses that arrow button (its
 * body's own mouse handlers); after GAME OVER (the head stands still) it presses A. Stopped by window.__snakeStop()
 */
async function snakeAutopilot(h) {
  await h.ev(`(()=>{
    const scr=document.querySelector('[data-comp-id="rv_video"] canvas');
    const btn=(id,type)=>document.querySelector('[data-comp-id="'+id+'"] g.cursor-pointer')?.dispatchEvent(new MouseEvent(type,{bubbles:true,button:0,buttons:type==='mousedown'?1:0}));
    const press=(id)=>{btn(id,'mousedown');setTimeout(()=>btn(id,'mouseup'),90)};
    const dirs={rv_btn_left:[-1,0],rv_btn_right:[1,0],rv_btn_up:[0,-1],rv_btn_down:[0,1]};
    let last=null,still=0,dir=[1,0],busy=false;
    const t=setInterval(()=>{
      if(busy)return;
      const d=scr.getContext('2d').getImageData(0,0,32,32).data;
      const at=(x,y)=>{if(x<0||y<0||x>31||y>31)return 'wall';const i=(y*32+x)*4;const r=d[i],g=d[i+1],b=d[i+2];return r===255&&g===0?'food':r===0&&g===255?'head':r===0&&g===128?'body':r===128?'wall':'free'};
      let head=null,food=null;
      for(let y=0;y<32;y++)for(let x=0;x<32;x++){const c=at(x,y);if(c==='head')head=[x,y];else if(c==='food')food=[x,y]}
      if(!head)return;
      if(last&&last[0]===head[0]&&last[1]===head[1]){if(++still>40){still=0;busy=true;btn('rv_btn_a','mousedown');setTimeout(()=>{btn('rv_btn_a','mouseup');busy=false;dir=[1,0]},300)}return}
      last=head;still=0;
      // the way the head goes: away from the body cell beside it (the screen can skip steps between two looks)
      for(const [dx,dy] of Object.values(dirs))if(at(head[0]+dx,head[1]+dy)==='body'){dir=[-dx,-dy];break}
      const free=(x,y)=>{const c=at(x,y);return c==='free'||c==='food'};
      const room=(x,y)=>{let n=0;for(const [dx,dy] of Object.values(dirs))if(free(x+dx,y+dy))n++;return n};
      // (the screen shows the game a step late: the head is taken one step on, where a press takes effect)
      const ahead=free(head[0]+dir[0],head[1]+dir[1])&&!(food&&food[0]===head[0]+dir[0]&&food[1]===head[1]+dir[1]);
      const hx=ahead?head[0]+dir[0]:head[0],hy=ahead?head[1]+dir[1]:head[1];
      let best=null,score=-1e9;
      for(const [id,[dx,dy]] of Object.entries(dirs)){
        if(dx===-dir[0]&&dy===-dir[1])continue;
        const nx=hx+dx,ny=hy+dy;if(!free(nx,ny))continue;
        // nearer the food; keeping the way breaks ties (no zigzag); a cell free beyond it keeps off walls and tail
        const s=(food?-(Math.abs(food[0]-nx)+Math.abs(food[1]-ny)):0)+room(nx,ny)*0.5+(dx===dir[0]&&dy===dir[1]?0.4:0)+(free(nx+dx,ny+dy)?0:-3);
        if(s>score){score=s;best=id}
      }
      if(best&&(dirs[best][0]!==dir[0]||dirs[best][1]!==dir[1]))press(best);
    },40);
    window.__snakeStop=()=>clearInterval(t);
    return 1})()`);
}

/**
 * Page code shared by the tile-screen autopilots: `scr` the tile and sprite chip's 256 x 240 canvas, `btn` a button's
 * own mouse handler, `is(d, i, rgb)` whether pixel i of the image data has the chip's 12-bit colour rgb
 */
const TILE_PILOT = `
  const scr=document.querySelector('[data-comp-id="rv_tilesprite"] canvas');
  const btn=(id,type)=>document.querySelector('[data-comp-id="'+id+'"] g.cursor-pointer')?.dispatchEvent(new MouseEvent(type,{bubbles:true,button:0,buttons:type==='mousedown'?1:0}));
  const press=(id)=>{btn(id,'mousedown');setTimeout(()=>btn(id,'mouseup'),90)};
  const is=(d,i,rgb)=>Math.abs(d[i]-((rgb>>8)&15)*17)<20&&Math.abs(d[i+1]-((rgb>>4)&15)*17)<20&&Math.abs(d[i+2]-(rgb&15)*17)<20;`;

/**
 * A Color Snake autopilot in the page (src/rv32iProgram/samples/colorSnake.ts): every 30 ms it reads the 15 x 11
 * cells of 16 x 16 pixels from the chip's screen (the snake's face and outline colours, the apple's red, the head's
 * white eyes). When the head glides into a new cell it presses the turn for the step out of it (the game queues it):
 * the free way nearest the apple that leaves room for the snake. After GAME OVER (the head still) it presses A.
 * Stopped by window.__pilotStop()
 */
async function colorSnakeAutopilot(h) {
  await h.ev(`(()=>{${TILE_PILOT}
    const W=15,H=11,D=[[1,0,'rv_btn_right'],[0,1,'rv_btn_down'],[-1,0,'rv_btn_left'],[0,-1,'rv_btn_up']];
    let head=null,prev=null,dir=0,still=0;
    const t=setInterval(()=>{
      const d=scr.getContext('2d').getImageData(0,0,256,240).data;
      const snake=new Set();let apple=null,best=null,eyes=0;
      for(let r=0;r<H;r++)for(let c=0;c<W;c++){
        let face=0,red=0,white=0;
        for(let y=0;y<16;y++)for(let x=0;x<16;x++){const i=((32+16*r+y)*256+8+16*c+x)*4;if(is(d,i,0x9D3)||is(d,i,0x251)||is(d,i,0x999)||is(d,i,0x444))face++;else if(is(d,i,0xE22))red++;else if(is(d,i,0xFFF))white++}
        if(red>=20)apple=[c,r];
        if(face>=20)snake.add(r*W+c);
        if(face>=10&&white>=3&&white>eyes){eyes=white;best=[c,r]}
      }
      if(!best)return;
      // (the eyes can sit across two cells while the head glides: a look back at the cell it left is not a move)
      const same=(a,b)=>a&&a[0]===b[0]&&a[1]===b[1];
      if(same(head,best)||same(prev,best)){if(++still>100){still=0;head=prev=null;dir=0;press('rv_btn_a')}return}
      still=0;
      if(head){const k=D.findIndex(([dx,dy])=>dx===best[0]-head[0]&&dy===best[1]-head[1]);if(k<0){head=best;prev=null;return}dir=k}
      prev=head;head=best;snake.add(head[1]*W+head[0]);
      const free=(c,r)=>c>=0&&r>=0&&c<W&&r<H&&!snake.has(r*W+c);
      // the free cells reachable from (c, r): a way into a pocket smaller than the snake is left out
      const room=(c,r)=>{const seen=new Set([r*W+c]),todo=[[c,r]];while(todo.length&&seen.size<=snake.size+4){const [x,y]=todo.pop();for(const [dx,dy] of D)if(free(x+dx,y+dy)&&!seen.has((y+dy)*W+x+dx)){seen.add((y+dy)*W+x+dx);todo.push([x+dx,y+dy])}}return seen.size};
      let pick=-1,score=-1e9;
      D.forEach(([dx,dy],k)=>{
        if(k===(dir+2)%4)return;
        const c=head[0]+dx,r=head[1]+dy;if(!free(c,r))return;
        const s=(apple?-(Math.abs(apple[0]-c)+Math.abs(apple[1]-r)):0)+(room(c,r)>snake.size?0:-100)+(k===dir?0.5:0);
        if(s>score){score=s;pick=k}
      });
      if(pick>=0&&pick!==dir)press(D[pick][2]);
    },30);
    window.__pilotStop=()=>clearInterval(t);
    return 1})()`);
}

/**
 * A Color Bricks autopilot in the page (src/rv32iProgram/samples/colorBricks.ts): every 25 ms it finds the ball (its
 * light grey) and the paddle (its aqua in pixel rows 208-215) on the chip's screen. As soon as the ball heads down it
 * works out where the ball will reach the paddle's row (a straight line fitted to its track since its last turn,
 * reflected off the side walls) and holds LEFT or RIGHT, one steady move, until the paddle's middle is there, a little
 * off it (an offset picked once a descent, so the ball goes different ways). Hysteresis keeps it from turning back or
 * twitching: the aim is set once the ball has come down 12 pixels and changes only when the forecast moves 6 pixels, a
 * move starts only 10 pixels off the aim and ends a paddle step (4 pixels) before it, for the frame the button takes to
 * let go; while the ball rises the paddle waits. A pulses now and then: it serves a ball that sits on the paddle.
 * Stopped by window.__pilotStop(); the paddle's middle each look is in window.__pilotLog
 */
async function colorBricksAutopilot(h) {
  await h.ev(`(()=>{${TILE_PILOT}
    // (the ball's centre: the field is x 8-248 and the ball 6 pixels wide; it meets the paddle with its centre at y 205)
    const L=11,R=245,LAND=205,START=10,STOP=4,AIM_MOVE=6;
    let held=null,n=0,hist=[],down=false,aim=6,target=null,seed=7;
    const rnd=()=>(seed=(seed*1103515245+12345)&0x7fffffff)/0x7fffffff;
    const log=window.__pilotLog=[];
    const hold=(id)=>{if(held===id)return;if(held)btn(held,'mouseup');held=id;if(id)btn(id,'mousedown')};
    const reflect=(x)=>{const w=R-L;let u=(x-L)%(2*w);if(u<0)u+=2*w;return L+(u>w?2*w-u:u)};
    const t=setInterval(()=>{
      const d=scr.getContext('2d').getImageData(0,0,256,240).data;
      let bx=0,by=0,bn=0,p0=256,p1=-1;
      for(let y=24;y<216;y++)for(let x=8;x<248;x++){
        const i=(y*256+x)*4;
        if(y<208&&is(d,i,0xCCD)){bx+=x;by+=y;bn++}
        else if(y>=208&&(is(d,i,0x7EE)||is(d,i,0x2BB)||is(d,i,0x177))){if(x<p0)p0=x;if(x>p1)p1=x}
      }
      if(++n%60===0)press('rv_btn_a');
      if(!bn||p1<0){hold(null);hist=[];down=false;target=null;return}
      bx/=bn;by/=bn;
      const mid=(p0+p1)/2;
      log.push([Math.round(performance.now()),mid,held==='rv_btn_left'?-1:held==='rv_btn_right'?1:0]);
      // the ball's track since its last turn (a wall, a brick, the paddle): a step against the track's way starts it
      // afresh. The ball moves on a straight line between turns, so the longer the track, the surer the forecast
      const last=hist[hist.length-1];
      if(!last||last.x!==bx||last.y!==by){
        if(last){const f=hist[0];const against=(a,b)=>Math.abs(a)>=1&&Math.abs(b)>=1&&Math.sign(a)!==Math.sign(b);if(against(by-last.y,last.y-f.y)||against(bx-last.x,last.x-f.x))hist=[last]}
        hist.push({x:bx,y:by});
        if(hist.length>80)hist.shift();
      }
      const dy=hist.length?hist[hist.length-1].y-hist[0].y:0;
      if(hist.length>=6&&dy>=12&&by<LAND){
        // heading down (12 pixels of track first, for a sure first forecast): a new offset once a descent, then the aim
        // follows the forecast, x = a + b y fitted
        if(!down){down=true;aim=(rnd()<0.5?-1:1)*(4+rnd()*8);target=null}
        let sy=0,sx=0,syy=0,sxy=0;const m=hist.length;
        for(const q of hist){sy+=q.y;sx+=q.x;syy+=q.y*q.y;sxy+=q.x*q.y}
        const b=(m*sxy-sx*sy)/(m*syy-sy*sy),a=(sx-b*sy)/m;
        const want=Math.max(8+16,Math.min(248-16,reflect(a+b*LAND)+aim));
        if(target===null||Math.abs(want-target)>AIM_MOVE)target=want;
      }else if(dy<=-4)down=false;
      if(target===null){hold(null);return}
      const off=target-mid;
      if(held==='rv_btn_right'?off<=STOP:held==='rv_btn_left'?off>=-STOP:false)hold(null);
      else if(!held&&Math.abs(off)>START)hold(off>0?'rv_btn_right':'rv_btn_left');
    },25);
    window.__pilotStop=()=>{clearInterval(t);hold(null)};
    return 1})()`);
}

/** The RV32IM's own assembler (its attribute row): assembles the program the project holds and loads it */
async function mandelbrotLoad(h) {
  await clickPart(h, 'soc_cpu');
  await h.clickSel('[data-rv32im="asm"]');
  await h.sleep(800);
  await h.clickSel('[data-rv32im="assemble"]');
  await h.sleep(1500);
}

export const SCENES = [
  {
    // the LDS logo drawn by a counter and a ROM (docs/img/circuits/1-logo-cizen-devre.json): the clock walks a 16-bit
    // counter over a 64K x 12 ROM that holds the picture and the RGB video screen (320 x 80) paints each address's
    // pixel. The saved 100 kHz sweeps the 64K addresses in under a second: the clock is set to 10 kHz so the drawing
    // can be followed, recorded in real time from a Reset
    name: 'showcase-logo',
    async run(h) {
      await h.openFile('1-logo-cizen-devre.json', { mode: 'video' });
      const ids = await allParts(h);
      await h.frame(ids, 0.9);
      await menuClock(h, 10000);
      await h.hideOverlays();
      await h.hideSelectionUi();
      // a Reset clears the screen and the counter, then the simulation is paused on it
      await running(h, true);
      await h.hold('logo_rst', 120);
      await running(h, false);
      await h.hold('logo_rst', 120);
      await h.deselect();
      const clip = await h.clipOf(ids, { left: 0.04, right: 0.04, top: 0.04, bottom: 0.02 });
      await h.record('showcase-logo', clip, { seconds: 7.5, fps: 12, during: async (hh) => { await hh.sleep(600); await running(hh, true); } });
    },
  },
  {
    // the Mandelbrot set of an RV32IM program (docs/img/circuits/2-rv32im-mandelbrot.json): the RV32IM processor,
    // the SoC bus, 512 kB of SoC memory and a 320 x 240 VGA frame buffer. The file holds the program in the
    // processor's assembler (not the memory): it is assembled and loaded, then the picture is drawn, recorded as a
    // time-lapse. (The bus and the memory are moved for the picture: in the file the memory sits under the bus and the
    // bus over the processor's lower edge, which has grown since the file was saved)
    name: 'showcase-mandelbrot',
    async run(h) {
      await h.openFile('2-rv32im-mandelbrot.json', {
        mode: 'video',
        edit: (p) => {
          for (const sh of p.sheets) for (const c of sh.components) {
            if (c.id === 'soc_mem') Object.assign(c, { x: 760, y: 360 });
            if (c.id === 'soc_bus') Object.assign(c, { y: 700 });
          }
        },
      });
      await mandelbrotLoad(h);
      await h.ev(`[...document.querySelectorAll('button[aria-label]')].filter((b)=>b.offsetParent&&/^(close|kapat)$/i.test(b.getAttribute('aria-label'))).at(-1)?.click()`);
      await h.sleep(500);
      await h.key('Escape');
      const ids = await allParts(h);
      await h.frame(ids, 0.92);
      await h.hideOverlays();
      await h.hideSelectionUi();
      const clip = await h.clipOf(ids, 20);
      const every = 2;
      await h.timelapse('showcase-mandelbrot', clip, {
        every,
        fps: 10,
        // (the trace and the registers change in every frame: a narrower GIF of fewer colours stays under 4 MB)
        width: 880,
        colors: 96,
        maxSeconds: 1500,
        // the processor stops on the program's ebreak once the last row is drawn
        until: `!(document.querySelector('[data-comp-id="soc_cpu"]')?.textContent ?? '').replace(/\\s+/g, '').includes(${JSON.stringify((h.T('rv32im', 'body.simState') + h.T('rv32im', 'run.running')).replace(/\s+/g, ''))})`,
        start: async (hh) => {
          await clickPart(hh, 'soc_cpu');
          await hh.clickSel('[data-rv32im="toggle"]');
          await hh.key('Escape');
        },
      });
    },
  },
  {
    // the TTL digital clock (docs/img/circuits/3-ttl-dijital-saat.json): six 74192 decade counters, six 7447 decoders,
    // a 7408 and six seven-segment displays, HH:MM:SS at 1 Hz from 00:00:00. Its clock follows the global one, run
    // at 1 kHz for a few seconds so the minutes and hours show something, then at 1 Hz on camera
    name: 'showcase-ttl-clock',
    async run(h) {
      await h.openFile('3-ttl-dijital-saat.json', { mode: 'video' });
      const ids = await allParts(h);
      await h.frame(ids, 0.95);
      await h.hideOverlays();
      await h.hideSelectionUi();
      const clip = await h.clipOf(ids, 20);
      await clockToGlobal(h, 'tc_clk');
      // (the file's Timed mode cannot keep up with 1 kHz: the Fast one can)
      await h.clickSel('[data-desktop-menu="sim"]');
      await h.clickSel('[data-sim-timing="fast"]');
      await menuClock(h, 1000);
      await running(h, true);
      await h.sleep(6000);
      await menuClock(h, 1);
      await h.sleep(800);
      await h.record('showcase-ttl-clock', clip, { seconds: 8, fps: 10 });
    },
  },
  {
    // the FSM designer on the 3-phase traffic light preset, its D flip-flop and output equations solved; the circuit
    // it draws (docs/img/circuits/4-fsm-trafik-isigi.json) lies behind it
    name: 'showcase-fsm',
    async run(h) {
      await h.openFile('4-fsm-trafik-isigi.json');
      await h.click(h.T('canvas', 'toolbar.fsm'));
      await h.sleep(600);
      await h.click(h.T('utils', 'fsm.traffic.name'));
      // (the "preset loaded" toast goes away first)
      await h.sleep(4500);
      await h.shot('showcase-fsm');
    },
  },
  {
    // the FPGA board map: the TTL digital clock mapped on the six seven-segment displays of a DE10-Lite
    // (docs/img/circuits/5-fpga-ttl-saat-de10-lite.json holds the mapping), "Hours tens" opened
    name: 'showcase-fpga',
    async run(h) {
      await h.openFile('5-fpga-ttl-saat-de10-lite.json');
      await h.toolsItem('data-fpga-open-menu');
      await h.wait(`!!document.querySelector('[data-fpga-dialog]')`, 10000);
      await h.sleep(1500);
      await h.shot('showcase-fpga');
    },
  },
  {
    // the tile and sprite graphics processor's Seaside example: no processor, a step counter and a frame counter
    // address a 4096-word ROM of 16 bus writes a frame; about 30 frames a second at its 1000 Hz
    name: 'showcase-seaside',
    async run(h) {
      await h.open('tilesprite_seaside_demo', { mode: 'video' });
      await h.frame(['ts_chip', 'ts_rom'], 0.9);
      await h.hideOverlays();
      await h.hideSelectionUi();
      await waitColour(h, 'ts_chip');
      await h.sleep(1500);
      const clip = await h.clipOf(['ts_chip', 'ts_rom'], 20);
      // (the whole picture scrolls each frame: fewer frames, colours and pixels keep the GIF under 4 MB)
      await h.record('showcase-seaside', clip, { seconds: 7, fps: 10, width: 840, colors: 96 });
    },
  },
  {
    // Snake on the RV32I Game Console at gate level (every unit chip of the processor gates and D flip-flops), the
    // compiled gate island on; an autopilot (snakeAutopilot) steers the snake to the food with the arrow buttons
    name: 'showcase-snake-gates',
    async run(h) {
      await h.open('rv32i_gate_game', { mode: 'video', island: true });
      // the console's clock follows the global 1 kHz: four steps a second, the pace the game is written for
      await h.frame(['rv_clk'], 0.1);
      await clockToGlobal(h, 'rv_clk');
      await menuClock(h, 1000);
      await snakeAutopilot(h);
      await h.frame(['rv_video'], 0.62);
      await h.hideOverlays();
      await h.hideSelectionUi();
      await waitColour(h, 'rv_video');
      // (a few seconds of play first: the snake has grown a little when the recording starts)
      await h.sleep(8000);
      const clip = await h.clipOf(['rv_video'], { left: 0.62, right: 0.06, top: 0.06, bottom: 0.1 });
      await h.record('showcase-snake-gates', clip, { seconds: 10, fps: 10 });
      await h.ev('window.__snakeStop?.()');
    },
  },
  {
    name: 'showcase-color-blocks',
    async run(h) {
      await h.open('rv32i_color_blocks', { mode: 'video' });
      // the tile and sprite screen, with the expansion-bus tunnels and the chip-select logic on its left
      await h.frame(['rv_tilesprite'], 0.66);
      await h.hideSelectionUi();
      await h.sleep(1500);
      await h.hold('rv_btn_a', 150);
      await h.sleep(800);
      await playBlocks(h, [[0, -4], [1, 3], [0, 0], [2, -2], [1, 4]]);
      const clip = await h.clipOf(['rv_tilesprite'], { left: 0.62, right: 0.05, top: 0.07, bottom: 0.1 });
      await h.record('showcase-color-blocks', clip, {
        seconds: 8,
        fps: 12,
        during: (hh) => playBlocks(hh, [[1, -3], [0, 2], [1, 0], [0, -1], [2, 4], [1, -4], [0, 1], [1, 3], [0, -2], [1, 0]]),
      });
    },
  },
  {
    // Color Snake, straight from its preset's ROM: A starts a game, an autopilot (colorSnakeAutopilot) steers the
    // snake to the apples
    name: 'showcase-color-snake',
    async run(h) {
      await h.open('rv32i_color_snake', { mode: 'video' });
      await h.frame(['rv_tilesprite'], 0.66);
      await h.hideSelectionUi();
      await waitColour(h, 'rv_tilesprite');
      await h.sleep(1500);
      await h.hold('rv_btn_a', 150);
      await colorSnakeAutopilot(h);
      // (a few apples first: the snake has grown a little when the recording starts)
      await h.sleep(7000);
      const clip = await h.clipOf(['rv_tilesprite'], { left: 0.62, right: 0.05, top: 0.07, bottom: 0.1 });
      await h.record('showcase-color-snake', clip, { seconds: 10, fps: 12 });
      await h.ev('window.__pilotStop?.()');
    },
  },
  {
    // Color Bricks, straight from its preset's ROM: A starts a game and serves, an autopilot (colorBricksAutopilot)
    // keeps the paddle under the ball
    name: 'showcase-color-bricks',
    async run(h) {
      await h.open('rv32i_color_bricks', { mode: 'video' });
      await h.frame(['rv_tilesprite'], 0.66);
      await h.hideSelectionUi();
      await waitColour(h, 'rv_tilesprite');
      await h.sleep(1500);
      await h.hold('rv_btn_a', 150);
      await colorBricksAutopilot(h);
      await h.sleep(4000);
      const clip = await h.clipOf(['rv_tilesprite'], { left: 0.62, right: 0.05, top: 0.07, bottom: 0.1 });
      await h.record('showcase-color-bricks', clip, { seconds: 10, fps: 12 });
      await h.ev('window.__pilotStop?.()');
    },
  },
  {
    // the 2D GPU of gates: the preset's ROM holds the 2D GPU sample, which starts at once
    name: 'showcase-gpu2d',
    async run(h) {
      await h.open('rv32i_gate_gpu2d', { mode: 'video', island: true });
      await h.frame(['rv_video'], 0.6);
      await waitColour(h, 'rv_video');
      await h.sleep(2000);
      const clip = await h.clipOf(['rv_video'], { left: 0.5, right: 0.42, top: 0.06, bottom: 0.1 });
      await h.record('showcase-gpu2d', clip, { seconds: 8, fps: 12 });
    },
  },
  {
    name: 'showcase-gate-cube',
    async run(h) {
      await h.open('rv32i_gate_gpu2d', { mode: 'video', island: true });
      await programSample(h, 'gateCube');
      // the console's clock follows the toolbar's 1 MHz: the gates run as fast as the island can
      await h.globalClock(1000000);
      await h.clockGlobal('rv_clk');
      await h.frame(['rv_video'], 0.6);
      await waitColour(h, 'rv_video');
      await h.sleep(3000);
      const clip = await h.clipOf(['rv_video'], { left: 0.5, right: 0.42, top: 0.06, bottom: 0.1 });
      await h.record('showcase-gate-cube', clip, { seconds: 8, fps: 12 });
    },
  },
  {
    // the behavioural 3D graphics chip, driven by a ROM sequencer: no processor at all
    name: 'showcase-shapes3d',
    async run(h) {
      await h.open('graphics3d_shapes_demo', { mode: 'video' });
      await h.frame(['g3d_cnt', 'g3d_rom', 'g3d_chip'], 0.8);
      await waitColour(h, 'g3d_chip');
      await h.sleep(1500);
      const clip = await h.clipOf(['g3d_cnt', 'g3d_rom', 'g3d_chip'], 30);
      await h.record('showcase-shapes3d', clip, { seconds: 6, fps: 15 });
    },
  },
  {
    name: 'showcase-landscape',
    async run(h) {
      await h.open('rv32i_tilesprite', { mode: 'video' });
      await programSample(h, 'tileSprite');
      await h.frame(['rv_tilesprite'], 0.66);
      await h.hideSelectionUi();
      await waitColour(h, 'rv_tilesprite');
      await h.sleep(2000);
      const clip = await h.clipOf(['rv_tilesprite'], { left: 0.62, right: 0.05, top: 0.07, bottom: 0.1 });
      await h.record('showcase-landscape', clip, {
        seconds: 8,
        fps: 12,
        // the plane climbs and dives with UP and DOWN
        during: async (hh) => {
          for (const [b, ms] of [['rv_btn_up', 900], ['rv_btn_down', 1400], ['rv_btn_up', 700], ['rv_btn_down', 600]]) {
            await hh.hold(b, ms);
            await hh.sleep(700);
          }
        },
      });
    },
  },
  {
    // the bouncing ball: the All Chips sample, one program driving the three expansion-bus chips; the tile and sprite
    // chip bounces a ball sprite over a checked floor, the VGA text screen counts the chip's frames, the Terminal
    // shows the UART's greeting
    name: 'showcase-ball',
    async run(h) {
      await h.open('rv32i_all_chips', { mode: 'video' });
      await programSample(h, 'allChips');
      const ids = ['rv_tilesprite'];
      await h.frame(ids, 0.95);
      await h.hideSelectionUi();
      await waitColour(h, 'rv_tilesprite');
      await h.sleep(1000);
      await h.record('showcase-ball', await h.clipOf(ids, { left: 0.1, right: 0.1, top: 0.05, bottom: 0.1 }), { seconds: 8, fps: 12 });
    },
  },
  {
    // Bricks, the C++ sample (classes, virtual functions, a template, lambdas) on the RV32I Game Console: the ball
    // served with A, the paddle moved with LEFT / RIGHT
    name: 'showcase-bricks',
    async run(h) {
      await h.open('rv32i_game', { mode: 'video' });
      await programSample(h, 'bricks');
      await h.frame(['rv_video'], 0.62);
      await h.hideSelectionUi();
      await waitColour(h, 'rv_video');
      await h.sleep(1000);
      await h.hold('rv_btn_a', 150);
      const clip = await h.clipOf(['rv_video'], { left: 0.62, right: 0.3, top: 0.06, bottom: 0.1 });
      await h.record('showcase-bricks', clip, {
        seconds: 8,
        fps: 12,
        during: async (hh) => {
          for (const [b, ms] of [['rv_btn_left', 500], ['rv_btn_right', 900], ['rv_btn_left', 700], ['rv_btn_right', 400], ['rv_btn_left', 600]]) {
            await hh.hold(b, ms);
            await hh.sleep(500);
            await hh.hold('rv_btn_a', 100);
          }
        },
      });
    },
  },
  {
    // the own-ISA OS: the preemptive multitasking kernel sample (C + assembly) built for LDS-16 and loaded into the
    // LDS-16 processor circuit; task A counts on OUT's low byte, task B blinks its high byte (AA / 55), task C writes
    // its lines on the TTY, and the timer interrupt switches between them
    name: 'showcase-own-isa-os',
    async run(h) {
      await h.open('own_isa_cpu', { mode: 'video' });
      await h.toolsItem('data-own-isa-open-menu');
      await h.wait(`!!document.querySelector('[data-own-isa="dialog"]')`, 10000);
      await h.setValue('[data-own-isa="samples"]', 'preemptKernel');
      await h.sleep(600);
      await h.ev(`document.querySelector('[data-own-isa="sample-replace"]')?.click()`);
      await h.sleep(600);
      await h.clickSel('[data-own-isa="load"]');
      await h.sleep(1500);
      await h.clickSel('[data-own-isa="close"]');
      await h.frame(['o16_tty', 'o16_hex3', 'o16_hex0'], 0.9);
      const clip = await h.clipOf(['o16_tty', 'o16_hex3', 'o16_hex0'], { left: 0.75, right: 0.05, top: 0.02, bottom: 0.02 });
      // fast timing, 10 kHz (slow enough to watch the TTY fill)
      await h.clickSel('[data-desktop-menu="sim"]');
      await h.clickSel('[data-sim-timing="fast"]');
      await h.clickSel('[data-desktop-menu="sim"]');
      await h.clickSel('[data-menu-clock-hz="10000"]');
      await h.sleep(300);
      await h.hideSelectionUi();
      // RESET starts the kernel again as the recording starts, so the TTY fills on camera
      await h.record('showcase-own-isa-os', clip, { seconds: 9, fps: 10, during: (hh) => hh.hold('o16_reset', 120) });
    },
  },
  {
    // the real Linux 6.18 + BusyBox (RV32IMA, Sv32) booting on the OS machine part to a shell; needs the images of
    // scripts/linux in build/linux (docs/design/linux-boot.md)
    name: 'showcase-linux',
    needs: ['build/linux/Image', 'build/linux/rootfs.cpio.gz'],
    async run(h, { ROOT }) {
      await h.open('os_machine_gpio', { mode: 'video' });
      // the example's machine is profile T (bare programs): Linux needs profile V, from the attribute panel
      await h.select('osg_os');
      const r0 = await h.ev(`(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].map(o=>o.value).join()==='T,V');if(!s)return 'none';Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'V');s.dispatchEvent(new Event('change',{bubbles:true}));return 'ok'})()`);
      if (r0 !== 'ok') throw new Error('no profile box');
      await h.sleep(600);
      await h.clickSel('[data-os-machine="open"]');
      await h.wait(`!!document.querySelector('[data-os-machine-window]')`, 5000);
      const W = '[data-os-machine-window]';
      await h.setValue(`${W} [data-os-machine="mode"]`, 'linux');
      await h.wait(`!!document.querySelector('${W} [data-os-machine="kernel"]')`, 5000);
      const file = async (sel, path) => {
        const doc = await h.send('DOM.getDocument', { depth: 1 });
        const n = await h.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: `${W} [data-os-machine="${sel}"]` });
        await h.send('DOM.setFileInputFiles', { nodeId: n.result.nodeId, files: [path] });
      };
      await file('initrd-input', `${ROOT}build/linux/rootfs.cpio.gz`);
      await h.wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent?.includes('rootfs')`, 5000);
      await file('kernel-input', `${ROOT}build/linux/Image`);
      await h.wait(`/^Image/.test(document.querySelector('${W} [data-os-machine="notice"]')?.textContent ?? '')`, 10000);
      await h.sleep(500);
      const r = await h.ev(`(()=>{const b=document.querySelector('${W}').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
      const clip = { x: Math.max(0, Math.round(r.x - 10)), y: Math.max(0, Math.round(r.y - 10)), width: Math.round(r.w + 20), height: Math.round(r.h + 20) };
      const screen = `document.querySelector('${W} [data-os-machine="screen"]')?.textContent ?? ''`;
      const type = async (hh, text) => {
        await hh.ev(`document.querySelector('${W} [data-os-machine="input"]').focus()`);
        await hh.send('Input.insertText', { text });
        await hh.ev(`document.querySelector('${W} [data-os-machine="input"]').form.requestSubmit()`);
      };
      await h.record('showcase-linux', clip, {
        // (played at twice the speed)
        seconds: 26,
        fps: 10,
        speed: 2,
        during: async (hh) => {
          await hh.ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
          await hh.wait(`(()=>{const s=${screen};return s.includes('LDS Linux') && /# ?$/.test(s.trimEnd())})()`, 20000);
          await hh.sleep(400);
          await type(hh, 'uname -a');
          await hh.sleep(1200);
          await type(hh, 'cat /proc/cpuinfo | head -6');
          await hh.sleep(1200);
          await type(hh, 'echo $((6*7))');
        },
      });
    },
  },
  {
    // Doom (doomgeneric + Freedoom) on the OS machine, profile V: the preset "OS machine: Doom" fetches doom.elf and
    // freedoom1.wad from npm run bundle:doom's build/doom-dist, starts by itself and opens the machine's window with
    // the Display panel on; the GIF is the display canvas alone (no UI text: the same picture in both languages)
    // during the attract demo, about 13 frames a second in the app
    name: 'showcase-doom',
    needs: ['build/doom-dist/doom.elf', 'build/doom-dist/freedoom1.wad'],
    async run(h) {
      await h.open('os_machine_doom', { mode: 'video' });
      const DC = `document.querySelector('[data-os-machine-window="doom_os"] [data-os-machine="display-canvas"]')`;
      await h.wait(`!!${DC}`, 30000);
      // the title screen, then the first demo: wait until the demo has played a while
      await h.wait(`Number(${DC}?.dataset.presents ?? 0) > 320`, 120000);
      const r = await h.ev(`(()=>{const b=${DC}.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
      const clip = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) };
      await h.record('showcase-doom', clip, { seconds: 8, fps: 12, width: 640 });
    },
  },
  {
    // the Doom machine's window: the Data file row (the WAD in the RAM; another IWAD can be loaded there) and the
    // Display panel, light theme. The preset starts Doom by itself: once it runs, Reset stops the machine at its entry,
    // and the GIF shows Start pressed (the WAD put into the RAM again), a second of the title screen and the first
    // demo on the display (the boot's black display and most of the still title screen are cut)
    name: 'showcase-doom-window',
    needs: ['build/doom-dist/doom.elf', 'build/doom-dist/freedoom1.wad'],
    async run(h) {
      await h.open('os_machine_doom', { mode: 'video' });
      const DW = `document.querySelector('[data-os-machine-window="doom_os"]')`;
      const DC = `${DW}?.querySelector('[data-os-machine="display-canvas"]')`;
      const box = async (sel = DW) => h.ev(`(()=>{const b=${sel}.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
      await h.wait(`!!${DC}`, 30000);
      // the window opens at the right edge, partly outside the page: dragged by its title bar until it fits
      let r = await box();
      const dx = Math.min(0, (await h.ev('innerWidth')) - 20 - (r.x + r.w));
      if (dx < 0) {
        const mouse = (type, x) => h.send('Input.dispatchMouseEvent', { type, x, y: r.y + 30, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
        await mouse('mousePressed', r.x + 60);
        for (let k = 1; k <= 8; k++) await mouse('mouseMoved', r.x + 60 + (dx * k) / 8);
        await mouse('mouseReleased', r.x + 60 + dx);
        await h.sleep(400);
        r = await box();
      }
      // Doom has drawn a few frames: Reset, the machine waits at its entry with the WAD as its data file
      await h.wait(`Number(${DC}?.dataset.presents ?? 0) > 20`, 120000);
      await h.clickSel('[data-os-machine="reset"]');
      await h.sleep(1500);
      const start = await box(`${DW}.querySelector('[data-os-machine="toggle"]')`);
      const sx = start.x + start.w / 2, sy = start.y + start.h / 2;
      await h.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + r.w / 2, y: r.y + r.h + 5 });
      const clip = { x: Math.max(0, Math.round(r.x - 10)), y: Math.max(0, Math.round(r.y - 10)), width: Math.round(r.w + 20), height: Math.round(r.h + 20) };
      // a 16 x 10 grey thumbnail of the display, to time the parts of the clip from what it shows
      const thumb = async (hh) => hh.ev(`(()=>{const c=${DC};if(!c)return null;const t=document.createElement('canvas');t.width=16;t.height=10;const x=t.getContext('2d');x.drawImage(c,0,0,16,10);const d=x.getImageData(0,0,16,10).data;const g=[];for(let i=0;i<d.length;i+=4)g.push((d[i]+d[i+1]+d[i+2])/3);return g})()`);
      const mean = (g) => g.reduce((a, v) => a + v, 0) / g.length;
      const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
      // the clip skips Doom's boot (a black display) and most of the still title screen: the press, a second of the
      // title screen, then the first demo
      const marks = {};
      await h.record('showcase-doom-window', clip, {
        seconds: 30,
        fps: 10,
        colors: 128,
        during: async (hh) => {
          const t0 = Date.now();
          const now = () => (Date.now() - t0) / 1000;
          await hh.sleep(800);
          // the pointer onto Start (its hover colour), then a press
          await hh.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx, y: sy });
          await hh.sleep(500);
          marks.press = now();
          await hh.press(sx, sy, 150);
          await hh.sleep(300);
          await hh.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + r.w / 2, y: r.y + r.h + 5 });
          let title = null;
          while (now() < 28 && marks.demo === undefined) {
            const g = await thumb(hh);
            if (g && marks.title === undefined && mean(g) > 12) {
              marks.title = now();
              await hh.sleep(500);
              title = await thumb(hh);
            } else if (g && title && diff(g, title) > 6) marks.demo = now();
            await hh.sleep(100);
          }
          if (marks.title === undefined || marks.demo === undefined) throw new Error(`doom window: no title or demo (${JSON.stringify(marks)})`);
        },
        keep: () => [
          [marks.press - 0.5, marks.press + 0.5],
          [marks.title + 0.2, marks.title + 1.2],
          [marks.demo - 0.3, Math.min(30, marks.demo + 7)],
        ],
      });
      console.log(`  doom window marks ${JSON.stringify(marks)}`);
    },
  },
  {
    // v6: SERV, an RV32I core written in Verilog, as a circuit of gate ICs made by Expand to gates, running the
    // console's demo (Fibonacci numbers on the TTY); the Verilog Entity part beside it holds the source
    name: 'showcase-serv-gates',
    async run(h) {
      await h.open('rv32i_hdl_serv');
      const ids = await allParts(h);
      await h.frame(ids, 0.95);
      await h.sleep(9000);
      await h.shot('showcase-serv-gates', await h.clipOf(ids, 30));
    },
  },
  {
    // the RV32I debugger on the single-cycle template running a C program: a breakpoint on main, six steps
    name: 'showcase-debugger',
    async run(h) {
      await h.open('rv32i_template');
      await programSample(h, 'fibonacci');
      await h.toolsItem('data-rv32i-debug-open-menu');
      await h.sleep(800);
      await h.setValue('[data-rv32i-debug="bp-text"]', 'main');
      await h.clickSel('[data-rv32i-debug="bp-add"]');
      await h.clickSel('[data-rv32i-debug="reset"]');
      await h.ev(`document.querySelector('[data-rv32i-debug="continue"]')?.click()`);
      await h.sleep(4000);
      for (let i = 0; i < 6; i++) {
        await h.ev(`document.querySelector('[data-rv32i-debug="step"]')?.click()`);
        await h.sleep(500);
      }
      await h.sleep(800);
      await h.shot('showcase-debugger');
    },
  },
  {
    // the own-processor window: the preemptive kernel sample in C + assembly for LDS-16, built
    name: 'showcase-own-isa-window',
    async run(h) {
      await h.open('own_isa_cpu');
      await h.toolsItem('data-own-isa-open-menu');
      await h.wait(`!!document.querySelector('[data-own-isa="dialog"]')`, 10000);
      await h.setValue('[data-own-isa="samples"]', 'preemptKernel');
      await h.sleep(600);
      await h.ev(`document.querySelector('[data-own-isa="sample-replace"]')?.click()`);
      await h.sleep(600);
      await h.clickSel('[data-own-isa="build"]');
      await h.sleep(2500);
      await h.shot('showcase-own-isa-window');
    },
  },
];
