const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const b = require('../../services/financeiro/baixa/banco');
const titulo = require('../../services/financeiro/baixa/titulo');
const juros = require('../../services/financeiro/baixa/juros');
const boletoRegistrado = require('../../services/financeiro/baixa/boleto_registrado');
const indice = require('../../services/financeiro/indice_titulo');
const moeda = require('../../services/financeiro/titulo_moeda');
const lancamentoConta = require('../../services/financeiro/lancamento_conta');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const rateio = require('../../services/financeiro/rateio');
const tetoGastos = require('../../services/financeiro/teto_gastos');
const receber = require('./contas_receber');
const pagar = require('./contas_pagar');
const acoesPagar = require('./contas_pagar_acoes');

/*
 * Juros, índice financeiro e atualização monetária dos títulos (Mais ações de Recebimentos e Pagamentos):
 *
 *   GET  /contas_receber/:id/juros?data=            102.01  juros e multa na data, com o mesmo cálculo da baixa; não grava
 *   GET  /contas_receber/:id/indice/simulacao       102.29  título em aberto corrigido mês a mês até o mês atual; não grava
 *   GET  /contas_receber/:id/indice                 102.30  cálculo gravado na baixa de um título recebido
 *   GET  /contas_receber/:id/demonstrativo          102.29 (em aberto) / 102.30 (recebido)  do valor original ao total
 *   GET  /contas_receber/:id/atualizacao_monetaria  102.32  moeda, cotação e valor novo pela última cotação (?cotacao= para outra)
 *   POST /contas_receber/:id/atualizacao_monetaria  102.32  grava a cotação e o valor; com lancar, a diferença na conta
 *   GET e POST /contas_pagar/:id/atualizacao_monetaria      143.08  idem
 *
 * Título que o usuário não vê: 404. SAX desktop: _Shared/CalcJuros.pas, uContaReceberUtils.pas e
 * uFrmAtualizaTituloUnidadeMonetaria.pas. Regras em services/financeiro/indice_titulo.js e titulo_moeda.js.
 */

const n = (v) => Number(v) || 0;
const r2 = b.r2;
const dataIso = (v) => b.dataValida(v) || null;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const recusa = (status, message, extra = {}) => Object.assign(new Error(message), { recusa: { status, message, ...extra } });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';
const GERAL = `${CAMINHO} &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral`;
const PERMISSOES = {
	simular: { codigo: '102.29', acao: 'simular a atualização pelo índice financeiro', caminho: `${GERAL} &gt; Marcar Simular atualização com índice financeiro (102.29)` },
	ver: { codigo: '102.30', acao: 'ver a atualização pelo índice financeiro', caminho: `${GERAL} &gt; Marcar Atualização do índice financeiro (102.30)` },
	monetariaR: { codigo: '102.32', acao: 'fazer a atualização monetária de títulos a receber', caminho: `${GERAL} &gt; Marcar Alterar Índice de Moeda/Valor Convertido (102.32)` },
	monetariaP: { codigo: '143.08', acao: 'fazer a atualização monetária de títulos a pagar', caminho: `${CAMINHO} &gt; Pagamentos &gt; Lançamentos/baixas &gt; 143 - Provenientes de faturamento &gt; Marcar Alterar Índice de Moeda/Valor Convertido (143.08)` },
};
async function exigir(req, p) {
	if (helper.ehSupervisor(req.supervisor) || req.restrito || (await helper.verificarPermissao(p.codigo, req.userId))) return;
	throw recusa(403, `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`, { permissao: p.codigo });
}

const LADO = {
	R: { rota: 'contas_receber', tabela: 'ct_receb', nome: 'a receber', feito: 'recebido', permissao: PERMISSOES.monetariaR, log: () => receber.LOG },
	P: { rota: 'contas_pagar', tabela: 'ct_pagar', nome: 'a pagar', feito: 'pago', permissao: PERMISSOES.monetariaP, log: () => pagar._cadastro.LOG },
};

/** Linha do título da rota, já conferida pela visibilidade da tela (ou null, com a resposta enviada). */
async function linhaDaRota(req, res, tipo) {
	if (tipo === 'P') {
		if (!helper.ehSupervisor(req.supervisor) && !req.restrito && !(await helper.verificarPermissao('115.01', req.userId))) {
			throw recusa(403, `Você não tem permissão para consultar contas a pagar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${pagar.CAMINHO_PERMISSAO} &gt; Marcar Consultar (115.01)</small>`, { permissao: '115.01' });
		}
		return acoesPagar.tituloDaRota(req, res);
	}
	const t = await receber.tituloDaRota(req, res);
	if (!t) return null;
	const [linha] = await b.consultar(`SELECT * FROM ${b.FIN()}.ct_receb WHERE CODIGO = :codigo`, { codigo: t.codigo });
	return linha || null;
}

