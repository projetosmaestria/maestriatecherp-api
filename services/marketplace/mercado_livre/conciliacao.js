const baixa = require('../../financeiro/baixa');
const casamento = require('./casamento');
const localizacao = require('./localizacao');
const leitor = require('./leitor_liberacoes');
const movimentos = require('./movimentos');
const contas = require('./contas');
const comissoes = require('./comissoes');
const { TIPOS, TARIFAS_PEDIDO, rotulo } = require('./tipos');
const { lerGrupo, ajustarMercadoPago } = require('../gateways/conversao');

const b = baixa.banco;

/*
 * Conciliação marketplace — etapa 2 (arquivo do painel; decisões de 18/11/2026 em docs/conciliacao_marketplace/04_etapa2_arquivo.md).
 *
 * Venda = os movimentos da mesma conta com o mesmo GRUPO (número do pedido do Mercado Livre), de qualquer arquivo. A
 * situação é calculada na hora (classificarVenda, função pura) a partir dos movimentos pendentes, do pedido do SAX e
 * dos títulos; só "Conciliada" (SITUACAO C, com o lote) e "Ignorada" (I) ficam gravadas.
 *
 *   Valor da baixa = bruto + custo de desconto (o que o comprador pagou = valor do título). Quando o título do pedido
 *   está pelo preço cheio (= bruto), o custo de oferecer desconto (coluna E do painel) é a parte do vendedor numa
 *   campanha: o título é baixado pelo bruto e o custo vira título a pagar já baixado com o parâmetro "cupom" (decisão
 *   de 03/12/2026; sem o plano, a venda fica em "Diferença" com o aviso). A escolha é por venda. Tarifa do Mercado Livre /
 *   Mercado Pago, custo de envio, parcelamento e impostos viram títulos a pagar já baixados (baixa.gerarPagamentoBaixado),
 *   com fornecedor, plano, centro de custo e tipo de pagamento dos parâmetros por tipo; na conta movimento do Mercado
 *   Pago fica o líquido (crédito da baixa − débitos das despesas). Data = data de liberação.
 *   Venda devolvida (mediação/devolução no mesmo pedido, líquido zero): não baixa o título. "Conciliar devolução"
 *   (decisões de 03/12/2026) lança na conta do Mercado Pago as linhas do extrato — crédito da venda (plano Venda),
 *   crédito do reembolso das tarifas (plano de cada tarifa) e débito da devolução ao comprador (título a pagar baixado,
 *   plano Devolução) —, que se anulam, e grava o pedido do SAX nos movimentos; título do pedido em aberto só é avisado.
 *   Devolução parcial, venda sem pedido, linhas sem pedido: pendentes para o usuário decidir (vincular a títulos,
 *   lançamento avulso ou ignorar).
 *
 * Tudo que grava passa pelo serviço único de baixa (baixarPeloExtrato, gerarPagamentoBaixado, conta.lancar e o estorno)
 * numa transação por lote (tudo ou nada), com o lote também nas tabelas do desktop (conciliacao_financeiro_marketplace
 * MERCADO_LIVRE + MARKETPLACE_CONTA_ID e os vínculos) e o detalhe para o estorno em marketplace_lancamento.
 */

const SITUACOES = {
    CONCILIAVEL: 'Conciliável',
    DIFERENCA: 'Diferença de valor',
    SEM_PEDIDO: 'Sem pedido no MaestriaTech',
    DEVOLVIDA: 'Devolvida',
    DEVOLUCAO_PARCIAL: 'Devolução parcial',
    JA_BAIXADA: 'Já baixada',
    VERIFICAR: 'Verificar no MaestriaTech',
    OUTROS: 'Outros créditos/débitos',
    CONCILIADA: 'Conciliada',
    IGNORADA: 'Ignorada',
};

// Ações possíveis por situação (a API confere de novo ao gravar)
const ACOES = {
    CONCILIAVEL: ['baixar', 'ignorar', 'vincular'],
    DIFERENCA: ['aceitar_diferenca', 'vincular', 'ignorar'],
    SEM_PEDIDO: ['vincular', 'avulso', 'ignorar'],
    DEVOLVIDA: ['avulso', 'ignorar'], // com a venda e o líquido zero também 'conciliar_devolucao' (classificarVenda)
    DEVOLUCAO_PARCIAL: ['avulso', 'vincular', 'ignorar'],
    JA_BAIXADA: ['ignorar'],
    VERIFICAR: ['vincular', 'avulso', 'ignorar'],
    OUTROS: ['avulso', 'ignorar'],
    CONCILIADA: ['estornar'],
    IGNORADA: ['voltar'],
};

// Despesas da venda: chave do parâmetro, campo do movimento e tipo do vínculo no desktop (conciliacao_mktp_conciliacao_sax.TIPO)
const DESPESAS = [
    { tipo: 'comissao', campo: 'tarifaMarketplace', desktop: 'COMISSAO' },
    { tipo: 'frete', campo: 'tarifaFrete', desktop: 'FRETE' },
    { tipo: 'parcelamento', campo: 'tarifaParcelamento', desktop: 'TARIFA' },
    { tipo: 'impostos', campo: 'impostos', desktop: 'TARIFA' },
];
// Custo de oferecer desconto: despesa só quando o título está pelo preço cheio (classificarVenda); na devolução, o
// reembolso dele é separado como o das tarifas
const DESPESA_CUPOM = { tipo: 'cupom', campo: 'cupomVendedor', desktop: 'DESCONTO' };
// Taxas do pedido que vêm como movimento próprio (Shopee: taxa de serviço, de transação, afiliados): o débito do
// movimento é a despesa do tipo dele (valoresDaVenda). O Mercado Livre não gera esses tipos.
const DESPESAS_PEDIDO = TARIFAS_PEDIDO.map((tipo) => ({ tipo, campo: null, desktop: tipo === 'afiliados' ? 'COMISSAO' : 'TARIFA' }));
const DESPESAS_LANCADAS = [...DESPESAS, DESPESA_CUPOM, ...DESPESAS_PEDIDO];
const DEVOLUCOES = new Set(['devolucao', 'reclamacao', 'chargeback', 'frete_devolucao']);
// Tipos que aparecem nos parâmetros da conta (plano, centro, fornecedor, tipo de pagamento)
const TIPOS_PARAMETRO_ML = ['comissao', 'frete', 'parcelamento', 'impostos', 'cupom', 'venda', 'cobranca', 'credito_avulso', 'devolucao', 'outro'];
const TIPOS_PARAMETRO_SHOPEE = ['comissao', ...TARIFAS_PEDIDO, 'frete', 'impostos', 'cupom', 'venda', 'ajuste', 'devolucao', 'outro'];
// Pagar.me: só tarifa e antecipação (coluna do parcelamento); o Mercado Pago tem o mesmo relatório do Mercado Livre
const TIPOS_PARAMETRO_PAGARME = ['comissao', 'parcelamento', 'venda', 'devolucao', 'outro'];
const TIPOS_PARAMETRO = [...new Set([...TIPOS_PARAMETRO_ML, ...TIPOS_PARAMETRO_SHOPEE])];
/** Tipos dos parâmetros da conta, conforme o marketplace. */
const tiposParametro = (plataforma) => ({ SHOPEE: TIPOS_PARAMETRO_SHOPEE, 'PAGAR.ME': TIPOS_PARAMETRO_PAGARME }[String(plataforma || '').toUpperCase()] || TIPOS_PARAMETRO_ML);
// Nome da carteira do marketplace nas mensagens e históricos
const CARTEIRAS = { SHOPEE: 'carteira da Shopee', 'PAGAR.ME': 'Pagar.me' };
const NOMES = { SHOPEE: 'Shopee', 'PAGAR.ME': 'Pagar.me', MERCADO_PAGO: 'Mercado Pago' };
const carteira = (conta) => CARTEIRAS[String((conta && conta.plataforma) || '').toUpperCase()] || 'Mercado Pago';
const nomeMarketplace = (conta) => NOMES[String((conta && conta.plataforma) || '').toUpperCase()] || 'Mercado Livre';

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const soma = (lista, f) => r2(lista.reduce((s, x) => s + (Number(f(x)) || 0), 0));
const moedaBr = (v) => r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

class ErroConciliacao extends Error {
    constructor(status, mensagem, detalhes) {
        super(mensagem);
        this.status = status;
        this.detalhes = detalhes;
    }
}

/** Linha de marketplace_movimento (DECIMAL vem como texto) → objeto da regra. */
function movimentoDaLinha(l) {
    return {
        id: Number(l.ID), grupo: l.GRUPO || '', tipo: l.TIPO || 'outro', descricao: l.DESCRICAO || '', data: l.DATA_LIBERACAO ? String(l.DATA_LIBERACAO).slice(0, 19) : '',
        pedidoExterno: l.PEDIDO_EXTERNO || '', carrinhoExterno: l.CARRINHO_EXTERNO || '', referenciaExterna: l.REFERENCIA_EXTERNA || '', pagamentoId: l.PAGAMENTO_ID || '',
        valorBruto: r2(l.VALOR_BRUTO), valorCredito: r2(l.VALOR_CREDITO), valorDebito: r2(Math.abs(Number(l.VALOR_DEBITO) || 0)),
        tarifaMarketplace: r2(l.TARIFA_MARKETPLACE), tarifaParcelamento: r2(l.TARIFA_PARCELAMENTO), tarifaFrete: r2(l.TARIFA_FRETE),
        impostos: r2(l.IMPOSTOS), cupomVendedor: r2(l.CUPOM_VENDEDOR), situacao: l.SITUACAO || 'P', motivo: l.MOTIVO || '',
        loteId: l.LOTE_ID ? Number(l.LOTE_ID) : null, pedidoId: l.PEDIDO_ID ? Number(l.PEDIDO_ID) : null,
        titulosVinculados: String(l.TITULOS_VINCULADOS || '').split(',').map(Number).filter((n) => n > 0),
        aceitarDiferenca: l.ACEITAR_DIFERENCA === 'S', arquivoId: l.ARQUIVO_ID ? Number(l.ARQUIVO_ID) : null,
    };
}

/**
 * Agrupa os movimentos por venda: GRUPO (pedido) ou o próprio movimento (M<id>) quando não tem pedido. No Pagar.me o grupo
 * da venda parcelada leva as parcelas recebidas ("<pedido>|2-2/6"): numero é só o pedido e parcelas = { inicio, fim, total }.
 */
