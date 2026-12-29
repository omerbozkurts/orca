import { Component, type ReactNode } from 'react';
import { tr } from '../tr.ts';

/** Bir görünüm çizilemezse yalnızca o alan hata gösterir, sohbet ve onaylar çalışmayı sürdürür. */
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 text-soft">
        <p>{tr.viewFailed}</p>
        <button type="button" className="btn" onClick={() => this.setState({ failed: false })}>{tr.retry}</button>
      </div>
    );
  }
}
