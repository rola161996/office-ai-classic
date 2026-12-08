import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { error: Error | null };

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("UI error:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="grid min-h-screen place-items-center bg-ink p-6 text-slate-200">
          <div className="card max-w-lg p-6">
            <h1 className="text-lg font-bold text-white">Terjadi kesalahan tampilan</h1>
            <p className="mt-2 text-sm text-slate-400">
              Muat ulang halaman. Jika berulang, periksa console browser dan log backend.
            </p>
            <pre className="mt-3 max-h-32 overflow-auto rounded-lg border border-edge bg-ink/60 p-2 text-[11px] text-rose-300">
              {this.state.error.message}
            </pre>
            <button className="btn-primary btn-sm mt-4" onClick={() => location.reload()}>
              Muat ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
