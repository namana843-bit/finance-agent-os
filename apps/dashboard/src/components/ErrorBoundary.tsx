import { Component, ErrorInfo, ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
}

/** Crash fallback for the dashboard. Plain elements only - no UI kit imports. */
export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    componentStack: null,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught an unhandled error:", error, errorInfo);
    // Keep the full component stack visible in the fallback UI so render
    // errors are never hidden behind a generic message.
    this.setState({ componentStack: errorInfo.componentStack ?? null });
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen w-full items-center justify-center bg-gray-50 p-6 text-gray-900">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-lg">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-100 text-lg text-red-600">
                !
              </div>
              <div>
                <div className="text-base font-bold">Something went wrong</div>
                <div className="mt-0.5 text-xs text-gray-500">
                  An error occurred while displaying the app.
                </div>
              </div>
            </div>

            <div className="break-all rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-xs text-gray-600">
              {this.state.error?.message || "Unknown runtime error"}
            </div>
            {this.state.componentStack ? (
              <details className="text-xs">
                <summary className="cursor-pointer text-gray-500">Component stack</summary>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-[10px] text-gray-600">
                  {this.state.componentStack}
                </pre>
              </details>
            ) : null}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, error: null });
                  window.location.reload();
                }}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100"
              >
                Reload app
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
