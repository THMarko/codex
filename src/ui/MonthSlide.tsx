import { Component, createRef, type ReactNode } from 'react';
import { animateElement, easeOut, reducedMotion } from './motion';

type SlideProps = { month: string; children: ReactNode };
type Snapshot = { previousGrid: HTMLElement; height: number; direction: number };

export default class MonthSlide extends Component<SlideProps> {
  private readonly viewport = createRef<HTMLDivElement>();
  private readonly grid = createRef<HTMLDivElement>();
  private readonly outgoing = createRef<HTMLDivElement>();
  private animations: Animation[] = [];

  getSnapshotBeforeUpdate(previous: SlideProps): Snapshot | null {
    const grid = this.grid.current;
    if (previous.month === this.props.month || !grid || reducedMotion() || typeof grid.animate !== 'function') return null;

    // Snapshot only the compact month grid before React replaces its days.
    const previousGrid = grid.cloneNode(true) as HTMLElement;
    previousGrid.querySelectorAll('button').forEach(button => { button.tabIndex = -1; });
    return { previousGrid, height: grid.offsetHeight, direction: this.props.month > previous.month ? 1 : -1 };
  }

  componentDidUpdate(previous: SlideProps, _state: unknown, snapshot: Snapshot | null) {
    if (previous.month === this.props.month) return;
    this.stop();
    const { current: grid } = this.grid;
    const { current: outgoing } = this.outgoing;
    const { current: viewport } = this.viewport;
    if (!snapshot || !grid || !outgoing || !viewport) return;

    outgoing.replaceChildren(snapshot.previousGrid);
    const timing = { duration: 290, easing: easeOut, fill: 'backwards' } as const;
    const restingHeight = grid.offsetHeight;
    const direction = snapshot.direction * 100;
    const animations = [
      animateElement(grid, [{ transform: `translate3d(${direction}%,0,0)` }, { transform: 'none' }], timing),
      animateElement(outgoing, [{ transform: 'none' }, { transform: `translate3d(${-direction}%,0,0)` }], {
        ...timing, fill: 'forwards',
      }),
      snapshot.height !== restingHeight ? animateElement(viewport, [
        { height: `${snapshot.height}px` }, { height: `${restingHeight}px` },
      ], timing) : undefined,
    ].filter((animation): animation is Animation => !!animation);
    this.animations = animations;
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (this.animations === animations) this.stop();
    });
  }

  componentWillUnmount() { this.stop(); }

  private stop() {
    this.animations.forEach(animation => animation.cancel());
    this.animations = [];
    this.outgoing.current?.replaceChildren();
  }

  render() {
    return <div ref={this.viewport} className="month-viewport">
      <div ref={this.grid}>{this.props.children}</div>
      <div ref={this.outgoing} className="month-outgoing" inert aria-hidden="true" />
    </div>;
  }
}
