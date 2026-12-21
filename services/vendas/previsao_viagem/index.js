const b = require('./banco');
const calculo = require('./calculo');
const consulta = require('./consulta');
const rota = require('./rota');

/*
 * Previsão de viagem do orçamento no SAX Web (chamado 51693; decisões de 18/12/2026). SAX desktop:
 * VENDAS/uFrmPrevisaoViagemOrcamento.pas, objetos/uCalculoPrevisaoViagem.pas e TCad_Orcamentos.sbPrevisaoViagemClick.
 *   calculo.js   sugestão de veículos, conferência das viagens, rateio CIF e parcelas (funções puras)
 *   consulta.js  estrutura do banco, parâmetro, tipos, capacidades, km da cidade e a previsão gravada
 *   rota.js      distância pela rota do Google Maps (chave da empresa; botão "Calcular pela rota")
 *
 * Fluxo na gravação do orçamento (controllers/vendas/pedido_venda_gravacao.js):
 *   1. preparar(): confere o corpo `previsao_viagem` (permissão 017.80, parâmetro, km, modalidade, viagens só para mais)
 *      e monta as viagens e as parcelas;
 *   2. aplicar(): CIF rateia o total nos produtos (pro_orca.UNITARIO com o frete e VALOR_PREVISAO_FRETE_UNITARIO, como
 *      o desktop) e zera o valor do frete; FOB e Outro tiram o frete dos produtos e põem o total em VALOR_FRETE;
 *   3. gravar(): previsao_viagem_orcamento (ALTERACAO_MANUAL = 'S', para o desktop mostrar o que foi gravado em vez de
 *      recalcular), dados_previsao_viagem_orcamento e parcela_previsao_viagem_orcamento.
 * O unitário dos produtos que a tela manda é sempre o SEM frete; quem grava sem mandar a previsão (o aplicativo) recebe
 * o unitário com o frete embutido, e a API o tira antes (semFreteGravado) e rateia de novo a previsão gravada.
 */

const MODALIDADE_FRETE = { CIF: 'C', FOB: 'F', OUTRO: 'T' };
const FORMATOS = ['DIA_VENCIMENTO', 'INTERVALO_PARCELAS'];
const DATAS_BASE = ['DATA_CADASTRO', 'DATA_PREVISAO_ENTREGA'];
const MAX_KM = 999999999.99; // DECIMAL(11,2)
// O mesmo caminho das demais funções da 017 (CAMINHO_017 de controllers/vendas/pedido_venda.js)
const PERMISSAO = {
	codigo: '017.80', nome: 'Previsão de Viagem',
	caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço',
};

const texto = (v) => String(v ?? '').trim();
const inteiro = (v, padrao = 0) => {
	const n = parseInt(v, 10);
	return Number.isFinite(n) ? n : padrao;
};

/**
 * Sugestão + viagens conferidas + parcelas para a tela (POST /pedidos_venda/previsao_viagem/calcular) e para a gravação.
 * @param {object} e  { produtos: [{produto, quantidade}], km, escolhas, veiculo_menor, viagens, dados, filial, data_cadastro, previsao_entrega }
 */
async function calcular(e, t = null) {
	const produtos = (e.produtos || []).map((p) => ({ produto: Number(p.produto) || 0, quantidade: calculo.num(p.quantidade) })).filter((p) => p.produto && p.quantidade > 0);
	const codigos = produtos.map((p) => p.produto);
	const [tipos, capacidades, descricoes] = await Promise.all([consulta.tipos(t), consulta.capacidades(codigos, t), consulta.descricoes(codigos, t)]);
	for (const p of produtos) p.descricao = descricoes.get(p.produto) || '';
	const km = calculo.num(e.km);
	const escolhas = e.escolhas && typeof e.escolhas === 'object' ? e.escolhas : {};
	const sugestao = calculo.sugerir({ produtos, capacidades, tipos, km, escolhas, veiculoMenor: e.veiculo_menor !== false && e.veiculo_menor !== 'N' });
	const informadas = Array.isArray(e.viagens) ? e.viagens : null;
	const conferidas = informadas ? calculo.conferirViagens(sugestao, informadas, tipos, km)
		: { viagens: sugestao.tipos.filter((l) => l.quantidade > 0).map((l) => ({ tipo: l.tipo, descricao: l.descricao, quantidade: l.quantidade, valor_viagem: l.valor_viagem, valor_total: l.valor_total })), erros: [] };
	const valorTotal = b.r2(conferidas.viagens.reduce((s, v) => s + v.valor_total, 0));
	const parcelas = await parcelasDoFrete({ ...(e.dados || {}), total: valorTotal, filial: e.filial, data_cadastro: e.data_cadastro, previsao_entrega: e.previsao_entrega }, t);
	return {
		km, sugestao, viagens: conferidas.viagens, erros: conferidas.erros,
		total_viagens: conferidas.viagens.reduce((s, v) => s + v.quantidade, 0), valor_total: valorTotal,
		parcelas: parcelas.parcelas, avisos_parcelas: parcelas.avisos,
		tipos: [...tipos.values()].filter((x) => x.ativo).map((x) => ({ tipo: x.tipo, descricao: x.descricao, valor_km: x.valor_km, valor_viagem: calculo.valorViagem(km, x.valor_km) })),
	};
}

