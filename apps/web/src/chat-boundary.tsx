import { Component, use, type ComponentType, type ReactNode } from "react";
import { useLocale } from "./i18n";

// React.lazy also caches a rejected import. Share successful loads but allow
// an explicit local retry after an asset failed to arrive, without reloading
// the page, remounting other charts or sending another turn.
class MissingChunk extends Error {
  reset?: () => void;
}
export function chatChunk<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
) {
  let pending: ReturnType<typeof load> | undefined;
  return function ChatChunk(props: P) {
    if (!pending) {
      const attempt = load().catch((cause) => {
        const error = new MissingChunk("Chat component unavailable", { cause });
        error.reset = () => {
          if (pending === attempt) pending = undefined;
        };
        throw error;
      });
      pending = attempt;
    }
    const View = use(pending).default;
    return <View {...props} />;
  };
}

function Retry({ reset }: { reset: () => void }) {
  const { t: tr } = useLocale();
  return (
    <button type="button" onClick={reset}>
      {tr("重新绘制")}
    </button>
  );
}

// Contain a malformed answer or unavailable chunk to one message/block.
export class ChatBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
  inline?: boolean;
}> {
  state = { failed: false, reset: undefined as (() => void) | undefined };
  static getDerivedStateFromError(error: unknown) {
    return {
      failed: true,
      reset: error instanceof MissingChunk ? error.reset : undefined,
    };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const Wrapper = this.props.inline ? "span" : "div";
    return (
      <Wrapper className="visual-error">
        <Retry
          reset={() => {
            this.state.reset?.();
            this.setState({ failed: false, reset: undefined });
          }}
        />
        {this.props.fallback}
      </Wrapper>
    );
  }
}
