const fs = require('fs');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('../estoque/movimento');
const locacaoSerie = require('../estoque/locacao_serie');
const estornoPedido = require('../vendas/faturar_pedido/estorno');

/*
 * Exclusão de faturamentos (DELETE /faturamentos/:ids), tudo ou nada.
 *
 * O SAX Web só apaga o que ele mesmo sabe desfazer: cabeçalho (cad_nf), itens (mvto_produtos tipo F, com
 * o estoque e os lotes/séries do setor devolvidos pela rotina única de estoque — services/estoque/movimento.js:
 * a quantidade exata que a rotina aplicou ou, para itens gravados pelo desktop, a regra da exclusão do desktop
 * por referência/ESTORNO_FATURAMENTO), tributos, observações dos itens,
 * vendedores da nota, rejeições e comunicações da NF-e, fotos, envios do WhatsApp, a locação por série
 * (produtos_locados: apaga as locações da nota e reabre as devoluções dela, como o desktop) e os títulos (ct_pagar /
 * ct_receb) ainda em aberto. Desde a etapa 1 do faturamento de saída (05/12/2026): os serviços da nota e as comissões
 * ainda não pagas também são apagados, e a nota faturada de um pedido devolve ao pedido as quantidades, os lotes, as
 * parcelas e a situação (services/vendas/faturar_pedido/estorno.js, como o desktop). Qualquer outro vínculo (NF-e autorizada, título pago ou com baixa, comissão,
 * custo, SPED, GNRE, etiquetas, pedidos integrados...) bloqueia a nota, e se uma das
 * selecionadas estiver bloqueada nenhuma é excluída. Nota lançada antes de um balanço encerrado exige
 * também a permissão 033.43.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

// Situações da NF-e que ainda podem ser excluídas: não transmitida e rejeitada
const SITUACOES_EXCLUIVEIS = ['N', 'R', ''];
const SITUACOES = { T: 'transmitida (aguardando a Receita)', P: 'pendente na Receita', A: 'autorizada', D: 'denegada', C: 'cancelada' };

/* Vínculos da nota que impedem a exclusão: [banco, tabela, coluna, descrição, condição extra] */
const VINCULOS_NOTA = [
    ['principal', 'mvto_saldos', 'CHAVE_MVTO', 'movimento de saldo dos produtos'],
    ['principal', 'historico_custo_produto', 'FATURAMENTO_ID', 'atualização do custo dos produtos'], // precos-somente-leitura: só confere uso (a nota com custo atualizado não é excluída)
    ['principal', 'margem_mvto_prod', 'CHAVE_MVTO', 'margem dos produtos'],
    ['principal', 'mvto_custo_inventario', 'CHAVE_MVTO', 'custo do inventário'],
    ['principal', 'mvto_produtos_espelho', 'CHAVE_MVTO', 'espelho da nota'],
    ['principal', 'mvto_servicos_espelho', 'CHAVE_MVTO', 'espelho da nota'],
    ['principal', 'mvto_tributos_espelho', 'CHAVE_MVTO', 'espelho da nota'],
    ['principal', 'mvto_produtos_rastreabilidade', 'NOTA_FISCAL_ID', 'rastreabilidade dos produtos'],
    ['principal', 'mvto_produtos_dados_veiculo', 'NOTA_FISCAL_ID', 'dados de veículo dos produtos'],
    ['principal', 'comis_pgto', 'COD_NF', 'comissões pagas', "(IFNULL(comis_paga, 0) > 0 OR DATA_PGTO >= '1900-01-01')"],
    ['principal', 'comp_nf', 'CHAVE_MVTO', 'nota complementar'],
    ['principal', 'contabil_lote_mvto', 'CHAVE_MVTO', 'contabilização'],
    ['principal', 'mvto_cte', 'CHAVE_MVTO', 'conhecimento de transporte (CT-e)'],
    ['principal', 'cad_mdfe_xml', 'chave_mvto', 'MDF-e'],
    ['principal', 'gnre', 'NOTA_FISCAL_ID', 'GNRE'],
    ['principal', 'num_inut_serie', 'CHAVE_NF', 'inutilização de numeração'],
    ['principal', 'nf_antiga', 'CHAVE_MVTO', 'nota antiga referenciada'],
    ['principal', 'codigo_rastreamento', 'COD_NF', 'código de rastreamento'],
    ['principal', 'etiqueta_nf_loggi', 'NOTA_FISCAL_ID', 'etiqueta de envio'],
    ['principal', 'etiqueta_nf_plug4market', 'NOTA_FISCAL_ID', 'etiqueta de envio'],
    ['principal', 'etiqueta_nf_vipp', 'NOTA_FISCAL_ID', 'etiqueta de envio'],
    ['principal', 'declaracao_conteudo_eletronica', 'NOTA_FISCAL_ID', 'declaração de conteúdo'],
    ['principal', 'postagem_reversa_correios', 'NOTA_FISCAL_ID', 'postagem reversa'],
    ['principal', 'aviso_nota_fiscal_fulfillment', 'NOTA_FISCAL_ID', 'integração de fulfillment'],
    ['principal', 'faturamento_ordem_nota_fiscal', 'FATURAMENTO_ID', 'ordem vinculada'],
    ['principal', 'faturamento_pedido_compra_api', 'NOTA_FISCAL_ID', 'pedido de compra integrado'],
    ['principal', 'faturamento_pedido_venda_api', 'NOTA_FISCAL_ID', 'pedido de venda integrado'],
    ['principal', 'lancamento_conta_corrente', 'FATURAMENTO_ID', 'lançamento em conta corrente'],
    ['principal', 'lancamento_sucata', 'FATURAMENTO_ID', 'lançamento de sucata'],
    ['principal', 'cad_pesagem', 'NOTA_ID', 'pesagem'],
    ['principal', 'movimento_pro_orca', 'NOTA_ID', 'movimento do orçamento'],
    ['principal', 'cupom_nextop', 'NOTA_FISCAL_ID', 'cupom integrado'],
    ['principal', 'nota_fiscal_bonifiq', 'NOTA_FISCAL_ID', 'integração Bonifiq'],
    ['principal', 'nota_fiscal_intelipost', 'NOTA_FISCAL_ID', 'integração Intelipost'],
    ['principal', 'status_nota_fiscal_protheuswms', 'NOTA_FISCAL_ID', 'integração WMS'],
    ['financeiro', 'cheques', 'CHAVE_MVTO', 'cheques'],
    ['financeiro', 'che_emit', 'CHAVE_MVTO', 'cheques emitidos'],
    ['financeiro', 'contas_comis', 'COD_NF', 'comissões'],
    ['financeiro', 'cred_clie', 'NOTA_ID', 'crédito do cliente'],
    ['financeiro', 'mvto_contabeis', 'CHAVE_MVTO', 'contabilização'],
    ['financeiro', 'caixa_mvto_credito_cliente_nf', 'NOTA_FISCAL_ID', 'crédito do cliente no caixa'],
    ['sped_efd', 'spdfc170', 'CHAVE_MVTO', 'escrituração fiscal (SPED)'],
    ['sped_efd', 'spdfc190', 'CHAVE_MVTO', 'escrituração fiscal (SPED)'],
];

