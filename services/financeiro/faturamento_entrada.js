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
const unidadesEstoque = require('../estoque/unidades');
const lotesEstoque = require('../estoque/lotes');
const precos = require('../precos');
const pedidoNaNota = require('../compra/pedido_na_nota');
const xmlNaNota = require('../compra/xml_nota/gravacao');
const nfseNaNota = require('../compra/xml_nfse/gravacao');
const documentoRecebido = require('../compra/documento_recebido/vinculo');
const tributacaoNota = require('../fiscal/tributacao/nota');
const { ErroCalculo } = require('../fiscal/tributacao/contexto');
const VendNf = require('../../models/financeiro/vend_nf');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const tetoGastos = require('./teto_gastos');
const composicaoDespesa = require('../vendas/composicao_despesa');
const balanco = require('../estoque/balanco');
const clienteNaNota = require('./nota_entrada_cliente');
const parametrosDaNota = require('./nota_entrada_parametros');
const rateio = require('./rateio');
const servicosNaNota = require('./nota_entrada_servicos');
const nucleoSaida = require('../vendas/nota_saida_nucleo');
const contaCorrenteVendedor = require('../vendas/conta_corrente_vendedor/faturamento');
const ibscbsDigitado = require('../fiscal/tributacao/ibscbs_digitado');
const textosDoItem = require('./nota_entrada_textos');
const { chaveValida, dadosDaChave } = require('../../utils/leitura_comprovante');

/*
 * Gravação do faturamento (POST /faturamentos) numa única transação: cabeçalho (cad_nf), número na
 * série, vendedor da nota (vend_nf), itens (mvto_produtos + estoque do setor, pela rotina única de estoque
 * services/estoque/movimento.js: segue a transação/ENT_SAI, com o fator da unidade do item), tributos
 * (mvto_tributos) e parcelas em contas a pagar (ct_pagar, banco financeiro, gravado pela mesma
 * conexão com o nome completo da tabela). Contrato em docs/faturamento_app_whatsapp.md.
 * Outras despesas (digitadas ou pela composição, services/vendas/composicao_despesa.js paraNota): somam no total da
 * nota, vão para cad_nf (VALOR_OUTRAS_DESPESAS, DESP_ADUAN, IOF), são repartidas nos itens (OUTRAS_DESP, DESP_ADUAN,
 * IOF de mvto_produtos) e a composição fica em desp_fatur, como o faturamento do desktop.
 * Desde a etapa 2 do faturamento de saída (decisões 4 e 7 de 05/12/2026, docs/faturamento_saida/02_nota_saida_manual.md):
 * o número segue a configuração da série pela rotina única (nota_nucleo.numeroDaSerie: NUM_AUTO, REPETIR, série de
 * terceiros por fornecedor; número repetido = 409) e o balanço/corretor de estoque é conferido nos itens que movimentam.
 * Desde 22/12/2026 (docs/nota_entrada/01_levantamento.md, entrega 1): a compra atualiza último custo, última compra,
 * fornecedor do produto e custo médio (services/precos/nota_entrada.js), e a nota aceita a data de emissão e a chave da
 * NF-e do fornecedor.
 * Entrega 2 (docs/nota_entrada/02_pedido_de_compra.md): itens[].pedido liga o item a um pedido de compra do fornecedor;
 * a nota confere o saldo, dá baixa no pedido e avisa o preço diferente (services/compra/pedido_na_nota.js).
 * Entrega 3 (docs/nota_entrada/03_importar_xml.md): importacao_xml traz o XML do fornecedor; itens[].xml_item liga a linha
 * ao item dele, e a API tira do XML os impostos, a chave, o número e a emissão (services/compra/xml_nota/gravacao.js).
 * Entrega 4 (docs/nota_entrada/04_documentos_recebidos.md): a nota com a chave de um documento recebido marca o documento
 * como lançado; cancelado, denegado, desconhecido ou não realizado não entra (services/compra/documento_recebido/vinculo.js).
 * Entrega 5 (docs/nota_entrada/05_cliente_e_lote.md): cli_for 'C' com transação de cliente (devolução de venda e retornos),
 * com nota_devolvida, crédito e contas a receber (nota_entrada_cliente.js); itens[].ordem_compra e contas_pagar[].rateio.
 * Entrega 6 (docs/nota_entrada/06_servicos.md): servicos[] e retencoes, em transação com SERVICOS = 'S' (nota_entrada_servicos.js).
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
/** Empresa fora de Colaboradores > Liberação de filial, na nota ou na parcela. */
const empresaNaoLiberada = (filial) => `A empresa ${filial} não está liberada para você (Cadastros > Colaboradores > Liberação de filial).`;

const PERMISSAO_TRIBUTOS_DIGITADOS = { codigo: '033.19', nome: 'Alterar tributos do Faturamento' };

const PERMISSAO_RATEIO = {
    F: { codigo: '115.21', nome: 'Ratear', financeiro: 'Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral' },
    C: { codigo: '102.33', nome: 'Ratear', financeiro: 'Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral' },
};
const PERMISSAO_DATA_EMISSAO = { codigo: '032.02', nome: 'Alterar Data de Emissão', entrada: true };
const PERMISSAO_DATA_ENTRADA = { codigo: '032.03', nome: 'Alterar Data de Saída/Entrada', entrada: true };

