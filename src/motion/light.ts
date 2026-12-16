import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { navigation } from './navigation';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });
export type Flight = { stage: number; depth: number; x: number; y: number; energy: number; inside: boolean };
export type World = HTMLElement & { flight?: Flight };

export function mount(art: World) {
  const life = new AbortController();
  const options = { signal: life.signal, passive: true };
  const state: Flight = { stage: 0, depth: 0, x: 0, y: 0, energy: 0, inside: false };
  art.flight = state;
  const vista = art.querySelector<HTMLElement>('.vista')!;
  const head = document.querySelector('header')!;
  let target: HTMLElement | null = null;
  let page: gsap.Context | undefined;
  let starts: number[] = [];
  let route = 0;
  const paths = ['', '/about', '/events', '/projects', '/team', '/join'];
  function progress() {
    const y = Math.max(0, scrollY);
    head.classList.toggle('compact', y > 52);
    state.depth = y / innerHeight;
    if (state.inside) {
      state.stage = route;
    } else {
      let i = 0;
      while (i + 1 < starts.length && starts[i + 1] <= y) i++;
      state.stage = i + (starts[i + 1] ? (y - starts[i]) / (starts[i + 1] - starts[i]) : 0);
    }
    const t = state.inside ? 0.78 : Math.min(1, state.stage);
    vista.hidden = t === 1;
    if (vista.hidden) return;
    vista.style.opacity = String(1 - t * t * (3 - 2 * t));
    vista.style.transform =
      'translate3d(' +
      -state.x * 1.4 +
      '%,' +
      (-state.y * 1.4 - t * 18) +
      '%,0) scale(' +
      (1.04 + t * 0.82 + state.energy * 0.03) +
      ')';
  }
  function layout() {
    starts = Array.from(document.querySelectorAll<HTMLElement>('[data-stage]'), (n) => n.offsetTop);
    progress();
  }
  function enter() {
    const main = document.querySelector('main')!;
    route = Math.max(0, paths.indexOf(main.dataset.page ?? ''));
    state.inside = !!main.dataset.page;
    layout();
    page = gsap.context(() => {
      const headline = main.querySelector('.hero .copy,.interior-intro');
      if (headline && scrollY < innerHeight * 0.3)
        gsap.from(headline, { scale: 0.95, y: 15, duration: 0.85, ease: 'power3.out' });
      main.querySelectorAll<HTMLElement>('.hero,.chapter,.interior-section').forEach((section) => {
        const copy = section.querySelector('.copy');
        const parts = (copy || section).children;
        if (!section.matches('.hero')) {
          const entry = gsap.timeline({
            scrollTrigger: {
              trigger: section,
              start: 'top bottom',
              end: copy ? 'top 22%' : 'top 65%',
              scrub: 0.25,
            },
          });
          entry.from(
            parts,
            {
              y: (_i: number) => (copy ? 70 + 18 * _i : 30),
              scale: 0.85,
              opacity: 0.65,
              rotateX: -12,
              transformPerspective: 850,
              stagger: 0.09,
              ease: 'power2.out',
            },
            0,
          );
          const diagram = section.querySelector('.diagram');
          if (diagram)
            entry.fromTo(
              diagram,
              { rotation: -30, scale: 0.35, y: 130 },
              { rotation: 0, scale: 1, y: 0, duration: 0.85, ease: 'power2.out' },
              0,
            );
        }
        if (copy)
          gsap.to(copy, {
            scale: 1.13,
            yPercent: -20,
            opacity: 0.15,
            ease: 'none',
            scrollTrigger: { trigger: section, start: 'bottom 85%', end: 'bottom 10%', scrub: true },
          });
      });
    }, main);
    ScrollTrigger.refresh();
  }
  function reset() {
    if (target) target.style.removeProperty('transform');
    target = null;
    gsap.to(state, { energy: 0, duration: 0.46, overwrite: 'auto', onUpdate: progress });
  }
  function point(e: PointerEvent) {
    const el = (e.target as Element).closest<HTMLElement>(
      '.btn,.card,.interior-list li,.interior-empty,.interior-prose',
    );
    if (el !== target) {
      reset();
      target = el;
    }
    if (el) {
      const r = el.getBoundingClientRect(),
        x = (e.clientX - r.left) / r.width - 0.5,
        y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = el.matches('.btn')
        ? 'translate3d(' + x * 14 + 'px,' + y * 12 + 'px,0)'
        : 'perspective(720px) rotateX(' + -y * 15 + 'deg) rotateY(' + x * 15 + 'deg) translateZ(12px)';
    }
    gsap.to(state, {
      x: e.clientX / innerWidth - 0.5,
      y: e.clientY / innerHeight - 0.5,
      energy: e.buttons ? 1 : el ? 0.64 : 0,
      duration: 0.38,
      overwrite: 'auto',
      ease: 'power2.out',
      onUpdate: progress,
    });
    if (!state.inside) {
      const drawing = (e.target as Element).closest('.chapter')?.querySelector('.diagram');
      if (drawing instanceof SVGElement) drawing.style.translate = 24 * (e.clientX / innerWidth - 0.5) + 'px';
    }
  }
  window.addEventListener('pointermove', point, options);
  window.addEventListener('pointerdown', point, options);
  window.addEventListener('pointerup', reset, options);
  window.addEventListener('pointercancel', reset, options);
  document.documentElement.addEventListener('pointerleave', reset, options);
  window.addEventListener('scroll', progress, options);
  window.addEventListener('resize', layout, options);
  const resize = new ResizeObserver(layout);
  resize.observe(document.body);
  enter();
  // Transform standalone sparks instead of repainting the full SVG path layer.
  const trails = Array.from(art.querySelectorAll<SVGPathElement>('.packet'), (path, i) => {
    const spark = document.createElement('i');
    spark.className = 'spark';
    path.closest('.earth')!.append(spark);
    const length = path.getTotalLength();
    const samples = Array.from({ length: 42 }, (_, j) => path.getPointAtLength((length * j) / 41));
    const animation = spark.animate(
      samples.map((p) => ({
        transform: 'translate(' + (p.x * 100) / 1200 + 'cqw,' + (p.y * 100) / 725 + 'cqh)',
      })),
      { duration: 3800 + i * 120, delay: -i * 681, iterations: Infinity },
    );
    return () => {
      animation.cancel();
      spark.remove();
    };
  });
  const dive = gsap.from('.earth', {
    scale: 1.22,
    transformOrigin: '72% 52%',
    duration: 1.2,
    ease: 'power3.out',
  });
  const leave = () => {
    reset();
    document.querySelectorAll<SVGElement>('.diagram').forEach((el) => el.style.removeProperty('translate'));
    page?.revert();
  };
  const cancel = navigation(leave, enter);
  return () => {
    trails.forEach((dispose) => dispose());
    life.abort();
    cancel();
    resize.disconnect();
    leave();
    gsap.killTweensOf(state);
    dive.revert();
    head.classList.remove('compact');
    vista.hidden = false;
    vista.removeAttribute('style');
    delete art.flight;
  };
}
