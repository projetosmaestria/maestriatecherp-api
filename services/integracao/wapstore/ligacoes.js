const { QueryTypes } = require('sequelize');

/*
 * Wapstore — ligações dos pedidos com o SAX (cadastros do desktop, decisões 8 e 9):
 *   canais           publico.fornecedor_marketplaces_ids com MARKETPLACE = 'WAPSTORE': canal (ou parceiro do canal) → fornecedor
 *                    intermediador; vale para todas as empresas
 *   transportadoras  publico.cad_forn.WAPSTORE_ID: código do frete na loja → transportadora; vale para todas as empresas
 *   vendedores       publico.cad_vend.WAPSTORE_ID: código do vendedor da loja → vendedor; vale para todas as empresas
 *   cupons           principal.vendedores_sax_wapstore: código do cupom → vendedor, por integração (empresa)
 *   pagamentos       principal.tipo_recebimento_sax_wapstore: forma de pagamento (e loja do canal, opcional) → tipo de
 *                    recebimento, por integração
 *   produtos         cad_prod.WAPSTORE_ID: código da loja → produto (e, na variação, o código do valor da característica)
 * Usado pela tela da integração (listas inteiras) e pela lista de pedidos (ligar o que falta num pedido).
 */

const MARKETPLACE = 'WAPSTORE';
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d{1,10}$/.test(texto(v)) && Number(v) <= 2147483647 ? Number(texto(v)) : 0);
const textoOk = (v, max) => v.length > 0 && v.length <= max && !/[\u0000-\u001f<>"\\]/.test(v);

class ErroLigacao extends Error {
    constructor(mensagem, status = 422) { super(mensagem); this.status = status; }
}

const NOME_FORN = "COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL))";
const NOME_VEND = "COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME))";

/**
 * As cinco listas têm a mesma forma: chave (o que vem da loja) → alvo (código do SAX).
 * rotulo/nomes: textos; max: tamanho da chave (0 = número); log: onde fica o histórico.
 */
const LISTAS = {
    canais: { nome: 'Canal de venda', max: 100, alvo: 'fornecedor', deQuem: 'o fornecedor intermediador' },
    transportadoras: { nome: 'Frete da loja', max: 0, alvo: 'fornecedor', deQuem: 'a transportadora', umPorAlvo: true },
    vendedores: { nome: 'Vendedor da loja', max: 0, alvo: 'vendedor', deQuem: 'o vendedor do MaestriaTech', umPorAlvo: true },
    cupons: { nome: 'Cupom', max: 0, alvo: 'vendedor', deQuem: 'o vendedor do MaestriaTech' },
    pagamentos: { nome: 'Forma de pagamento', max: 50, alvo: 'tipo_recebimento', deQuem: 'o tipo de recebimento' },
};

async function listar(conf, transaction = null) {
    const id = Number(conf && conf.id) || 0;
    const num = (l) => l.map((x) => ({ ...x, id: Number(x.id), alvo: Number(x.alvo) || 0, chave: texto(x.chave) }));
    return {
        canais: num(await consultar(`SELECT m.ID AS id, TRIM(m.MARKETPLACE_ID) AS chave, m.FORNECEDOR_ID AS alvo, ${NOME_FORN} AS alvo_nome FROM ${B('publico')}.fornecedor_marketplaces_ids m
            LEFT JOIN ${B('publico')}.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID WHERE m.MARKETPLACE = :mkt ORDER BY m.MARKETPLACE_ID, m.ID`, { mkt: MARKETPLACE }, transaction)),
        transportadoras: num(await consultar(`SELECT f.CODIGO AS id, f.WAPSTORE_ID AS chave, f.CODIGO AS alvo, ${NOME_FORN} AS alvo_nome FROM ${B('publico')}.cad_forn f WHERE f.WAPSTORE_ID > 0 ORDER BY f.WAPSTORE_ID, f.CODIGO`, {}, transaction)),
        vendedores: num(await consultar(`SELECT v.CODIGO AS id, v.WAPSTORE_ID AS chave, v.CODIGO AS alvo, ${NOME_VEND} AS alvo_nome FROM ${B('publico')}.cad_vend v WHERE v.WAPSTORE_ID > 0 ORDER BY v.WAPSTORE_ID, v.CODIGO`, {}, transaction)),
        cupons: num(await consultar(`SELECT c.ID AS id, c.wapstore_ID AS chave, c.USUARIO_ID AS alvo, ${NOME_VEND} AS alvo_nome FROM ${B('principal')}.vendedores_sax_wapstore c
            LEFT JOIN ${B('publico')}.cad_vend v ON v.CODIGO = c.USUARIO_ID WHERE c.INTEGRACAO_WAPSTORE_ID = :id ORDER BY c.wapstore_ID, c.ID`, { id }, transaction)),
        pagamentos: (await consultar(`SELECT p.ID AS id, TRIM(p.WAPSTORE_ID) AS chave, TRIM(IFNULL(p.CANAL_LOJA_WAPSTORE_ID, '')) AS canal, p.TIPO_RECEBIMENTO_ID AS alvo, TRIM(t.NOME) AS alvo_nome
              FROM ${B('principal')}.tipo_recebimento_sax_wapstore p LEFT JOIN ${B('financeiro')}.tip_rece t ON t.CODIGO = p.TIPO_RECEBIMENTO_ID
             WHERE p.INTEGRACAO_WAPSTORE_ID = :id ORDER BY p.WAPSTORE_ID, p.CANAL_LOJA_WAPSTORE_ID, p.ID`, { id }, transaction)).map((x) => ({ ...x, id: Number(x.id), alvo: Number(x.alvo) || 0 })),
    };
}

/** Valida as listas da tela (puro): { listas: { nome: [{ chave, alvo, canal? }] } (só as enviadas), problemas }. */
function validar(corpo) {
    const problemas = [];
    const listas = {};
    for (const [chaveLista, d] of Object.entries(LISTAS)) {
        if (corpo[chaveLista] === undefined) continue;
        if (!Array.isArray(corpo[chaveLista])) { problemas.push(`${d.nome}: lista inválida`); continue; }
        const vistas = new Map();
        const alvos = new Map();
        listas[chaveLista] = corpo[chaveLista].map((x, k) => {
            const l = { chave: texto(x && x.chave), alvo: inteiro(x && x.alvo), ...(chaveLista === 'pagamentos' ? { canal: texto(x && x.canal) } : {}) };
            const onde = l.chave || `da linha ${k + 1}`;
            if (d.max ? !textoOk(l.chave, d.max) : !inteiro(l.chave)) problemas.push(`${d.nome} da linha ${k + 1}: informe ${d.max ? `o nome como está na loja (até ${d.max} caracteres)` : 'o código da loja (só números)'}`);
            else if (!d.max) l.chave = String(inteiro(l.chave));
            if (l.canal && !textoOk(l.canal, 100)) problemas.push(`${d.nome} ${onde}: a loja do canal tem até 100 caracteres, sem símbolos especiais`);
            if (!l.alvo) problemas.push(`${d.nome} ${onde}: escolha ${d.deQuem}`);
            const repetida = `${l.chave.toLowerCase()}|${(l.canal || '').toLowerCase()}`;
            if (l.chave && vistas.has(repetida)) problemas.push(`${d.nome} "${l.chave}" repetido (linhas ${vistas.get(repetida)} e ${k + 1})`);
            else vistas.set(repetida, k + 1);
            if (d.umPorAlvo && l.alvo && alvos.has(l.alvo)) problemas.push(`${d.nome}: ${d.alvo} ${l.alvo} está em duas linhas (${alvos.get(l.alvo)} e ${k + 1}) e só guarda um código da loja`);
            else alvos.set(l.alvo, k + 1);
            return l;
        });
    }
    return { listas, problemas };
}

/** Códigos do SAX que não existem nas listas: ['Fornecedor 9 não existe']. */
async function inexistentes(listas) {
    const fontes = { fornecedor: ['publico', 'cad_forn', 'Fornecedor'], vendedor: ['publico', 'cad_vend', 'Vendedor'], tipo_recebimento: ['financeiro', 'tip_rece', 'Tipo de recebimento'] };
    const problemas = [];
    for (const [alvo, [banco, tabela, nome]] of Object.entries(fontes)) {
        const codigos = [...new Set(Object.entries(listas).filter(([k]) => LISTAS[k].alvo === alvo).flatMap(([, l]) => l.map((x) => x.alvo)).filter((c) => c > 0))];
        if (!codigos.length) continue;
        const achados = new Set((await consultar(`SELECT CODIGO AS c FROM ${B(banco)}.${tabela} WHERE CODIGO IN (:codigos)`, { codigos })).map((l) => Number(l.c)));
        problemas.push(...codigos.filter((c) => !achados.has(c)).map((c) => `${nome} ${c} não existe`));
    }
    return problemas;
}

const inserirCanal = (l, t) => executar(`INSERT INTO ${B('publico')}.fornecedor_marketplaces_ids (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (:alvo, :chave, :mkt)`, { ...l, mkt: MARKETPLACE }, t);
const inserirCupom = (conf, l, t) => executar(`INSERT INTO ${B('principal')}.vendedores_sax_wapstore (USUARIO_ID, wapstore_ID, INTEGRACAO_WAPSTORE_ID) VALUES (:alvo, :chave, :id)`, { ...l, id: conf.id }, t);
const inserirPagamento = (conf, l, t) => executar(`INSERT INTO ${B('principal')}.tipo_recebimento_sax_wapstore (TIPO_RECEBIMENTO_ID, WAPSTORE_ID, INTEGRACAO_WAPSTORE_ID, CANAL_LOJA_WAPSTORE_ID) VALUES (:alvo, :chave, :id, :canal)`,
    { ...l, canal: l.canal || null, id: conf.id }, t);
const TABELA_CODIGO = { transportadoras: 'cad_forn', vendedores: 'cad_vend' };

/** Troca as listas enviadas (as outras ficam), numa transação. Devolve { antes, depois } em texto, para o histórico. */
async function salvarListas(conf, listas, transaction = null) {
    const trabalho = async (t) => {
        const atuais = await listar(conf, t);
        const igual = (a, b) => a.chave === b.chave && a.alvo === b.alvo && texto(a.canal) === texto(b.canal);
        for (const [nome, nova] of Object.entries(listas)) {
            const atual = atuais[nome];
            const saem = atual.filter((a) => !nova.some((n) => igual(a, n)));
            const entram = nova.filter((n) => !atual.some((a) => igual(a, n)));
            if (TABELA_CODIGO[nome]) {
                const T = `${B('publico')}.${TABELA_CODIGO[nome]}`;
                for (const s of saem) await executar(`UPDATE ${T} SET WAPSTORE_ID = NULL WHERE CODIGO = :alvo`, s, t);
                for (const e of entram) await executar(`UPDATE ${T} SET WAPSTORE_ID = :chave WHERE CODIGO = :alvo`, { alvo: e.alvo, chave: Number(e.chave) }, t);
                continue;
            }
            const T = { canais: `${B('publico')}.fornecedor_marketplaces_ids`, cupons: `${B('principal')}.vendedores_sax_wapstore`, pagamentos: `${B('principal')}.tipo_recebimento_sax_wapstore` }[nome];
            for (const s of saem) await executar(`DELETE FROM ${T} WHERE ID = :id`, { id: s.id }, t);
            for (const e of entram) await { canais: () => inserirCanal(e, t), cupons: () => inserirCupom(conf, e, t), pagamentos: () => inserirPagamento(conf, e, t) }[nome]();
        }
        const depois = await listar(conf, t);
        return { antes: paraLog(atuais), depois: paraLog(depois) };
    };
    return transaction ? trabalho(transaction) : db().transaction(trabalho);
}

const ROTULOS = Object.fromEntries(Object.entries({ canais: 'Canais de venda', transportadoras: 'Transportadoras', vendedores: 'Vendedores da loja', cupons: 'Cupons', pagamentos: 'Formas de pagamento' }).map(([k, v]) => [`lig_${k}`, `Ligações: ${v}`]));
/** Listas em texto para a auditoria (puro). */
const paraLog = (listas) => Object.fromEntries(Object.entries(listas).map(([k, l]) => [`lig_${k}`, l.map((x) => `${x.chave}${x.canal ? ` (${x.canal})` : ''} → ${x.alvo_nome || x.alvo}`).join('; ')]));

// ------------------------------------------------------------------------------------------------- leitura no pedido

/** Fornecedor intermediador do canal ou, sem ele, do parceiro do canal: código, 0 sem a ligação, null sem canal nenhum. */
async function intermediador(canal) {
    const nomes = [canal && canal.nome, canal && canal.parceiro].map(texto).filter(Boolean);
    if (!nomes.length) return null;
    for (const nome of nomes) {
        const [f] = await consultar(`SELECT m.FORNECEDOR_ID AS c FROM ${B('publico')}.fornecedor_marketplaces_ids m JOIN ${B('publico')}.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
             WHERE m.MARKETPLACE = :mkt AND TRIM(m.MARKETPLACE_ID) = :nome ORDER BY m.FORNECEDOR_ID DESC LIMIT 1`, { mkt: MARKETPLACE, nome });
        if (f) return Number(f.c);
    }
    return 0;
}

/** Transportadora do frete da loja: { codigo, prazo } ou null. */
async function transportadora(codigo) {
    if (!inteiro(codigo)) return null;
    const [t] = await consultar(`SELECT CODIGO AS codigo, IFNULL(PRAZO_PREVISAO_ENTREGA_DIAS, 0) AS prazo FROM ${B('publico')}.cad_forn WHERE WAPSTORE_ID = :c ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { c: inteiro(codigo) });
    return t ? { codigo: Number(t.codigo), prazo: Number(t.prazo) || 0 } : null;
}

/**
 * Vendedor do pedido, como o desktop: com cupom, o ligado a ele; sem cupom, o ligado ao vendedor da loja. "Usar o vendedor
 * padrão" cobre o que não tem ligação. Devolve { codigo, falta: null | 'cupom' | 'vendedor' }.
 */
async function vendedorDo(conf, v) {
    const padrao = conf.utilizarVendedorPadrao ? Number(conf.vendedorPadrao) || 0 : 0;
    if (inteiro(v.cupom)) {
        const [c] = await consultar(`SELECT c.USUARIO_ID AS c FROM ${B('principal')}.vendedores_sax_wapstore c JOIN ${B('publico')}.cad_vend v ON v.CODIGO = c.USUARIO_ID
            WHERE c.wapstore_ID = :cupom AND IFNULL(c.INTEGRACAO_WAPSTORE_ID, :id) = :id ORDER BY c.INTEGRACAO_WAPSTORE_ID IS NULL, c.ID LIMIT 1`, { cupom: inteiro(v.cupom), id: Number(conf.id) || 0 });
        if (c) return { codigo: Number(c.c), falta: null };
        return { codigo: padrao, falta: padrao ? null : 'cupom' };
    }
    if (inteiro(v.seller)) {
        const [s] = await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_vend WHERE WAPSTORE_ID = :s ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { s: inteiro(v.seller) });
        if (s) return { codigo: Number(s.c), falta: null };
        return { codigo: padrao, falta: padrao ? null : 'vendedor' };
    }
    return { codigo: Number(conf.vendedorPadrao) || 0, falta: null };
}

/** Itens do resumo gravado no formato de conversao.itens. */
const itensDoResumo = (resumo) => {
    const um = (i) => ({ posicao: Number(i.posicao), produto_loja: texto(i.codigo), variacao: texto(i.variacao), sku: texto(i.sku), nome: i.nome, quantidade: Number(i.quantidade) || 0, unitario: Number(i.preco) || 0 });
    return ((resumo && resumo.itens) || []).map((i) => ({ ...um(i), kit: !!i.kit, filhos: (i.itens || []).map(um) }));
};

/** O que falta ligar num pedido (resumo gravado): { transportadora, intermediador, vendedor, cupom, produtos: [posições] }. */
async function faltando(conf, resumo) {
    const r = resumo || {};
    const e = r.envio || {};
    const v = await vendedorDo(conf, r.vendedor || {});
    const itens = itensDoResumo(r);
    return {
        transportadora: !!inteiro(e.codigo) && !(await transportadora(e.codigo)),
        intermediador: (await intermediador(r.canal)) === 0,
        vendedor: v.falta === 'vendedor', cupom: v.falta === 'cupom',
        produtos: itens.length ? (await require('./produtos').dosItens(conf, itens)).faltam : [],
    };
}

// ------------------------------------------------------------------------------------------------- ligar num pedido

const LOG_PRODUTO = { tabela: 'cad_prod', entidade: 'Produto', rotulos: { wapstore_codigo: 'Wapstore: código na loja' } };
const LOGS = {
    transportadora: { tabela: 'cad_forn', entidade: 'Fornecedor', rotulos: { valor: 'Wapstore: código do frete na loja' } },
    intermediador: { tabela: 'cad_forn', entidade: 'Fornecedor', rotulos: { valor: 'Wapstore: canal de venda' } },
    vendedor: { tabela: 'cad_vend', entidade: 'Colaborador', rotulos: { valor: 'Wapstore: código do vendedor na loja' } },
    cupom: { tabela: 'cad_vend', entidade: 'Colaborador', rotulos: { valor: 'Wapstore: cupom' } },
};

/** Liga o item a um produto do SAX: grava o código da loja no cadastro dele (e, na variação, o do valor da característica). */
async function ligarProduto(req, item, produto) {
    const loja = inteiro(item.produto_loja);
    if (!loja) throw new ErroLigacao('Este item não tem código na loja para ligar: ajuste a Identificação 1 do produto no MaestriaTech com o SKU da loja.');
    let antes = 0;
    await db().transaction(async (t) => {
        const [p] = await consultar(`SELECT CODIGO AS codigo, IFNULL(ATIVO, 'S') AS ativo, IFNULL(WAPSTORE_ID, 0) AS loja, IFNULL(GRADE, 0) AS grade FROM ${B('publico')}.cad_prod WHERE CODIGO = :c FOR UPDATE`, { c: produto }, t);
        if (!p) throw new ErroLigacao(`Produto ${produto || ''} não existe.`);
        if (p.ativo === 'N') throw new ErroLigacao(`O produto ${produto} está inativo.`);
        antes = Number(p.loja);
        if (antes && antes !== loja) throw new ErroLigacao(`O produto ${produto} já está ligado ao código ${antes} da Wapstore. Se estiver errado, corrija em Produtos > Mais ações > Wapstore.`, 409);
        const variacao = inteiro(item.variacao);
        if (variacao) {
            const valores = await consultar(`SELECT ic.CODIGO AS codigo, IFNULL(ic.WAPSTORE_ID, 0) AS loja, TRIM(IFNULL(ic.ID_EXTERNO, '')) AS externo, TRIM(ic.VALOR) AS valor FROM ${B('publico')}.itens_grade ig
                  JOIN ${B('publico')}.itens_carac ic ON ic.CARAC = ig.CARAC AND ic.VALOR = ig.VALOR WHERE ig.PRODUTO = :p AND ig.GRADE = :g`, { p: produto, g: Number(p.grade) }, t);
            if (!valores.some((v) => Number(v.loja) === variacao || v.externo === String(variacao))) {
                const livres = valores.filter((v) => !Number(v.loja));
                if (livres.length !== 1) throw new ErroLigacao(`O item é a variação ${variacao} da loja e o produto ${produto} ${valores.length ? 'tem outra variação' : 'não é de uma grade'}: escolha o produto da variação certa ou informe o código dela em Características da grade.`, 409);
                await executar(`UPDATE ${B('publico')}.itens_carac SET WAPSTORE_ID = :v WHERE CODIGO = :c`, { v: variacao, c: Number(livres[0].codigo) }, t);
            }
        } else {
            // Um código sem variação é de um produto só: sai dos outros que não são da mesma grade
            const outros = await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE WAPSTORE_ID = :l AND CODIGO <> :p`, { l: loja, p: produto }, t);
            if (outros.length) throw new ErroLigacao(`O código ${loja} da Wapstore já está no produto ${outros.slice(0, 3).map((o) => o.c).join(', ')}: tire de lá em Produtos > Mais ações > Wapstore antes de ligar a outro.`, 409);
        }
        if (!antes) await executar(`UPDATE ${B('publico')}.cad_prod SET WAPSTORE_ID = :l WHERE CODIGO = :p`, { l: loja, p: produto }, t);
    });
    await require('../../../utils/auditoria').registrar(req, {
        ...LOG_PRODUTO, registroId: produto, acao: 'A', antes: { wapstore_codigo: antes || '' }, depois: { wapstore_codigo: loja }, descricao: `produto ${produto}: ligação com a Wapstore`,
    });
    return String(loja);
}

