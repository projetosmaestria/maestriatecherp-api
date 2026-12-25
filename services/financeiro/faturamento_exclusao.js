const fs = require('fs');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('../estoque/movimento');
const locacaoSerie = require('../estoque/locacao_serie');
const estornoPedido = require('../vendas/faturar_pedido/estorno');
const credito = require('./baixa/credito');
const creditoFornecedor = require('./baixa/credito_fornecedor');
const wms = require('../estoque/wms_nota');
const contaCorrenteVendedor = require('../vendas/conta_corrente_vendedor/faturamento');
const precos = require('../precos');
const pedidoNaNota = require('../compra/pedido_na_nota');
const documentoRecebido = require('../compra/documento_recebido/vinculo');
const travaFiscal = require('../contabil/fechamento_fiscal/trava_documentos');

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
 * custo, SPED, GNRE transmitida, etiquetas, pedidos integrados...) bloqueia a nota, e se uma das
 * selecionadas estiver bloqueada nenhuma é excluída. Nota lançada antes de um balanço encerrado exige
 * também a permissão 033.43.
 * Desde a etapa 2 do faturamento de saída (nota de saída manual, decisão 17 de 05/12/2026): também saem as notas
 * referenciadas por ela (fatur_refer), os dados de exportação, a composição de outras despesas (desp_fatur), DI e
 * adições, o rastro dos lotes (mvto_produtos_rastreabilidade) e o rateio dos títulos (ct_rateio); a nota de origem da
 * devolução volta a não devolvida quando não sobra outra devolução válida dela; o crédito do cliente gerado pela nota
 * sai pelo serviço do crédito (409 se já foi usado numa baixa) e o do fornecedor recebe o estorno com o histórico do
 * desktop. Nota referenciada ou devolvida por outra nota não é excluída.
 * Ordem de faturamento (decisão 13 de 20/12/2026, docs/ordem_faturamento/02_faturar_estornar.md): a nota gerada por uma
 * ordem sai da ordem (fatur_ordem e cad_orca.FATUR_ORDEM) e a ordem que fica sem notas volta para "em aberto"; o título
 * da parcela do contrato que já existia antes da nota (gerado na aprovação do contrato, HISTORICO "Contrato..: N", ou
 * da condição de parcelamento do desktop, TIPO_CONDICAO_PARCELA_ID) não é apagado: só perde a ligação com a nota, como o
 * desktop (DADOS.pas l. 17325-17342). Se ele já foi recebido, a nota não é excluída (estorne a baixa antes).
 * WMS (20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md): com ATIVAR_RECURSOS_WMS = 'S', o endereçamento
 * da nota no armazém (amz_historico) é desfeito na mesma transação, como o desktop ao excluir a nota (ConsNF.pas
 * l. 5081-5160) e ao estornar a ordem (OrdensFatur.pas l. 331-360) — services/estoque/wms_nota.js.
 * Custos (22/12/2026, docs/nota_entrada/01_levantamento.md): a nota de entrada que atualizou o custo dos produtos volta o
 * custo de antes, se ele não mudou depois dela (services/precos/nota_entrada.js); se mudou, a nota não é excluída.
 * GNRE (24/12/2026, docs/gnre/01_levantamento.md): a guia não transmitida sai com a nota e a conta a pagar em aberto dela.
 * Conta corrente do vendedor (24/12/2026, docs/conta_corrente_vendedor): a nota recebe os lançamentos contrários antes de
 * sair, como o desktop; o par fica no extrato, sem a nota.
 * Documentos recebidos (22/12/2026, docs/nota_entrada/04_documentos_recebidos.md): a nota de frete (CT-e de terceiros em
 * transação de entrada) sai com as linhas de mvto_cte, e o documento recebido volta a ficar sem lançamento.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

// Situações da NF-e que ainda podem ser excluídas: não transmitida e rejeitada
const SITUACOES_EXCLUIVEIS = ['N', 'R', ''];
const SITUACOES = { T: 'transmitida (aguardando a Receita)', P: 'pendente na Receita', A: 'autorizada', D: 'denegada', C: 'cancelada' };

