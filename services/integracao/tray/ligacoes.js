const { QueryTypes } = require('sequelize');

/*
 * Tray — ligações dos pedidos com o SAX:
 *   canais    publico.fornecedor_marketplaces_ids com MARKETPLACE = 'TRAY': canal de venda da loja (point_sale) → fornecedor
 *             intermediador;
 *   envios    publico.fornecedor_transportad_tray_ids: forma de entrega da loja (shipment) → transportadora. Uma
 *             transportadora pode ter várias formas de entrega; a forma de entrega fica em uma transportadora só;
 *   produtos  publico.produto_tray_ids + produto_tray_filial: código da loja → produto do SAX, da empresa da loja.
 * Canais e envios são cadastros do desktop e valem para todas as empresas. Usado pela tela da integração (listas inteiras) e
 * pela lista de pedidos (ligar o que falta num pedido — decisão 10). O log fica no fornecedor ou no produto.
 */

const MARKETPLACE = 'TRAY';
const LOG = {
    tabela: 'cad_forn', entidade: 'Fornecedor',
    rotulos: { canal: 'Tray: canal de venda', forma_envio: 'Tray: forma de entrega' },
};

const LOG_PRODUTO = { tabela: 'cad_prod', entidade: 'Produto', rotulos: { tray_codigo: 'Tray: código na loja', tray_tipo: 'Tray: tipo de identificador' } };

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(texto(v)) ? Number(texto(v)) : 0);
const codigoOk = (v, max) => v.length > 0 && v.length <= max && !/[\u0000-\u001f<>"\\]/.test(v);
const igual = (a, b) => texto(a).toLowerCase() === texto(b).toLowerCase();

class ErroLigacao extends Error {
    constructor(mensagem, status = 422) { super(mensagem); this.status = status; }
}

const NOME = "COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL))";

async function listarCanais(transaction = null) {
    const linhas = await consultar(`SELECT m.ID AS id, TRIM(m.MARKETPLACE_ID) AS canal, m.FORNECEDOR_ID AS fornecedor, ${NOME} AS fornecedor_nome
          FROM ${B('publico')}.fornecedor_marketplaces_ids m LEFT JOIN ${B('publico')}.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
         WHERE m.MARKETPLACE = :mkt ORDER BY m.MARKETPLACE_ID, m.ID`, { mkt: MARKETPLACE }, transaction);
    return linhas.map((l) => ({ ...l, id: Number(l.id), fornecedor: Number(l.fornecedor) }));
}

async function listarEnvios(transaction = null) {
    const linhas = await consultar(`SELECT i.ID AS id, i.FORNECEDOR_ID AS fornecedor, TRIM(i.TRAY_ID) AS forma_envio, ${NOME} AS fornecedor_nome
          FROM ${B('publico')}.fornecedor_transportad_tray_ids i LEFT JOIN ${B('publico')}.cad_forn f ON f.CODIGO = i.FORNECEDOR_ID
         WHERE TRIM(i.TRAY_ID) <> '' ORDER BY i.TRAY_ID, i.ID`, {}, transaction);
    return linhas.map((l) => ({ ...l, id: Number(l.id), fornecedor: Number(l.fornecedor) }));
}

/** Valida as listas da tela (puro): { canais, envios (null = não veio), problemas }. */
function validar(corpo) {
    const problemas = [];
    const ler = (chave, nome) => {
        if (corpo[chave] === undefined) return null;
        if (!Array.isArray(corpo[chave])) { problemas.push(`${nome} inválidos`); return []; }
        return corpo[chave];
    };
    const canais = (ler('canais', 'Canais de venda') || null)?.map((x, i) => ({ linha: i + 1, canal: texto(x && x.canal), fornecedor: inteiro(x && x.fornecedor) })) ?? null;
    const envios = (ler('envios', 'Formas de entrega') || null)?.map((x, i) => ({ linha: i + 1, forma_envio: texto(x && x.forma_envio), fornecedor: inteiro(x && x.fornecedor) })) ?? null;
    const vistos = new Map();
    for (const c of canais || []) {
        if (!codigoOk(c.canal, 100)) problemas.push(`Canal da linha ${c.linha}: informe o nome do canal de venda (até 100 caracteres)`);
        if (!c.fornecedor) problemas.push(`Canal ${c.canal || `da linha ${c.linha}`}: escolha o fornecedor intermediador`);
        const chave = c.canal.toLowerCase();
        if (c.canal && vistos.has(chave)) problemas.push(`Canal "${c.canal}" repetido (linhas ${vistos.get(chave)} e ${c.linha})`);
        else vistos.set(chave, c.linha);
    }
    const formas = new Map();
    for (const e of envios || []) {
        if (!codigoOk(e.forma_envio, 100)) problemas.push(`Forma de entrega da linha ${e.linha}: informe o nome da forma de entrega da loja (até 100 caracteres)`);
        if (!e.fornecedor) problemas.push(`Forma de entrega ${e.forma_envio || `da linha ${e.linha}`}: escolha a transportadora`);
        const chave = e.forma_envio.toLowerCase();
        if (e.forma_envio && formas.has(chave)) problemas.push(`Forma de entrega "${e.forma_envio}" repetida (linhas ${formas.get(chave)} e ${e.linha})`);
        else formas.set(chave, e.linha);
    }
    if (!canais && !envios && !problemas.length) problemas.push('Envie os canais de venda (canais) ou as formas de entrega (envios)');
    return { canais, envios, problemas };
}

/** Fornecedores que não existem: ['Fornecedor 9 não existe']. */
async function inexistentes(codigos) {
    const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
    if (!lista.length) return [];
    const achados = new Set((await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_forn WHERE CODIGO IN (:lista)`, { lista })).map((l) => Number(l.c)));
    return lista.filter((c) => !achados.has(c)).map((c) => `Fornecedor ${c} não existe`);
}

async function registrarLogs(req, logs) {
    for (const l of logs) {
        await require('../../../utils/auditoria').registrar(req, { ...LOG, ...l, acao: 'A', descricao: `fornecedor ${l.registroId}: ligação com a Tray` });
    }
}

/** Troca as listas inteiras (a que for null fica como está), numa transação. Devolve quantas alterações houve. */
async function salvarListas(req, { canais, envios }) {
    const logs = [];
    await db().transaction(async (t) => {
        if (canais) {
            const restantes = new Map((await listarCanais(t)).map((a) => [a.id, a]));
            for (const c of canais) {
                const doCanal = [...restantes.values()].filter((a) => igual(a.canal, c.canal));
                const atual = doCanal.find((a) => a.fornecedor === c.fornecedor) || doCanal[0];
                if (!atual) {
                    await executar(`INSERT INTO ${B('publico')}.fornecedor_marketplaces_ids (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (:fornecedor, :canal, :mkt)`,
                        { fornecedor: c.fornecedor, canal: c.canal, mkt: MARKETPLACE }, t);
                    logs.push({ registroId: c.fornecedor, antes: { canal: '' }, depois: { canal: c.canal } });
                    continue;
                }
                restantes.delete(atual.id);
                if (atual.fornecedor === c.fornecedor && atual.canal === c.canal) continue;
                await executar(`UPDATE ${B('publico')}.fornecedor_marketplaces_ids SET FORNECEDOR_ID = :fornecedor, MARKETPLACE_ID = :canal WHERE ID = :id`,
                    { fornecedor: c.fornecedor, canal: c.canal, id: atual.id }, t);
                if (atual.fornecedor !== c.fornecedor) logs.push({ registroId: atual.fornecedor, antes: { canal: atual.canal }, depois: { canal: '' } });
                logs.push({ registroId: c.fornecedor, antes: { canal: atual.fornecedor === c.fornecedor ? atual.canal : '' }, depois: { canal: c.canal } });
            }
            for (const r of restantes.values()) {
                await executar(`DELETE FROM ${B('publico')}.fornecedor_marketplaces_ids WHERE ID = :id`, { id: r.id }, t);
                logs.push({ registroId: r.fornecedor, antes: { canal: r.canal }, depois: { canal: '' } });
            }
        }
        if (envios) {
            const restantes = new Map((await listarEnvios(t)).map((x) => [x.id, x]));
            for (const e of envios) {
                const daForma = [...restantes.values()].filter((x) => igual(x.forma_envio, e.forma_envio));
                const atual = daForma.find((x) => x.fornecedor === e.fornecedor) || daForma[0];
                if (!atual) {
                    await executar(`INSERT INTO ${B('publico')}.fornecedor_transportad_tray_ids (FORNECEDOR_ID, TRAY_ID) VALUES (:fornecedor, :forma)`, { fornecedor: e.fornecedor, forma: e.forma_envio }, t);
                    logs.push({ registroId: e.fornecedor, antes: { forma_envio: '' }, depois: { forma_envio: e.forma_envio } });
                    continue;
                }
                restantes.delete(atual.id);
                if (atual.fornecedor === e.fornecedor && atual.forma_envio === e.forma_envio) continue;
                await executar(`UPDATE ${B('publico')}.fornecedor_transportad_tray_ids SET FORNECEDOR_ID = :fornecedor, TRAY_ID = :forma WHERE ID = :id`,
                    { fornecedor: e.fornecedor, forma: e.forma_envio, id: atual.id }, t);
                if (atual.fornecedor !== e.fornecedor) logs.push({ registroId: atual.fornecedor, antes: { forma_envio: atual.forma_envio }, depois: { forma_envio: '' } });
                logs.push({ registroId: e.fornecedor, antes: { forma_envio: atual.fornecedor === e.fornecedor ? atual.forma_envio : '' }, depois: { forma_envio: e.forma_envio } });
            }
            for (const x of restantes.values()) {
                await executar(`DELETE FROM ${B('publico')}.fornecedor_transportad_tray_ids WHERE ID = :id`, { id: x.id }, t);
                logs.push({ registroId: x.fornecedor, antes: { forma_envio: x.forma_envio }, depois: { forma_envio: '' } });
            }
        }
    });
    await registrarLogs(req, logs);
    return logs.length;
}

/**
 * Código da loja para ligar um item: a variação quando houver, senão o produto; sem os dois, a referência numérica.
 * Devolve { codigo, tipo } ou null (puro).
 */
function codigoDoItem(item) {
    const numero = (v) => (/^\d{1,10}$/.test(texto(v)) && Number(v) > 0 && Number(v) <= 2147483647 ? Number(v) : 0);
    if (numero(item.variacao)) return { codigo: numero(item.variacao), tipo: 'VARIACAO_ID' };
    if (numero(item.codigo)) return { codigo: numero(item.codigo), tipo: 'TRAY_ID' };
    if (numero(item.referencia)) return { codigo: numero(item.referencia), tipo: 'REFERENCIA' };
    return null;
}

/** Liga o item do pedido a um produto do SAX, na empresa da loja; o código sai dos outros produtos (só um pode ter). */
async function ligarProduto(req, conf, item, produto) {
    const alvo = codigoDoItem(item);
    if (!alvo) throw new ErroLigacao('Este item não tem código na loja para ligar: corrija o produto na Tray.');
    const logs = [];
    await db().transaction(async (t) => {
        const [p] = await consultar(`SELECT CODIGO AS codigo, IFNULL(ATIVO, 'S') AS ativo FROM ${B('publico')}.cad_prod WHERE CODIGO = :c FOR UPDATE`, { c: produto }, t);
        if (!p) throw new ErroLigacao(`Produto ${produto || ''} não existe.`);
        if (p.ativo === 'N') throw new ErroLigacao(`O produto ${produto} está inativo.`);
        const doProduto = (await consultar(`SELECT TRAY_ID AS codigo FROM ${B('publico')}.produto_tray_ids WHERE PRODUTO_ID = :p AND EMPRESA_ID = :e AND IFNULL(TRAY_ID, 0) > 0 FOR UPDATE`,
            { p: produto, e: conf.empresaId }, t)).map((l) => Number(l.codigo));
        const [filial] = await consultar(`SELECT ID AS id, TIPO_IDENTIFICADOR AS tipo FROM ${B('publico')}.produto_tray_filial WHERE PRODUTO_ID = :p AND EMPRESA_ID = :e FOR UPDATE`, { p: produto, e: conf.empresaId }, t);
        const outros = doProduto.filter((c) => c !== alvo.codigo);
        const tipoAtual = filial ? filial.tipo : 'TRAY_ID';
        const compativel = tipoAtual === alvo.tipo || (alvo.tipo === 'TRAY_ID' && tipoAtual === 'SKU');
        if (outros.length && !compativel) {
            throw new ErroLigacao(`O produto ${produto} já está ligado a outros códigos da Tray com outro tipo de identificador. Ajuste o vínculo em Produtos > Mais ações > Vínculo com a Tray.`, 409);
        }
        // O tipo do identificador é do produto, não do código: os códigos iguais de outros tipos (variação × produto) são de outra numeração
        const donos = await consultar(`SELECT i.ID AS id, i.PRODUTO_ID AS produto FROM ${B('publico')}.produto_tray_ids i
              LEFT JOIN ${B('publico')}.produto_tray_filial f ON f.PRODUTO_ID = i.PRODUTO_ID AND f.EMPRESA_ID = i.EMPRESA_ID
             WHERE i.EMPRESA_ID = :e AND i.TRAY_ID = :c AND i.PRODUTO_ID <> :p AND IFNULL(f.TIPO_IDENTIFICADOR, 'TRAY_ID') IN (:tipos)`,
        { e: conf.empresaId, c: alvo.codigo, p: produto, tipos: alvo.tipo === 'TRAY_ID' ? ['TRAY_ID', 'SKU'] : [alvo.tipo] }, t);
        for (const d of donos) {
            await executar(`DELETE FROM ${B('publico')}.produto_tray_ids WHERE ID = :id`, { id: d.id }, t);
            await executar(`UPDATE ${B('publico')}.produto_tray_filial SET TRAY_ID = (SELECT MIN(i.TRAY_ID) FROM ${B('publico')}.produto_tray_ids i WHERE i.PRODUTO_ID = :p AND i.EMPRESA_ID = :e)
                WHERE PRODUTO_ID = :p AND EMPRESA_ID = :e`, { p: Number(d.produto), e: conf.empresaId }, t);
            logs.push({ registroId: Number(d.produto), antes: { tray_codigo: String(alvo.codigo) }, depois: { tray_codigo: '' } });
        }
        if (!doProduto.includes(alvo.codigo)) {
            await executar(`INSERT INTO ${B('publico')}.produto_tray_ids (PRODUTO_ID, TRAY_ID, EMPRESA_ID) VALUES (:p, :c, :e)`, { p: produto, c: alvo.codigo, e: conf.empresaId }, t);
        }
        if (filial) {
            await executar(`UPDATE ${B('publico')}.produto_tray_filial SET TRAY_ID = IF(IFNULL(TRAY_ID, 0) > 0 AND :outros > 0, TRAY_ID, :c), TIPO_IDENTIFICADOR = :tipo WHERE ID = :id`,
                { c: alvo.codigo, outros: outros.length, tipo: compativel ? tipoAtual : alvo.tipo, id: filial.id }, t);
        } else {
            // INTEGRAR_TRAY = N: ligar para receber pedidos não liga sozinho o envio de estoque e preço
            await executar(`INSERT INTO ${B('publico')}.produto_tray_filial (PRODUTO_ID, EMPRESA_ID, TRAY_ID, TIPO_IDENTIFICADOR, INTEGRAR_TRAY, TRAY_ATIVO, INTEGRADO, CODIGO_AGRUPADOR_TRAY_ID)
                VALUES (:p, :e, :c, :tipo, 'N', 'S', 'S', :pai)`, { p: produto, e: conf.empresaId, c: alvo.codigo, tipo: alvo.tipo, pai: alvo.tipo === 'VARIACAO_ID' ? texto(item.codigo) || null : null }, t);
        }
        logs.push({
            registroId: produto, antes: { tray_codigo: doProduto.join(', '), tray_tipo: filial ? filial.tipo : '' },
            depois: { tray_codigo: [...new Set([...doProduto, alvo.codigo])].join(', '), tray_tipo: compativel && filial ? tipoAtual : alvo.tipo },
        });
    });
    for (const l of logs) {
        await require('../../../utils/auditoria').registrar(req, { ...LOG_PRODUTO, ...l, acao: 'A', descricao: `produto ${l.registroId}: ligação com a Tray (empresa ${conf.empresaId})` });
    }
    return String(alvo.codigo);
}

/**
 * Liga o que falta num pedido (resumo gravado): tipo 'transportadora' ou 'intermediador' → fornecedor; 'produto' → produto do
 * SAX para o item da posição. Devolve o código da loja ligado. Recusa (409) o que já tem ligação.
 */
async function ligar(req, conf, resumo, tipo, codigoSax, posicao = 0) {
    const faltam = await require('./pedidos').ligacoesFaltando(conf, resumo);
    if (tipo === 'produto') {
        if (!faltam.produtos.includes(Number(posicao))) throw new ErroLigacao('Este item não precisa mais de ligação: use "Reprocessar".', 409);
        return ligarProduto(req, conf, resumo.itens[Number(posicao) - 1], Number(codigoSax));
    }
    if (!faltam[tipo]) throw new ErroLigacao(`Este pedido não precisa mais de ligação de ${tipo}: use "Reprocessar".`, 409);
    if ((await inexistentes([codigoSax])).length || !(Number(codigoSax) > 0)) throw new ErroLigacao(`Fornecedor ${codigoSax || ''} não existe.`);
    const fornecedor = Number(codigoSax);
    const envio = tipo === 'transportadora';
    const codigo = texto(envio ? resumo.envio.codigo : resumo.canal.nome);
    if (envio) await executar(`INSERT INTO ${B('publico')}.fornecedor_transportad_tray_ids (FORNECEDOR_ID, TRAY_ID) VALUES (:fornecedor, :codigo)`, { fornecedor, codigo });
    else {
        await executar(`INSERT INTO ${B('publico')}.fornecedor_marketplaces_ids (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (:fornecedor, :codigo, :mkt)`,
            { fornecedor, codigo, mkt: MARKETPLACE });
    }
    await registrarLogs(req, [{ registroId: fornecedor, antes: envio ? { forma_envio: '' } : { canal: '' }, depois: envio ? { forma_envio: codigo } : { canal: codigo } }]);
    return codigo;
}

module.exports = { listarCanais, listarEnvios, validar, inexistentes, salvarListas, ligar, ligarProduto, codigoDoItem, ErroLigacao };
