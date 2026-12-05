const { QueryTypes, Op } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Faturamento = require('../../models/financeiro/faturamentos');
const Serie = require('../../models/geral/series');
const Transacoes = require('../../models/geral/transacoes');
const Empresa = require('../../models/parametro/empresa');
const Fornecedor = require('../../models/compra/fornecedor');
const Cliente = require('../../models/geral/cliente');
const Colaborador = require('../../models/vendas/colaborador');
const Produto = require('../../models/compra/produto');
const estoque = require('../estoque/movimento');
const unidadesEstoque = require('../estoque/unidades');
const lotesEstoque = require('../estoque/lotes');
const precos = require('../precos');
const rastreabilidade = require('./rastreabilidade_nfe');
const locacaoSerie = require('../estoque/locacao_serie');
const tributacaoNota = require('../fiscal/tributacao/nota');
const { ErroCalculo } = require('../fiscal/tributacao/contexto');
const VendNf = require('../../models/financeiro/vend_nf');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const tetoGastos = require('./teto_gastos');
const composicaoDespesa = require('../vendas/composicao_despesa');

/*
 * Gravação do faturamento (POST /faturamentos) numa única transação: cabeçalho (cad_nf), número na
 * série, vendedor da nota (vend_nf), itens (mvto_produtos + estoque do setor, pela rotina única de estoque
 * services/estoque/movimento.js: segue a transação/ENT_SAI, com o fator da unidade do item), tributos
 * (mvto_tributos) e parcelas em contas a pagar (ct_pagar, banco financeiro, gravado pela mesma
 * conexão com o nome completo da tabela). Contrato em docs/faturamento_app_whatsapp.md.
 * Outras despesas (digitadas ou pela composição, services/vendas/composicao_despesa.js paraNota): somam no total da
 * nota, vão para cad_nf (VALOR_OUTRAS_DESPESAS, DESP_ADUAN, IOF), são repartidas nos itens (OUTRAS_DESP, DESP_ADUAN,
 * IOF de mvto_produtos) e a composição fica em desp_fatur, como o faturamento do desktop.
 */

class ErroValidacao extends Error {
    constructor(erros) {
        super(erros.join(' '));
        this.erros = erros;
    }
}

// Impostos digitados no item sem a permissão 033.19 (e a transação não é de impostos digitados): 403 com o caminho
class ErroPermissao extends Error {
    constructor(acao, permissao) {
        super(`Sem permissão para ${acao}`);
        this.acao = acao;
        this.permissao = permissao;
    }
}
const PERMISSAO_TRIBUTOS_DIGITADOS = { codigo: '033.19', nome: 'Alterar tributos do Faturamento' };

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

async function existe(Model, codigo, extra = {}) {
    return Model.findOne({ where: { codigo, ...extra }, attributes: ['codigo'] });
}

