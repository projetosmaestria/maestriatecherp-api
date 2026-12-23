const b = require('../baixa/banco');
const baixa = require('../baixa');
const agrupamento = require('../agrupamento');
const cartao = require('./cartao');
const pix = require('./pix_sicredi');
const gateway = require('./gateway');
const bbpay = require('./bbpay');
const { ErroLink, T, texto, n, lerLink, STATUS_ABERTOS } = require('./comum');

/*
 * Situação e efetivação do link de pagamento (btnAtualizarDadosClick de u_consultaLinkPagamento.pas, com
 * TLinkPagamentoAgrupado, TLinkPagamentoOrcamento, TLinkPagamentoPixSicredi e uLiquidacaoLinkPagamento do desktop).
 *
 * atualizar(): consulta a situação no PIX Sicredi, no BB Pay ou no XKEY Pagamentos e grava no link; link cancelado/expirado de um
 *   título libera o agrupamento pendente (STATUS_AGRUPAMENTO = CANCELADO).
 * efetivar(): link pago e ainda não liquidado:
 *   - orçamento/pedido: gera o título já baixado (conta ou cartão; crédito antecipado conforme o tipo de recebimento) e
 *     grava o título no link;
 *   - agrupamento sem parcelas novas = baixa direta de todos os títulos de origem, com juros e desconto do link rateados
 *     pelo valor de cada um;
 *   - agrupamento/desmembramento: gera os títulos novos (com os dados informados pelo usuário: tipo de recebimento, plano,
 *     centro de custo, projeto, atividade e competência), baixa a parcela do link e marca o link como EFETIVADO;
 *   - título avulso: baixa do título com os juros/desconto gravados no link (link antigo sem eles: a diferença entre o
 *     valor cobrado e o do título vira juros ou desconto);
 *   - pago com cartão: o cartão é escolhido sozinho quando possível; senão a tela pergunta qual cartão usar.
 *   As gravações de baixa passam por services/financeiro/baixa (link_pagamento.js) e o agrupamento pelo serviço único de
 *   agrupamento; cada efetivação é uma transação só (uma falha não deixa o agrupamento feito sem a baixa, como acontecia no
 *   desktop) e reserva o código da baixa pela trava nomeada.
 *
 * Não feito pela API (fica o aviso na resposta): baixa/cancelamento no banco de boletos dos títulos de origem registrados
 * pela API do banco e o registro, pela API do banco, dos títulos novos com cobrança — o SAX desktop faz essas comunicações
 * (Contas a receber); sem a integração com o banco, os títulos novos seguem para a remessa normalmente.
 */

const PREFIXO_AGRUPAMENTO = (origens) => `TÍTULO GERADO POR AGRUPAMENTO COM LINK DE PAGAMENTO (ORIGEM: ${origens.join(', ')})\r\n`;
const competenciaValida = (c) => /^(0[1-9]|1[0-2])\/(\d{4})$/.test(String(c || '').trim()) && Number(String(c).trim().slice(3)) >= 2000;
const r2 = b.r2;

// ---------------------------------------------------------------------------------------------- situação

/** Consulta a situação do link no serviço que o gerou (PIX Sicredi, BB Pay ou XKEY Pagamentos), que a grava. */
const consultarNoServico = (link) => ({ pix, bbpay, gateway }[link.servico || (link.pix ? 'pix' : 'gateway')].consultar(link));

/** Consulta a situação do link no serviço e grava no link. Devolve { status, anterior, mudou, aviso }. */
async function atualizar(linkId) {
	const link = await lerLink(null, linkId);
	if (!link) throw new ErroLink(404, `Link de pagamento ${linkId} não encontrado.`);
	if (!link.slug) throw new ErroLink(409, 'O link não tem identificador para consultar.');
	const resultado = await consultarNoServico(link);
	if (resultado.status === 'CANCELED' && link.origem === 'RECEBER') await cancelarAgrupamento(null, link.slug);
	return { ...resultado, link_id: link.id, slug: link.slug };
}