function agrupar(lista) {
    const mapa = new Map();
    for (const m of lista) {
        const chave = m.grupo || `M${m.id}`;
        if (!mapa.has(chave)) mapa.set(chave, { chave, ...lerGrupo(m.grupo), movimentos: [] });
        mapa.get(chave).movimentos.push(m);
    }
    for (const g of mapa.values()) g.movimentos.sort((a, b2) => String(a.data).localeCompare(String(b2.data)) || a.id - b2.id);
    return [...mapa.values()];
}

const liquidoDe = (lista) => soma(lista, (m) => m.valorCredito - m.valorDebito);

/** Valores da venda (só os movimentos pendentes): bruto, desconto, valor do título, despesas e líquido. */
function valoresDaVenda(pendentes) {
    const vendas = pendentes.filter((m) => m.tipo === 'venda');
    const bruto = soma(vendas, (m) => m.valorBruto);
    const desconto = soma(vendas, (m) => m.cupomVendedor);
    const despesas = {};
    for (const d of DESPESAS) despesas[d.tipo] = r2(-soma(vendas, (m) => m[d.campo]));
    // Taxas do pedido em movimento próprio (Shopee): só contam junto com a venda
    const taxas = vendas.length ? pendentes.filter((m) => TARIFAS_PEDIDO.includes(m.tipo)) : [];
    for (const m of taxas) despesas[m.tipo] = r2((despesas[m.tipo] || 0) + m.valorDebito - m.valorCredito);
    return {
        vendas, bruto, desconto, valorTitulo: r2(bruto + desconto), despesas,
        totalDespesas: r2(Object.values(despesas).reduce((s, v) => s + v, 0)),
        liquidoVenda: liquidoDe([...vendas, ...taxas]), liquido: liquidoDe(pendentes),
    };
}

const pendente = (m) => m.situacao === 'P' || m.situacao === 'D';

/**
 * Lançamentos da venda devolvida com líquido zero na conta do Mercado Pago (função pura), um por linha do extrato:
 *   - liberação da venda: crédito do líquido liberado, parâmetro "venda";
 *   - devolução de dinheiro (reembolso de tarifa e frete): crédito separado por tarifa (parâmetro de cada uma); o que
 *     sobrar, parâmetro "devolucao";
 *   - mediação/reclamação/devolução com débito: débito, parâmetro "devolucao" (título a pagar baixado);
 *   - reservas de disputa (entram e saem sem aparecer no extrato): só o saldo delas, se sobrar, como devolução.
 * → [{ movimento, data, natureza: 'C'|'D', parametro, valor, texto }]
 */
function lancamentosDaDevolucao(venda) {
    const itens = [];
    let reserva = 0;
    let reservaMov = null;
    const item = (m, natureza, parametro, valor, texto) => itens.push({ movimento: m.id, data: String(m.data || '').slice(0, 10), natureza, parametro, valor: r2(valor), texto });
    for (const m of venda.movimentos.filter(pendente)) {
        const liquido = r2(m.valorCredito - m.valorDebito);
        if (!liquido) continue;
        if (m.tipo === 'reserva') {
            reserva = r2(reserva + liquido);
            reservaMov = reservaMov || m;
        } else if (liquido < 0 && TARIFAS_PEDIDO.includes(m.tipo)) {
            item(m, 'D', m.tipo, -liquido, TIPOS[m.tipo].rotulo);
        } else if (liquido < 0) {
            item(m, 'D', 'devolucao', -liquido, `Devolução ao comprador (${m.descricao || (TIPOS[m.tipo] || TIPOS.devolucao).rotulo})`);
        } else if (m.tipo === 'venda') {
            item(m, 'C', 'venda', liquido, 'Venda (liberação do pagamento)');
        } else {
            let resto = liquido;
            for (const d of DESPESAS_LANCADAS) {
                const tarifa = r2(m[d.campo]);
                if (tarifa > 0 && tarifa <= resto) {
                    item(m, 'C', d.tipo, tarifa, `Reembolso - ${(TIPOS[d.tipo] || TIPOS.outro).rotulo}`);
                    resto = r2(resto - tarifa);
                }
            }
            if (resto > 0) item(m, 'C', 'devolucao', resto, 'Reembolso da devolução');
        }
    }
    if (reserva) item(reservaMov, reserva > 0 ? 'C' : 'D', 'devolucao', Math.abs(reserva), 'Reserva de disputa');
    return itens;
}

/** O que falta nos parâmetros para conciliar a devolução (lista de textos; vazia = pode conciliar). */
function pendenciasDaDevolucao(venda, conta, params) {
    const faltam = [];
    if (!(Number(conta.conta_movimento_id) > 0)) faltam.push(`a conta movimento do ${carteira(conta)} (cadastro da conta)`);
    const usados = new Map();
    for (const x of venda.lancamentos_devolucao || []) usados.set(x.parametro, usados.get(x.parametro) || x.natureza === 'D');
    for (const [tipo, debito] of usados) {
        const p = params[tipo];
        const n = [];
        if (!p.plano) n.push('plano financeiro');
        if (debito && !p.fornecedor) n.push('fornecedor');
        if (debito && !p.tipo_pagamento) n.push('tipo de pagamento');
        if (n.length) faltam.push(`${p.rotulo}: ${n.join(', ')}`);
    }
    return faltam;
}

// Recebimento de parte das parcelas sem título correspondente: sem "aceitar diferença" e sem baixa parcial
const ACOES_PARCELA = ['vincular', 'avulso', 'ignorar'];
const textoParcelas = (p) => (p.inicio === p.fim ? `da parcela ${p.inicio} de ${p.total}` : `das parcelas ${p.inicio} a ${p.fim} de ${p.total}`);

/**
 * Situação de uma venda (função pura). grupo: { chave, numero, movimentos }; pedidos: saída de
 * localizacao.pedidosPorNumero; titulosManuais: Map chave → títulos (localizacao.titulosPorCodigo).
 * Devolve o grupo com situacao, motivo, valores, pedido, títulos, baixas (proposta) e ações.
 */
