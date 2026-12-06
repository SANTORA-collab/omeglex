// AI safety guard: checks video frames for nudity directly in the browser
// (nsfwjs + TensorFlow.js). Frames never leave the device.
//  - Remote video: blurred as soon as something looks suspicious, and the
//    person is auto-reported + skipped if it's confirmed on the next check.
//  - Own camera: if flagged, your video is paused and you get a warning.
window.Guard = (() => {
  'use strict';
  const BASE = '/vendor/nsfwjs';
  const FILES = [
    BASE + '/models/mobilenet_v2/model.min.js',
    BASE + '/models/mobilenet_v2/group1-shard1of1.min.js',
    BASE + '/browser/nsfwjs.min.js',
  ];
  const THRESHOLD = 0.6; // Porn + Hentai probability
  let modelPromise = null;
  let busy = false;
  let stopRemoteFn = null;
  let stopLocalFn = null;

  const loadScript = (src) =>
    new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = resolve;
      s.onerror = () => reject(new Error('failed to load ' + src));
      document.head.appendChild(s);
    });

  function prepare() {
    if (!modelPromise) {
      modelPromise = (async () => {
        for (const f of FILES) await loadScript(f);
        return window.nsfwjs.load();
      })().catch((e) => {
        console.warn('[guard] disabled:', e && e.message);
        return null;
      });
    }
    return modelPromise;
  }

  async function score(model, video) {
    if (!video || video.readyState < 2 || !video.videoWidth) return 0;
    const preds = await model.classify(video, 5);
    let s = 0;
    for (const p of preds) if (p.className === 'Porn' || p.className === 'Hentai') s += p.probability;
    return s;
  }

  function watch(video, opts) {
    let stopped = false;
    let hits = 0;
    let timer = null;
    const loop = async () => {
      if (stopped) return;
      const model = await prepare();
      if (!model || stopped) return;
      if (!busy && !document.hidden) {
        busy = true;
        try {
          const s = await score(model, video);
          if (stopped) return;
          if (s >= THRESHOLD) {
            hits++;
            if (opts.onSuspect) opts.onSuspect(true);
            if (hits >= opts.hits) {
              hits = 0;
              opts.onFlag(s);
            }
          } else {
            if (hits > 0 && opts.onSuspect) opts.onSuspect(false);
            hits = 0;
          }
        } catch (e) {
          /* ignore a bad frame */
        } finally {
          busy = false;
        }
      }
      if (!stopped) timer = setTimeout(loop, opts.every);
    };
    timer = setTimeout(loop, opts.delay || 300);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  return {
    prepare,
    watchRemote(video, onFlag, onSuspect) {
      this.stopRemote();
      stopRemoteFn = watch(video, { every: 700, hits: 2, onFlag, onSuspect });
    },
    stopRemote() {
      if (stopRemoteFn) stopRemoteFn();
      stopRemoteFn = null;
    },
    watchLocal(video, onFlag) {
      this.stopLocal();
      stopLocalFn = watch(video, { every: 2500, hits: 2, onFlag, delay: 2000 });
    },
    stopLocal() {
      if (stopLocalFn) stopLocalFn();
      stopLocalFn = null;
    },
  };
})();
