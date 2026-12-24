const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const itens = require('./itens');
const { paraLoja } = require('../tray/fotos');

/*
 * Wapstore — fotos dos produtos, das grades e dos kits (decisão 13). Vão só as marcadas "Wapstore" no cadastro.
 *   GET    /products/<código>        midias.imagens[].id = as que estão na loja (antigas)
 *   POST   /media/products/<código>  { midias: [{ tipo: 'imagem', arquivoCodificado: base64, idAtributoSimples? }] }
 *   DELETE /media/products           { midias: [ids das antigas] }
 *
 * As novas entram primeiro e as antigas só são apagadas depois; o desktop apagava antes e, se o envio falhasse, o produto
 * ficava sem foto. Se só a exclusão falhar, a próxima tentativa só apaga (wapstore_foto.APAGAR), sem enviar de novo.
 *
 * wapstore_foto guarda o resumo do que já foi enviado: sem mudança, nada vai. Nenhuma foto marcada não apaga as da loja.
 * Variação (código da grade): a foto vai com o código do valor da característica e NÃO apaga as antigas, que podem ser de
 * outras variações: a mensagem do envio diz para apagá-las no painel da loja.
 */

const MAX_FOTOS = 15;
const TABELAS = { produto: ['fotos_prod', 'PRODUTO'], grade: ['fotos_grade', 'GRADE'], padronizado: ['fotos_padronizados', 'PADRONIZADO'] };
const NOMES = { produto: 'produto', grade: 'grade', padronizado: 'kit' };
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const lerIds = (v) => { try { const l = JSON.parse(v || '[]'); return Array.isArray(l) ? l.map(Number).filter((n) => n > 0) : []; } catch (e) { return []; } };

async function doCadastro(tipo, codigo) {
    const [tabela, coluna] = TABELAS[tipo];
    return (await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, FOTO AS foto FROM ${B('publico')}.${tabela} WHERE ${coluna} = :c AND WAPSTORE = 'S' ORDER BY SEQ, CODIGO LIMIT ${MAX_FOTOS + 1}`, { c: Number(codigo) }))
        .map((l) => ({ codigo: Number(l.codigo), seq: Number(l.seq), foto: l.foto }));
}

/** Códigos das imagens que estão no produto da loja. */
const idsDaLoja = (r) => (((r && r.midias) || {}).imagens || []).map((i) => Number(i && i.id)).filter((n) => n > 0);

async function gravar(chave, campos) {
    const cols = Object.keys(campos);
    await db().query(`INSERT INTO ${B('principal')}.wapstore_foto (EMPRESA_ID, TIPO, REGISTRO_ID, ${cols.join(', ')}, DATA_ENVIO) VALUES (:e, :tipo, :id, ${cols.map((c) => `:${c}`).join(', ')}, NOW())
        ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c} = VALUES(${c})`).join(', ')}, DATA_ENVIO = NOW()`, { replacements: { ...chave, ...campos } });
}

async function apagarAntigas(http, chave, ids) {
    if (!ids.length) return '';
    try { await http.chamar('DELETE', 'media/products', { corpo: { midias: ids }, textoOk: true }); } catch (erro) {
        if (erro.status !== 404) {
            if (itens.paraTudo(erro)) throw erro;
            return `as novas foram enviadas, mas a loja não apagou as antigas: ${erro.mensagemLoja || erro.message}`;
        }
    }
    await gravar(chave, { APAGAR: null });
    return '';
}

