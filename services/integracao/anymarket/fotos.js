/*
 * AnyMarket — fotos do produto e da grade (decisão 13: sem o FTP do desktop).
 *
 * A AnyMarket baixa a imagem por URL (POST /v2/products/{id}/images { url, main, index, variation }). A URL é a rota
 * pública de leitura da foto que a API já serve para o <img> das telas (sem token, como o resto das fotos do SAX Web):
 *   produto  GET /produto/foto/arquivo/:codigo   (fotos_prod)
 *   grade    GET /grade/foto/arquivo/:codigo     (fotos_grade)
 * montada com o endereço público da API (ANYMARKET_URL_FOTOS ou API_URL_PUBLICA, por empresa como as demais variáveis:
 * EMPRESA_<PREFIXO>_...) e, com várias empresas na mesma instalação, o /cnpj/<cnpj> no caminho, como os demais links da
 * API. A rota só devolve a imagem (nada além dela). ?v= leva a versão da foto (MD5 do conteúdo, calculado no banco): foto
 * trocada = URL nova = a AnyMarket baixa de novo.
 *
 * Sincronização (cada envio olha o estado atual, nada fica gravado no SAX):
 *   - lê as imagens do produto na AnyMarket (GET .../images) e compara pela URL de origem (originalImage, ou url);
 *   - foto nova do SAX: POST; foto que saiu do SAX: DELETE; mudou só a posição ou a principal: PUT { id, index, main };
 *   - imagem incluída por fora (no painel da AnyMarket) não é mexida, salvo na primeira sincronização pela web, quando
 *     nenhuma imagem é do SAX Web (as do FTP do desktop): ela é apagada antes, para não duplicar;
 *   - imagem que a AnyMarket não conseguiu baixar (status ERROR) volta como erro da pendência, com o motivo dela.
 * Grade: as fotos da grade são as do produto (a 1ª é a principal) e as de cada variação ativa vão com "variation" = o
 * valor da 1ª característica da grade (a variação visual, ex.: a cor). O desktop não enviava as fotos da grade
 * (FOTO_GRADE vazia) e montava os índices das fotos das variações errados.
 */

class ErroFoto extends Error {
    constructor(mensagem, { definitivo = false } = {}) { super(mensagem); this.definitivo = definitivo; }
}

const texto = (v) => String(v ?? '').trim();

/** Endereço público da API + /cnpj/<cnpj> (sem barra no fim). opcoes (testes): { urlBase, cnpj }. */
function base(opcoes = {}) {
    const bancoEmpresa = require('../../../utils/banco_empresa');
    let url = opcoes.urlBase !== undefined ? opcoes.urlBase : '';
    if (opcoes.urlBase === undefined) {
        try { url = bancoEmpresa.config('ANYMARKET_URL_FOTOS') || bancoEmpresa.config('API_URL_PUBLICA') || ''; } catch (e) { url = process.env.ANYMARKET_URL_FOTOS || process.env.API_URL_PUBLICA || ''; }
    }
    url = texto(url).replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(url)) {
        throw new ErroFoto('o endereço público da API não está configurado no servidor (API_URL_PUBLICA): a AnyMarket baixa as fotos por ele. Fale com o suporte da MaestriaTech', { definitivo: true });
    }
    let cnpj = opcoes.cnpj;
    if (cnpj === undefined) {
        try { cnpj = bancoEmpresa.atual().cnpj; } catch (e) { cnpj = null; }
    }
    const digitos = texto(cnpj).replace(/\D/g, '');
    return `${url}${digitos ? `/cnpj/${digitos}` : ''}`;
}

/** URL de uma foto (tipo produto ou grade). */
function urlFoto(raiz, tipo, foto) {
    return `${raiz}/${tipo === 'grade' ? 'grade' : 'produto'}/foto/arquivo/${Number(foto.codigo)}?v=${texto(foto.versao).slice(0, 12) || Number(foto.seq) || 0}`;
}

const doSax = (raiz, url) => texto(url).startsWith(`${raiz}/`) && /\/foto\/arquivo\/\d+/.test(url);
const origem = (img) => texto(img.originalImage || img.url);

/**
 * Lista desejada (pura): fotos: [{ tipo, foto, variation? }] na ordem final. A 1ª é a principal. Devolve
 * [{ url, index, main, variation? }].
 */
function desejadas(raiz, fotos) {
    return fotos.map((f, i) => ({ url: urlFoto(raiz, f.tipo, f.foto), index: i + 1, main: i === 0, ...(f.variation ? { variation: f.variation } : {}) }));
}

/**
 * Sincroniza as imagens de um produto da AnyMarket com a lista desejada. Devolve { enviadas, removidas, reposicionadas,
 * iguais, erros: [mensagens das imagens que a AnyMarket não baixou] }.
 */
async function sincronizar(http, produtoId, raiz, lista) {
    const caminho = `products/${encodeURIComponent(produtoId)}/images`;
    let atuais = await http.chamar('GET', caminho);
    atuais = Array.isArray(atuais) ? atuais : ((atuais && atuais.content) || []);
    const r = { enviadas: 0, removidas: 0, reposicionadas: 0, iguais: 0, erros: [] };
    const nossas = atuais.filter((img) => doSax(raiz, origem(img)));
    // 1ª sincronização pela web: as imagens antigas (FTP do desktop) saem antes, para não duplicar
    const remover = nossas.length || !lista.length ? [] : atuais.slice();
    const querUrls = new Set(lista.map((d) => d.url));
    for (const img of nossas) if (!querUrls.has(origem(img))) remover.push(img);
    for (const img of remover) {
        try { await http.chamar('DELETE', `${caminho}/${encodeURIComponent(img.id)}`); r.removidas += 1; } catch (e) { if (Number(e.status) !== 404) throw e; }
    }
    const porUrl = new Map(nossas.filter((img) => querUrls.has(origem(img))).map((img) => [origem(img), img]));
    for (const d of lista) {
        const atual = porUrl.get(d.url);
        if (!atual) {
            await http.chamar('POST', caminho, { corpo: { url: d.url, index: d.index, main: d.main, ...(d.variation ? { variation: d.variation } : {}) } });
            r.enviadas += 1;
            continue;
        }
        if (texto(atual.status).toUpperCase() === 'ERROR') r.erros.push(`foto ${d.index}: ${texto(atual.statusMessage) || 'a AnyMarket não conseguiu baixar a imagem'}`);
        if (Number(atual.index) !== d.index || !!atual.main !== d.main) {
            await http.chamar('PUT', caminho, { corpo: { id: Number(atual.id), index: d.index, main: d.main } });
            r.reposicionadas += 1;
        } else r.iguais += 1;
    }
    return r;
}

function resumo(r) {
    const partes = [r.enviadas ? `${r.enviadas} enviada(s)` : null, r.reposicionadas ? `${r.reposicionadas} reposicionada(s)` : null,
        r.removidas ? `${r.removidas} removida(s) da AnyMarket` : null, r.iguais ? `${r.iguais} sem alteração` : null].filter(Boolean);
    return partes.length ? `fotos: ${partes.join(', ')}` : 'sem fotos no MaestriaTech';
}

module.exports = { base, urlFoto, desejadas, sincronizar, resumo, doSax, ErroFoto };
