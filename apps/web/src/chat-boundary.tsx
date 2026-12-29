import {
  Component,
  use,
  useEffect,
  type ComponentType,
  type ReactNode,
} from "react";
import { AppError, createIssue, diagnose, type AppIssue } from "./issue";
import { IssueView, useResource } from "./issue-view";
import { recoverRead } from "./recovery";

class MissingChunk extends AppError {
  retry: () => Promise<unknown>;
  constructor(retry: () => Promise<unknown>, cause: unknown) {
    super("connection.asset", { cause });
    this.retry = retry;
  }
}

// React.lazy caches rejected downloads too. Share only a healthy or in-flight
// module; each mounted fallback owns its wait and cancels it on unmount.
export function chatChunk<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
) {
  let pending: ReturnType<typeof load> | undefined;
  function request(): ReturnType<typeof load> {
    if (pending) return pending;
    const attempt = load().catch((cause) => {
      // React may re-render a suspended tree before the boundary commits.
      // Only the scheduled retry may rotate the rejected promise.
      throw new MissingChunk(() => {
        if (pending === attempt) pending = undefined;
        return request();
      }, cause);
    });
    pending = attempt;
    return attempt;
  }
  return function ChatChunk(props: P) {
    const View = use(request()).default;
    return <View {...props} />;
  };
}

function ChunkRecovery({
  failure,
  ready,
}: {
  failure: MissingChunk;
  ready: () => void;
}) {
  const { data, issue } = useResource("asset", (signal, observe) => {
    // Count the failed Suspense download as attempt zero. Never re-run a
    // model turn or replace the raw text while its renderer is unavailable.
    let first = true;
    let failed = failure;
    return recoverRead(
      async () => {
        if (first) {
          first = false;
          throw failure;
        }
        try {
          await failed.retry();
          return true;
        } catch (error) {
          // Multiple blocks can share a rejected promise. Each retry may
          // replace only its own failed download, not the next attempt.
          if (error instanceof MissingChunk) failed = error;
          throw error;
        }
      },
      signal,
      observe,
    );
  });
  useEffect(() => {
    if (data) ready();
  }, [data, ready]);
  return <IssueView issue={issue} />;
}

// Contain a malformed answer or unavailable chunk to one message/block.
export class ChatBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
  inline?: boolean;
}> {
  state = { error: undefined as AppIssue | MissingChunk | undefined };
  static getDerivedStateFromError(error: unknown) {
    return {
      error:
        error instanceof MissingChunk ? error : createIssue("operation.render"),
    };
  }
  componentDidCatch(error: unknown) {
    if (!(error instanceof MissingChunk))
      this.setState({
        error: diagnose(createIssue("operation.render"), "render"),
      });
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const Wrapper = this.props.inline ? "span" : "div";
    return (
      <Wrapper className="visual-error">
        {error instanceof MissingChunk ? (
          <ChunkRecovery
            failure={error}
            ready={() => this.setState({ error: undefined })}
          />
        ) : (
          <IssueView issue={error} />
        )}
        {this.props.fallback}
      </Wrapper>
    );
  }
}
