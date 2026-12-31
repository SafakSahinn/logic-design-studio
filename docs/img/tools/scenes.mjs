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

/** Opens the IC part `id` on its own sheet (a double-click on its body), the whole sheet in view */
async function openIc(h, id) {
  await h.frame([id], 0.5);
  const b = await h.box(id);
  const x = b.x + b.w / 2, y = b.y + b.h / 2;
  await h.mouse(x, y);
  await h.mouse(x, y, { clickCount: 2 });
  await h.sleep(2500);
  await h.key('Escape', 'Escape', 27);
  await h.frame(await allParts(h), 0.94);
}

export const SCENES = [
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