/** Parcelas do frete pela forma de pagamento (como localizaPagamento do desktop) ou pela configuração personalizada. */
async function parcelasDoFrete(d, t = null) {
	const avisos = [];
	const total = b.r2(d.total);
	if (!(total > 0)) return { parcelas: [], avisos, config: null };
	const forma = await consulta.formaPagamento(d.forma_pagamento_id, t);
	if (Number(d.forma_pagamento_id) > 0 && !forma) avisos.push('A forma de pagamento do frete não existe ou está inativa.');
	const config = forma
		? { quantidade: forma.parcelas, dias_primeira: forma.dias_entrada, formato: 'INTERVALO_PARCELAS', dia_intervalo: forma.intervalo }
		: {
			quantidade: Math.min(Math.max(inteiro(d.quantidade_parcelas, 1), 1), 120), dias_primeira: Math.max(inteiro(d.dias_primeira, 0), 0),
			formato: FORMATOS.includes(d.formato) ? d.formato : 'INTERVALO_PARCELAS', dia_intervalo: Math.max(inteiro(d.dia_intervalo, 0), 0),
		};
	const dataBase = DATAS_BASE.includes(d.data_base) ? d.data_base : 'DATA_CADASTRO';
	const base = dataBase === 'DATA_PREVISAO_ENTREGA' && /^\d{4}-\d{2}-\d{2}/.test(String(d.previsao_entrega || '')) && String(d.previsao_entrega) > '1900-01-01'
		? String(d.previsao_entrega).slice(0, 10) : (String(d.data_cadastro || '').slice(0, 10) || b.agora().data);
	if (dataBase === 'DATA_PREVISAO_ENTREGA' && base !== String(d.previsao_entrega || '').slice(0, 10)) avisos.push('Sem previsão de entrega: as parcelas do frete contam da data do orçamento.');
	let tipo = Number(d.tipo_recebimento_id) || 0;
	if (tipo && !(await consulta.tipoRecebimentoValido(tipo, t))) { avisos.push('O tipo de recebimento escolhido para o frete não existe ou está inativo; vale o padrão da empresa.'); tipo = 0; }
	if (!tipo) tipo = await consulta.recebimentoPadrao(d.filial, t);
	return { parcelas: calculo.gerarParcelas({ total, base, ...config, tipo_recebimento: tipo }), avisos, config: { ...config, data_base: dataBase, forma: forma ? forma.codigo : 0, tipo_recebimento: tipo } };
}

/**
 * Corpo `previsao_viagem` da gravação conferido. `null` no corpo = apagar a previsão. Problemas vão para `erros` (422).
 * Devolve { remover: true } | { km, modalidade, com_cte, observacoes, viagens, valor_total, parcelas, config } | undefined (sem previsão no corpo).
 */