/**
 * Liga o que falta num pedido (resumo gravado). tipo: transportadora, intermediador, vendedor, cupom ou produto (com a
 * posição do item). Devolve o código da loja ligado. Recusa (409) o que já tem ligação.
 */
async function ligar(req, conf, resumo, tipo, codigoSax, posicao = 0) {
    const faltam = await faltando(conf, resumo);
    const alvo = Number(codigoSax) || 0;
    if (tipo === 'produto') {
        if (!faltam.produtos.includes(Number(posicao))) throw new ErroLigacao('Este item não precisa mais de ligação: use "Reprocessar".', 409);
        const item = itensDoResumo(resumo).flatMap((i) => [i, ...i.filhos]).find((i) => i.posicao === Number(posicao));
        return ligarProduto(req, item, alvo);
    }
    if (!LOGS[tipo]) throw new ErroLigacao('Tipo de ligação inválido.');
    if (!faltam[tipo]) throw new ErroLigacao('Este pedido não precisa mais desta ligação: use "Reprocessar".', 409);
    const lista = { transportadora: 'transportadoras', intermediador: 'canais', vendedor: 'vendedores', cupom: 'cupons' }[tipo];
    const chave = texto({ transportadora: () => resumo.envio.codigo, intermediador: () => resumo.canal.nome || resumo.canal.parceiro, vendedor: () => resumo.vendedor.seller, cupom: () => resumo.vendedor.cupom }[tipo]());
    const l = { chave, alvo };
    const problemas = alvo ? await inexistentes({ [lista]: [l] }) : [`Escolha ${LISTAS[lista].deQuem}`];
    if (problemas.length) throw new ErroLigacao(`${problemas[0]}.`);
    if (TABELA_CODIGO[lista]) {
        const [atual] = await consultar(`SELECT IFNULL(WAPSTORE_ID, 0) AS c FROM ${B('publico')}.${TABELA_CODIGO[lista]} WHERE CODIGO = :alvo`, l);
        if (Number(atual.c)) throw new ErroLigacao(`${LISTAS[lista].alvo === 'fornecedor' ? 'A transportadora' : 'O vendedor'} ${alvo} já está ligado(a) ao código ${atual.c} da Wapstore: escolha outro ou troque o código na tela da integração.`, 409);
        await executar(`UPDATE ${B('publico')}.${TABELA_CODIGO[lista]} SET WAPSTORE_ID = :chave WHERE CODIGO = :alvo`, { alvo, chave: Number(chave) });
    } else if (tipo === 'cupom') await inserirCupom(conf, l);
    else await inserirCanal(l);
    await require('../../../utils/auditoria').registrar(req, { ...LOGS[tipo], registroId: alvo, acao: 'A', antes: { valor: '' }, depois: { valor: chave }, descricao: `${LOGS[tipo].entidade.toLowerCase()} ${alvo}: ligação com a Wapstore` });
    return chave;
}

module.exports = { LISTAS, ROTULOS, listar, validar, inexistentes, salvarListas, paraLog, intermediador, transportadora, vendedorDo, faltando, itensDoResumo, ligar, ligarProduto, ErroLigacao, MARKETPLACE };
