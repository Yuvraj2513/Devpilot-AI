import { get } from "node:https";
import { setTimeout as wait } from "node:timers/promises";

const limit = 24_000_000;

// No checkout, cookies, bearer tokens, host extraction or redirects.
function download(url, family) {
  return new Promise((resolve, reject) => {
    const request = get(url, {
      family,
      agent: false,
      signal: AbortSignal.timeout(35000),
      headers: { "User-Agent": "DevPilot-checks" },
    }, response => {
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new Error("HTTP " + response.statusCode));
        return;
      }
      const chunks = [];
      let length = 0;
      response.on("error", reject);
      response.on("data", chunk => {
        length += chunk.length;
        if (length > limit) response.destroy(new Error("Archive exceeds 24 MB"));
        else chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks)));
    });
    request.on("error", reject);
  });
}

export async function getArchive({repo,snapshot}, read = download, delay = wait) {
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(repo) ||
      [".",".."].includes(repo.split("/")[1]) || !/^[a-f0-9]{40}$/.test(snapshot))
    throw Error("Invalid repository or snapshot");
  const url = "https://codeload.github.com/"+repo+"/tar.gz/"+snapshot;
  for (const family of [0,4]) {
    try {
      const data = await read(url, family);
      if (data.length > limit || data[0] !== 31 || data[1] !== 139)
        throw Error("Invalid tar.gz response");
      return data.toString("base64");
    } catch (e) {
      if (/^HTTP 4(?!08)/.test(e.message)) break;
      if (!family) await delay(1200);
    }
  }
  // Some users have proxy access only inside Docker.
  return undefined;
}
