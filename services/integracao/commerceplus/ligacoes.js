const { QueryTypes } = require('sequelize');

/*
 * Commerceplus — ligações dos pedidos com os fornecedores do SAX (cadastros do desktop, que valem para todas as empresas):
 *   canais   publico.fornecedor_marketplaces_ids com MARKETPLACE = 'COMMERCEPLUS': canal de venda da loja (ou o CNPJ do
 *            intermediador, quando a loja não manda o nome do canal) → fornecedor intermediador;
 *   envios   publico.cad_forn.COMMERCEPLUS_ID: tipo do frete da loja (tipofrete) → transportadora. É um campo da
 *            transportadora, então cada transportadora guarda um tipo de frete só.
 * Usado pela tela da integração (listas inteiras) e pela lista de pedidos (ligar o que falta num pedido — decisão 10).
 * O log fica no fornecedor.
 */

const MARKETPLACE = 'COMMERCEPLUS';
const LOG = {
    tabela: 'cad_forn', entidade: 'Fornecedor',
    rotulos: { canal: 'Commerceplus: canal de venda', forma_envio: 'Commerceplus: tipo de frete' },
};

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
    const linhas = await consultar(`SELECT f.CODIGO AS fornecedor, TRIM(f.COMMERCEPLUS_ID) AS forma_envio, ${NOME} AS fornecedor_nome
          FROM ${B('publico')}.cad_forn f WHERE IFNULL(TRIM(f.COMMERCEPLUS_ID), '') NOT IN ('', '0') ORDER BY f.COMMERCEPLUS_ID, f.CODIGO`, {}, transaction);
    return linhas.map((l) => ({ ...l, fornecedor: Number(l.fornecedor) }));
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
    const envios = (ler('envios', 'Tipos de frete') || null)?.map((x, i) => ({ linha: i + 1, forma_envio: texto(x && x.forma_envio), fornecedor: inteiro(x && x.fornecedor) })) ?? null;
    const vistos = new Map();
    for (const c of canais || []) {
        if (!codigoOk(c.canal, 100)) problemas.push(`Canal da linha ${c.linha}: informe o nome do canal de venda (até 100 caracteres)`);
        if (!c.fornecedor) problemas.push(`Canal ${c.canal || `da linha ${c.linha}`}: escolha o fornecedor intermediador`);
        const chave = c.canal.toLowerCase();
        if (c.canal && vistos.has(chave)) problemas.push(`Canal "${c.canal}" repetido (linhas ${vistos.get(chave)} e ${c.linha})`);
        else vistos.set(chave, c.linha);
    }
    const formas = new Map();
    const fornecedores = new Map();
    for (const e of envios || []) {
        if (!codigoOk(e.forma_envio, 50)) problemas.push(`Tipo de frete da linha ${e.linha}: informe o tipo de frete da loja (até 50 caracteres)`);
        if (!e.fornecedor) problemas.push(`Tipo de frete ${e.forma_envio || `da linha ${e.linha}`}: escolha a transportadora`);
        const chave = e.forma_envio.toLowerCase();
        if (e.forma_envio && formas.has(chave)) problemas.push(`Tipo de frete "${e.forma_envio}" repetido (linhas ${formas.get(chave)} e ${e.linha})`);
        else formas.set(chave, e.linha);
        if (e.fornecedor && fornecedores.has(e.fornecedor)) problemas.push(`Transportadora ${e.fornecedor} em dois tipos de frete (linhas ${fornecedores.get(e.fornecedor)} e ${e.linha}): cada transportadora guarda um só`);
        else fornecedores.set(e.fornecedor, e.linha);
    }
    if (!canais && !envios && !problemas.length) problemas.push('Envie os canais de venda (canais) ou os tipos de frete (envios)');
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
        await require('../../../utils/auditoria').registrar(req, { ...LOG, ...l, acao: 'A', descricao: `fornecedor ${l.registroId}: ligação com a Commerceplus` });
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
            const novo = new Map(envios.map((e) => [e.fornecedor, e.forma_envio]));
            const velho = new Map((await listarEnvios(t)).map((e) => [e.fornecedor, e.forma_envio]));
            for (const fornecedor of new Set([...velho.keys(), ...novo.keys()])) {
                const de = velho.get(fornecedor) || '';
                const para = novo.get(fornecedor) || '';
                if (de === para) continue;
                await executar(`UPDATE ${B('publico')}.cad_forn SET COMMERCEPLUS_ID = :para WHERE CODIGO = :c`, { para: para || null, c: fornecedor }, t);
                logs.push({ registroId: fornecedor, antes: { forma_envio: de }, depois: { forma_envio: para } });
            }
        }
    });
    await registrarLogs(req, logs);
    return logs.length;
}

/**
 * Liga o que falta num pedido (resumo gravado): tipo 'transportadora' ou 'intermediador' → fornecedor. Devolve o código da
 * loja ligado. Recusa (409) o que já tem ligação e a transportadora que já guarda outro tipo de frete.
 */
async function ligar(req, resumo, tipo, fornecedor) {
    const pedidos = require('./pedidos');
    const faltam = await pedidos.ligacoesFaltando(resumo);
    if (!faltam[tipo]) throw new ErroLigacao(`Este pedido não precisa mais de ligação de ${tipo}: use "Reprocessar".`, 409);
    if ((await inexistentes([fornecedor])).length || !(Number(fornecedor) > 0)) throw new ErroLigacao(`Fornecedor ${fornecedor || ''} não existe.`);
    const logs = [];
    let codigo;
    if (tipo === 'transportadora') {
        codigo = texto(resumo.envio && resumo.envio.codigo);
        await db().transaction(async (t) => {
            const [f] = await consultar(`SELECT TRIM(IFNULL(COMMERCEPLUS_ID, '')) AS atual FROM ${B('publico')}.cad_forn WHERE CODIGO = :c FOR UPDATE`, { c: Number(fornecedor) }, t);
            if (f.atual && f.atual !== '0' && !igual(f.atual, codigo)) {
                throw new ErroLigacao(`A transportadora ${fornecedor} já está ligada ao tipo de frete "${f.atual}" (cada transportadora guarda um só). Escolha outra ou mude a ligação na tela da integração.`, 409);
            }
            await executar(`UPDATE ${B('publico')}.cad_forn SET COMMERCEPLUS_ID = :codigo WHERE CODIGO = :c`, { codigo, c: Number(fornecedor) }, t);
            logs.push({ registroId: Number(fornecedor), antes: { forma_envio: '' }, depois: { forma_envio: codigo } });
        });
    } else {
        const c = resumo.canal || {};
        codigo = texto(c.nome) || texto(c.cnpj) || texto(c.emitente);
        await executar(`INSERT INTO ${B('publico')}.fornecedor_marketplaces_ids (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (:fornecedor, :codigo, :mkt)`,
            { fornecedor: Number(fornecedor), codigo, mkt: MARKETPLACE });
        logs.push({ registroId: Number(fornecedor), antes: { canal: '' }, depois: { canal: codigo } });
    }
    await registrarLogs(req, logs);
    return codigo;
}

module.exports = { listarCanais, listarEnvios, validar, inexistentes, salvarListas, ligar, ErroLigacao };
