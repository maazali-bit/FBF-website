/* Face Behind Faces: page interactions.
   Every module checks for its own markup and degrades to the static page. */
(() => {
  'use strict';

  const root = document.documentElement;
  const $ = (sel, scope = document) => scope.querySelector(sel);
  const $$ = (sel, scope = document) => Array.from(scope.querySelectorAll(sel));
  const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const span = (p, start, end) => clamp((p - start) / (end - start));
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const smooth = (t) => t * t * (3 - 2 * t);
  const expoOut = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const phoneQuery = window.matchMedia('(max-width: 809px)');
  const compactQuery = window.matchMedia('(max-width: 1199px)');
  const motionOk = () => !reducedQuery.matches;
  const onChange = (query, fn) => (query.addEventListener ? query.addEventListener('change', fn) : query.addListener(fn));

  window.__fbfReady = true;
  root.classList.toggle('motion-ok', motionOk());

  /* ------------------------------------------------------------------
     Smooth wheel scrolling (the reference runs Lenis): the wheel sets a
     target and the page eases toward it. Touch, keys and the scrollbar
     stay native; reduced motion turns it off.
     ------------------------------------------------------------------ */
  const scroller = (() => {
    const LERP = 0.1;
    let enabled = false;
    let locked = false;
    let current = window.scrollY;
    let target = current;
    let tween = null;
    let raf = 0;
    let last = 0;
    let onFrame = () => {};

    const maxY = () => Math.max(0, root.scrollHeight - window.innerHeight);
    const set = (y) => {
      current = y;
      window.scrollTo(0, y);
      onFrame();
    };

    const frame = (now) => {
      const dt = last ? Math.min(64, now - last) : 16.7;
      last = now;
      if (tween) {
        const t = clamp((now - tween.start) / tween.duration);
        set(lerp(tween.from, tween.to, expoOut(t)));
        if (t >= 1) { tween = null; target = current; raf = 0; return; }
      } else {
        const k = 1 - Math.pow(1 - LERP, dt / 16.7);
        let next = current + (target - current) * k;
        if (Math.abs(target - next) < 0.4) next = target;
        set(next);
        if (next === target) { raf = 0; return; }
      }
      raf = requestAnimationFrame(frame);
    };
    const run = () => {
      if (raf) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const halt = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      tween = null;
      current = target = window.scrollY;
    };

    const onWheel = (event) => {
      if (!enabled || locked || event.ctrlKey || event.defaultPrevented) return;
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      if (event.target.closest && event.target.closest('dialog, .menu')) return;
      event.preventDefault();
      let delta = event.deltaY;
      if (event.deltaMode === 1) delta *= 40;
      else if (event.deltaMode === 2) delta *= window.innerHeight;
      if (!raf) current = target = window.scrollY;
      tween = null;
      target = clamp(target + delta, 0, maxY());
      run();
    };

    // Keys, the scrollbar or a jump to an anchor moved the page: let them win.
    const onScroll = () => {
      if (!raf) { current = target = window.scrollY; return; }
      if (Math.abs(window.scrollY - current) > 2) halt();
    };

    const setEnabled = (on) => {
      enabled = on;
      root.classList.toggle('has-smooth-scroll', on);
      if (!on) halt();
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', () => { target = clamp(target, 0, maxY()); });

    return {
      setEnabled,
      isEnabled: () => enabled,
      lock(on) { locked = on; if (on) halt(); },
      onFrame(fn) { onFrame = fn; },
      to(y) {
        const to = clamp(y, 0, maxY());
        const from = window.scrollY;
        if (!enabled) { window.scrollTo(0, to); return; }
        const distance = Math.abs(to - from);
        tween = { from, to, start: performance.now(), duration: clamp(900 + distance / 8, 1000, 1700) };
        current = from;
        run();
      },
    };
  })();

  /* In-page links glide to their section, below the fixed header. A link
     followed from the keyboard keeps the browser's own jump, which also
     moves the focus point to the section. */
  const initAnchors = () => {
    document.addEventListener('click', (event) => {
      const link = event.target.closest && event.target.closest('a[href^="#"]');
      if (!link || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!scroller.isEnabled() || event.detail === 0 || link.classList.contains('skip-link')) return;
      const id = decodeURIComponent(link.hash.slice(1));
      const section = id ? document.getElementById(id) : null;
      if (!section) return;
      event.preventDefault();
      const headerH = parseFloat(getComputedStyle(root).getPropertyValue('--header-h')) || 80;
      const y = id === 'top' ? 0 : section.getBoundingClientRect().top + window.scrollY - headerH;
      if (window.location.hash !== link.hash) history.pushState(null, '', link.hash);
      scroller.to(y);
    });
  };

  /* ------------------------------------------------------------------
     Scroll lock (menu, trailer)
     ------------------------------------------------------------------ */
  const lockScroll = (on) => {
    const gap = window.innerWidth - root.clientWidth;
    root.style.overflow = on ? 'hidden' : '';
    root.style.paddingRight = on && gap > 0 ? `${gap}px` : '';
    scroller.lock(on);
  };

  /* ------------------------------------------------------------------
     Menu: the drop-down panel on tablets and phones
     ------------------------------------------------------------------ */
  const initMenu = () => {
    const menu = $('[data-menu]');
    const toggle = $('[data-menu-open]');
    if (!menu || !toggle) return;

    const srLabel = $('.menu-toggle__sr', toggle);
    const background = [$('main'), $('.site-footer'), $('.skip-link')].filter(Boolean);
    let isOpen = false;
    let hideTimer = 0;

    const setInert = (on) => background.forEach((el) => (el.inert = on));

    const open = () => {
      if (isOpen) return;
      isOpen = true;
      clearTimeout(hideTimer);
      menu.hidden = false;
      // Two frames so the opening transition runs from the hidden state.
      requestAnimationFrame(() => requestAnimationFrame(() => menu.classList.add('is-open')));
      toggle.setAttribute('aria-expanded', 'true');
      if (srLabel) srLabel.textContent = 'Close menu';
      lockScroll(true);
      setInert(true);
      const first = $('.menu__links a', menu);
      if (first) first.focus({ preventScroll: true });
    };

    const close = ({ restoreFocus = true } = {}) => {
      if (!isOpen) return;
      isOpen = false;
      menu.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      if (srLabel) srLabel.textContent = 'Open menu';
      lockScroll(false);
      setInert(false);
      hideTimer = window.setTimeout(() => { if (!isOpen) menu.hidden = true; }, motionOk() ? 500 : 0);
      if (restoreFocus) toggle.focus({ preventScroll: true });
    };

    toggle.addEventListener('click', () => (isOpen ? close() : open()));
    // Unlock before the page moves to the section.
    $$('[data-menu-link]', menu).forEach((link) => link.addEventListener('click', () => close({ restoreFocus: false })));

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen) close();
    });
    onChange(compactQuery, () => { if (isOpen) close({ restoreFocus: false }); });
  };

  /* ------------------------------------------------------------------
     Intro: the wordmark rises letter by letter while tiles uncover the
     photograph, once the photograph and the typeface are ready
     ------------------------------------------------------------------ */
  const splitLetters = () => {
    let count = 0;
    let lines = 0;
    $$('[data-letters]').forEach((el, line) => {
      const text = el.textContent;
      count = 0;
      lines = line;
      el.style.setProperty('--line', line);
      el.textContent = '';
      text.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) { el.append(' '); return; }
        const word = document.createElement('span');
        word.className = 'w';
        Array.from(part).forEach((letter) => {
          const ch = document.createElement('span');
          ch.className = 'ch';
          ch.style.setProperty('--c', count++);
          ch.textContent = letter;
          word.append(ch);
        });
        el.append(word);
      });
      el.classList.add('is-split');
    });
    // The © follows the last letter of the last line.
    const mark = $('.intro__word sup');
    if (mark) {
      mark.style.setProperty('--line', lines);
      mark.style.setProperty('--c', count + 1);
    }
  };

  /* Loops between data-loop-start and data-loop-end, so the clip's opening
     logo card and its closing cut never show. */
  const trimLoop = (video) => {
    const start = parseFloat(video.dataset.loopStart) || 0;
    const end = parseFloat(video.dataset.loopEnd) || 0;
    if (!end) return;
    const toStart = () => { video.currentTime = start; };
    if (video.readyState >= 1) toStart();
    else video.addEventListener('loadedmetadata', toStart, { once: true });
    if ('requestVideoFrameCallback' in video) {
      const watch = (now, frame) => {
        if (frame.mediaTime >= end) toStart();
        video.requestVideoFrameCallback(watch);
      };
      video.requestVideoFrameCallback(watch);
    } else {
      // timeupdate fires about four times a second, so leave a margin.
      video.addEventListener('timeupdate', () => {
        if (video.currentTime >= end - 0.25) toStart();
      });
    }
  };

  /* A muted background video plays only while it is on screen, or about to be
     (margin). With reduced motion or data saving on, it stays on its poster. */
  const ambientVideo = (video, { inView = false, margin = '0px' } = {}) => {
    if (!video) return;
    trimLoop(video);
    const saveData = navigator.connection && navigator.connection.saveData;
    let near = inView;
    const sync = () => {
      if (motionOk() && !saveData && near && !document.hidden) {
        const playing = video.play();
        if (playing && playing.catch) playing.catch(() => {});
      } else {
        video.pause();
      }
    };
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => { near = entry.isIntersecting; sync(); }, { rootMargin: margin }).observe(video);
    }
    document.addEventListener('visibilitychange', sync);
    onChange(reducedQuery, sync);
    sync();
  };

  const initIntro = () => {
    splitLetters();
    const video = $('[data-intro-video]');
    ambientVideo(video, { inView: true });
    let done = false;
    const reveal = () => {
      if (done) return;
      done = true;
      window.setTimeout(() => document.body.classList.add('is-loaded'), 120);
    };
    // Open once the video has a frame to show and Sora is in, or after 1.5s regardless.
    const waits = [];
    if (video && video.readyState < 2) {
      waits.push(new Promise((resolve) => {
        video.addEventListener('loadeddata', resolve, { once: true });
        video.addEventListener('error', resolve, { once: true });
      }));
    }
    if (document.fonts && document.fonts.ready) waits.push(document.fonts.ready.catch(() => {}));
    Promise.all(waits).then(reveal, reveal);
    window.setTimeout(reveal, 1500);
  };

  /* ------------------------------------------------------------------
     Headings: split into words for the staggered rise
     ------------------------------------------------------------------ */
  const splitWords = () => {
    $$('[data-words]').forEach((el) => {
      // A <br> in the heading (a preferred desktop break) is kept between the words around it.
      const parts = [];
      el.childNodes.forEach((node) => {
        if (node.nodeName === 'BR') parts.push(node.cloneNode());
        else node.textContent.split(/\s+/).filter(Boolean).forEach((word) => parts.push(word));
      });
      const words = parts.filter((part) => typeof part === 'string');
      el.setAttribute('aria-label', words.join(' '));
      el.textContent = '';
      let i = 0;
      parts.forEach((part) => {
        if (typeof part !== 'string') { el.append(part); return; }
        const w = document.createElement('span');
        w.className = 'word';
        w.setAttribute('aria-hidden', 'true');
        w.style.setProperty('--i', i);
        w.textContent = part;
        el.append(w);
        i += 1;
        if (i < words.length) el.append(' ');
      });
    });
  };

  /* ------------------------------------------------------------------
     Reveal on scroll. Items that arrive together go one after another,
     0.1s apart, in page order; the hero photograph opens as an iris.
     ------------------------------------------------------------------ */
  const initReveal = () => {
    const items = $$('[data-reveal], [data-words]');
    if (!('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('is-in'));
      return;
    }

    const io = new IntersectionObserver((entries) => {
      const groups = new Map();
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        io.unobserve(entry.target);
        const key = entry.target.parentElement;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(entry.target);
      });
      groups.forEach((group) => {
        group
          .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
          .forEach((el, i) => {
            el.style.setProperty('--delay', `${(i * 0.1).toFixed(2)}s`);
            el.classList.add('is-in');
          });
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0 });
    items.forEach((el) => io.observe(el));
  };

  /* ------------------------------------------------------------------
     Count-up figures: they fade up, then count at an even pace
     ------------------------------------------------------------------ */
  const initCounters = () => {
    const nums = $$('[data-count]');
    if (!nums.length || !('IntersectionObserver' in window)) return;
    const format = (el, value) => String(Math.floor(value)).padStart(Number(el.dataset.pad || 0), '0');
    const outQuad = (t) => 1 - (1 - t) * (1 - t);

    const run = (el, delay) => {
      const target = Number(el.dataset.count);
      if (!motionOk()) { el.textContent = format(el, target); return; }
      const duration = 1300;
      let start = 0;
      const step = (now) => {
        if (!start) start = now + delay;
        const t = clamp((now - start) / duration);
        el.textContent = format(el, t >= 1 ? target : target * outQuad(t));
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };

    if (motionOk()) nums.forEach((el) => (el.textContent = format(el, 0)));
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        io.unobserve(entry.target);
        run(entry.target, 150 + nums.indexOf(entry.target) * 120);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0 });
    nums.forEach((el) => io.observe(el));
  };

  /* ------------------------------------------------------------------
     Scroll scenes: intro, parallax image, rising blocks, the story
     ------------------------------------------------------------------ */
  const introMedia = $('[data-intro-media]');
  const parallax = $$('[data-parallax] img');
  const risers = $$('[data-scroll-rise]');
  let irises = $$('[data-iris]');
  const storyTrack = $('[data-story]');
  const storyWords = storyTrack ? $$('.story__word', storyTrack) : [];
  const storyCard = storyTrack ? $('[data-story-card]', storyTrack) : null;

  // Each word: [in start, in end, out start, out end] across the pinned scroll.
  const WORD_TIMING = [
    [-1, 0, 0.02, 0.18],
    [0.18, 0.27, 0.3, 0.42],
    [0.42, 0.51, 0.54, 0.66],
  ];
  const CARD_TIMING = [0.66, 0.95];

  const clearStory = () => {
    storyWords.forEach((w) => { w.style.transform = ''; w.style.opacity = ''; w.style.filter = ''; });
    if (storyCard) { storyCard.style.transform = ''; storyCard.style.opacity = ''; }
  };

  const renderStory = (vh) => {
    if (!storyTrack || !storyCard) return;
    if (!motionOk() || phoneQuery.matches) { clearStory(); return; }

    const rect = storyTrack.getBoundingClientRect();
    const headerH = parseFloat(getComputedStyle(root).getPropertyValue('--header-h')) || 80;
    const stageH = vh - headerH;
    const travel = Math.max(1, rect.height - stageH);
    const p = clamp((headerH - rect.top) / travel);
    // Approach: 0 while the track's top sits at the viewport bottom, 1 when it pins.
    const approach = clamp((vh - rect.top) / (vh - headerH));

    storyWords.forEach((word, i) => {
      const [inA, inB, outA, outB] = WORD_TIMING[i] || WORD_TIMING[WORD_TIMING.length - 1];
      const tin = i === 0 ? smooth(approach) : smooth(span(p, inA, inB));
      const tout = smooth(span(p, outA, outB));
      const scale = tout > 0 ? lerp(1, 3.6, tout) : lerp(0.55, 1, tin);
      const opacity = tout > 0 ? 1 - tout : tin;
      const blur = tout > 0 ? tout * 10 : (1 - tin) * 8;
      word.style.transform = `scale(${scale.toFixed(4)})`;
      word.style.opacity = opacity.toFixed(3);
      word.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
    });

    const t = span(p, CARD_TIMING[0], CARD_TIMING[1]);
    const grow = ease(t);
    storyCard.style.transform = `scale(${lerp(0.2, 1, grow).toFixed(4)})`;
    storyCard.style.opacity = clamp(t * 4).toFixed(3);
  };

  // Layout position, ignoring the transforms this script applies.
  const pageTop = (el) => {
    let y = 0;
    for (let node = el; node; node = node.offsetParent) y += node.offsetTop;
    return y;
  };

  /* Rising blocks, as on the reference: they start 120px low at 80% size and
     80% opacity, and settle as their top travels the lower two thirds of the
     viewport. "slide" blocks only rise. */
  const renderRisers = (vh) => {
    if (!risers.length) return;
    if (!motionOk()) {
      risers.forEach((el) => { el.style.transform = ''; el.style.opacity = ''; });
      return;
    }
    const scrollY = window.scrollY;
    const rise = phoneQuery.matches ? 70 : 120;
    const tops = risers.map(pageTop);
    risers.forEach((el, i) => {
      const p = clamp((vh - (tops[i] - scrollY)) / (vh * 0.65));
      if (p >= 1) { el.style.transform = ''; el.style.opacity = ''; return; }
      const y = (rise * (1 - p)).toFixed(1);
      const s = (0.8 + 0.2 * p).toFixed(4);
      el.style.transform = el.dataset.scrollRise === 'slide' ? `translate3d(0, ${y}px, 0)` : `translate3d(0, ${y}px, 0) scale(${s})`;
      el.style.opacity = (0.8 + 0.2 * p).toFixed(3);
    });
  };

  const renderParallax = (vh) => {
    if (!motionOk()) {
      parallax.forEach((img) => (img.style.transform = ''));
      if (introMedia) introMedia.style.transform = '';
      return;
    }
    parallax.forEach((img) => {
      const box = img.parentElement.getBoundingClientRect();
      if (box.bottom < -100 || box.top > vh + 100) return;
      const progress = clamp((vh - box.top) / (vh + box.height)) * 2 - 1; // -1 to 1
      img.style.transform = `translate3d(0, ${(-progress * box.height * 0.1).toFixed(1)}px, 0)`;
    });
    if (introMedia) {
      const y = window.scrollY;
      if (y < vh * 1.5) {
        const t = clamp(y / vh);
        introMedia.style.transform = `scale(${(1 + t * 0.12).toFixed(4)})`;
      }
    }
  };

  /* The hero photograph opens once a third of it is on screen. Checked here
     rather than with an observer, which counts a fully clipped box as hidden. */
  const renderIris = (vh) => {
    if (!irises.length) return;
    irises = irises.filter((el) => {
      const box = el.getBoundingClientRect();
      const seen = Math.min(vh, box.bottom) - Math.max(0, box.top);
      if (seen < box.height * 0.3 && box.bottom > 0) return true;
      el.classList.add('is-in');
      return false;
    });
  };

  let ticking = false;
  const render = () => {
    ticking = false;
    const vh = window.innerHeight;
    renderIris(vh);
    renderRisers(vh);
    renderParallax(vh);
    renderStory(vh);
  };
  const requestTick = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(render);
  };

  /* ------------------------------------------------------------------
     Guests slider. As on the reference it moves only when a guest is
     picked: the bar marks the place (guest 1 of 5 fills a fifth) and
     glides to its new length (see .slider__progress in the CSS).
     ------------------------------------------------------------------ */
  const initSlider = () => {
    const slider = $('[data-slider]');
    if (!slider) return;
    const slides = $$('.slider__img', slider);
    const texts = $$('.slider__text', slider);
    const thumbs = $$('[data-goto]', slider);
    const bar = $('[data-progress]', slider);
    const counter = $('[data-current]', slider);
    const live = $('.slider__texts', slider);
    const count = slides.length;
    let index = 0;

    if (live) live.setAttribute('aria-live', 'off');

    // The outgoing photo stays under the incoming one until its rise ends (see guest-in in the CSS).
    const settle = () => slides.forEach((el) => el.classList.remove('is-leaving', 'is-entering'));
    slides.forEach((el) => el.addEventListener('animationend', (e) => {
      if (e.target === el && el.classList.contains('is-active')) settle();
    }));

    const go = (next, fromUser = false) => {
      const prev = index;
      index = (next + count) % count;
      slides.forEach((el, i) => {
        el.classList.remove('is-entering');
        el.classList.toggle('is-active', i === index);
        el.classList.toggle('is-leaving', i === prev && prev !== index);
      });
      if (prev !== index && motionOk()) {
        void slides[index].offsetWidth; // restart the rise when a guest is picked mid-change
        slides[index].classList.add('is-entering');
      } else {
        settle();
      }
      texts.forEach((el, i) => el.classList.toggle('is-active', i === index));
      thumbs.forEach((el, i) => {
        el.classList.toggle('is-active', i === index);
        el.setAttribute('aria-pressed', String(i === index));
      });
      if (counter) counter.textContent = String(index + 1);
      if (live) live.setAttribute('aria-live', fromUser ? 'polite' : 'off');
      if (bar) bar.style.transform = `scaleX(${((index + 1) / count).toFixed(4)})`;
    };

    thumbs.forEach((btn) => btn.addEventListener('click', () => go(Number(btn.dataset.goto), true)));
    slider.addEventListener('keydown', (event) => {
      if (!event.target.closest('[data-goto]')) return;
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      go(index + (event.key === 'ArrowRight' ? 1 : -1), true);
      thumbs[index].focus();
    });

    // Swipe the photograph on touch screens.
    const media = $('.slider__media', slider);
    if (media) {
      let startX = null;
      media.addEventListener('pointerdown', (e) => { startX = e.clientX; });
      media.addEventListener('pointerup', (e) => {
        if (startX === null) return;
        const dx = e.clientX - startX;
        startX = null;
        if (Math.abs(dx) > 40) go(index + (dx < 0 ? 1 : -1), true);
      });
      media.addEventListener('pointercancel', () => { startX = null; });
    }

    go(0);
  };

  /* ------------------------------------------------------------------
     YouTube: muted background loops, and a full player on request
     ------------------------------------------------------------------ */
  const YT_ORIGIN = 'https://www.youtube-nocookie.com';
  const YT_HOST = `${YT_ORIGIN}/embed/`;
  const pageOrigin = encodeURIComponent(window.location.origin);
  const bgSrc = (id) => `${YT_HOST}${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&playsinline=1&rel=0&disablekb=1&iv_load_policy=3&modestbranding=1&fs=0&enablejsapi=1&origin=${pageOrigin}`;
  const playerSrc = (id) => `${YT_HOST}${id}?autoplay=1&controls=1&playsinline=1&rel=0&modestbranding=1`;

  const makeFrame = (src, title, interactive) => {
    const frame = document.createElement('iframe');
    frame.src = src;
    frame.title = title;
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    if (interactive) {
      frame.allowFullscreen = true;
    } else {
      frame.tabIndex = -1;
      frame.setAttribute('aria-hidden', 'true');
    }
    return frame;
  };

  // Muted loops stay behind their poster until YouTube reports that they are
  // playing, so its loading spinner and controls never show.
  const waiting = new Set();
  window.addEventListener('message', (event) => {
    if (event.origin !== YT_ORIGIN || typeof event.data !== 'string') return;
    let data;
    try { data = JSON.parse(event.data); } catch (err) { return; }
    const state = data.event === 'onStateChange' ? data.info : data.info && data.info.playerState;
    if (state !== 1) return;
    waiting.forEach((frame) => {
      if (frame.contentWindow !== event.source) return;
      waiting.delete(frame);
      window.setTimeout(() => frame.classList.add('is-ready'), 350);
    });
  });

  const listenTo = (frame) => {
    let tries = 0;
    const ping = () => {
      if (!waiting.has(frame) || tries++ > 20 || !frame.contentWindow) return;
      frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'fbf', channel: 'widget' }), YT_ORIGIN);
      window.setTimeout(ping, 500);
    };
    waiting.add(frame);
    ping();
  };

  const mountFrame = (video, frame, { background }) => {
    const slot = $('[data-yt-slot]', video);
    if (!slot) return;
    slot.replaceChildren(frame);
    frame.addEventListener('load', () => {
      if (background) listenTo(frame);
      else frame.classList.add('is-ready');
    }, { once: true });
  };

  /* Trailer lightbox: the full player with sound and controls */
  const initLightbox = () => {
    const box = $('[data-lightbox]');
    if (!box || typeof box.showModal !== 'function') return null;
    const slot = $('[data-lightbox-slot]', box);
    let opener = null;
    let timer = 0;

    const close = () => {
      if (!box.open) return;
      box.classList.remove('is-open');
      lockScroll(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => box.close(), motionOk() ? 320 : 0);
    };

    box.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
    box.addEventListener('click', (event) => { if (event.target === box) close(); });
    box.addEventListener('close', () => {
      slot.replaceChildren();
      if (opener) opener.focus({ preventScroll: true });
    });
    $$('[data-lightbox-close]', box).forEach((btn) => btn.addEventListener('click', close));

    return (id, trigger) => {
      opener = trigger;
      clearTimeout(timer);
      // Built inside the click, so the browser lets the trailer start with sound.
      slot.replaceChildren(makeFrame(playerSrc(id), 'Face Behind Faces Season 2 trailer', true));
      if (!box.open) box.showModal();
      lockScroll(true);
      requestAnimationFrame(() => box.classList.add('is-open'));
    };
  };

  const initVideos = () => {
    const videos = $$('[data-yt]');
    if (!videos.length) return;

    const saveData = navigator.connection && navigator.connection.saveData;
    const startBackground = (video) => {
      if (video.dataset.ytStarted) return;
      if (!motionOk() || saveData) return;
      video.dataset.ytStarted = 'true';
      mountFrame(video, makeFrame(bgSrc(video.dataset.yt), 'Face Behind Faces trailer, muted preview', false), { background: true });
    };

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          startBackground(entry.target);
          io.unobserve(entry.target);
        });
      }, { rootMargin: '300px 0px' });
      videos.forEach((v) => io.observe(v));
    }

    const openTrailer = initLightbox();
    const trailerId = (videos[0] && videos[0].dataset.yt) || '';
    if (!openTrailer || !trailerId) return;
    $$('[data-play-trailer]').forEach((link) => {
      link.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) return;
        event.preventDefault();
        openTrailer(trailerId, link);
      });
    });
  };

  /* ------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------ */
  splitWords();
  initMenu();
  initIntro();
  // The story's promo starts loading half a screen before the section arrives.
  ambientVideo($('[data-ambient-video]'), { margin: '50% 0px' });
  initReveal();
  initCounters();
  initSlider();
  initVideos();
  initAnchors();

  // The smooth scroller draws the scroll scenes in the same frame it moves the page.
  scroller.onFrame(() => { ticking = false; render(); });
  scroller.setEnabled(motionOk());
  onChange(reducedQuery, () => {
    root.classList.toggle('motion-ok', motionOk());
    scroller.setEnabled(motionOk());
    requestTick();
  });

  window.addEventListener('scroll', requestTick, { passive: true });
  window.addEventListener('resize', requestTick);
  window.addEventListener('load', requestTick);
  onChange(phoneQuery, requestTick);
  render();
})();
