export interface ConfigChanges {
  /** Names of peers only the new config has. */
  added: string[];
  /** Whether the site's own interface settings differ. */
  interfaceChanged: boolean;
  /** Names of peers only the old config has. */
  removed: string[];
  /** Names of peers both configs have, with different settings (or a new key). */
  updated: string[];
}

interface ParsedPeer {
  body: string;
  name: string;
  isSite: boolean;
  presharedKey: null | string;
}

/** Splits a rendered site config into its [Interface] section and its peers, keyed by public key. */
function parseConfig(config: string) {
  const peers = new Map<string, ParsedPeer>();
  let interfaceBody = "";

  for (const section of config.split(/^(?=\[)/m)) {
    const lines = section
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines[0] === "[Interface]") {
      interfaceBody = lines.filter((line) => !line.startsWith("#")).join("\n");
    } else if (lines[0] === "[Peer]") {
      const publicKey = lines.find((line) => line.startsWith("PublicKey = "))?.slice("PublicKey = ".length) ?? "";
      // The renderer names each peer in a comment on the line below [Peer].
      const comment = lines[1]?.startsWith("#") ? lines[1].slice(1).trim() : "";
      const name = comment.replace(/^site: /, "") || publicKey;
      const body = lines.filter((line) => !line.startsWith("### ")).join("\n");
      const presharedKey =
        lines.find((line) => line.startsWith("PresharedKey = "))?.slice("PresharedKey = ".length) ?? null;
      peers.set(publicKey, { body, isSite: comment.startsWith("site: "), name, presharedKey });
    }
  }
  return { interfaceBody, peers };
}

/**
 * The preshared key a config has for another site: null when it has none, undefined when the site isn't in the config.
 * A site that got a new key pair since the config was rendered is recognised by its name.
 */
export function findPresharedKey(
  config: string,
  site: { name: string; publicKey: null | string },
): null | string | undefined {
  const { peers } = parseConfig(config);
  const peer =
    (site.publicKey ? peers.get(site.publicKey) : undefined) ??
    [...peers.values()].find(({ isSite, name }) => isSite && name === site.name);
  return peer?.presharedKey;
}

/** Whether `newConfig` has a preshared key that `oldConfig` doesn't. */
export function bringsPresharedKeys(oldConfig: string, newConfig: string): boolean {
  const keysIn = (config: string) => [...parseConfig(config).peers.values()].flatMap((peer) => peer.presharedKey ?? []);
  const known = new Set(keysIn(oldConfig));
  return keysIn(newConfig).some((key) => !known.has(key));
}

/** What deploying `newConfig` over `oldConfig` changes, in terms of peers rather than lines. */
export function describeConfigChanges(oldConfig: string, newConfig: string): ConfigChanges {
  const before = parseConfig(oldConfig);
  const after = parseConfig(newConfig);

  const added = [...after.peers].filter(([key]) => !before.peers.has(key)).map(([, peer]) => peer.name);
  const removed = [...before.peers].filter(([key]) => !after.peers.has(key)).map(([, peer]) => peer.name);
  const updated = [...after.peers]
    .filter(([key, peer]) => before.peers.has(key) && before.peers.get(key)?.body !== peer.body)
    .map(([, peer]) => peer.name);

  // Same name on both sides: the peer stayed and only its key changed.
  const rekeyed = new Set(added.filter((name) => removed.includes(name)));

  return {
    added: added.filter((name) => !rekeyed.has(name)),
    interfaceChanged: before.interfaceBody !== after.interfaceBody,
    removed: removed.filter((name) => !rekeyed.has(name)),
    updated: [...updated, ...rekeyed],
  };
}
