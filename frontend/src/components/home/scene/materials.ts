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
  const size = 192;
  const pitch = 8;
  const threads = size / pitch;
  function weave(bump: boolean) {
    return paintTexture(size, size, context => {
      const image = context.createImageData(size, size);
      const rgb = bump ? [104, 104, 104] : [21, 78, 83];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const column = Math.floor(x / pitch);
          const row = Math.floor(y / pitch);
          const warp = (column + row) % 2 === 0;
          const cross = warp ? x : y;
          const along = warp ? y : x;
          const yarn = Math.sin(Math.PI * (cross % pitch + .5) / pitch);
          const lift = Math.sin(Math.PI * (along % pitch + .5) / pitch);
          const strand = warp ? column : row;
          const dye = 5 * Math.sin(strand * 2 * Math.PI * 7 / threads);
          const slub = 3 * Math.sin(along * 2 * Math.PI * 5 / size + strand);
          const grain = ((x * 13 ^ y * 29 ^ x * y) & 7) - 3;
          const shade = (yarn * (.7 + .3 * lift) - .5) * (bump ? 86 : 29)
            + dye + slub + grain + (warp ? 3 : -3);
          const index = (y * size + x) * 4;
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

export function rollLayersTexture() {
  const texture = paintTexture(256, 256, context => {
    context.fillStyle = "#244247";
    context.fillRect(0, 0, 256, 256);
    for (let ring = 0; ring < 54; ring++) {
      const variation = (ring * 29 ^ ring >> 1) % 19;
      const radius = 41 + ring * 1.61;
      context.beginPath();
      context.ellipse(128 + Math.sin(ring) * .65, 128, radius, radius - .7, 0, 0, Math.PI * 2);
      context.strokeStyle = `rgb(${48 + variation * 4}, ${84 + variation * 3}, ${76 + variation * 3})`;
      context.lineWidth = .9 + (ring % 4) * .14;
      context.stroke();
    }
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function machineMaterials() {
  const brushed = paintTexture(128, 128, context => {
    const image = context.createImageData(128, 128);
    for (let y = 0; y < 128; y++) {
      const grooves = 17 * Math.sin(y * Math.PI * 27 / 64) + 12 * Math.cos(y * Math.PI * 49 / 64);
      for (let x = 0; x < 128; x++) {
        const grain = ((x * 11 ^ y * 19 ^ x * y) & 15) - 7;
        const index = (y * 128 + x) * 4;
        image.data[index] = image.data[index + 1] = image.data[index + 2] = 167 + grooves + grain;
        image.data[index + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  });
  brushed.wrapS = brushed.wrapT = THREE.RepeatWrapping;
  const steel = new THREE.MeshStandardMaterial({
    color: "#a1a8a8", metalness: .8, roughness: .70, roughnessMap: brushed,
    bumpMap: brushed, bumpScale: .0025,
  });
  const satin = new THREE.MeshStandardMaterial({
    color: "#d3dbdc", metalness: .67, roughness: .48, roughnessMap: brushed,
  });
  const dark = new THREE.MeshStandardMaterial({ color: "#32434b", metalness: .48, roughness: .55 });
  const paint = new THREE.MeshStandardMaterial({ color: "#163244", metalness: .27, roughness: .47 });
  const rubber = new THREE.MeshStandardMaterial({ color: "#283132", roughness: .96 });
  const brass = new THREE.MeshStandardMaterial({ color: "#a4845b", metalness: .42, roughness: .53 });
  const card = new THREE.MeshStandardMaterial({ color: "#b39163", roughness: .94 });
  const light = new THREE.MeshBasicMaterial({ color: "#83ffef" });
  return { steel, satin, dark, paint, rubber, brass, card, light };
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

export function wallTexture() {
  const texture = paintTexture(256, 128, context => {
    const shade = context.createLinearGradient(0, 0, 0, 128);
    shade.addColorStop(0, "#777777");
    shade.addColorStop(.28, "#939393");
    shade.addColorStop(.53, "#b4b4b4");
    shade.addColorStop(1, "#727272");
    context.fillStyle = shade;
    context.fillRect(0, 0, 256, 128);
    for (const x of [26, 69, 112, 155, 198, 241]) {
      const spill = context.createRadialGradient(x, 36, 2, x, 36, 24);
      spill.addColorStop(0, "#fff9");
      spill.addColorStop(1, "#fff0");
      context.fillStyle = spill;
      context.fillRect(x - 24, 12, 48, 48);
    }
  });
  texture.colorSpace = THREE.SRGBColorSpace;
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
