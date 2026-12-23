const { QueryTypes } = require('sequelize');

/*
 * Tray — pedido de compra automático do pedido de venda importado (decisão 12), com as regras do desktop
 * (uIntegracaoTray.pas `novoPedidoCompra`): um pedido de compra por fornecedor, só com os produtos marcados com "Compra
 * automática" e fornecedor definido, e só para fornecedor com setor de estoque de dropship. O preço é o último custo, as
 * parcelas seguem a forma de pagamento de dropship do fornecedor.
 *
 * Diferenças do desktop: a falha não é esquecida — fica em pedido_tray.COMPRA_SITUACAO = 'ERRO' com o motivo e é tentada de
 * novo —; e nunca duplica (a venda é travada e o fornecedor que já tem pedido de compra desta venda é pulado).
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [15, 60, 240, 720];
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const latin1 = (v) => require('../../../controllers/vendas/pedido_venda').interno.paraLatin1(String(v ?? ''));

/** Soma dias a uma data AAAA-MM-DD; intervalo múltiplo de 30 soma meses, mantendo o dia (ou o último do mês). */
function somar(data, dias, emMeses = false) {
    const [a, m, d] = data.split('-').map(Number);
    if (!emMeses) return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
    const ultimo = new Date(Date.UTC(a, m - 1 + dias / 30 + 1, 0));
    return new Date(Date.UTC(ultimo.getUTCFullYear(), ultimo.getUTCMonth(), Math.min(d, ultimo.getUTCDate()))).toISOString().slice(0, 10);
}

/** Parcelas do pedido de compra (puro): iguais, com a sobra na última. forma: { parcelas, entrada, intervalo }. */
function parcelas(total, forma, hoje) {
    if (!(total > 0)) return [];
    const quantidade = Math.max(1, n(forma.parcelas));
    const intervalo = Math.max(0, n(forma.intervalo));
    const cada = Math.floor((total / quantidade) * 100 + 1e-6) / 100;
    if (!(cada > 0)) return [{ vencimento: somar(hoje, n(forma.entrada)), valor: r2(total) }];
    const lista = [];
    let vencimento = somar(hoje, n(forma.entrada));
    const primeira = vencimento;
    for (let k = 0; k < quantidade; k++) {
        if (k) vencimento = intervalo % 30 === 0 ? somar(primeira, intervalo * k, true) : somar(primeira, intervalo * k);
        lista.push({ vencimento, valor: k === quantidade - 1 ? r2(total - cada * (quantidade - 1)) : cada });
    }
    return lista;
}

/** Agrupa os itens da venda por fornecedor (puro), somando o produto repetido na mesma unidade. */
function porFornecedor(itens) {
    const mapa = new Map();
    for (const i of itens) {
        if (i.automatica !== 'S' || !n(i.fornecedor) || !(n(i.quantidade) > 0)) continue;
        if (!mapa.has(n(i.fornecedor))) mapa.set(n(i.fornecedor), new Map());
        const grupo = mapa.get(n(i.fornecedor));
        const chave = `${i.produto}|${i.unidade}`;
        const atual = grupo.get(chave);
        if (atual) atual.quantidade = Math.round((atual.quantidade + n(i.quantidade)) * 1e7) / 1e7;
        else grupo.set(chave, { produto: n(i.produto), item_unidade: n(i.unidade), quantidade: n(i.quantidade), unitario: n(i.custo) });
    }
    return new Map([...mapa].map(([f, g]) => [f, [...g.values()]]));
}

async function marcar(venda, campos) {
    await executar(`UPDATE ${B('principal')}.pedido_tray SET ${Object.keys(campos).map((k) => `${k} = :${k}`).join(', ')}, DATA_ATUALIZACAO = NOW() WHERE PEDIDO_ID = :venda`, { ...campos, venda });
}

