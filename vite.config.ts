import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/*
 * `npm run phone` serves the demo to phones on the same Wi-Fi. Phones only allow the camera
 * on https pages, so the first run makes a self-signed certificate with the Mac's own openssl.
 * The phone warns about it once, because no certificate authority vouches for it.
 */
function phoneCertificate() {
  const dir = fileURLToPath(new URL("./.cert/", import.meta.url));
  const key = `${dir}key.pem`;
  const cert = `${dir}cert.pem`;
  if (!existsSync(key) || !existsSync(cert)) {
    mkdirSync(dir, { recursive: true });
    const ips = Object.values(networkInterfaces())
      .flat()
      .flatMap((a) => (a && a.family === "IPv4" ? [`IP:${a.address}`] : []));
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "365",
      "-subj", "/CN=Mirror card dev server",
      "-addext", `subjectAltName=DNS:localhost,${ips.join(",")}`,
      "-addext", "extendedKeyUsage=serverAuth",
      "-keyout", key, "-out", cert,
    ], { stdio: "pipe" });
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

const phone = Boolean(process.env.PHONE);

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Relative asset paths in the build, so dist/ works from any folder or subpath.
  base: command === "build" ? "./" : "/",
  // Its own dependency cache, so it can run beside `npm run dev` without the two racing.
  cacheDir: phone ? "node_modules/.vite-phone" : undefined,
  server: phone ? { host: true, https: phoneCertificate() } : undefined,
}));
