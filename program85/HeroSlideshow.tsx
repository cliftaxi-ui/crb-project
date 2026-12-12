"use client";

import { useEffect, useRef, useState } from "react";

const SLIDES = ["slide-1", "slide-2", "slide-3", "slide-4", "slide-5"];

export function HeroSlideshow() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    setReady(true);
    const onMq = () => setIndex((i) => i);
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  }, []);

  useEffect(() => {
    if (paused || !ready) return;
    let cancelled = false;
    const tick = () => {
      const delay = 5000 + Math.random() * 2000; // 5–7 секунд
      timerRef.current = setTimeout(() => {
        if (cancelled) return;
        setIndex((i) => (i + 1) % SLIDES.length);
        tick();
      }, delay);
    };
    tick();
    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [paused, ready]);

  const mobile = typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches;

  return (
    <div
      className="absolute inset-0 -z-10 overflow-hidden bg-[#102a14]"
      aria-hidden="true"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {SLIDES.map((name, i) => (
        <div
          key={name}
          className="parallax-bg absolute inset-0 bg-cover bg-center transition-opacity duration-[1400ms] ease-in-out"
          style={{
            opacity: i === index ? 1 : 0,
            backgroundImage: ready ? `url(/img/backgrounds/${name}${mobile ? "-768" : ""}.webp)` : undefined,
          }}
        />
      ))}
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.5)" }} />
      <div className="absolute inset-0 bg-gradient-to-r from-black/35 via-transparent to-transparent" />
    </div>
  );
}
