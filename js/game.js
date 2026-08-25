// ===================== Zombie Survival 0.0.11 =====================
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const crosshair = document.getElementById('crosshair');
const pickupPrompt = document.getElementById('pickup-prompt');
const inventoryEl = document.getElementById('inventory');
const healthFill = document.getElementById('health-fill');
const healthText = document.getElementById('health-text');
const killsEl = document.getElementById('kills');
const ammoEl = document.getElementById('ammo');
const magEl = document.getElementById('mag');
const magSizeEl = document.getElementById('mag-size');
const waveEl = document.getElementById('wave');
const slotsEl = document.getElementById('slots');
const tooltipEl = document.getElementById('tooltip');
const deathScreen = document.getElementById('death-screen');
const deathKills = document.getElementById('death-kills');
const deathWave = document.getElementById('death-wave');
const restartBtn = document.getElementById('restart-btn');

// Отдельный слой темноты (не трогает сцену multiply'ем)
const darkCanvas = document.createElement('canvas');
const darkCtx = darkCanvas.getContext('2d');

let W, H;
function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
    darkCanvas.width = W;
    darkCanvas.height = H;
}
window.addEventListener('resize', resize);
resize();

// ===== Assets =====
const images = {};
const assetList = [
    { name: 'player', src: 'assets/player.png' },
    { name: 'zombie', src: 'assets/zombie.png' },
    { name: 'medkit', src: 'assets/medkit.png' },
    { name: 'ammo', src: 'assets/ammo.png' },
    { name: 'pistol', src: 'assets/pistol.png' },
    { name: 'avatar', src: 'assets/avatar.png' }
];
assetList.forEach(a => {
    const img = new Image();
    img.src = a.src;
    img.onerror = () => {};
    images[a.name] = img;
});

// ===== Web Audio =====
let audioCtx = null;
function ensureAudio() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
}

function playGunshot() {
    try {
        const ctxA = ensureAudio();
        const now = ctxA.currentTime;
        const bufferSize = ctxA.sampleRate * 0.15;
        const buffer = ctxA.createBuffer(1, bufferSize, ctxA.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufferSize, 2.5);
        }
        const noise = ctxA.createBufferSource();
        noise.buffer = buffer;
        const noiseFilter = ctxA.createBiquadFilter();
        noiseFilter.type = 'bandpass';
        noiseFilter.frequency.value = 800;
        noiseFilter.Q.value = 0.8;
        const noiseGain = ctxA.createGain();
        noiseGain.gain.setValueAtTime(0.9, now);
        noiseGain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
        noise.connect(noiseFilter);
        noiseFilter.connect(noiseGain);
        noiseGain.connect(ctxA.destination);
        noise.start(now);
        noise.stop(now + 0.15);

        const osc = ctxA.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(120, now);
        osc.frequency.exponentialRampToValueAtTime(40, now + 0.08);
        const oscGain = ctxA.createGain();
        oscGain.gain.setValueAtTime(0.45, now);
        oscGain.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
        osc.connect(oscGain);
        oscGain.connect(ctxA.destination);
        osc.start(now);
        osc.stop(now + 0.12);
    } catch (e) {}
}

// Стартовая фраза Леона (один раз)
const introVoice = new Audio('assets/intro.mp3');
introVoice.volume = 0.85;
let introPlayed = false;

function playIntroLine() {
    if (introPlayed) return;
    introPlayed = true;
    const dialogueEl = document.getElementById('dialogue');
    const dialogueText = document.getElementById('dialogue-text');
    if (dialogueText) {
        dialogueText.textContent = 'Ну идите сюда, дегенераты, спиртовые мелиораторы.';
    }
    if (dialogueEl) {
        dialogueEl.classList.remove('hidden');
        // скрыть через ~5 сек после старта показа
        setTimeout(() => {
            dialogueEl.classList.add('hidden');
        }, 5500);
    }
    try {
        ensureAudio();
        introVoice.currentTime = 0;
        introVoice.play().catch(() => {});
    } catch (e) {}
}

