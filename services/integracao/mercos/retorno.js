const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — retorno do SAX à Mercos pela fila (etapa 3; docs/integracao_mercos/decisoes.md, "Etapa 3"):
 * situação do pedido, nota fiscal (faturamento) e títulos vencidos do contas a receber. Corpos e regras do desktop
 * (uIntegracaoMercos.pas: integrarStatusPedido, integrarCancelamentoPedido, integrarNotaFiscal, excluirNotaFiscal,
 * integrarContaReceber; filtros de InserePendenciaIntegracaoMercos, uFuncoesIntegracoes.pas).
 *
 * STATUS_PEDIDO (ID_OBJETO = pedido): pedido cancelado (SITUACAO = CA) → POST /pedidos/cancelar/{id da Mercos}; senão
 *   POST /pedidos/{id}/status { status_id, anotacao } com o código da Mercos do status na empresa (status_mercos_ids).
 *   Só pedidos da Mercos (MERCOS = S e COD_EXTERNO); status sem a marca "Site" não vai (como o desktop); o pedido
 *   cancelado pela própria Mercos (importação) não volta para ela.
 * NOTA_FISCAL (ID_OBJETO = nota): POST /faturamento (ou PUT /faturamento/{id}, se já enviado) com pedido, valor,
 *   emissão, série-número e os produtos; o código devolvido vai para pedidos_faturados_mercos (a tabela do desktop).
 *   Com VALOR = código do faturamento na Mercos, é a exclusão (nota cancelada): PUT /faturamento/{id} { excluido }.
 *   Só nota autorizada (as outras aguardam a autorização; cancelada ou denegada não vai), de pedido da Mercos e com a
 *   transação marcada "Integra faturamento Mercos".
 * CONTA_RECEBER (ID_OBJETO = título): POST /titulos_vencidos (código gravado em ct_receb.MERCOS_ID) ou PUT
 *   /titulos_vencidos/{id} com a data de pagamento quando o título já enviado é pago. Decisão da etapa 3: só os
 *   vencidos e em aberto entram (o desktop mandava também os vencidos já pagos); cliente sem código da Mercos não vai.
 *
 * Quem gera: o cancelamento e a troca de status da tela de Vendas (aoCancelarPedido/aoTrocarStatus, dentro da
 * transação, sem chamar a Mercos), a importação dos pedidos (pedidos.js), a varredura das notas (varrerNotas, a cada
 * rodada da fila: notas autorizadas ainda não enviadas e notas canceladas já enviadas) e a varredura dos títulos
 * (varrerTitulos: uma vez por dia e no botão "Enviar títulos vencidos", 433.15). O desktop também gera as suas.
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const sim = (conf, campo) => String(conf.valores && conf.valores[campo]).toUpperCase() === 'S';

/** Prioridade da pendência no desktop (posição do objeto na lista de InserePendenciaIntegracaoMercos + 1). */
const PRIORIDADES = { CONTA_RECEBER: 6, ESTOQUE_PRODUTO: 15, PRECO_PRODUTO: 16, STATUS_PEDIDO: 21, NOTA_FISCAL: 22 };
const ANOTACAO_STATUS = 'Status modificado via integração do sistema MaestriaTech';
const INFORMACOES_NF = 'PEDIDO FATURADO VIA INTEGRAÇÃO DO SISTEMA MaestriaTech ';
/** Dias para trás da varredura das notas (notas autorizadas não enviadas). */
const DIAS_NOTAS = 10;

const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

