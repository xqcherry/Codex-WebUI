import assert from "node:assert/strict";
// Run only with the disposable, disconnected profile created by native-recovery.
export async function roundtrip(page, offline) {
  const title = (name) => page.getByTitle(name, { exact: true });
  const action = async (op, trigger) => {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/action")),
      trigger(),
    ]);
    assert.equal(res.request().postDataJSON().op, op);
    const out = await res.json();
    assert.equal(res.status(), 200, JSON.stringify(out));
    assert(!out.failure, out.failure);
    return out.threadId;
  };
  async function menu(name) {
    await title("对话操作").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  await page.keyboard.press("Control+Shift+o");
  await title("对话操作").waitFor({ state: "hidden" });
  const input = page.getByLabel("消息", { exact: true });
  await input.fill("web-origin-marker");
  const pixel =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await page.locator("input[type=file]").setInputFiles([
    {
      name: "fixture.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("file-marker"),
    },
    {
      name: "pixel.png",
      mimeType: "image/png",
      buffer: Buffer.from(pixel, "base64"),
    },
  ]);
  await page.locator(".chips img").evaluate((img) => img.decode());
  const tid = await action("send", () => title("发送").click());
  assert(tid);
  const users = page.locator(".scroll .user");
  await users.filter({ hasText: "file-marker" }).waitFor();
  await action("interrupt", () => title("停止").click());
  await title("停止").waitFor({ state: "hidden" });
  await users.filter({ hasText: "file-marker" }).waitFor();
  await menu("重命名");
  await page.getByLabel("标题", { exact: true }).fill("web-title-marker");
  await action("rename", () =>
    page.getByText("保存标题", { exact: true }).click(),
  );
  await page
    .locator("header strong")
    .filter({ hasText: "web-title-marker" })
    .waitFor();
  await menu("交还终端");
  await action("handoff", () =>
    page.getByText("释放空闲写入", { exact: true }).click(),
  );
  await page.getByText(/Web 已释放写入/).waitFor();
  await page.locator("dialog button[title=关闭]").click();
  await page.getByText("Local", { exact: true }).waitFor();
  offline(
    `
import sys,time
from native import Path,server,history,terminal,wait_tui,check,WEB
root,tid=Path(sys.argv[1]),sys.argv[2]
with server(root) as s:
    thread=s.call('thread/read',threadId=tid)['thread']
    check(thread['originator']==WEB and thread['name']=='web-title-marker','Web-created thread and rename persisted')
    texts=''.join(history(s,tid))
    check(texts.count('web-origin-marker')==texts.count('file-marker')==1,'native text attachment persisted exactly once')
    def images(server, thread_id):
        page = server.call('thread/turns/list', threadId=thread_id, itemsView='full', sortDirection='asc')
        return [part['url'] for turn in page['data'] for item in turn['items']
                if item['type']=='userMessage' for part in item['content'] if part['type']=='image']
    expected = ['data:image/png;base64,' + sys.argv[3]]
    check(images(s,tid)==expected, 'native image attachment bytes persisted exactly once')
with terminal(root,'resume',tid) as tui:
    wait_tui(tui,'web-origin-marker')
    time.sleep(.8)
    tui.send('tui-return-marker')
    time.sleep(.4)
    tui.send(chr(13))
    time.sleep(2)
with server(root) as s:
    check(images(s,tid)==expected, 'TUI resume retained original image')
    check(history(s,tid)[-1]=='tui-return-marker','TUI added continuation to Web ID')
`,
    tid,
    pixel,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await users.filter({ hasText: "tui-return-marker" }).waitFor();
  assert.equal(await users.count(), 2);
  async function checkImage() {
    const image = users.getByAltText("图片附件");
    await image.evaluate((img) => img.decode());
    assert.equal(
      await image.getAttribute("src"),
      "data:image/png;base64," + pixel,
    );
  }
  await checkImage();
  const fork = await action("fork", () => menu("从末尾创建分支"));
  assert(fork && fork !== tid);
  await users.filter({ hasText: "tui-return-marker" }).waitFor();
  await checkImage();
  await action("archive", () => menu("归档"));
  const [archiveList] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/list") &&
        r.request().postDataJSON().archived === true,
    ),
    page.getByRole("button", { name: "已归档", exact: true }).click(),
  ]);
  assert.deepEqual(
    (await archiveList.json()).items.map((t) => t.id),
    [fork],
  );
  const archived = page.locator("nav .thread");
  await archived.first().waitFor();
  assert.equal(await archived.count(), 1);
  await archived.first().click();
  await users.filter({ hasText: "tui-return-marker" }).waitFor();
  await checkImage();
  await action("unarchive", () =>
    page.getByRole("button", { name: "恢复归档", exact: true }).click(),
  );
  offline(
    `
import sys
from native import Path,server,history,check
root,tid,fork=Path(sys.argv[1]),sys.argv[2],sys.argv[3]
with server(root) as s:
    ids={t['id'] for t in s.listing()}
    check(tid in ids and fork in ids,'both IDs present after restore')
    check(s.call('thread/read',threadId=fork)['thread']['forkedFromId']==tid,'fork points to original')
    original=history(s,tid)
    check(history(s,fork)==original and original.count('tui-return-marker')==1,'fork inherited inputs without changing original')
check(not list((root/'project').iterdir()),'project unchanged')
`,
    tid,
    fork,
  );
}
