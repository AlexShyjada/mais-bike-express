// Compressão no navegador: fotos de celular (5–12 MB) ficam com ~200–400 KB antes do upload.
// Fica pequeno de propósito: sem R2, as fotos são guardadas no D1 (limite de 2 MB por arquivo).
const MAX_SIDE = 1600;
const COMPRESS_ABOVE = 500 * 1024;

export async function prepareImage(file: File): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return file; // GIF passa direto (animação)
  if (file.size < COMPRESS_ABOVE) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp"; // WebP mantém transparência
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.8));
    if (!blob || blob.size >= file.size || !["image/jpeg", "image/webp", "image/png"].includes(blob.type)) return file;
    const ext = blob.type.split("/")[1].replace("jpeg", "jpg");
    return new File([blob], `${file.name.replace(/\.\w+$/, "")}.${ext}`, { type: blob.type });
  } catch {
    return file;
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
