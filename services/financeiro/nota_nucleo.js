const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('../estoque/movimento');
const unidadesEstoque = require('../estoque/unidades');
const rastreabilidade = require('./rastreabilidade_nfe');
const dadosVeiculo = require('./dados_veiculo_nfe');
const locacaoSerie = require('../estoque/locacao_serie');

/*
 * Núcleo comum da gravação de uma nota (cad_nf + mvto_produtos), usado pela nota de entrada (faturamento_entrada.js,
 * POST /faturamentos), pelo faturamento do pedido de venda (services/vendas/faturar_pedido, POST
 * /pedidos_venda/:id/faturar) e pela nota de saída manual (services/vendas/nota_saida, POST /faturamentos/saida), para as duas gravarem os itens, o estoque, os lotes/séries, o rastro da NF-e e a locação
 * por série do mesmo jeito (etapa 1 do faturamento de saída, decisão 2, 05/12/2026).
 *
 *   gravarItem(...)          um item da nota pela rotina única de estoque (services/estoque/movimento.js)
 *   numeroDaSerie(...)       número da nota pela série (NUM_AUTO do desktop) com a série travada
 *   hojeLocal, numero, inteiro, dataIso, arred   utilitários
 */

const P = () => bancoEmpresa.prefixo();
const pad2 = (n) => String(n).padStart(2, '0');