/* Vínculos dos títulos gerados pela nota: [banco, tabela, coluna, descrição, tipo do título ('P' pagar, 'R' receber), coluna do tipo] */
const VINCULOS_TITULO = [
    ['financeiro', 'contas_mvtos', 'CT_PAGAR_RECEB', 'baixa registrada', null, 'PAGAR_RECEB'], // baixas-somente-leitura (conta os vínculos)
    ['financeiro', 'caixas_mvtos', 'CT_PAGAR_RECEB', 'movimento de caixa', null, 'PAGAR_RECEB'], // baixas-somente-leitura (conta os vínculos)
    ['financeiro', 'contas_cred', 'CT_PAGAR_RECEB', 'crédito utilizado', null, 'PAGAR_RECEB'],
    ['financeiro', 'caixas_cred', 'CT_PAGAR_RECEB', 'crédito utilizado no caixa', null, 'PAGAR_RECEB'],
    ['financeiro', 'contas_cheques', 'CT_PAGAR_RECEB', 'cheque vinculado', null, 'PAGAR_RECEB'],
    ['principal', 'anexo_conta_pagar', 'CONTA_PAGAR_ID', 'anexos', 'P'],
    ['principal', 'contrato_adm_ct_pagar', 'LIG_CODIGO_CT_PAGAR', 'contrato', 'P'],
    ['financeiro', 'contas_cartoes', 'CT_RECEB', 'cartão', 'R'],
    ['financeiro', 'cobranca_conta_receber', 'CONTA_RECEBER_ID', 'cobrança (boleto)', 'R'],
    ['financeiro', 'conta_receber_pix', 'CONTA_RECEBER_ID', 'cobrança PIX', 'R'],
    ['financeiro', 'ct_receb_cartorio', 'CT_RECEB_ID', 'cartório', 'R'],
    ['financeiro', 'ct_receb_envios', 'CT_RECEB_ID', 'envio de cobrança', 'R'],
    ['financeiro', 'ct_receb_linkpagamento_titulo', 'CT_RECEB_ID', 'link de pagamento', 'R'],
    ['principal', 'anexo_conta_receber', 'CONTA_RECEBER_ID', 'anexos', 'R'],
    ['principal', 'comis_pgto', 'CONTA_RECEBER_ID', 'comissões pagas', 'R'],
];

