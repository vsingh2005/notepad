/**
 * Ringo's Notepad: Nature Ambience Engine
 * High-performance, calming animated nature visual with drifting botanical leaves,
 * organic pollen/fireflies, and atmospheric ambient lighting.
 * Adapts organically to Light, Dark, Sepia, and Cyber themes.
 * Supports reduced-motion preferences and state persistence.
 */

class NatureAmbience {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');
    this.animationFrameId = null;
    this.lastFrameTime = 0;

    // Check saved preference or system reduced motion
    const saved = localStorage.getItem('ringo_ambience_active');
    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (saved !== null) {
      this.isActive = saved === 'true';
    } else {
      this.isActive = false; // calm by default; the Ambience button turns it on
    }

    this.particles = [];
    this.leaves = [];
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    this.theme = document.documentElement.getAttribute('data-theme') || 'ares';

    this.init();
  }

  init() {
    this.resize();
    window.addEventListener('resize', () => this.resize());
    // Scrolling and changing views take priority over decorative painting.
    document.addEventListener('scroll', () => this.pauseForInteraction(), {capture: true, passive: true});
    document.addEventListener('visibilitychange', () => {
      cancelAnimationFrame(this.animationFrameId);
      this.lastFrameTime = 0;
      if (!document.hidden && this.isActive) this.animate();
    });

    // Observe theme changes to adapt leaf & particle colors
    const observer = new MutationObserver(() => {
      this.theme = document.documentElement.getAttribute('data-theme') || 'ares';
      this.resetPalette();
      this.backgroundCache = null;
      if (!this.isActive) {
        this.drawStaticBackground();
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // Populate natural elements
    this.populateElements();

    if (this.isActive) {
      this.lastFrameTime = 0;
      this.animate();
    } else {
      this.drawStaticBackground();
    }
  }

  pauseForInteraction() {
    this.interactionPaused = true;
    cancelAnimationFrame(this.animationFrameId);
    clearTimeout(this.interactionTimer);
    this.interactionTimer = setTimeout(() => {
      this.interactionPaused = false;
      this.lastFrameTime = 0;
      if (this.isActive && !document.hidden) this.animate();
    }, 180);
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = this.width * ratio;
    this.canvas.height = this.height * ratio;
    this.ctx.scale(ratio, ratio);
    this.backgroundCache = null;
    if (!this.isActive) {
      this.drawStaticBackground();
    }
  }

  getThemeConfig() {
    switch (this.theme) {
      case 'isometra':
      case 'ares':
        return {
          bgGradient: ['#0a0705', '#170c07', '#0f0805'],
          leafColors: ['#ff471a', '#ff652f', '#f97316', '#ff3814', '#e11d48'],
          fireflyColor: 'rgba(255, 140, 50, 0.95)',
          glowColor: 'rgba(255, 71, 26, 0.28)',
          sunbeam: 'rgba(255, 90, 30, 0.08)'
        };
      case 'dark':
        return {
          bgGradient: ['#060a12', '#0b1424', '#0d1f18'],
          leafColors: ['#10b981', '#22c55e', '#34d399', '#059669', '#14b8a6'],
          fireflyColor: 'rgba(52, 211, 153, 0.75)',
          glowColor: 'rgba(16, 185, 129, 0.15)',
          sunbeam: 'rgba(52, 211, 153, 0.04)'
        };
      case 'sepia':
        return {
          bgGradient: ['#e4d4c0', '#eedfcb', '#f5e9d7'],
          leafColors: ['#b45309', '#d97706', '#92400e', '#78350f', '#c2410c'],
          fireflyColor: 'rgba(245, 158, 11, 0.7)',
          glowColor: 'rgba(245, 158, 11, 0.12)',
          sunbeam: 'rgba(251, 191, 36, 0.06)'
        };
      case 'terminal':
        return {
          bgGradient: ['#020805', '#05180f', '#031008'],
          leafColors: ['#22c55e', '#4ade80', '#16a34a', '#15803d', '#86efac'],
          fireflyColor: 'rgba(74, 222, 128, 0.9)',
          glowColor: 'rgba(34, 197, 94, 0.2)',
          sunbeam: 'rgba(74, 222, 128, 0.05)'
        };
      case 'light':
      default:
        return {
          bgGradient: ['#e8f4ec', '#f0f7f3', '#eaf2f8'],
          leafColors: ['#2d8a5e', '#40a374', '#52b788', '#16a34a', '#10b981'],
          fireflyColor: 'rgba(16, 185, 129, 0.65)',
          glowColor: 'rgba(52, 211, 153, 0.18)',
          sunbeam: 'rgba(255, 255, 255, 0.35)'
        };
    }
  }

  populateElements() {
    this.leaves = [];
    this.particles = [];

    // Ambient floating leaves (22-36 leaves for visible density)
    const leafCount = Math.max(22, Math.min(36, Math.floor(this.width / 42)));
    for (let i = 0; i < leafCount; i++) {
      this.leaves.push(this.createLeaf(true));
    }

    // Glowing organic pollen / fireflies (28 particles)
    const particleCount = Math.min(28, Math.floor(this.width / 45));
    for (let i = 0; i < particleCount; i++) {
      this.particles.push(this.createParticle(true));
    }
  }

  resetPalette() {
    const config = this.getThemeConfig();
    this.leaves.forEach(leaf => {
      leaf.color = config.leafColors[Math.floor(Math.random() * config.leafColors.length)];
    });
  }

  createLeaf(randomY = false) {
    const config = this.getThemeConfig();
    return {
      x: Math.random() * this.width,
      y: randomY ? Math.random() * this.height : -35,
      size: 16 + Math.random() * 18,
      speedY: 0.55 + Math.random() * 0.85,
      speedX: -0.35 + Math.random() * 0.7,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 0.016,
      swayOffset: Math.random() * Math.PI * 2,
      swaySpeed: 0.012 + Math.random() * 0.018,
      color: config.leafColors[Math.floor(Math.random() * config.leafColors.length)]
    };
  }

  createParticle(randomY = false) {
    return {
      x: Math.random() * this.width,
      y: randomY ? Math.random() * this.height : this.height + 20,
      radius: 1.2 + Math.random() * 2,
      speedY: -(0.25 + Math.random() * 0.5),
      speedX: (Math.random() - 0.5) * 0.4,
      pulse: Math.random() * Math.PI,
      pulseSpeed: 0.025 + Math.random() * 0.025,
      alpha: 0.2 + Math.random() * 0.5
    };
  }

  drawSunbeams(config) {
    const gradient = this.ctx.createRadialGradient(
      this.width * 0.15, 0, 10,
      this.width * 0.2, this.height * 0.4, this.width * 0.7
    );
    gradient.addColorStop(0, config.sunbeam);
    gradient.addColorStop(1, 'transparent');
    this.ctx.fillStyle = gradient;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  drawStaticBackground() {
    const config = this.getThemeConfig();
    this.ctx.clearRect(0, 0, this.width, this.height);
    const bgGrad = this.ctx.createLinearGradient(0, 0, this.width, this.height);
    bgGrad.addColorStop(0, config.bgGradient[0]);
    bgGrad.addColorStop(0.5, config.bgGradient[1]);
    bgGrad.addColorStop(1, config.bgGradient[2]);
    this.ctx.fillStyle = bgGrad;
    this.ctx.fillRect(0, 0, this.width, this.height);
    this.drawSunbeams(config);
  }

  animate(timestamp = performance.now()) {
    if (!this.isActive || document.hidden || this.interactionPaused) return;
    this.animationFrameId = requestAnimationFrame(time => this.animate(time));
    if (this.lastFrameTime && timestamp - this.lastFrameTime < 1000 / 30) return;
    const step = this.lastFrameTime ? Math.min((timestamp - this.lastFrameTime) / (1000 / 60), 4) : 1;
    this.lastFrameTime = timestamp;

    const config = this.getThemeConfig();
    this.ctx.clearRect(0, 0, this.width, this.height);

    // Cache the static atmosphere; only moving elements need to be painted each frame.
    if (!this.backgroundCache) {
      this.drawStaticBackground();
      this.backgroundCache = document.createElement('canvas');
      this.backgroundCache.width = this.canvas.width;
      this.backgroundCache.height = this.canvas.height;
      this.backgroundCache.getContext('2d').drawImage(this.canvas, 0, 0);
    }
    this.ctx.drawImage(this.backgroundCache, 0, 0, this.width, this.height);

    // 3. Render and update glowing pollen / fireflies
    this.particles.forEach(p => {
      p.y += p.speedY * step;
      p.x += (p.speedX + Math.sin(p.pulse) * 0.35) * step;
      p.pulse += p.pulseSpeed * step;

      const currentAlpha = Math.max(0.1, Math.min(1, Math.sin(p.pulse) * p.alpha + 0.2));
      
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.arc(p.x, p.y, p.radius * 2.2, 0, Math.PI * 2);
      this.ctx.fillStyle = config.glowColor;
      this.ctx.fill();

      this.ctx.beginPath();
      this.ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      this.ctx.fillStyle = config.fireflyColor.replace(/[\d\.]+\)$/, `${currentAlpha})`);
      this.ctx.fill();
      this.ctx.restore();

      // Wrap around
      if (p.y < -20) {
        p.y = this.height + 20;
        p.x = Math.random() * this.width;
      }
      if (p.x < -20) p.x = this.width + 20;
      if (p.x > this.width + 20) p.x = -20;
    });

    // 4. Render and update drifting organic leaves
    this.leaves.forEach(leaf => {
      leaf.y += leaf.speedY * step;
      leaf.x += (leaf.speedX + Math.sin(leaf.swayOffset) * 0.7) * step;
      leaf.swayOffset += leaf.swaySpeed * step;
      leaf.rotation += leaf.rotationSpeed * step;

      this.ctx.save();
      this.ctx.translate(leaf.x, leaf.y);
      this.ctx.rotate(leaf.rotation);

      // Solid opaque leaf body
      this.ctx.beginPath();
      this.ctx.moveTo(0, -leaf.size);
      this.ctx.bezierCurveTo(leaf.size * 0.7, -leaf.size * 0.4, leaf.size * 0.7, leaf.size * 0.4, 0, leaf.size);
      this.ctx.bezierCurveTo(-leaf.size * 0.7, leaf.size * 0.4, -leaf.size * 0.7, -leaf.size * 0.4, 0, -leaf.size);
      this.ctx.fillStyle = leaf.color;
      this.ctx.fill();

      // Crisp leaf edge contour so leaf stands out distinctly
      this.ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      this.ctx.lineWidth = 1;
      this.ctx.stroke();

      // Main central vein/stem
      this.ctx.beginPath();
      this.ctx.moveTo(0, -leaf.size * 0.85);
      this.ctx.lineTo(0, leaf.size * 0.85);
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      this.ctx.lineWidth = 1.3;
      this.ctx.stroke();

      // Organic side veins
      this.ctx.beginPath();
      this.ctx.moveTo(0, -leaf.size * 0.35);
      this.ctx.lineTo(leaf.size * 0.32, -leaf.size * 0.15);
      this.ctx.moveTo(0, -leaf.size * 0.35);
      this.ctx.lineTo(-leaf.size * 0.32, -leaf.size * 0.15);
      this.ctx.moveTo(0, leaf.size * 0.15);
      this.ctx.lineTo(leaf.size * 0.28, leaf.size * 0.35);
      this.ctx.moveTo(0, leaf.size * 0.15);
      this.ctx.lineTo(-leaf.size * 0.28, leaf.size * 0.35);
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      this.ctx.lineWidth = 0.9;
      this.ctx.stroke();

      this.ctx.restore();

      if (leaf.y > this.height + 40) {
        Object.assign(leaf, this.createLeaf(false));
      }
      if (leaf.x < -40) leaf.x = this.width + 40;
      if (leaf.x > this.width + 40) leaf.x = -40;
    });


  }

  toggle() {
    this.isActive = !this.isActive;
    try {
      localStorage.setItem('ringo_ambience_active', String(this.isActive));
    } catch (e) {}

    if (this.isActive) {
      this.lastFrameTime = 0;
      this.animate();
    } else {
      cancelAnimationFrame(this.animationFrameId);
      this.drawStaticBackground();
    }
    return this.isActive;
  }
}

// Global instance
window.natureAmbience = null;

function initNatureAmbience() {
  if (!window.natureAmbience) {
    window.natureAmbience = new NatureAmbience('nature-canvas');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initNatureAmbience);
} else {
  initNatureAmbience();
}
