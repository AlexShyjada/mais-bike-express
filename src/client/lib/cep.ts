/**
 * Endereço pelo CEP: ViaCEP (grátis, sem chave, aceita chamadas do navegador) e BrasilAPI como reserva.
 * Devolve null quando o CEP não existe; lança erro quando nenhum dos dois respondeu.
 */
export interface CepResult { street: string; district: string; city: string; state: string }

const viaCep = async (cep: string, signal?: AbortSignal): Promise<CepResult | null> => {
  const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal });
  if (r.status === 400) return null;
  if (!r.ok) throw new Error(`ViaCEP ${r.status}`);
  const d = (await r.json()) as { erro?: boolean | string; logradouro?: string; bairro?: string; localidade?: string; uf?: string };
  if (d.erro) return null;
  return { street: d.logradouro ?? "", district: d.bairro ?? "", city: d.localidade ?? "", state: d.uf ?? "" };
};

const brasilApi = async (cep: string, signal?: AbortSignal): Promise<CepResult | null> => {
  const r = await fetch(`https://brasilapi.com.br/api/cep/v1/${cep}`, { signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`BrasilAPI ${r.status}`);
  const d = (await r.json()) as { street?: string; neighborhood?: string; city?: string; state?: string };
  return { street: d.street ?? "", district: d.neighborhood ?? "", city: d.city ?? "", state: d.state ?? "" };
};

const cache = new Map<string, CepResult | null>();

export async function lookupCep(raw: string, signal?: AbortSignal): Promise<CepResult | null> {
  const cep = raw.replace(/\D/g, "");
  if (cep.length !== 8) return null;
  if (cache.has(cep)) return cache.get(cep)!;
  let res: CepResult | null;
  try {
    res = await viaCep(cep, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    res = await brasilApi(cep, signal);
  }
  cache.set(cep, res);
  return res;
}

/** Hook-free helper: aplica o resultado sem apagar o que a pessoa já digitou quando o CEP não traz o dado (CEP geral da cidade). */
export const mergeCep = <T extends { street: string; district: string; city?: string; state?: string }>(a: T, r: CepResult): T => ({
  ...a,
  street: r.street || a.street,
  district: r.district || a.district,
  city: r.city || a.city,
  state: r.state || a.state,
});