/** Lê e valida o corpo; devolve os dados prontos para gravar ou lança ErroValidacao com todos os problemas. */
async function preparar(corpo) {
    const erros = [];
    const filial = inteiro(corpo.filial);
    const serie = inteiro(corpo.serie);
    const transacaoCodigo = inteiro(corpo.transacao);
    const cliFor = String(corpo.cli_for || 'F').toUpperCase();
    const codigoCliFor = inteiro(corpo.codigo_cli_for);

    const empresa = filial ? await Empresa.findOne({ where: { codigo: filial } }) : null;
    if (!filial) erros.push('Informe a empresa.');
    else if (!empresa) erros.push(`Empresa ${filial} não encontrada.`);

    let serieReg = null;
    if (!serie) erros.push('Informe a série.');
    else if (!(serieReg = await Serie.findOne({ where: { codigo: serie } }))) erros.push(`Série ${serie} não encontrada.`);

    let transacao = null;
    if (!transacaoCodigo) erros.push('Informe a transação.');
    else {
        transacao = (filial && await Transacoes.findOne({ where: { codigo: transacaoCodigo, filial } }))
            || await Transacoes.findOne({ where: { codigo: transacaoCodigo } });
        if (!transacao) erros.push(`Transação ${transacaoCodigo} não encontrada.`);
    }

    if (!['F', 'C'].includes(cliFor)) erros.push('Tipo de cliente/fornecedor inválido.');
    let fornecedor = null;
    if (!codigoCliFor) erros.push(cliFor === 'C' ? 'Informe o cliente.' : 'Informe o fornecedor.');
    else if (cliFor === 'F') {
        fornecedor = await Fornecedor.findOne({ where: { codigo: codigoCliFor } });
        if (!fornecedor) erros.push(`Fornecedor ${codigoCliFor} não encontrado.`);
    } else if (cliFor === 'C' && !(await existe(Cliente, codigoCliFor))) {
        erros.push(`Cliente ${codigoCliFor} não encontrado.`);
    }

    const vendedor = inteiro(corpo.vendedor_id);
    if (vendedor && !(await existe(Colaborador, vendedor))) erros.push(`Vendedor/comprador ${vendedor} não encontrado.`);

    const centroCusto = inteiro(corpo.centro_custo);
    if (centroCusto) {
        const [plano] = await db_principal.query(`SELECT CODIGO FROM ${P()}_principal.plano_financeiro WHERE CODIGO = :c`, { type: QueryTypes.SELECT, replacements: { c: centroCusto } });
        if (!plano) erros.push(`Plano financeiro ${centroCusto} não encontrado.`);
    }

    // Itens
    const itensCorpo = Array.isArray(corpo.itens) ? corpo.itens : null;
    const itens = [];
    if (itensCorpo) {
        if (transacao && transacao.produtos === 'S' && itensCorpo.length === 0) erros.push('Adicione pelo menos um produto.');
        const ids = [...new Set(itensCorpo.map((i) => inteiro(i && i.produto_id)).filter(Boolean))];
        const produtos = ids.length ? await Produto.findAll({ where: { codigo: { [Op.in]: ids } } }) : [];
        const mapa = new Map(produtos.map((p) => [Number(p.codigo), p]));
        itensCorpo.forEach((bruto, i) => {
            const n = i + 1;
            const produtoId = inteiro(bruto && bruto.produto_id);
            const quantidade = numero(bruto && bruto.quantidade);
            const unitario = numero(bruto && bruto.valor_unitario);
            const desconto = numero(bruto && bruto.valor_desconto);
            if (!produtoId) { erros.push(`Item ${n}: informe o produto.`); return; }
            const produto = mapa.get(produtoId);
            if (!produto) erros.push(`Item ${n}: produto ${produtoId} não encontrado.`);
            if (!(quantidade > 0)) erros.push(`Item ${n}: quantidade deve ser maior que zero.`);
            if (isNaN(unitario) || unitario < 0) erros.push(`Item ${n}: preço unitário inválido.`);
            if (!isNaN(desconto) && desconto < 0) erros.push(`Item ${n}: desconto inválido.`);
            // TOTAL do item = bruto (quantidade × unitário), como o desktop grava; o desconto fica em VALOR_DESCONTO.
            // O líquido (bruto − desconto) só serve para conferir e para o rateio das outras despesas.
            const totalBruto = quantidade * unitario;
            const liquido = totalBruto - (isNaN(desconto) ? 0 : desconto);
            if (!isNaN(liquido) && liquido < 0) erros.push(`Item ${n}: desconto maior que o valor do item.`);
            // Impostos digitados no item (decisão 3 da etapa 0); sem eles, a API calcula pela regra
            const digitado = bruto.tributos && typeof bruto.tributos === 'object' ? tributacaoNota.colunasDigitadas(bruto.tributos, `Item ${n}`) : { colunas: null, erros: [] };
            erros.push(...digitado.erros);
            itens.push({
                produto, produtoId, quantidade, unitario, desconto: isNaN(desconto) ? 0 : desconto,
                total: arred(totalBruto, 2), liquido: arred(liquido, 7), tributosDigitados: digitado.colunas,
                // CFOP escolhido na tela (com ponto); sem ele, o da regra do item (services/fiscal/tributacao/nota.js)
                cfop: tributacaoNota.cfopComPonto(String(bruto.cfop || '').trim()), unidade: String(bruto.unidade || '').trim(),
                unidadeId: inteiro(bruto.unidade_id || bruto.id_unid_prod), numero: n,
                // Lotes/séries do item: [{ lote_serie_id | lote, serie, validade, fabricacao, quantidade }]
                lotes: Array.isArray(bruto.lotes) ? bruto.lotes : undefined,
            });
        });
        if (empresa && empresa.ver_repetido === 'S') {
            const vistos = new Set();
            for (const item of itens) {
                if (vistos.has(item.produtoId)) erros.push(`O produto ${item.produtoId} foi adicionado mais de uma vez; a empresa não permite produto repetido na nota.`);
                vistos.add(item.produtoId);
            }
        }
    }

    // Unidade de cada item (fator da quantidade), como a nota do desktop: a informada por código (unidade_id), a sigla
    // entre as unidades do produto ou, sem nenhuma das duas, a padrão de entrada. Fracionável e casas decimais conferidos
    // (unidade FRACIONAVEL = 'N' só inteiro; casas da transação ou da empresa, unidades.casasQuantidade)
    const casasQtde = unidadesEstoque.casasQuantidade({ transacao, empresa });
    if (itens.length) {
        const unidades = await unidadesEstoque.doProdutos(db_principal, itens.map((i) => i.produtoId), { uso: 'entrada' });
        for (const item of itens) {
            const doProduto = unidades.get(item.produtoId) || [];
            const u = item.unidadeId
                ? doProduto.find((x) => x.id === item.unidadeId)
                : item.unidade ? doProduto.find((x) => x.sigla.toUpperCase() === item.unidade.toUpperCase()) : doProduto[0];
            const lista = doProduto.map((x) => `${x.sigla} (1 ${x.sigla} = ${Number(x.fator_qtde).toLocaleString('pt-BR', { maximumFractionDigits: 6 })} na unidade base)`).join(', ');
            if (u) {
                item.unid = { id: u.id, item: u.item, fatorQtde: u.fator_qtde, fatorVal: u.fator_val, sigla: u.sigla, fracionavel: u.fracionavel };
                const problema = item.quantidade > 0 && unidadesEstoque.conferirQuantidade({ quantidade: item.quantidade, unidade: u, casas: casasQtde, rotulo: `Item ${item.numero}: a quantidade` });
                if (problema) erros.push(problema);
            } else if (doProduto.length) {
                erros.push(item.unidadeId
                    ? `Item ${item.numero}: a unidade escolhida (código ${item.unidadeId}) não é uma unidade do produto ${item.produtoId} (unidades: ${lista}).`
                    : `Item ${item.numero}: a unidade "${item.unidade}" não é uma unidade do produto ${item.produtoId} (unidades: ${lista}).`);
            } else {
                item.unid = { item: 0, fatorQtde: 1, fatorVal: 1, sigla: item.unidade || 'UN' };
            }
        }
    }

    // Lotes/séries (services/estoque/lotes.js; a rotina de estoque confere de novo e grava): produto com
    // "Controla lote/série" em transação que movimenta o tipo dele. Vale igual para o SAX Web e o aplicativo
    // (os dois informam itens[].lotes pelo componente de distribuição em lotes).
    const controlados = itens.filter((i) => i.produto && String(i.produto.contr_lote_serie || '').toUpperCase() === 'S'
        && transacao && ['E', 'S'].includes(String(transacao.ent_sai || '').toUpperCase())
        && String(transacao.mov_estoque || '').split('')[i.produto.tipo] !== 'N');
    if (controlados.length) {
        const [par] = await db_principal.query(`SELECT CONTR_LOTE_SERIE FROM ${P()}_principal.parametros LIMIT 1`, { type: QueryTypes.SELECT }).catch(() => []);
        const tipoControle = String((par && par.CONTR_LOTE_SERIE) || 'L').toUpperCase();
        for (const item of controlados) {
            const rotulo = `Item ${item.numero} (produto ${item.produtoId} - ${String(item.produto.descricao || '').trim()})`;
            erros.push(...lotesEstoque.conferirDistribuicao({ quantidade: item.quantidade, lotes: item.lotes, tipo: tipoControle, rotulo }));
        }
    }
    // Lotes num produto sem controle: recusa; produto com controle em transação que não movimenta o tipo: lotes ignorados
    for (const item of itens) {
        if (!Array.isArray(item.lotes) || !item.lotes.length || controlados.includes(item)) continue;
        if (item.produto && String(item.produto.contr_lote_serie || '').toUpperCase() === 'S') item.lotes = undefined;
        else erros.push(`Item ${item.numero}: o produto ${item.produtoId} não controla lote/série; retire os lotes do item.`);
    }

    // Produto bloqueado para recálculo de preço não entra em nota de venda, compra, transferência ou permuta (como o desktop)
    if (itens.length && precos.bloqueio.transacaoConfere(transacao)) {
        erros.push(...await precos.bloqueio.conferir(itens.map((i) => i.produtoId)));
    }

    // Parcelas (contas a pagar): só quando a transação gera financeiro
    const geraFinanceiro = Boolean(transacao && String(transacao.gera_financeiro || '').toUpperCase() === 'S');
    const parcelasCorpo = Array.isArray(corpo.contas_pagar) ? corpo.contas_pagar : [];
    const parcelas = [];
    if (geraFinanceiro) {
        parcelasCorpo.forEach((p, i) => {
            const n = i + 1;
            const valor = numero(p && p.valor);
            const vencimento = dataIso(p && p.vencimento);
            if (!(valor > 0)) erros.push(`Parcela ${n}: informe o valor (maior que zero).`);
            if (!vencimento) erros.push(`Parcela ${n}: informe o vencimento.`);
            parcelas.push({ ...p, valor: arred(valor), vencimento, parcela: inteiro(p && p.parcela) || n });
        });
    }

    // Outras despesas (digitadas ou pela composição): conferidas e repartidas pelo líquido de cada item
    let outrasDespesas = null;
    const temOutras = ['valor_outras_despesas', 'composicao_despesas'].some((c) => corpo[c] !== undefined && corpo[c] !== null && corpo[c] !== '');
    if (temOutras) {
        const r = await composicaoDespesa.paraNota(corpo, itens.map((i) => (Number.isFinite(i.liquido) ? i.liquido : 0)));
        erros.push(...r.erros);
        outrasDespesas = r.dados;
    }

    // Índice dos produtos indexados (parametros.INDICE): o custo gravado no movimento é custo × índice, como o desktop
    let indice = 1;
    if (itens.some((i) => i.produto && String(i.produto.indexado || '').toUpperCase() === 'S')) {
        const [par] = await db_principal.query(`SELECT INDICE FROM ${P()}_principal.parametros LIMIT 1`, { type: QueryTypes.SELECT }).catch(() => []);
        indice = Number(par && par.INDICE) || 1;
    }

    if (erros.length) throw new ErroValidacao(erros);
    return { filial, serie, serieReg, transacao, cliFor, codigoCliFor, fornecedor, vendedor, centroCusto, itens, itensCorpo, parcelas, geraFinanceiro, empresa, casasQtde, indice, outrasDespesas };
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
    const custo = unidadesEstoque.custoDoMovimento(item.produto || {}, { indice: indiceCusto });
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
            // Impostos digitados (REGRA_ICMS = 0 + CST): o cálculo usa estas colunas em vez das regras
            ...(item.tributosDigitados || {}),
        },
        documento: { tipo: 'NOTA', chave: nf.codigo, item: indice + 1 },
        // Lotes/séries (validados e gravados pela rotina); o fornecedor da nota vai para o lote novo
        ...(Array.isArray(item.lotes) ? { lotes: item.lotes } : {}),
        fornecedor: fornecedor || 0,
    }, { transaction, req, filial });

    // Rastro da NF-e (mvto_produtos_rastreabilidade) a partir dos lotes do item de saída, com INFORMAR_RASTREABILIDADE_VENDAS = 'S'
    const rastro = await rastreabilidade.gravarDoItem({
        nota: nf.codigo, item: indice + 1, entSai, quantidade: item.quantidade, lotes: mov.lotes,
        rotulo: `Item ${item.numero || indice + 1} (produto ${item.produtoId})`,
    }, { transaction });

    // Locação por série (produtos_locados), com "Controla locação por número de série" na transação: a saída registra a
    // locação e a entrada a devolução dos lotes/séries do item, como o NF.pas do desktop (services/estoque/locacao_serie.js)
    const locacao = await locacaoSerie.registrarItem({
        nota: nf.codigo, entSai, transacao, lotes: mov.lotes, data: nf.dt_saida_entrada,
        rotulo: `Item ${item.numero || indice + 1} (produto ${item.produtoId})`,
    }, { transaction });

    // mvto_tributos: gravado depois de todos os itens por tributacaoNota.gravarTributos (em gravar)
    return { avisos: [...(mov.avisos || []), ...(rastro.aviso ? [rastro.aviso] : []), ...locacao.avisos] };
}