const cabecalho = (t) => ({ codigo: helper.verificarCodificarPk(t.CODIGO), documento: texto(t.DOCUMENTO), vencimento: dataIso(t.VENCIMENTO), valor: r2(t.VALOR) });
const exigirAberto = (t, feito = 'recebido') => {
	if (titulo.baixado(t)) throw recusa(409, `Este título já foi ${feito}.`);
	if (n(t.AGRUP_DESTINO) > 0) throw recusa(409, 'Este título foi agrupado ou desmembrado em outro. Use o título de destino.');
};

/** Executa a rota e responde os erros de regra (recusa e ErroBaixa) e os de gatilho do banco. */
const rota = (contexto, tipo, rotina) => async (req, res) => {
	try {
		const r = await rotina(req, res, tipo);
		if (r && !res.headersSent) res.json(r);
	} catch (erro) {
		if (erro && erro.recusa) {
			const { status, ...corpo } = erro.recusa;
			return res.status(status).json(corpo);
		}
		if (erro instanceof b.ErroBaixa) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		if (erro instanceof tetoGastos.ErroTetoGastos) return res.status(403).json({ message: erro.mensagem, erros: erro.bloqueios, teto_gastos: true });
		const sql = erro && erro.parent && erro.parent.sqlState === '45000' ? erro.parent.sqlMessage : null;
		if (sql) return res.status(409).json({ message: `Nada foi alterado: ${escapar(sql)}` });
		console.error(`Títulos (${contexto}):`, erro);
		return res.status(500).json({ message: `Não foi possível ${contexto} agora. Tente novamente.` });
	}
};

// ------------------------------------------------------------------------------------------------ juros

async function calcularJuros(req, res) {
	const data = req.query.data ? b.dataValida(req.query.data) : b.agora().data;
	// Dia que não existe (31/02) passa no formato
	const dia = data && new Date(`${data}T00:00:00Z`);
	if (!dia || Number.isNaN(dia.getTime()) || dia.toISOString().slice(0, 10) !== data) throw recusa(422, 'Informe uma data válida.');
	const linha = await linhaDaRota(req, res, 'R');
	if (!linha) return null;
	exigirAberto(linha);
	const tit = await titulo.ler(null, 'R', linha.CODIGO);
	await indice.corrigir(null, [tit], data);
	const regra = (await juros.regras(null, [tit.tipo_recebimento])).get(n(tit.tipo_recebimento)) || null;
	const s = juros.sugestao(tit, regra || {}, data);
	return {
		titulo: { ...cabecalho(linha), acrescimo: r2(tit.acrescimo), desconto: r2(tit.desconto) },
		data, dias_atraso: s.dias_atraso, dias_juros: s.dias_juros, juros: s.juros, multa: s.multa,
		// Juros e multa já gravados no título valem no lugar dos calculados, como na baixa
		juros_do_titulo: n(tit.juros) > 0, multa_do_titulo: n(tit.multa) > 0,
		correcao: tit.correcao ? { indice: tit.correcao.nome, original: tit.correcao.original, corrigido: tit.correcao.corrigido } : null,
		total: r2(tit.valor - r2(tit.desconto) + s.juros + s.multa + r2(tit.acrescimo)),
		regra: regra ? {
			tipo_recebimento: regra.nome || '', juros_dia: n(regra.juros), multa: n(regra.multa), carencia: n(regra.carencia),
			capitalizado: String(regra.tipo_juros).toUpperCase() === 'C', dias_uteis: String(regra.uteis).toUpperCase() === 'S',
		} : null,
	};
}

// ------------------------------------------------------------------------------------------------ índice