// ===== Item defs =====
const ITEM_DEFS = {
    pistol: {
        name: 'Пистолет',
        stats: 'Урон: 1\nОбойма: 10\nСкорострельность: средняя\nПерезарядка: R',
        hint: 'R — перезарядить'
    },
    medkit: {
        name: 'Аптечка',
        stats: 'Восстанавливает +40 HP',
        hint: 'R — использовать'
    },
    ammo: {
        name: 'Патроны',
        stats: 'Резерв боеприпасов',
        hint: 'Синхронизировано с резервом'
    }
};

// ===== Game State =====
const player = {
    x: 0, y: 0,
    angle: Math.PI / 2,
    targetAngle: Math.PI / 2,
    speed: 3.2,
    radius: 28,
    health: 100,
    maxHealth: 100,
    ammo: 20,
    mag: 10,
    magSize: 10,
    flash: 0,
    reloading: false,
    reloadTimer: 0,
    shotCooldown: 0,      // ограничение скорострельности
    fireRate: 14,         // кадров между выстрелами (~4.3 выстр/сек)
    inventory: [
        { id: 'pistol', name: 'Пистолет', count: 1, icon: 'pistol' }
    ]
};

let kills = 0;
let inventoryOpen = false;
let gameOver = false;
let deathFade = 0;        // 0..1 for canvas fade
let mouseX = 0, mouseY = 0;
const keys = {};
let nearItem = null;
let hoveredSlotIndex = -1;
let zombieSoundTimer = 0;

const MAP_SIZE = 2400;

// Light radii (world pixels)
const AMBIENT_LIGHT_R = 160;
const FLASHLIGHT_LEN = 400;
const FLASHLIGHT_HALF_ANGLE = 0.45;
const FLASHLIGHT_ORIGIN = 40; // источник света спереди героя

// Obstacles
const bins = [];
for (let i = 0; i < 28; i++) {
    bins.push({
        x: (Math.random() - 0.5) * MAP_SIZE * 0.85,
        y: (Math.random() - 0.5) * MAP_SIZE * 0.85,
        r: 22 + Math.random() * 10
    });
}

// Ground items
const groundItems = [];
function spawnItem(type, x, y) {
    groundItems.push({ type, x, y, r: 20 });
}
for (let i = 0; i < 10; i++) {
    const t = Math.random() < 0.45 ? 'medkit' : 'ammo';
    spawnItem(t, (Math.random() - 0.5) * MAP_SIZE * 0.7, (Math.random() - 0.5) * MAP_SIZE * 0.7);
}

// Zombies + waves
const zombies = [];
let wave = 1;
let waveZombiesLeft = 5;
let waveSpawnCooldown = 0;
let betweenWaves = false;
let betweenWavesTimer = 0;

function spawnZombie() {
    const side = Math.floor(Math.random() * 4);
    let x, y;
    const margin = 100;
    if (side === 0) { x = (Math.random() - 0.5) * MAP_SIZE; y = -MAP_SIZE / 2 - margin; }
    else if (side === 1) { x = MAP_SIZE / 2 + margin; y = (Math.random() - 0.5) * MAP_SIZE; }
    else if (side === 2) { x = (Math.random() - 0.5) * MAP_SIZE; y = MAP_SIZE / 2 + margin; }
    else { x = -MAP_SIZE / 2 - margin; y = (Math.random() - 0.5) * MAP_SIZE; }

    const hpBonus = Math.floor((wave - 1) / 2);
    let speed = 0.95 + Math.random() * 0.45 + wave * 0.04;
    let isFast = false;

    // с 3-й волны ~22% зомби — в 4 раза быстрее
    if (wave >= 3 && Math.random() < 0.22) {
        speed *= 4;
        isFast = true;
    }

    zombies.push({
        x, y,
        speed,
        isFast,
        radius: 26,
        hp: 2 + hpBonus,
        maxHp: 2 + hpBonus,
        angle: 0,
        soundCooldown: 0
    });
}

const bullets = [];
const particles = [];

function spawnBlood(x, y, amount = 8) {
    for (let i = 0; i < amount; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 1.5 + Math.random() * 4;
        particles.push({
            x, y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            life: 25 + Math.random() * 30,
            maxLife: 55,
            size: 2 + Math.random() * 4,
            color: Math.random() > 0.3 ? '#8b0000' : '#c41e3a'
        });
    }
}