/** Grava o pedido de compra de um fornecedor. Devolve { codigo } (novo), { ja } (já existia) ou { ignorado } (sem dropship). */
async function gravarDoFornecedor(conf, venda, fornecedor, itens, usuario) {
    const compra = require('../../../controllers/compra/orcamento_compra');
    return db().transaction(async (t) => {
        const [v] = await consultar(`SELECT CODIGO, SITUACAO, FILIAL, SETOR, DEPART, STATUS, CONTATO, OBSERVACOES, OBSERVACOES2, SIT_SEPAR, DESTACAR, TRANSPORTADORA, TIPO_PEDIDO,
                COD_EXTERNO, ID_INTERNA FROM ${B('principal')}.cad_orca WHERE CODIGO = :venda FOR UPDATE`, { venda }, t);
        if (!v) throw new Error(`Pedido de venda ${venda} não encontrado`);
        if (v.SITUACAO !== 'AI') return { ignorado: true };
        // Também o cancelado conta: quem cancelou o pedido de compra não quer que a rotina o gere de novo
        const [ja] = await consultar(`SELECT c.CODIGO AS codigo FROM ${B('principal')}.pedido_compra_automatico a JOIN ${B('principal')}.cad_comp c ON c.CODIGO = a.PEDIDO_COMPRA_ID
            WHERE a.PEDIDO_VENDA_ID = :venda AND c.FORNECEDOR = :fornecedor LIMIT 1`, { venda, fornecedor }, t);
        if (ja) return { ja: n(ja.codigo) };
        const [f] = await consultar(`SELECT IFNULL(s.DROPSHIP, 'N') AS dropship, IFNULL(s.FILIAL, 0) AS filial_setor, IFNULL(f.FORMA_PAGTO_PEDIDO_DROPSHIP_ID, 0) AS forma,
                IFNULL(f.TIPO_PAGTO_PEDIDO_DROPSHIP_ID, 0) AS tipo, IFNULL(p.NUM_PARCELAS, 1) AS parcelas, IFNULL(p.DIAS_ENTRADA, 0) AS entrada, IFNULL(p.INTERVALO, 0) AS intervalo
              FROM ${B('publico')}.cad_forn f LEFT JOIN ${B('principal')}.setores s ON s.CODIGO = f.SETOR_ESTOQUE_DROPSHIP_ID
              LEFT JOIN ${B('publico')}.cad_fpgt p ON p.CODIGO = f.FORMA_PAGTO_PEDIDO_DROPSHIP_ID WHERE f.CODIGO = :fornecedor`, { fornecedor }, t);
        if (!f || f.dropship !== 'S') return { ignorado: true };
        const { data, dataHora } = agora();
        const total = r2(itens.reduce((s, i) => s + r2(i.quantidade * i.unitario), 0));
        const corpo = {
            filial: (conf.filialCompra === 'FILIAL_SETOR_ESTOQUE' ? n(f.filial_setor) : n(v.FILIAL)) || conf.empresaId, fornecedor, comprador: conf.compradorCompra,
            setor: n(v.SETOR), centro_custo: n(v.DEPART), status: n(v.STATUS) || null, forma_pagamento: n(f.forma), tipo_recebimento: n(f.tipo),
            contato: latin1(v.CONTATO).trim().slice(0, 20), observacoes: latin1(v.OBSERVACOES).slice(0, 5000), tipo_frete: 'S', itens,
        };
        const preparado = await compra.interno.montarOrcamento({ ...corpo, parcelas: parcelas(total, f, data) }, { unitarioZero: true });
        if (preparado.erros.length) throw new Error(preparado.erros.join(' '));
        const codigo = await compra.inclusao.gravar(preparado, usuario, t);
        await executar(`UPDATE ${B('principal')}.cad_comp SET SITUACAO = 'AI', DATA_PEDIDO = :data, DATA_APROVACAO = :dataHora, COMPRA_AUTOMATICA = 'S', CODIGO_EXTERNO = :externo,
                IDENTIFICACAO_INTERNA = :interna, TIPO_PEDIDO = :tipo, TRANSPORTADORA = :transportadora, DESTACAR = :destacar, SIT_SEPAR = :separacao, OBSERVACOES2 = :obs2 WHERE CODIGO = :codigo`, {
            data, dataHora, externo: n(v.COD_EXTERNO) <= 2147483647 ? n(v.COD_EXTERNO) : 0, interna: String(v.ID_INTERNA || '').slice(0, 30), tipo: n(v.TIPO_PEDIDO),
            transportadora: n(v.TRANSPORTADORA), destacar: v.DESTACAR || 'N', separacao: v.SIT_SEPAR || 'N', obs2: Buffer.from(latin1(v.OBSERVACOES2), 'latin1'), codigo,
        }, t);
        const [vinculo] = await db().query(`INSERT INTO ${B('principal')}.pedido_compra_automatico (PEDIDO_VENDA_ID, PEDIDO_COMPRA_ID, DROPSHIP) VALUES (:venda, :codigo, 'S')`,
            { replacements: { venda, codigo }, transaction: t, type: QueryTypes.INSERT });
        const porProduto = new Map();
        preparado.dados.itens.forEach((i) => porProduto.set(i.produto, Math.round((n(porProduto.get(i.produto)) + i.quantidade) * 1e7) / 1e7));
        for (const [produto, quantidade] of porProduto) {
            await executar(`INSERT INTO ${B('principal')}.produto_pedido_compra_automatic (PEDIDO_COMPRA_AUTOMATICO_ID, PRODUTO_ID, QUANTIDADE) VALUES (:vinculo, :produto, :quantidade)`,
                { vinculo, produto, quantidade }, t);
        }
        return { codigo, log: preparado.log, interna: v.ID_INTERNA };
    });
}

