import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {localThreads, localRuntime, InvalidCursor} from '../../packages/protocol/src/local-threads.mts'
import {WEB_ORIGIN} from '../../packages/protocol/src/origin.mts'

let text = ''
for await (const chunk of process.stdin) text += chunk
const ids = JSON.parse(text)
const home = process.env.CODEX_HOME
const proc = spawn('codex', ['app-server', '--stdio'], {stdio: ['pipe','pipe','ignore']})
const exit = once(proc, 'exit')
const pending = new Map()
let serial = 0
createInterface({input:proc.stdout}).on('line', line => {
  const msg = JSON.parse(line)
  if (msg.method) {
    assert.equal(msg.id, undefined, 'Unexpected reverse request')
    return
  }
  const waiter = pending.get(msg.id)
  assert.ok(waiter)
  pending.delete(msg.id)
  clearTimeout(waiter.timer)
  if (msg.error) waiter.reject(Object.assign(new Error('RPC error'), {code:msg.error.code}))
  else waiter.resolve(msg.result)
})
function call(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++serial
    const timer = setTimeout(() => reject(new Error('timeout: ' + method)), 10000)
    pending.set(id, {resolve, reject, timer})
    proc.stdin.write(JSON.stringify({id, method, params}) + '\n')
  })
}
const rpc = {
  async read(threadId) {
    try { return (await call('thread/read', {threadId})).thread }
    catch (e) {
      if (e.code === -32600 && process.argv[2] === 'B') return null
      throw e
    }
  },
  list(params) { return call('thread/list', params) },
}
try {
  const init = await call('initialize', {clientInfo:{name:WEB_ORIGIN, version:'1.0.0'}, capabilities:null})
  proc.stdin.write('{"method":"initialized"}\n')
  const scope = await localThreads(home, init.codexHome, rpc)
  await assert.rejects(localThreads(home, home + '/elsewhere', rpc))
  if (process.argv[2] === 'B') {
    assert.deepEqual(await scope.page(), {items:[], nextCursor:null})
    for (const id of Object.values(ids)) assert.equal(await scope.find(id), null)
    console.log('OK B: no direct or listed A records')
  } else {
    for (const key of ['foreign', 'untagged', 'foreignFork']) assert.equal(await scope.find(ids[key]), null)
    for (const key of ['owned', 'ownFork', 'archive']) {
      const record = await scope.find(ids[key])
      assert.ok(record, key)
      assert.equal(record.archived, key === 'archive')
      assert.equal(record.origin, 'web')
      assert.deepEqual(Object.keys(record).sort(), ['archived','cwd','id','name','origin','preview','updatedAt'])
    }
    console.log('OK direct lookup: tagged only, native archive and ancestry')
    const first = await scope.page({limit:1})
    assert.ok(first.nextCursor)
    assert.equal(first.items.length, 1)
    const second = await scope.page({limit:1, cursor:first.nextCursor})
    assert.deepEqual([...first.items,...second.items].map(t=>t.id).sort(), [ids.ownFork,ids.owned].sort())
    const scoped = await localThreads(home, init.codexHome, rpc)
    await assert.rejects(scoped.page({limit:1, cursor:first.nextCursor}), InvalidCursor)
    for (const changed of [{archived:true}, {query:'foreign'}, {cwd:'/elsewhere'}, {limit:2}, {sortKey:'created_at'}])
      await assert.rejects(scope.page({limit:1, cursor:first.nextCursor, ...changed}), InvalidCursor)
    const created = await scope.page({limit:1, sortKey:'created_at'})
    assert.ok(created.nextCursor)
    const moreCreated = await scope.page({limit:1, sortKey:'created_at', cursor:created.nextCursor})
    assert.deepEqual([...created.items,...moreCreated.items].map(t=>t.id).sort(), [ids.owned,ids.ownFork].sort())
    await assert.rejects(scope.page({limit:1, cursor:created.nextCursor}), InvalidCursor)
    assert.deepEqual((await scope.page({archived:true})).items.map(t=>t.id), [ids.archive])
    assert.deepEqual((await scope.page({query:'foreign'})).items, [])
    assert.deepEqual((await scope.page({cwd:'/elsewhere'})).items, [])
    assert.equal((await scope.page({query:'M0-SCOPE-OWNED'})).items.length, 2)
    console.log('OK filtered pages, archive, project and search, cursor scope including sort')
    const directory = new Set([process.cwd()])
    const tasks = await scope.taskPage(directory, {limit:1})
    assert.ok(tasks.nextCursor)
    const moreTasks = await scope.taskPage(directory, {limit:1, cursor:tasks.nextCursor})
    assert.deepEqual([...tasks.items, ...moreTasks.items].map(t=>t.id).sort(),
      [ids.owned, ids.ownFork].sort())
    assert.ok([...tasks.items, ...moreTasks.items].every(t=>t.taskStatus === 'inactive'))
    for (const [projects, query] of [[new Set(['/elsewhere']), ''], [directory, 'other']])
      await assert.rejects(scope.taskPage(projects, {limit:1, query, cursor:tasks.nextCursor}), InvalidCursor)
    await assert.rejects(scope.page({limit:1, cursor:tasks.nextCursor}), InvalidCursor)
    await assert.rejects(scoped.taskPage(directory, {limit:1, cursor:tasks.nextCursor}), InvalidCursor)
    assert.deepEqual((await scope.taskPage(new Set(['/elsewhere']))).items, [])
    const cold = await rpc.read(ids.owned)
    assert.equal(localRuntime(cold, ids.owned, process.cwd()), false)
    const {thread} = await call('thread/resume', {threadId:ids.owned})
    assert.equal(localRuntime(thread, ids.owned, process.cwd()), true)
    assert.equal(localRuntime(thread, ids.owned, '/elsewhere'), false)
    assert.equal((await scope.find(ids.owned))?.id, ids.owned)
    const task = (await scope.taskPage(directory)).items.find(row=>row.id === ids.owned)
    assert.equal(task?.taskStatus, 'ready')
    console.log('OK agent task status and cursor scoped by page, query, authorized paths and browser')
    console.log('OK history alone cannot authorize runtime; resumed local roots match')
  }
} finally {
  proc.stdin.end()
  const [code] = await exit
  assert.equal(code, 0)
}