function syncAmmoInventory() {
    const ammoItem = player.inventory.find(it => it.id === 'ammo');
    if (player.ammo <= 0) {
        if (ammoItem) {
            const idx = player.inventory.indexOf(ammoItem);
            if (idx > -1) player.inventory.splice(idx, 1);
        }
    } else {
        if (ammoItem) {
            ammoItem.count = player.ammo;
        } else {
            player.inventory.push({
                id: 'ammo', name: 'Патроны', count: player.ammo, icon: 'ammo'
            });
        }
    }
    if (inventoryOpen) updateInventoryUI();
}

// ===== Input =====
window.addEventListener('keydown', e => {
    if (gameOver) return;
    keys[e.code] = true;
    ensureAudio();

    if (e.code === 'KeyE') {
        e.preventDefault();
        if (nearItem && !inventoryOpen) pickupItem(nearItem);
        else toggleInventory();
    }
    if (e.code === 'KeyR') {
        e.preventDefault();
        if (inventoryOpen) useHoveredItem();
        else startReload();
    }
    if (e.code === 'Space') {
        e.preventDefault();
        shoot();
    }
});
window.addEventListener('keyup', e => keys[e.code] = false);

window.addEventListener('mousemove', e => {
    mouseX = e.clientX;
    mouseY = e.clientY;
    if (!inventoryOpen && !gameOver) {
        crosshair.style.left = mouseX + 'px';
        crosshair.style.top = mouseY + 'px';
    }
    if (inventoryOpen && !tooltipEl.classList.contains('hidden')) {
        tooltipEl.style.left = (mouseX + 16) + 'px';
        tooltipEl.style.top = (mouseY + 16) + 'px';
    }
});

window.addEventListener('mousedown', () => ensureAudio(), { once: true });

restartBtn.addEventListener('click', () => {
    location.reload();
});

// ===== Core =====
function toggleInventory() {
    if (gameOver) return;
    inventoryOpen = !inventoryOpen;
    if (inventoryOpen) {
        inventoryEl.classList.remove('hidden');
        document.body.classList.add('inventory-open');
        syncAmmoInventory();
        updateInventoryUI();
    } else {
        inventoryEl.classList.add('hidden');
        document.body.classList.remove('inventory-open');
        hideTooltip();
        hoveredSlotIndex = -1;
    }
}

function shoot() {
    if (inventoryOpen || player.reloading || gameOver) return;
    if (player.shotCooldown > 0) return;
    if (player.mag <= 0) {
        startReload();
        return;
    }
    player.mag--;
    player.shotCooldown = player.fireRate;
    updateAmmoUI();
    player.flash = 12;
    playGunshot();

    const dx = Math.cos(player.angle);
    const dy = Math.sin(player.angle);
    bullets.push({
        x: player.x + dx * 38,
        y: player.y + dy * 38,
        vx: dx * 18,
        vy: dy * 18,
        life: 40
    });
}

function startReload() {
    if (player.reloading || player.mag >= player.magSize || player.ammo <= 0 || gameOver) return;
    player.reloading = true;
    player.reloadTimer = 45;
}

function finishReload() {
    const need = player.magSize - player.mag;
    const take = Math.min(need, player.ammo);
    player.mag += take;
    player.ammo -= take;
    player.reloading = false;
    updateAmmoUI();
    syncAmmoInventory();
}

function updateAmmoUI() {
    magEl.textContent = player.mag;
    magSizeEl.textContent = player.magSize;
    ammoEl.textContent = player.ammo;
}

function addToInventory(id, count = 1) {
    if (id === 'ammo') return;
    const existing = player.inventory.find(it => it.id === id);
    if (existing && id !== 'pistol') {
        existing.count += count;
    } else if (!existing) {
        const def = ITEM_DEFS[id] || { name: id };
        player.inventory.push({ id, name: def.name || id, count, icon: id });
    }
    if (inventoryOpen) updateInventoryUI();
}

function pickupItem(item) {
    if (item.type === 'medkit') {
        addToInventory('medkit', 1);
    } else if (item.type === 'ammo') {
        player.ammo += 12;
        updateAmmoUI();
        syncAmmoInventory();
    }
    const idx = groundItems.indexOf(item);
    if (idx > -1) groundItems.splice(idx, 1);
    nearItem = null;
    pickupPrompt.classList.add('hidden');
}