async function simularIndice(req, res) {
	await exigir(req, PERMISSOES.simular);
	const linha = await linhaDaRota(req, res, 'R');
	if (!linha) return null;
	exigirAberto(linha);
	if (!(await indice.ligado())) throw recusa(409, 'A atualização de títulos por índice financeiro está desligada (Parâmetros do sistema > "Atualizar títulos por índice financeiro").');
	const i = (await indice.doTitulos(null, [linha.CODIGO])).get(n(linha.CODIGO));
	if (!i) throw recusa(409, 'Este título não tem índice financeiro.');
	const ate = b.agora().data;
	const c = indice.calcular({ ...i, ate });
	const ultimo = i.meses.length ? i.meses[i.meses.length - 1].mes : null;
	return {
		titulo: cabecalho(linha), indice: i.nome || '', forma: indice.FORMAS[i.forma], ate, ...c, diferenca: r2(c.corrigido - c.original),
		// Índice sem o percentual do mês atual: a correção para no último mês cadastrado
		ultimo_mes: ultimo, desatualizado: !!ultimo && ultimo.slice(0, 7) < ate.slice(0, 7),
	};
}

async function verIndice(req, res) {
	await exigir(req, PERMISSOES.ver);
	const linha = await linhaDaRota(req, res, 'R');
	if (!linha) return null;
	if (!titulo.baixado(linha)) throw recusa(409, 'Este título ainda não foi recebido. Use "Simular atualização pelo índice".');
	const g = await indice.gravado(linha.CODIGO);
	return {
		titulo: { ...cabecalho(linha), data_pagamento: dataIso(linha.DATA_PGTO), valor_pago: r2(linha.VALOR_PAGO) },
		calculo: g ? { ...g, forma: indice.FORMAS[g.forma], diferenca: r2(g.corrigido - g.original) } : null,
	};
}

/**
 * Demonstrativo da atualização (desktop: Relatório Analítico de Títulos, relatorioTituloAnalitico.fr3): do valor original
 * ao total, com o índice mês a mês. Título em aberto: calculado até hoje, como a baixa (102.29); recebido: o que foi
 * gravado na baixa (102.30). Não grava nada.
 */
