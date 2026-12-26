// Minimal CDP driver for the SunMoonLink Electron app.
// usage:
//   node cdp.mjs shot <out.png> [--app]
//   node cdp.mjs eval "<js expression>"            -> prints JSON result
//   node cdp.mjs click <x> <y>
//   node cdp.mjs clickText "<selector substring>"   -> clicks first matching element
//   node cdp.mjs key <name> [--app]
//   node cdp.mjs targets
//
// The app must be started with --remote-debugging-port=9222.
import fs from "node:fs";

const HOST = "http://127.0.0.1:9222";

const args = process.argv.slice(2);
const cmd = args[0];

async function listTargets() {
  const res = await fetch(`${HOST}/json`);
  const list = await res.json();
  return list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
}

async function connect(withApp) {
  const targets = await listTargets();
  if (!targets.length) throw new Error("no page target on 9222");
  const target = targets[0];
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  if (withApp) {
    // tiny playwright-ish shim so `app.eval(...)` style calls keep working
  }
  return { ws, send, target };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(out) {
  const { ws, send } = await connect();
  const res = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  fs.writeFileSync(out, Buffer.from(res.data, "base64"));
  const layout = await send("Page.getLayoutMetrics").catch(() => null);
  console.log(`SHOT ${out} ${fs.statSync(out).size}B`);
  if (layout) console.log(`VIEW ${layout.cssVisualViewport.clientWidth}x${layout.cssVisualViewport.clientHeight}`);
  ws.close();
}

async function evaluate(expr) {
  const { ws, send } = await connect();
  const res = await send("Runtime.evaluate", {
    expression: expr,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (res.exceptionDetails) {
    console.log("EXCEPTION " + JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails.text));
  } else {
    console.log(JSON.stringify(res.result.value));
  }
  ws.close();
}

async function clickXY(x, y) {
  const { ws, send } = await connect();
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", {
      type,
      x: Number(x),
      y: Number(y),
      button: "left",
      clickCount: 1,
      buttons: type === "mousePressed" ? 1 : 0,
    });
    await sleep(60);
  }
  console.log(`CLICK ${x},${y}`);
  ws.close();
}

async function keyPress(name) {
  const { ws, send } = await connect();
  const keyMap = {
    Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
    Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
    Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  };
  const k = keyMap[name] || { key: name, code: name, windowsVirtualKeyCode: 0 };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...k });
  await sleep(50);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
  console.log(`KEY ${name}`);
  ws.close();
}

async function targets() {
  const t = await listTargets();
  console.log(JSON.stringify(t.map((x) => ({ id: x.id, title: x.title, url: x.url })), null, 1));
}

const main = async () => {
  const withApp = args.includes("--app");
  if (cmd === "shot") return shot(args[1]);
  if (cmd === "eval") return evaluate(args[1]);
  if (cmd === "click") return clickXY(args[1], args[2]);
  if (cmd === "key") return keyPress(args[1]);
  if (cmd === "targets") return targets();
  throw new Error("unknown command: " + cmd);
};

main().catch((e) => {
  console.error("FAIL " + e.message);
  process.exit(1);
});
