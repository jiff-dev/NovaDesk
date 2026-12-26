'use strict';
// NovaDesk Fast mode: AnyDesk-style video.
//
// Instead of WebRTC's video-call pipeline (jitter buffer, call-style rate control,
// automatic down-scaling), the host encodes screen frames itself with WebCodecs
// (GPU encoder when available, low-latency settings) and sends them over a reliable,
// ordered data channel. The viewer decodes each frame and draws it the moment it
// arrives: no buffering. When the network or encoder falls behind, raw frames are
// skipped BEFORE encoding, so delay never piles up and the stream never breaks.
//
// Channel 'video' messages:
//   string  -> JSON config {t:'cfg', codec, w, h}
//   binary  -> frame part: [u32 frameId][u16 part][u16 parts][u8 key][u8 0] + bytes

const FastVideo = (() => {
  const PART = 60000; // stays well under the data channel message limit
  const HEADER = 10;

  // bits per pixel per frame: 1080p60 Smooth ≈ 11 Mbps, plenty for crisp desktop content
  const PRESETS = {
    ultra: { fps: 120, bpp: 0.10 },
    smooth: { fps: 60, bpp: 0.09 },
    balanced: { fps: 60, bpp: 0.05 },
    sharp: { fps: 30, bpp: 0.20 },
  };
  const MIN_RATE = 1_200_000, START_RATE = 8_000_000;
  const bitrateFor = (w, h, fps, bpp) => Math.round(Math.min(80e6, Math.max(3e6, w * h * fps * bpp)));

  function supported() {
    return typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' && typeof MediaStreamTrackProcessor === 'function';
  }

  // GPU first (H.264 High, Main, then VP9), else VP8 which is quick in software.
  async function pickEncoder(width, height, framerate, bitrate, softwareOnly) {
    const base = { width, height, framerate, bitrate, latencyMode: 'realtime', bitrateMode: 'variable' };
    const candidates = [
      { codec: 'avc1.640034', hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' }, gpu: true },
      { codec: 'avc1.4d0034', hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' }, gpu: true },
      { codec: 'vp09.00.41.08', hardwareAcceleration: 'prefer-hardware', gpu: true },
      { codec: 'vp8', hardwareAcceleration: 'prefer-software', gpu: false },
    ];
    for (const { gpu, ...c } of candidates) {
      if (softwareOnly && gpu) continue;
      try {
        const r = await VideoEncoder.isConfigSupported({ ...base, ...c });
        if (r.supported) return { config: r.config, gpu };
      } catch { /* try the next one */ }
    }
    return null;
  }

  // ---------------------------------------------------------------- host side
  function startSender(track, channel, { quality = 'smooth', onConfig, onScale, onStruggle, softwareOnly = false, maxBitrate = 0 } = {}) {
    const st = {
      stopped: false, quality, forceKey: true, lastKey: 0, frameId: 0, reconfig: false,
      encMs: 0, gpu: false, codec: '', width: 0, height: 0,
      // per-second counters (read and reset by stats)
      sentBytes: 0, frames: 0, droppedNet: 0, droppedEnc: 0,
      scale: 1, stalls: 0, softwareOnly,
      rate: 0, target: 0, // bits/s: what the encoder makes now, and what the preset wants
    };
    // Settings: upload limit (Mbps -> bits/s), 0 = no limit
    const cap = (b) => (maxBitrate > 0 ? Math.min(b, maxBitrate) : b);
    // A graphics driver can get stuck: the encoder stops giving frames back, without any error,
    // and the picture freezes for good. Spot that, start a fresh encoder, and after it happens
    // twice (or it keeps erroring) switch to the CPU encoder, which doesn't get stuck.
    let busySince = 0, errorsInARow = 0; // busySince: when frames started waiting on a busy encoder
    const stuck = () => {
      st.stalls++;
      if (st.gpu && st.stalls >= 2) st.softwareOnly = true;
      console.warn('fast video: encoder stuck, restarting', st.stalls, st.softwareOnly ? '(cpu)' : '');
      st.reconfig = true;
    };
    // CPU encoder falling behind -> capture smaller (75%, then 50%); back up when it's easy again.
    let behindSecs = 0, easySecs = 0, secFrames = 0, secDropped = 0;
    let lastDown = 0;
    // Fit the connection, like AnyDesk: the PC at the other end often uploads only 1-10 Mbps. Sending
    // more than gets through makes data queue up: seconds of delay, skipped frames, freezes.
    // linkCap = what the connection carries (measured while it's full, else allowed to grow). The
    // channel may hold ~150 ms of that; the encoder's bitrate drops when data stays queued up and
    // climbs back step by step once it's been clear for a couple of seconds.
    let cleanSecs = 0, secNetDropped = 0, secBytes = 0, lastRateChange = 0, lastBuffered = 0, secBufSum = 0, secBufN = 0;
    let linkCap = START_RATE;
    const health = [], startedAt = performance.now();
    const adaptRate = () => {
      const queued = channel.bufferedAmount;
      const carried = Math.max(0, secBytes - (queued - lastBuffered)) * 8; // bits that left this second
      lastBuffered = queued;
      const sent = secFrames + secNetDropped;
      const fill = secBufN ? secBufSum / secBufN / maxBuffered : 0; // how full the channel was on average
      // full most of the time AND skipping frames = sending more than the connection carries
      const congested = sent > 3 && fill > 0.4 && secNetDropped / sent > 0.05;
      // Lossy network (bad Wi-Fi): the reliable channel slows to a crawl after each lost packet, so
      // most frames can't get out and the picture freezes. Over the last 5 s, more than a third of
      // the frames that wanted to go out couldn't -> tell the session, which moves the picture to
      // WebRTC's own video path (built for packet loss).
      health.push([sent, secNetDropped]); if (health.length > 5) health.shift();
      const hs = health.reduce((a, [s]) => a + s, 0), hd = health.reduce((a, [, d]) => a + d, 0);
      if (!st.struggled && health.length === 5 && hs >= 40 && hd / hs > 0.35 && performance.now() - startedAt > 6000) { st.struggled = true; onStruggle?.(); }
      linkCap = congested ? Math.max(MIN_RATE, carried) : Math.max(linkCap * 1.05, carried);
      st.link = linkCap;
      if (!encoder || encoder.state !== 'configured' || !st.target) return;
      cleanSecs = congested || fill > 0.25 ? 0 : cleanSecs + 1;
      const now = performance.now();
      let next = st.rate;
      if (congested) next = Math.max(MIN_RATE, Math.min(st.rate * 0.75, carried * 0.85));
      else if (cleanSecs >= 2 && st.rate < st.target) next = Math.min(st.target, st.rate * 1.25);
      // small or too-frequent changes aren't worth it (each one can cost the encoder a keyframe)
      if (Math.abs(next - st.rate) / st.rate < 0.1 || (now - lastRateChange < 1500 && !congested)) return;
      lastRateChange = now;
      cleanSecs = 0;
      setRate(next);
    };
    const scaler = setInterval(() => {
      if (st.stopped) return clearInterval(scaler);
      adaptRate();
      maxBuffered = bufferFor(linkCap);
      secNetDropped = 0; secBytes = 0; secBufSum = 0; secBufN = 0;
      const total = secFrames + secDropped;
      const p = PRESETS[st.quality] || PRESETS.smooth;
      const budget = 1000 / p.fps;
      // behind = skipping lots of frames, or each frame takes much longer to encode than the frame time
      const behind = !st.gpu && total > 3 && (secDropped / total > 0.3 || st.encMs > budget * 1.5);
      const easy = st.encMs < (1000 / p.fps) * 0.35 && secDropped === 0;
      behindSecs = behind ? behindSecs + 1 : 0;
      easySecs = easy ? easySecs + 1 : 0;
      secFrames = 0; secDropped = 0;
      let next = st.scale;
      if (behindSecs >= 2 && st.scale > 0.5) next = st.scale > 0.75 ? 0.75 : 0.5;
      if (st.encMs > budget * 4 && st.scale > 0.5) next = 0.5; // way behind: go straight to half size
      // going back up needs a calm stretch; much longer if we only just had to step down
      else if (easySecs >= (Date.now() - lastDown < 60000 ? 30 : 8) && st.scale < 1) next = st.scale < 0.75 ? 0.75 : 1;
      if (next < st.scale) lastDown = Date.now();
      if (next !== st.scale) { st.scale = next; behindSecs = 0; easySecs = 0; onScale?.(next); }
    }, 1000);
    const pending = new Map();
    let encoder = null;
    let maxBuffered = 1 << 20;
    channel.bufferedAmountLowThreshold = 256 * 1024;

    const header = (msg, id, i, parts, key) => {
      const dv = new DataView(msg.buffer, msg.byteOffset);
      dv.setUint32(0, id);
      dv.setUint16(4, i);
      dv.setUint16(6, parts);
      msg[8] = key ? 1 : 0;
    };
    // Encoded frames go straight into the outgoing message (no extra copy for normal frames)
    const send = (chunk, key) => {
      const id = st.frameId++ >>> 0;
      const len = chunk.byteLength;
      const parts = Math.max(1, Math.ceil(len / PART));
      if (parts === 1) {
        const msg = new Uint8Array(HEADER + len);
        chunk.copyTo(msg.subarray(HEADER));
        header(msg, id, 0, 1, key);
        if (channel.readyState === 'open') channel.send(msg);
      } else {
        const buf = new Uint8Array(len);
        chunk.copyTo(buf);
        for (let i = 0; i < parts; i++) {
          const body = buf.subarray(i * PART, (i + 1) * PART);
          const msg = new Uint8Array(HEADER + body.length);
          header(msg, id, i, parts, key);
          msg.set(body, HEADER);
          if (channel.readyState === 'open') channel.send(msg);
        }
      }
      st.sentBytes += len;
      secBytes += len;
      st.frames++;
    };
    let encConfig = null;
    // How much may wait in the channel before we skip frames: ~150 ms of what the connection carries.
    // On a slow link a big fixed buffer is what turns into seconds of delay.
    const bufferFor = (rate) => Math.max(64 * 1024, Math.round((rate / 8) * 0.15));
    function setRate(r) {
      st.rate = Math.round(r);
      if (!encConfig || !encoder || encoder.state !== 'configured') return;
      encConfig = { ...encConfig, bitrate: st.rate };
      try { encoder.configure(encConfig); } catch (e) { console.warn('bitrate change', e); st.reconfig = true; }
    }

    async function configure(w, h) {
      const p = PRESETS[st.quality] || PRESETS.smooth;
      let fps = p.fps;
      let bitrate = cap(bitrateFor(w, h, fps, p.bpp));
      let pick = await pickEncoder(w, h, fps, bitrate, st.softwareOnly);
      // No GPU encoder (e.g. graphics driver missing or being reinstalled): 120 fps on the CPU only
      // makes things worse, so cap at 60.
      st.cpuCapped = false;
      if (pick && !pick.gpu && fps > 60) {
        fps = 60;
        bitrate = cap(bitrateFor(w, h, fps, p.bpp));
        pick = await pickEncoder(w, h, fps, bitrate, st.softwareOnly);
        st.cpuCapped = true;
      }
      st.fps = fps;
      if (!pick) throw new Error('no video encoder');
      try { encoder?.close(); } catch {}
      encoder = new VideoEncoder({
        output: (chunk) => {
          const t0 = pending.get(chunk.timestamp);
          if (t0 != null) { st.encMs = st.encMs * 0.8 + (performance.now() - t0) * 0.2; pending.delete(chunk.timestamp); }
          if (pending.size > 50) pending.clear();
          busySince = 0;
          errorsInARow = 0;
          send(chunk, chunk.type === 'key');
        },
        error: (e) => {
          console.warn('encoder error', e);
          if (++errorsInARow >= 3 && st.gpu) st.softwareOnly = true;
          st.reconfig = true;
        },
      });
      // Start at what the connection carried so far (or a rate most connections handle), then climb
      const start = Math.min(bitrate, st.rate || START_RATE);
      encConfig = { ...pick.config, bitrate: start };
      encoder.configure(encConfig);
      Object.assign(st, { gpu: pick.gpu, codec: pick.config.codec, width: w, height: h, forceKey: true, target: bitrate, rate: start });
      busySince = 0;
      maxBuffered = bufferFor(linkCap);
      cleanSecs = 0;
      if (channel.readyState === 'open') channel.send(JSON.stringify({ t: 'cfg', codec: pick.config.codec, w, h }));
      onConfig?.(st);
    }

    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    (async () => {
      while (!st.stopped) {
        let frame;
        try {
          const r = await reader.read();
          if (r.done) break;
          frame = r.value;
          if (channel.readyState !== 'open') { frame.close(); continue; }
          const w = frame.displayWidth & ~1, h = frame.displayHeight & ~1;
          if (!encoder || encoder.state === 'closed' || st.reconfig || w !== st.width || h !== st.height) {
            st.reconfig = false;
            await configure(w, h);
          }
          // Behind? Skip this raw frame (safe: nothing references it), so delay never builds up.
          // Never queue frames behind a busy encoder: queued frames are pure delay.
          if (encoder.encodeQueueSize > 0) {
            st.droppedEnc++; secDropped++; frame.close();
            const t = performance.now();
            if (!busySince) busySince = t;
            else if (t - busySince > 1500) { busySince = 0; stuck(); }
            continue;
          }
          secBufSum += channel.bufferedAmount; secBufN++;
          if (channel.bufferedAmount > maxBuffered) { st.droppedNet++; secNetDropped++; frame.close(); continue; }
          const now = performance.now();
          // The channel is reliable, so keyframes are only needed on start, resize or when the viewer asks.
          // A safety keyframe every 60 s; frequent ones only cause hitches (keyframes are big).
          const key = st.forceKey || now - st.lastKey > 60000;
          if (key) { st.forceKey = false; st.lastKey = now; }
          pending.set(frame.timestamp, now);
          secFrames++;
          encoder.encode(frame, { keyFrame: key });
          frame.close();
        } catch (e) {
          try { frame?.close(); } catch {}
          if (!st.stopped) { console.warn('fast video', e); await new Promise((r) => setTimeout(r, 200)); }
        }
      }
    })();

    return {
      stats: st,
      setQuality(q) { if (PRESETS[q] && q !== st.quality) { st.quality = q; st.reconfig = true; } },
      forceKey() { st.forceKey = true; },
      stop() {
        st.stopped = true;
        clearInterval(scaler);
        reader.cancel().catch(() => {});
        try { encoder?.close(); } catch {}
      },
    };
  }

  // ---------------------------------------------------------------- viewer side
  function startReceiver(channel, canvas, { onFirstFrame, onResize, requestKey, softwareOnly: cpuOnly = false } = {}) {
    channel.binaryType = 'arraybuffer';
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    const st = { frames: 0, bytes: 0, decMs: 0, width: 0, height: 0, codec: '', errors: 0, stalls: 0 };
    let decoder = null;
    let config = null;
    let waitKey = true;
    let ts = 0;
    let assembling = null;
    const started = new Map();
    let first = true;
    let lastKeyAsk = 0;

    const askKey = () => {
      const now = performance.now();
      if (now - lastKeyAsk > 500) { lastKeyAsk = now; requestKey?.(); }
    };

    let decoderConfig = null; // the config that's known to work on this PC
    let softwareOnly = cpuOnly, stopped = false;
    async function pickDecoder(c) {
      for (const hardwareAcceleration of softwareOnly ? ['prefer-software'] : ['prefer-hardware', 'no-preference', 'prefer-software']) {
        const cfgTry = { codec: c.codec, codedWidth: c.w, codedHeight: c.h, hardwareAcceleration, optimizeForLatency: true };
        try { if ((await VideoDecoder.isConfigSupported(cfgTry)).supported) return cfgTry; } catch {}
      }
      return null;
    }
    let errorsInARow = 0;
    // Frames fed to the decoder since it last gave one back. A decoder may hold one frame, but
    // several in a row with nothing back means the graphics driver got stuck (frozen picture).
    let fedSinceOut = 0, lastOut = performance.now();
    // Stuck or failing GPU decoder: use the CPU one from now on (slower, but it doesn't freeze).
    function toSoftware() {
      if (softwareOnly || !config) return false;
      softwareOnly = true;
      console.warn('fast video: switching to the CPU decoder');
      const want = config;
      pickDecoder(want).then((dc) => {
        if (config !== want || !dc || stopped) return;
        decoderConfig = dc;
        st.gpuDecode = false;
        errorsInARow = 0;
        waitKey = true;
        makeDecoder();
        askKey();
      });
      return true;
    }
    const dog = setInterval(() => {
      if (!decoder || decoder.state !== 'configured') return;
      if (fedSinceOut >= 3 && performance.now() - lastOut > 1000) {
        st.stalls++;
        console.warn('fast video: decoder stuck, restarting', st.stalls);
        fedSinceOut = 0;
        waitKey = true;
        if (!(st.stalls >= 2 && toSoftware())) { makeDecoder(); askKey(); }
      }
    }, 250);
    function makeDecoder() {
      try { decoder?.close(); } catch {}
      decoder = new VideoDecoder({
        output: (frame) => {
          const t0 = started.get(frame.timestamp);
          if (t0 != null) { st.decMs = st.decMs * 0.8 + (performance.now() - t0) * 0.2; started.delete(frame.timestamp); }
          const w = frame.displayWidth, h = frame.displayHeight;
          st.width = w; st.height = h; // always (the canvas may already have this size from before)
          if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; onResize?.(w, h); }
          ctx.drawImage(frame, 0, 0); // shown at the next screen refresh, no queue
          frame.close();
          st.frames++;
          errorsInARow = 0;
          fedSinceOut = 0;
          lastOut = performance.now();
          if (first) { first = false; onFirstFrame?.(); }
        },
        error: (e) => {
          console.warn('decoder error', e);
          st.errors++;
          waitKey = true;
          fedSinceOut = 0;
          // Keeps failing on the GPU: use the CPU decoder. Otherwise retry, slower and slower, but
          // never give up (giving up = a picture frozen until reconnecting).
          if (++errorsInARow >= 4 && toSoftware()) return;
          setTimeout(() => { if (!stopped) { makeDecoder(); askKey(); } }, Math.min(2000, errorsInARow > 3 ? 250 * errorsInARow : 0));
        },
      });
      if (decoderConfig) decoder.configure(decoderConfig);
    }

    function decode(data, key) {
      if (!decoder || decoder.state !== 'configured') return;
      if (waitKey && !key) { askKey(); return; }
      waitKey = false;
      // Never let decoded frames queue up: if the decoder is behind, wait for a fresh keyframe.
      if (decoder.decodeQueueSize > 3 && !key) { waitKey = true; askKey(); return; }
      const t = (ts += 1000);
      started.set(t, performance.now());
      fedSinceOut++;
      if (started.size > 50) started.clear();
      try {
        decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: t, data }));
      } catch (e) { waitKey = true; askKey(); }
    }

    channel.onmessage = (e) => {
      if (typeof e.data === 'string') {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.t === 'cfg' && typeof m.codec === 'string') {
          config = { codec: m.codec, w: m.w | 0, h: m.h | 0 };
          st.codec = m.codec;
          waitKey = true;
          const want = config;
          pickDecoder(want).then((dc) => {
            if (config !== want || stopped) return;
            if (!dc) { console.warn('no decoder for', want.codec); return; }
            decoderConfig = dc;
            st.gpuDecode = dc.hardwareAcceleration === 'prefer-hardware';
            errorsInARow = 0;
            makeDecoder();
            askKey();
          });
        }
        return;
      }
      const d = new Uint8Array(e.data);
      if (d.length < HEADER) return;
      st.bytes += d.length;
      const dv = new DataView(d.buffer, d.byteOffset);
      const id = dv.getUint32(0), part = dv.getUint16(4), parts = dv.getUint16(6), key = d[8] === 1;
      const body = d.subarray(HEADER);
      if (parts === 1) return decode(body, key);
      if (!assembling || assembling.id !== id) assembling = { id, parts, key, chunks: new Array(parts), size: 0, got: 0 };
      if (part >= parts || assembling.chunks[part]) return;
      assembling.chunks[part] = body;
      assembling.size += body.length;
      if (++assembling.got === parts) {
        const buf = new Uint8Array(assembling.size);
        let off = 0;
        for (const c of assembling.chunks) { buf.set(c, off); off += c.length; }
        assembling = null;
        decode(buf, key);
      }
    };

    return {
      stats: st,
      stop() { stopped = true; clearInterval(dog); channel.onmessage = null; try { decoder?.close(); } catch {} },
    };
  }

  return { supported, startSender, startReceiver, PRESETS };
})();