/** Link cancelado/expirado: encerra o agrupamento pendente (cancelarPorSlug), sem mexer nos títulos. */
function cancelarAgrupamento(t, slug) {
	return b.executar(`UPDATE ${T.link()} SET STATUS_AGRUPAMENTO = 'CANCELADO' WHERE SLUG = :slug AND AGRUPAMENTO = 'S' AND STATUS_AGRUPAMENTO IN (:abertos)`,
		{ slug, abertos: STATUS_ABERTOS }, t);
}

// ---------------------------------------------------------------------------------------- o que falta fazer

/** O que a efetivação do link pago ainda precisa fazer (sem gravar). */
async function pendente(link, t = null) {
	if (link.status !== 'SUCCESS') return { tipo: 'nao_pago' };
	if (link.origem === 'ORCAMENTO') return n(link.ct_receb_id) > 0 ? { tipo: 'liquidado' } : { tipo: 'orcamento' };
	if (link.agrupamento) {
		if (!STATUS_ABERTOS.includes(link.status_agrupamento)) return { tipo: link.status_agrupamento === 'EFETIVADO' ? 'liquidado' : 'cancelado' };
		const [{ qtd }] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${T.parcela()} WHERE LINK_ID = :id`, { id: link.id }, t);
		return { tipo: n(qtd) > 0 ? 'agrupamento' : 'baixa_direta' };
	}
	const [tit] = await b.consultar(`SELECT CODIGO AS codigo, IFNULL(VALOR_PAGO, 0) AS valor_pago, IFNULL(AGRUP_DESTINO, 0) AS agrup_destino, VALOR AS valor
		FROM ${b.FIN()}.ct_receb WHERE CODIGO = :c`, { c: n(link.ct_receb_id) }, t);
	if (!tit) return { tipo: 'sem_titulo' };
	if (r2(tit.valor_pago) > 0) return { tipo: 'liquidado' };
	if (n(tit.agrup_destino) > 0) return { tipo: 'agrupado' };
	return { tipo: 'avulso', titulo: tit };
}

/**
 * Dados sugeridos para os títulos novos do agrupamento (getPendenciaDadosNovosTitulos): parâmetros do XKEY Pagamentos da
 * empresa do primeiro título de origem e, no link de título, os dados preenchidos no título vinculado.
 */
async function sugestaoDadosNovos(link) {
	const hoje = b.agora().data;
	const sugestao = { tipo_recebimento: 0, plano: 0, centro: 0, projeto: 0, atividade: 0, competencia: b.competencia(hoje) };
	const [origem] = await b.consultar(`SELECT R.FILIAL AS filial FROM ${T.titulo()} T JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = T.CT_RECEB_ID
		WHERE T.LINK_ID = :id ORDER BY T.ID LIMIT 1`, { id: link.id });
	const empresa = n(origem && origem.filial);
	const [p] = empresa ? await b.consultar(`SELECT TIPO_RECEBIMENTO_CREDITO_ORCAMENTO_ID AS tipo, PLANO_FINANCEIRO_CREDITO_ORCAMENTO_ID AS plano,
			CENTRO_CUSTO_CREDITO_ORCAMENTO_ID AS centro, PROJETO_CREDITO_ORCAMENTO_ID AS projeto, ATIVIDADE_CREDITO_ORCAMENTO_ID AS atividade
		FROM ${b.PRI()}.integracao_increazy WHERE EMPRESA_ID = :e ORDER BY ID DESC LIMIT 1`, { e: empresa }).catch(() => []) : [];
	if (p) Object.assign(sugestao, { tipo_recebimento: n(p.tipo), plano: n(p.plano), centro: n(p.centro), projeto: n(p.projeto), atividade: n(p.atividade) });
	if (link.origem === 'RECEBER' && n(link.ct_receb_id) > 0) {
		const [r] = await b.consultar(`SELECT TIPO_RECEBIMENTO AS tipo, CENTRO_CUSTO AS plano, DEPART AS centro, IFNULL(ID_PROJETO, 0) AS projeto,
				IFNULL(ID_ATIVIDADE, 0) AS atividade, TRIM(COMPETENCIA) AS competencia FROM ${b.FIN()}.ct_receb WHERE CODIGO = :c`, { c: n(link.ct_receb_id) });
		if (r) {
			if (n(r.tipo) > 0) sugestao.tipo_recebimento = n(r.tipo);
			if (n(r.plano) > 0) sugestao.plano = n(r.plano);
			if (n(r.centro) > 0) sugestao.centro = n(r.centro);
			if (n(r.projeto) > 0) Object.assign(sugestao, { projeto: n(r.projeto), atividade: n(r.atividade) });
			if (texto(r.competencia).length === 7) sugestao.competencia = texto(r.competencia);
		}
	}
	const [qtd] = await b.consultar(`SELECT (SELECT COUNT(*) FROM ${T.titulo()} WHERE LINK_ID = :id) AS origens, (SELECT COUNT(*) FROM ${T.parcela()} WHERE LINK_ID = :id) AS novos`, { id: link.id });
	return { empresa, origens: n(qtd.origens), novos: n(qtd.novos), sugestao: await comNomes(sugestao) };
}

/** Nomes dos cadastros da sugestão (para a tela mostrar o que vem preenchido). */
async function comNomes(d) {
	const nome = async (sql, valor) => {
		if (!(n(valor) > 0)) return '';
		const [r] = await b.consultar(sql, { c: n(valor) }).catch(() => [null]);
		return r ? texto(r.nome) : '';
	};
	return {
		...d,
		tipo_recebimento_nome: await nome(`SELECT TRIM(NOME) AS nome FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, d.tipo_recebimento),
		plano_nome: await nome(`SELECT TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) AS nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, d.plano),
		centro_nome: await nome(`SELECT TRIM(NOME) AS nome FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, d.centro),
		projeto_nome: await nome(`SELECT TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :c`, d.projeto),
		atividade_nome: await nome(`SELECT TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :c`, d.atividade),
	};
}

