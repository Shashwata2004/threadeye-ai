import * as THREE from "three";

function paintTexture(width: number, height: number, paint: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas textures unavailable");
  paint(context);
  return new THREE.CanvasTexture(canvas);
}

export function textileTextures() {
  function weave(bump: boolean) {
    return paintTexture(128, 128, context => {
      const image = context.createImageData(128, 128);
      for (let y = 0; y < 128; y++) {
        for (let x = 0; x < 128; x++) {
          const cellX = x >> 2;
          const cellY = y >> 2;
          const warp = (cellX + cellY) % 4 < 2;
          const crossSection = Math.sin((warp ? x : y) % 4 * Math.PI / 4 + Math.PI / 8);
          const fibre = ((x * 13 ^ y * 29 ^ x * y) & 15) - 7;
          const shade = crossSection * 25 + (warp ? 6 : -6) + fibre;
          const index = (y * 128 + x) * 4;
          const rgb = bump ? [78, 78, 78] : [9, 59, 66];
          for (let channel = 0; channel < 3; channel++) image.data[index + channel] = rgb[channel] + shade;
          image.data[index + 3] = 255;
        }
      }
      context.putImageData(image, 0, 0);
    });
  }
  const color = weave(false);
  const bump = weave(true);
  color.colorSpace = THREE.SRGBColorSpace;
  for (const texture of [color, bump]) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
  }
  return { color, bump };
}

export function machineMaterials() {
  const steel = new THREE.MeshStandardMaterial({ color: "#97a5a5", metalness: .77, roughness: .31 });
  const satin = new THREE.MeshStandardMaterial({ color: "#ccd3d0", metalness: .74, roughness: .22 });
  const dark = new THREE.MeshStandardMaterial({ color: "#263841", metalness: .55, roughness: .42 });
  const paint = new THREE.MeshStandardMaterial({ color: "#1f3949", metalness: .35, roughness: .38 });
  const rubber = new THREE.MeshStandardMaterial({ color: "#232c30", roughness: .92 });
  const brass = new THREE.MeshStandardMaterial({ color: "#a4845b", metalness: .55, roughness: .44 });
  const light = new THREE.MeshBasicMaterial({ color: "#83ffef" });
  return { steel, satin, dark, paint, rubber, brass, light };
}

export function labelTexture(kind: "brand" | "tag") {
  const brand = kind === "brand";
  const texture = paintTexture(256, brand ? 96 : 320, context => {
    if (brand) {
      context.fillStyle = "#1c323e";
      context.fillRect(0, 0, 256, 96);
      context.fillStyle = "#59dfd0";
      context.fillRect(0, 13, 5, 68);
      context.font = "bold 32px Georgia, serif";
      context.fillStyle = "#f3f6ed";
      context.fillText("ThreadEye AI", 23, 56);
      context.font = "bold 12px monospace";
      context.fillStyle = "#91c0bd";
      context.fillText("OPTICAL INSPECTION", 26, 76);
      return;
    }
    context.fillStyle = "#e9c18d";
    context.fillRect(0, 0, 256, 320);
    context.strokeStyle = "#97673e";
    context.lineWidth = 5;
    context.strokeRect(12, 12, 232, 296);
    context.fillStyle = "#faf0d4";
    context.fillRect(28, 61, 200, 196);
    context.fillStyle = "#17292d";
    const anchors = [[0, 0], [14, 0], [0, 14]];
    // Decorative QR-style marks. The tag carries no encoded record or URL.
    for (let y = 0; y < 21; y++) {
      for (let x = 0; x < 21; x++) {
        const anchor = anchors.find(([ax, ay]) => x >= ax && x < ax + 7 && y >= ay && y < ay + 7);
        if (anchor) {
          const edge = Math.max(Math.abs(x - anchor[0] - 3), Math.abs(y - anchor[1] - 3));
          if (edge === 2) continue;
        } else if ((x * 13 ^ y * 9 ^ x * y) % 7 > 2) continue;
        context.fillRect(44 + x * 8, 75 + y * 8, 8, 8);
      }
    }
    context.beginPath();
    context.arc(128, 36, 11, 0, Math.PI * 2);
    context.fillStyle = "#644b34";
    context.fill();
    context.fillStyle = "#17292d";
    context.textAlign = "center";
    context.font = "bold 26px monospace";
    context.fillText("DEMO-024", 128, 290);
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function contactTexture() {
  return paintTexture(64, 64, context => {
    const shadow = context.createRadialGradient(32, 32, 1, 32, 32, 31);
    shadow.addColorStop(0, "rgba(20, 27, 29, .75)");
    shadow.addColorStop(.45, "rgba(20, 27, 29, .42)");
    shadow.addColorStop(1, "rgba(20, 27, 29, 0)");
    context.fillStyle = shadow;
    context.fillRect(0, 0, 64, 64);
  });
}