async function preparar(req, corpo, { produtos, filial, dataCadastro, previsaoEntrega }, erros, t = null) {
	if (corpo === undefined) return undefined;
	if (corpo === null || corpo === false) return { remover: true };
	if (typeof corpo !== 'object') { erros.push('Previsão de viagem inválida.'); return undefined; }
	if (!(await consulta.ativa(t))) {
		erros.push('A previsão de viagem está desligada: ative "Previsão de viagens" em Parâmetros > Parâmetros do sistema.');
		return undefined;
	}
	const km = calculo.num(corpo.km);
	if (!(km > 0) || km > MAX_KM) erros.push('Informe a distância (km) da previsão de viagem.');
	const modalidade = texto(corpo.modalidade).toUpperCase();
	if (!consulta.MODALIDADES.includes(modalidade)) erros.push('Escolha a modalidade do frete da previsão de viagem (CIF, FOB ou Outro).');
	const r = await calcular({
		produtos: (produtos || []).map((p) => ({ produto: p.produto, quantidade: p.quantidade })), km, escolhas: corpo.escolhas, veiculo_menor: corpo.veiculo_menor,
		viagens: Array.isArray(corpo.viagens) ? corpo.viagens : null, filial, data_cadastro: dataCadastro, previsao_entrega: previsaoEntrega,
		dados: corpo,
	}, t);
	erros.push(...r.erros);
	if (!r.viagens.length) erros.push('A previsão de viagem não tem viagens: cadastre a capacidade dos produtos por tipo de veículo (cadastro de produtos) ou informe as viagens.');
	const parcelas = await parcelasDoFrete({ ...corpo, total: r.valor_total, filial, data_cadastro: dataCadastro, previsao_entrega: previsaoEntrega }, t);
	return {
		km, modalidade, com_cte: corpo.com_cte === 'S' || corpo.com_cte === true ? 'S' : 'N',
		observacoes: texto(corpo.observacoes).slice(0, 60000), viagens: r.viagens, valor_total: r.valor_total,
		parcelas: parcelas.parcelas, config: parcelas.config, sem_capacidade: r.sugestao.sem_capacidade,
	};
}

/**
 * Tira o frete embutido no unitário dos produtos que vieram com o valor gravado (quem grava sem mandar a previsão,
 * como o aplicativo, manda de volta o unitário lido, que já tem o frete). Só nos itens com o mesmo produto na mesma
 * sequência e unitário igual ao gravado.
 */
async function semFreteGravado(codigo, produtos, t = null) {
	if (!codigo || !produtos || !produtos.length) return;
	const gravados = await b.consultar(`SELECT SEQUENCIA AS s, PRODUTO AS p, UNITARIO AS u, COALESCE(VALOR_PREVISAO_FRETE_UNITARIO, 0) AS f
		FROM ${b.PRI()}.pro_orca WHERE ORCAMENTO = :codigo AND COALESCE(VALOR_PREVISAO_FRETE_UNITARIO, 0) > 0`, { codigo }, t);
	const porSeq = new Map(gravados.map((g) => [Number(g.s), g]));
	for (const p of produtos) {
		const g = porSeq.get(p.sequencia);
		// A leitura (GET /pedidos_venda/:id) arredonda o unitário em 4 casas: igual ao gravado até lá = o mesmo valor, e
		// vale o gravado exato sem o frete
		if (g && Number(g.p) === p.produto && Math.abs(Number(g.u) - p.unitario) < 0.00006) {
			p.unitario = calculo.r7(Number(g.u) - Number(g.f));
			p.bruto = calculo.r2(p.quantidade * p.unitario);
		}
	}
}

/**
 * Aplica a previsão nos produtos e no cabeçalho, como o desktop ao confirmar a previsão. `produtos` recebe
 * extras.VALOR_PREVISAO_FRETE_UNITARIO e, no CIF, o unitário com o frete. Devolve as colunas de cad_orca
 * (FRETE, VALOR_FRETE, DISTANCIA_KM_PREVISAO_VIAGEM). Com `remover`, tira o frete dos produtos.
 * Deve rodar depois das conferências de preço (que valem para o unitário sem frete) e antes dos impostos.
 */
function aplicar(previsao, produtos) {
	const lista = produtos || [];
	if (!previsao || previsao.remover) {
		for (const p of lista) p.extras = { ...(p.extras || {}), VALOR_PREVISAO_FRETE_UNITARIO: 0 };
		return previsao && previsao.remover ? {} : null;
	}
	const cif = previsao.modalidade === 'CIF';
	const unitarios = cif ? calculo.ratear(lista.map((p) => ({ quantidade: p.quantidade, bruto: p.bruto })), previsao.valor_total) : lista.map(() => 0);
	lista.forEach((p, n) => {
		const frete = unitarios[n] || 0;
		p.extras = { ...(p.extras || {}), VALOR_PREVISAO_FRETE_UNITARIO: frete };
		if (frete > 0) {
			p.unitario = calculo.r7(p.unitario + frete);
			p.bruto = calculo.r2(p.quantidade * p.unitario);
		}
	});
	return {
		FRETE: MODALIDADE_FRETE[previsao.modalidade],
		VALOR_FRETE: cif ? 0 : previsao.valor_total,
		DISTANCIA_KM_PREVISAO_VIAGEM: previsao.km,
	};
}