/** Confere os dados dos títulos novos (definirDadosNovosTitulos + códigos existentes). Devolve os dados ou lança 422. */
async function validarDadosNovos(dados = {}) {
	const d = {
		tipo_recebimento: n(dados.tipo_recebimento), plano: n(dados.plano), centro: n(dados.centro), projeto: n(dados.projeto),
		atividade: n(dados.atividade), competencia: String(dados.competencia || '').trim(),
	};
	const erros = [];
	if (!(d.tipo_recebimento > 0)) erros.push('Informe o tipo de recebimento dos novos títulos.');
	if (!competenciaValida(d.competencia)) erros.push('Competência inválida. Informe no formato mm/aaaa.');
	if (d.atividade > 0 && !(d.projeto > 0)) erros.push('A atividade exige o projeto.');
	const existe = async (sql, c) => {
		const [r] = await b.consultar(sql, { c }).catch(() => [null]);
		return !!r;
	};
	if (d.tipo_recebimento > 0 && !(await existe(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, d.tipo_recebimento))) erros.push(`Tipo de recebimento ${d.tipo_recebimento} não encontrado.`);
	if (d.plano > 0 && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, d.plano))) erros.push(`Plano financeiro ${d.plano} não encontrado.`);
	if (d.centro > 0 && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, d.centro))) erros.push(`Centro de custo ${d.centro} não encontrado.`);
	if (d.projeto > 0 && !(await existe(`SELECT ID_PROJETO FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :c`, d.projeto))) erros.push(`Projeto ${d.projeto} não encontrado.`);
	if (d.atividade > 0) {
		const [r] = await b.consultar(`SELECT ID_ATIVIDADE FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: d.atividade, p: d.projeto }).catch(() => [null]);
		if (!r) erros.push(`A atividade ${d.atividade} não pertence ao projeto ${d.projeto}.`);
	}
	if (erros.length) throw new ErroLink(422, erros.join(' '), { erros });
	return d;
}

// ------------------------------------------------------------------------------------------------ rateios

/** Juros/desconto rateados pelo valor de cada título; a diferença de centavos fica no último (ratearBaixaDireta). */
function ratear(valores, juros, desconto) {
	const total = valores.reduce((s, v) => s + r2(v), 0);
	const j = [];
	const d = [];
	let somaJ = 0;
	let somaD = 0;
	valores.forEach((v, i) => {
		const ultimo = i === valores.length - 1;
		const pj = !ultimo && total > 0 ? r2((juros * v) / total) : r2(juros - somaJ);
		const pd = !ultimo && total > 0 ? r2((desconto * v) / total) : r2(desconto - somaD);
		j.push(pj);
		d.push(pd);
		somaJ = r2(somaJ + pj);
		somaD = r2(somaD + pd);
	});
	return { juros: j, desconto: d };
}

/** Juros e desconto da baixa do título avulso: os do link; link antigo sem eles, a diferença para o valor cobrado. */
function ajustesDoAvulso(link, valorTitulo) {
	let juros = r2(link.valor_juros);
	let desconto = r2(link.valor_desconto);
	if (!juros && !desconto && r2(link.valor_cobrado) > 0) {
		const diferenca = r2(r2(link.valor_cobrado) - r2(valorTitulo));
		if (diferenca > 0) juros = diferenca;
		else if (diferenca < 0) desconto = -diferenca;
	}
	return { juros, desconto };
}

// --------------------------------------------------------------------------------------------- efetivar

/** Avisos dos boletos registrados pela API do banco (o desktop faz essa comunicação). */
async function avisosDeBoleto(t, origens, novos = []) {
	const avisos = [];
	if (origens.length) {
		const comBoleto = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento FROM ${b.FIN()}.ct_receb
			WHERE CODIGO IN (:lista) AND DATA_REGISTRO_BOLETO_API > '1900-01-01' AND IFNULL(BAIXADO_API, 'N') <> 'S'`, { lista: origens }, t).catch(() => []);
		for (const c of comBoleto) avisos.push(`ATENÇÃO: o boleto do título ${texto(c.documento)} está registrado no banco pela API. Comunique a baixa ao banco pelo MaestriaTech desktop (Contas a receber).`);
	}
	if (novos.length) {
		const comCobranca = await b.consultar(`SELECT R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento FROM ${b.FIN()}.ct_receb R JOIN ${b.FIN()}.tip_rece T ON T.CODIGO = R.TIPO_RECEBIMENTO
			WHERE R.CODIGO IN (:lista) AND T.COBRANCA = 'S'`, { lista: novos }, t).catch(() => []);
		for (const c of comCobranca) avisos.push(`O título gerado ${c.codigo} (${texto(c.documento)}) tem tipo de recebimento com cobrança: registre o boleto no banco pelo MaestriaTech desktop ou inclua-o na remessa.`);
	}
	return avisos;
}