function useHoveredItem() {
    if (hoveredSlotIndex < 0) return;
    const it = player.inventory[hoveredSlotIndex];
    if (!it) return;
    if (it.id === 'medkit' && it.count > 0) {
        player.health = Math.min(player.maxHealth, player.health + 40);
        updateHealthUI();
        it.count--;
        if (it.count <= 0) {
            player.inventory.splice(hoveredSlotIndex, 1);
            hoveredSlotIndex = -1;
            hideTooltip();
        }
        updateInventoryUI();
    } else if (it.id === 'pistol') {
        startReload();
    }
}

function updateHealthUI() {
    const pct = (player.health / player.maxHealth) * 100;
    healthFill.style.width = pct + '%';
    healthText.textContent = Math.ceil(player.health) + ' / ' + player.maxHealth;
}

function showTooltip(item, mx, my) {
    const def = ITEM_DEFS[item.id] || { name: item.name, stats: '', hint: '' };
    let html = `<div class="tt-name">${def.name}</div>`;
    if (item.count > 1) html += `<div class="tt-stat">Количество: ${item.count}</div>`;
    if (def.stats) html += `<div class="tt-stat">${def.stats}</div>`;
    if (item.id === 'pistol') {
        html += `<div class="tt-stat">В обойме: ${player.mag}/${player.magSize}</div>`;
        html += `<div class="tt-stat">Резерв: ${player.ammo}</div>`;
    }
    if (item.id === 'ammo') html += `<div class="tt-stat">Резерв: ${player.ammo}</div>`;
    if (def.hint) html += `<div class="tt-hint">${def.hint}</div>`;
    tooltipEl.innerHTML = html;
    tooltipEl.classList.remove('hidden');
    tooltipEl.style.left = (mx + 16) + 'px';
    tooltipEl.style.top = (my + 16) + 'px';
}

function hideTooltip() {
    tooltipEl.classList.add('hidden');
}

function updateInventoryUI() {
    slotsEl.innerHTML = '';
    for (let i = 0; i < 8; i++) {
        const slot = document.createElement('div');
        slot.className = 'slot';
        slot.dataset.index = i;
        if (player.inventory[i]) {
            const it = player.inventory[i];
            const img = document.createElement('img');
            img.src = `assets/${it.icon}.png`;
            img.onerror = () => { img.style.display = 'none'; };
            slot.appendChild(img);
            if (it.count > 1) {
                const c = document.createElement('span');
                c.className = 'count';
                c.textContent = it.count;
                slot.appendChild(c);
            }
            slot.addEventListener('mouseenter', (ev) => {
                hoveredSlotIndex = i;
                slot.classList.add('selected');
                showTooltip(it, ev.clientX, ev.clientY);
            });
            slot.addEventListener('mousemove', (ev) => {
                if (!tooltipEl.classList.contains('hidden')) {
                    tooltipEl.style.left = (ev.clientX + 16) + 'px';
                    tooltipEl.style.top = (ev.clientY + 16) + 'px';
                }
            });
            slot.addEventListener('mouseleave', () => {
                if (hoveredSlotIndex === i) {
                    hoveredSlotIndex = -1;
                    hideTooltip();
                }
                slot.classList.remove('selected');
            });
        }
        slotsEl.appendChild(slot);
    }
}

function moveZombie(z) {
    const dx = player.x - z.x;
    const dy = player.y - z.y;
    const dist = Math.hypot(dx, dy) || 1;
    const stopDist = z.radius + player.radius - 2;

    // если уже вплотную — стоим спокойно, только смотрим на игрока
    if (dist <= stopDist) {
        z.angle = Math.atan2(dy, dx);
        return;
    }

    let vx = (dx / dist) * z.speed;
    let vy = (dy / dist) * z.speed;

    for (const b of bins) {
        const bx = z.x - b.x;
        const by = z.y - b.y;
        const d = Math.hypot(bx, by);
        if (d < b.r + z.radius + 25 && d > 0.1) {
            const push = (b.r + z.radius + 25 - d) * 0.08;
            vx += (bx / d) * push;
            vy += (by / d) * push;
        }
    }

    z.x += vx;
    z.y += vy;
    z.angle = Math.atan2(vy, vx);
}