function classificarVenda(grupo, { pedidos = [], titulosManuais = new Map(), empresaId, empresas, tolerancia = 0.05, descontoComoDespesa = true, plataforma = '' } = {}) {
    const tol = Math.max(0, r2(tolerancia));
    const aceitas = casamento.empresasAceitas(empresaId, empresas);
    const daConta = (p) => aceitas.has(Number(p.filial)) && String(p.situacao || '').toUpperCase() !== 'CA';
    const movs = grupo.movimentos;
    const naCarteira = `n${plataforma === 'SHOPEE' ? 'a' : 'o'} ${carteira({ plataforma })}`;
    const marketplace = nomeMarketplace({ plataforma });
    const parcelas = grupo.parcelas || null;
    const pendentes = movs.filter((m) => m.situacao === 'P' || m.situacao === 'D');
    const conciliados = movs.filter((m) => m.situacao === 'C');
    const ignorados = movs.filter((m) => m.situacao === 'I');
    const base = movs.length ? movs : [];
    const v = valoresDaVenda(pendentes.length ? pendentes : base.filter((m) => m.situacao !== 'E'));
    const datas = movs.map((m) => m.data).filter(Boolean).sort();
    const principal = (v.vendas[0] || pendentes[0] || movs[0] || {});
    // Pedido do número (para mostrar também nas vendas conciliadas, devolvidas...): o único ou o das empresas da conta não cancelado
    const candidatos = grupo.numero ? pedidos.filter((p) => [p.numero, ...(p.numeros || [])].some((n) => String(n || '').trim() === grupo.numero)) : [];
    const doNumero = candidatos.length === 1 ? candidatos[0]
        : (candidatos.filter(daConta).length === 1 ? candidatos.find(daConta) : null);
    const resumoDe = (p) => (p ? { id: p.id, numero: p.numero, situacao: p.situacao, cliente: p.cliente, cliente_nome: p.clienteNome, vendedor: p.vendedor, fulfillment: p.fulfillment, filial: p.filial } : null);
    // Recebimento de parte das parcelas, com um título para cada uma: mostra só os títulos dele
    const doPedido = doNumero ? doNumero.titulos || [] : [];
    const titulosDaVenda = parcelas && doPedido.length === parcelas.total ? [...doPedido].sort(casamento.ordemTitulos).slice(parcelas.inicio - 1, parcelas.fim) : doPedido;
    const saida = {
        chave: grupo.chave, numero: grupo.numero, parcelas, tipo: principal.tipo || 'outro', tipo_texto: rotulo(principal.tipo, plataforma),
        descricao: principal.descricao || '', referencia: principal.referenciaExterna || '', data: datas[datas.length - 1] || '', data_inicial: datas[0] || '',
        valor_bruto: v.bruto, desconto: v.desconto, valor_titulo: v.valorTitulo, despesas: v.despesas, total_despesas: v.totalDespesas,
        liquido: v.liquido, movimentos: movs, pedido: resumoDe(doNumero), titulos: titulosDaVenda, baixas: [], gerar_titulo: false, diferenca: 0,
        vinculo_manual: movs.some((m) => m.titulosVinculados.length), aceitar_diferenca: pendentes.some((m) => m.aceitarDiferenca),
        lotes: [...new Set(conciliados.map((m) => m.loteId).filter(Boolean))], motivo: '',
    };
    const fim = (situacao, motivo, extra = {}) => ({ ...saida, ...extra, situacao, situacao_texto: SITUACOES[situacao], motivo, acoes: extra.acoes || ACOES[situacao] || [] });

    if (!pendentes.length) {
        if (conciliados.length) return fim('CONCILIADA', `Conciliada no lote ${saida.lotes.join(', ')}.`);
        return fim('IGNORADA', (ignorados[0] && ignorados[0].motivo) || 'Ignorada pelo usuário.');
    }
    const temDevolucao = pendentes.some((m) => DEVOLUCOES.has(m.tipo));
    if (conciliados.length) {
        // Débitos/créditos que chegaram depois da conciliação da venda (decisão 9: a baixa não é desfeita)
        return fim(temDevolucao ? 'DEVOLVIDA' : 'OUTROS', `A venda já foi conciliada no lote ${saida.lotes.join(', ')}; estes movimentos chegaram depois${temDevolucao ? ' (devolução): trate a devolução no MaestriaTech ou lance o valor como avulso' : ''}.`);
    }
    if (!grupo.numero) {
        const t = principal.tipo;
        const motivo = t === 'credito_avulso' ? 'Crédito sem referência: lance como crédito na conta com o plano escolhido.'
            : t === 'cobranca' ? `Cobrança do ${marketplace}: lance como título a pagar já baixado.`
                : t === 'saque' ? 'Saque para o banco: lance como transferência para a conta do saque.'
                    : `${rotulo(t, plataforma)}: lance como avulso ou ignore.`;
        return fim('OUTROS', motivo);
    }
    if (temDevolucao) {
        if (Math.abs(v.liquido) <= tol) {
            const lancamentos = v.vendas.length ? lancamentosDaDevolucao(grupo) : [];
            if (!lancamentos.length) return fim('DEVOLVIDA', `A venda foi devolvida (o líquido do pedido ${naCarteira} é zero): o título não é baixado e as tarifas não são lançadas. Trate a devolução ou o cancelamento no MaestriaTech.`);
            const abertos = (saida.titulos || []).filter((x) => !x.baixado && r2(x.saldo ?? x.valor) > 0);
            const aviso = abertos.length
                ? `O pedido ${saida.pedido.id} tem título a receber em aberto (${abertos.map((x) => x.documento || x.id).join(', ')}): faça a devolução ou o cancelamento no MaestriaTech.`
                : '';
            const doPedido = saida.pedido ? ` (pedido ${saida.pedido.id} no MaestriaTech${String(saida.pedido.situacao || '').toUpperCase() === 'CA' ? ', cancelado' : ''})` : '';
            return fim('DEVOLVIDA', `A venda foi devolvida${doPedido}: o líquido ${naCarteira} é zero e o título não é baixado. "Conciliar devolução" lança na conta movimento a venda, o reembolso das tarifas e a devolução ao comprador, como no extrato.${aviso ? ` ${aviso}` : ''}`,
                { acoes: ['conciliar_devolucao', ...ACOES.DEVOLVIDA], lancamentos_devolucao: lancamentos, aviso });
        }
        if (!v.vendas.length) return fim('DEVOLVIDA', `Só há devolução deste pedido no período (líquido de R$ ${moedaBr(v.liquido)}): trate a devolução no MaestriaTech ou lance o valor como avulso.`);
        return fim('DEVOLUCAO_PARCIAL', `Devolução parcial: o comprador recebeu parte do dinheiro de volta (líquido de R$ ${moedaBr(v.liquido)}). Nada é baixado automaticamente: vincule a títulos, lance como avulso ou ignore.`);
    }
    if (!v.vendas.length) return fim('OUTROS', 'Movimentos do pedido sem a liberação da venda no período.');
    if (Object.values(v.despesas).some((x) => x < 0)) return fim('VERIFICAR', 'O relatório traz tarifa positiva (crédito) nesta venda: confira antes de baixar.');
    if (Math.abs(r2(v.valorTitulo - v.totalDespesas) - v.liquidoVenda) > 0.01) {
        return fim('VERIFICAR', `O líquido liberado (R$ ${moedaBr(v.liquidoVenda)}) não fecha com o bruto, o desconto e as tarifas (R$ ${moedaBr(v.valorTitulo - v.totalDespesas)}).`);
    }

    const manuais = titulosManuais.get(grupo.chave);
    const aceitar = saida.aceitar_diferenca;
    const parcial = !!parcelas && !(parcelas.inicio === 1 && parcelas.fim === parcelas.total);
    const deTitulos = (titulos, pedido) => {
        const r = casamento.distribuir(v.valorTitulo, titulos, aceitar ? Number.POSITIVE_INFINITY : tol);
        const extra = { pedido, titulos, baixas: r.baixas, diferenca: r.diferenca, valor_aberto: r.valorAberto };
        // Parte das parcelas contra um título maior: aceitar a diferença daria como desconto as parcelas que ainda vêm
        if (parcial && !pedido && r.diferenca < -tol) return fim('DIFERENCA', `Este recebimento é ${textoParcelas(parcelas)} e o título vinculado é maior (faltam R$ ${moedaBr(-r.diferenca)}). Vincule o título desta parcela, lance como avulso ou ignore.`, { ...extra, acoes: ACOES_PARCELA });
        if (titulos.length && titulos.every((t) => t.baixado || r2(t.saldo) <= 0)) return fim('JA_BAIXADA', 'Os títulos desta venda já estão baixados (baixa feita fora da conciliação): marque como tratada.', extra);
        const custo = r2(-v.desconto);
        if (r.situacao !== 'CASADO' && !aceitar && custo > 0) {
            // Título pelo preço cheio: o custo de oferecer desconto é despesa do vendedor, não abatimento do título
            const cheio = casamento.distribuir(v.bruto, titulos, tol);
            if (cheio.situacao === 'CASADO') {
                const aviso = `O título está pelo preço cheio (R$ ${moedaBr(v.bruto)}): o custo de oferecer desconto (R$ ${moedaBr(custo)}) é do vendedor`;
                if (!descontoComoDespesa) {
                    return fim('DIFERENCA', `${aviso}. Para lançá-lo como despesa, preencha o plano de "Custo de oferecer desconto" em Contas e parâmetros; ou aceite a diferença como desconto no título.`,
                        { ...extra, aviso_parametro: 'cupom' });
                }
                const despesas = { ...v.despesas, cupom: custo };
                return fim('CONCILIAVEL', `Pronta para baixar. ${aviso} e vira título a pagar já pago.${cheio.motivo ? ` ${cheio.motivo}` : ''}`, {
                    pedido, titulos, baixas: cheio.baixas, diferenca: cheio.diferenca, valor_aberto: cheio.valorAberto,
                    valor_titulo: v.bruto, despesas, total_despesas: r2(v.totalDespesas + custo), desconto_como_despesa: true,
                });
            }
        }
        if (r.situacao === 'CASADO') {
            const nota = aceitar && r.diferenca ? ` Diferença de R$ ${moedaBr(Math.abs(r.diferenca))} aceita (${r.diferenca > 0 ? 'acréscimo' : 'desconto'}).` : (r.motivo ? ` ${r.motivo}` : '');
            return fim('CONCILIAVEL', `Pronta para baixar.${nota}`, extra);
        }
        return fim('DIFERENCA', `${r.motivo} Decida: aceitar a diferença (desconto ou acréscimo), vincular outros títulos ou ignorar.`, extra);
    };
    if (manuais) return deTitulos(manuais, null);

    const r = casamento.casar([{ id: grupo.chave, tipo: 'venda', pedidoExterno: grupo.numero, valorBruto: v.valorTitulo }], pedidos, { empresaId, empresas, tolerancia: tol });
    const g = r.grupos[0];
    const pedido = g && g.pedidoId ? pedidos.find((p) => p.id === g.pedidoId) : null;
    const resumoPedido = resumoDe(pedido);
    if (!g) return fim('SEM_PEDIDO', 'Pedido não encontrado no SAX.', { pedido: null, titulos: [] });
    switch (g.situacao) {
        case 'CASADO':
        case 'DIVERGENTE': {
            if (!parcial) return deTitulos(pedido.titulos, resumoPedido);
            // Venda parcelada recebida em partes: cada recebimento baixa as parcelas dele (títulos na ordem das parcelas)
            const emOrdem = [...pedido.titulos].sort(casamento.ordemTitulos);
            if (emOrdem.length === parcelas.total) return deTitulos(emOrdem.slice(parcelas.inicio - 1, parcelas.fim), resumoPedido);
            const qtd = emOrdem.length === 1 ? 'um título só' : `${emOrdem.length} títulos`;
            return fim('DIFERENCA', `Este recebimento é ${textoParcelas(parcelas)}, mas o pedido ${resumoPedido.id} tem ${qtd} no MaestriaTech: não há um título para cada parcela. Vincule o título certo, lance como avulso ou ignore.`,
                { pedido: resumoPedido, titulos: pedido.titulos, diferenca: g.diferenca, acoes: ACOES_PARCELA });
        }
        case 'FULL_SEM_TITULO':
            return fim('CONCILIAVEL', 'Venda do Full sem título a receber: ao baixar, o título é gerado e baixado na hora.', { pedido: resumoPedido, gerar_titulo: true });
        case 'BAIXADO':
            return fim('JA_BAIXADA', g.motivo, { pedido: resumoPedido, titulos: pedido.titulos });
        case 'SEM_VENDA':
        case 'SEM_NUMERO':
            return fim('SEM_PEDIDO', `Nenhum pedido do MaestriaTech com o número ${grupo.numero}: vincule a um título em aberto, lance como receita avulsa ou deixe para depois.`, { pedido: null, titulos: [] });
        case 'SEM_VALOR':
            return fim('DEVOLVIDA', g.motivo, { pedido: resumoPedido });
        default:
            return fim('VERIFICAR', g.motivo, { pedido: resumoPedido, titulos: pedido ? pedido.titulos : [] });
    }
}

// ---------------------------------------------------------------- banco

const PRI = () => b.PRI();
const agora = () => `${b.agora().data} ${b.agora().hora}`;

async function tolerancia(conta, t) {
    if (conta.tolerancia !== null && conta.tolerancia !== undefined && conta.tolerancia !== '') return r2(conta.tolerancia);
    const [p] = await b.consultar(`SELECT marketplace_tolerancia AS tol FROM ${PRI()}.empresa_parametros WHERE empresa_id = :e LIMIT 1`, { e: conta.empresa_id }, t)
        .catch(() => []);
    return p && p.tol !== null && p.tol !== undefined ? r2(p.tol) : 0.05;
}

/** Parâmetros por tipo (conta sobrepõe a empresa); fornecedor e tipo de pagamento caem nos da conta. */
async function parametros(conta, t) {
    const linhas = await b.consultar(`SELECT CONTA_ID AS conta, TIPO AS tipo, PLANO_FINANCEIRO_ID AS plano, CENTRO_CUSTO_ID AS centro,
            FORNECEDOR_ID AS fornecedor, TIPO_PAGAMENTO_ID AS tipo_pagamento
          FROM ${PRI()}.marketplace_parametro WHERE EMPRESA_ID = :e AND CONTA_ID IN (0, :c) ORDER BY CONTA_ID`, { e: conta.empresa_id, c: conta.id }, t);
    const mapa = {};
    for (const l of linhas) mapa[l.tipo] = { ...(mapa[l.tipo] || {}), ...Object.fromEntries(Object.entries(l).filter(([, x]) => x !== null)) };
    const saida = {};
    for (const tipo of tiposParametro(conta.plataforma)) {
        const p = mapa[tipo] || {};
        saida[tipo] = {
            tipo, rotulo: rotulo(tipo, conta.plataforma), plano: Number(p.plano) || 0, centro: Number(p.centro) || 0,
            fornecedor: Number(p.fornecedor) || Number(conta.fornecedor_id) || 0, tipo_pagamento: Number(p.tipo_pagamento) || Number(conta.tipo_pagamento_id) || 0,
            fornecedor_proprio: Number(p.fornecedor) || 0, tipo_pagamento_proprio: Number(p.tipo_pagamento) || 0,
        };
    }
    return saida;
}