async function pendenciaOnvio(t, titulo, empresa) {
	const empresas = await b.consultar(`SELECT EMPRESA_ID AS empresa FROM ${b.PRI()}.integracao_onvio WHERE ATIVO = 'S' AND EMPRESA_ID = :e
		AND IFNULL(INTEGRAR_CONTAS_RECEBER, 'S') <> 'N'`, { e: n(empresa) }, t).catch(() => []);
	for (const e of empresas) {
		await b.executar(`INSERT INTO ${b.PRI()}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
			VALUES (:titulo, 'CONTA_RECEBER', 'ONVIO', NOW(), :empresa, 2, '', 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = NOW()`, { titulo: n(titulo), empresa: n(e.empresa) }, t);
	}
}

/** Relê o link travado na transação e confere que continua pendente do mesmo jeito. */
async function relerTravado(t, link, tipoEsperado) {
	const atual = await lerLink(t, link.id, { travar: true });
	const p = atual ? await pendente(atual, t) : { tipo: 'sumiu' };
	if (p.tipo !== tipoEsperado) throw new ErroLink(409, 'O link mudou enquanto era efetivado (outra rotina já o liquidou). Atualize a tela.');
	return atual;
}

async function efetivarAvulso(link, cartaoId, logs) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const atual = await relerTravado(t, link, 'avulso');
		const [tit] = await b.consultar(`SELECT VALOR AS valor FROM ${b.FIN()}.ct_receb WHERE CODIGO = :c`, { c: n(atual.ct_receb_id) }, t);
		const { juros, desconto } = ajustesDoAvulso(atual, tit.valor);
		const codBaixa = await b.proximoCodigoBaixa(t);
		const r = await baixa.link.baixarTitulo(t, { codigo: atual.ct_receb_id, link: atual, juros, desconto, cartaoId, codBaixa, logs });
		if (atual.pix && atual.pix_id) await pix.marcarBaixada(t, atual.pix_id);
		return { mensagem: `Pagamento confirmado: título ${r.documento || atual.ct_receb_id} baixado.`, baixas: [r] };
	}));
}

