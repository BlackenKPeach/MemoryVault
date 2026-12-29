import path from 'node:path';
import {randomUUID} from 'node:crypto';

const runtimeIdx = process.argv.indexOf('--runtime');
if (runtimeIdx >= 0 && process.argv[runtimeIdx + 1]) {
  process.env.MEMORY_VAULT_RUNTIME = path.resolve(process.argv[runtimeIdx + 1]);
}

const {call, sendEvent, ensureService} = await import('./bridge.mjs');
const {hash} = await import('../src/util.mjs');

let raw = '';
for await (const chunk of process.stdin) {
  raw += chunk;
  if (raw.length > 200000) process.exit(0);
}

try {
  const event = JSON.parse(raw);
  const hookEventName = String(event?.hookEventName || '');
  const session_id = String(event?.conversationId || '');
  const cwd = String(event?.cwd || (Array.isArray(event?.workspacePaths) ? event.workspacePaths[0] : '') || '');

  if (hookEventName === 'PreInvocation') {
    if (event.invocationNum !== undefined && Number(event.invocationNum) !== 0) {
      console.log('{}');
      process.exit(0);
    }
    const prompt = String(event.lastUserInput || '').trim();
    if (!prompt) {
      console.log('{}');
      process.exit(0);
    }
    const hasSteps = event.initialNumSteps !== undefined && event.initialNumSteps !== null;
    const turn_id = hasSteps ? String(event.initialNumSteps) : randomUUID();
    const event_id = hasSteps
      ? `antigravity:${session_id}:${event.initialNumSteps}:${hash(prompt).slice(0, 12)}`
      : `antigravity:${session_id}:${randomUUID()}`;
    await ensureService();
    await sendEvent({client: 'antigravity', session_id, turn_id, cwd, event_id, role: 'user', text: prompt});
    const context = await call('context', {client: 'antigravity', session_id, cwd, query: prompt}, {timeout: 2000}).catch(() => ({text: ''}));
    if (context?.text) {
      if (context.usage?.id) await call('context/provided', {usage_id: context.usage.id}).catch(() => {});
      console.log(JSON.stringify({injectSteps: [{systemMessage: {systemMessage: context.text}}]}));
    } else {
      console.log('{}');
    }
  } else if (hookEventName === 'SessionStart') {
    await ensureService();
    const context = await call('context', {client: 'antigravity', session_id, cwd, query: '项目目标 核心要求 使用偏好 背景'}, {timeout: 2000}).catch(() => ({text: ''}));
    if (context?.text) {
      if (context.usage?.id) await call('context/provided', {usage_id: context.usage.id}).catch(() => {});
      console.log(JSON.stringify({injectSteps: [{systemMessage: {systemMessage: context.text}}]}));
    } else {
      console.log('{}');
    }
  } else {
    console.log('{}');
  }
} catch {
  console.log('{}');
}