function triggerGameOver() {
    if (gameOver) return;
    gameOver = true;
    inventoryOpen = false;
    inventoryEl.classList.add('hidden');
    document.body.classList.remove('inventory-open');
    hideTooltip();
    pickupPrompt.classList.add('hidden');
    crosshair.style.display = 'none';

    deathKills.textContent = kills;
    deathWave.textContent = wave;
    deathScreen.classList.remove('hidden');
    // плавное появление через CSS
    requestAnimationFrame(() => {
        deathScreen.classList.add('visible');
    });
}

// ===== Drawing helpers =====
function drawPlayerSprite() {
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(player.angle - Math.PI / 2);
    const pImg = images.player;
    if (pImg && pImg.complete && pImg.naturalWidth) {
        ctx.drawImage(pImg, -45, -45, 90, 90);
    } else {
        ctx.fillStyle = '#4a7ab0';
        ctx.fillRect(-32, -32, 64, 64);
        ctx.fillStyle = '#2a4a70';
        ctx.fillRect(-12, -30, 24, 18);
        ctx.strokeStyle = '#9ec8f0';
        ctx.lineWidth = 2;
        ctx.strokeRect(-32, -32, 64, 64);
    }
    if (player.flash > 0) {
        const t = player.flash / 12;
        ctx.globalAlpha = t * 0.95;
        const gradient = ctx.createRadialGradient(0, 42, 2, 0, 42, 28);
        gradient.addColorStop(0, '#ffffff');
        gradient.addColorStop(0.3, '#ffee88');
        gradient.addColorStop(1, 'rgba(255, 180, 0, 0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(0, 42, 28, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
    }
    ctx.restore();
}

function drawBulletsWorld() {
    bullets.forEach(b => {
        ctx.strokeStyle = '#ffe566';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.shadowColor = '#ffcc00';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - b.vx * 0.7, b.y - b.vy * 0.7);
        ctx.stroke();
        ctx.shadowBlur = 0;
    });
}