async function efetivarOrcamento(link, cartaoId, logs) {
	const [orc] = await b.consultar(`SELECT FILIAL AS filial, CLIENTE AS cliente, VENDEDOR AS vendedor FROM ${b.PRI()}.cad_orca WHERE CODIGO = :c`, { c: n(link.orcamento_id) });
	if (!orc) throw new ErroLink(409, `Orçamento ${link.orcamento_id} não encontrado.`);
	const [p] = await b.consultar(`SELECT TIPO_RECEBIMENTO_CREDITO_ORCAMENTO_ID AS tipo, PLANO_FINANCEIRO_CREDITO_ORCAMENTO_ID AS plano,
			CENTRO_CUSTO_CREDITO_ORCAMENTO_ID AS centro, PROJETO_CREDITO_ORCAMENTO_ID AS projeto, ATIVIDADE_CREDITO_ORCAMENTO_ID AS atividade
		FROM ${b.PRI()}.integracao_increazy WHERE EMPRESA_ID = :f ORDER BY (ATIVOECOMMERCE = 'S') DESC, ID DESC LIMIT 1`, { f: n(orc.filial) });
	if (!p) throw new ErroLink(409, `Parâmetros do MaestriaTech Pagamentos não encontrados para a empresa ${orc.filial}.`);
	if (!(n(p.tipo) > 0)) throw new ErroLink(409, 'O tipo de recebimento para crédito de orçamento não está configurado nos parâmetros do MaestriaTech Pagamentos.');
	const [cli] = await b.consultar(`SELECT TRIM(NOME) AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: n(orc.cliente) });
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const atual = await relerTravado(t, link, 'orcamento');
		const codBaixa = await b.proximoCodigoBaixa(t);
		const r = await baixa.link.gerarTituloDoOrcamento(t, {
			link: atual, cartaoId, codBaixa, logs,
			dados: {
				orcamento: atual.orcamento_id, filial: orc.filial, cliente: orc.cliente, clienteNome: cli ? texto(cli.nome) : '', vendedor: orc.vendedor,
				tipoRecebimento: n(p.tipo), plano: n(p.plano), centro: n(p.centro), projeto: n(p.projeto), atividade: n(p.atividade), valor: atual.valor_link,
			},
		});
		await b.executar(`UPDATE ${T.link()} SET CT_RECEB_ID = :novo WHERE ID = :id`, { novo: r.codigo, id: atual.id }, t);
		if (atual.pix) {
			await pix.sincronizarVinculo(t, atual.id);
			if (atual.pix_id) await pix.marcarBaixada(t, atual.pix_id);
		}
		await pendenciaOnvio(t, r.codigo, orc.filial);
		logs.push(`TITULO GERADO E BAIXADO A PARTIR DO LINK DE PAGAMENTO DO ORCAMENTO NUM. ${atual.orcamento_id} - Cod.: ${r.codigo}; Valor: ${b.moeda(r.valor_pago)}`);
		return { mensagem: `Pagamento confirmado: título gerado e baixado (nº ${r.codigo}).`, baixas: [r], titulo_gerado: r.codigo };
	}));
}

async function origensDoLink(t, linkId) {
	return b.consultar(`SELECT CT_RECEB_ID AS codigo, VALOR_ORIGINAL AS valor FROM ${T.titulo()} WHERE LINK_ID = :id ORDER BY ID`, { id: n(linkId) }, t);
}

async function efetivarBaixaDireta(link, cartaoId, logs) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const atual = await relerTravado(t, link, 'baixa_direta');
		const origens = await origensDoLink(t, atual.id);
		if (!origens.length) throw new ErroLink(409, `Composição do link ${atual.id} não encontrada.`);
		const rateio = ratear(origens.map((o) => r2(o.valor)), r2(atual.valor_juros), r2(atual.valor_desconto));
		const codBaixa = await b.proximoCodigoBaixa(t);
		const baixas = [];
		for (let i = 0; i < origens.length; i++) {
			baixas.push(await baixa.link.baixarTitulo(t, { codigo: origens[i].codigo, link: atual, juros: rateio.juros[i], desconto: rateio.desconto[i], cartaoId, codBaixa, logs }));
		}
		await b.executar(`UPDATE ${T.link()} SET STATUS_AGRUPAMENTO = 'EFETIVADO', DATA_EFETIVACAO = NOW(), MENSAGEM_ERRO = NULL WHERE ID = :id`, { id: atual.id }, t);
		if (atual.pix && atual.pix_id) await pix.marcarBaixada(t, atual.pix_id);
		const lista = origens.map((o) => n(o.codigo));
		logs.push(`BAIXA DIRETA DO LINK DE PAGAMENTO ${atual.id} EFETIVADA. TITULOS: ${lista.join(', ')}; JUROS: ${b.moeda(atual.valor_juros)}; DESCONTO: ${b.moeda(atual.valor_desconto)}`);
		return { mensagem: 'Pagamento confirmado: baixa dos títulos do link efetuada.', baixas, avisos: await avisosDeBoleto(t, lista) };
	}));
}

async function efetivarAgrupamento(link, cartaoId, dadosNovos, logs) {
	return b.comTravaCodBaixa(() => agrupamento.comTrava('R', () => b.emTransacao(null, async (t) => {
		const atual = await relerTravado(t, link, 'agrupamento');
		const origens = (await origensDoLink(t, atual.id)).map((o) => n(o.codigo));
		if (!origens.length) throw new ErroLink(409, `Composição do agrupamento não encontrada para o link ${atual.id}.`);
		const parcelas = await b.consultar(`SELECT ID AS id, TIPO AS tipo, PARCELA AS parcela, TRIM(DOCUMENTO) AS documento, VALOR AS valor,
				DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, TRIM(COMPETENCIA) AS competencia, IFNULL(CT_RECEB_ID_GERADO, 0) AS gerado
			FROM ${T.parcela()} WHERE LINK_ID = :id ORDER BY ID`, { id: atual.id }, t);
		let grupo = n(atual.agrup_destino);
		let gerados = parcelas.map((p) => n(p.gerado));
		let avisos = [];
		// Passo 1: agrupamento (uma vez só; link com o agrupamento já feito pelo desktop segue para a baixa)
		if (!(grupo > 0)) {
			if (!dadosNovos) throw new ErroLink(409, 'Informe os dados dos novos títulos antes de efetivar o agrupamento.', { pendente: 'dados_novos' });
			avisos = avisos.concat(await avisosDeBoleto(t, origens));
			const novos = parcelas.map((p) => ({
				parcela: p.parcela, documento: texto(p.documento), valor: r2(p.valor), vencimento: p.vencimento,
				competencia: dadosNovos.competencia || texto(p.competencia),
			}));
			const feito = await agrupamento.agruparCopiandoOrigem(t, { origens, novos, prefixo: PREFIXO_AGRUPAMENTO(origens), sobrescrever: dadosNovos });
			grupo = feito.grupo;
			gerados = feito.gerados;
			for (let i = 0; i < parcelas.length; i++) {
				await b.executar(`UPDATE ${T.parcela()} SET CT_RECEB_ID_GERADO = :novo WHERE ID = :id`, { novo: gerados[i], id: parcelas[i].id }, t);
			}
			await b.executar(`UPDATE ${T.link()} SET AGRUP_DESTINO = :grupo WHERE ID = :id`, { grupo, id: atual.id }, t);
			avisos = avisos.concat(await avisosDeBoleto(t, [], gerados.filter((g, i) => parcelas[i].tipo === 'RESTANTE')));
		}
		// Passo 2: baixa da parcela do link
		const indiceLink = parcelas.findIndex((p) => p.tipo === 'LINK');
		const tituloLink = indiceLink >= 0 ? gerados[indiceLink] : 0;
		if (!(tituloLink > 0)) throw new ErroLink(409, `Título da parcela do link não encontrado para o link ${atual.id}.`);
		const codBaixa = await b.proximoCodigoBaixa(t);
		const r = await baixa.link.baixarTitulo(t, { codigo: tituloLink, link: atual, cartaoId, codBaixa, logs });
		// Passo 3: conclui
		await b.executar(`UPDATE ${T.link()} SET STATUS_AGRUPAMENTO = 'EFETIVADO', DATA_EFETIVACAO = NOW(), MENSAGEM_ERRO = NULL WHERE ID = :id`, { id: atual.id }, t);
		if (atual.pix && atual.pix_id) await pix.marcarBaixada(t, atual.pix_id);
		logs.push(`AGRUPAMENTO DO LINK DE PAGAMENTO ${atual.id} EFETIVADO. AGRUP: ${grupo}; TITULOS ORIGEM: ${origens.join(', ')}; TITULO DO LINK BAIXADO: ${tituloLink}`);
		return { mensagem: 'Pagamento confirmado: reagrupamento dos títulos e baixa da parcela do link efetuados.', baixas: [r], grupo, gerados, avisos };
	})));
}

/** Agrupamento com falha: STATUS_AGRUPAMENTO = ERRO com a mensagem (marcarErro), fora da transação desfeita. */
function marcarErro(linkId, mensagem) {
	return b.executar(`UPDATE ${T.link()} SET STATUS_AGRUPAMENTO = 'ERRO', MENSAGEM_ERRO = :msg WHERE ID = :id AND AGRUPAMENTO = 'S'`,
		{ msg: String(mensagem || '').slice(0, 500), id: n(linkId) }).catch(() => 0);
}

/**
 * Efetiva o link pago. opcoes: { dadosNovos?, logs } (o cartão escolhido é gravado antes pelo controller).
 * Devolve { efetivado: true, mensagem, avisos, baixas } ou { pendencia: 'cartao' | 'dados_novos', ... } quando falta
 * uma escolha do usuário; { efetivado: false, motivo } quando não há o que fazer.
 */
async function efetivar(linkId, { dadosNovos = null, logs = [] } = {}) {
	const link = await lerLink(null, linkId);
	if (!link) throw new ErroLink(404, `Link de pagamento ${linkId} não encontrado.`);
	const p = await pendente(link);
	const MOTIVOS = {
		nao_pago: 'O link ainda não foi pago: atualize a situação antes de efetivar.',
		liquidado: 'O pagamento deste link já foi efetivado.',
		cancelado: 'O agrupamento deste link foi cancelado.',
		sem_titulo: 'O título vinculado ao link não existe mais: confira o recebimento em Contas a receber.',
		agrupado: 'O título vinculado ao link foi substituído por um agrupamento/desmembramento: baixe o título gerado em Contas a receber.',
	};
	if (MOTIVOS[p.tipo]) return { efetivado: false, motivo: MOTIVOS[p.tipo], situacao: p.tipo };

	const escolha = await cartao.resolver(null, link);
	if (escolha.pendente) return { efetivado: false, pendencia: 'cartao', cartao: escolha.opcoes };

	let dados = null;
	if (p.tipo === 'agrupamento' && !(n(link.agrup_destino) > 0)) {
		if (!dadosNovos) return { efetivado: false, pendencia: 'dados_novos', dados_novos: await sugestaoDadosNovos(link) };
		dados = await validarDadosNovos(dadosNovos);
	}
	try {
		let r;
		if (p.tipo === 'orcamento') r = await efetivarOrcamento(link, escolha.codigo, logs);
		else if (p.tipo === 'baixa_direta') r = await efetivarBaixaDireta(link, escolha.codigo, logs);
		else if (p.tipo === 'agrupamento') r = await efetivarAgrupamento(link, escolha.codigo, dados, logs);
		else r = await efetivarAvulso(link, escolha.codigo, logs);
		return { efetivado: true, avisos: [], ...r };
	} catch (erro) {
		if (link.agrupamento) {
			await marcarErro(link.id, erro.message);
			logs.push(`FALHA AO EFETIVAR O AGRUPAMENTO DO LINK DE PAGAMENTO ${link.id}: ${erro.message}`);
		} else if (link.origem === 'ORCAMENTO') {
			logs.push(`FALHA AO GERAR/BAIXAR O TITULO DO ORCAMENTO A PARTIR DO LINK DE PAGAMENTO ${link.id}: ${erro.message}`);
		}
		throw erro;
	}
}

module.exports = { atualizar, consultarNoServico, efetivar, pendente, sugestaoDadosNovos, validarDadosNovos, ratear, ajustesDoAvulso, cancelarAgrupamento, competenciaValida };