async function gravarParcelas({ nf, dados, corpo, origemApp, hoje, transaction }) {
    const total = dados.parcelas.length;
    const gravadas = [];
    for (let i = 0; i < total; i++) {
        const p = dados.parcelas[i];
        const documento = `${p.documento || ''}${nf.numero_nf}/${pad2(i + 1)}-${pad2(total)}`.slice(0, 30);
        const valores = {
            filial: inteiro(p.filial) || dados.filial,
            documento,
            fornecedor: inteiro(p.fornecedor) || dados.codigoCliFor,
            comprador: inteiro(p.comprador) || dados.vendedor || 0,
            valor: p.valor.toFixed(2),
            vencimento: p.vencimento,
            historico: String(p.historico || ''),
            centro_custo: inteiro(p.centro_custo) || dados.centroCusto || 0,
            serie: inteiro(p.serie) || dados.serie,
            depart: inteiro(p.depart) || inteiro(corpo.depart) || 0,
            data_lancamento: dataIso(p.data_lancamento) || hoje.data,
            chave_mvto: nf.codigo,
            parcela: p.parcela,
            tipo_pagamento: inteiro(p.tipo_pagamento),
            competencia: /^\d{2}\/\d{4}$/.test(String(p.competencia || '')) ? p.competencia : hoje.competencia,
            id_projeto: inteiro(p.id_projeto) || null,
            juros: arred(numero(p.juros) || 0).toFixed(2),
            desconto: arred(numero(p.desconto) || 0).toFixed(2),
        };
        // Lançado pelo aplicativo: nasce não aprovado (o fornecedor confirma pelo WhatsApp ou alguém aprova com 115.16).
        // Pelo SAX Web segue como hoje (padrão do banco).
        const liberado = origemApp ? ", LIBERADO_PAGAMENTO = 'N'" : '';
        const [codigo] = await db_principal.query(`
            INSERT INTO ${P()}_financeiro.ct_pagar
               SET FILIAL = :filial, DOCUMENTO = :documento, FORNECEDOR = :fornecedor, COMPRADOR = :comprador,
                   VALOR = :valor, VENCIMENTO = :vencimento, HISTORICO = :historico, CENTRO_CUSTO = :centro_custo,
                   SERIE = :serie, DEPART = :depart, DATA_LANCAMENTO = :data_lancamento, CHAVE_MVTO = :chave_mvto,
                   PARCELA = :parcela, TIPO_PAGAMENTO = :tipo_pagamento, COMPETENCIA = :competencia,
                   ID_PROJETO = :id_projeto, JUROS = :juros, DESCONTO = :desconto, PARCIAL = 'N' ${liberado}
        `, { type: QueryTypes.INSERT, replacements: valores, transaction });
        gravadas.push({
            codigo, parcela: valores.parcela, documento, valor: valores.valor, vencimento: valores.vencimento,
            liberado_pagamento: 'N', fornecedor: valores.fornecedor, filial: valores.filial,
        });
    }
    return gravadas;
}

