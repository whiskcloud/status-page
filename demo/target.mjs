export const parseTarget = (target) => {
  const m = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/.exec(target);
  if (m) return { ok: true, org: m[1], app: m[2] };
  return {
    ok: false,
    error: target
      ? `WHISK_DEMO_APP is "${target}", which is not <org>/<app>. Set it like WHISK_DEMO_APP=examples/status.`
      : "WHISK_DEMO_APP is not set. Set it to the demo app as <org>/<app>, like WHISK_DEMO_APP=examples/status npm run deploy:demo.",
  };
};

export const shippedFiles = (listed) => listed.split("\0").filter((f) => f && !f.startsWith(".whisk/"));

export const ownFiles = (names) => names.filter((f) => f !== ".git" && f !== ".whisk");

export const manifestFor = (manifest, app) => manifest.replace(/^name: .*$/m, `name: ${app}`);