/** O que falta nos parâmetros para baixar a venda (lista de textos; vazia = pode baixar). */
function pendenciasDaBaixa(venda, conta, params) {
    const faltam = [];
    if (!(Number(conta.conta_movimento_id) > 0)) faltam.push(`a conta movimento do ${carteira(conta)} (cadastro da conta)`);
    for (const d of DESPESAS_LANCADAS) {
        if (!(venda.despesas[d.tipo] > 0)) continue;
        const p = params[d.tipo] || { rotulo: rotulo(d.tipo, conta.plataforma) };
        const n = [];
        if (!p.plano) n.push('plano financeiro');
        if (!p.fornecedor) n.push('fornecedor');
        if (!p.tipo_pagamento) n.push('tipo de pagamento');
        if (n.length) faltam.push(`${p.rotulo}: ${n.join(', ')}`);
    }
    if (venda.gerar_titulo && !params.venda.plano) faltam.push('Venda (Full sem título): plano financeiro do título gerado');
    return faltam;
}

const COLUNAS_MOV = `ID, GRUPO, TIPO, DESCRICAO, DATE_FORMAT(DATA_LIBERACAO, '%Y-%m-%d %H:%i:%s') AS DATA_LIBERACAO, PEDIDO_EXTERNO, CARRINHO_EXTERNO,
    REFERENCIA_EXTERNA, PAGAMENTO_ID, VALOR_BRUTO, VALOR_CREDITO, VALOR_DEBITO, TARIFA_MARKETPLACE, TARIFA_PARCELAMENTO, TARIFA_FRETE, IMPOSTOS,
    CUPOM_VENDEDOR, SITUACAO, MOTIVO, LOTE_ID, PEDIDO_ID, TITULOS_VINCULADOS, ACEITAR_DIFERENCA, ARQUIVO_ID`;

/** Movimentos da conta no período (e os de outras datas das mesmas vendas) ou só das vendas pedidas. */
async function carregarMovimentos(conta, { inicio, fim, chaves = null, travar = false }, t) {
    let linhas;
    const trava = travar ? 'FOR UPDATE' : '';
    if (chaves) {
        const grupos = chaves.filter((c) => !/^M\d+$/.test(c));
        const ids = chaves.filter((c) => /^M\d+$/.test(c)).map((c) => Number(c.slice(1)));
        const cond = [];
        if (grupos.length) cond.push('GRUPO IN (:grupos)');
        if (ids.length) cond.push("(ID IN (:ids) AND GRUPO = '')");
        if (!cond.length) return [];
        linhas = await b.consultar(`SELECT ${COLUNAS_MOV} FROM ${PRI()}.marketplace_movimento WHERE CONTA_ID = :conta AND FONTE = 'LIBERACAO' AND (${cond.join(' OR ')}) ORDER BY ID ${trava}`,
            { conta: conta.id, grupos, ids }, t);
    } else {
        const periodo = await b.consultar(`SELECT ${COLUNAS_MOV} FROM ${PRI()}.marketplace_movimento
              WHERE CONTA_ID = :conta AND FONTE = 'LIBERACAO' AND DATA_LIBERACAO >= :inicio AND DATA_LIBERACAO < DATE_ADD(:fim, INTERVAL 1 DAY) ORDER BY ID`,
        { conta: conta.id, inicio, fim }, t);
        const grupos = [...new Set(periodo.map((l) => l.GRUPO).filter(Boolean))];
        const ids = new Set(periodo.map((l) => l.ID));
        const outros = grupos.length ? await b.consultar(`SELECT ${COLUNAS_MOV} FROM ${PRI()}.marketplace_movimento
              WHERE CONTA_ID = :conta AND FONTE = 'LIBERACAO' AND GRUPO IN (:grupos)`, { conta: conta.id, grupos }, t) : [];
        linhas = [...periodo, ...outros.filter((l) => !ids.has(l.ID))];
    }
    return linhas.map(movimentoDaLinha);
}

/** Vendas classificadas (listagem e baixa). */
async function montarVendas(conta, filtro, t) {
    const lista = await carregarMovimentos(conta, filtro, t);
    const grupos = agrupar(lista);
    const numeros = grupos.map((g) => g.numero).filter(Boolean);
    const pedidos = await localizacao.pedidosPorNumero(numeros, { transaction: t });
    const manuais = new Map();
    const comVinculo = grupos.filter((g) => g.movimentos.some((m) => m.titulosVinculados.length && m.situacao !== 'C'));
    if (comVinculo.length) {
        const todos = await localizacao.titulosPorCodigo(comVinculo.flatMap((g) => g.movimentos.flatMap((m) => m.titulosVinculados)), { transaction: t });
        for (const g of comVinculo) {
            const ids = new Set(g.movimentos.flatMap((m) => m.titulosVinculados));
            manuais.set(g.chave, todos.filter((x) => ids.has(Number(x.id))));
        }
    }
    const tol = await tolerancia(conta, t);
    const params = await parametros(conta, t);
    const descontoComoDespesa = !!params.cupom && params.cupom.plano > 0;
    const vendas = grupos.map((g) => {
        const v = classificarVenda(g, { pedidos, titulosManuais: manuais, empresaId: conta.empresa_id, empresas: contas.empresasDaConta(conta), tolerancia: tol, descontoComoDespesa, plataforma: conta.plataforma });
        if (v.situacao === 'CONCILIAVEL') v.pendencias = pendenciasDaBaixa(v, conta, params);
        else if (v.acoes.includes('conciliar_devolucao')) v.pendencias = pendenciasDaDevolucao(v, conta, params);
        return v;
    });
    return { vendas, tolerancia: tol, parametros: params };
}

/** Resumo do período: arquivos importados (conferência) e totais por situação. */
async function listar(conta, { inicio, fim }) {
    const { vendas, tolerancia: tol, parametros: params } = await montarVendas(conta, { inicio, fim }, null);
    // Pagar.me e Mercado Pago recebem da loja própria: o pedido não tem comissão de marketplace para comparar
    const conferirComissoes = contas.porChave(conta.plataforma) ? false : await comissoes.conferir(vendas, tol);
    const arquivos = await b.consultar(`SELECT ID AS id, NOME_ARQUIVO AS nome, LAYOUT AS layout, NUMERO_CONTA AS numero_conta,
            DATE_FORMAT(DATA_INICIAL, '%Y-%m-%d %H:%i:%s') AS data_inicial, DATE_FORMAT(DATA_FINAL, '%Y-%m-%d %H:%i:%s') AS data_final,
            SALDO_INICIAL AS saldo_inicial, SALDO_FINAL AS saldo_final, SALDO_CALCULADO AS saldo_calculado, CONFERE AS confere,
            TOTAL_CREDITOS AS creditos, TOTAL_DEBITOS AS debitos, QTD_LINHAS AS linhas, QTD_NOVAS AS novas, AVISOS AS avisos,
            DATE_FORMAT(IMPORTADO_EM, '%Y-%m-%d %H:%i:%s') AS importado_em, IMPORTADO_POR AS importado_por
          FROM ${PRI()}.marketplace_arquivo WHERE CONTA_ID = :conta AND FONTE = 'LIBERACAO'
           AND (DATA_INICIAL IS NULL OR DATA_INICIAL < DATE_ADD(:fim, INTERVAL 1 DAY)) AND (DATA_FINAL IS NULL OR DATA_FINAL >= :inicio)
         ORDER BY DATA_INICIAL, ID`, { conta: conta.id, inicio, fim });
    const totais = {};
    for (const s of Object.keys(SITUACOES)) totais[s] = { quantidade: 0, valor: 0, liquido: 0 };
    for (const v of vendas) {
        totais[v.situacao].quantidade++;
        totais[v.situacao].valor = r2(totais[v.situacao].valor + v.valor_titulo);
        totais[v.situacao].liquido = r2(totais[v.situacao].liquido + v.liquido);
    }
    return {
        vendas: vendas.map((v) => ({ ...v, movimentos: v.movimentos.map((m) => movimentoParaTela(m, conta.plataforma)) })), totais, tolerancia: tol, parametros: params,
        arquivos: arquivos.map((a) => ({ ...a, avisos: (() => { try { return JSON.parse(a.avisos || '[]'); } catch (e) { return []; } })() })),
        situacoes: SITUACOES, conferir_comissoes: conferirComissoes,
    };
}

const movimentoParaTela = (m, plataforma) => ({
    id: m.id, data: m.data, tipo: m.tipo, tipo_texto: rotulo(m.tipo, plataforma), descricao: m.descricao, referencia: m.referenciaExterna,
    pedido: m.pedidoExterno, valor_bruto: m.valorBruto, desconto: m.cupomVendedor, tarifa: m.tarifaMarketplace, frete: m.tarifaFrete,
    parcelamento: m.tarifaParcelamento, impostos: m.impostos, credito: m.valorCredito, debito: m.valorDebito, situacao: m.situacao, lote: m.loteId,
});

// ---------------------------------------------------------------- importação

/**
 * Importa o arquivo do relatório de liberações (CSV/XLSX, inglês ou português) para a conta. Avisa (409 outra_conta)
 * quando o número da conta do nome do arquivo é de outra conta, a menos que o usuário confirme. Os movimentos pendentes
 * do período do arquivo são substituídos pelos dele (movimentos.gravar, "Substituição ao reimportar"), em qualquer
 * formato; recusa (409 duplicaria) só quando o arquivo traz com outra chave um movimento conciliado, ignorado ou com
 * lote do período (movimentos.protegidosDuplicariam).
 */