// ===== Drawing =====
function drawWorld() {
    // --- 1. Полная сцена (все объекты видны, свет потом затемнит) ---
    ctx.save();
    ctx.translate(W / 2 - player.x, H / 2 - player.y);

    // фон ночи (ночная палитра)
    ctx.fillStyle = '#1a2838';
    ctx.fillRect(-MAP_SIZE / 2 - 200, -MAP_SIZE / 2 - 200, MAP_SIZE + 400, MAP_SIZE + 400);

    ctx.fillStyle = '#1e3024';
    for (let i = 0; i < 500; i++) {
        const gx = (Math.sin(i * 12.3) * 0.5 + 0.5) * MAP_SIZE - MAP_SIZE / 2;
        const gy = (Math.cos(i * 7.7) * 0.5 + 0.5) * MAP_SIZE - MAP_SIZE / 2;
        ctx.fillRect(gx, gy, 8 + (i % 5), 8 + (i % 4));
    }

    ctx.fillStyle = '#222830';
    ctx.fillRect(-80, -MAP_SIZE / 2, 160, MAP_SIZE);
    ctx.fillRect(-MAP_SIZE / 2, -80, MAP_SIZE, 160);

    ctx.strokeStyle = '#3a4450';
    ctx.lineWidth = 3;
    ctx.setLineDash([40, 30]);
    ctx.beginPath();
    ctx.moveTo(0, -MAP_SIZE / 2);
    ctx.lineTo(0, MAP_SIZE / 2);
    ctx.moveTo(-MAP_SIZE / 2, 0);
    ctx.lineTo(MAP_SIZE / 2, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    bins.forEach(b => {
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = '#1c2028';
        ctx.fill();
        ctx.strokeStyle = '#3a4250';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(b.x, b.y - b.r * 0.3, b.r * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = '#282e38';
        ctx.fill();
    });

    // предметы — яркие, light-map их правильно затемнит вне луча
    groundItems.forEach(it => {
        const img = images[it.type];
        if (img && img.complete && img.naturalWidth) {
            ctx.drawImage(img, it.x - 30, it.y - 30, 60, 60);
        } else {
            ctx.fillStyle = it.type === 'medkit' ? '#e04060' : '#e0c040';
            ctx.fillRect(it.x - 18, it.y - 18, 36, 36);
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 1;
            ctx.strokeRect(it.x - 18, it.y - 18, 36, 36);
        }
    });

    particles.forEach(p => {
        const alpha = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.globalAlpha = 1;

    // зомби — полная непрозрачность; видимость даёт только свет
    zombies.forEach(z => {
        ctx.save();
        ctx.translate(z.x, z.y);
        ctx.rotate(z.angle - Math.PI / 2);
        const img = images.zombie;
        if (img && img.complete && img.naturalWidth) {
            ctx.drawImage(img, -40, -40, 80, 80);
        } else {
            ctx.fillStyle = z.isFast ? '#8a4040' : '#4a6a4a';
            ctx.fillRect(-30, -30, 60, 60);
            ctx.fillStyle = z.isFast ? '#5a2020' : '#2a3a2a';
            ctx.fillRect(-12, -28, 24, 18);
        }
        ctx.restore();
    });

    drawBulletsWorld();
    drawPlayerSprite();

    ctx.restore(); // camera

    // --- 2. Слой темноты на ОТДЕЛЬНОМ canvas (сцена не портится) ---
    if (W > 0 && H > 0) {
        const sx = W / 2;
        const sy = H / 2;
        const ang = player.angle;
        const ox = sx + Math.cos(ang) * FLASHLIGHT_ORIGIN;
        const oy = sy + Math.sin(ang) * FLASHLIGHT_ORIGIN;
        const leftAng = ang - FLASHLIGHT_HALF_ANGLE;
        const rightAng = ang + FLASHLIGHT_HALF_ANGLE;

        const dc = darkCtx;
        dc.clearRect(0, 0, W, H);

        // тьма (не 100% — слабые силуэты)
        dc.fillStyle = 'rgba(4, 8, 18, 0.78)';
        dc.fillRect(0, 0, W, H);

        // вырезаем свет
        dc.globalCompositeOperation = 'destination-out';

        // ambient вокруг героя
        const amb = dc.createRadialGradient(sx, sy, 5, sx, sy, AMBIENT_LIGHT_R);
        amb.addColorStop(0, 'rgba(0,0,0,1)');
        amb.addColorStop(0.35, 'rgba(0,0,0,0.9)');
        amb.addColorStop(0.7, 'rgba(0,0,0,0.4)');
        amb.addColorStop(1, 'rgba(0,0,0,0)');
        dc.fillStyle = amb;
        dc.beginPath();
        dc.arc(sx, sy, AMBIENT_LIGHT_R, 0, Math.PI * 2);
        dc.fill();

        // конус фонарика (источник спереди)
        dc.beginPath();
        dc.moveTo(ox, oy);
        dc.arc(ox, oy, FLASHLIGHT_LEN, leftAng, rightAng);
        dc.closePath();
        const cone = dc.createRadialGradient(ox, oy, 8, ox, oy, FLASHLIGHT_LEN);
        cone.addColorStop(0, 'rgba(0,0,0,1)');
        cone.addColorStop(0.25, 'rgba(0,0,0,0.92)');
        cone.addColorStop(0.55, 'rgba(0,0,0,0.5)');
        cone.addColorStop(0.85, 'rgba(0,0,0,0.15)');
        cone.addColorStop(1, 'rgba(0,0,0,0)');
        dc.fillStyle = cone;
        dc.fill();

        // мягкий край
        const tipX = ox + Math.cos(ang) * FLASHLIGHT_LEN * 0.88;
        const tipY = oy + Math.sin(ang) * FLASHLIGHT_LEN * 0.88;
        const tipR = Math.max(50, FLASHLIGHT_LEN * Math.tan(FLASHLIGHT_HALF_ANGLE) * 1.1);
        const tip = dc.createRadialGradient(tipX, tipY, 0, tipX, tipY, tipR);
        tip.addColorStop(0, 'rgba(0,0,0,0.55)');
        tip.addColorStop(1, 'rgba(0,0,0,0)');
        dc.fillStyle = tip;
        dc.beginPath();
        dc.arc(tipX, tipY, tipR, 0, Math.PI * 2);
        dc.fill();

        if (player.flash > 0) {
            const ft = player.flash / 12;
            const fx = ox + Math.cos(ang) * 18;
            const fy = oy + Math.sin(ang) * 18;
            const fl = dc.createRadialGradient(fx, fy, 0, fx, fy, 80 + 60 * ft);
            fl.addColorStop(0, `rgba(0,0,0,${0.95 * ft})`);
            fl.addColorStop(1, 'rgba(0,0,0,0)');
            dc.fillStyle = fl;
            dc.beginPath();
            dc.arc(fx, fy, 80 + 60 * ft, 0, Math.PI * 2);
            dc.fill();
        }

        dc.globalCompositeOperation = 'source-over';

        // кладём тьму поверх сцены — в «дырках» видны зомби, лут, герой
        ctx.drawImage(darkCanvas, 0, 0);

        // лёгкий тёплый оттенок луча (очень слабый)
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.10;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.arc(ox, oy, FLASHLIGHT_LEN, leftAng, rightAng);
        ctx.closePath();
        const glow = ctx.createRadialGradient(ox, oy, 0, ox, oy, FLASHLIGHT_LEN);
        glow.addColorStop(0, 'rgba(255,240,200,0.45)');
        glow.addColorStop(0.5, 'rgba(255,210,140,0.15)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.restore();
    }

    // Low HP vignette
    if (player.health < 50 && !gameOver) {
        const intensity = Math.min(1, (50 - player.health) / 50);
        const grd = ctx.createRadialGradient(
            W / 2, H / 2, Math.min(W, H) * 0.2,
            W / 2, H / 2, Math.max(W, H) * 0.72
        );
        grd.addColorStop(0, 'rgba(0,0,0,0)');
        grd.addColorStop(0.4, `rgba(30,0,0,${0.12 * intensity})`);
        grd.addColorStop(0.7, `rgba(60,0,0,${0.35 * intensity})`);
        grd.addColorStop(1, `rgba(90,0,0,${0.75 * intensity})`);
        ctx.fillStyle = grd;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = `rgba(120, 0, 0, ${0.25 * intensity})`;
        const edge = Math.max(40, Math.min(W, H) * 0.08);
        ctx.fillRect(0, 0, W, edge);
        ctx.fillRect(0, H - edge, W, edge);
        ctx.fillRect(0, 0, edge, H);
        ctx.fillRect(W - edge, 0, edge, H);
    }

    // Reload bar
    if (player.reloading && !gameOver) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(W / 2 - 60, H - 80, 120, 18);
        ctx.fillStyle = '#c9a227';
        const pct = 1 - (player.reloadTimer / 45);
        ctx.fillRect(W / 2 - 58, H - 78, 116 * pct, 14);
        ctx.fillStyle = '#ddd';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('ПЕРЕЗАРЯДКА', W / 2, H - 66);
    }

    // Death fade
    if (gameOver && deathFade < 1) {
        deathFade = Math.min(1, deathFade + 0.012);
    }
    if (deathFade > 0) {
        ctx.fillStyle = `rgba(0,0,0,${deathFade * 0.5})`;
        ctx.fillRect(0, 0, W, H);
    }
}

// ===== Update =====
function update(dt) {
    if (player.flash > 0) player.flash--;
    if (player.shotCooldown > 0) player.shotCooldown--;

    if (player.reloading) {
        player.reloadTimer--;
        if (player.reloadTimer <= 0) finishReload();
    }

    for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.94;
        p.vy *= 0.94;
        p.life--;
        if (p.life <= 0) particles.splice(i, 1);
    }

    if (gameOver || inventoryOpen) return;

    // movement
    let mx = 0, my = 0;
    if (keys['KeyW'] || keys['ArrowUp']) my -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) my += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) mx -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) mx += 1;

    if (mx || my) {
        const len = Math.hypot(mx, my);
        mx /= len; my /= len;
        player.x += mx * player.speed;
        player.y += my * player.speed;
        player.x = Math.max(-MAP_SIZE / 2 + 40, Math.min(MAP_SIZE / 2 - 40, player.x));
        player.y = Math.max(-MAP_SIZE / 2 + 40, Math.min(MAP_SIZE / 2 - 40, player.y));

        bins.forEach(b => {
            const dx = player.x - b.x;
            const dy = player.y - b.y;
            const d = Math.hypot(dx, dy);
            const minD = player.radius + b.r;
            if (d < minD && d > 0.01) {
                const push = (minD - d) / d;
                player.x += dx * push;
                player.y += dy * push;
            }
        });
    }

    // aim
    const worldMouseX = mouseX - W / 2 + player.x;
    const worldMouseY = mouseY - H / 2 + player.y;
    player.targetAngle = Math.atan2(worldMouseY - player.y, worldMouseX - player.x);
    let diff = player.targetAngle - player.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    player.angle += diff * 0.18;

    // bullets
    for (let i = bullets.length - 1; i >= 0; i--) {
        const b = bullets[i];
        b.x += b.vx;
        b.y += b.vy;
        b.life--;
        if (b.life <= 0) {
            bullets.splice(i, 1);
            continue;
        }
        for (let j = zombies.length - 1; j >= 0; j--) {
            const z = zombies[j];
            if (Math.hypot(b.x - z.x, b.y - z.y) < z.radius + 8) {
                z.hp--;
                spawnBlood(b.x, b.y, 6);
                bullets.splice(i, 1);
                if (z.hp <= 0) {
                    spawnBlood(z.x, z.y, 14);
                    zombies.splice(j, 1);
                    kills++;
                    killsEl.textContent = kills;
                    if (Math.random() < 0.18) {
                        spawnItem(Math.random() < 0.4 ? 'medkit' : 'ammo', z.x, z.y);
                    }
                }
                break;
            }
        }
    }

    // zombies
    let touching = 0;
    let closestDist = Infinity;
    zombies.forEach(z => {
        moveZombie(z);
        const d = Math.hypot(z.x - player.x, z.y - player.y);
        if (d < closestDist) closestDist = d;
        if (d < z.radius + player.radius - 4) touching++;

    });

    if (touching > 0) {
        player.health -= 0.32 * touching;
        if (player.health <= 0) {
            player.health = 0;
            updateHealthUI();
            triggerGameOver();
            return;
        }
        updateHealthUI();
        if (Math.random() < 0.15) spawnBlood(player.x, player.y, 3);
    }

    // near item
    nearItem = null;
    for (const it of groundItems) {
        if (Math.hypot(it.x - player.x, it.y - player.y) < 55) {
            nearItem = it;
            break;
        }
    }
    pickupPrompt.classList.toggle('hidden', !nearItem);

    // Waves
    if (betweenWaves) {
        betweenWavesTimer--;
        if (betweenWavesTimer <= 0) {
            betweenWaves = false;
            wave++;
            waveEl.textContent = wave;
            waveZombiesLeft = 4 + wave * 2;
            waveSpawnCooldown = 0;
        }
    } else {
        if (waveZombiesLeft > 0) {
            waveSpawnCooldown--;
            if (waveSpawnCooldown <= 0 && zombies.length < 12 + wave) {
                spawnZombie();
                waveZombiesLeft--;
                waveSpawnCooldown = Math.max(25, 55 - wave * 3);
            }
        } else if (zombies.length === 0) {
            betweenWaves = true;
            betweenWavesTimer = 180;
        }
    }
}

// ===== Loop =====
let last = performance.now();
function loop(now) {
    const dt = Math.min(32, now - last);
    last = now;
    update(dt);
    ctx.clearRect(0, 0, W, H);
    drawWorld();
    requestAnimationFrame(loop);
}

// init
player.x = 0;
player.y = 0;
updateHealthUI();
updateAmmoUI();
syncAmmoInventory();
updateInventoryUI();
waveEl.textContent = wave;

for (let i = 0; i < 3; i++) {
    spawnZombie();
    waveZombiesLeft--;
}

// Стартовая реплика: показываем текст сразу, звук — после первого клика/клавиши (политика браузеров)
playIntroLine();
const unlockIntroAudio = () => {
    ensureAudio();
    if (introVoice && introVoice.paused && introPlayed) {
        introVoice.play().catch(() => {});
    }
    window.removeEventListener('pointerdown', unlockIntroAudio);
    window.removeEventListener('keydown', unlockIntroAudio);
};
window.addEventListener('pointerdown', unlockIntroAudio);
window.addEventListener('keydown', unlockIntroAudio);

requestAnimationFrame(loop);
console.log('%c Zombie Survival 0.0.11', 'color:#c41e3a; font-size:14px');