/* Registros apagados junto com a nota (banco, tabela, coluna, condição extra) */
const APAGAR_COM_A_NOTA = [
    ['principal', 'ref_mvto', 'MOVIMENTACAO'],
    ['principal', 'mvto_tributos', 'CHAVE_MVTO'],
    ['principal', 'obs_mvto_prod', 'CHAVE_MVTO', "TIPO = 'F'"],
    ['principal', 'vend_nf', 'COD_NF'],
    ['principal', 'mvto_servicos', 'CHAVE_MVTO'],
    ['principal', 'comis_nf', 'COD_NF'],
    ['principal', 'comis_ger', 'COD_NF'],
    ['principal', 'comis_pgto', 'COD_NF', "IFNULL(comis_paga, 0) = 0 AND (DATA_PGTO IS NULL OR DATA_PGTO < '1900-01-01')"],
    ['principal', 'rejeicao_nf', 'CHAVE_MVTO'],
    ['principal', 'nota_fiscal_comunicacoes', 'NOTA_FISCAL_ID'],
    ['principal', 'cad_nf_fotos', 'NF_ID'],
    ['principal', 'whatsapp_aprovacao_pagamento', 'NF_ID'],
];

let tabelasExistentes = null;

/** Tabelas que existem neste cliente (nem todo banco tem as tabelas das integrações). */
async function existentes() {
    if (tabelasExistentes) return tabelasExistentes;
    const linhas = await consultar(
        `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA IN (:bancos)`,
        { bancos: ['principal', 'financeiro', 'publico', 'sped_efd'].map((b) => `${P()}_${b}`) }
    );
    tabelasExistentes = new Set(linhas.map((l) => `${l.s}.${l.t}`.toLowerCase()));
    return tabelasExistentes;
}

const nomeTabela = (banco, tabela) => `${P()}_${banco}.${tabela}`;

async function lerNotas(ids) {
    return consultar(`
        SELECT n.CODIGO AS codigo, n.NUMERO_NF AS numero_nf, n.FILIAL AS filial, n.SERIE AS serie,
               TRIM(n.SITUACAO_NFE) AS situacao_nfe, n.CLI_FOR AS cli_for, n.CODIGO_CLI_FOR AS codigo_cli_for,
               DATE_FORMAT(n.DATA_SAIDA_ENTRADA, '%Y-%m-%d') AS dt_saida_entrada, n.TOTAL_NF AS total_nf,
               (SELECT t.ENT_SAI FROM ${P()}_principal.transacoes t WHERE t.CODIGO = n.TRANSACAO ORDER BY (t.FILIAL = n.FILIAL) DESC LIMIT 1) AS ent_sai
          FROM ${P()}_principal.cad_nf n
         WHERE n.CODIGO IN (:ids)
    `, { ids });
}

async function titulosDaNota(codigo) {
    const pagar = await consultar(`
        SELECT CODIGO AS codigo, DOCUMENTO AS documento, VALOR AS valor, VALOR_PAGO AS valor_pago,
               IF(DATA_PGTO > '1900-01-01', 1, 0) AS pago, 'P' AS tipo
          FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo`, { codigo });
    const receber = await consultar(`
        SELECT CODIGO AS codigo, DOCUMENTO AS documento, VALOR AS valor, VALOR_PAGO AS valor_pago,
               IF(DATA_PGTO > '1900-01-01', 1, 0) AS pago, 'R' AS tipo
          FROM ${P()}_financeiro.ct_receb WHERE CHAVE_MVTO = :codigo`, { codigo });
    return [...pagar, ...receber];
}

