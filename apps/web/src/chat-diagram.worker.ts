// Only the supported grammars, in a terminable worker with no access to the DOM.
import mermaid from "@mermaid-js/mermaid-base";
import flowchart from "@mermaid-js/diagram-flowchart";
import state from "@mermaid-js/diagram-state";
import sequence from "@mermaid-js/diagram-sequence";

mermaid.registerPlugins([flowchart, state, sequence]);
self.onmessage = async ({ data }) => {
  try {
    mermaid.initialize({
      securityLevel: "strict",
      theme: data.dark ? "dark" : "default",
      startOnLoad: false,
    });
    const { svg, width, height } = await mermaid.render("chart", data.source);
    if (
      svg.length > 1_500_000 ||
      !(width > 0 && height > 0) ||
      width > 18000 ||
      height > 18000 ||
      /<(?:script|foreignObject|image|iframe)\b/i.test(svg)
    )
      throw Error();
    self.postMessage({ svg, width, height });
  } catch {
    self.postMessage(null);
  }
};