async function importar(conta, { buffer, nome, usuarioId, confirmarOutraConta = false, origem = 'ARQUIVO' }) {
    let lido;
    try {
        lido = leitor.lerArquivo(buffer, nome);
    } catch (erro) {
        if (erro instanceof leitor.ErroLeitura) throw new ErroConciliacao(422, erro.message);
        throw erro;
    }
    if (!lido.movimentos.length) throw new ErroConciliacao(422, 'O arquivo não tem nenhum movimento.');
    if (conta.plataforma === 'MERCADO_PAGO') lido.movimentos = ajustarMercadoPago(lido.movimentos);
    const numeroConta = String(conta.usuario_externo_id || '').trim();
    if (lido.numeroConta && numeroConta && lido.numeroConta !== numeroConta && !confirmarOutraConta) {
        throw new ErroConciliacao(409, `O nome do arquivo é da conta ${lido.numeroConta}, mas a conta escolhida é a ${numeroConta} (${conta.apelido || 'sem nome'}). Confira se escolheu a conta certa.`, { codigo: 'outra_conta', numero_arquivo: lido.numeroConta });
    }
    const db = require('../../../databases/sq_principal');
    const t = await db.transaction();
    try {
        // Os movimentos pendentes do período são substituídos pelos do arquivo (movimentos.js). Os que não podem ser
        // trocados (conciliados, ignorados ou com lote) ficam; o arquivo só é recusado se trouxer algum deles com outra
        // chave (outro formato com descrição diferente, valor mudado), porque ele seria duplicado.
        const duplicariam = lido.periodo.inicio
            ? await movimentos.protegidosDuplicariam({ contaId: conta.id, inicio: lido.periodo.inicio, fim: lido.periodo.fim, movimentos: lido.movimentos }, t) : [];
        if (duplicariam.length) {
            const pedidos = [...new Set(duplicariam.map((x) => x.grupo || `movimento ${x.id}`))];
            const lista = pedidos.slice(0, 10).join(', ') + (pedidos.length > 10 ? ` e mais ${pedidos.length - 10}` : '');
            throw new ErroConciliacao(409, `Neste arquivo (${leitor.NOMES_LAYOUT[lido.layout]}), ${duplicariam.length} movimento(s) já conciliado(s), ignorado(s) ou com lote vêm diferentes do que foi importado antes e seriam duplicados: ${lista}. Confira se o arquivo é desta conta e deste período, ou estorne/volte a considerar essas vendas antes de importar.`, { codigo: 'duplicaria', pedidos });
        }
        const r = await movimentos.gravar({
            contaId: conta.id, empresaId: conta.empresa_id, fonte: 'LIBERACAO', origem, usuarioId, movimentos: lido.movimentos,
            substituir: lido.periodo.inicio ? { inicio: lido.periodo.inicio, fim: lido.periodo.fim } : null,
            arquivo: {
                nome, conteudo: buffer, inicio: lido.periodo.inicio, fim: lido.periodo.fim, saldoInicial: lido.conferencia.saldoInicial,
                saldoFinal: lido.conferencia.saldoFinal, avisos: lido.avisos, layout: lido.layout, numeroConta: lido.numeroConta,
                saldoCalculado: lido.conferencia.calculado, confere: lido.conferencia.confere,
            },
        }, t);
        await t.commit();
        const tiposLidos = {};
        for (const m of lido.movimentos) tiposLidos[m.tipo] = (tiposLidos[m.tipo] || 0) + 1;
        return { ...r, conferencia: lido.conferencia, avisos: lido.avisos, periodo: lido.periodo, layout: lido.layout, numero_conta: lido.numeroConta, tipos: tiposLidos };
    } catch (erro) {
        await t.rollback().catch(() => null);
        throw erro;
    }
}

// ---------------------------------------------------------------- gravações

async function inserirLote(t, conta, params, { usuarioId }) {
    const p = (tipo, campo) => (params[tipo] && params[tipo][campo]) || null;
    return b.inserir(`INSERT INTO ${PRI()}.conciliacao_financeiro_marketplace
            (MARKETPLACE, DATA_PROCESSAMENTO, USUARIO_ID, DATA_CONCILIACAO, CONTA_CORRENTE_BAIXA_ID,
             EMPRESA_COMISSAO_ID, FORNECEDOR_COMISSAO_ID, PLANO_FINANCEIRO_COMISSAO_ID, CENTRO_CUSTO_COMISSAO_ID, TIPO_PAGAMENTO_COMISSAO_ID, CONTA_CORRENTE_COMISSAO_ID,
             EMPRESA_TARIFAS_ID, FORNECEDOR_TARIFAS_ID, PLANO_FINANCEIRO_TARIFAS_ID, CENTRO_CUSTO_TARIFAS_ID, TIPO_PAGAMENTO_TARIFAS_ID, CONTA_CORRENTE_TARIFAS_ID,
             EMPRESA_FRETE_ID, FORNECEDOR_FRETE_ID, PLANO_FINANCEIRO_FRETE_ID, CENTRO_CUSTO_FRETE_ID, TIPO_PAGAMENTO_FRETE_ID, CONTA_CORRENTE_FRETE_ID,
             MARKETPLACE_CONTA_ID)
        VALUES (:marketplace, :agora, :usuario, :hoje, :conta,
             :empresa, :fc, :pc, :cc, :tc, :conta, :empresa, :ft, :pt, :ct, :tt, :conta, :empresa, :ff, :pf, :cf, :tf, :conta, :mkt)`, {
        marketplace: conta.plataforma || 'MERCADO_LIVRE', agora: agora(), usuario: Number(usuarioId) || 0, hoje: b.agora().data, conta: Number(conta.conta_movimento_id) || null, empresa: conta.empresa_id,
        fc: p('comissao', 'fornecedor'), pc: p('comissao', 'plano'), cc: p('comissao', 'centro'), tc: p('comissao', 'tipo_pagamento'),
        ft: p('parcelamento', 'fornecedor'), pt: p('parcelamento', 'plano'), ct: p('parcelamento', 'centro'), tt: p('parcelamento', 'tipo_pagamento'),
        ff: p('frete', 'fornecedor'), pf: p('frete', 'plano'), cf: p('frete', 'centro'), tf: p('frete', 'tipo_pagamento'), mkt: conta.id,
    }, t);
}

async function registrarLancamento(t, { lote, conta, grupo, movimento, tipo, despesaTipo = '', receber = null, pagar = null, mv = null, valor = 0, ajustes = '', usuarioId }) {
    return b.inserir(`INSERT INTO ${PRI()}.marketplace_lancamento
            (LOTE_ID, CONTA_ID, EMPRESA_ID, GRUPO, MOVIMENTO_ID, TIPO, DESPESA_TIPO, CONTA_RECEBER_ID, CONTA_PAGAR_ID, MV_CONTA_ID, VALOR, AJUSTES, CRIADO_EM, CRIADO_POR)
        VALUES (:lote, :conta, :empresa, :grupo, :movimento, :tipo, :despesaTipo, :receber, :pagar, :mv, :valor, :ajustes, :agora, :usuario)`, {
        lote, conta: conta.id, empresa: conta.empresa_id, grupo: String(grupo).slice(0, 40), movimento: movimento || null, tipo, despesaTipo,
        receber, pagar, mv, valor: r2(valor), ajustes: ajustes ? JSON.stringify(ajustes).slice(0, 255) : '', agora: agora(), usuario: Number(usuarioId) || 0,
    }, t);
}

async function vinculoDesktop(t, { lote, mv, tipo, movimento }) {
    if (!(Number(mv) > 0)) return;
    await b.executar(`INSERT INTO ${PRI()}.conciliacao_mktp_conciliacao_sax (CONCILIACAO_ID, CONCILIACAO_FINANCEIRO_MKTP_ID, TIPO, MARKETPLACE_MOVIMENTO_ID)
        VALUES (:mv, :lote, :tipo, :movimento)`, { mv, lote, tipo, movimento: movimento || null }, t);
}

async function marcarConciliados(t, venda, { lote, usuarioId, pedidoId = null, receberId = null }) {
    const ids = venda.movimentos.filter((m) => m.situacao === 'P' || m.situacao === 'D').map((m) => m.id);
    if (!ids.length) return;
    await b.executar(`UPDATE ${PRI()}.marketplace_movimento SET SITUACAO = 'C', LOTE_ID = :lote, PEDIDO_ID = IFNULL(:pedido, PEDIDO_ID),
            CONTA_RECEBER_ID = IFNULL(:receber, CONTA_RECEBER_ID), CONCILIADO_EM = :agora, CONCILIADO_POR = :usuario, MOTIVO = ''
        WHERE ID IN (:ids)`, { lote, pedido: pedidoId, receber: receberId, agora: agora(), usuario: Number(usuarioId) || 0, ids }, t);
}

/**
 * Empresa dos lançamentos da venda (título gerado do Full e títulos a pagar das tarifas): a do pedido ou a do título
 * vinculado, quando é uma das empresas que faturam pela conta (chamado 52438); senão, a da conta.
 */
function filialDaVenda(venda, conta) {
    const aceitas = new Set(contas.empresasDaConta(conta));
    const candidatas = [venda.pedido && venda.pedido.filial, ...((venda.titulos || []).map((x) => x.filial))].map(Number).filter((n) => n > 0);
    return candidatas.find((n) => aceitas.has(n)) || Number(conta.empresa_id);
}

const historicoVenda = (venda, conta) => `${nomeMarketplace(conta)} pedido ${venda.numero || venda.chave}${venda.parcelas ? ` parcela ${venda.parcelas.inicio}${venda.parcelas.fim > venda.parcelas.inicio ? ` a ${venda.parcelas.fim}` : ''}/${venda.parcelas.total}` : ''}`;
const dataDe = (venda) => String(venda.data || b.agora().data).slice(0, 10);

/** Recarrega as vendas pedidas dentro da transação (com trava nos movimentos) e confere que existem. */
async function vendasNaTransacao(conta, chaves, t) {
    const lista = [...new Set((Array.isArray(chaves) ? chaves : []).map((c) => String(c || '').trim()).filter(Boolean))];
    if (!lista.length) throw new ErroConciliacao(422, 'Escolha ao menos uma venda.');
    if (lista.length > 500) throw new ErroConciliacao(422, 'Escolha no máximo 500 vendas por vez.');
    await carregarMovimentos(conta, { chaves: lista, travar: true }, t);
    const { vendas, parametros: params } = await montarVendas(conta, { chaves: lista }, t);
    const porChave = new Map(vendas.map((v) => [v.chave, v]));
    const faltam = lista.filter((c) => !porChave.has(c));
    if (faltam.length) throw new ErroConciliacao(404, `Venda(s) não encontrada(s) nesta conta: ${faltam.join(', ')}.`);
    return { vendas: lista.map((c) => porChave.get(c)), params };
}

/**
 * Baixa as vendas conciliáveis (tudo ou nada): título(s) pelo valor bruto + desconto na data de liberação, despesas
 * como títulos a pagar já baixados, lote nas tabelas do desktop e em marketplace_lancamento.
 */