function dataIso(v) {
    if (!v) return '';
    if (v instanceof Date) {
        if (Number.isNaN(v.getTime())) return '';
        const p = (x) => String(x).padStart(2, '0');
        return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
    }
    const t = texto(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
}

/** Quantidade no formato do desktop (#,##0.00 em pt-BR). */
const quantidade = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Insere (ou renova) pendências na fila, no formato do desktop. lista: [{ objeto, id, empresa, valor? }]. */
async function enfileirar(lista, transaction = null) {
    const itens = (lista || []).filter((l) => n(l.id) > 0 && n(l.empresa) > 0);
    if (!itens.length) return 0;
    await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES ${itens.map(() => "(?, ?, 'MERCOS', NOW(), ?, ?, ?, 0, '')").join(', ')}
        ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO), EMPRESA_ID = VALUES(EMPRESA_ID)`,
    itens.flatMap((l) => [n(l.id), l.objeto, n(l.empresa), PRIORIDADES[l.objeto] || 1, String(l.valor || '')]), transaction);
    return itens.length;
}

const empresaMercos = (conf) => require('./configuracao').paraCliente(conf);

/** Erro da Mercos → resultado: 404 é definitivo (o registro não existe lá). */
function falha(erro, oque) {
    if (erro && (erro.statusMercos === 404 || erro.status === 404)) return definitivo(`Não enviado: ${oque} não existe na Mercos (${erro.message})`);
    return { ok: false, mensagem: `Não enviado: ${erro && erro.message ? erro.message : erro}` };
}

// ------------------------------------------------------------------------------------------------ situação do pedido

async function processarStatus(conf, cliente, codigo) {
    const [p] = await consultar(`SELECT o.CODIGO AS codigo, o.STATUS AS status, o.SITUACAO AS situacao, o.COD_EXTERNO AS externo, IFNULL(o.MERCOS, 'N') AS mercos,
            IFNULL(s.SITE, 'N') AS site, TRIM(s.DESCRICAO) AS status_nome
          FROM ${B('principal')}.cad_orca o LEFT JOIN ${B('publico')}.cad_status s ON s.CODIGO = o.STATUS WHERE o.CODIGO = :codigo`, { codigo: n(codigo) });
    if (!p) return nada('pedido excluído do MaestriaTech: nada a enviar');
    if (texto(p.mercos).toUpperCase() !== 'S' || !(n(p.externo) > 0)) return nada('o pedido não veio da Mercos: nada a enviar');
    const externo = n(p.externo);
    if (texto(p.situacao).toUpperCase() === 'CA') {
        const [imp] = await consultar(`SELECT 1 AS x FROM ${B('principal')}.pedido_mercos_importacao WHERE PEDIDO_ID = :codigo AND (SITUACAO = 'CANCELADO' OR STATUS_MERCOS = 'CANCELADO') LIMIT 1`, { codigo: n(codigo) });
        if (imp) return nada('o pedido foi cancelado pela própria Mercos: nada a enviar');
        try {
            await cliente.enviar(empresaMercos(conf), 'POST', `/pedidos/cancelar/${externo}`, {});
        } catch (erro) { return falha(erro, `o pedido ${externo}`); }
        return { ok: true, mensagem: `cancelamento do pedido ${externo} enviado` };
    }
    if (texto(p.site).toUpperCase() !== 'S') return nada(`o status "${p.status_nome || p.status}" não tem a marca "Site": nada a enviar`);
    const [st] = await consultar(`SELECT TRIM(MERCOS_ID) AS m FROM ${B('publico')}.status_mercos_ids WHERE STATUS_ID = :s AND EMPRESA_ID = :e AND TRIM(IFNULL(MERCOS_ID, '')) NOT IN ('', '0') ORDER BY ID LIMIT 1`,
        { s: n(p.status), e: conf.empresaId });
    if (!st) return definitivo(`Não enviado: o status "${p.status_nome || p.status}" não tem código da Mercos nesta empresa (Status de pedido não encontrado/parametrizado)`);
    try {
        await cliente.enviar(empresaMercos(conf), 'POST', `/pedidos/${externo}/status`, { status_id: n(st.m), anotacao: ANOTACAO_STATUS });
    } catch (erro) { return falha(erro, `o pedido ${externo}`); }
    return { ok: true, mensagem: `status "${p.status_nome || p.status}" do pedido ${externo} enviado` };
}

// ------------------------------------------------------------------------------------------------ nota fiscal

/** Corpo do faturamento (puro). nota: cabeçalho; itens: [{ produto, descricao, quantidade }]. */
function corpoNota(nota, itens) {
    const numero = `${texto(nota.serie_nome)}-${String(n(nota.numero)).padStart(9, '0')}`;
    const produtos = itens.map((i) => ` Produto: ${n(i.produto)} - ${texto(i.descricao)} Qtde: ${quantidade(i.quantidade)}`).join('');
    return {
        pedido_id: n(nota.externo),
        valor_faturado: Math.round(Number(nota.total) * 100) / 100,
        data_faturamento: dataIso(nota.emissao),
        numero_nf: numero,
        informacoes_adicionais: `${INFORMACOES_NF}${produtos.trim()}`.slice(0, 500),
    };
}

async function excluirNota(conf, cliente, mercosId) {
    try {
        await cliente.enviar(empresaMercos(conf), 'PUT', `/faturamento/${n(mercosId)}`, { excluido: true });
    } catch (erro) {
        if (erro && (erro.statusMercos === 404 || erro.status === 404)) {
            await executar(`DELETE FROM ${B('principal')}.pedidos_faturados_mercos WHERE MERCOS_ID = :m`, { m: n(mercosId) });
            return nada(`o faturamento ${mercosId} não existe mais na Mercos: nada a excluir`);
        }
        return falha(erro, `o faturamento ${mercosId}`);
    }
    await executar(`DELETE FROM ${B('principal')}.pedidos_faturados_mercos WHERE MERCOS_ID = :m`, { m: n(mercosId) });
    return { ok: true, mensagem: `faturamento ${mercosId} excluído na Mercos (nota cancelada)` };
}

async function processarNota(conf, cliente, codigo, pendencia = {}) {
    if (n(pendencia.valor) > 0) return excluirNota(conf, cliente, n(pendencia.valor));
    const [nota] = await consultar(`SELECT nf.CODIGO AS codigo, nf.NUMERO_NF AS numero, nf.TOTAL_NF AS total, nf.DATA_EMISSAO AS emissao, IFNULL(nf.SITUACAO_NFE, 'N') AS situacao,
            nf.PEDIDO AS pedido, o.COD_EXTERNO AS externo, IFNULL(o.MERCOS, 'N') AS mercos, TRIM(se.SERIE) AS serie_nome,
            (SELECT IFNULL(MAX(t.INTEGRA_FATURAMENTO_MERCOS), 'N') FROM ${B('principal')}.transacoes t WHERE t.CODIGO = nf.TRANSACAO) AS integra
          FROM ${B('principal')}.cad_nf nf
          LEFT JOIN ${B('principal')}.cad_orca o ON o.CODIGO = nf.PEDIDO
          LEFT JOIN ${B('principal')}.series se ON se.CODIGO = nf.SERIE
         WHERE nf.CODIGO = :codigo`, { codigo: n(codigo) });
    if (!nota) return definitivo('A nota fiscal não existe ou já foi excluída no MaestriaTech.');
    if (texto(nota.mercos).toUpperCase() !== 'S' || !(n(nota.externo) > 0)) return nada('a nota não é de pedido da Mercos: nada a enviar');
    if (texto(nota.integra).toUpperCase() !== 'S') return nada('a transação da nota não está marcada "Integra faturamento Mercos": nada a enviar');
    const situacao = texto(nota.situacao).toUpperCase();
    if (situacao === 'C' || situacao === 'D') return nada(`a nota está ${situacao === 'C' ? 'cancelada' : 'denegada'}: nada a enviar`);
    if (situacao !== 'A') return aguardar('Aguardando a autorização da nota fiscal');
    if (!(Number(nota.total) > 0)) return definitivo('Valor faturado deve ser maior que zero.');
    const itens = await consultar(`SELECT mp.PRODUTO AS produto, TRIM(cp.DESCRICAO) AS descricao, mp.QUANTIDADE AS quantidade
          FROM ${B('principal')}.mvto_produtos mp LEFT JOIN ${B('publico')}.cad_prod cp ON cp.CODIGO = mp.PRODUTO
         WHERE mp.TIPO = 'F' AND mp.CHAVE_MVTO = :codigo ORDER BY mp.ITEM`, { codigo: n(codigo) });
    const corpo = corpoNota(nota, itens);
    const [ja] = await consultar(`SELECT MERCOS_ID AS m FROM ${B('principal')}.pedidos_faturados_mercos WHERE FATURAMENTO_SAX_ID = :codigo AND IFNULL(MERCOS_ID, 0) > 0 ORDER BY ID DESC LIMIT 1`, { codigo: n(codigo) });
    try {
        if (ja) {
            await cliente.enviar(empresaMercos(conf), 'PUT', `/faturamento/${n(ja.m)}`, corpo);
            return { ok: true, mensagem: `nota ${corpo.numero_nf} atualizada no faturamento ${ja.m} da Mercos` };
        }
        const r = await cliente.enviar(empresaMercos(conf), 'POST', '/faturamento', corpo);
        if (r.id) {
            await executar(`INSERT INTO ${B('principal')}.pedidos_faturados_mercos (MERCOS_ID, FATURAMENTO_SAX_ID, PEDIDO_SAX_ID) VALUES (:m, :f, :p)`,
                { m: r.id, f: n(codigo), p: n(nota.pedido) });
        }
        return { ok: true, mensagem: `nota ${corpo.numero_nf} enviada ao pedido ${corpo.pedido_id} da Mercos${r.id ? ` (faturamento ${r.id})` : ''}` };
    } catch (erro) { return falha(erro, `o pedido ${corpo.pedido_id}`); }
}

/**
 * Varredura das notas da empresa: notas autorizadas dos últimos DIAS_NOTAS dias, de pedidos da Mercos, ainda não
 * enviadas (sem linha em pedidos_faturados_mercos), e notas canceladas já enviadas (exclusão). Devolve { notas, exclusoes }.
 */
async function varrerNotas(conf) {
    const novas = await consultar(`SELECT nf.CODIGO AS id FROM ${B('principal')}.cad_nf nf
          JOIN ${B('principal')}.cad_orca o ON o.CODIGO = nf.PEDIDO AND IFNULL(o.MERCOS, 'N') = 'S' AND IFNULL(o.COD_EXTERNO, 0) > 0
         WHERE nf.FILIAL = :empresa AND nf.SITUACAO_NFE = 'A' AND nf.DATA_EMISSAO >= DATE_SUB(CURDATE(), INTERVAL ${DIAS_NOTAS} DAY)
           AND EXISTS (SELECT 1 FROM ${B('principal')}.transacoes t WHERE t.CODIGO = nf.TRANSACAO AND t.INTEGRA_FATURAMENTO_MERCOS = 'S')
           AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pedidos_faturados_mercos f WHERE f.FATURAMENTO_SAX_ID = nf.CODIGO)
           AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'MERCOS' AND q.OBJETO = 'NOTA_FISCAL' AND q.ID_OBJETO = nf.CODIGO AND q.VALOR = '')`,
    { empresa: conf.empresaId });
    const canceladas = await consultar(`SELECT nf.CODIGO AS id, f.MERCOS_ID AS m FROM ${B('principal')}.pedidos_faturados_mercos f
          JOIN ${B('principal')}.cad_nf nf ON nf.CODIGO = f.FATURAMENTO_SAX_ID
         WHERE nf.FILIAL = :empresa AND nf.SITUACAO_NFE = 'C' AND IFNULL(f.MERCOS_ID, 0) > 0
           AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pendencias_integracao q WHERE q.API = 'MERCOS' AND q.OBJETO = 'NOTA_FISCAL' AND q.ID_OBJETO = nf.CODIGO AND q.VALOR = CAST(f.MERCOS_ID AS CHAR))`,
    { empresa: conf.empresaId });
    await enfileirar([
        ...novas.map((l) => ({ objeto: 'NOTA_FISCAL', id: l.id, empresa: conf.empresaId })),
        ...canceladas.map((l) => ({ objeto: 'NOTA_FISCAL', id: l.id, empresa: conf.empresaId, valor: String(n(l.m)) })),
    ]);
    return { notas: novas.length, exclusoes: canceladas.length };
}

// ------------------------------------------------------------------------------------------------ títulos

/** Corpo do título vencido (puro), como o desktop. */
function corpoTitulo(t, clienteMercos) {
    const corpo = { cliente_id: n(clienteMercos), data_vencimento: dataIso(t.vencimento) };
    const pago = dataIso(t.pagamento);
    if (pago) corpo.data_pagamento = pago;
    corpo.numero_documento = String(n(t.codigo));
    corpo.observacao = `Documento: ${texto(t.documento)} ${texto(t.historico)}`.replace(/\r?\n/g, '').slice(0, 300);
    corpo.valor = Math.round(Number(n(t.agrupado) > 0 ? t.valor_pago : t.valor) * 100) / 100;
    return corpo;
}

const EM_ABERTO = "IFNULL(r.VALOR_PAGO, 0) = 0 AND (r.DATA_PGTO IS NULL OR r.DATA_PGTO <= '1900-01-01')";

async function processarTitulo(conf, cliente, codigo, { hoje = dataIso(new Date()) } = {}) {
    if (!sim(conf, 'integrar_contas_receber')) return nada('"Enviar os títulos vencidos" está desmarcado na integração: nada a enviar');
    const [t] = await consultar(`SELECT r.CODIGO AS codigo, r.CLIENTE AS cliente, r.VENCIMENTO AS vencimento, IF(r.DATA_PGTO > '1900-01-01', r.DATA_PGTO, NULL) AS pagamento,
            r.DOCUMENTO AS documento, CONVERT(r.HISTORICO USING utf8) AS historico, r.VALOR AS valor, r.VALOR_PAGO AS valor_pago, IFNULL(r.AGRUP_DESTINO, 0) AS agrupado,
            IFNULL(r.MERCOS_ID, 0) AS mercos, IF(${EM_ABERTO}, 1, 0) AS aberto
          FROM ${B('financeiro')}.ct_receb r WHERE r.CODIGO = :codigo`, { codigo: n(codigo) });
    if (!t) return nada('título excluído do MaestriaTech: nada a enviar');
    const [c] = await consultar(`SELECT TRIM(MERCOS_ID) AS m FROM ${B('publico')}.cliente_mercos_ids WHERE CLIENTE_ID = :c AND EMPRESA_ID = :e AND TRIM(IFNULL(MERCOS_ID, '')) NOT IN ('', '0') ORDER BY ID LIMIT 1`,
        { c: n(t.cliente), e: conf.empresaId });
    if (!c) return nada('o cliente do título não tem código da Mercos nesta empresa: nada a enviar');
    const mercos = n(t.mercos);
    if (!mercos && (!n(t.aberto) || !(dataIso(t.vencimento) && dataIso(t.vencimento) < hoje))) return nada('o título não está vencido e em aberto: nada a enviar');
    const corpo = corpoTitulo(t, c.m);
    try {
        if (mercos) {
            await cliente.enviar(empresaMercos(conf), 'PUT', `/titulos_vencidos/${mercos}`, corpo);
            return { ok: true, mensagem: `título ${t.codigo} atualizado na Mercos${corpo.data_pagamento ? ' (pago)' : ''}` };
        }
        const r = await cliente.enviar(empresaMercos(conf), 'POST', '/titulos_vencidos', corpo);
        if (r.id) await executar(`UPDATE ${B('financeiro')}.ct_receb SET MERCOS_ID = :m WHERE CODIGO = :codigo`, { m: r.id, codigo: n(codigo) });
        return { ok: true, mensagem: `título vencido ${t.codigo} enviado à Mercos${r.id ? ` (código ${r.id})` : ''}` };
    } catch (erro) { return falha(erro, `o título ${mercos || t.codigo}`); }
}

/**
 * Varredura dos títulos da empresa (diária e botão "Enviar títulos vencidos"): vencidos em aberto ainda não enviados e
 * enviados que foram pagos desde a última varredura, só de clientes com código da Mercos na empresa. Grava a data da
 * varredura (integracao_mercos.DATA_SINCRONIA_TITULOS_MERCOS). Devolve { vencidos, pagos }.
 */
async function varrerTitulos(conf) {
    if (!sim(conf, 'integrar_contas_receber')) return { vencidos: 0, pagos: 0, desligado: true };
    const cliente = `EXISTS (SELECT 1 FROM ${B('publico')}.cliente_mercos_ids c WHERE c.CLIENTE_ID = r.CLIENTE AND c.EMPRESA_ID = :empresa AND TRIM(IFNULL(c.MERCOS_ID, '')) NOT IN ('', '0'))`;
    const vencidos = await consultar(`SELECT r.CODIGO AS id FROM ${B('financeiro')}.ct_receb r
        WHERE r.FILIAL = :empresa AND IFNULL(r.MERCOS_ID, 0) = 0 AND r.VENCIMENTO < CURDATE() AND r.VENCIMENTO > '1900-01-01'
          AND ${EM_ABERTO} AND IFNULL(r.AGRUP_DESTINO, 0) = 0 AND ${cliente}`, { empresa: conf.empresaId });
    const desde = conf.ultimaSincroniaTitulos ? conf.ultimaSincroniaTitulos.slice(0, 10) : '1900-01-01';
    const pagos = await consultar(`SELECT r.CODIGO AS id FROM ${B('financeiro')}.ct_receb r
        WHERE r.FILIAL = :empresa AND IFNULL(r.MERCOS_ID, 0) > 0 AND r.DATA_PGTO >= :desde AND r.DATA_PGTO > '1900-01-01' AND ${cliente}`,
    { empresa: conf.empresaId, desde });
    await enfileirar([...vencidos, ...pagos].map((l) => ({ objeto: 'CONTA_RECEBER', id: l.id, empresa: conf.empresaId })));
    await executar(`UPDATE ${B('principal')}.integracao_mercos SET DATA_SINCRONIA_TITULOS_MERCOS = NOW() WHERE EMPRESA_ID = :empresa`, { empresa: conf.empresaId });
    return { vencidos: vencidos.length, pagos: pagos.length };
}

// ------------------------------------------------------------------------------------------------ ganchos da tela de Vendas

/**
 * Pedido da Mercos cancelado ou com o status trocado no SAX: pendência STATUS_PEDIDO para a empresa do pedido, se a
 * integração estiver ativa nela (o desktop envia a dele; a web, a das empresas "SAX Web"). Dentro da transação de quem
 * gravou, sem chamar a Mercos. Falha aqui só vai para o console.
 */
async function aoMudarPedido(codigo, transaction = null) {
    try {
        const [l] = await consultar(`SELECT o.FILIAL AS empresa FROM ${B('principal')}.cad_orca o
            JOIN ${B('principal')}.integracao_mercos i ON i.EMPRESA_ID = o.FILIAL AND i.INTEGRACAO_MERCOS = 'ATIVO'
           WHERE o.CODIGO = :codigo AND IFNULL(o.MERCOS, 'N') = 'S' AND IFNULL(o.COD_EXTERNO, 0) > 0 LIMIT 1`, { codigo: n(codigo) }, transaction);
        if (!l) return false;
        await enfileirar([{ objeto: 'STATUS_PEDIDO', id: codigo, empresa: l.empresa }], transaction);
        return true;
    } catch (erro) {
        if (!/doesn't exist|Unknown column/i.test(erro.message)) console.error(`[mercos] pendência da situação do pedido ${codigo}:`, erro.message);
        return false;
    }
}

module.exports = {
    PRIORIDADES, ANOTACAO_STATUS, DIAS_NOTAS, enfileirar, processarStatus, processarNota, excluirNota, varrerNotas, corpoNota,
    processarTitulo, varrerTitulos, corpoTitulo, aoCancelarPedido: aoMudarPedido, aoTrocarStatus: aoMudarPedido, dataIso,
};
