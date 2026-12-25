/**
 * hero-bg.js - GP共通背景
 * 標準は無地。自分で Space を選んだ人（gp-ui-preference が space）にだけ、星の背景を出す。
 * 保存済みの auto・classic は標準として扱う（GP の src/lib/ui-preference.ts と同じ）
 */
(function () {
  const UI_KEY = "gp-ui-preference";
  const SPACE_COLORS = ["#7c7ff2", "#38bdf8", "#c084fc", "#f43f5e", "#10b981"];

  function pickRandom(items) {
    return items[Math.floor(Math.random() * items.length)];
  }

  function readPreference() {
    try {
      return localStorage.getItem(UI_KEY) === "space" ? "space" : "classic";
    } catch {
      return "classic";
    }
  }

  function clearBackground(container) {
    if (typeof container._gpCleanup === "function") container._gpCleanup();
    container._gpCleanup = null;
    container.replaceChildren();
    container.classList.remove("visible");
  }

  function renderSpace(container, renderId) {
    const canvas = document.createElement("canvas");
    canvas.className = "gp-space-canvas";
    canvas.setAttribute("aria-hidden", "true");
    container.appendChild(canvas);
    const context = canvas.getContext("2d");
    if (!context) return;

    let frameId = 0;
    let width = 0;
    let height = 0;
    let particles = [];
    let mouseX = 0;
    let mouseY = 0;
    let pointerActive = false;

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = width < 640 ? 48 : 95;
      particles = Array.from({ length: count }, function () {
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 1.2,
          vy: (Math.random() - 0.5) * 1.2,
          size: Math.random() * 2.8 + 1,
          color: pickRandom(SPACE_COLORS),
        };
      });
    }

    function draw(update) {
      if (container.dataset.renderId !== String(renderId)) return;
      context.clearRect(0, 0, width, height);
      for (let index = 0; index < particles.length; index += 1) {
        const particle = particles[index];
        if (update && pointerActive) {
          const dx = mouseX - particle.x;
          const dy = mouseY - particle.y;
          const distance = Math.hypot(dx, dy);
          if (distance > 10 && distance < 240) {
            const force = (240 - distance) / 240;
            particle.vx += (dx / distance) * force * 0.35;
            particle.vy += (dy / distance) * force * 0.35;
            particle.vx *= 0.97;
            particle.vy *= 0.97;
          }
        }
        if (update) {
          particle.x += particle.vx;
          particle.y += particle.vy;

          // 速度上限と過剰な加速の減衰（ベースの浮遊速度は維持）
          const currentSpeed = Math.hypot(particle.vx, particle.vy);
          const maxSpeed = 3.0;
          const minSpeed = 0.35;

          if (currentSpeed > maxSpeed) {
            particle.vx = (particle.vx / currentSpeed) * maxSpeed;
            particle.vy = (particle.vy / currentSpeed) * maxSpeed;
          } else if (currentSpeed > 1.2) {
            particle.vx *= 0.99;
            particle.vy *= 0.99;
          } else if (currentSpeed < minSpeed && currentSpeed > 0) {
            particle.vx = (particle.vx / currentSpeed) * minSpeed;
            particle.vy = (particle.vy / currentSpeed) * minSpeed;
          }

          if (particle.x < -10) particle.x = width + 10;
          if (particle.x > width + 10) particle.x = -10;
          if (particle.y < -10) particle.y = height + 10;
          if (particle.y > height + 10) particle.y = -10;
        }
        context.beginPath();
        context.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
        context.fillStyle = particle.color;
        context.shadowColor = particle.color;
        context.shadowBlur = 12;
        context.fill();
        context.shadowBlur = 0;

        for (let otherIndex = index + 1; otherIndex < particles.length; otherIndex += 1) {
          const other = particles[otherIndex];
          const distance = Math.hypot(particle.x - other.x, particle.y - other.y);
          if (distance < 90) {
            context.beginPath();
            context.moveTo(particle.x, particle.y);
            context.lineTo(other.x, other.y);
            context.strokeStyle = `rgba(124,127,242,${(1 - distance / 90) * 0.22})`;
            context.lineWidth = 0.75;
            context.stroke();
          }
        }
      }
    }

    function animate() {
      draw(true);
      frameId = requestAnimationFrame(animate);
    }

    function handlePointerMove(event) {
      mouseX = event.clientX;
      mouseY = event.clientY;
      pointerActive = true;
    }

    function handlePointerLeave() {
      pointerActive = false;
    }

    function handleResize() {
      resize();
    }

    resize();
    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    document.addEventListener("pointerleave", handlePointerLeave);
    animate();
    window.addEventListener("resize", handleResize);
    container._gpCleanup = function () {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerleave", handlePointerLeave);
    };
    requestAnimationFrame(function () {
      container.classList.add("visible");
    });
  }

  /** Space なら星を描く。標準は無地なので、前の絵を片付けるだけ */
  function applyPreference(container, active) {
    clearBackground(container);
    const renderId = Number(container.dataset.renderId || 0) + 1;
    container.dataset.renderId = String(renderId);
    container.dataset.gpUiActive = active;
    document.documentElement.dataset.gpUiActive = active;
    if (active === "space") renderSpace(container, renderId);
  }

  function init() {
    if (sessionStorage.getItem("gp-no-bg") === "1") return;
    let container = document.getElementById("gp-hero-bg");
    if (!container) {
      container = document.createElement("div");
      container.id = "gp-hero-bg";
      document.body.insertBefore(container, document.body.firstChild);
    }

    applyPreference(container, readPreference());
    window.addEventListener("gp-ui-change", function (event) {
      const preference =
        typeof event.detail === "string"
          ? event.detail
          : event.detail && event.detail.preference;
      applyPreference(container, preference === "space" ? "space" : "classic");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