function hojeLocal() {
    const d = new Date();
    return {
        data: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
        hora: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`,
        competencia: `${pad2(d.getMonth() + 1)}/${d.getFullYear()}`,
    };
}

const numero = (v) => {
    if (v === null || v === undefined || v === '') return NaN;
    return typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
};
const inteiro = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const dataIso = (v) => {
    const t = String(v || '').split('T')[0].substring(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(t) && !isNaN(Date.parse(t)) ? t : '';
};
const arred = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;

class ErroNumeracao extends Error {
    constructor(mensagem, status = 422) {
        super(mensagem);
        this.status = status;
    }
}

/**
 * Número da nota pela série, como o FaturDireto/Faturar do desktop (_Shared/FaturDireto.pas l. 1812-1845, VENDAS/
 * FuncoesVendas.pas getProximoNumeroNotaFiscal l. 19873 e l. 6659). Pura.
 *   NUM_AUTO 0: o próximo (ULT_NF + 1), sem escolha;
 *   NUM_AUTO 1: o código do pedido (sem pedido, o próximo);
 *   NUM_AUTO 2: o próximo sugerido, pode ser trocado;
 *   NUM_AUTO 3: digitado (obrigatório) e a série não guarda o último número.
 * @returns {{ numero: number, atualizarSerie: boolean, erro?: string }}
 */
function regraNumero({ numAuto, ultNf, pedido = 0, informado = 0 }) {
    const modo = String(numAuto ?? '0').trim() || '0';
    const proximo = (parseInt(ultNf, 10) || 0) + 1;
    const digitado = parseInt(informado, 10) || 0;
    if (modo === '3') {
        if (!(digitado > 0)) return { numero: 0, atualizarSerie: false, erro: 'Informe o número da nota: a série é de numeração digitada.' };
        return { numero: digitado, atualizarSerie: false };
    }
    if (modo === '2') return { numero: digitado > 0 ? digitado : proximo, atualizarSerie: true };
    if (modo === '1' && Number(pedido) > 0) return { numero: Number(pedido), atualizarSerie: true };
    return { numero: proximo, atualizarSerie: true };
}

/**
 * Número da nota com a série travada até o fim da transação (SELECT ... FOR UPDATE): aplica regraNumero, recusa número
 * já usado na série (409), salvo série com REPETIR = 'SIM', e grava o último número na série quando a regra manda.
 * Série de terceiros (ORIGEM = 'T', ex.: nota de entrada com o número do fornecedor): o número só é repetido quando já
 * existe na mesma série para o mesmo cliente/fornecedor (`cliFor` + `codigoCliFor`), como o desktop (NF.pas l. 30270-30345).
 * Usado pela nota de entrada, pelo faturar pedido e pela nota de saída manual (decisão 4 da etapa 2 do faturamento).
 * Lança ErroNumeracao (422 sem número digitado; 409 número repetido).
 */
async function numeroDaSerie({ serie, pedido = 0, informado = 0, cliFor = '', codigoCliFor = 0, forcarInformado = false }, { transaction }) {
    const [s] = await db_principal.query(`SELECT CODIGO, NOME, NUM_AUTO, ULT_NF, REPETIR, MODELO, ORIGEM FROM ${P()}_principal.series WHERE CODIGO = :serie FOR UPDATE`, {
        type: QueryTypes.SELECT, replacements: { serie }, transaction,
    });
    if (!s) throw new ErroNumeracao(`Série ${serie} não encontrada.`);
    // Nota emitida fora do SAX (ex.: a que o marketplace emitiu, no faturamento automático do Xkey Marketplace): o número
    // dela, qualquer que seja a numeração da série, sem mexer no último número da série
    const r = forcarInformado && (parseInt(informado, 10) || 0) > 0
        ? { numero: parseInt(informado, 10), atualizarSerie: false }
        : regraNumero({ numAuto: s.NUM_AUTO, ultNf: s.ULT_NF, pedido, informado });
    if (r.erro) throw new ErroNumeracao(r.erro);
    if (String(s.REPETIR || '').trim().toUpperCase() !== 'SIM') {
        const porDestinatario = String(s.ORIGEM || '').trim().toUpperCase() === 'T' && cliFor && Number(codigoCliFor) > 0;
        const [usada] = await db_principal.query(`SELECT CODIGO FROM ${P()}_principal.cad_nf WHERE SERIE = :serie AND NUMERO_NF = :numero
            ${porDestinatario ? 'AND CLI_FOR = :cliFor AND CODIGO_CLI_FOR = :codigoCliFor' : ''} LIMIT 1`, {
            type: QueryTypes.SELECT, replacements: { serie, numero: r.numero, cliFor, codigoCliFor: Number(codigoCliFor) || 0 }, transaction,
        });
        if (usada) {
            const de = porDestinatario ? ` para este ${cliFor === 'F' ? 'fornecedor' : 'cliente'}` : '';
            throw new ErroNumeracao(`Já existe um faturamento na série ${String(s.NOME || serie).trim()} com o número ${r.numero}${de}.`, 409);
        }
    }
    if (r.atualizarSerie && r.numero > (parseInt(s.ULT_NF, 10) || 0)) {
        await db_principal.query(`UPDATE ${P()}_principal.series SET ULT_NF = :numero WHERE CODIGO = :serie`, { replacements: { numero: r.numero, serie }, transaction });
    }
    return { numero: r.numero, serie: s };
}

/**
 * Número dado fora do SAX: a NFC-e emitida em contingência offline pela estação do SAX PDV (etapa 7b), que numera a
 * série exclusiva dela sem conexão. Trava a série, recusa número já usado (409; a nota já foi entregue ao consumidor com
 * esse número, então nunca troca) e leva o ULT_NF até ele, para a numeração normal continuar depois.
 */
async function numeroFixoDaSerie({ serie, numero }, { transaction }) {
    const [s] = await db_principal.query(`SELECT CODIGO, NOME, ULT_NF, MODELO FROM ${P()}_principal.series WHERE CODIGO = :serie FOR UPDATE`, {
        type: QueryTypes.SELECT, replacements: { serie }, transaction,
    });
    if (!s) throw new ErroNumeracao(`Série ${serie} não encontrada.`);
    if (!(Number(numero) > 0)) throw new ErroNumeracao('Informe o número da nota.');
    const [usada] = await db_principal.query(`SELECT CODIGO FROM ${P()}_principal.cad_nf WHERE SERIE = :serie AND NUMERO_NF = :numero LIMIT 1`, {
        type: QueryTypes.SELECT, replacements: { serie, numero: Number(numero) }, transaction,
    });
    if (usada) throw new ErroNumeracao(`Já existe um faturamento na série ${String(s.NOME || serie).trim()} com o número ${numero}.`, 409);
    await db_principal.query(`UPDATE ${P()}_principal.series SET ULT_NF = GREATEST(IFNULL(ULT_NF, 0), :numero) WHERE CODIGO = :serie`, { replacements: { numero: Number(numero), serie }, transaction });
    return { numero: Number(numero), serie: s };
}

async function gravarItem({ nf, item, indice, transacao, setor, hoje, transaction, req, filial, casasQtde = 7, indiceCusto = 1, fornecedor = 0, despesas = null }) {
    // ENT_SAI da transação; 'X' quando a transação não movimenta o tipo do produto (só grava o movimento).
    // O estoque segue só a transação, como o desktop: cad_prod.MOV_SALDO vale só para o saldo do cliente (MOV_SALDO do movimento).
    let entSai = transacao.ent_sai;
    const tipoProduto = item.produto ? item.produto.tipo : null;
    const movEstoque = String(transacao.mov_estoque || '').split('');
    if (tipoProduto !== null && tipoProduto !== undefined && movEstoque[tipoProduto] === 'N') entSai = 'X';
    let movSaldo = 'N';
    if (item.produto && transacao.mov_saldo !== 'N' && item.produto.mov_saldo === 'S') movSaldo = 'S';

    const unid = item.unid || { item: 0, fatorQtde: 1, fatorVal: 1, sigla: item.unidade || 'UN' };
    // Custo médio e último custo do produto antes da nota, por unidade base (NF.pas: RoundDec(custo × fator / fator, 6))
    // Custo informado na nota (saída manual, com a permissão 031.15): o do item na unidade dele, gravado na unidade base
    const custo = Number.isFinite(item.custoInformado) && item.custoInformado >= 0
        ? { custoMedio: item.custoInformado / (unid.fatorQtde || 1), ultCusto: item.custoInformado / (unid.fatorQtde || 1) }
        : unidadesEstoque.custoDoMovimento(item.produto || {}, { indice: indiceCusto });
    const mov = await estoque.movimentar({
        chave: nf.codigo, item: indice + 1, tipo: 'F', entSai, produto: item.produtoId, setor,
        quantidade: item.quantidade, fatorQtde: unid.fatorQtde, fatorVal: unid.fatorVal, unidade: unid.sigla, itemUnid: unid.item,
        casasQtde, custoMedio: custo.custoMedio, ultCusto: custo.ultCusto,
        // Como o desktop: valor unitário e quantidade do movimento na unidade base (÷ e × fator)
        valor: item.unitario / (unid.fatorQtde || 1), movSaldo, dia: hoje.data, hora: hoje.hora,
        colunas: {
            CFOP: item.cfop, VALOR_DESCONTO: arred(item.desconto, 2), TOTAL: item.total,
            // Parte do item em outras despesas, despesa aduaneira e IOF (rateio pelo líquido, como o desktop)
            ...(despesas ? { OUTRAS_DESP: despesas.outras.toFixed(2), DESP_ADUAN: despesas.aduaneira.toFixed(2), IOF: despesas.iof.toFixed(2) } : {}),
            // CST em branco: a coluna do banco tem padrão '090' e, com REGRA_ICMS = 0, o cálculo (itemDigitado) tomaria o
            // item por digitado e não aplicaria a regra fiscal (item saía com CST 090 e sem CFOP). Só o digitado leva CST.
            CST: '',
            // Impostos digitados (REGRA_ICMS = 0 + CST): o cálculo usa estas colunas em vez das regras
            ...(item.tributosDigitados || {}),
        },
        // Colunas do item que nem todo banco tem (nota de saída e faturar pedido): gravadas no INSERT, só se existirem
        ...(item.colunasSeExistirem ? { colunasSeExistirem: item.colunasSeExistirem } : {}),
        documento: { tipo: 'NOTA', chave: nf.codigo, item: indice + 1 },
        // Lotes/séries (validados e gravados pela rotina); o fornecedor da nota vai para o lote novo
        ...(Array.isArray(item.lotes) ? { lotes: item.lotes } : {}),
        fornecedor: fornecedor || 0,
    }, { transaction, req, filial });

    // Rastro da NF-e (mvto_produtos_rastreabilidade): o digitado no item (item.rastro) ou, sem ele, o dos lotes do item de
    // saída, com INFORMAR_RASTREABILIDADE_VENDAS = 'S'
    const rastro = await rastreabilidade.gravarDoItem({
        nota: nf.codigo, item: indice + 1, entSai, quantidade: item.quantidade, lotes: mov.lotes, digitado: item.rastro || null,
        rotulo: `Item ${item.numero || indice + 1} (produto ${item.produtoId})`,
    }, { transaction });

    // Dados do veículo do item (mvto_produtos_dados_veiculo, grupo veicProd da NF-e), quando digitados
    await dadosVeiculo.gravarDoItem({ nota: nf.codigo, item: indice + 1, linha: item.veiculo || null }, { transaction });

    // Locação por série (produtos_locados), com "Controla locação por número de série" na transação: a saída registra a
    // locação e a entrada a devolução dos lotes/séries do item, como o NF.pas do desktop (services/estoque/locacao_serie.js)
    const locacao = await locacaoSerie.registrarItem({
        nota: nf.codigo, entSai, transacao, lotes: mov.lotes, data: nf.dt_saida_entrada,
        rotulo: `Item ${item.numero || indice + 1} (produto ${item.produtoId})`,
    }, { transaction });

    // mvto_tributos: gravado depois de todos os itens por tributacaoNota.gravarTributos (em gravar)
    return { lotes: mov.lotes || [], avisos: [...(mov.avisos || []), ...(rastro.aviso ? [rastro.aviso] : []), ...locacao.avisos] };
}

module.exports = { numeroFixoDaSerie, hojeLocal, numero, inteiro, dataIso, arred, gravarItem, regraNumero, numeroDaSerie, ErroNumeracao };