/** FOTO_PRODUTO, FOTO_GRADE e FOTO_PADRONIZADO. opcoes (testes): { fotos, lerArquivo }. */
async function enviar(conf, http, tipo, codigo, opcoes = {}) {
    const id = Number(codigo);
    const a = (await itens.ler(conf, tipo, [id])).get(id);
    const nome = NOMES[tipo];
    if (!a || !a.integrar) return { ok: true, nada: true, mensagem: `${nome} sem a marca da Wapstore: nada a enviar` };
    if (!a.wapstore) return { ok: true, nada: true, mensagem: `${nome} ainda sem código na loja: as fotos vão depois do cadastro` };
    const fotos = opcoes.fotos || await doCadastro(tipo, id);
    if (!fotos.length) return { ok: true, nada: true, mensagem: 'nenhuma foto marcada para a Wapstore: as da loja ficam como estão' };
    const { conteudo } = require('../magento2/fotos');
    const lidas = [];
    const avisos = [];
    for (const f of fotos.slice(0, MAX_FOTOS)) {
        try { lidas.push((await conteudo(f, opcoes)).buffer); } catch (e) { avisos.push(e.message); }
    }
    if (fotos.length > MAX_FOTOS) avisos.push(`vão até ${MAX_FOTOS} fotos: as demais não foram`);
    if (!lidas.length) return { ok: false, definitivo: true, mensagem: `Fotos não enviadas: ${avisos.join('; ')}` };
    const variacao = tipo === 'produto' && a.grade > 0 && !!a.atributo && await ehDaGrade(a);
    const resumo = crypto.createHash('sha256').update(`${a.wapstore}|${variacao ? a.atributo : ''}`);
    lidas.forEach((b) => resumo.update(crypto.createHash('sha256').update(b).digest()));
    const assinatura = resumo.digest('hex');
    const chave = { e: conf.empresaId, tipo: tipo.toUpperCase(), id };
    const [antes] = await consultar(`SELECT WAPSTORE_ID AS loja, ASSINATURA AS assinatura, APAGAR AS apagar FROM ${B('principal')}.wapstore_foto WHERE EMPRESA_ID = :e AND TIPO = :tipo AND REGISTRO_ID = :id`, chave);
    const aviso = avisos.length ? `; ${[...new Set(avisos)].join('; ')}` : '';
    const pendentes = antes && Number(antes.loja) === a.wapstore ? lerIds(antes.apagar) : [];
    if (antes && antes.assinatura === assinatura) {
        const falha = await apagarAntigas(http, chave, pendentes);
        if (falha) return { ok: false, mensagem: `Fotos: ${falha}` };
        return { ok: true, nada: !pendentes.length, mensagem: `${pendentes.length ? 'fotos antigas apagadas da loja' : 'as fotos já estavam na loja'}${aviso}` };
    }
    const naLoja = idsDaLoja(await http.chamar('GET', `products/${a.wapstore}`));
    const midias = [];
    for (const b of lidas) midias.push({ tipo: 'imagem', arquivoCodificado: (await paraLoja(b)).toString('base64'), ...(variacao ? { idAtributoSimples: Number(a.atributo) } : {}) });
    await http.chamar('POST', `media/products/${a.wapstore}`, { corpo: { midias }, textoOk: true });
    // Fotos de grade ou de variação convivem no mesmo produto da loja: não dá para saber de quem são as antigas
    const apagar = variacao || tipo === 'grade' ? pendentes : [...new Set([...pendentes, ...naLoja])];
    await gravar(chave, { WAPSTORE_ID: a.wapstore, ASSINATURA: assinatura, QUANTIDADE: lidas.length, APAGAR: apagar.length ? JSON.stringify(apagar) : null });
    const falha = await apagarAntigas(http, chave, apagar);
    if (falha) return { ok: false, mensagem: `Fotos: ${falha}${aviso}` };
    const sobra = (variacao || tipo === 'grade') && naLoja.length ? '; as fotos que já estavam na grade continuam lá (apague as antigas no painel da loja)' : '';
    return { ok: true, mensagem: `${lidas.length} foto(s) enviada(s) (código ${a.wapstore} da loja)${sobra}${aviso}` };
}

/** O código do produto na loja é o da grade dele? */
async function ehDaGrade(a) {
    const [g] = await consultar(`SELECT IFNULL(WAPSTORE_ID, 0) AS loja FROM ${B('publico')}.grades WHERE CODIGO = :g`, { g: a.grade });
    return !!g && Number(g.loja) === a.wapstore;
}

module.exports = { enviar, idsDaLoja, doCadastro, MAX_FOTOS };