/**
 * Grava o faturamento. corpo = req.body. Devolve { nf, parcelas, itensGravados, geraFinanceiro }.
 * Lança ErroValidacao (422) ou o erro do banco (a transação é desfeita).
 */
async function gravar(corpo, { usuarioId, origemApp, req }) {
    const dados = await preparar(corpo);
    const hoje = hojeLocal();
    // Impostos digitados: transação de impostos digitados (TRANSF_IMPOSTOS = 'S') ou permissão 033.19, como o desktop
    if (dados.itens.some((i) => i.tributosDigitados) && String(dados.transacao.transf_impostos || '').toUpperCase() !== 'S'
        && !(await helper.verificarPermissao(PERMISSAO_TRIBUTOS_DIGITADOS.codigo, usuarioId))) {
        throw new ErroPermissao('digitar os tributos dos itens do faturamento', PERMISSAO_TRIBUTOS_DIGITADOS);
    }
    // Teto de gastos das parcelas de fornecedor (NF.pas: só com financeiro e CLI_FOR = 'F'); passar do teto exige 115.22
    if (dados.geraFinanceiro && dados.cliFor === 'F' && dados.parcelas.length) {
        await tetoGastos.exigir(req, dados.parcelas.map((p) => ({
            plano: inteiro(p.centro_custo) || dados.centroCusto || 0,
            centro: inteiro(p.depart) || inteiro(corpo.depart) || 0,
            projeto: inteiro(p.id_projeto) || 0,
            atividade: 0,
            competencia: /^\d{2}\/\d{4}$/.test(String(p.competencia || '')) ? p.competencia : hoje.competencia,
            valor: p.valor,
        })));
    }
    const setor = inteiro(corpo.setor_id) || inteiro(corpo.setor) || (dados.transacao && Number(dados.transacao.setor)) || 0;
    // Setor de estoque obrigatório quando algum item movimenta estoque (nunca grava movimento sem setor)
    const movimenta = dados.itens.some((i) => {
        const tipo = i.produto ? i.produto.tipo : null;
        return dados.transacao.ent_sai !== 'X' && !(tipo !== null && tipo !== undefined && String(dados.transacao.mov_estoque || '').split('')[tipo] === 'N');
    });
    if (movimenta && !setor) throw new ErroValidacao(['Informe o setor de estoque: a transação movimenta o estoque dos produtos.']);
    if (setor) {
        const [s] = await db_principal.query(`SELECT CODIGO FROM ${P()}_principal.setores WHERE CODIGO = :setor`, { type: QueryTypes.SELECT, replacements: { setor } });
        if (!s) throw new ErroValidacao([`Setor de estoque ${setor} não encontrado.`]);
    }

    // Campos do cabeçalho (o model ignora o que não for coluna de cad_nf)
    const cabecalho = { ...corpo };
    ['codigo', 'itens', 'tributos', 'contas_pagar', 'origem', 'numero_nf', 'composicao_despesas'].forEach((c) => delete cabecalho[c]);
    Object.assign(cabecalho, {
        filial: dados.filial, serie: dados.serie, transacao: dados.transacao.codigo, cli_for: dados.cliFor,
        codigo_cli_for: dados.codigoCliFor, data_cadastro: hoje.data, data_emissao: hoje.data,
        dt_saida_entrada: dataIso(corpo.dt_saida_entrada) || hoje.data, hora_saida_entrada: hoje.hora, situacao_nfe: 'N',
        base_icms: numero(corpo.base_icms) || 0, valor_icms: numero(corpo.valor_icms) || 0,
        depart: inteiro(corpo.depart) || 0, centro_custo: dados.centroCusto || 0,
        vendedor_id: dados.vendedor || Number(usuarioId) || 0,
        usuario_faturamento_id: inteiro(corpo.usuario_faturamento_id) || Number(usuarioId) || null,
        observacoes: corpo.observacoes ?? '',
    });
    if (corpo.tributos && typeof corpo.tributos === 'object') {
        if (corpo.tributos.frete) cabecalho.frete = String(corpo.tributos.frete).toUpperCase().slice(0, 1);
        if (corpo.tributos.indicador_presenca !== undefined && corpo.tributos.indicador_presenca !== '') {
            cabecalho.indicador_presenca = Number(corpo.tributos.indicador_presenca) || 0;
        }
    }
    if (dados.itens.length) {
        // Totais pelos itens quando não vierem
        const bruto = dados.itens.reduce((s, i) => s + i.quantidade * i.unitario, 0);
        const desc = dados.itens.reduce((s, i) => s + (i.desconto || 0), 0);
        if (!(numero(corpo.total_produtos) > 0)) cabecalho.total_produtos = arred(bruto);
        if (isNaN(numero(corpo.desc_prod))) cabecalho.desc_prod = arred(desc);
        // Total da nota = produtos − descontos + outras despesas (a aduaneira e o IOF já estão dentro de outras)
        if (!(numero(corpo.total_nf) > 0)) cabecalho.total_nf = arred(bruto - desc + (dados.outrasDespesas ? dados.outrasDespesas.outras : 0));
        if (isNaN(numero(corpo.val_prod_manip))) cabecalho.val_prod_manip = arred(bruto - desc);
    }
    if (cabecalho.val_prod_manip === undefined || cabecalho.val_prod_manip === null || cabecalho.val_prod_manip === '') {
        cabecalho.val_prod_manip = numero(cabecalho.total_nf) || 0;
    }
    if (dados.cliFor === 'F' && dados.fornecedor) {
        const f = dados.fornecedor;
        Object.assign(cabecalho, {
            endereco_cli_for: f.endereco || '', numero_cli_for: f.numero || '', bairro_cli_for: f.bairro || '',
            complemento_cli_for: f.complemento || '', cidade_cli_for: f.cidade || '', estado_cli_for: f.estado || '',
            cep_cli_for: f.cep || '00000-000',
        });
    }

    return db_principal.transaction(async (transaction) => {
        // Número da nota pela série, com a série travada até o fim da transação
        const serie = await Serie.findOne({ where: { codigo: dados.serie }, transaction, lock: transaction.LOCK.UPDATE });
        const numeroNf = (parseInt(serie.ult_nf, 10) || 0) + 1;
        cabecalho.numero_nf = numeroNf;

        const nf = await Faturamento.create(cabecalho, { transaction });
        await Serie.update({ ult_nf: numeroNf }, { where: { codigo: dados.serie }, transaction });

        // Outras despesas da nota (colunas fora do model) e a composição (desp_fatur)
        if (dados.outrasDespesas) {
            const o = dados.outrasDespesas;
            await db_principal.query(`UPDATE ${P()}_principal.cad_nf SET VALOR_OUTRAS_DESPESAS = :outras, DESP_ADUAN = :aduaneira, IOF = :iof WHERE CODIGO = :codigo`, {
                type: QueryTypes.UPDATE, transaction,
                replacements: { outras: o.outras.toFixed(2), aduaneira: o.aduaneira.toFixed(2), iof: o.iof.toFixed(2), codigo: nf.codigo },
            });
            await composicaoDespesa.gravarNaNota(nf.codigo, o.despesas, { transaction });
        }

        if (cabecalho.vendedor_id) {
            await VendNf.create({ cod_nf: nf.codigo, vendedor: cabecalho.vendedor_id, seq: 1 }, { transaction });
        }

        const avisos = [];
        for (let i = 0; i < dados.itens.length; i++) {
            const g = await gravarItem({ nf, item: dados.itens[i], indice: i, transacao: dados.transacao, setor, hoje, transaction, req, filial: dados.filial, casasQtde: dados.casasQtde, indiceCusto: dados.indice, fornecedor: dados.cliFor === 'F' ? dados.codigoCliFor : 0, despesas: dados.outrasDespesas ? dados.outrasDespesas.itens[i] : null });
            avisos.push(...g.avisos);
        }

        // Tributos da nota pela regra (ou digitados), relendo o que foi gravado: itens, mvto_tributos, IBS/CBS e os totais
        // de cad_nf, com o TOTAL_NF do cálculo (decisões 1 e 5 da etapa 0; os impostos do corpo não são gravados)
        // Só com os itens no corpo: no fluxo antigo (itens gravados depois por POST /prod_notas) a nota ainda está sem itens
        let tributos = null;
        if (dados.itens.length) {
            try {
                tributos = await tributacaoNota.gravarTributos(nf.codigo, { transaction });
            } catch (e) {
                if (!(e instanceof ErroCalculo)) throw e;
                throw new ErroValidacao((e.detalhes && e.detalhes.length ? e.detalhes : [e.message]).map((d) => `Impostos: ${d}`));
            }
            avisos.push(...(tributos.avisos || []));
        }
        if (tributos && dados.geraFinanceiro && dados.parcelas.length) {
            const somaParcelas = arred(dados.parcelas.reduce((s, p) => s + p.valor, 0));
            if (Math.abs(somaParcelas - arred(tributos.total)) >= 0.01) {
                avisos.push(`A soma das parcelas (R$ ${somaParcelas.toFixed(2).replace('.', ',')}) é diferente do total da nota calculado com os impostos (R$ ${arred(tributos.total).toFixed(2).replace('.', ',')}).`);
            }
        }

        // Nota de entrada de compra: a transação configurada para bloquear marca o produto para recálculo (services/precos/bloqueio.js)
        const bloqueados = await precos.bloqueio.marcarPelaNota(dados.itens, dados.transacao, { transaction });

        const parcelas = dados.geraFinanceiro ? await gravarParcelas({ nf, dados, corpo, origemApp, hoje, transaction }) : [];
        if (tributos) nf.total_nf = tributos.total;
        return { nf, parcelas, itensGravados: dados.itens.length, geraFinanceiro: dados.geraFinanceiro, transacao: dados.transacao, bloqueados, avisos, tributos: tributos ? tributos.totais : null };
    });
}

module.exports = { gravar, ErroValidacao, ErroPermissao, ErroTetoGastos: tetoGastos.ErroTetoGastos };