function agora() {
    const d = new Date();
    const p = (x) => String(x).padStart(2, '0');
    const data = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    return { data, dataHora: `${data} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

/**
 * Gera os pedidos de compra da venda (um por fornecedor) e grava o resultado na linha do pedido. Cada fornecedor é uma
 * transação: o que falhou é tentado de novo sem repetir os que deram certo. Devolve { situacao, mensagem, pedidos, erros }.
 */
async function gerar(conf, venda, { req = null } = {}) {
    const usuario = n(req && req.userId);
    const itens = await consultar(`SELECT i.PRODUTO AS produto, IFNULL(i.ITEM_UNID, 0) AS unidade, i.QUANTIDADE AS quantidade, IFNULL(p.ULT_CUSTO, 0) AS custo,
            IFNULL(p.COMPRA_AUTOMATICA, 'N') AS automatica, IFNULL(p.FORNECEDOR_COMPRA_AUTOMATICA_ID, 0) AS fornecedor
          FROM ${B('principal')}.pro_orca i JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO WHERE i.ORCAMENTO = :venda ORDER BY i.SEQUENCIA`, { venda });
    const grupos = porFornecedor(itens);
    const pedidos = [];
    const erros = [];
    if (grupos.size && !conf.compradorCompra) erros.push('Escolha o comprador do pedido de compra na configuração da Tray');
    else {
        for (const [fornecedor, lista] of grupos) {
            try {
                const r = await gravarDoFornecedor(conf, venda, fornecedor, lista, usuario);
                if (r.ja) pedidos.push(r.ja);
                if (!r.codigo) continue;
                pedidos.push(r.codigo);
                const compra = require('../../../controllers/compra/orcamento_compra');
                await require('../../../utils/auditoria').registrar(req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB TRAY' }, {
                    ...compra.inclusao.LOG, registroId: r.codigo, acao: 'I', antes: null, depois: r.log,
                    descricao: `pedido de compra nº ${r.codigo} gerado automaticamente pelo pedido de venda ${venda} (pedido ${r.interna} da Tray)`,
                });
            } catch (erro) {
                erros.push(`Fornecedor ${fornecedor}: ${erro.message}`);
            }
        }
    }
    const feitos = pedidos.length ? `Pedido${pedidos.length > 1 ? 's' : ''} de compra ${pedidos.join(', ')}` : '';
    const mensagem = [feitos, ...erros].filter(Boolean).join('. ').slice(0, 5000);
    if (!erros.length) {
        const situacao = pedidos.length ? 'GERADA' : 'SEM_COMPRA';
        await marcar(venda, { COMPRA_SITUACAO: situacao, COMPRA_MENSAGEM: mensagem || null, COMPRA_TENTATIVAS: 0, COMPRA_PROXIMA: null });
        return { situacao, mensagem, pedidos, erros };
    }
    const [l] = await consultar(`SELECT COMPRA_TENTATIVAS AS t FROM ${B('principal')}.pedido_tray WHERE PEDIDO_ID = :venda LIMIT 1`, { venda });
    const tentativas = Math.min(100, n(l && l.t) + 1);
    const espera = tentativas < MAX_TENTATIVAS ? ESPERAS_MINUTOS[tentativas - 1] : 0;
    await marcar(venda, { COMPRA_SITUACAO: 'ERRO', COMPRA_MENSAGEM: mensagem, COMPRA_TENTATIVAS: tentativas, COMPRA_PROXIMA: null });
    if (espera) await executar(`UPDATE ${B('principal')}.pedido_tray SET COMPRA_PROXIMA = DATE_ADD(NOW(), INTERVAL :espera MINUTE) WHERE PEDIDO_ID = :venda`, { espera, venda });
    return { situacao: 'ERRO', mensagem, pedidos, erros };
}

/** Rotina: tenta de novo as compras que falharam e as que não chegaram a rodar (a API parou depois de importar a venda). */
async function pendentes(conf) {
    if (!conf.gerarCompra) return 0;
    const linhas = await consultar(`SELECT p.PEDIDO_ID AS venda FROM ${B('principal')}.pedido_tray p JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO = 'AI'
        WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND ((p.COMPRA_SITUACAO = 'ERRO' AND p.COMPRA_PROXIMA <= NOW()) OR p.COMPRA_SITUACAO = 'PENDENTE')
        ORDER BY p.ID LIMIT 50`, { empresa: conf.empresaId });
    for (const l of linhas) {
        await gerar(conf, n(l.venda)).catch((erro) => console.error(`[tray] compra do pedido ${l.venda}:`, erro.message));
    }
    return linhas.length;
}

module.exports = { gerar, pendentes, parcelas, porFornecedor, somar, MAX_TENTATIVAS };