/** Motivos que impedem excluir a nota (lista vazia = pode excluir). */
async function motivosDaNota(nota, titulos) {
    const tabelas = await existentes();
    const motivos = [];
    const situacao = String(nota.situacao_nfe || '').toUpperCase();
    if (!SITUACOES_EXCLUIVEIS.includes(situacao)) {
        motivos.push(`NF-e ${SITUACOES[situacao] || situacao}`);
    }

    const vistos = new Set();
    for (const [banco, tabela, coluna, descricao, extra] of VINCULOS_NOTA) {
        if (vistos.has(descricao) || !tabelas.has(nomeTabela(banco, tabela).toLowerCase())) continue;
        const [linha] = await consultar(
            `SELECT 1 AS achou FROM ${nomeTabela(banco, tabela)} WHERE ${coluna} = :codigo ${extra ? `AND ${extra}` : ''} LIMIT 1`,
            { codigo: nota.codigo }
        );
        if (linha) { motivos.push(descricao); vistos.add(descricao); }
    }

    const pagos = titulos.filter((t) => Number(t.pago) || Number(t.valor_pago) > 0);
    if (pagos.length) motivos.push(`título(s) já pago(s): ${pagos.map((t) => t.documento || t.codigo).join(', ')}`);
    const responsavel = await estornoPedido.titulosResponsavelBaixados(nota.codigo).catch(() => []);
    if (responsavel.length) motivos.push(`título(s) do responsável financeiro já pago(s): ${responsavel.map((t) => t.DOCUMENTO || t.CODIGO).join(', ')}`);

    for (const [banco, tabela, coluna, descricao, tipo, colunaTipo] of VINCULOS_TITULO) {
        if (!tabelas.has(nomeTabela(banco, tabela).toLowerCase())) continue;
        const alvo = titulos.filter((t) => !tipo || t.tipo === tipo);
        for (const titulo of alvo) {
            const [linha] = await consultar(
                `SELECT 1 AS achou FROM ${nomeTabela(banco, tabela)} WHERE ${coluna} = :codigo ${colunaTipo ? `AND ${colunaTipo} = :tipo` : ''} LIMIT 1`,
                { codigo: titulo.codigo, tipo: titulo.tipo }
            );
            if (linha) {
                const texto = `${descricao} no título ${titulo.documento || titulo.codigo}`;
                if (!motivos.includes(texto)) motivos.push(texto);
            }
        }
    }
    return motivos;
}

/** Balanço encerrado depois da data da nota que abrange algum produto dela (exige 033.43). */
async function balancoPosterior(nota) {
    if (!nota.dt_saida_entrada || nota.dt_saida_entrada <= '1900-01-01') return null;
    const [balanco] = await consultar(`
        SELECT b.CODIGO AS codigo, DATE_FORMAT(b.DATA_ENCER, '%d/%m/%Y') AS encerramento
          FROM ${P()}_principal.balancos b
          JOIN ${P()}_principal.mvto_produtos m ON m.CHAVE_MVTO = :codigo AND m.TIPO = 'F'
          JOIN ${P()}_publico.cad_prod p ON p.CODIGO = m.PRODUTO
         WHERE b.SITUACAO = 'E' AND b.DATA_ENCER >= :data
           AND (b.SETOR IS NULL OR b.SETOR = 0 OR b.SETOR = m.SETOR)
           AND (b.GRUPO IS NULL OR b.GRUPO = 0 OR b.GRUPO = p.GRUPO)
           AND (b.SUBGRUPO IS NULL OR b.SUBGRUPO = 0 OR b.SUBGRUPO = p.SUBGRUPO)
           AND (b.MARCA IS NULL OR b.MARCA = 0 OR b.MARCA = p.MARCA)
         ORDER BY b.DATA_ENCER DESC LIMIT 1
    `, { codigo: nota.codigo, data: nota.dt_saida_entrada }).catch(() => []);
    return balanco || null;
}

/**
 * Analisa as notas: { notas, naoEncontradas, bloqueios: [{ nota, motivos }], balancos: [{ nota, balanco }] }.
 * Cada nota volta com os títulos (para a auditoria).
 */