async function baixar(conta, { chaves, usuarioId }) {
    return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
        const { vendas, params } = await vendasNaTransacao(conta, chaves, t);
        const erros = [];
        for (const v of vendas) {
            if (v.situacao !== 'CONCILIAVEL') erros.push(`${v.numero || v.chave}: ${v.situacao_texto} — ${v.motivo}`);
            else {
                const p = pendenciasDaBaixa(v, conta, params);
                if (p.length) erros.push(`${v.numero || v.chave}: falta nos parâmetros ${p.join('; ')}`);
            }
        }
        if (erros.length) throw new ErroConciliacao(409, `Nenhuma venda foi baixada. Resolva antes:<br>${erros.slice(0, 20).join('<br>')}${erros.length > 20 ? `<br>… e mais ${erros.length - 20}` : ''}`, { erros });

        const lote = await inserirLote(t, conta, params, { usuarioId });
        const logs = [];
        const feitos = [];
        const contaMov = Number(conta.conta_movimento_id);
        for (const v of vendas) {
            const data = dataDe(v);
            const mov = v.movimentos.find((m) => m.tipo === 'venda' && (m.situacao === 'P' || m.situacao === 'D')) || v.movimentos[0];
            let baixas = v.baixas;
            if (v.gerar_titulo) {
                // Full sem título (decisão 1 da etapa 1): gera o título com o valor da venda e baixa na hora
                const pv = params.venda;
                const codigo = await baixa.titulo.inserirReceber(t, {
                    filial: filialDaVenda(v, conta), documento: String(v.numero).slice(-20), cliente: v.pedido.cliente || 0, valor: v.valor_titulo, data,
                    historico: `${historicoVenda(v, conta)} (Full)`, plano: pv.plano, centro: pv.centro, tipoRecebimento: pv.tipo_pagamento, vendedor: (v.pedido && v.pedido.vendedor) || 0,
                });
                await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: mov.id, tipo: 'TITULO_GERADO', receber: codigo, valor: v.valor_titulo, usuarioId });
                baixas = [{ tituloId: codigo, valor: v.valor_titulo, desconto: 0, acrescimo: 0 }];
            }
            const itens = [];
            const antes = {};
            for (const x of baixas) {
                const tit = await baixa.titulo.ler(t, 'R', x.tituloId, { travar: true });
                if (!tit) throw new ErroConciliacao(404, `Título a receber ${x.tituloId} não encontrado.`);
                antes[x.tituloId] = { desconto: r2(Number(tit.desconto) || 0), acrescimo: r2(Number(tit.acrescimo) || 0) };
                const item = { tipo: 'R', codigo: x.tituloId, valorPago: r2(x.valor + (x.acrescimo || 0)) };
                if (x.desconto > 0) item.desconto = r2((Number(tit.desconto) || 0) + x.desconto);
                if (x.acrescimo > 0) item.acrescimo = r2((Number(tit.acrescimo) || 0) + x.acrescimo);
                itens.push(item);
            }
            const codBaixa = await b.proximoCodigoBaixa(t);
            const r = await baixa.baixarPeloExtrato(t, {
                conta: contaMov, tipoLancamento: 'C', data, valorLinha: v.valor_titulo, codBaixa, titulos: itens,
                historico: `Baixa ${historicoVenda(v, conta)} - conciliação marketplace (lote ${lote})`,
            });
            for (const x of r.titulos) {
                await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: mov.id, tipo: 'BAIXA', receber: x.codigo, mv: r.lancamento, valor: x.depois.valor_pago, ajustes: antes[x.codigo], usuarioId });
                await b.executar(`INSERT INTO ${PRI()}.conciliacao_mktp_conta_receber (CONTA_RECEBER_ID, CONCILIACAO_FINANCEIRO_MKTP_ID, TIPO, MARKETPLACE_MOVIMENTO_ID)
                    VALUES (:titulo, :lote, 'BAIXA', :movimento)`, { titulo: x.codigo, lote, movimento: mov.id }, t);
                logs.push({ tipo: 'R', codigo: x.codigo, antes: x.antes, depois: x.depois });
            }
            await vinculoDesktop(t, { lote, mv: r.lancamento, tipo: 'BAIXA', movimento: mov.id });
            const despesas = [];
            for (const d of DESPESAS_LANCADAS) {
                const valor = v.despesas[d.tipo];
                if (!(valor > 0)) continue;
                const p = params[d.tipo];
                const codigo = await baixa.gerarPagamentoBaixado(t, [], {
                    data, dataLancamento: data, valor, plano: p.plano, centro: p.centro, filial: filialDaVenda(v, conta), fornecedor: p.fornecedor,
                    conta: contaMov, tipoPagamento: p.tipo_pagamento, documento: String(v.numero).slice(-20),
                    historico: `${p.rotulo} - ${historicoVenda(v, conta)}`, historicoLancamento: `${p.rotulo} - ${historicoVenda(v, conta)} (lote ${lote})`,
                });
                const [vinc] = await baixa.titulo.vinculosConta(t, 'P', codigo);
                await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: mov.id, tipo: 'DESPESA', despesaTipo: d.tipo, pagar: codigo, mv: vinc ? vinc.lancamento : null, valor, usuarioId });
                await vinculoDesktop(t, { lote, mv: vinc && vinc.lancamento, tipo: d.desktop, movimento: mov.id });
                despesas.push({ tipo: d.tipo, valor, conta_pagar: codigo });
            }
            await marcarConciliados(t, v, { lote, usuarioId, pedidoId: v.pedido ? v.pedido.id : null, receberId: r.titulos[0] ? r.titulos[0].codigo : null });
            feitos.push({ chave: v.chave, numero: v.numero, valor_titulo: v.valor_titulo, liquido: v.liquido, titulos: r.titulos.map((x) => x.codigo), lancamento: r.lancamento, despesas });
        }
        return { lote, vendas: feitos, logs, total: r2(feitos.reduce((s, f) => s + f.valor_titulo, 0)), liquido: r2(feitos.reduce((s, f) => s + f.liquido, 0)) };
    }));
}

/**
 * Concilia as vendas devolvidas com líquido zero (decisões de 03/12/2026), tudo ou nada num lote: as linhas do extrato
 * (lancamentosDaDevolucao) entram na conta do Mercado Pago — créditos como receita conciliada, débitos como título a
 * pagar já baixado — e os movimentos ficam conciliados com o pedido do SAX. Nada é baixado: título do pedido em aberto
 * volta em "avisos" para a devolução ou o cancelamento no SAX. O estorno do lote desfaz tudo.
 */
async function conciliarDevolucao(conta, { chaves, usuarioId }) {
    return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
        const { vendas, params } = await vendasNaTransacao(conta, chaves, t);
        const erros = [];
        for (const v of vendas) {
            if (!v.acoes.includes('conciliar_devolucao')) erros.push(`${v.numero || v.chave}: ${v.situacao_texto} — só a venda devolvida com líquido zero é conciliada como devolução.`);
            else {
                const p = pendenciasDaDevolucao(v, conta, params);
                if (p.length) erros.push(`${v.numero || v.chave}: falta nos parâmetros ${p.join('; ')}`);
            }
        }
        if (erros.length) throw new ErroConciliacao(409, `Nenhuma devolução foi conciliada. Resolva antes:<br>${erros.slice(0, 20).join('<br>')}${erros.length > 20 ? `<br>… e mais ${erros.length - 20}` : ''}`, { erros });

        const lote = await inserirLote(t, conta, params, { usuarioId });
        const contaMov = Number(conta.conta_movimento_id);
        const feitos = [];
        for (const v of vendas) {
            const doPedido = v.pedido ? ` (pedido MaestriaTech ${v.pedido.id})` : '';
            const lancamentos = [];
            for (const x of v.lancamentos_devolucao) {
                const p = params[x.parametro];
                const data = x.data || dataDe(v);
                const texto = `${x.texto} - ${historicoVenda(v, conta)}${doPedido}`;
                const historico = `${texto} - conciliação marketplace (lote ${lote})`;
                if (x.natureza === 'C') {
                    await conferirCodigos(t, { plano: p.plano, centro: p.centro }, { plano: true });
                    const mv = await baixa.conta.lancar(t, { conta: contaMov, tipo: 'C', valor: x.valor, plano: p.plano, centro: p.centro, data, conciliacao: data, historico, extras: { COMPETENCIA: b.competencia(data), LANCAMENTO_DIRETO: 'S' } });
                    await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: x.movimento, tipo: 'RECEITA', despesaTipo: x.parametro, mv, valor: x.valor, usuarioId });
                    await vinculoDesktop(t, { lote, mv, tipo: x.parametro === 'comissao' ? 'COMISSAO_RESSARCIMENTO' : 'RESSARCIMENTO', movimento: x.movimento });
                    lancamentos.push({ ...x, lancamento: mv });
                } else {
                    await conferirCodigos(t, { plano: p.plano, centro: p.centro, fornecedor: p.fornecedor, tipoPagamento: p.tipo_pagamento }, { plano: true, fornecedor: true, tipoPagamento: true });
                    const codigo = await baixa.gerarPagamentoBaixado(t, [], {
                        data, dataLancamento: data, valor: x.valor, plano: p.plano, centro: p.centro, filial: filialDaVenda(v, conta), fornecedor: p.fornecedor,
                        conta: contaMov, tipoPagamento: p.tipo_pagamento, documento: String(v.numero).slice(-20), historico: texto, historicoLancamento: historico,
                    });
                    const [vinc] = await baixa.titulo.vinculosConta(t, 'P', codigo);
                    await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: x.movimento, tipo: 'DESPESA', despesaTipo: x.parametro, pagar: codigo, mv: vinc ? vinc.lancamento : null, valor: x.valor, usuarioId });
                    await vinculoDesktop(t, { lote, mv: vinc && vinc.lancamento, tipo: 'DEVOLUCAO', movimento: x.movimento });
                    lancamentos.push({ ...x, conta_pagar: codigo });
                }
            }
            await marcarConciliados(t, v, { lote, usuarioId, pedidoId: v.pedido ? v.pedido.id : null });
            feitos.push({ chave: v.chave, numero: v.numero, pedido: v.pedido ? v.pedido.id : null, lancamentos, aviso: v.aviso || '' });
        }
        const soma = (natureza) => r2(feitos.reduce((s, f) => s + f.lancamentos.filter((x) => x.natureza === natureza).reduce((s2, x) => s2 + x.valor, 0), 0));
        return { lote, vendas: feitos, creditos: soma('C'), debitos: soma('D'), avisos: feitos.map((f) => f.aviso).filter(Boolean) };
    }));
}

