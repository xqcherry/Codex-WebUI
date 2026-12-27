import assert from "node:assert/strict";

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