/** Chave de acesso já lançada em outra nota da empresa (409). */
class ErroChaveRepetida extends Error {
    constructor(nota, mensagem = `A chave da NF-e já foi lançada nesta empresa na nota nº ${nota.NUMERO_NF} (código ${nota.CODIGO}).`) {
        super(mensagem);
        this.status = 409;
    }
}

const P = () => bancoEmpresa.prefixo();
const pad2 = (n) => String(n).padStart(2, '0');
const { hojeLocal, numero, inteiro, dataIso, arred, gravarItem, numeroDaSerie, ErroNumeracao } = require('./nota_nucleo');
const vencimentos = require('../../utils/vencimento');
const travaFiscal = require('../contabil/fechamento_fiscal/trava_documentos');

/**
 * Data de emissão e chave da NF-e do fornecedor. Pura: { dataEmissao, chave, erros, avisos }.
 * A chave só vale na série de terceiros (na própria quem gera é a transmissão) e tem de ser do modelo da série e do
 * número da nota; CNPJ diferente do fornecedor só avisa (nota avulsa, filial do fornecedor).
 */
function conferirDocumento(corpo, { serie, fornecedor, hoje }) {
    const erros = [];
    const avisos = [];
    const informada = String(corpo.data_emissao || '').trim();
    const dataEmissao = informada ? dataIso(informada) : hoje;
    const entrada = dataIso(corpo.dt_saida_entrada) || hoje;
    if (!dataEmissao) erros.push('Data de emissão inválida.');
    else if (dataEmissao > hoje) erros.push('A data de emissão não pode ser maior que a data de hoje.');
    else if (dataEmissao > entrada && informada) erros.push('A data de emissão não pode ser maior que a data de entrada.');

    const chave = String(corpo.chave_nfe || '').replace(/\D/g, '');
    if (chave) {
        const d = dadosDaChave(chave);
        const modelo = String((serie && serie.modelo) || '').trim();
        const numeroNota = parseInt(corpo.numero_nf, 10) || 0;
        const cnpj = String((fornecedor && fornecedor.cnpj) || '').replace(/\D/g, '');
        if (!chaveValida(chave)) erros.push('Chave da NF-e inválida: confira os 44 dígitos.');
        else if (serie && String(serie.origem || '').trim().toUpperCase() !== 'T') erros.push('A chave da NF-e só é informada em série de terceiros: na série própria ela é gerada na transmissão.');
        else {
            if (modelo && modelo !== d.modelo) erros.push(`A chave é de um documento modelo ${d.modelo} e a série escolhida é do modelo ${modelo}.`);
            if (numeroNota && String(numeroNota) !== d.numero) erros.push(`A chave é da nota nº ${d.numero} e o número informado é ${numeroNota}.`);
            if (cnpj.length === 14 && cnpj !== d.cnpj) avisos.push('O CNPJ da chave da NF-e é diferente do CNPJ do fornecedor da nota.');
        }
    }
    return { dataEmissao, chave, erros, avisos };
}

/** Número do pedido e item da ordem de compra do cliente/fornecedor (xPed e nItemPed da NF-e). Pura: { colunas, erros }. */
function ordemDeCompra(bruto, rotulo) {
    const erros = [];
    const ordem = String((bruto && bruto.ordem_compra) ?? '').trim();
    const itemTexto = String((bruto && bruto.item_ordem_compra) ?? '').trim();
    if (!ordem && !itemTexto) return { colunas: null, erros };
    if (!ordem) erros.push(`${rotulo}: informe a ordem de compra do item ${itemTexto}.`);
    if (ordem.length > 15) erros.push(`${rotulo}: a ordem de compra deve ter até 15 caracteres.`);
    if (itemTexto && !/^\d{1,6}$/.test(itemTexto)) erros.push(`${rotulo}: o item da ordem de compra deve ter até 6 números.`);
    return { colunas: { ORDEM_COMPRA: ordem, ITEM_ORDEM_COMPRA: Number(itemTexto) || 0 }, erros };
}

async function existe(Model, codigo, extra = {}) {
    return Model.findOne({ where: { codigo, ...extra }, attributes: ['codigo'] });
}

