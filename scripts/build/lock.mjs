import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

const PROJECT_DIR = dirname(
  dirname(dirname(fileURLToPath(import.meta.url))),
);

function resolveLockDir() {
  if (process.env.BLOG_BUILD_LOCK_PATH) {
    return process.env.BLOG_BUILD_LOCK_PATH;
  }
  if (process.env.CI === "true") {
    return null;
  }
  const sharedTmp = resolve(PROJECT_DIR, "..", "..", ".agent", "tmp");
  if (existsSync(sharedTmp)) {
    return join(sharedTmp, "blog-build.lock");
  }
  return join(PROJECT_DIR, ".build.lock");
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code !== "ESRCH";
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function acquireBuildLock(opts = {}) {
  const lockDir = opts.lockDir !== undefined ? opts.lockDir : resolveLockDir();
  if (!lockDir) {
    return { release() {} };
  }

  const envTimeout = Number(process.env.BLOG_BUILD_LOCK_TIMEOUT_SEC);
  const waitTimeoutSec =
    opts.waitTimeoutSec ??
    (Number.isFinite(envTimeout) && envTimeout >= 0 ? envTimeout : 60);
  const pollIntervalMs = opts.pollIntervalMs ?? 500;
  const staleSec = opts.staleSec ?? 300;
  const pidPath = join(lockDir, "pid");

  mkdirSync(dirname(lockDir), { recursive: true });

  const deadline = Date.now() + waitTimeoutSec * 1000;
  let lastLogAt = 0;
  let owned = false;

  while (!owned) {
    try {
      mkdirSync(lockDir);
      writeFileSync(pidPath, String(process.pid), "utf-8");
      owned = true;
    } catch (err) {
      if (err && err.code !== "EEXIST") {
        throw err;
      }

      let ageSec = null;
      try {
        const st = statSync(lockDir);
        const createdMs = st.birthtimeMs || st.ctimeMs || st.mtimeMs;
        ageSec = (Date.now() - createdMs) / 1000;
      } catch {
        ageSec = null;
      }

      const pidExists = existsSync(pidPath);
      if (!pidExists && ageSec !== null && ageSec < 2) {
        await sleep(200);
        continue;
      }

      let ownerPid = null;
      if (pidExists) {
        try {
          const raw = readFileSync(pidPath, "utf-8").trim();
          if (/^\d+$/.test(raw)) ownerPid = Number(raw);
        } catch {}
      }

      const ownerAlive = ownerPid !== null ? isPidAlive(ownerPid) : false;
      let breakReason = "";
      if (ownerPid !== null && !ownerAlive) {
        breakReason = `所有PID ${ownerPid} は終了済み`;
      } else if (ageSec !== null && ageSec >= staleSec) {
        breakReason = `期限超過 (${Math.round(ageSec)}s >= ${staleSec}s)`;
      } else if (!pidExists && (ageSec === null || ageSec >= 2)) {
        breakReason = "pid ファイル不在の壊れたロック";
      }

      if (breakReason) {
        console.log(`build-lock: 古いロックを解除します (${breakReason})`);
        try {
          rmSync(lockDir, { recursive: true, force: true });
        } catch {}
        continue;
      }

      const now = Date.now();
      if (waitTimeoutSec <= 0 || now >= deadline) {
        throw new Error(
          `build-lock: ロック取得失敗 (所有PID ${ownerPid ?? "不明"}, 待機上限 ${waitTimeoutSec}s)`,
        );
      }

      if (now - lastLogAt >= 5000) {
        console.log(
          `⏳ 別のブログビルド (PID ${ownerPid ?? "不明"}) が実行中のため待機中...`,
        );
        lastLogAt = now;
      }

      await sleep(pollIntervalMs);
    }
  }

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
    try {
      if (existsSync(pidPath)) {
        const current = readFileSync(pidPath, "utf-8").trim();
        if (current !== String(process.pid)) return;
      }
      rmSync(lockDir, { recursive: true, force: true });
    } catch {}
  };

  const onSigInt = () => {
    release();
    process.exit(130);
  };
  const onSigTerm = () => {
    release();
    process.exit(143);
  };

  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  return { release };
}
