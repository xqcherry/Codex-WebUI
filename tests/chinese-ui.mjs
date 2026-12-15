// Explicitly exercise Simplified Chinese selectors independent of browser locale.
export function chineseUI(page) {
  return page.addInitScript(() => {
    if (!localStorage.getItem("webui-language"))
      localStorage.setItem("webui-language", "zh-CN");
  });
}
