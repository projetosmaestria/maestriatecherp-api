const crypto = require('crypto');

/*
 * Magento 2 — fotos do produto na loja (etapa 6; levantamento, decisão 12 e defeito 10 do desktop).
 *
 * De onde vêm: fotos_prod do produto, na ordem do cadastro, lidas como o SAX grava (parâmetros do sistema GRAVAR_FOTO e
 * FOTOS, controllers/compra/produto_fotos.js): imagem no banco é enviada direto; nome de arquivo é lido na pasta de fotos
 * que o servidor da API enxerga (CAMINHO_FOTOS ou parametros.FOTOS). Foto que não se consegue ler é erro da pendência
 * (nada some da loja por isso).
 *
 * Envio (galeria do produto, POST/PUT/DELETE /V1/products/{sku}/media, conteúdo em base64, escopo global):
 *   - só as fotos novas ou com conteúdo alterado (SHA-1 guardado em principal.magento2_foto junto com o id na loja);
 *   - mudou só a posição: PUT do item (sem reenviar a imagem);
 *   - foto que saiu do SAX: DELETE do item na loja;
 *   - a 1ª foto é a principal (image, small_image e thumbnail);
 *   - primeira vez que a web envia as fotos de um SKU: as fotos que já estavam na loja (enviadas pelo desktop, que
 *     apagava e reenviava tudo a cada vez) são removidas antes, para não duplicar. Depois disso, imagem incluída direto
 *     na loja não é mexida.
 * O desktop apagava e reenviava todas as fotos a cada alteração (defeito 10).
 */

const TIPOS_ACEITOS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };

class ErroFoto extends Error {}

const enc = (s) => encodeURIComponent(String(s));
const naoExiste = (e) => e && Number(e.status) === 404;

/** Conteúdo de uma foto do SAX: { buffer, mime } ou erro com o motivo. opcoes.lerArquivo para testes. */
async function conteudo(foto, { lerArquivo = null } = {}) {
    const fotosSax = require('../../../controllers/compra/produto_fotos');
    const c = fotosSax.conteudoFoto(foto.foto);
    if (c.tipo === 'imagem') return { buffer: c.buffer, mime: c.mime };
    if (c.tipo === 'arquivo') {
        const lido = await (lerArquivo || fotosSax.lerArquivo)(c.nome);
        if (!lido) throw new ErroFoto(`a foto ${foto.seq} (${c.nome}) não foi encontrada na pasta de fotos, ou o servidor do MaestriaTech não tem acesso à pasta (Parâmetros do sistema > Pasta das fotos)`);
        return { buffer: lido.buffer, mime: lido.mime };
    }
    throw new ErroFoto(`a foto ${foto.seq} está vazia no cadastro do produto`);
}

const hashDe = (buffer) => crypto.createHash('sha1').update(buffer).digest('hex');
const tiposDa = (posicao) => (posicao === 1 ? ['image', 'small_image', 'thumbnail'] : []);

/**
 * Sincroniza as fotos de um SKU com as fotos de um produto do SAX. alvo: { sku, produto (de onde vêm as fotos), nome }.
 * Devolve { enviadas, atualizadas, removidas, iguais }.
 */
async function sincronizar(conf, http, dados, alvo, opcoes = {}) {
    const empresa = conf.empresaId;
    const fotos = await dados.fotos(alvo.produto);
    // Lê todas antes de mexer na loja: uma foto ilegível não deixa a galeria pela metade
    const lidas = [];
    for (const f of fotos) {
        const c = await conteudo(f, opcoes);
        if (!TIPOS_ACEITOS[c.mime]) throw new ErroFoto(`a foto ${f.seq} está em formato que a loja não aceita (${c.mime}); use JPG, PNG ou GIF`);
        lidas.push({ ...f, ...c, hash: hashDe(c.buffer) });
    }
    const r = { enviadas: 0, atualizadas: 0, removidas: 0, iguais: 0 };
    let enviadas = await dados.fotosEnviadas(empresa, alvo.sku);
    if (!enviadas.length) {
        let naLoja = [];
        try { naLoja = await http.chamar('GET', `products/${enc(alvo.sku)}/media`); } catch (e) { if (!naoExiste(e)) throw e; throw new ErroFoto(`o produto ${alvo.sku} ainda não existe na loja`); }
        for (const m of Array.isArray(naLoja) ? naLoja : []) {
            if (!Number(m.id)) continue;
            try { await http.chamar('DELETE', `products/${enc(alvo.sku)}/media/${Number(m.id)}`, { global: true }); r.removidas += 1; } catch (e) { if (!naoExiste(e)) throw e; }
        }
        enviadas = [];
    }
    const porFoto = new Map(enviadas.map((e) => [e.foto, e]));
    const nomeBase = String(alvo.sku).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60) || 'foto';
    for (let i = 0; i < lidas.length; i += 1) {
        const f = lidas[i];
        const posicao = i + 1;
        const rotulo = (f.descricao || alvo.nome || '').slice(0, 250);
        const atual = porFoto.get(f.codigo);
        porFoto.delete(f.codigo);
        const entrada = { media_type: 'image', label: rotulo, position: posicao, disabled: false, types: tiposDa(posicao) };
        if (atual && atual.hash === f.hash) {
            if (atual.posicao === posicao) { r.iguais += 1; continue; }
            try {
                await http.chamar('PUT', `products/${enc(alvo.sku)}/media/${atual.entrada}`, { corpo: { entry: { id: atual.entrada, ...entrada } }, global: true });
                await dados.gravarFotoEnviada(empresa, alvo.sku, { foto: f.codigo, entrada: atual.entrada, hash: f.hash, posicao });
                r.atualizadas += 1;
                continue;
            } catch (e) { if (!naoExiste(e)) throw e; } // sumiu da loja: envia de novo
        } else if (atual) {
            try { await http.chamar('DELETE', `products/${enc(alvo.sku)}/media/${atual.entrada}`, { global: true }); } catch (e) { if (!naoExiste(e)) throw e; }
        }
        const nome = `${nomeBase}-${posicao}.${TIPOS_ACEITOS[f.mime]}`;
        const id = await http.chamar('POST', `products/${enc(alvo.sku)}/media`, {
            corpo: { entry: { ...entrada, content: { base64_encoded_data: f.buffer.toString('base64'), type: f.mime, name: nome } } }, global: true,
        });
        if (!(Number(id) > 0)) throw new ErroFoto(`a loja não devolveu o código da foto ${f.seq}`);
        await dados.gravarFotoEnviada(empresa, alvo.sku, { foto: f.codigo, entrada: Number(id), hash: f.hash, posicao });
        r.enviadas += 1;
    }
    for (const sobra of porFoto.values()) {
        try { await http.chamar('DELETE', `products/${enc(alvo.sku)}/media/${sobra.entrada}`, { global: true }); } catch (e) { if (!naoExiste(e)) throw e; }
        await dados.apagarFotoEnviada(empresa, alvo.sku, sobra.foto);
        r.removidas += 1;
    }
    return r;
}

function resumo(r) {
    const partes = [r.enviadas ? `${r.enviadas} enviada(s)` : null, r.atualizadas ? `${r.atualizadas} reposicionada(s)` : null,
        r.removidas ? `${r.removidas} removida(s) da loja` : null, r.iguais ? `${r.iguais} sem alteração` : null].filter(Boolean);
    return partes.length ? `fotos: ${partes.join(', ')}` : 'o produto não tem fotos';
}

module.exports = { sincronizar, conteudo, resumo, hashDe, ErroFoto, TIPOS_ACEITOS };
