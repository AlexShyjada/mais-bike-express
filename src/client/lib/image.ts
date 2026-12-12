// Compressão no navegador antes do upload. Uma foto de celular (3–12 MB, 4000 px) vira ~250–450 KB:
// poupa a cota grátis da Cloudinary e os dados móveis do cliente.
// - Lado maior até 1920 px: dá para ler riscos, trincas e números de série com zoom.
// - WebP qualidade 0,82 (JPEG 0,85 onde o navegador não gera WebP, como o Safari antigo).
// - Gira conforme a orientação EXIF e regrava a imagem, o que apaga os metadados
//   (inclusive a localização GPS que o celular grava na foto).
const MAX_SIDE = 1920;
const WEBP_QUALITY = 0.82;
const JPEG_QUALITY = 0.85;
/** PNG/WebP pequenos que já cabem no tamanho (prints de tela) vão como estão. JPEG sempre é regravado,
 *  porque é nele que o celular guarda a localização. */
const KEEP_SMALL = 150 * 1024;

const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
}

export async function prepareImage(file: File): Promise<File> {
  if (file.type === "image/gif") return file; // GIF passa direto (animação)
  // HEIC/HEIF e outros: tenta converter, se o navegador souber abrir (o Safari sabe).
  if (!file.type.startsWith("image/") && file.type !== "") return file;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file; // não deu para abrir: o servidor decide se aceita
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= KEEP_SMALL && ACCEPTED.includes(file.type) && file.type !== "image/jpeg") return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);

    let blob = await encode(canvas, "image/webp", WEBP_QUALITY);
    if (!blob || blob.type !== "image/webp") {
      // Sem WebP: JPEG em fundo branco (JPEG não tem transparência)
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      blob = await encode(canvas, "image/jpeg", JPEG_QUALITY);
    }
    if (!blob || !ACCEPTED.includes(blob.type)) return file;
    // Raro: a imagem já vinha muito comprimida. Fica a menor, desde que o original seja aceito e caiba no tamanho.
    if (blob.size >= file.size && scale === 1 && ACCEPTED.includes(file.type) && file.type !== "image/jpeg") return file;
    const ext = blob.type === "image/jpeg" ? "jpg" : "webp";
    return new File([blob], `${file.name.replace(/\.\w+$/, "") || "foto"}.${ext}`, { type: blob.type });
  } catch {
    return file;
  } finally {
    bmp.close();
  }
}

/** Upload com progresso (fetch ainda não expõe progresso de envio). */
export function uploadImage(url: string, file: File, onProgress: (p: number) => void): Promise<{ id: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("content-type", file.type);
    xhr.setRequestHeader("x-filename", encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: { id?: string; error?: string } = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* resposta vazia */ }
      if (xhr.status < 300 && data.id) resolve({ id: data.id });
      else reject(new Error(data.error || "Falha no envio."));
    };
    xhr.onerror = () => reject(new Error("Sem conexão. Tente novamente."));
    xhr.send(file);
  });
}