/** Lê e valida o corpo; devolve os dados prontos para gravar ou lança ErroValidacao com todos os problemas. */
async function preparar(corpo, { req, usuarioId, origemApp, xml = null, nfse = null } = {}) {
    const erros = [...(xml ? xml.erros : []), ...(nfse ? nfse.erros : [])];
    const filial = inteiro(corpo.filial);
    const serie = inteiro(corpo.serie);
    const transacaoCodigo = inteiro(corpo.transacao);
    const cliFor = String(corpo.cli_for || 'F').toUpperCase();
    const codigoCliFor = inteiro(corpo.codigo_cli_for);

    const empresa = filial ? await Empresa.findOne({ where: { codigo: filial } }) : null;
    if (!filial) erros.push('Informe a empresa.');
    else if (!empresa) erros.push(`Empresa ${filial} não encontrada.`);
    else if (!await filiais.liberada(req, filial)) erros.push(empresaNaoLiberada(filial));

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

    // Data de entrada: até hoje; na nota de entrada, diferente de hoje pede a 032.03, como o desktop
    const hojeData = hojeLocal().data;
    const informada = dataIso(corpo.dt_saida_entrada);
    const notaDeEntrada = Boolean(transacao) && String(transacao.ent_sai || '').toUpperCase() === 'E';
    const dataEntrada = parametrosDaNota.dataEntrada({
        informada, hoje: hojeData, entrada: notaDeEntrada, origemApp,
        permitido: notaDeEntrada && informada && informada !== hojeData ? await helper.verificarPermissao(PERMISSAO_DATA_ENTRADA.codigo, usuarioId) : false,
    });
    if (dataEntrada.erro) erros.push(dataEntrada.erro);
    corpo = { ...corpo, dt_saida_entrada: dataEntrada.data };

    if (!['F', 'C'].includes(cliFor)) erros.push('Tipo de cliente/fornecedor inválido.');
    let fornecedor = null;
    if (!codigoCliFor) erros.push(cliFor === 'C' ? 'Informe o cliente.' : 'Informe o fornecedor.');
    else if (cliFor === 'F') {
        fornecedor = await Fornecedor.findOne({ where: { codigo: codigoCliFor } });
        if (!fornecedor) erros.push(`Fornecedor ${codigoCliFor} não encontrado.`);
        else {
            const bloqueado = await parametrosDaNota.conferirFornecedor(req, codigoCliFor);
            if (bloqueado) erros.push(bloqueado);
        }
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

    const documento = conferirDocumento(corpo, { serie: serieReg, fornecedor, hoje: hojeLocal().data });
    erros.push(...documento.erros);
    const recusado = documento.chave && filial ? await documentoRecebido.motivoDaChave(documento.chave, filial) : '';
    if (recusado) erros.push(`${recusado} Confira em Documentos fiscais recebidos.`);

    // Itens
    const itensCorpo = Array.isArray(corpo.itens) ? corpo.itens : null;
    const itens = [];
    // Serviços: com produtos ou sozinhos, conforme a transação
    const servicos = await servicosNaNota.conferir(corpo, { transacao, cliFor });
    erros.push(...servicos.erros);
    const aceitaServicos = Boolean(transacao) && String(transacao.servicos || '').toUpperCase() === 'S';
    if (Array.isArray(corpo.servicos) && aceitaServicos && transacao.produtos !== 'S' && !corpo.servicos.length && !(itensCorpo && itensCorpo.length)) erros.push('Adicione pelo menos um serviço.');
    if (itensCorpo) {
        if (transacao && transacao.produtos === 'S' && itensCorpo.length === 0 && !servicos.servicos.length) {
            erros.push(aceitaServicos && Array.isArray(corpo.servicos) ? 'Adicione pelo menos um produto ou serviço.' : 'Adicione pelo menos um produto.');
        }
        const ids = [...new Set(itensCorpo.map((i) => inteiro(i && i.produto_id)).filter(Boolean))];
        const produtos = ids.length ? await Produto.findAll({ where: { codigo: { [Op.in]: ids } } }) : [];
        const mapa = new Map(produtos.map((p) => [Number(p.codigo), p]));
        itensCorpo.forEach((bruto, i) => {
            const n = i + 1;
            // Item do XML do fornecedor: o produto novo ainda não tem código (vai negativo até ser gravado na transação)
            const doXml = (xml && xml.importacao.linhas[i]) || {};
            const produtoId = inteiro(bruto && bruto.produto_id) || (doXml.produto ? doXml.produto.chave : 0);
            const quantidade = numero(bruto && bruto.quantidade);
            const unitario = numero(bruto && bruto.valor_unitario);
            const desconto = numero(bruto && bruto.valor_desconto);
            if (!produtoId) { erros.push(`Item ${n}: informe o produto.`); return; }
            const produto = doXml.produto ? doXml.produto.dados && { ...doXml.produto.dados, custo_medio: 0, ult_custo: 0 } : mapa.get(produtoId);
            if (!produto && !doXml.produto) erros.push(`Item ${n}: produto ${produtoId} não encontrado.`);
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
            const tributosXml = !digitado.colunas && doXml.tributos ? doXml.tributos : null;
            const vinculo = pedidoNaNota.lerVinculo(bruto.pedido, `Item ${n}`);
            if (vinculo.erro) erros.push(vinculo.erro);
            const ordem = ordemDeCompra(bruto, `Item ${n}`);
            const textos = textosDoItem.ler(bruto, `Item ${n}`);
            const ibscbs = ibscbsDigitado.ler(bruto.ibscbs, `Item ${n}`);
            erros.push(...ordem.erros, ...textos.erros, ...ibscbs.erros);
            itens.push({
                pedido: vinculo.pedido,
                produto, produtoId, quantidade, unitario, desconto: isNaN(desconto) ? 0 : desconto,
                total: arred(totalBruto, 2), liquido: arred(liquido, 7), tributosDigitados: digitado.colunas || (tributosXml && tributosXml.colunas), tributosXml: !!tributosXml, doXml,
                itemOrigem: inteiro(bruto.item_origem) || 0,
                ibscbs: ibscbs.digitado ? bruto.ibscbs : null, observacoes: textos.observacoes,
                ...(doXml.x || ordem.colunas || textos.complemento ? {
                    colunasSeExistirem: {
                        ...(tributosXml ? tributosXml.extras : {}),
                        ...(doXml.x && doXml.x.pedido ? { ORDEM_COMPRA: doXml.x.pedido.slice(0, 15), ITEM_ORDEM_COMPRA: parseInt(doXml.x.item_pedido, 10) || 0 } : {}),
                        ...(ordem.colunas || {}),
                        ...(textos.complemento ? { COMPLEMENTO: textos.complemento } : {}),
                    },
                } : {}),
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
                if (vistos.has(item.produtoId) && !item.doXml.x) erros.push(`O produto ${item.produtoId} foi adicionado mais de uma vez; a empresa não permite produto repetido na nota.`);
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
            const nova = item.doXml.produto ? item.doXml.produto.unidades && item.doXml.produto.unidades[0] : item.doXml.unidade && item.doXml.unidade.unidade;
            // A quantidade do XML entra com as casas que o fornecedor usou, mesmo acima das casas da empresa
            if (item.doXml.x) item.casasQtde = Math.max(casasQtde, Math.min(unidadesEstoque.casasDe(item.quantidade), 7));
            if ((item.doXml.produto || item.doXml.unidade) && !nova) continue; // problema já listado
            const u = nova || (item.unidadeId
                ? doProduto.find((x) => x.id === item.unidadeId)
                : item.unidade ? doProduto.find((x) => x.sigla.toUpperCase() === item.unidade.toUpperCase()) : doProduto[0]);
            const lista = doProduto.map((x) => `${x.sigla} (1 ${x.sigla} = ${Number(x.fator_qtde).toLocaleString('pt-BR', { maximumFractionDigits: 6 })} na unidade base)`).join(', ');
            if (u) {
                item.unid = { id: u.id, item: u.item, fatorQtde: u.fator_qtde, fatorVal: u.fator_val, sigla: u.sigla, fracionavel: u.fracionavel };
                const problema = item.quantidade > 0 && unidadesEstoque.conferirQuantidade({ quantidade: item.quantidade, unidade: u, casas: item.casasQtde || casasQtde, rotulo: `Item ${item.numero}: a quantidade` });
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

    // Pedido de compra: situação, saldo e produto de cada item ligado (conferidos de novo na transação, com o pedido travado)
    if (transacao && (itens.length || servicos.servicos.length)) {
        const r = await pedidoNaNota.conferir({ itens, servicos: servicos.servicos, transacaoCodigo: transacao.codigo, filial, cliFor, fornecedor: codigoCliFor, origemApp }, { req });
        erros.push(...r.erros);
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

    // Cliente na nota: transação de cliente, nota de origem com saldo e o que vai para o crédito ou o financeiro dele
    let cliente = null;
    if (transacao && filial && codigoCliFor) {
        const r = await clienteNaNota.conferir({ corpo, filial, serie, transacaoCodigo, entSai: transacao.ent_sai, cliFor, cliente: codigoCliFor, itens }, { req });
        erros.push(...r.erros);
        cliente = r.contexto;
    }

    // Parcelas (contas a pagar; a receber na nota de cliente): só quando a transação gera financeiro. Devolução de cliente não tem
    const geraFinanceiro = Boolean(transacao && String(transacao.gera_financeiro || '').toUpperCase() === 'S') && !(cliente && cliente.devolucaoVenda);
    const parcelasCorpo = Array.isArray(corpo.contas_pagar) ? corpo.contas_pagar : [];
    const parcelas = [];
    if (geraFinanceiro) {
        for (const [i, p] of parcelasCorpo.entries()) {
            const n = i + 1;
            const valor = numero(p && p.valor);
            const vencimento = dataIso(p && p.vencimento);
            if (!(valor > 0)) erros.push(`Parcela ${n}: informe o valor (maior que zero).`);
            if (!vencimento) erros.push(`Parcela ${n}: informe o vencimento.`);
            else if (vencimentos.erro(vencimento)) erros.push(`Parcela ${n}: ${vencimentos.erro(vencimento)}`);
            const linhasRateio = p && Array.isArray(p.rateio) && p.rateio.length ? p.rateio : null;
            if (linhasRateio && valor > 0) erros.push(...rateio.normalizar(linhasRateio, arred(valor)).erros.map((e) => `Rateio da parcela ${n}: ${e}`));
            // O título pode ficar em outra empresa, desde que também liberada para o usuário
            const filialParcela = inteiro(p && p.filial);
            if (filialParcela && filialParcela !== filial && !await filiais.liberada(req, filialParcela)) erros.push(`Parcela ${n}: ${empresaNaoLiberada(filialParcela)}`);
            parcelas.push({ ...p, valor: arred(valor), vencimento, parcela: inteiro(p && p.parcela) || n, rateio: linhasRateio });
        }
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
    return { dataEntrada, filial, serie, serieReg, transacao, cliFor, codigoCliFor, fornecedor, vendedor, centroCusto, itens, itensCorpo, parcelas, geraFinanceiro, empresa, casasQtde, indice, outrasDespesas, documento, cliente, servicos };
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
    // XML do fornecedor: relido e conferido pela API; completa a chave, o número e a emissão no corpo
    const xml = await xmlNaNota.preparar(corpo, { usuarioId, ErroPermissao }).catch((e) => {
        if (!(e instanceof xmlNaNota.ErroXml)) throw e;
        throw e.lancada ? new ErroChaveRepetida(e.lancada) : new ErroValidacao([e.message]);
    });
    const importacao = xml ? xml.importacao : null;
    // NFS-e do prestador: do mesmo jeito, completa o número, a emissão e os impostos dos serviços
    const nfse = await nfseNaNota.preparar(corpo).catch((e) => {
        if (!(e instanceof nfseNaNota.ErroXml)) throw e;
        throw e.lancada ? new ErroChaveRepetida(e.lancada, e.message) : new ErroValidacao([e.message]);
    });
    const dados = await preparar(corpo, { req, usuarioId, origemApp, xml, nfse });
    const hoje = hojeLocal();
    if (dados.dataEntrada.exigePermissao) throw new ErroPermissao('alterar a data de entrada da nota', PERMISSAO_DATA_ENTRADA);
    corpo = { ...corpo, dt_saida_entrada: dados.dataEntrada.data };
    // Impostos digitados: transação de impostos digitados (TRANSF_IMPOSTOS = 'S') ou permissão 033.19, como o desktop
    if ((dados.itens.some((i) => (i.tributosDigitados && !i.tributosXml) || i.ibscbs) || dados.servicos.servicos.some((s) => s.tributosDigitados && !(nfse && nfse.doXml.has(s.numero)))) && String(dados.transacao.transf_impostos || '').toUpperCase() !== 'S'
        && !(await helper.verificarPermissao(PERMISSAO_TRIBUTOS_DIGITADOS.codigo, usuarioId))) {
        throw new ErroPermissao('digitar os tributos dos itens do faturamento', PERMISSAO_TRIBUTOS_DIGITADOS);
    }
    // Data de emissão diferente de hoje na nota de entrada: 032.02, como o desktop (a do XML não é digitada)
    if (!importacao && !nfse && dados.documento.dataEmissao !== hoje.data && String(dados.transacao.ent_sai || '').toUpperCase() === 'E'
        && !(await helper.verificarPermissao(PERMISSAO_DATA_EMISSAO.codigo, usuarioId))) {
        throw new ErroPermissao('alterar a data de emissão da nota de entrada', PERMISSAO_DATA_EMISSAO);
    }
    // Rateio das parcelas: a mesma permissão de ratear o título depois
    const permissaoRateio = PERMISSAO_RATEIO[dados.cliFor];
    if (dados.parcelas.some((p) => p.rateio) && !(await helper.verificarPermissao(permissaoRateio.codigo, usuarioId))) {
        throw new ErroPermissao('ratear as parcelas da nota', permissaoRateio);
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
        // Setor inativo ou não liberado só barra quando a nota movimenta o estoque dele
        const problema = await parametrosDaNota.conferirSetor(movimenta ? req : null, setor);
        if (problema && (movimenta || /não encontrado/.test(problema))) throw new ErroValidacao([problema]);
    }
    // Balanço de inventário e corretor de estoque abertos (ou balanço encerrado depois da data) nos itens que movimentam
    if (movimenta && setor) {
        const tipoNao = (i) => { const tipo = i.produto ? i.produto.tipo : null; return tipo !== null && tipo !== undefined && String(dados.transacao.mov_estoque || '').split('')[tipo] === 'N'; };
        const bloqueios = await balanco.conferirItens(dados.itens.filter((i) => i.produtoId > 0 && !tipoNao(i)).map((i) => ({
            produto: i.produtoId, setor, rotulo: `Item ${i.numero} (produto ${i.produtoId})`,
        })), { momento: `${dataIso(corpo.dt_saida_entrada) || hoje.data} ${hoje.hora}` });
        if (bloqueios.length) throw new ErroValidacao(bloqueios);
    }

    // Campos do cabeçalho (o model ignora o que não for coluna de cad_nf)
    const cabecalho = { ...corpo };
    const numeroInformado = corpo.numero_nf;
    ['codigo', 'itens', 'tributos', 'contas_pagar', 'origem', 'numero_nf', 'composicao_despesas', 'chave_nfe', 'atualizar_custo_medio', 'atualizar_situacao_pedido', 'importacao_xml', 'importacao_nfse', 'nota_devolvida', 'servicos', 'retencoes'].forEach((c) => delete cabecalho[c]);
    Object.assign(cabecalho, {
        filial: dados.filial, serie: dados.serie, transacao: dados.transacao.codigo, cli_for: dados.cliFor,
        codigo_cli_for: dados.codigoCliFor, data_cadastro: hoje.data, data_emissao: dados.documento.dataEmissao,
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
    if (dados.servicos.servicos.length) {
        const s = servicosNaNota.cabecalho(dados.servicos);
        Object.assign(cabecalho, { total_servicos: s.TOTAL_SERVICOS, desc_serv: s.DESC_SERV });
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
    if (dados.cliente && dados.cliente.dest) Object.assign(cabecalho, clienteNaNota.enderecoDoCliente(dados.cliente.dest));

    const gravada = await db_principal.transaction(async (transaction) => {
        await travaFiscal.exigirNovos({ filial: dados.filial, serie: dados.serie, data: cabecalho.dt_saida_entrada }, 'incluir a nota', (m) => new ErroValidacao([m]), transaction);
        // Nota de origem travada e conferida de novo: outra devolução pode ter levado o saldo
        let { cliente } = dados;
        if (cliente) {
            const r = await clienteNaNota.conferir({
                corpo, filial: dados.filial, serie: dados.serie, transacaoCodigo: dados.transacao.codigo, cliFor: dados.cliFor, cliente: dados.codigoCliFor, itens: dados.itens,
            }, { req, transaction });
            if (r.erros.length) throw new ErroValidacao(r.erros);
            cliente = r.contexto;
            // A devolução fica com os vendedores da venda (o estorno da comissão é deles)
            if (cliente.vendedores.length) [cabecalho.vendedor_id] = cliente.vendedores;
        }

        // Pedidos de compra travados e conferidos de novo: outra nota pode ter levado o saldo enquanto esta era digitada
        const compra = await pedidoNaNota.conferir({
            itens: dados.itens, servicos: dados.servicos.servicos, transacaoCodigo: dados.transacao.codigo, filial: dados.filial, cliFor: dados.cliFor, fornecedor: dados.codigoCliFor, origemApp,
        }, { req, transaction });
        if (compra.erros.length) throw new ErroValidacao(compra.erros);

        // Número da nota pela série (NUM_AUTO, REPETIR e série de terceiros por fornecedor), com a série travada até o fim
        // da transação: a mesma rotina do faturar pedido e da nota de saída manual (o antigo ULT_NF + 1 ignorava a série)
        let numeracao;
        try {
            numeracao = await numeroDaSerie({ serie: dados.serie, informado: numeroInformado, cliFor: dados.cliFor, codigoCliFor: dados.codigoCliFor }, { transaction });
        } catch (e) {
            if (e instanceof ErroNumeracao && e.status !== 409) throw new ErroValidacao([e.message]);
            throw e;
        }
        cabecalho.numero_nf = numeracao.numero;

        // Chave já lançada na mesma empresa (nota não cancelada): a mesma nota do fornecedor não entra duas vezes
        const { chave } = dados.documento;
        if (chave) {
            const [repetida] = await db_principal.query(`SELECT CODIGO, NUMERO_NF FROM ${P()}_principal.cad_nf
                WHERE CHAVE_NFE = :chave AND FILIAL = :filial AND CANCELADA <> 'S' LIMIT 1`, {
                type: QueryTypes.SELECT, replacements: { chave, filial: dados.filial }, transaction,
            });
            if (repetida) throw new ErroChaveRepetida(repetida);
        }

        if (nfse) {
            const lancada = await nfseNaNota.repetida(nfse.importacao, transaction);
            if (lancada) throw new ErroChaveRepetida(lancada, nfseNaNota.mensagemLancada(lancada));
        }

        // Produtos e unidades novos do XML e o NCM/código de barras do cadastro (antes dos itens e dos impostos)
        if (importacao) {
            await xmlNaNota.criarCadastros(importacao, dados.itens, { transaction, req, usuarioId });
            await xmlNaNota.atualizarProdutos(importacao, dados.itens, transaction);
        }

        const nf = await Faturamento.create(cabecalho, { transaction });
        if (importacao) await xmlNaNota.gravarDocumento(importacao, nf.codigo, transaction);
        if (cliente) await clienteNaNota.gravarCabecalho(nf.codigo, cliente, transaction);

        if (chave) {
            await db_principal.query(`UPDATE ${P()}_principal.cad_nf SET CHAVE_NFE = :chave WHERE CODIGO = :codigo`, {
                type: QueryTypes.UPDATE, replacements: { chave, codigo: nf.codigo }, transaction,
            });
            await documentoRecebido.ligar({ chave, filial: dados.filial, nota: nf.codigo }, transaction);
        }

        // Outras despesas da nota (colunas fora do model) e a composição (desp_fatur)
        if (dados.outrasDespesas) {
            const o = dados.outrasDespesas;
            await db_principal.query(`UPDATE ${P()}_principal.cad_nf SET VALOR_OUTRAS_DESPESAS = :outras, DESP_ADUAN = :aduaneira, IOF = :iof WHERE CODIGO = :codigo`, {
                type: QueryTypes.UPDATE, transaction,
                replacements: { outras: o.outras.toFixed(2), aduaneira: o.aduaneira.toFixed(2), iof: o.iof.toFixed(2), codigo: nf.codigo },
            });
            await composicaoDespesa.gravarNaNota(nf.codigo, o.despesas, { transaction });
        }

        if (cliente && cliente.vendedores.length) {
            await nucleoSaida.gravarVendedores(transaction, nf.codigo, cliente.vendedores);
        } else if (cabecalho.vendedor_id) {
            await VendNf.create({ cod_nf: nf.codigo, vendedor: cabecalho.vendedor_id, seq: 1 }, { transaction });
        }

        const avisos = [...dados.documento.avisos, ...compra.avisos];
        const lotesGravados = new Map();
        // O estoque se movimenta na data de entrada da nota, como o desktop
        const diaDoMovimento = { ...hoje, data: cabecalho.dt_saida_entrada };
        for (let i = 0; i < dados.itens.length; i++) {
            const g = await gravarItem({ nf, item: dados.itens[i], indice: i, transacao: dados.transacao, setor, hoje: diaDoMovimento, transaction, req, filial: dados.filial, casasQtde: dados.itens[i].casasQtde || dados.casasQtde, indiceCusto: dados.indice, fornecedor: dados.cliFor === 'F' ? dados.codigoCliFor : 0, despesas: dados.outrasDespesas ? dados.outrasDespesas.itens[i] : null });
            avisos.push(...g.avisos, ...await textosDoItem.gravarObservacoes(nf.codigo, i + 1, dados.itens[i].observacoes, transaction));
            lotesGravados.set(dados.itens[i].numero, g.lotes);
        }

        await servicosNaNota.gravar(nf.codigo, dados.servicos, { dataMvto: cabecalho.dt_saida_entrada, transaction });

        // Baixa nos pedidos de compra: quantidades, lotes conferidos e situação
        const baixa = compra.baixas.length || compra.baixasServicos.length
            ? await pedidoNaNota.baixar({ nota: nf.codigo, conferencia: compra, lotes: lotesGravados, atualizarSituacao: corpo.atualizar_situacao_pedido }, { transaction })
            : { avisos: [], problemas: [], pedidos: [] };
        if (baixa.problemas.length) throw new ErroValidacao(baixa.problemas);
        avisos.push(...baixa.avisos);

        // Tributos da nota pela regra (ou digitados), relendo o que foi gravado: itens, mvto_tributos, IBS/CBS e os totais
        // de cad_nf, com o TOTAL_NF do cálculo (decisões 1 e 5 da etapa 0; os impostos do corpo não são gravados)
        // Só com os itens no corpo: no fluxo antigo (itens gravados depois por POST /prod_notas) a nota ainda está sem itens
        let tributos = null;
        if (dados.itens.length || dados.servicos.servicos.length) {
            try {
                tributos = await tributacaoNota.gravarTributos(nf.codigo, { transaction, ...servicosNaNota.paraTributos(dados.servicos), ibscbsProdutos: new Map(dados.itens.flatMap((item, i) => (item.ibscbs ? [[i + 1, item.ibscbs]] : []))), ...(importacao ? { importados: xmlNaNota.importados(importacao) } : {}) });
            } catch (e) {
                if (!(e instanceof ErroCalculo)) throw e;
                throw new ErroValidacao((e.detalhes && e.detalhes.length ? e.detalhes : [e.message]).map((d) => `Impostos: ${d}`));
            }
            avisos.push(...(tributos.avisos || []));
        }
        if (importacao && tributos && Math.abs(arred(tributos.total) - importacao.nota.totais.vNF) >= 0.01) {
            avisos.push(`O total da nota ficou em R$ ${arred(tributos.total).toFixed(2).replace('.', ',')} e o do XML é R$ ${importacao.nota.totais.vNF.toFixed(2).replace('.', ',')}.`);
        }
        // Depois dos impostos: o item da lista e o NBS da nota são os do XML
        if (nfse) {
            await nfseNaNota.gravarDocumento(nfse.importacao, nf.codigo, transaction);
            const diferente = tributos ? nfseNaNota.avisoDoTotal(nfse.importacao.nota, tributos.total) : '';
            avisos.push(...nfse.avisos, ...(diferente ? [diferente] : []));
        }
        if (tributos && dados.geraFinanceiro && dados.parcelas.length) {
            const somaParcelas = arred(dados.parcelas.reduce((s, p) => s + p.valor, 0));
            const servicosLiquido = dados.servicos.liquido;
            const esperado = servicosLiquido
                ? servicosNaNota.totalParcelas(tributos.total, { transacao: dados.transacao, servicosLiquido, produtosLiquido: arred(dados.itens.reduce((s, i) => s + (i.liquido || 0), 0)) })
                : arred(tributos.total);
            if (Math.abs(somaParcelas - esperado) >= 0.01) {
                avisos.push(`A soma das parcelas (R$ ${somaParcelas.toFixed(2).replace('.', ',')}) é diferente do total da nota calculado com os impostos (R$ ${esperado.toFixed(2).replace('.', ',')}).`);
            }
        }

        // Nota de entrada de compra: a transação configurada para bloquear marca o produto para recálculo (services/precos/bloqueio.js)
        // Quem respondeu que não atualiza o custo médio também não bloqueia o produto (NF.pas l. 32305); o custo manual bloqueia sempre
        const atualizarMedio = precos.notaEntrada.querAtualizarMedio(dados.transacao, corpo.atualizar_custo_medio);
        const bloqueados = !atualizarMedio && precos.notaEntrada.recalculaMedio(dados.transacao)
            ? [] : await precos.bloqueio.marcarPelaNota(dados.itens, dados.transacao, { transaction });

        // Código do fornecedor em cada produto: a próxima nota dele já vem relacionada
        if (importacao) {
            await xmlNaNota.gravarCodigos(importacao, dados.itens, dados.codigoCliFor, transaction);
            avisos.push(...importacao.avisos);
        }

        // Último custo, última compra, fornecedor do produto e custo médio pela regra da transação (depois dos tributos)
        const custos = await precos.notaEntrada.aplicar({
            nota: nf.codigo, itens: dados.itens, transacao: dados.transacao, fornecedor: dados.cliFor === 'F' ? dados.codigoCliFor : 0,
            dataEntrada: cabecalho.dt_saida_entrada, bloqueados, atualizarMedio,
        }, { transaction, usuario: Number(usuarioId) || 0 });
        avisos.push(...custos.avisos);

        const parcelas = dados.geraFinanceiro && !cliente ? await gravarParcelas({ nf, dados, corpo, origemApp, hoje, transaction }) : [];
        if (tributos) nf.total_nf = tributos.total;

        // Cliente: contas a receber, crédito (ou título único) no total da nota, nota de origem devolvida e comissão
        let receber = [];
        let creditoCliente = null;
        let comissoes = null;
        if (cliente) {
            const base = {
                nota: nf.codigo, numero: numeracao.numero, serie: numeracao.serie, plano: dados.centroCusto || 0, filial: dados.filial, depart: cabecalho.depart,
                vendedor: cabecalho.vendedor_id, empresa: cliente.empresa, hoje, c: cliente,
            };
            if (dados.geraFinanceiro && dados.parcelas.length) {
                receber = await clienteNaNota.gravarReceber({
                    ...base, historico: String(corpo.observacoes || '').slice(0, 200), projeto: inteiro(dados.parcelas[0].id_projeto) || 0,
                    parcelas: dados.parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, historico: String(p.historico || '').trim(), tipo_recebimento: clienteNaNota.tipoDaParcela(p, cliente.dest) })),
                }, transaction);
            }
            const total = arred(numero(nf.total_nf) || 0);
            if (cliente.geraCredito !== 'NAO_GERAR' && total > 0) {
                const g = await clienteNaNota.gravarCredito({ ...base, total }, transaction);
                creditoCliente = g.credito;
                receber.push(...g.receber);
                parcelas.push(...g.pagar);
            }
            await clienteNaNota.ligarOrigem(nf.codigo, cliente, transaction);
            if (cliente.devolucaoVenda || String(cliente.tr.COMISSAO || '').toUpperCase() === 'S') {
                comissoes = (await nucleoSaida.gerarComissoes({ notas: [nf.codigo], req, transaction })).resultado;
            }
        }

        // Conta corrente do vendedor: a devolução de venda desfaz o que a nota de origem lançou
        const contaCorrente = await contaCorrenteVendedor.lancar(transaction, { nota: nf.codigo });
        avisos.push(...contaCorrente.avisos);

        // Rateio de cada parcela, na ordem em que os títulos foram gravados
        const rateios = [];
        const titulos = cliente ? receber : parcelas;
        for (const [i, p] of dados.parcelas.entries()) {
            if (!p.rateio || !titulos[i]) continue;
            try {
                rateios.push((await rateio.salvar(transaction, { tipo: cliente ? 'R' : 'P', codigo: titulos[i].codigo, linhas: p.rateio, usuario: Number(usuarioId) || 0 })).log);
            } catch (e) {
                if (!e || !e.status) throw e;
                throw new ErroValidacao([`Rateio da parcela ${i + 1}: ${e.message}`]);
            }
        }
        return { nfse: Boolean(nfse), receber, creditoCliente, comissoes, contaCorrente, rateios, cliente, nf, parcelas, itensGravados: dados.itens.length, servicosGravados: dados.servicos.servicos.length, geraFinanceiro: dados.geraFinanceiro, transacao: dados.transacao, bloqueados, avisos, tributos: tributos ? tributos.totais : null, custos: custos.produtos, chave, pedidos: baixa.pedidos, importacao };
    });
    await nucleoSaida.registrarLogsComissoes(req, gravada.comissoes);
    await contaCorrenteVendedor.registrarLogs(req, gravada.contaCorrente);
    return gravada;
}

module.exports = { gravar, gravarParcelas, conferirDocumento, ordemDeCompra, ErroValidacao, ErroPermissao, ErroChaveRepetida, ErroNumeracao, ErroTetoGastos: tetoGastos.ErroTetoGastos };
