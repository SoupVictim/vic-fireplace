(() => {
  const canvas = document.getElementById("hearth-canvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  const hud = document.getElementById("hud");
  const hint = document.getElementById("whisper-hint");
  const btnAudio = document.getElementById("btn-audio");
  const volumeSlider = document.getElementById("volume-slider");
  const stormSlider = document.getElementById("storm-slider");
  const stormValue = document.getElementById("storm-value");
  const btnPoke = document.getElementById("btn-poke");
  const btnFullscreen = document.getElementById("btn-fullscreen");

  const audio = new window.HearthAudioEngine();

  // Normalized artwork geometry matching assets/hearth-room.webp (1344x756)
  const ROOM_ASPECT = 1344 / 756;
  const FIREBOX = {
    x0: 0.408,
    x1: 0.590,
    y0: 0.630,
    y1: 0.922,
    cx: 0.499,
    baseY: 0.885,
  };
  const WINDOWS = [
    { x0: 0.044, x1: 0.146, y0: 0.180, y1: 0.715 },
    { x0: 0.854, x1: 0.956, y0: 0.180, y1: 0.715 },
  ];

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
  let pokeEnergy = 0;       // 0..1.4 surge when poked
  let logShake = 0;         // physical log shift amplitude
  let logShakePhase = 0;
  let lightningAlpha = 0;   // 0..1 flash intensity
  let lightningWindow = -1; // -1 = both, 0 = left, 1 = right
  let nextLightningAt = 6.5;
  let elapsed = 0;
  let hasPoked = false;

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

    // Cover-fit the 16:9 room so it fills the entire screen cleanly,
    // anchored slightly low so the hearth is always prominent.
    const viewAspect = viewW / viewH;
    let rw, rh, rx, ry;
    if (viewAspect > ROOM_ASPECT) {
      rw = viewW;
      rh = viewW / ROOM_ASPECT;
      rx = 0;
      ry = (viewH - rh) * 0.62;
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

  // --- Particle systems (in normalized room space so resize stays seamless) ---

  // Flame plumes
  const flames = [];
  const FLAME_COUNT = 54;
  function spawnFlame(layer, burst = false) {
    const spread = burst ? 0.068 : 0.056;
    const u = FIREBOX.cx + (Math.random() - 0.5) * 2 * spread * (0.4 + Math.random() * 0.6);
    const v = FIREBOX.baseY - 0.035 - Math.random() * 0.032;
    const isCore = Math.abs(u - FIREBOX.cx) < 0.028;
    return {
      layer, // 0 = behind logs, 1 = in front of logs
      u,
      v,
      vu: (Math.random() - 0.5) * (burst ? 0.025 : 0.012),
      vv: -(0.065 + Math.random() * 0.095 + (burst ? 0.06 : 0)),
      radius: (isCore ? 0.016 : 0.012) + Math.random() * 0.015,
      age: 0,
      life: 0.42 + Math.random() * 0.55 + (isCore ? 0.18 : 0),
      phase: Math.random() * Math.PI * 2,
      wobble: 4 + Math.random() * 5,
    };
  }

  for (let i = 0; i < FLAME_COUNT; i++) {
    const f = spawnFlame(i < FLAME_COUNT * 0.62 ? 0 : 1, false);
    f.age = Math.random() * f.life;
    flames.push(f);
  }

  // Rising glowing embers / sparks
  const embers = [];
  function spawnEmber(u, v, intense = false) {
    embers.push({
      u: u ?? FIREBOX.cx + (Math.random() - 0.5) * 0.11,
      v: v ?? FIREBOX.baseY - 0.03 - Math.random() * 0.04,
      vu: (Math.random() - 0.5) * (intense ? 0.095 : 0.03),
      vv: -(0.045 + Math.random() * (intense ? 0.16 : 0.075)),
      size: intense ? 1.4 + Math.random() * 2.4 : 1.0 + Math.random() * 1.8,
      age: 0,
      life: intense ? 0.9 + Math.random() * 1.4 : 1.1 + Math.random() * 1.9,
      phase: Math.random() * Math.PI * 2,
      sway: 0.008 + Math.random() * 0.018,
      hue: 18 + Math.random() * 28,
    });
  }

  for (let i = 0; i < 26; i++) {
    spawnEmber();
    embers[i].age = Math.random() * embers[i].life;
  }

  // Rain streaks & glass beads for both tall leaded-glass windows
  const rainStreaks = [];
  const MAX_RAIN = 170;
  for (let i = 0; i < MAX_RAIN; i++) {
    const winIdx = i % 2;
    const win = WINDOWS[winIdx];
    rainStreaks.push({
      winIdx,
      u: win.x0 + Math.random() * (win.x1 - win.x0),
      v: win.y0 + Math.random() * (win.y1 - win.y0),
      len: 0.022 + Math.random() * 0.045,
      speed: 0.32 + Math.random() * 0.42,
      alpha: 0.14 + Math.random() * 0.34,
      width: 0.8 + Math.random() * 1.1,
    });
  }

  // Slow sliding water droplets on glass panes
  const glassDrops = [];
  for (let i = 0; i < 42; i++) {
    const winIdx = i % 2;
    const win = WINDOWS[winIdx];
    glassDrops.push({
      winIdx,
      u: win.x0 + Math.random() * (win.x1 - win.x0),
      v: win.y0 + Math.random() * (win.y1 - win.y0),
      speed: 0.015 + Math.random() * 0.035,
      r: 1.0 + Math.random() * 1.8,
      wiggle: Math.random() * Math.PI * 2,
      stall: Math.random() * 2,
    });
  }

  // --- Poke interaction ---
  function pokeFire(clickU = FIREBOX.cx, clickV = FIREBOX.baseY - 0.06) {
    // Clamp spark origin inside the firebox
    const u = Math.max(FIREBOX.x0 + 0.02, Math.min(FIREBOX.x1 - 0.02, clickU));
    const v = Math.max(FIREBOX.y0 + 0.08, Math.min(FIREBOX.baseY - 0.02, clickV));

    pokeEnergy = Math.min(1.4, pokeEnergy + 0.95);
    logShake = 1.0;
    logShakePhase = 0;

    // Burst of bright embers
    const burstCount = 34 + Math.floor(Math.random() * 18);
    for (let i = 0; i < burstCount; i++) {
      spawnEmber(
        u + (Math.random() - 0.5) * 0.045,
        v + (Math.random() - 0.5) * 0.03,
        true
      );
    }

    // Extra flame tongues
    for (let i = 0; i < 10; i++) {
      flames.push(spawnFlame(Math.random() < 0.5 ? 0 : 1, true));
    }
    if (flames.length > 82) {
      flames.splice(0, flames.length - 82);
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
    lightningWindow = Math.random() < 0.6 ? -1 : Math.random() < 0.5 ? 0 : 1;

    // Realistic light-to-thunder delay (distant storm)
    const delaySec = 0.45 + (1 - stormLevel) * 1.1 + Math.random() * 0.75;
    audio.triggerThunder(strength, delaySec);
  }

  // --- Update simulation ---
  function update(dt) {
    elapsed += dt;

    // Decay poke surge & log jostle
    pokeEnergy = Math.max(0, pokeEnergy - dt * 0.62);
    if (logShake > 0.001) {
      logShake = Math.max(0, logShake - dt * 2.4);
      logShakePhase += dt * 38;
    } else {
      logShake = 0;
    }

    // Lightning decay & stochastic storm scheduling
    if (lightningAlpha > 0.001) {
      // Double-flicker lightning envelope
      lightningAlpha = Math.max(0, lightningAlpha - dt * (lightningAlpha > 0.45 ? 4.8 : 2.1));
    }

    if (stormLevel >= 0.18) {
      nextLightningAt -= dt;
      if (nextLightningAt <= 0) {
        triggerLightning();
        // Shorter intervals at higher thunderstorm slider values
        const minGap = 3.2 + (1 - stormLevel) * 11;
        const maxGap = 7.5 + (1 - stormLevel) * 18;
        nextLightningAt = minGap + Math.random() * (maxGap - minGap);
      }
    } else {
      nextLightningAt = Math.min(nextLightningAt, 3.0);
    }

    // Update flames
    const intensityBoost = 1 + pokeEnergy * 0.75;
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
      f.u += (f.vu + Math.sin(elapsed * f.wobble + f.phase) * 0.0085) * dt;
      f.v += f.vv * intensityBoost * (1 - lifeRatio * 0.25) * dt;
      // Gentle inward draft toward chimney flue
      f.u += (FIREBOX.cx - f.u) * dt * 1.45;
    }

    // Ambient ember spawning
    const ambientRate = 7 + pokeEnergy * 24;
    if (Math.random() < ambientRate * dt && embers.length < 140) {
      spawnEmber();
    }

    // Update embers
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.age += dt;
      if (e.age >= e.life) {
        embers.splice(i, 1);
        continue;
      }
      e.u += (e.vu + Math.sin(elapsed * 5.2 + e.phase) * e.sway) * dt;
      e.v += e.vv * dt;
      e.vu *= 1 - dt * 1.4;
      e.vv *= 1 - dt * 0.35;
    }

    // Update window rain streaks
    const activeRain = Math.floor(stormLevel * MAX_RAIN);
    const windSlant = 0.04 + stormLevel * 0.14;
    const speedMult = 0.6 + stormLevel * 1.25;
    for (let i = 0; i < activeRain; i++) {
      const r = rainStreaks[i];
      const win = WINDOWS[r.winIdx];
      r.v += r.speed * speedMult * dt;
      r.u -= r.speed * windSlant * dt;
      if (r.v > win.y1 + r.len) {
        r.v = win.y0 - Math.random() * 0.06;
        r.u = win.x0 + Math.random() * (win.x1 - win.x0 + 0.03);
      }
      if (r.u < win.x0 - 0.02) {
        r.u = win.x1 + Math.random() * 0.015;
      }
    }

    // Update slow glass droplets
    const activeDrops = Math.floor(stormLevel * glassDrops.length);
    for (let i = 0; i < activeDrops; i++) {
      const d = glassDrops[i];
      const win = WINDOWS[d.winIdx];
      const move = Math.sin(elapsed * 1.7 + d.stall) > -0.25 ? 1 : 0.12;
      d.v += d.speed * (0.45 + stormLevel) * move * dt;
      d.u += Math.sin(elapsed * 2.4 + d.wiggle) * 0.0018 * dt;
      if (d.v > win.y1) {
        d.v = win.y0 + Math.random() * 0.08;
        d.u = win.x0 + Math.random() * (win.x1 - win.x0);
      }
    }
  }

  // --- Rendering ---
  function drawWindowWeather() {
    const activeRain = Math.floor(stormLevel * MAX_RAIN);
    const activeDrops = Math.floor(stormLevel * glassDrops.length);
    const windSlant = 0.04 + stormLevel * 0.14;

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

      // Night sky gradient behind leaded glass (brooding storm indigo)
      const skyGrad = ctx.createLinearGradient(x, y, x, y + h);
      const flash =
        lightningWindow === -1 || lightningWindow === wIdx ? lightningAlpha : lightningAlpha * 0.35;
      const topR = Math.round(9 + flash * 125);
      const topG = Math.round(16 + flash * 145);
      const topB = Math.round(32 + flash * 175);
      const botR = Math.round(18 + flash * 90);
      const botG = Math.round(30 + flash * 110);
      const botB = Math.round(54 + flash * 135);
      skyGrad.addColorStop(0, `rgb(${topR}, ${topG}, ${topB})`);
      skyGrad.addColorStop(1, `rgb(${botR}, ${botG}, ${botB})`);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(x, y, w, h);

      // Subtle distant storm clouds drifting past
      const cloudDrift = (elapsed * (0.008 + stormLevel * 0.016)) % 1;
      const cloudGrad = ctx.createRadialGradient(
        x + w * (0.2 + cloudDrift * 0.6),
        y + h * 0.32,
        w * 0.05,
        x + w * (0.2 + cloudDrift * 0.6),
        y + h * 0.32,
        w * 0.9
      );
      cloudGrad.addColorStop(0, `rgba(110, 140, 185, ${0.06 + flash * 0.35})`);
      cloudGrad.addColorStop(1, "rgba(10, 16, 28, 0)");
      ctx.fillStyle = cloudGrad;
      ctx.fillRect(x, y, w, h);

      // Rain streaks slanting down the leaded panes
      if (activeRain > 0) {
        ctx.lineCap = "round";
        for (let i = 0; i < activeRain; i++) {
          const r = rainStreaks[i];
          if (r.winIdx !== wIdx) continue;
          const rx = nx(r.u);
          const ry = ny(r.v);
          const rLen = r.len * roomRect.h * (0.7 + stormLevel * 0.6);
          const dx = rLen * windSlant;
          const alpha = r.alpha * (0.35 + stormLevel * 0.65) + flash * 0.25;

          ctx.strokeStyle = `rgba(195, 220, 250, ${Math.min(0.85, alpha)})`;
          ctx.lineWidth = r.width;
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - dx, ry + rLen);
          ctx.stroke();
        }
      }

      // Slow glistening rain beads sliding down the glass
      if (activeDrops > 0) {
        for (let i = 0; i < activeDrops; i++) {
          const d = glassDrops[i];
          if (d.winIdx !== wIdx) continue;
          const dx = nx(d.u);
          const dy = ny(d.v);
          ctx.fillStyle = `rgba(210, 232, 255, ${0.22 + flash * 0.3})`;
          ctx.beginPath();
          ctx.ellipse(dx, dy, d.r * 0.75, d.r * 1.35, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  function drawFireboxBackdrop(flicker) {
    const x = nx(FIREBOX.x0 - 0.01);
    const y = ny(FIREBOX.y0 - 0.01);
    const w = (FIREBOX.x1 - FIREBOX.x0 + 0.02) * roomRect.w;
    const h = (FIREBOX.y1 - FIREBOX.y0 + 0.02) * roomRect.h;

    // Deep soot-dark firebox recess
    ctx.fillStyle = "#080403";
    ctx.fillRect(x, y, w, h);

    // Warm brick-back radiant glow inside the hearth
    const cx = nx(FIREBOX.cx);
    const cy = ny(FIREBOX.baseY - 0.075);
    const rad = roomRect.w * (0.11 + flicker * 0.014 + pokeEnergy * 0.028);
    const g = ctx.createRadialGradient(cx, cy, rad * 0.06, cx, cy, rad);
    g.addColorStop(0, `rgba(255, 160, 52, ${0.72 + pokeEnergy * 0.22})`);
    g.addColorStop(0.45, `rgba(185, 58, 12, ${0.42 + flicker * 0.1})`);
    g.addColorStop(1, "rgba(18, 6, 2, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);

    // Glowing coal bed underneath the wrought-iron grate
    const coalY = ny(FIREBOX.baseY - 0.008);
    const coalGrad = ctx.createRadialGradient(
      cx,
      coalY,
      roomRect.w * 0.008,
      cx,
      coalY,
      roomRect.w * 0.075
    );
    coalGrad.addColorStop(0, `rgba(255, 195, 78, ${0.85 + pokeEnergy * 0.15})`);
    coalGrad.addColorStop(0.55, `rgba(220, 68, 14, ${0.58 + flicker * 0.12})`);
    coalGrad.addColorStop(1, "rgba(40, 8, 2, 0)");
    ctx.fillStyle = coalGrad;
    ctx.beginPath();
    ctx.ellipse(cx, coalY, roomRect.w * 0.072, roomRect.h * 0.028, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawFlamesLayer(layer) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    for (let i = 0; i < flames.length; i++) {
      const f = flames[i];
      if (f.layer !== layer) continue;

      const t = f.age / f.life;
      const alpha = Math.sin(t * Math.PI) * (layer === 0 ? 0.78 : 0.62);
      if (alpha <= 0.01) continue;

      const px = nx(f.u);
      const py = ny(f.v);
      const r = f.radius * roomRect.w * (1 - t * 0.58) * (1 + pokeEnergy * 0.28);
      const stretchY = 1.65 + t * 1.15;

      ctx.save();
      ctx.translate(px, py);
      ctx.scale(1, stretchY);

      const grad = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
      if (t < 0.35) {
        grad.addColorStop(0, `rgba(255, 248, 212, ${alpha})`);
        grad.addColorStop(0.4, `rgba(255, 178, 56, ${alpha * 0.85})`);
        grad.addColorStop(0.75, `rgba(232, 76, 14, ${alpha * 0.45})`);
        grad.addColorStop(1, "rgba(140, 20, 0, 0)");
      } else {
        grad.addColorStop(0, `rgba(255, 212, 110, ${alpha * 0.9})`);
        grad.addColorStop(0.45, `rgba(242, 108, 20, ${alpha * 0.68})`);
        grad.addColorStop(0.8, `rgba(175, 36, 6, ${alpha * 0.3})`);
        grad.addColorStop(1, "rgba(80, 10, 0, 0)");
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawLogsSprite(flicker) {
    if (!logsLoaded) return;

    const targetW = (FIREBOX.x1 - FIREBOX.x0) * roomRect.w * 0.86;
    const aspect = logsImg.naturalHeight / logsImg.naturalWidth;
    const targetH = targetW * aspect;

    const shakeX = Math.sin(logShakePhase) * logShake * 3.5;
    const shakeRot = Math.sin(logShakePhase * 0.7) * logShake * 0.025;

    const cx = nx(FIREBOX.cx) + shakeX;
    const bottomY = ny(FIREBOX.baseY + 0.012);

    ctx.save();
    ctx.translate(cx, bottomY - targetH * 0.5);
    ctx.rotate(shakeRot);
    ctx.drawImage(logsImg, -targetW * 0.5, -targetH * 0.5, targetW, targetH);

    // Subtle warm firelight sheen on the logs
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createRadialGradient(0, targetH * 0.08, 2, 0, targetH * 0.08, targetW * 0.48);
    glow.addColorStop(0, `rgba(255, 130, 32, ${0.14 + flicker * 0.08 + pokeEnergy * 0.16})`);
    glow.addColorStop(1, "rgba(255, 90, 10, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(-targetW * 0.5, -targetH * 0.5, targetW, targetH);

    ctx.restore();
  }

  function drawEmbers() {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    for (let i = 0; i < embers.length; i++) {
      const e = embers[i];
      const t = e.age / e.life;
      const alpha = Math.sin(Math.min(1, t * 1.1) * Math.PI);
      if (alpha <= 0.01) continue;

      const x = nx(e.u);
      const y = ny(e.v);
      const radius = e.size * (1 - t * 0.45);

      ctx.fillStyle = `hsla(${e.hue}, 100%, ${65 + (1 - t) * 28}%, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawAtmosphericLighting(flicker) {
    // Warm firelight glow spilling across the carved walnut mantel, books, and parquet floor
    ctx.save();
    ctx.globalCompositeOperation = "screen";

    const cx = nx(FIREBOX.cx);
    const cy = ny(FIREBOX.baseY - 0.08);
    const outerR = roomRect.w * (0.46 + flicker * 0.03 + pokeEnergy * 0.06);
    const alpha = 0.20 + flicker * 0.06 + pokeEnergy * 0.11;

    const glow = ctx.createRadialGradient(cx, cy, roomRect.w * 0.03, cx, cy, outerR);
    glow.addColorStop(0, `rgba(255, 148, 48, ${alpha})`);
    glow.addColorStop(0.42, `rgba(218, 92, 22, ${alpha * 0.46})`);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, viewW, viewH);

    // Cool lightning bounce into the dark library when thunder flashes outside
    if (lightningAlpha > 0.04) {
      const flashAlpha = lightningAlpha * 0.18;
      ctx.fillStyle = `rgba(155, 192, 245, ${flashAlpha})`;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    ctx.restore();

    // Subtle cozy vignette
    const vig = ctx.createRadialGradient(
      viewW * 0.5,
      viewH * 0.56,
      Math.min(viewW, viewH) * 0.34,
      viewW * 0.5,
      viewH * 0.5,
      Math.max(viewW, viewH) * 0.78
    );
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(4, 2, 1, 0.44)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, viewW, viewH);
  }

  function render() {
    ctx.fillStyle = "#080504";
    ctx.fillRect(0, 0, viewW, viewH);

    // Smooth organic firelight flicker signal
    const flicker =
      0.5 +
      0.24 * Math.sin(elapsed * 7.3) +
      0.16 * Math.sin(elapsed * 13.1 + 1.4) +
      0.10 * Math.cos(elapsed * 21.7 + 0.5);

    // 1. Stormy night sky & rain streaks behind the leaded-glass window cutouts
    drawWindowWeather();

    // 2. Firebox recess, coal bed & back flames
    drawFireboxBackdrop(flicker);
    drawFlamesLayer(0);

    // 3. Firewood logs & wrought-iron andirons sprite
    drawLogsSprite(flicker);

    // 4. Front dancing flame licks & rising embers
    drawFlamesLayer(1);
    drawEmbers();

    // 5. Victorian library hearth cutout (opaque carved wood, books, brass tools, lead mullions)
    if (roomLoaded) {
      ctx.drawImage(roomImg, roomRect.x, roomRect.y, roomRect.w, roomRect.h);
    }

    // 6. Warm flickering firelight bounce & lightning reflection across the library
    drawAtmosphericLighting(flicker);
  }

  // Main animation loop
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

  // Gently hide the whisper hint after 7 seconds if not already dismissed
  setTimeout(() => {
    hint.classList.add("hidden");
  }, 7000);

  function syncAudioButton() {
    btnAudio.classList.toggle("is-active", audio.enabled);
    btnAudio.setAttribute("aria-pressed", String(audio.enabled));
  }

  async function ensureAudioOnFirstGesture() {
    if (!audio.enabled && !audio.userMuted) {
      await audio.enable(true);
      syncAudioButton();
    }
  }

  // Click / tap anywhere on the hearth canvas to poke the fire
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
    // Give a subtle distant rumble preview when dragged above 70%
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
      // Fullscreen may be unavailable in some mobile browsers
    }
    syncFullscreenButton();
  });

  document.addEventListener("fullscreenchange", syncFullscreenButton);

  // Keyboard shortcuts: Space to poke, M to mute/unmute, F for fullscreen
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
