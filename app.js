(() => {
  const canvas = document.getElementById("hearth-canvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  const hud = document.getElementById("hud");
  const hint = document.getElementById("whisper-hint");
  const btnAudio = document.getElementById("btn-audio");
  const volumeSlider = document.getElementById("volume-slider");
  const stormSlider = document.getElementById("storm-slider");
  const stormValue = document.getElementById("storm-value");
  const btnClock = document.getElementById("btn-clock");
  const btnPoke = document.getElementById("btn-poke");
  const btnFullscreen = document.getElementById("btn-fullscreen");

  const audio = new window.HearthAudioEngine();

  // Normalized geometry matching assets/hearth-room.webp (1344x756 Gothic Art Deco library)
  const ROOM_ASPECT = 1344 / 756;
  const FIREBOX = {
    x0: 0.408,
    x1: 0.590,
    y0: 0.608,
    y1: 0.865,
    cx: 0.500,
    baseY: 0.846,
  };
  const WINDOWS = [
    { x0: 0.068, x1: 0.182, y0: 0.0, y1: 0.722 },
    { x0: 0.818, x1: 0.932, y0: 0.0, y1: 0.722 },
  ];
  const CLOCK = {
    dialX: 0.6827,
    dialY: 0.5099,
    dialR: 0.0142, // fraction of roomRect.w
    caseX0: 0.671,
    caseX1: 0.693,
    caseY0: 0.596,
    caseY1: 0.726,
    pivotX: 0.6820,
    pivotY: 0.592,
    pendulumLen: 0.097, // fraction of roomRect.h
  };

  // Load lightweight WebP art assets
  const roomImg = new Image();
  roomImg.src = "assets/hearth-room.webp";
  let roomLoaded = false;
  roomImg.onload = () => {
    roomLoaded = true;
  };

  const logsImg = new Image();
  logsImg.src = "assets/logs-grate.webp";
  let logsLoaded = false;
  logsImg.onload = () => {
    logsLoaded = true;
  };

  // Interactive state
  let stormLevel = Number(stormSlider.value) / 100;
  let pokeEnergy = 0;
  let logShake = 0;
  let logShakePhase = 0;
  let lightningAlpha = 0;
  let lightningWindow = -1;
  let nextLightningAt = 6.2;
  let elapsed = 0;
  let hasPoked = false;

  // Pendulum & tick-tock beat tracking (exact 1 Hz beat = 2s full pendulum period)
  let lastBeatIndex = -1;

  // Responsive viewport & cover transform
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let roomRect = { x: 0, y: 0, w: viewW, h: viewH };

  function resize() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const viewAspect = viewW / viewH;
    let rw, rh, rx, ry;
    if (viewAspect > ROOM_ASPECT) {
      rw = viewW;
      rh = viewW / ROOM_ASPECT;
      rx = 0;
      ry = (viewH - rh) * 0.58;
    } else {
      rh = viewH;
      rw = viewH * ROOM_ASPECT;
      rx = (viewW - rw) * 0.5;
      ry = 0;
    }
    roomRect = { x: rx, y: ry, w: rw, h: rh };
  }

  function nx(u) {
    return roomRect.x + u * roomRect.w;
  }
  function ny(v) {
    return roomRect.y + v * roomRect.h;
  }

  // --- Photorealistic layered flame tongue system ---
  const flames = [];
  const FLAME_COUNT = 64;
  function spawnFlame(layer, burst = false) {
    const spread = burst ? 0.064 : 0.052;
    const u = FIREBOX.cx + (Math.random() - 0.5) * 2 * spread * (0.35 + Math.random() * 0.65);
    const v = FIREBOX.baseY - 0.026 - Math.random() * 0.036;
    const distFromCenter = Math.abs(u - FIREBOX.cx) / spread;
    const isCore = distFromCenter < 0.45;
    return {
      layer, // 0 = behind logs, 1 = licking in front of logs
      u,
      v,
      vu: (Math.random() - 0.5) * (burst ? 0.024 : 0.011),
      vv: -(0.058 + Math.random() * 0.088 + (burst ? 0.055 : 0)) * (1.1 - distFromCenter * 0.35),
      width: (isCore ? 0.013 : 0.009) + Math.random() * 0.012,
      height: (isCore ? 0.042 : 0.028) + Math.random() * 0.034,
      age: 0,
      life: 0.38 + Math.random() * 0.52 + (isCore ? 0.16 : 0),
      phase: Math.random() * Math.PI * 2,
      wobble: 5 + Math.random() * 6,
      lean: (Math.random() - 0.5) * 0.55,
      temp: isCore ? 0.72 + Math.random() * 0.28 : 0.25 + Math.random() * 0.55,
    };
  }

  for (let i = 0; i < FLAME_COUNT; i++) {
    const f = spawnFlame(i < FLAME_COUNT * 0.68 ? 0 : 1, false);
    f.age = Math.random() * f.life;
    flames.push(f);
  }

  // Subtle dark-amber smoke wisps curling up into the chimney flue
  const smokes = [];
  for (let i = 0; i < 14; i++) {
    smokes.push({
      u: FIREBOX.cx + (Math.random() - 0.5) * 0.075,
      v: FIREBOX.y0 + 0.03 + Math.random() * 0.12,
      vv: -(0.022 + Math.random() * 0.025),
      r: 0.018 + Math.random() * 0.022,
      age: Math.random() * 2.2,
      life: 1.8 + Math.random() * 1.4,
      phase: Math.random() * Math.PI * 2,
    });
  }

  // Fine sharp embers with motion-blur trails
  const embers = [];
  function spawnEmber(u, v, intense = false) {
    const su = u ?? FIREBOX.cx + (Math.random() - 0.5) * 0.105;
    const sv = v ?? FIREBOX.baseY - 0.024 - Math.random() * 0.045;
    embers.push({
      u: su,
      v: sv,
      prevU: su,
      prevV: sv,
      vu: (Math.random() - 0.5) * (intense ? 0.09 : 0.026),
      vv: -(0.045 + Math.random() * (intense ? 0.165 : 0.072)),
      size: intense ? 1.1 + Math.random() * 1.9 : 0.85 + Math.random() * 1.35,
      age: 0,
      life: intense ? 0.85 + Math.random() * 1.35 : 1.0 + Math.random() * 1.8,
      phase: Math.random() * Math.PI * 2,
      sway: 0.008 + Math.random() * 0.018,
      hue: 16 + Math.random() * 26,
    });
  }

  for (let i = 0; i < 28; i++) {
    spawnEmber();
    embers[i].age = Math.random() * embers[i].life;
  }

  // Slanting rain streaks & sliding glass droplets for the soaring Gothic windows
  const rainStreaks = [];
  const MAX_RAIN = 220;
  for (let i = 0; i < MAX_RAIN; i++) {
    const winIdx = i % 2;
    const win = WINDOWS[winIdx];
    rainStreaks.push({
      winIdx,
      u: win.x0 + Math.random() * (win.x1 - win.x0),
      v: win.y0 + Math.random() * (win.y1 - win.y0),
      len: 0.024 + Math.random() * 0.052,
      speed: 0.36 + Math.random() * 0.48,
      alpha: 0.12 + Math.random() * 0.32,
      width: 0.7 + Math.random() * 1.05,
    });
  }

  const glassDrops = [];
  for (let i = 0; i < 52; i++) {
    const winIdx = i % 2;
    const win = WINDOWS[winIdx];
    glassDrops.push({
      winIdx,
      u: win.x0 + Math.random() * (win.x1 - win.x0),
      v: win.y0 + Math.random() * (win.y1 - win.y0),
      speed: 0.014 + Math.random() * 0.034,
      r: 0.9 + Math.random() * 1.65,
      wiggle: Math.random() * Math.PI * 2,
      stall: Math.random() * 2.5,
    });
  }

  // --- Poke interaction ---
  function pokeFire(clickU = FIREBOX.cx, clickV = FIREBOX.baseY - 0.055) {
    const u = Math.max(FIREBOX.x0 + 0.02, Math.min(FIREBOX.x1 - 0.02, clickU));
    const v = Math.max(FIREBOX.y0 + 0.07, Math.min(FIREBOX.baseY - 0.015, clickV));

    pokeEnergy = Math.min(1.4, pokeEnergy + 0.92);
    logShake = 1.0;
    logShakePhase = 0;

    const burstCount = 38 + Math.floor(Math.random() * 18);
    for (let i = 0; i < burstCount; i++) {
      spawnEmber(
        u + (Math.random() - 0.5) * 0.045,
        v + (Math.random() - 0.5) * 0.028,
        true
      );
    }

    for (let i = 0; i < 12; i++) {
      flames.push(spawnFlame(Math.random() < 0.55 ? 0 : 1, true));
    }
    if (flames.length > 92) {
      flames.splice(0, flames.length - 92);
    }

    audio.triggerPoke();

    if (!hasPoked) {
      hasPoked = true;
      hint.classList.add("hidden");
    }
  }

  function triggerLightning(manualStrength) {
    if (stormLevel < 0.14) return;
    const strength = manualStrength ?? (0.45 + Math.random() * 0.55);
    lightningAlpha = strength;
    lightningWindow = Math.random() < 0.62 ? -1 : Math.random() < 0.5 ? 0 : 1;

    const delaySec = 0.45 + (1 - stormLevel) * 1.15 + Math.random() * 0.75;
    audio.triggerThunder(strength, delaySec);
  }

  // --- Simulation update ---
  function update(dt) {
    elapsed += dt;

    // Synchronized 1 Hz grandfather clock beat (tick on even seconds, tock on odd)
    const beatIndex = Math.floor(elapsed);
    if (beatIndex !== lastBeatIndex) {
      lastBeatIndex = beatIndex;
      audio.triggerClockBeat(beatIndex % 2 === 0);
    }

    pokeEnergy = Math.max(0, pokeEnergy - dt * 0.62);
    if (logShake > 0.001) {
      logShake = Math.max(0, logShake - dt * 2.5);
      logShakePhase += dt * 36;
    } else {
      logShake = 0;
    }

    if (lightningAlpha > 0.001) {
      lightningAlpha = Math.max(0, lightningAlpha - dt * (lightningAlpha > 0.45 ? 4.8 : 2.0));
    }

    if (stormLevel >= 0.18) {
      nextLightningAt -= dt;
      if (nextLightningAt <= 0) {
        triggerLightning();
        const minGap = 3.2 + (1 - stormLevel) * 11;
        const maxGap = 7.5 + (1 - stormLevel) * 18;
        nextLightningAt = minGap + Math.random() * (maxGap - minGap);
      }
    } else {
      nextLightningAt = Math.min(nextLightningAt, 3.0);
    }

    // Update flames
    const intensityBoost = 1 + pokeEnergy * 0.72;
    for (let i = flames.length - 1; i >= 0; i--) {
      const f = flames[i];
      f.age += dt;
      if (f.age >= f.life) {
        if (flames.length > FLAME_COUNT) {
          flames.splice(i, 1);
        } else {
          flames[i] = spawnFlame(f.layer, pokeEnergy > 0.35);
        }
        continue;
      }
      const lifeRatio = f.age / f.life;
      f.u += (f.vu + Math.sin(elapsed * f.wobble + f.phase) * 0.0075) * dt;
      f.v += f.vv * intensityBoost * (1 - lifeRatio * 0.22) * dt;
      f.u += (FIREBOX.cx - f.u) * dt * 1.55;
    }

    // Update smoke wisps
    for (let i = 0; i < smokes.length; i++) {
      const s = smokes[i];
      s.age += dt;
      s.v += s.vv * dt;
      s.u += Math.sin(elapsed * 1.8 + s.phase) * 0.003 * dt;
      if (s.age >= s.life || s.v < FIREBOX.y0 - 0.02) {
        s.age = 0;
        s.u = FIREBOX.cx + (Math.random() - 0.5) * 0.07;
        s.v = FIREBOX.baseY - 0.07 - Math.random() * 0.04;
      }
    }

    // Update embers
    const ambientRate = 8 + pokeEnergy * 26;
    if (Math.random() < ambientRate * dt && embers.length < 150) {
      spawnEmber();
    }

    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.age += dt;
      if (e.age >= e.life) {
        embers.splice(i, 1);
        continue;
      }
      e.prevU = e.u;
      e.prevV = e.v;
      e.u += (e.vu + Math.sin(elapsed * 5.6 + e.phase) * e.sway) * dt;
      e.v += e.vv * dt;
      e.vu *= 1 - dt * 1.5;
      e.vv *= 1 - dt * 0.3;
    }

    // Update rain streaks
    const activeRain = Math.floor(stormLevel * MAX_RAIN);
    const windSlant = 0.05 + stormLevel * 0.16;
    const speedMult = 0.65 + stormLevel * 1.3;
    for (let i = 0; i < activeRain; i++) {
      const r = rainStreaks[i];
      const win = WINDOWS[r.winIdx];
      r.v += r.speed * speedMult * dt;
      r.u -= r.speed * windSlant * dt;
      if (r.v > win.y1 + r.len) {
        r.v = win.y0 - Math.random() * 0.08;
        r.u = win.x0 + Math.random() * (win.x1 - win.x0 + 0.035);
      }
      if (r.u < win.x0 - 0.025) {
        r.u = win.x1 + Math.random() * 0.015;
      }
    }

    // Update slow water beads
    const activeDrops = Math.floor(stormLevel * glassDrops.length);
    for (let i = 0; i < activeDrops; i++) {
      const d = glassDrops[i];
      const win = WINDOWS[d.winIdx];
      const move = Math.sin(elapsed * 1.6 + d.stall) > -0.25 ? 1 : 0.1;
      d.v += d.speed * (0.45 + stormLevel) * move * dt;
      d.u += Math.sin(elapsed * 2.2 + d.wiggle) * 0.0016 * dt;
      if (d.v > win.y1) {
        d.v = win.y0 + Math.random() * 0.12;
        d.u = win.x0 + Math.random() * (win.x1 - win.x0);
      }
    }
  }

  // --- Rendering ---
  function drawWindowWeather() {
    const activeRain = Math.floor(stormLevel * MAX_RAIN);
    const activeDrops = Math.floor(stormLevel * glassDrops.length);
    const windSlant = 0.05 + stormLevel * 0.16;

    for (let wIdx = 0; wIdx < WINDOWS.length; wIdx++) {
      const win = WINDOWS[wIdx];
      const x = nx(win.x0);
      const y = ny(win.y0);
      const w = (win.x1 - win.x0) * roomRect.w;
      const h = (win.y1 - win.y0) * roomRect.h;

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();

      const flash =
        lightningWindow === -1 || lightningWindow === wIdx ? lightningAlpha : lightningAlpha * 0.32;

      const skyGrad = ctx.createLinearGradient(x, y, x, y + h);
      const topR = Math.round(11 + flash * 125);
      const topG = Math.round(18 + flash * 145);
      const topB = Math.round(32 + flash * 175);
      const botR = Math.round(22 + flash * 92);
      const botG = Math.round(32 + flash * 112);
      const botB = Math.round(50 + flash * 138);
      skyGrad.addColorStop(0, `rgb(${topR}, ${topG}, ${topB})`);
      skyGrad.addColorStop(1, `rgb(${botR}, ${botG}, ${botB})`);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(x, y, w, h);

      // Drifting gloomy storm clouds outside the tall Gothic lancets
      const drift = (elapsed * (0.006 + stormLevel * 0.015)) % 1;
      const cloudGrad = ctx.createRadialGradient(
        x + w * (0.15 + drift * 0.7),
        y + h * 0.36,
        w * 0.08,
        x + w * (0.15 + drift * 0.7),
        y + h * 0.36,
        w * 1.15
      );
      cloudGrad.addColorStop(0, `rgba(115, 142, 178, ${0.09 + flash * 0.38})`);
      cloudGrad.addColorStop(1, "rgba(10, 16, 26, 0)");
      ctx.fillStyle = cloudGrad;
      ctx.fillRect(x, y, w, h);

      if (activeRain > 0) {
        ctx.lineCap = "round";
        for (let i = 0; i < activeRain; i++) {
          const r = rainStreaks[i];
          if (r.winIdx !== wIdx) continue;
          const rx = nx(r.u);
          const ry = ny(r.v);
          const rLen = r.len * roomRect.h * (0.72 + stormLevel * 0.6);
          const dx = rLen * windSlant;
          const alpha = r.alpha * (0.35 + stormLevel * 0.65) + flash * 0.28;

          ctx.strokeStyle = `rgba(196, 218, 245, ${Math.min(0.84, alpha)})`;
          ctx.lineWidth = r.width;
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - dx, ry + rLen);
          ctx.stroke();
        }
      }

      if (activeDrops > 0) {
        for (let i = 0; i < activeDrops; i++) {
          const d = glassDrops[i];
          if (d.winIdx !== wIdx) continue;
          const dx = nx(d.u);
          const dy = ny(d.v);
          ctx.fillStyle = `rgba(212, 232, 252, ${0.20 + flash * 0.32})`;
          ctx.beginPath();
          ctx.ellipse(dx, dy, d.r * 0.7, d.r * 1.4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  function drawPendulumBehindGlass(flicker) {
    const x = nx(CLOCK.caseX0);
    const y = ny(CLOCK.caseY0);
    const w = (CLOCK.caseX1 - CLOCK.caseX0) * roomRect.w;
    const h = (CLOCK.caseY1 - CLOCK.caseY0) * roomRect.h;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    // Deep dark mahogany interior of the grandfather clock trunk
    ctx.fillStyle = "#0b0705";
    ctx.fillRect(x, y, w, h);

    const pivX = nx(CLOCK.pivotX);
    const pivY = ny(CLOCK.pivotY);
    const len = CLOCK.pendulumLen * roomRect.h;

    // Subtle brass weight cables in background
    ctx.strokeStyle = "rgba(135, 102, 54, 0.25)";
    ctx.lineWidth = Math.max(0.8, roomRect.w * 0.0007);
    ctx.beginPath();
    ctx.moveTo(pivX - w * 0.24, y);
    ctx.lineTo(pivX - w * 0.24, y + h * 0.72);
    ctx.moveTo(pivX + w * 0.24, y);
    ctx.lineTo(pivX + w * 0.24, y + h * 0.65);
    ctx.stroke();

    // Smooth harmonic swing: 1 full beat (center crossing) every 1.0s
    const angle = Math.sin(elapsed * Math.PI) * 0.115;
    const bobX = pivX + Math.sin(angle) * len;
    const bobY = pivY + Math.cos(angle) * len;

    // Brass pendulum rod
    ctx.strokeStyle = "#b89049";
    ctx.lineWidth = Math.max(1.2, roomRect.w * 0.0014);
    ctx.beginPath();
    ctx.moveTo(pivX, pivY);
    ctx.lineTo(bobX, bobY);
    ctx.stroke();

    // Specular antique brass bob catching warm firelight from the left
    const bobR = Math.max(4.5, roomRect.w * 0.0062);
    const bobGrad = ctx.createRadialGradient(
      bobX - bobR * 0.35,
      bobY - bobR * 0.2,
      bobR * 0.1,
      bobX,
      bobY,
      bobR
    );
    bobGrad.addColorStop(0, `rgba(255, 224, 152, ${0.88 + flicker * 0.12})`);
    bobGrad.addColorStop(0.55, "#b38439");
    bobGrad.addColorStop(1, "#4a3212");

    ctx.fillStyle = bobGrad;
    ctx.beginPath();
    ctx.arc(bobX, bobY, bobR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle glass door reflection sheen
    const glassSheen = ctx.createLinearGradient(x, y, x + w, y + h * 0.6);
    glassSheen.addColorStop(0, "rgba(255, 210, 155, 0.08)");
    glassSheen.addColorStop(0.5, "rgba(255, 255, 255, 0.0)");
    glassSheen.addColorStop(1, "rgba(180, 205, 235, 0.05)");
    ctx.fillStyle = glassSheen;
    ctx.fillRect(x, y, w, h);

    ctx.restore();
  }

  function drawClockHands() {
    const cx = nx(CLOCK.dialX);
    const cy = ny(CLOCK.dialY);
    const r = CLOCK.dialR * roomRect.w;

    const now = new Date();
    const sec = now.getSeconds();
    const min = now.getMinutes() + sec / 60;
    const hr = (now.getHours() % 12) + min / 60;

    ctx.save();
    ctx.translate(cx, cy);

    // Subtle dark-bronze center medallion to mask static painted hand pivot cleanly
    ctx.fillStyle = "rgba(185, 165, 128, 0.24)";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
    ctx.fill();

    // Hour hand
    const hrAngle = (hr / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = "#14100d";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1.6, r * 0.13);
    ctx.beginPath();
    ctx.moveTo(-Math.cos(hrAngle) * r * 0.14, -Math.sin(hrAngle) * r * 0.14);
    ctx.lineTo(Math.cos(hrAngle) * r * 0.54, Math.sin(hrAngle) * r * 0.54);
    ctx.stroke();

    // Minute hand
    const minAngle = (min / 60) * Math.PI * 2 - Math.PI / 2;
    ctx.lineWidth = Math.max(1.2, r * 0.095);
    ctx.beginPath();
    ctx.moveTo(-Math.cos(minAngle) * r * 0.18, -Math.sin(minAngle) * r * 0.18);
    ctx.lineTo(Math.cos(minAngle) * r * 0.78, Math.sin(minAngle) * r * 0.78);
    ctx.stroke();

    // Crisp 1-second stepping antique brass second hand
    const secAngle = (sec / 60) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = "rgba(166, 98, 34, 0.85)";
    ctx.lineWidth = Math.max(0.8, r * 0.05);
    ctx.beginPath();
    ctx.moveTo(-Math.cos(secAngle) * r * 0.2, -Math.sin(secAngle) * r * 0.2);
    ctx.lineTo(Math.cos(secAngle) * r * 0.84, Math.sin(secAngle) * r * 0.84);
    ctx.stroke();

    // Center brass pin
    ctx.fillStyle = "#c99b49";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.4, r * 0.1), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawFireboxBackdrop(flicker) {
    const x = nx(FIREBOX.x0 - 0.01);
    const y = ny(FIREBOX.y0 - 0.01);
    const w = (FIREBOX.x1 - FIREBOX.x0 + 0.02) * roomRect.w;
    const h = (FIREBOX.y1 - FIREBOX.y0 + 0.02) * roomRect.h;

    // Deep soot-darkened stone firebox interior
    ctx.fillStyle = "#070403";
    ctx.fillRect(x, y, w, h);

    // Subtle firebrick texture shadow & radiant heat glow on the back wall
    const cx = nx(FIREBOX.cx);
    const cy = ny(FIREBOX.baseY - 0.068);
    const rad = roomRect.w * (0.105 + flicker * 0.012 + pokeEnergy * 0.026);
    const g = ctx.createRadialGradient(cx, cy, rad * 0.05, cx, cy, rad);
    g.addColorStop(0, `rgba(245, 132, 34, ${0.62 + pokeEnergy * 0.22})`);
    g.addColorStop(0.45, `rgba(148, 38, 8, ${0.38 + flicker * 0.09})`);
    g.addColorStop(1, "rgba(12, 4, 2, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);

    // Faint rising hearth smoke wisps near upper arch
    for (let i = 0; i < smokes.length; i++) {
      const s = smokes[i];
      const t = s.age / s.life;
      const a = Math.sin(t * Math.PI) * 0.12;
      const sx = nx(s.u);
      const sy = ny(s.v);
      const sr = s.r * roomRect.w * (0.8 + t * 0.7);
      const sg = ctx.createRadialGradient(sx, sy, 1, sx, sy, sr);
      sg.addColorStop(0, `rgba(70, 38, 22, ${a})`);
      sg.addColorStop(1, "rgba(10, 6, 4, 0)");
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Incandescent coal bed beneath the wrought-iron grate
    const coalY = ny(FIREBOX.baseY - 0.004);
    const coalGrad = ctx.createRadialGradient(
      cx,
      coalY,
      roomRect.w * 0.006,
      cx,
      coalY,
      roomRect.w * 0.072
    );
    coalGrad.addColorStop(0, `rgba(255, 178, 62, ${0.78 + pokeEnergy * 0.18})`);
    coalGrad.addColorStop(0.5, `rgba(195, 52, 10, ${0.52 + flicker * 0.12})`);
    coalGrad.addColorStop(1, "rgba(28, 6, 2, 0)");
    ctx.fillStyle = coalGrad;
    ctx.beginPath();
    ctx.ellipse(cx, coalY, roomRect.w * 0.068, roomRect.h * 0.024, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Renders tapered, organic Bezier flame tongues rather than uniform circles
   * for a more photographic, less cartoony fire appearance.
   */
  function drawFlamesLayer(layer) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    for (let i = 0; i < flames.length; i++) {
      const f = flames[i];
      if (f.layer !== layer) continue;

      const t = f.age / f.life;
      const env = Math.sin(t * Math.PI);
      const alpha = env * (layer === 0 ? 0.56 : 0.44);
      if (alpha <= 0.01) continue;

      const px = nx(f.u);
      const py = ny(f.v);
      const boost = 1 + pokeEnergy * 0.3;
      const fw = f.width * roomRect.w * (1 - t * 0.48) * boost;
      const fh = f.height * roomRect.h * (0.85 + t * 0.55) * boost;
      const sway = Math.sin(elapsed * f.wobble + f.phase) * fw * 0.9 + f.lean * fw;

      const grad = ctx.createLinearGradient(px, py + fh * 0.25, px + sway, py - fh);
      if (f.temp > 0.65 && t < 0.45) {
        grad.addColorStop(0, `rgba(255, 240, 192, ${alpha * 0.95})`);
        grad.addColorStop(0.32, `rgba(255, 162, 46, ${alpha * 0.8})`);
        grad.addColorStop(0.7, `rgba(208, 62, 10, ${alpha * 0.42})`);
        grad.addColorStop(1, "rgba(110, 16, 0, 0)");
      } else {
        grad.addColorStop(0, `rgba(255, 188, 72, ${alpha * 0.85})`);
        grad.addColorStop(0.38, `rgba(224, 84, 14, ${alpha * 0.62})`);
        grad.addColorStop(0.75, `rgba(145, 28, 5, ${alpha * 0.26})`);
        grad.addColorStop(1, "rgba(60, 8, 0, 0)");
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(px, py + fh * 0.28);
      ctx.bezierCurveTo(
        px - fw * 1.15,
        py - fh * 0.1,
        px - fw * 0.55 + sway * 0.5,
        py - fh * 0.62,
        px + sway,
        py - fh
      );
      ctx.bezierCurveTo(
        px + fw * 0.55 + sway * 0.5,
        py - fh * 0.62,
        px + fw * 1.15,
        py - fh * 0.1,
        px,
        py + fh * 0.28
      );
      ctx.fill();
    }

    ctx.restore();
  }

  function drawLogsSprite(flicker) {
    if (!logsLoaded) return;

    const targetW = (FIREBOX.x1 - FIREBOX.x0) * roomRect.w * 0.88;
    const aspect = logsImg.naturalHeight / logsImg.naturalWidth;
    const targetH = targetW * aspect;

    const shakeX = Math.sin(logShakePhase) * logShake * 3.0;
    const shakeRot = Math.sin(logShakePhase * 0.7) * logShake * 0.022;

    const cx = nx(FIREBOX.cx) + shakeX;
    const bottomY = ny(FIREBOX.baseY + 0.015);

    ctx.save();
    ctx.translate(cx, bottomY - targetH * 0.5);
    ctx.rotate(shakeRot);
    ctx.drawImage(logsImg, -targetW * 0.5, -targetH * 0.5, targetW, targetH);

    // Warm ember-fissure glow pulsing along the charred bark
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createRadialGradient(0, targetH * 0.06, 2, 0, targetH * 0.06, targetW * 0.44);
    glow.addColorStop(0, `rgba(255, 112, 24, ${0.12 + flicker * 0.07 + pokeEnergy * 0.14})`);
    glow.addColorStop(1, "rgba(255, 70, 8, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(-targetW * 0.5, -targetH * 0.5, targetW, targetH);

    ctx.restore();
  }

  function drawEmbers() {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";

    for (let i = 0; i < embers.length; i++) {
      const e = embers[i];
      const t = e.age / e.life;
      const alpha = Math.sin(Math.min(1, t * 1.1) * Math.PI);
      if (alpha <= 0.01) continue;

      const x = nx(e.u);
      const y = ny(e.v);
      const px = nx(e.prevU);
      const py = ny(e.prevV);
      const radius = e.size * (1 - t * 0.42);

      // Subtle motion-blur spark streak
      ctx.strokeStyle = `hsla(${e.hue}, 100%, ${64 + (1 - t) * 28}%, ${alpha * 0.88})`;
      ctx.lineWidth = radius * 1.3;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.stroke();

      ctx.fillStyle = `hsla(${e.hue + 10}, 100%, 84%, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawAtmosphericLighting(flicker) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";

    // Warm firelight spill across the dark stone hearth, parquet floor, books, and clock
    const cx = nx(FIREBOX.cx);
    const cy = ny(FIREBOX.baseY - 0.06);
    const outerR = roomRect.w * (0.48 + flicker * 0.03 + pokeEnergy * 0.06);
    const alpha = 0.22 + flicker * 0.06 + pokeEnergy * 0.12;

    const glow = ctx.createRadialGradient(cx, cy, roomRect.w * 0.025, cx, cy, outerR);
    glow.addColorStop(0, `rgba(255, 138, 42, ${alpha})`);
    glow.addColorStop(0.38, `rgba(198, 78, 18, ${alpha * 0.45})`);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, viewW, viewH);

    // Subtle cool lightning illumination across the shadowy Gothic vault
    if (lightningAlpha > 0.04) {
      ctx.fillStyle = `rgba(148, 184, 238, ${lightningAlpha * 0.19})`;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    ctx.restore();

    // Deep moody Gothic library vignette
    const vig = ctx.createRadialGradient(
      viewW * 0.5,
      viewH * 0.58,
      Math.min(viewW, viewH) * 0.34,
      viewW * 0.5,
      viewH * 0.5,
      Math.max(viewW, viewH) * 0.8
    );
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(3, 2, 2, 0.48)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, viewW, viewH);
  }

  function render() {
    ctx.fillStyle = "#070505";
    ctx.fillRect(0, 0, viewW, viewH);

    const flicker =
      0.5 +
      0.24 * Math.sin(elapsed * 7.1) +
      0.16 * Math.sin(elapsed * 12.9 + 1.4) +
      0.10 * Math.cos(elapsed * 20.8 + 0.5);

    // 1. Stormy sky & rain streaks behind both soaring Gothic arched windows
    drawWindowWeather();

    // 2. Swinging brass pendulum behind the grandfather clock's glass door
    drawPendulumBehindGlass(flicker);

    // 3. Firebox recess, smoke wisps, glowing coal bed & back flames
    drawFireboxBackdrop(flicker);
    drawFlamesLayer(0);

    // 4. Photorealistic charred oak logs & Gothic Art Deco wrought-iron grate
    drawLogsSprite(flicker);

    // 5. Front flame licks & motion-streaked rising embers
    drawFlamesLayer(1);
    drawEmbers();

    // 6. Photorealistic Gothic Art Deco library room cutout
    if (roomLoaded) {
      ctx.drawImage(roomImg, roomRect.x, roomRect.y, roomRect.w, roomRect.h);
    }

    // 7. Real-time ticking hands on the grandfather clock face
    drawClockHands();

    // 8. Dynamic firelight bounce, lightning reflection & moody vignette
    drawAtmosphericLighting(flicker);
  }

  let lastTime = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    update(dt);
    render();
    requestAnimationFrame(tick);
  }

  // --- Controls & auto-hide HUD ---
  let hideTimer = null;
  let hudHovered = false;

  function showHud() {
    hud.classList.remove("hud-hidden");
    clearTimeout(hideTimer);
    if (!hudHovered) {
      hideTimer = setTimeout(() => {
        hud.classList.add("hud-hidden");
      }, 4200);
    }
  }

  setTimeout(() => {
    hint.classList.add("hidden");
  }, 7000);

  function syncAudioButton() {
    btnAudio.classList.toggle("is-active", audio.enabled);
    btnAudio.setAttribute("aria-pressed", String(audio.enabled));
  }

  function syncClockButton() {
    btnClock.classList.toggle("is-active", audio.clockEnabled);
    btnClock.setAttribute("aria-pressed", String(audio.clockEnabled));
  }

  async function ensureAudioOnFirstGesture() {
    if (!audio.enabled && !audio.userMuted) {
      await audio.enable(true);
      syncAudioButton();
    }
  }

  canvas.addEventListener("pointerdown", async (e) => {
    showHud();
    await ensureAudioOnFirstGesture();
    const rect = canvas.getBoundingClientRect();
    const u = (e.clientX - rect.left - roomRect.x) / roomRect.w;
    const v = (e.clientY - rect.top - roomRect.y) / roomRect.h;
    pokeFire(u, v);
  });

  btnAudio.addEventListener("click", async () => {
    showHud();
    await audio.toggle();
    syncAudioButton();
  });

  btnClock.addEventListener("click", async () => {
    showHud();
    audio.setClockEnabled(!audio.clockEnabled);
    syncClockButton();
    if (audio.clockEnabled) {
      await ensureAudioOnFirstGesture();
    }
  });

  volumeSlider.addEventListener("input", async () => {
    showHud();
    const val = Number(volumeSlider.value) / 100;
    audio.setVolume(val);
    if (val > 0 && !audio.enabled) {
      await audio.enable(true);
      syncAudioButton();
    }
  });

  stormSlider.addEventListener("input", async () => {
    showHud();
    const pct = Number(stormSlider.value);
    stormLevel = pct / 100;
    stormValue.textContent = `${pct}%`;
    audio.setStorm(stormLevel);
    await ensureAudioOnFirstGesture();
    if (pct >= 72 && lightningAlpha < 0.05 && nextLightningAt > 2.2) {
      nextLightningAt = 0.8 + Math.random() * 0.9;
    }
  });

  btnPoke.addEventListener("click", async () => {
    showHud();
    await ensureAudioOnFirstGesture();
    pokeFire();
  });

  function syncFullscreenButton() {
    const isFs = Boolean(document.fullscreenElement);
    btnFullscreen.classList.toggle("is-fullscreen", isFs);
  }

  btnFullscreen.addEventListener("click", async () => {
    showHud();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (_) {
      // Fullscreen may be unavailable on some mobile browsers
    }
    syncFullscreenButton();
  });

  document.addEventListener("fullscreenchange", syncFullscreenButton);

  window.addEventListener("keydown", async (e) => {
    if (e.target.tagName === "INPUT") return;
    if (e.code === "Space") {
      e.preventDefault();
      showHud();
      await ensureAudioOnFirstGesture();
      pokeFire();
    } else if (e.key === "m" || e.key === "M") {
      showHud();
      await audio.toggle();
      syncAudioButton();
    } else if (e.key === "c" || e.key === "C") {
      showHud();
      audio.setClockEnabled(!audio.clockEnabled);
      syncClockButton();
    } else if (e.key === "f" || e.key === "F") {
      btnFullscreen.click();
    }
  });

  window.addEventListener("pointermove", showHud, { passive: true });
  hud.addEventListener("pointerenter", () => {
    hudHovered = true;
    clearTimeout(hideTimer);
    hud.classList.remove("hud-hidden");
  });
  hud.addEventListener("pointerleave", () => {
    hudHovered = false;
    showHud();
  });

  window.addEventListener("resize", resize);
  resize();
  showHud();
  requestAnimationFrame(tick);
})();
