import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { AnimatedValue } from './Glass';
import { reducedMotionQuery } from './motion';

export function ActivityBars({ counts, labels }: { counts: number[]; labels: string[] }) {
  const maximum = Math.max(1, ...counts);
  return <ul className="chart" aria-label="Completed sessions by weekday">
    {counts.map((count, index) => {
      const label = labels[index];
      return <li key={label} aria-label={label + ': ' + count}
        style={{ '--bar-scale': Math.max(.035, count / maximum) } as CSSProperties}>
        <div className="bar-space" aria-hidden="true">
          <span className="bar" />
          <span className="bar-count"><AnimatedValue value={count} /></span>
        </div>
        <span className="bar-label" aria-hidden="true">{label[0]}</span>
      </li>;
    })}
  </ul>;
}

type Point = { x: number; y: number };

function coordinates(points: Point[]) {
  return points.map(({ x, y }) => x.toFixed(2) + ',' + y.toFixed(2)).join(' ');
}

function interpolate(from: Point, to: Point, amount: number): Point {
  return { x: from.x + (to.x - from.x) * amount, y: from.y + (to.y - from.y) * amount };
}

function sample(points: Point[], length: number) {
  return Array.from({ length }, (_, index) => {
    const offset = index * (points.length - 1) / (length - 1);
    const left = Math.floor(offset);
    return interpolate(points[left], points[Math.ceil(offset)], offset - left);
  });
}

export function WeightTrace({ points }: { points: Point[] }) {
  const element = useRef<SVGPolylineElement>(null);
  const previous = useRef<Point[] | null>(null);
  const target = coordinates(points);

  useLayoutEffect(() => {
    const line = element.current;
    if (!line || !target) return;
    const next = target.split(' ').map(pair => {
      const [x, y] = pair.split(',').map(Number);
      return { x, y };
    });
    const preference = window.matchMedia(reducedMotionQuery);
    const start = previous.current;
    if (!start || preference.matches) {
      previous.current = next;
      return;
    }

    // Bound work per frame. The final shape always contains the full series.
    const length = Math.max(2, Math.min(96, Math.max(start.length, next.length)));
    const from = sample(start, length);
    const to = sample(next, length);
    const started = performance.now();
    let frame: number;
    const plot = line.closest('.weight-plot');
    plot?.setAttribute('data-morphing', '');
    line.setAttribute('points', coordinates(from));
    const draw = (now: number) => {
      const time = preference.matches ? 1 : Math.max(0, Math.min(1, (now - started) / 340));
      if (time === 1) {
        previous.current = next;
        line.setAttribute('points', target);
        plot?.removeAttribute('data-morphing');
        return;
      }
      const eased = 1 - (1 - time) ** 3;
      const visible = from.map((point, index) => interpolate(point, to[index], eased));
      previous.current = visible;
      line.setAttribute('points', coordinates(visible));
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      plot?.removeAttribute('data-morphing');
    };
  }, [target]);

  return <polyline ref={element} className="weight-trace" points={target} pathLength="1" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
}
