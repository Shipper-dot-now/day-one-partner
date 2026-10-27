"use client";
import { useEffect, useRef, useState } from "react";

// Pacing Daniel signed off on: calm, about 9 seconds in all.
const heyAt = 400;
const heyHold = 2200;
const firstLands = 620;
const monthsFrom = 3600;
const monthGap = 380;
const landsAfter = 560;

const billFiles = ["/bills/bill-50.jpg", "/bills/bill-100.jpg"];

/**
 * Runs the money moment: the first bill comes to the front ("Hey! This one's
 * for you!"), then each month of the old platform is crossed off and its bill
 * flies into the pocket. Returns how far along it is plus the refs it flies
 * between. Reduced motion jumps to the end.
 */
export function useMoneySequence({
  active,
  bill,
  tag,
}: {
  active: boolean;
  bill: string;
  tag: string;
}) {
  const card = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const hey = useRef<HTMLDivElement>(null);
  const tiles = useRef<(HTMLLIElement | null)[]>([]);
  const [crossed, setCrossed] = useState(0);
  const [landed, setLanded] = useState(0);
  const [showHey, setShowHey] = useState(false);

  useEffect(() => {
    // Decode both bills before the first one flies, so it doesn't stutter.
    for (const src of billFiles) {
      const image = new Image();
      image.src = src;
      image.decode().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    setCrossed(0);
    setLanded(0);
    setShowHey(false);
    if (!active) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCrossed(12);
      setLanded(12);
      return;
    }
    const timers: number[] = [];
    const at = (ms: number, run: () => void) =>
      timers.push(window.setTimeout(run, ms));
    const flyFrom = (from: HTMLElement | null | undefined, scale?: number) =>
      fly({ card: card.current, from, to: stack.current, bill, tag, scale });
    at(heyAt, () => {
      setShowHey(true);
      setCrossed(1);
    });
    at(heyAt + heyHold, () => {
      flyFrom(hey.current?.querySelector("img"));
      setShowHey(false);
    });
    at(heyAt + heyHold + firstLands, () => setLanded(1));
    for (let month = 1; month < 12; month++) {
      const start = monthsFrom + (month - 1) * monthGap;
      at(start, () => {
        setCrossed(month + 1);
        flyFrom(tiles.current[month], 0.5);
      });
      at(start + landsAfter, () => setLanded(month + 1));
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [active, bill, tag]);

  return {
    refs: { card, stack, hey, tiles },
    crossed,
    landed,
    showHey,
  };
}

/** A bill with its "✓ $99+" tag flies from `from` to the pocket's stack. */
function fly({
  card,
  from,
  to,
  bill,
  tag,
  scale,
}: {
  card: HTMLElement | null;
  from: HTMLElement | null | undefined;
  to: HTMLElement | null;
  bill: string;
  tag: string;
  scale?: number;
}) {
  if (!card || !from || !to) return;
  const box = card.getBoundingClientRect();
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  const size = scale ?? start.width / end.width;
  const note = document.createElement("div");
  note.className = "pointer-events-none absolute z-20";
  Object.assign(note.style, {
    left: `${end.left - box.left}px`,
    top: `${end.top - box.top}px`,
    width: `${end.width}px`,
    aspectRatio: "960 / 409",
    transformOrigin: "0 0",
    willChange: "transform",
  });
  const image = document.createElement("img");
  image.src = bill;
  image.alt = "";
  image.className = "block size-full rounded-[3px] shadow-sm";
  const label = document.createElement("span");
  label.textContent = tag;
  label.className =
    "absolute -top-3 -right-2.5 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-primary-foreground shadow";
  note.append(image, label);
  card.append(note);
  const dx = start.left + start.width / 2 - (end.left + (end.width * size) / 2);
  const dy = start.top - end.top;
  note.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${size}) rotate(-8deg)` },
      { transform: "none" },
    ],
    { duration: scale ? 600 : 650, easing: "cubic-bezier(.3,.7,.3,1)" },
  ).onfinish = () => note.remove();
}
