import assert from "node:assert/strict";

export const sampleMarkdown = [
  "- [ ] 检查任务列表换行后，正文与首行文字对齐。" +
    "继续阅读".repeat(12) +
    "\n  - [x] 已完成\n  - 普通条目\n- 普通列表",
  "1. 有序列表",
  "> 引用\n> > 嵌套引用\n> > - [普通链接](https://example.org/)",
  "| 左 | 中 | 右 |\n| :--- | :---: | ---: |\n| 中文 | `" +
    "long_path".repeat(12) +
    "` | 3 |",
  "两处引用[^1]，再次引用[^1]。",
  "[^1]: 同一条脚注",
].join("\n\n");

export async function checkTasks(article) {
  const tasks = await article.locator(".task-list-item").evaluateAll((items) =>
    items.map((item) => {
      const box = item.querySelector(":scope > input, :scope > p > input");
      const rect = box.getBoundingClientRect();
      const style = getComputedStyle(item);
      return {
        checked: box.checked,
        disabled: box.disabled,
        marker: style.listStyleType,
        sized: Math.abs(rect.width - parseFloat(style.fontSize)) <= 1,
        centered:
          Math.abs(
            rect.y +
              rect.height / 2 -
              item.getBoundingClientRect().y -
              parseFloat(style.lineHeight) / 2,
          ) <= 2,
      };
    }),
  );
  assert.deepEqual(
    tasks,
    [false, true].map((checked) => ({
      checked,
      disabled: true,
      marker: "none",
      sized: true,
      centered: true,
    })),
  );
}

export async function checkMarkdown(article) {
  await checkTasks(article);
  assert(
    await article.evaluate((el) => {
      const table = el.querySelector(".markdown-table table");
      const wrap = table.parentElement;
      return (
        table.offsetWidth >= wrap.clientWidth - 1 &&
        el.scrollWidth <= el.clientWidth + 1 &&
        [...table.rows[0].cells]
          .map((c) => getComputedStyle(c).textAlign)
          .join() === "left,center,right" &&
        [
          ...el.querySelectorAll(
            ":scope > ul li:not(.task-list-item), :scope > ol > li",
          ),
        ].every((li) => getComputedStyle(li).listStyleType !== "none")
      );
    }),
  );
  assert.equal(await article.locator("blockquote blockquote li").count(), 1);
  const refs = article.locator("[data-footnote-ref]");
  const back = article.locator("[data-footnote-backref]");
  assert.equal(await refs.count(), 2);
  assert.equal(await back.count(), 2);
  assert(
    await refs.first().evaluate((a) => {
      const heading = document.getElementById(
        a.getAttribute("aria-describedby"),
      );
      return (
        heading.textContent === "脚注" &&
        heading.offsetHeight <= 1 &&
        a.closest("article").contains(heading)
      );
    }),
  );
  for (const i of [0, 1]) {
    assert.equal(
      await back.nth(i).getAttribute("href"),
      "#" + (await refs.nth(i).getAttribute("id")),
    );
  }
  for (const link of [refs.nth(1), back.nth(1), refs.first(), back.first()]) {
    await link.click();
    assert(
      await link.evaluate((a) => {
        const target = document.getElementById(a.getAttribute("href").slice(1));
        return (
          a.closest("article").contains(target) &&
          document.activeElement === target
        );
      }),
    );
  }
}