// Guia GNRE já enviada ao portal (com o XML de envio ou o recibo): impede; a que só gerou a conta a pagar sai com a nota
const GNRE_TRANSMITIDA = "(IFNULL(XML_ENVIO, '') <> '' OR IFNULL(RECIBO_RETORNO, '') <> '')";

/* Vínculos da nota que impedem a exclusão: [banco, tabela, coluna, descrição, condição extra] */
const VINCULOS_NOTA = [
    ['principal', 'mvto_saldos', 'CHAVE_MVTO', 'movimento de saldo dos produtos'],
    ['principal', 'margem_mvto_prod', 'CHAVE_MVTO', 'margem dos produtos'],
    ['principal', 'mvto_custo_inventario', 'CHAVE_MVTO', 'custo do inventário'],
    ['principal', 'mvto_produtos_espelho', 'CHAVE_MVTO', 'espelho da nota'],
    ['principal', 'mvto_servicos_espelho', 'CHAVE_MVTO', 'espelho da nota'],
    ['principal', 'mvto_tributos_espelho', 'CHAVE_MVTO', 'espelho da nota'],
    ['principal', 'mvto_produtos_dados_veiculo', 'NOTA_FISCAL_ID', 'dados de veículo dos produtos'],
    ['principal', 'comis_pgto', 'COD_NF', 'comissões pagas', "(IFNULL(comis_paga, 0) > 0 OR DATA_PGTO >= '1900-01-01')"],
    ['principal', 'fatur_refer', 'REFERENCIADO', 'referenciada por outra nota'],
    ['principal', 'cad_nf', 'NF_DEVOLVIDA', 'devolução lançada para esta nota', "CANCELADA <> 'S'"],
    ['principal', 'contabil_lote_mvto', 'CHAVE_MVTO', 'contabilização', "TIPO_LANCAMENTO NOT IN ('R', 'P')"], // R e P: a chave é o título, não a nota
    // Só o CT-e emitido pela empresa: na nota de frete (entrada) as linhas são apagadas com a nota
    ['principal', 'mvto_cte', 'CHAVE_MVTO', 'conhecimento de transporte (CT-e)', { saida: true }],
    ['principal', 'cad_mdfe_xml', 'chave_mvto', 'MDF-e'],
    ['principal', 'gnre', 'NOTA_FISCAL_ID', 'guia GNRE transmitida', GNRE_TRANSMITIDA],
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
    ['principal', 'comp_nf', 'CHAVE_MVTO'], // composição dos produtos da nota (só registro, sem estoque)
    ['principal', 'comis_nf', 'COD_NF'],
    ['principal', 'comis_ger', 'COD_NF'],
    ['principal', 'comis_pgto', 'COD_NF', "IFNULL(comis_paga, 0) = 0 AND (DATA_PGTO IS NULL OR DATA_PGTO < '1900-01-01')"],
    ['principal', 'rejeicao_nf', 'CHAVE_MVTO'],
    ['principal', 'nota_fiscal_comunicacoes', 'NOTA_FISCAL_ID'],
    ['principal', 'cad_nf_fotos', 'NF_ID'],
    ['principal', 'whatsapp_aprovacao_pagamento', 'NF_ID'],
    ['principal', 'mvto_produtos_rastreabilidade', 'NOTA_FISCAL_ID'],
    ['principal', 'fatur_refer', 'REFERENCIADOR'],
    ['principal', 'dados_exportacao', 'FATUR'],
    ['principal', 'desp_fatur', 'FATUR'],
    ['principal', 'adic_fatur', 'FATUR'],
    ['principal', 'di_fatur', 'FATUR'],
    ['principal', 'gnre', 'NOTA_FISCAL_ID'], // antes dos títulos: a guia aponta para a conta a pagar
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

const ehEntrada = (nota) => String(nota.ent_sai || '').trim().toUpperCase() === 'E';
const nomeTabela = (banco, tabela) => `${P()}_${banco}.${tabela}`;
const TABELA_HISTORICO_CUSTO = () => nomeTabela('principal', 'historico_custo_produto').toLowerCase(); // precos-somente-leitura: só confere se a tabela existe

async function lerNotas(ids) {
    return consultar(`
        SELECT n.CODIGO AS codigo, n.NUMERO_NF AS numero_nf, n.FILIAL AS filial, n.SERIE AS serie,
               TRIM(n.SITUACAO_NFE) AS situacao_nfe, n.CLI_FOR AS cli_for, n.CODIGO_CLI_FOR AS codigo_cli_for,
               DATE_FORMAT(n.DATA_SAIDA_ENTRADA, '%Y-%m-%d') AS dt_saida_entrada, n.TOTAL_NF AS total_nf,
               IFNULL(n.NF_DEVOLVIDA, 0) AS nf_devolvida, (SELECT TRIM(s.NOME) FROM ${P()}_principal.series s WHERE s.CODIGO = n.SERIE) AS serie_nome,
               (SELECT t.ENT_SAI FROM ${P()}_principal.transacoes t WHERE t.CODIGO = n.TRANSACAO ORDER BY (t.FILIAL = n.FILIAL) DESC LIMIT 1) AS ent_sai
          FROM ${P()}_principal.cad_nf n
         WHERE n.CODIGO IN (:ids)
    `, { ids });
}

/*
 * Título que fica quando a nota sai (só desliga CHAVE_MVTO): o da parcela do contrato gerado antes da nota. Condição SQL
 * sobre ct_receb (apelido opcional), com a coluna da condição de parcelamento do desktop quando o banco tem.
 */
const colunasCtReceb = bancoEmpresa.porEmpresa(() => ({ lista: null }));
async function condicaoTituloPreservado(apelido = '') {
    const cache = colunasCtReceb();
    if (!cache.lista) {
        const l = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'ct_receb'`,
            { banco: `${P()}_financeiro` }).catch(() => []);
        cache.lista = new Set(l.map((x) => String(x.c).toUpperCase()));
    }
    const a = apelido ? `${apelido}.` : '';
    const condicoes = [`(IFNULL(${a}PARCELA_ID, 0) > 0 AND CONVERT(CONVERT(${a}HISTORICO USING latin1) USING utf8) LIKE 'Contrato..:%')`];
    if (cache.lista.has('TIPO_CONDICAO_PARCELA_ID')) condicoes.push(`IFNULL(${a}TIPO_CONDICAO_PARCELA_ID, 0) > 0`);
    const recebimento = await condicaoTituloRecebimento(apelido);
    if (recebimento !== '0') condicoes.push(recebimento);
    return `(${condicoes.join(' OR ')})`;
}

/*
 * Título recebido que uma ordem de faturamento de recebimentos ligou à nota (docs/ordem_faturamento/03_recebimentos_cancelar.md):
 * a parcela do título está numa ordem de recebimentos. Ele existia antes da nota e já foi baixado: ao excluir, estornar ou
 * cancelar a nota, só perde a ligação (CHAVE_MVTO = 0), como os títulos da condição de parcelamento no CancelarFatur do
 * desktop (FuncoesVendas.pas l. 12260-12275), e a baixa não impede.
 * Vale também para a nota gerada direto do título (Recebimentos > Gerar faturamento, services/vendas/faturar_recebimento.js),
 * que não tem ordem: os vínculos dela com o pedido (itens_ped_fatur) não têm quantidade nenhuma.
 */
async function condicaoTituloRecebimento(apelido = '') {
    const tabelas = await existentes();
    const a = apelido ? `${apelido}.` : `${P()}_financeiro.ct_receb.`;
    const semOrdem = estornoPedido.condicaoNotaDoTitulo(a);
    if (!tabelas.has(nomeTabela('principal', 'ordens_fatur').toLowerCase())) return `(IFNULL(${a}PARCELA_ID, 0) > 0 AND ${semOrdem})`;
    return `(IFNULL(${a}PARCELA_ID, 0) > 0 AND (${semOrdem} OR ${a}PARCELA_ID IN (SELECT po_rec.CODIGO FROM ${P()}_principal.par_orca po_rec
        JOIN ${P()}_principal.ordens_fatur of_rec ON of_rec.CODIGO = po_rec.ORDEM_FATUR WHERE of_rec.ORDEM_FATURAMENTO_RECEBIMENTO = 'S')))`;
}

async function titulosDaNota(codigo) {
    const pagar = await consultar(`
        SELECT CODIGO AS codigo, DOCUMENTO AS documento, VALOR AS valor, VALOR_PAGO AS valor_pago,
               IF(DATA_PGTO > '1900-01-01', 1, 0) AS pago, 'P' AS tipo
          FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo`, { codigo });
    const receber = await consultar(`
        SELECT CODIGO AS codigo, DOCUMENTO AS documento, VALOR AS valor, VALOR_PAGO AS valor_pago,
               IF(DATA_PGTO > '1900-01-01', 1, 0) AS pago, 'R' AS tipo, IF(${await condicaoTituloPreservado()}, 1, 0) AS preservar,
               IF(${await condicaoTituloRecebimento()}, 1, 0) AS recebimento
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
    motivos.push(...(await travaFiscal.motivosNotas(nota.codigo)).values());

    const vistos = new Set();
    for (const [banco, tabela, coluna, descricao, condicao] of VINCULOS_NOTA) {
        if (condicao && condicao.saida && ehEntrada(nota)) continue;
        const extra = typeof condicao === 'string' ? condicao : '';
        if (vistos.has(descricao) || !tabelas.has(nomeTabela(banco, tabela).toLowerCase())) continue;
        const [linha] = await consultar(
            `SELECT 1 AS achou FROM ${nomeTabela(banco, tabela)} WHERE ${coluna} = :codigo ${extra ? `AND ${extra}` : ''} LIMIT 1`,
            { codigo: nota.codigo }
        );
        if (linha) { motivos.push(descricao); vistos.add(descricao); }
    }

    // Custo dos produtos atualizado pela nota: só sai se der para voltar ao custo de antes
    if (tabelas.has(TABELA_HISTORICO_CUSTO())) {
        const custo = await precos.notaEntrada.motivoParaNaoDesfazer(nota.codigo);
        if (custo) motivos.push(custo);
    }

    // Crédito do cliente gerado pela nota: sai com ela, salvo se já foi usado numa baixa
    if (tabelas.has(nomeTabela('financeiro', 'cred_clie').toLowerCase())) {
        const creditos = await creditosDaNota(nota.codigo);
        if (creditos.length) {
            const mapa = await credito.usos(null, creditos);
            const usados = creditos.filter((c) => (mapa.get(c) || { baixas: [] }).baixas.length);
            if (usados.length) motivos.push(`crédito do cliente gerado pela nota já usado numa baixa (lançamento ${usados.join(', ')})`);
        }
    }

    const pago = (t) => Number(t.pago) || Number(t.valor_pago) > 0;
    const pagos = titulos.filter((t) => pago(t) && !Number(t.preservar));
    if (pagos.length) motivos.push(`título(s) já pago(s): ${pagos.map((t) => t.documento || t.codigo).join(', ')}`);
    // Título da parcela do contrato já recebido: ficaria sem a nota que o originou (decisão 13: a exclusão continua barrada)
    // (o título recebido ligado por uma ordem de recebimentos fica com a baixa: não impede)
    const contratoPagos = titulos.filter((t) => pago(t) && Number(t.preservar) && !Number(t.recebimento));
    if (contratoPagos.length) {
        motivos.push(`título da parcela do contrato já recebido: ${contratoPagos.map((t) => t.documento || t.codigo).join(', ')} (estorne a baixa do título antes de excluir a nota)`);
    }
    const responsavel = await estornoPedido.titulosResponsavelBaixados(nota.codigo).catch(() => []);
    if (responsavel.length) motivos.push(`título(s) do responsável financeiro já pago(s): ${responsavel.map((t) => t.DOCUMENTO || t.CODIGO).join(', ')}`);

    for (const [banco, tabela, coluna, descricao, tipo, colunaTipo] of VINCULOS_TITULO) {
        if (!tabelas.has(nomeTabela(banco, tabela).toLowerCase())) continue;
        // O título do contrato que fica (só perde a ligação com a nota) não é conferido: boleto, anexos e envios continuam com ele
        const alvo = titulos.filter((t) => (!tipo || t.tipo === tipo) && !Number(t.preservar));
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

/** Lançamentos de crédito do cliente gerados pela nota (cred_clie.NOTA_ID; só leitura). */
async function creditosDaNota(codigo, transaction) {
    const linhas = await consultar(`SELECT CODIGO FROM ${P()}_financeiro.cred_clie WHERE NOTA_ID = :codigo`, { codigo }, transaction); // baixas-somente-leitura
    return linhas.map((l) => Number(l.CODIGO));
}

const documentoNota = (nota) => `${String(nota.serie_nome || nota.serie || '').trim()}-${String(Number(nota.numero_nf) || 0).padStart(9, '0')}`;

/**
 * Crédito/débito do fornecedor lançado pela nota (o desktop e a nota de saída manual gravam o histórico
 * "Crédito|Débito referente ao Faturamento SÉRIE-NÚMERO; Fornecedor: ..."; cred_forn não guarda a nota): estorno com o
 * histórico da exclusão do desktop (FuncoesVendas.pas l. 12063), uma vez só.
 */
async function estornarCreditoFornecedor(nota, transaction) {
    if (String(nota.cli_for || '').toUpperCase() !== 'F' || !(Number(nota.codigo_cli_for) > 0)) return;
    const doc = documentoNota(nota);
    const hist = 'CONVERT(CONVERT(HISTORICO USING latin1) USING utf8)';
    const linhas = await consultar(`SELECT CREDITO_DEBITO AS tipo, VALOR AS valor, ${hist} AS historico FROM ${P()}_financeiro.cred_forn
        WHERE FORNECEDOR = :fornecedor AND (${hist} LIKE :credito OR ${hist} LIKE :debito OR ${hist} LIKE :estorno)`, {
        fornecedor: Number(nota.codigo_cli_for), credito: `Crédito referente ao Faturamento ${doc};%`, debito: `Débito referente ao Faturamento ${doc};%`,
        estorno: `Estorno do % referente a exclusão do Fatur.: ${doc}`,
    }, transaction); // baixas-somente-leitura
    if (linhas.some((l) => String(l.historico || '').startsWith('Estorno'))) return;
    for (const l of linhas) {
        const credito = String(l.tipo).toUpperCase() === 'C';
        await creditoFornecedor.lancar(transaction, {
            fornecedor: Number(nota.codigo_cli_for), valor: Number(l.valor), tipo: credito ? 'D' : 'C',
            historico: `Estorno do ${credito ? 'crédito' : 'débito'} referente a exclusão do Fatur.: ${doc}`,
        });
    }
}

/**
 * Tira a nota da ordem de faturamento que a gerou: apaga fatur_ordem, zera cad_orca.FATUR_ORDEM e devolve para "em
 * aberto" a ordem faturada que ficou sem notas (decisão 13). Devolve as ordens afetadas.
 */
async function desligarDaOrdem(nota, transaction) {
    const ordens = (await consultar(`SELECT DISTINCT ORDEM FROM ${P()}_principal.fatur_ordem WHERE FATUR = :nota`, { nota }, transaction))
        .map((l) => Number(l.ORDEM)).filter(Boolean);
    await db_principal.query(`DELETE FROM ${P()}_principal.fatur_ordem WHERE FATUR = :nota`, { replacements: { nota }, transaction });
    await db_principal.query(`UPDATE ${P()}_principal.cad_orca SET FATUR_ORDEM = 0 WHERE FATUR_ORDEM = :nota`, { replacements: { nota }, transaction });
    for (const ordem of ordens) {
        await db_principal.query(`UPDATE ${P()}_principal.ordens_fatur SET SITUACAO = 'A' WHERE CODIGO = :ordem AND SITUACAO = 'F'
            AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.fatur_ordem fo WHERE fo.ORDEM = :ordem)`, { replacements: { ordem }, transaction });
    }
    return ordens;
}

/** Nota de origem da devolução volta a não devolvida quando não sobra outra devolução válida dela (decisão 11). */
async function desmarcarDevolvida(nota, transaction) {
    const origem = Number(nota.nf_devolvida) || 0;
    if (!origem) return;
    const [outra] = await consultar(`SELECT CODIGO FROM ${P()}_principal.cad_nf WHERE NF_DEVOLVIDA = :origem AND CODIGO <> :codigo AND CANCELADA <> 'S' LIMIT 1`,
        { origem, codigo: nota.codigo }, transaction);
    if (!outra) {
        await db_principal.query(`UPDATE ${P()}_principal.cad_nf SET DEVOLVIDA = 'N' WHERE CODIGO = :origem`, { replacements: { origem }, transaction });
    }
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

/** Guias GNRE da nota (para a auditoria do que sai com ela). */
async function guiasGnre(codigo) {
    if (!(await existentes()).has(nomeTabela('principal', 'gnre').toLowerCase())) return [];
    return consultar(`SELECT ID AS id, TIPO_IMPOSTO AS imposto, CONTA_PAGAR_ID AS conta FROM ${P()}_principal.gnre WHERE NOTA_FISCAL_ID = :codigo`, { codigo });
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
        nota.guiasGnre = await guiasGnre(nota.codigo);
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
    const armazem = { linhas: 0, logs: [], avisos: [] };

    await db_principal.transaction(async (transaction) => {
        await travaFiscal.exigirNotas(codigos, 'excluir a nota', undefined, transaction);
        // Custos: da nota mais nova para a mais antiga, para cada uma voltar ao custo que encontrou
        if (tabelas.has(TABELA_HISTORICO_CUSTO())) {
            for (const nota of [...notas].sort((a, b) => Number(b.codigo) - Number(a.codigo))) {
                nota.custos = await precos.notaEntrada.desfazer(nota.codigo, { transaction, usuario: Number(req && req.userId) || 0 });
            }
        }
        for (const nota of notas) {
            await devolverEstoque(nota.codigo, transaction, req);
            // WMS: endereçamento da nota no armazém desfeito (só com o recurso ligado e histórico da nota)
            const w = await wms.desfazerDaNota(nota.codigo, { transaction, entSaiNota: String(nota.ent_sai || 'S').trim() || 'S' });
            armazem.linhas += w.linhas;
            armazem.logs.push(...w.logs);
            armazem.avisos.push(...w.avisos);
            // Locação por série (produtos_locados): apaga as locações da nota e reabre as devoluções que ela registrou,
            // como o ExcluirFatur do desktop (services/estoque/locacao_serie.js)
            if (tabelas.has(nomeTabela('principal', 'produtos_locados').toLowerCase())) {
                await locacaoSerie.desfazerNota(nota.codigo, { transaction });
            }
            nota.contaCorrente = await contaCorrenteVendedor.estornar(transaction, { nota: Number(nota.codigo), usuario: Number(req && req.userId) || 0 });
            // Pedido faturado nesta nota: volta as quantidades, os lotes, as parcelas e a situação (antes de apagar os vínculos)
            await estornoPedido.devolverPedidos(nota.codigo, transaction);
            // Pedido de compra recebido nesta nota: volta o saldo, a conferência, os lotes e a situação
            nota.pedidosCompra = await pedidoNaNota.devolver(nota.codigo, transaction);
            // Nota gerada por ordem de faturamento: sai da ordem, e a ordem sem notas volta para "em aberto"
            if (tabelas.has(nomeTabela('principal', 'fatur_ordem').toLowerCase())) await desligarDaOrdem(nota.codigo, transaction);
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
            // XML do fornecedor, linhas do CT-e de frete e o documento recebido que a nota lançou
            if (ehEntrada(nota)) {
                for (const [tabela, coluna] of [['xml_fatur', 'FATUR'], ['mvto_cte', 'CHAVE_MVTO']]) {
                    if (!tabelas.has(nomeTabela('principal', tabela).toLowerCase())) continue;
                    await db_principal.query(`DELETE FROM ${nomeTabela('principal', tabela)} WHERE ${coluna} = :codigo`, { replacements: { codigo: nota.codigo }, transaction });
                }
                await documentoRecebido.soltar(nota.codigo, transaction);
            }
            // Crédito do cliente gerado pela nota (409 se usado numa baixa) e estorno do crédito do fornecedor
            if (tabelas.has(nomeTabela('financeiro', 'cred_clie').toLowerCase())) {
                await credito.excluirDaNota(transaction, { nota: nota.codigo, codigos: await creditosDaNota(nota.codigo, transaction) });
            }
            if (tabelas.has(nomeTabela('financeiro', 'cred_forn').toLowerCase())) await estornarCreditoFornecedor(nota, transaction);
            // Título da parcela do contrato gerado antes da nota: fica, só sem a ligação com ela (antes do rateio e dos títulos)
            await db_principal.query(`UPDATE ${P()}_financeiro.ct_receb SET CHAVE_MVTO = 0 WHERE CHAVE_MVTO = :codigo AND ${await condicaoTituloPreservado()}`,
                { replacements: { codigo: nota.codigo }, transaction });
            // Rateio dos títulos da nota (ct_rateio), antes dos títulos
            if (tabelas.has(nomeTabela('financeiro', 'ct_rateio').toLowerCase())) {
                await db_principal.query(`DELETE FROM ${P()}_financeiro.ct_rateio WHERE PAGAR_ID IN (SELECT CODIGO FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo)
                    OR RECEBER_ID IN (SELECT CODIGO FROM ${P()}_financeiro.ct_receb WHERE CHAVE_MVTO = :codigo)`, { replacements: { codigo: nota.codigo }, transaction });
            }
            // Títulos em aberto gerados pela nota (os pagos ou com baixa já bloquearam a exclusão)
            await db_principal.query(`DELETE FROM ${P()}_financeiro.ct_pagar WHERE CHAVE_MVTO = :codigo`, { replacements: { codigo: nota.codigo }, transaction });
            await db_principal.query(`DELETE FROM ${P()}_financeiro.ct_receb WHERE CHAVE_MVTO = :codigo`, { replacements: { codigo: nota.codigo }, transaction });
            await db_principal.query(`DELETE FROM ${P()}_principal.cad_nf WHERE CODIGO = :codigo`, { replacements: { codigo: nota.codigo }, transaction });
            await desmarcarDevolvida(nota, transaction);
        }
    });

    fotos.forEach((caminho) => fs.unlink(caminho, () => {}));
    await wms.registrarLogs(req, armazem.logs);
    return { armazem };
}

/**
 * Auditoria da exclusão (log de alteração e log do desktop): a nota excluída e cada título dela — excluído, ou só
 * desligado quando é o título da parcela do contrato gerado antes da nota. Usada pelo DELETE /faturamentos e pelo
 * estorno da ordem de faturamento. `logNf` = rótulos do cad_nf do controller; `descricaoNota(nota)` = texto da nota.
 */
const LOG_NF_EXCLUSAO = {
    tabela: 'cad_nf', entidade: 'Faturamento',
    rotulos: {
        filial: 'Empresa', serie: 'Série', numero_nf: 'Número', cli_for: 'Cliente/fornecedor', codigo_cli_for: 'Código do cliente/fornecedor',
        dt_saida_entrada: 'Data de entrada/saída', total_nf: 'Total da nota', parcelas: 'Parcelas',
    },
};
const descricaoNotaExcluida = (n) => `nº ${n.numero_nf} (empresa ${n.filial}, série ${n.serie})`;

async function auditar(req, notas, { logNf = LOG_NF_EXCLUSAO, descricaoNota = descricaoNotaExcluida } = {}) {
    const auditoria = require('../../utils/auditoria');
    for (const nota of notas) {
        await auditoria.registrar(req, {
            ...logNf, registroId: nota.codigo, acao: 'E',
            antes: {
                filial: nota.filial, serie: nota.serie, numero_nf: nota.numero_nf, cli_for: nota.cli_for, codigo_cli_for: nota.codigo_cli_for,
                dt_saida_entrada: nota.dt_saida_entrada, total_nf: nota.total_nf,
                parcelas: nota.titulos.length ? `${nota.titulos.length} título(s): ${nota.titulos.map((t) => t.documento || t.codigo).join(', ')}` : '',
            },
            descricao: descricaoNota(nota),
        });
        await contaCorrenteVendedor.registrarLogs(req, nota.contaCorrente, 'exclusão do faturamento');
        // Custos dos produtos que voltaram ao valor de antes da nota
        for (const p of nota.custos || []) {
            await auditoria.registrar(req, {
                tabela: 'cad_prod', entidade: 'Produto', registroId: p.produto, acao: 'A', rotulos: precos.notaEntrada.ROTULOS,
                antes: p.antes, depois: p.depois, descricao: `${p.descricao || ''} - custos de antes do faturamento ${descricaoNota(nota)} excluído`,
            });
        }
        // Pedidos de compra que voltaram a ter saldo
        for (const registro of pedidoNaNota.auditorias(nota.pedidosCompra, `devolvido pela exclusão da nota de entrada ${descricaoNota(nota)}`)) await auditoria.registrar(req, registro);
        for (const guia of nota.guiasGnre || []) {
            await auditoria.registrar(req, {
                tabela: 'gnre', entidade: 'Guia GNRE', registroId: guia.id, acao: 'E', rotulos: { imposto: 'Imposto', conta: 'Conta a pagar' },
                antes: { imposto: guia.imposto, conta: guia.conta }, descricao: `excluída com o faturamento ${descricaoNota(nota)}`,
            });
        }
        for (const titulo of nota.titulos) {
            const preservado = Number(titulo.preservar);
            await auditoria.registrar(req, {
                tabela: titulo.tipo === 'P' ? 'ct_pagar' : 'ct_receb', entidade: titulo.tipo === 'P' ? 'Conta a pagar' : 'Conta a receber',
                registroId: titulo.codigo, acao: preservado ? 'A' : 'E',
                rotulos: { documento: 'Documento', valor: 'Valor', nota: 'Faturamento' },
                antes: preservado ? { nota: descricaoNota(nota) } : { documento: titulo.documento, valor: titulo.valor },
                depois: preservado ? { nota: '' } : undefined,
                descricao: preservado ? `doc. ${titulo.documento} - desligado do faturamento ${descricaoNota(nota)} excluído` : `doc. ${titulo.documento} - excluído com o faturamento ${descricaoNota(nota)}`,
            });
        }
    }
}

module.exports = { analisar, excluir, auditar, descricaoNotaExcluida, desmarcarDevolvida, estornarCreditoFornecedor, desligarDaOrdem, condicaoTituloPreservado, condicaoTituloRecebimento, titulosDaNota, motivosDaNota,
    // Usados pelo cancelamento do faturamento (services/financeiro/faturamento_cancelamento.js)
    existentes, nomeTabela, lerNotas, creditosDaNota, balancoPosterior, documentoNota, VINCULOS_TITULO, SITUACOES, GNRE_TRANSMITIDA, guiasGnre };