/** Grava as tabelas da previsão (apaga e regrava, como o desktop). Com `remover`, só apaga. */
async function gravar(t, codigo, previsao) {
	if (!previsao) return;
	const est = await consulta.estrutura();
	const orc = Number(codigo);
	for (const tabela of ['previsao_viagem_orcamento', 'dados_previsao_viagem_orcamento', 'parcela_previsao_viagem_orcamento']) {
		await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE ORCAMENTO_ID = :orc`, { orc }, t);
	}
	if (previsao.remover) return;
	for (const v of previsao.viagens) {
		await b.inserir(`INSERT INTO ${b.PRI()}.previsao_viagem_orcamento (ORCAMENTO_ID, TIPO_VEICULO_ID, QUANTIDADE, VALOR_UNITARIO, ALTERACAO_MANUAL)
			VALUES (:orc, :tipo, :quantidade, :valor, 'S')`, { orc, tipo: v.tipo, quantidade: v.quantidade, valor: v.valor_viagem }, t);
	}
	const c = previsao.config || {};
	await b.inserir(`INSERT INTO ${b.PRI()}.dados_previsao_viagem_orcamento (ORCAMENTO_ID, FORMA_PAGAMENTO_ID, MODALIDADE_FRETE, DATA_BASE, QUANTIDADE_PARCELAS,
			DIAS_PRIMEIRA_PARCELA, FORMATO_INTERVALO_PARCELAS, DIA_INTERVALO_PARCELAS, OBSERVACOES${est.comCte ? ', COM_CTE' : ''})
		VALUES (:orc, :forma, :modalidade, :base, :qtd, :dias, :formato, :intervalo, :obs${est.comCte ? ', :cte' : ''})`, {
		orc, forma: c.forma || null, modalidade: previsao.modalidade, base: c.data_base || 'DATA_CADASTRO', qtd: c.quantidade || 1, dias: c.dias_primeira || 0,
		formato: c.formato || 'INTERVALO_PARCELAS', intervalo: c.dia_intervalo || 0, obs: previsao.observacoes || '', cte: previsao.com_cte,
	}, t);
	for (const p of previsao.parcelas) {
		await b.inserir(`INSERT INTO ${b.PRI()}.parcela_previsao_viagem_orcamento (ORCAMENTO_ID, PARCELA, DATA_VENCIMENTO, TIPO_RECEBIMENTO_ID, VALOR)
			VALUES (:orc, :parcela, :venc, :tipo, :valor)`, { orc, parcela: p.parcela, venc: p.vencimento, tipo: p.tipo_recebimento || 0, valor: p.valor }, t);
	}
}

/**
 * Previsão gravada no formato do corpo da gravação, para ratear de novo quando o corpo traz os produtos sem a
 * previsão (aplicativo). null se não há previsão gravada.
 */
async function gravadaParaReaplicar(codigo, t = null) {
	const g = await consulta.ler(codigo, t);
	if (!g || !g.viagens.length) return null;
	return { km: g.km, modalidade: g.modalidade, valor_total: g.valor_total, reaplicada: true };
}

/** Texto da previsão para o log do orçamento: "58 viagens (CARRETA LS × 57, TRUCK × 1) · 110 km · R$ 108.460,00 · CIF". */
function textoLog(g) {
	if (!g || !g.viagens || !g.viagens.length) return '';
	const tipos = g.viagens.map((v) => `${v.descricao} × ${Number(v.quantidade).toLocaleString('pt-BR')}`).join(', ');
	return `${Number(g.total_viagens).toLocaleString('pt-BR')} viagens (${tipos}) · ${Number(g.km).toLocaleString('pt-BR')} km · R$ ${b.moeda(g.valor_total)} · ${g.modalidade}${g.com_cte === 'S' ? ' · com CT-e' : ''}`;
}

module.exports = {
	PERMISSAO, MODALIDADE_FRETE, calculo, consulta, rota, calcular, parcelasDoFrete, preparar, semFreteGravado, aplicar, gravar, gravadaParaReaplicar, textoLog,
	estrutura: consulta.estrutura, ativa: consulta.ativa, ler: consulta.ler, kmDaCidade: consulta.kmDaCidade,
};