async function demonstrativo(req, res) {
	const linha = await linhaDaRota(req, res, 'R');
	if (!linha) return null;
	const recebido = titulo.baixado(linha);
	await exigir(req, recebido ? PERMISSOES.ver : PERMISSOES.simular);
	if (!(await indice.ligado())) throw recusa(409, 'A atualização de títulos por índice financeiro está desligada (Parâmetros do sistema > "Atualizar títulos por índice financeiro").');
	const i = (await indice.doTitulos(null, [linha.CODIGO])).get(n(linha.CODIGO));
	const hoje = b.agora().data;
	let c; let jurosTitulo = r2(linha.JUROS); let multa = r2(linha.VALOR_MULTA); let dias = 0; let regra = null; let data = dataIso(linha.DATA_PGTO);
	if (recebido) {
		const g = await indice.gravado(linha.CODIGO);
		c = g || { original: r2(linha.VALOR), corrigido: r2(linha.VALOR), meses: [], forma: i ? i.forma : 'SIMPLES' };
	} else {
		exigirAberto(linha);
		if (!i) throw recusa(409, 'Este título não tem índice financeiro.');
		data = hoje;
		c = { ...indice.calcular({ ...i, ate: hoje }), forma: i.forma };
		const tit = await titulo.ler(null, 'R', linha.CODIGO);
		await indice.corrigir(null, [tit], hoje);
		regra = (await juros.regras(null, [tit.tipo_recebimento])).get(n(tit.tipo_recebimento)) || null;
		const s = juros.sugestao(tit, regra || {}, hoje);
		jurosTitulo = s.juros; multa = s.multa; dias = s.dias_atraso;
	}
	const [nomes] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente) AS cliente, (SELECT TRIM(CPF) FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente) AS cliente_documento,
		(SELECT TRIM(DESCRICAO) FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :projeto AND :projeto > 0) AS projeto`, { cliente: n(linha.CLIENTE), projeto: n(linha.ID_PROJETO) });
	const v = {
		original: r2(c.original), correcao: r2(c.corrigido - c.original), corrigido: r2(c.corrigido), juros: jurosTitulo, multa, acrescimo: r2(linha.ACRESCIMO), custas: r2(linha.TARIFA_BANCARIA),
		honorarios: r2(linha.VALOR_HONORARIO_CONTRATADO), desconto: r2(linha.DESCONTO),
	};
	return {
		titulo: { ...cabecalho(linha), parcela: n(linha.PARCELA), filial: n(linha.FILIAL), cliente: (nomes && nomes.cliente) || '', cliente_documento: (nomes && nomes.cliente_documento) || '', projeto: (nomes && nomes.projeto) || '' },
		recebido, data, dias_atraso: dias, indice: (i && i.nome) || '', forma: indice.FORMAS[c.forma] || '', meses: c.meses, valores: v,
		total: r2(v.corrigido + v.juros + v.multa + v.acrescimo + v.custas + v.honorarios - v.desconto), valor_pago: recebido ? r2(linha.VALOR_PAGO) : null,
		juros_dia: regra ? n(regra.juros) : null, percentual_multa: regra ? n(regra.multa) : null,
	};
}

// ------------------------------------------------------------------------------------------------ atualização monetária

/** Motivo que impede a atualização monetária do título (ou ''). `t`: linha da tabela em maiúsculas. */
async function impedimento(tipo, t, transaction = null) {
	if (titulo.baixado(t)) return `Este título já foi ${LADO[tipo].feito}: estorne a baixa antes.`;
	if (n(t.AGRUP_DESTINO) > 0) return 'Este título foi agrupado ou desmembrado em outro. Use o título de destino.';
	if (n(t.REPASSE_FINANCEIRO_PROJETOS_ID) > 0) return 'Título vinculado a um repasse financeiro de projeto não pode ser alterado.';
	if (tipo === 'R') {
		if (n(t.CONTA_DESCONTO) > 0) return 'Este título foi descontado no banco: cancele o desconto antes.';
		const noBanco = (await boletoRegistrado.situacao([n(t.CODIGO)])).has(n(t.CODIGO)) || (t.EM_REMESSA === 'S' && t.BAIXADO_API !== 'S');
		if (noBanco) return 'Este título tem boleto registrado no banco com o valor atual: baixe o boleto antes de atualizar o valor.';
		return '';
	}
	const [remessa] = await b.consultar(`SELECT PAGAR_ID AS c FROM ${b.FIN()}.pagamento_titulo WHERE PAGAR_ID = :c AND SITUACAO IN ('RE', 'AG') LIMIT 1`, { c: n(t.CODIGO) }, transaction)
		.catch((e) => { if (/doesn't exist/i.test(e.message)) return []; throw e; });
	return remessa ? 'Este título está numa remessa de pagamento enviada ao banco: retire-o da remessa antes de atualizar o valor.' : '';
}

function conferirMoeda(m) {
	if (!m) throw recusa(409, 'Este título não tem moeda estrangeira.');
	if (!(m.convertido > 0)) throw recusa(409, `Este título está em ${m.nome}, mas sem o valor na moeda. Informe o valor convertido no cadastro do título no MaestriaTech desktop.`);
}

async function previaMonetaria(req, res, tipo) {
	await exigir(req, LADO[tipo].permissao);
	const linha = await linhaDaRota(req, res, tipo);
	if (!linha) return null;
	const m = await moeda.lerMoeda(null, tipo, linha.CODIGO);
	conferirMoeda(m);
	const motivo = await impedimento(tipo, linha);
	const cotacao = req.query.cotacao || (m.cotacao_atual && m.cotacao_atual.valor);
	const c = cotacao ? moeda.calcular(m, cotacao) : null;
	if (c && c.erro) throw recusa(422, c.erro);
	return { titulo: cabecalho(linha), moeda: m, impedimento: motivo, calculo: c, hoje: b.agora().data };
}

const ROTULOS = { cotacao: 'Cotação da moeda', valor: 'Valor' };

async function gravarMonetaria(req, res, tipo) {
	await exigir(req, LADO[tipo].permissao);
	const linha = await linhaDaRota(req, res, tipo);
	if (!linha) return null;
	const lado = LADO[tipo];
	const d = req.body || {};
	const lancar = d.lancar === true || d.lancar === 'S';
	const codigo = n(linha.CODIGO);
	const r = await db_financeiro.transaction(async (t) => {
		const m = await moeda.lerMoeda(t, tipo, codigo, { travar: true });
		conferirMoeda(m);
		const [atual] = await b.consultar(`SELECT * FROM ${b.FIN()}.${lado.tabela} WHERE CODIGO = :codigo`, { codigo }, t);
		const motivo = await impedimento(tipo, atual, t);
		if (motivo) throw recusa(409, motivo);
		// O valor mudou depois que a janela abriu: a diferença mostrada já não vale
		if (d.valor_atual !== undefined && Math.abs(r2(d.valor_atual) - m.valor) > 0.004) {
			throw recusa(409, `O valor do título mudou para R$ ${b.moeda(m.valor)} depois que a janela foi aberta. Abra de novo e confira.`);
		}
		const c = moeda.calcular(m, d.cotacao);
		if (c.erro) throw recusa(422, c.erro);
		if (!c.diferenca && c.cotacao === m.cotacao_titulo) throw recusa(422, 'O título já está com essa cotação: não há o que atualizar.');
		if (lancar && !c.diferenca) throw recusa(422, 'Não há diferença a lançar na conta: desmarque o lançamento.');
		if (tipo === 'P' && c.diferenca > 0) {
			const teto = await tetoGastos.conferir(req, [tetoGastos.doTitulo({
				centro_custo: atual.CENTRO_CUSTO, depart: atual.DEPART, id_projeto: atual.ID_PROJETO, id_atividade: atual.ID_ATIVIDADE, competencia: texto(atual.COMPETENCIA), valor: c.valor,
			})], { ignorar: [codigo] });
			if (teto.length) throw recusa(403, new tetoGastos.ErroTetoGastos(teto).mensagem, { erros: teto, teto_gastos: true });
		}
		await moeda.gravar(t, tipo, codigo, c);
		const recalculo = await rateio.recalcular(t, tipo, codigo);
		const lancamento = lancar ? await lancamentoConta.lancar({
			conta: d.conta, plano: d.plano, centro: n(atual.DEPART) || '', tipo: moeda.tipoLancamento(tipo, c.diferenca), valor: Math.abs(c.diferenca), data: b.agora().data,
			historico: `ATUALIZAÇÃO MONETÁRIA DO DOCUMENTO ${texto(atual.DOCUMENTO) || codigo}`,
		}, { visivel: (conta) => contasAcesso.visivel(req, conta), transacao: t }) : null;
		return { m, c, recalculo, lancamento, documento: texto(atual.DOCUMENTO) };
	});

	const LOG = lado.log();
	const { m, c } = r;
	const noLancamento = r.lancamento ? `; diferença lançada na conta ${r.lancamento.conta.nome} (lançamento ${r.lancamento.id})` : '';
	await auditoria.registrar(req, {
		tabela: LOG.tabela, entidade: LOG.entidade, registroId: codigo, acao: 'A', rotulos: { ...LOG.rotulos, ...ROTULOS },
		antes: { valor: m.valor, cotacao: m.cotacao_titulo || '' }, depois: { valor: c.valor, cotacao: c.cotacao },
		descricao: `doc. ${r.documento} - atualização monetária (${m.nome})${noLancamento}`,
	});
	if (r.recalculo) await auditoria.registrar(req, r.recalculo.log);
	await auditoria.logDesktop(req, '5', `A UNIDADE MONETÁRIA DO CONTA ${tipo === 'R' ? 'RECEBER' : 'PAGAR'} CÓDIGO: ${codigo} FOI ATUALIZADA; DE: ${b.moeda(m.valor)}; PARA: ${b.moeda(c.valor)}; COTAÇÃO: ${c.cotacao}`);
	if (r.lancamento) await auditoria.logDesktop(req, '1', r.lancamento.log);
	return {
		message: `Título atualizado de R$ ${b.moeda(m.valor)} para R$ ${b.moeda(c.valor)}.${r.lancamento ? ` Diferença de R$ ${b.moeda(Math.abs(c.diferenca))} lançada na conta ${r.lancamento.conta.nome}.` : ''}`,
		valor: c.valor, cotacao: c.cotacao, diferenca: c.diferenca, lancamento: r.lancamento ? { codigo: r.lancamento.id, conta: r.lancamento.conta.codigo, tipo: r.lancamento.tipo } : null,
	};
}

module.exports = {
	juros: rota('calcular os juros', 'R', calcularJuros),
	simularIndice: rota('simular a atualização pelo índice', 'R', simularIndice),
	verIndice: rota('consultar a atualização pelo índice', 'R', verIndice),
	demonstrativo: rota('montar o demonstrativo da atualização', 'R', demonstrativo),
	receber: { previa: rota('preparar a atualização monetária', 'R', previaMonetaria), gravar: rota('gravar a atualização monetária', 'R', gravarMonetaria) },
	pagar: { previa: rota('preparar a atualização monetária', 'P', previaMonetaria), gravar: rota('gravar a atualização monetária', 'P', gravarMonetaria) },
};