/** Confere os códigos informados (422 com a lista). */
async function conferirCodigos(t, { plano, centro, fornecedor, tipoPagamento, contaSaque }, exigir) {
    const erros = [];
    const existe = async (sql, c) => (await b.consultar(sql, { c }, t)).length > 0;
    if (exigir.plano && !plano) erros.push('Informe o plano financeiro.');
    if (plano && !(await existe(`SELECT CODIGO FROM ${PRI()}.plano_financeiro WHERE CODIGO = :c`, plano))) erros.push(`Plano financeiro ${plano} não encontrado.`);
    if (centro && !(await existe(`SELECT CODIGO FROM ${PRI()}.centro_custo WHERE CODIGO = :c`, centro))) erros.push(`Centro de custo ${centro} não encontrado.`);
    if (exigir.fornecedor && !fornecedor) erros.push('Informe o fornecedor.');
    if (fornecedor && !(await existe(`SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, fornecedor))) erros.push(`Fornecedor ${fornecedor} não encontrado.`);
    if (exigir.tipoPagamento && !tipoPagamento) erros.push('Informe o tipo de pagamento.');
    if (tipoPagamento && !(await existe(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, tipoPagamento))) erros.push(`Tipo de pagamento ${tipoPagamento} não encontrado.`);
    if (exigir.contaSaque && !contaSaque) erros.push('Informe a conta do saque no cadastro da conta do marketplace.');
    if (erros.length) throw new ErroConciliacao(422, `Revise os campos: ${erros.join(' ')}`, { erros });
}

/**
 * Lançamento avulso (decisões 4 e 5): o líquido pendente de cada venda/linha escolhida entra na conta do Mercado Pago —
 * crédito como receita (lançamento conciliado com o plano e centro escolhidos), débito como título a pagar já baixado
 * (fornecedor, plano, centro e tipo de pagamento) ou, no saque, transferência para a conta do saque.
 * dados: { plano, centro, fornecedor, tipo_pagamento, transferir, historico }; vazios = os dos parâmetros do tipo.
 */
async function lancarAvulso(conta, { chaves, dados = {}, usuarioId }) {
    if (!(Number(conta.conta_movimento_id) > 0)) throw new ErroConciliacao(422, `Informe a conta movimento do ${carteira(conta)} no cadastro da conta antes de lançar.`);
    return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
        const { vendas, params } = await vendasNaTransacao(conta, chaves, t);
        const erros = [];
        for (const v of vendas) {
            if (!v.acoes.includes('avulso')) erros.push(`${v.numero || v.chave}: ${v.situacao_texto} não aceita lançamento avulso${v.situacao === 'CONCILIAVEL' ? ' (use Baixar)' : ''}.`);
            else if (!v.liquido) erros.push(`${v.numero || v.chave}: o líquido é zero, não há o que lançar (marque como tratada).`);
        }
        if (erros.length) throw new ErroConciliacao(409, `Nada foi lançado:<br>${erros.join('<br>')}`, { erros });
        const lote = await inserirLote(t, conta, params, { usuarioId });
        const contaMov = Number(conta.conta_movimento_id);
        const feitos = [];
        for (const v of vendas) {
            const p = params[TIPOS_PARAMETRO.includes(v.tipo) ? v.tipo : (DEVOLUCOES.has(v.tipo) ? 'devolucao' : 'outro')] || params.outro;
            const plano = Number(dados.plano) || p.plano;
            const centro = Number(dados.centro) || p.centro;
            const fornecedor = Number(dados.fornecedor) || p.fornecedor;
            const tipoPagamento = Number(dados.tipo_pagamento) || p.tipo_pagamento;
            const data = dataDe(v);
            const mov = v.movimentos.find((m) => m.situacao === 'P' || m.situacao === 'D') || v.movimentos[0];
            const texto = String(dados.historico || '').trim() || `${v.tipo_texto}${v.numero ? ` - pedido ${v.numero}` : (v.referencia ? ` - ${v.referencia}` : '')}`;
            const historico = `${texto} - conciliação marketplace (lote ${lote})`;
            const valor = Math.abs(v.liquido);
            const feito = { chave: v.chave, valor: v.liquido };
            if (v.liquido > 0) {
                await conferirCodigos(t, { plano, centro }, { plano: true });
                const mv = await baixa.conta.lancar(t, { conta: contaMov, tipo: 'C', valor, plano, centro, data, conciliacao: data, historico, extras: { COMPETENCIA: b.competencia(data), LANCAMENTO_DIRETO: 'S' } });
                await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: mov.id, tipo: 'RECEITA', despesaTipo: v.tipo, mv, valor, usuarioId });
                await vinculoDesktop(t, { lote, mv, tipo: 'RESSARCIMENTO', movimento: mov.id });
                feito.lancamento = mv;
            } else if (dados.transferir && v.tipo === 'saque') {
                const contaSaque = Number(conta.conta_saque_id) || 0;
                await conferirCodigos(t, { contaSaque }, { contaSaque: true });
                const saida = await baixa.conta.lancar(t, { conta: contaMov, tipo: 'D', valor, data, conciliacao: data, historico: `Saque para a conta ${contaSaque} - ${historico}`, extras: { LANCAMENTO_DIRETO: 'S' } });
                const entrada = await baixa.conta.lancar(t, { conta: contaSaque, tipo: 'C', valor, data, historico: `Saque do ${carteira(conta)} (conta ${contaMov}) - ${historico}`, extras: { LANCAMENTO_DIRETO: 'S' } });
                await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: mov.id, tipo: 'TRANSFERENCIA', despesaTipo: 'saque', mv: saida, valor, usuarioId });
                await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: mov.id, tipo: 'TRANSFERENCIA', despesaTipo: 'saque', mv: entrada, valor, usuarioId });
                await vinculoDesktop(t, { lote, mv: saida, tipo: 'TARIFA', movimento: mov.id });
                feito.lancamentos = [saida, entrada];
            } else {
                await conferirCodigos(t, { plano, centro, fornecedor, tipoPagamento }, { plano: true, fornecedor: true, tipoPagamento: true });
                const codigo = await baixa.gerarPagamentoBaixado(t, [], {
                    data, dataLancamento: data, valor, plano, centro, filial: conta.empresa_id, fornecedor, conta: contaMov, tipoPagamento,
                    documento: String(v.numero || v.referencia || `MKT${mov.id}`).slice(-20), historico: texto, historicoLancamento: historico,
                });
                const [vinc] = await baixa.titulo.vinculosConta(t, 'P', codigo);
                await registrarLancamento(t, { lote, conta, grupo: v.chave, movimento: mov.id, tipo: 'DESPESA', despesaTipo: v.tipo, pagar: codigo, mv: vinc ? vinc.lancamento : null, valor, usuarioId });
                await vinculoDesktop(t, { lote, mv: vinc && vinc.lancamento, tipo: DEVOLUCOES.has(v.tipo) ? 'DEVOLUCAO' : 'TARIFA', movimento: mov.id });
                feito.conta_pagar = codigo;
            }
            await marcarConciliados(t, v, { lote, usuarioId });
            feitos.push(feito);
        }
        return { lote, vendas: feitos };
    }));
}

/** Atualiza as decisões gravadas nos movimentos pendentes da venda (vínculo manual, diferença aceita, ignorar). */
async function decidir(conta, { chave, usuarioId, campos }, t) {
    const lista = await carregarMovimentos(conta, { chaves: [chave], travar: true }, t);
    const pendentes = lista.filter((m) => campos.SITUACAO === 'P' ? m.situacao === 'I' : (m.situacao === 'P' || m.situacao === 'D'));
    if (!lista.length) throw new ErroConciliacao(404, `Venda ${chave} não encontrada nesta conta.`);
    if (!pendentes.length) throw new ErroConciliacao(409, campos.SITUACAO === 'P' ? 'Esta venda não está ignorada.' : 'Esta venda não tem movimentos pendentes (já conciliada ou ignorada).');
    const sets = Object.keys(campos).map((c) => `${c} = :${c}`);
    await b.executar(`UPDATE ${PRI()}.marketplace_movimento SET ${sets.join(', ')}, DECIDIDO_POR = :usuario, DECIDIDO_EM = :agora WHERE ID IN (:ids)`,
        { ...campos, usuario: Number(usuarioId) || 0, agora: agora(), ids: pendentes.map((m) => m.id) }, t);
    return pendentes.map((m) => m.id);
}

/**
 * Vincula a venda a títulos a receber em aberto das empresas da conta (ou desfaz com titulos = []). liberadas: empresas
 * liberadas ao usuário (null = todas).
 */
async function vincular(conta, { chave, titulos, usuarioId, liberadas = null }) {
    const aceitas = contas.empresasDaConta(conta);
    const codigos = [...new Set((Array.isArray(titulos) ? titulos : []).map(Number).filter((n) => n > 0))];
    return b.emTransacao(null, async (t) => {
        if (codigos.length) {
            const lidos = await localizacao.titulosPorCodigo(codigos, { transaction: t });
            const erros = [];
            for (const c of codigos) {
                const x = lidos.find((l) => Number(l.id) === c);
                if (!x) erros.push(`Título ${c} não encontrado.`);
                else if (!aceitas.includes(Number(x.filial))) erros.push(`O título ${c} é da empresa ${x.filial}, que não fatura por esta conta (empresas da conta: ${aceitas.join(', ')}).`);
                else if (Array.isArray(liberadas) && !liberadas.includes(Number(x.filial))) erros.push(`O título ${c} é da empresa ${x.filial}, que não está liberada para você (Cadastros > Colaboradores > Liberação de filial).`);
                else if (x.baixado) erros.push(`O título ${c} já está baixado.`);
            }
            if (erros.length) throw new ErroConciliacao(422, erros.join(' '), { erros });
        }
        const ids = await decidir(conta, { chave, usuarioId, campos: { TITULOS_VINCULADOS: codigos.join(',').slice(0, 255) } }, t);
        return { chave, titulos: codigos, movimentos: ids };
    });
}

async function aceitarDiferenca(conta, { chave, aceitar = true, usuarioId }) {
    return b.emTransacao(null, async (t) => ({ chave, aceitar: !!aceitar, movimentos: await decidir(conta, { chave, usuarioId, campos: { ACEITAR_DIFERENCA: aceitar ? 'S' : 'N' } }, t) }));
}

/** Ignora (marca como tratada, com motivo) ou volta a considerar as vendas. */
async function ignorar(conta, { chaves, motivo = '', voltar = false, usuarioId }) {
    const lista = [...new Set((Array.isArray(chaves) ? chaves : []).map((c) => String(c || '').trim()).filter(Boolean))];
    if (!lista.length) throw new ErroConciliacao(422, 'Escolha ao menos uma venda.');
    const texto = String(motivo || '').trim();
    if (!voltar && texto.length < 3) throw new ErroConciliacao(422, 'Informe o motivo (ex.: "devolução tratada no MaestriaTech", "baixada no desktop").');
    return b.emTransacao(null, async (t) => {
        const feitos = [];
        for (const chave of lista) {
            const campos = voltar ? { SITUACAO: 'P', MOTIVO: '' } : { SITUACAO: 'I', MOTIVO: texto.slice(0, 255) };
            feitos.push({ chave, movimentos: await decidir(conta, { chave, usuarioId, campos }, t) });
        }
        return { vendas: feitos };
    });
}

// ---------------------------------------------------------------- lotes e estorno

async function lotes(conta, { limite = 100 } = {}) {
    const linhas = await b.consultar(`SELECT l.ID AS id, DATE_FORMAT(l.DATA_PROCESSAMENTO, '%Y-%m-%d %H:%i:%s') AS processado_em, l.USUARIO_ID AS usuario_id,
            (SELECT u.APELIDO FROM ${b.PUB()}.cad_vend u WHERE u.CODIGO = l.USUARIO_ID) AS usuario,
            DATE_FORMAT(l.DATA_ESTORNO, '%Y-%m-%d %H:%i:%s') AS estornado_em,
            COUNT(DISTINCT x.GRUPO) AS vendas,
            IFNULL(SUM(CASE WHEN x.TIPO IN ('BAIXA', 'RECEITA') THEN x.VALOR ELSE 0 END), 0) AS creditos,
            IFNULL(SUM(CASE WHEN x.TIPO = 'DESPESA' THEN x.VALOR WHEN x.TIPO = 'TRANSFERENCIA' THEN x.VALOR / 2 ELSE 0 END), 0) AS debitos,
            SUM(CASE WHEN x.ESTORNADO_EM IS NULL THEN 0 ELSE 1 END) AS estornados, COUNT(x.ID) AS lancamentos
          FROM ${PRI()}.conciliacao_financeiro_marketplace l
          LEFT JOIN ${PRI()}.marketplace_lancamento x ON x.LOTE_ID = l.ID
         WHERE l.MARKETPLACE_CONTA_ID = :conta
         GROUP BY l.ID, l.DATA_PROCESSAMENTO, l.USUARIO_ID, l.DATA_ESTORNO
         ORDER BY l.ID DESC LIMIT :limite`, { conta: conta.id, limite: Number(limite) || 100 });
    return linhas.map((l) => ({ ...l, creditos: r2(l.creditos), debitos: r2(l.debitos), liquido: r2(l.creditos - l.debitos), vendas: Number(l.vendas) || 0 }));
}

async function lancamentosDoLote(lote, t, { travar = false } = {}) {
    return b.consultar(`SELECT ID AS id, LOTE_ID AS lote, CONTA_ID AS conta, GRUPO AS grupo, MOVIMENTO_ID AS movimento, TIPO AS tipo, DESPESA_TIPO AS despesa_tipo,
            CONTA_RECEBER_ID AS receber, CONTA_PAGAR_ID AS pagar, MV_CONTA_ID AS mv, VALOR AS valor, AJUSTES AS ajustes,
            DATE_FORMAT(ESTORNADO_EM, '%Y-%m-%d %H:%i:%s') AS estornado_em
          FROM ${PRI()}.marketplace_lancamento WHERE LOTE_ID = :lote ORDER BY ID ${travar ? 'FOR UPDATE' : ''}`, { lote }, t);
}

async function lerLote(lote, t, { travar = false } = {}) {
    const [l] = await b.consultar(`SELECT ID AS id, MARKETPLACE_CONTA_ID AS conta, DATE_FORMAT(DATA_PROCESSAMENTO, '%Y-%m-%d %H:%i:%s') AS processado_em,
            DATE_FORMAT(DATA_ESTORNO, '%Y-%m-%d %H:%i:%s') AS estornado_em, USUARIO_ID AS usuario_id
          FROM ${PRI()}.conciliacao_financeiro_marketplace WHERE ID = :lote ${travar ? 'FOR UPDATE' : ''}`, { lote: Number(lote) || 0 }, t);
    return l || null;
}

/**
 * Estorna o lote (ou só uma venda dele, com `chave`): desfaz a baixa dos títulos (desconcilia o lançamento e estorna
 * pelo serviço único, devolvendo desconto/acréscimo de antes), exclui o título gerado do Full, os títulos a pagar das
 * despesas e os lançamentos avulsos; os movimentos voltam a ficar pendentes. Tudo ou nada.
 */
async function estornar(conta, { lote, chave = '', usuarioId }) {
    return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
        const l = await lerLote(lote, t, { travar: true });
        if (!l || Number(l.conta) !== Number(conta.id)) throw new ErroConciliacao(404, `Lote ${lote} não encontrado nesta conta.`);
        if (l.estornado_em) throw new ErroConciliacao(409, `O lote ${lote} já foi estornado em ${b.dataBr(l.estornado_em)}.`);
        const todos = await lancamentosDoLote(lote, t, { travar: true });
        const alvo = todos.filter((x) => !x.estornado_em && (!chave || x.grupo === chave));
        if (!alvo.length) throw new ErroConciliacao(409, chave ? `A venda ${chave} não tem lançamentos a estornar neste lote.` : 'Nada a estornar neste lote.');
        const logs = [];
        const desconciliados = new Set();
        // Baixas primeiro (o título gerado do Full só sai depois do estorno da baixa dele)
        for (const x of alvo.filter((y) => y.tipo === 'BAIXA')) {
            const mv = await baixa.conta.ler(t, x.mv);
            if (mv && mv.conciliado === 'S' && !desconciliados.has(mv.id)) {
                await baixa.conta.desconciliar(t, mv.id);
                desconciliados.add(mv.id);
            }
            let restaurar = null;
            try { restaurar = x.ajustes ? JSON.parse(x.ajustes) : null; } catch (e) { restaurar = null; }
            const r = await baixa.estornar({ tipo: 'R', codigo: x.receber }, { transaction: t, restaurar });
            logs.push({ tipo: 'R', codigo: x.receber, antes: r.antes, depois: r.depois });
            await b.executar(`INSERT INTO ${PRI()}.conciliacao_mktp_conta_receber (CONTA_RECEBER_ID, CONCILIACAO_FINANCEIRO_MKTP_ID, TIPO, MARKETPLACE_MOVIMENTO_ID)
                VALUES (:titulo, :lote, 'ESTORNO', :movimento)`, { titulo: x.receber, lote, movimento: x.movimento }, t);
        }
        for (const x of alvo.filter((y) => y.tipo !== 'BAIXA')) {
            if (x.tipo === 'TITULO_GERADO') await baixa.titulo.excluirReceberGerado(t, x.receber);
            else if (x.tipo === 'DESPESA') await baixa.excluirPagamentoGerado(t, x.pagar);
            else if (x.mv) await baixa.conta.excluir(t, x.mv);
        }
        await b.executar(`UPDATE ${PRI()}.marketplace_lancamento SET ESTORNADO_EM = :agora, ESTORNADO_POR = :usuario WHERE ID IN (:ids)`,
            { agora: agora(), usuario: Number(usuarioId) || 0, ids: alvo.map((x) => x.id) }, t);
        const grupos = [...new Set(alvo.map((x) => x.grupo))];
        const semGrupo = grupos.filter((g) => /^M\d+$/.test(g)).map((g) => Number(g.slice(1)));
        const comGrupo = grupos.filter((g) => !/^M\d+$/.test(g));
        const cond = [];
        if (comGrupo.length) cond.push('GRUPO IN (:comGrupo)');
        if (semGrupo.length) cond.push('ID IN (:semGrupo)');
        await b.executar(`UPDATE ${PRI()}.marketplace_movimento SET SITUACAO = 'P', LOTE_ID = NULL, CONCILIADO_EM = NULL, CONCILIADO_POR = 0, CONTA_RECEBER_ID = NULL
            WHERE CONTA_ID = :conta AND LOTE_ID = :lote AND (${cond.join(' OR ')})`, { conta: conta.id, lote, comGrupo, semGrupo }, t);
        const restantes = todos.filter((x) => !x.estornado_em && !alvo.some((a) => a.id === x.id));
        if (!restantes.length) await b.executar(`UPDATE ${PRI()}.conciliacao_financeiro_marketplace SET DATA_ESTORNO = :agora WHERE ID = :lote`, { agora: agora(), lote }, t);
        return { lote: Number(lote), vendas: grupos, lancamentos: alvo.length, lote_estornado: !restantes.length, logs };
    }));
}

/** Movimentos e lotes de uma venda (inclusive os estornados), para o histórico dela. null quando não é desta conta. */
async function rastroDaVenda(conta, chave) {
    const avulso = /^M(\d+)$/.exec(chave);
    const movs = await b.consultar(`SELECT ID AS id, LOTE_ID AS lote FROM ${PRI()}.marketplace_movimento
          WHERE CONTA_ID = :conta AND FONTE = 'LIBERACAO' AND ${avulso ? "ID = :id AND GRUPO = ''" : 'GRUPO = :chave'}`, { conta: conta.id, chave, id: avulso ? Number(avulso[1]) : 0 });
    if (!movs.length) return null;
    const lancs = await b.consultar(`SELECT DISTINCT LOTE_ID AS lote FROM ${PRI()}.marketplace_lancamento WHERE CONTA_ID = :conta AND GRUPO = :chave`, { conta: conta.id, chave });
    return { movimentos: movs.map((m) => Number(m.id)), lotes: [...new Set([...movs, ...lancs].map((x) => Number(x.lote)).filter((n) => n > 0))] };
}

/** Detalhe do lote: lançamentos com os títulos e as contas. */
async function detalheLote(conta, lote) {
    const l = await lerLote(lote, null);
    if (!l || Number(l.conta) !== Number(conta.id)) throw new ErroConciliacao(404, `Lote ${lote} não encontrado nesta conta.`);
    const itens = await lancamentosDoLote(lote, null);
    return { ...l, lancamentos: itens.map((x) => ({ ...x, ajustes: undefined, valor: r2(x.valor) })) };
}

module.exports = {
    SITUACOES, ACOES, DESPESAS, DESPESA_CUPOM, DESPESAS_PEDIDO, TIPOS_PARAMETRO, tiposParametro, ErroConciliacao,
    movimentoDaLinha, agrupar, valoresDaVenda, classificarVenda, pendenciasDaBaixa, lancamentosDaDevolucao, pendenciasDaDevolucao,
    parametros, tolerancia, montarVendas, listar, importar, baixar, conciliarDevolucao, lancarAvulso, vincular, aceitarDiferenca, ignorar,
    lotes, lerLote, estornar, detalheLote, rastroDaVenda, filialDaVenda,
};