async function analisar(ids) {
    const notas = await lerNotas(ids);
    const achadas = new Set(notas.map((n) => Number(n.codigo)));
    const naoEncontradas = ids.filter((id) => !achadas.has(Number(id)));
    const bloqueios = [];
    const balancos = [];
    for (const nota of notas) {
        nota.titulos = await titulosDaNota(nota.codigo);
        const motivos = await motivosDaNota(nota, nota.titulos);
        if (motivos.length) bloqueios.push({ nota, motivos });
        const balanco = await balancoPosterior(nota);
        if (balanco) balancos.push({ nota, balanco });
    }
    return { notas, naoEncontradas, bloqueios, balancos };
}

/**
 * Devolve ao estoque o que os itens da nota movimentaram e apaga os itens (mvto_produtos tipo F, com os lotes),
 * pela rotina única de estoque. Item cancelado não mexe no estoque (o cancelamento já devolveu).
 */
async function devolverEstoque(codigo, transaction, req) {
    const itens = await consultar(`SELECT CODIGO FROM ${P()}_principal.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = 'F'`, { codigo }, transaction);
    await estoque.estornarVarios(itens.map((i) => i.CODIGO), { transaction, req, documento: { tipo: 'NOTA', chave: codigo }, observacao: 'exclusão do faturamento' });
    return itens.length;
}

/** Caminhos das fotos (os arquivos são apagados depois que a exclusão for confirmada no banco). */
async function caminhosDasFotos(codigos) {
    const tabelas = await existentes();
    if (!tabelas.has(nomeTabela('principal', 'cad_nf_fotos').toLowerCase())) return [];
    const linhas = await consultar(`SELECT CAMINHO FROM ${P()}_principal.cad_nf_fotos WHERE NF_ID IN (:codigos)`, { codigos });
    return linhas.map((l) => l.CAMINHO).filter(Boolean);
}

/** Exclui as notas (já analisadas e liberadas) numa única transação. */
async function excluir(notas, { req } = {}) {
    const tabelas = await existentes();
    const codigos = notas.map((n) => Number(n.codigo));
    const fotos = await caminhosDasFotos(codigos);

    await db_principal.transaction(async (transaction) => {
        for (const nota of notas) {
            await devolverEstoque(nota.codigo, transaction, req);
            // Locação por série (produtos_locados): apaga as locações da nota e reabre as devoluções que ela registrou,
            // como o ExcluirFatur do desktop (services/estoque/locacao_serie.js)
            if (tabelas.has(nomeTabela('principal', 'produtos_locados').toLowerCase())) {
                await locacaoSerie.desfazerNota(nota.codigo, { transaction });
            }
            // Pedido faturado nesta nota: volta as quantidades, os lotes, as parcelas e a situação (antes de apagar os vínculos)
            await estornoPedido.devolverPedidos(nota.codigo, transaction);
            if (tabelas.has(nomeTabela('principal', 'mvto_servico_ibscbs').toLowerCase())) {
                await db_principal.query(`DELETE FROM ${P()}_principal.mvto_servico_ibscbs WHERE MOVIMENTO_SERVICO_ID IN (SELECT CODIGO FROM ${P()}_principal.mvto_servicos WHERE CHAVE_MVTO = :codigo)`,
                    { replacements: { codigo: nota.codigo }, transaction });
            }
            for (const [banco, tabela, coluna, extra] of APAGAR_COM_A_NOTA) {
                if (!tabelas.has(nomeTabela(banco, tabela).toLowerCase())) continue;
                await db_principal.query(
                    `DELETE FROM ${nomeTabela(banco, tabela)} WHERE ${coluna} = :codigo ${extra ? `AND ${extra}` : ''}`,
                    { replacements: { codigo: nota.codigo }, transaction }
                );
            }
            // Títulos em aberto gerados pela nota (os pagos ou com baixa já bloquearam a exclusão)
            await db_principal.query(`DELETE FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo`, { replacements: { codigo: nota.codigo }, transaction });
            await db_principal.query(`DELETE FROM ${P()}_financeiro.ct_receb WHERE CHAVE_MVTO = :codigo`, { replacements: { codigo: nota.codigo }, transaction });
            await db_principal.query(`DELETE FROM ${P()}_principal.cad_nf WHERE CODIGO = :codigo`, { replacements: { codigo: nota.codigo }, transaction });
        }
    });

    fotos.forEach((caminho) => fs.unlink(caminho, () => {}));
}

module.exports = { analisar, excluir };
