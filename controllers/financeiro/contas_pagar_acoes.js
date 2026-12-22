const { QueryTypes, Op } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const rateioServico = require('../../services/financeiro/rateio');
const rateioRecalculo = require('../../services/financeiro/rateio_recalculo');

/*
 * Prévia e "Mais ações" da listagem de Financeiro > Contas a pagar (as do menu da consulta de pagamentos do SAX
 * desktop, FINANCEIRO/PAGAR.pas), com as permissões do desktop (115 - Pagamentos - Lançamentos):
 *
 *   GET  /contas_pagar/:id/resumo        prévia: título, fornecedor, valores, situação, aprovação, origem, rateio e baixa
 *   GET  /contas_pagar/:id/baixa         120.08  detalhes da baixa: contas/caixa, cheques e créditos usados
 *   GET  /contas_pagar/:id/agrupamento   115.06  títulos de origem e de destino de um agrupamento/desmembramento
 *   GET  /contas_pagar/:id/rateios       115.01  rateio do título (plano, centro, projeto, atividade); pode_alterar com 115.21
 *   PUT  /contas_pagar/:id/rateios       115.21  grava o rateio (services/financeiro/rateio.js)
 *   GET  /contas_pagar/:id/rateios/recalculo  115.21  antes e depois do rateio pelo valor do título (services/financeiro/rateio_recalculo.js)
 *   GET  /contas_pagar/rateios/divergentes    115.21  títulos em que a soma do rateio não bate com o valor
 *   POST /contas_pagar/rateios/recalcular     115.21  recalcula os títulos escolhidos (até 300)
 *   GET  /contas_pagar/:id/historico     115.01  históricos do título (historico_pagar)
 *   POST /contas_pagar/:id/historico     115.03  inclui um histórico
 *   POST /contas_pagar/:id/duplicar      115.02  novo título com os dados deste (como o desktop: documento com '*', vencimento hoje)
 *   GET  /contas_pagar/:id/recibo        115.12  dados do recibo de pagamento (título baixado)
 *
 * Todas seguem as empresas liberadas para o usuário, a lista de fornecedores do colaborador, a origem visível
 * (143.07 faturamento / 162.01 manuais) e, sem 115.23, só os títulos aprovados.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements, transaction) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas';
const PERMISSOES = {
	consultar: { codigo: '115.01', acao: 'consultar contas a pagar', funcao: '115 - Geral &gt; Marcar Consultar (115.01)' },
	novo: { codigo: '115.02', acao: 'duplicar contas a pagar', funcao: '115 - Geral &gt; Marcar Novo (115.02)' },
	alterar: { codigo: '115.03', acao: 'incluir históricos em contas a pagar', funcao: '115 - Geral &gt; Marcar Alterar (115.03)' },
	agrupamento: { codigo: '115.06', acao: 'ver o agrupamento de títulos', funcao: '115 - Geral &gt; Marcar Origem (115.06)' },
	recibo: { codigo: '115.12', acao: 'emitir recibos de pagamentos baixados', funcao: '115 - Geral &gt; Marcar Emitir Recibo (baixados) (115.12)' },
	rateios: { codigo: '115.21', acao: 'ratear títulos a pagar', funcao: '115 - Geral &gt; Marcar Ratear (115.21)' },
	semAprovacao: { codigo: '115.23', acao: 'visualizar pagamentos sem aprovação', funcao: '115 - Geral &gt; Marcar Visualizar pagamento sem aprovação (115.23)' },
	baixa: { codigo: '120.08', acao: 'ver os detalhes da baixa', caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de contas', funcao: '120 - Conciliação / Lançamentos &gt; Marcar Detalhes (120.08)' },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho || CAMINHO} &gt; ${p.funcao}</small>`;
const pode = async (req, p) => req.supervisor === 'S' || helper.verificarPermissao(p.codigo, req.userId);
async function exigir(req, res, ...lista) {
	for (const p of lista) {
		if (!(await pode(req, p))) { res.status(403).json({ message: aviso(p) }); return false; }
	}
	return true;
}

/** Título da rota respeitando empresa liberada, lista do colaborador e aprovação (ou null com a resposta enviada). */
async function tituloDaRota(req, res) {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [t] = await consultar(`SELECT * FROM ${FIN()}.ct_pagar WHERE CODIGO = :codigo`, { codigo });
	if (!t || !(await filiais.liberada(req, t.FILIAL)) || !(await fornecedorColaborador.liberado(req, t.FORNECEDOR))) {
		res.status(404).json({ message: 'Título não encontrado.' });
		return null;
	}
	// Origem que o usuário não vê (143.07 faturamento / 162.01 manuais), como a listagem
	if (await require('./contas_pagar').barrarOrigem(req, res, t.CHAVE_MVTO)) return null;
	// Aprovador da alçada vê os títulos da cadeia dele mesmo sem 115.23
	if (t.LIBERADO_PAGAMENTO !== 'S' && (await require('../../utils/aprovacao_pagar').exige(req, t.FILIAL))
		&& !(await require('../../services/financeiro/alcada/motor').aprovadorDoTitulo(req.userId, t.CODIGO))) {
		res.status(403).json({ message: aviso(PERMISSOES.semAprovacao) });
		return null;
	}
	return t;
}
module.exports.tituloDaRota = tituloDaRota;
const pago = (t) => n(t.VALOR_PAGO) > 0 && !!dataIso(t.DATA_PGTO);

/** GET /contas_pagar/:id/resumo */
module.exports.resumo = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.consultar))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = { codigo: t.CODIGO, fornecedor: t.FORNECEDOR, filial: t.FILIAL, plano: t.CENTRO_CUSTO, depart: t.DEPART, tipo: t.TIPO_PAGAMENTO, nf: n(t.CHAVE_MVTO), aprovador: n(t.APROVADOR_ID) };
		const [[f], [nomes], [nf], [rateio], [historicos], [movimento]] = await Promise.all([
			consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj, TRIM(TELEFONE) telefone, TRIM(CELULAR) celular, TRIM(EMAIL) email,
				TRIM(CHAVE_PIX) chave_pix, TRIM(BANCO) banco, TRIM(AGENCIA) agencia, TRIM(CONTA) conta FROM ${PUB()}.cad_forn WHERE CODIGO = :fornecedor`, r),
			consultar(`SELECT (SELECT TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) FROM ${PRI()}.empresas WHERE FILIAL = :filial) empresa,
				(SELECT TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) FROM ${PRI()}.plano_financeiro WHERE CODIGO = :plano AND :plano > 0) plano,
				(SELECT TRIM(NOME) FROM ${PRI()}.centro_custo WHERE CODIGO = :depart AND :depart > 0) centro_custo,
				(SELECT TRIM(NOME) FROM ${FIN()}.tip_rece WHERE CODIGO = :tipo AND :tipo > 0 ORDER BY FILIAL = :filial DESC LIMIT 1) tipo_pagamento,
				(SELECT TRIM(COALESCE(NULLIF(TRIM(APELIDO), ''), NOME)) FROM ${PUB()}.cad_vend WHERE CODIGO = :aprovador AND :aprovador > 0) aprovador`, r).catch(() => [{}]),
			r.nf ? consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.DATA_EMISSAO data, nf.TOTAL_NF total FROM ${PRI()}.cad_nf nf WHERE nf.CODIGO = :nf`, r) : [[]],
			consultar(`SELECT COUNT(*) linhas, COALESCE(SUM(VALOR), 0) valor FROM ${FIN()}.ct_rateio WHERE PAGAR_ID = :codigo`, r),
			consultar(`SELECT COUNT(*) total FROM ${FIN()}.historico_pagar WHERE PAGAR_ID = :codigo`, r),
			pago(t) ? consultar(`SELECT TRIM(cm.NOME) conta, mv.DATA_MVTO data FROM ${FIN()}.contas_mvtos x
				JOIN ${FIN()}.mv_conta mv ON mv.CODIGO = x.MVTO_CONTA LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = mv.CONTA
				WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'P' ORDER BY x.CODIGO DESC LIMIT 1`, r) : [[]],
		]);
		const [param] = await consultar(`SELECT EXIBIR_NOME_CLI_FOR v FROM ${PRI()}.parametros LIMIT 1`);
		const vencimento = dataIso(t.VENCIMENTO);
		const situacao = pago(t) ? 'pago' : n(t.AGRUP_DESTINO) > 0 ? 'agrupado' : dataIso(t.INADIMPLENCIA) ? 'perdido' : vencimento && vencimento < hoje() ? 'vencido' : 'aberto';
		res.json({
			codigo: helper.verificarCodificarPk(t.CODIGO), documento: texto(t.DOCUMENTO), parcela: n(t.PARCELA), filial: t.FILIAL, empresa: (nomes && nomes.empresa) || '',
			nome_exibido: param && String(param.v || '').toUpperCase() === 'F' ? 'F' : 'R',
			fornecedor: { codigo: helper.verificarCodificarPk(t.FORNECEDOR), ...(f || {}) },
			valor: r2(t.VALOR), valor_pago: r2(t.VALOR_PAGO), juros: r2(t.JUROS), desconto: r2(t.DESCONTO), multa: r2(t.VALOR_MULTA),
			vencimento, lancamento: dataIso(t.DATA_LANCAMENTO), competencia: texto(t.COMPETENCIA), data_pagamento: dataIso(t.DATA_PGTO),
			tem_moeda: n(t.MOEDA_ID) > 0, situacao, perdido: dataIso(t.INADIMPLENCIA), aceite: t.ACEITE === 'S', provisao: t.PROVISAO === 'S', historico: texto(t.HISTORICO), id_interna: texto(t.ID_INTERNA),
			plano: (nomes && nomes.plano) || '', centro_custo: (nomes && nomes.centro_custo) || '', tipo_pagamento: (nomes && nomes.tipo_pagamento) || '',
			aprovado: t.LIBERADO_PAGAMENTO === 'S', aprovador: (nomes && nomes.aprovador) || '', data_aprovacao: t.DATA_APROVACAO ? String(t.DATA_APROVACAO instanceof Date ? t.DATA_APROVACAO.toISOString() : t.DATA_APROVACAO).slice(0, 16) : null,
			retrabalho: n(t.RETRABALHO_ID) ? await require('../../services/ppcp/retrabalho_vinculos').resumo(t.RETRABALHO_ID) : null,
			nota: nf && nf.codigo ? { codigo: nf.codigo, numero: nf.numero, data: dataIso(nf.data), total: r2(nf.total) } : null,
			agrupamento: { origem: n(t.AGRUP_ORIGEM), destino: n(t.AGRUP_DESTINO) },
			rateio: { linhas: n(rateio.linhas), valor: r2(rateio.valor) },
			historicos: n(historicos.total),
			baixa: pago(t) ? { conta: (movimento && movimento.conta) || (n(t.COD_CAIXA) ? 'Caixa' : ''), data: dataIso(t.DATA_PGTO) } : null,
		});
	} catch (erro) {
		console.error('Resumo do contas a pagar:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do título.' });
	}
};

/** GET /contas_pagar/:id/baixa — como MostraRecebPaga.pas (modo pagamento). */
module.exports.baixa = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.baixa))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		if (!(n(t.VALOR_PAGO) > 0)) return res.status(409).json({ message: 'Este título ainda não foi pago.' });
		const r = { codigo: t.CODIGO };
		const [contas, creditos, cheques] = await Promise.all([
			consultar(`SELECT mv.DATA_MVTO data, mv.VALOR valor, mv.CREDITO_DEBITO tipo, TRIM(CONVERT(CAST(mv.HISTORICO AS CHAR CHARACTER SET latin1) USING utf8)) historico, TRIM(cm.NOME) conta,
				mv.CONCILIADO conciliado FROM ${FIN()}.contas_mvtos x JOIN ${FIN()}.mv_conta mv ON mv.CODIGO = x.MVTO_CONTA LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = mv.CONTA
				WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'P' ORDER BY mv.DATA_MVTO, mv.CODIGO`, r),
			consultar(`SELECT cf.DATA data, cf.VALOR valor, TRIM(CONVERT(CAST(cf.HISTORICO AS CHAR CHARACTER SET latin1) USING utf8)) historico FROM ${FIN()}.contas_cred x
				JOIN ${FIN()}.cred_forn cf ON cf.CODIGO = x.CREDITO WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'P'`, r).catch(() => []),
			consultar(`SELECT ce.NUMERO numero, ce.VALOR valor, ce.VENCIMENTO vencimento, TRIM(cm.NOME) conta FROM ${FIN()}.contas_cheques x
				JOIN ${FIN()}.che_emit ce ON ce.CODIGO = x.CHEQ_EMIT_RECEB LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = ce.CONTA
				WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'P' AND x.EMIT_RECEB = 'E'`, r).catch(() => []),
		]);
		const multa = r2(n(t.VALOR) - n(t.DESCONTO) - n(t.VALOR_PAGO) - n(t.JUROS));
		res.json({
			data_pagamento: dataIso(t.DATA_PGTO), valor: r2(t.VALOR), valor_pago: r2(t.VALOR_PAGO), juros: r2(t.JUROS), desconto: r2(t.DESCONTO),
			multa: multa < 0 ? -multa : 0, caixa: n(t.COD_CAIXA) > 0,
			contas: contas.map((c) => ({ data: dataIso(c.data), valor: r2(c.valor), tipo: c.tipo, historico: c.historico || '', conta: c.conta || '', conciliado: c.conciliado === 'S' })),
			creditos: creditos.map((c) => ({ data: dataIso(c.data), valor: r2(c.valor), historico: c.historico || '' })),
			cheques: cheques.map((c) => ({ numero: c.numero, valor: r2(c.valor), vencimento: dataIso(c.vencimento), conta: c.conta || '' })),
		});
	} catch (erro) {
		console.error('Baixa do contas a pagar:', erro);
		res.status(500).json({ message: 'Erro ao consultar a baixa do título.' });
	}
};

const resumoTitulo = (t) => ({
	codigo: helper.verificarCodificarPk(t.CODIGO), documento: texto(t.DOCUMENTO), parcela: n(t.PARCELA), valor: r2(t.VALOR), vencimento: dataIso(t.VENCIMENTO),
	valor_pago: r2(t.VALOR_PAGO), data_pagamento: dataIso(t.DATA_PGTO),
});

/** GET /contas_pagar/:id/agrupamento — originais (AGRUP_DESTINO = grupo) e resultantes (AGRUP_ORIGEM = grupo). */
module.exports.agrupamento = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.agrupamento))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const [origem, destino] = await Promise.all([
			n(t.AGRUP_ORIGEM) ? consultar(`SELECT * FROM ${FIN()}.ct_pagar WHERE AGRUP_DESTINO = :g ORDER BY VENCIMENTO, CODIGO`, { g: n(t.AGRUP_ORIGEM) }) : [],
			n(t.AGRUP_DESTINO) ? consultar(`SELECT * FROM ${FIN()}.ct_pagar WHERE AGRUP_ORIGEM = :g ORDER BY VENCIMENTO, CODIGO`, { g: n(t.AGRUP_DESTINO) }) : [],
		]);
		res.json({ origem: origem.map(resumoTitulo), destino: destino.map(resumoTitulo), agrupado: n(t.AGRUP_DESTINO) > 0, gerado: n(t.AGRUP_ORIGEM) > 0 });
	} catch (erro) {
		console.error('Agrupamento do contas a pagar:', erro);
		res.status(500).json({ message: 'Erro ao consultar o agrupamento.' });
	}
};

/**
 * GET /contas_pagar/:id/rateios — janela de rateio: abre para quem consulta o título (115.01); `pode_alterar` diz se o
 * usuário tem "Ratear" (115.21). Sem ela a janela é só leitura e gravar mostra o aviso.
 */
module.exports.rateios = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.consultar))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const dados = await rateioServico.consultaTela(null, 'P', t.CODIGO);
		const podeAlterar = !!(await pode(req, PERMISSOES.rateios));
		res.json({ ...dados, pode_alterar: podeAlterar, aviso_permissao: podeAlterar ? '' : aviso(PERMISSOES.rateios) });
	} catch (erro) {
		console.error('Rateios do contas a pagar:', erro);
		res.status(500).json({ message: 'Erro ao consultar o rateio.' });
	}
};

/**
 * PUT /contas_pagar/:id/rateios { linhas: [{ id?, plano, centro?, projeto?, atividade?, valor }] } — grava o rateio
 * (lista vazia remove). 115.21; 409 para título pago, parcial ou agrupado; 422 com `erros` (soma, repetição, vínculos).
 */
module.exports.salvarRateios = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.rateios))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = await financeiro.transaction((transaction) => rateioServico.salvar(transaction, { tipo: 'P', codigo: t.CODIGO, linhas: (req.body || {}).linhas, usuario: req.userId }));
		await auditoria.registrar(req, r.log);
		res.json({ message: r.depois.length ? 'Rateio gravado.' : 'Rateio removido: vale o plano financeiro e o centro de custo do título.', linhas: r.depois.length });
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error('Gravar rateio do contas a pagar:', erro);
		res.status(500).json({ message: 'Não foi possível gravar o rateio agora.' });
	}
};

/** Dos códigos, os que o usuário vê na listagem (empresa, fornecedor do colaborador, origem e aprovação). */
async function visiveis(req, codigos) {
	const pagar = require('./contas_pagar');
	const f = await pagar.montarFiltros(req, { situacao: 'todos', agrupamento: 'todos' });
	if (f.erro) throw Object.assign(new Error(f.erro.message), { status: f.erro.status });
	const linhas = await require('../../models/financeiro/contas_pagar').findAll({ attributes: ['codigo'], where: { [Op.and]: [f.where, { codigo: { [Op.in]: codigos } }] }, raw: true });
	return linhas.map((l) => n(l.codigo));
}

function erroRateio(res, erro, acao) {
	if (erro && erro.status) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	console.error(`Rateio do contas a pagar (${acao}):`, erro);
	return res.status(500).json({ message: `Não foi possível ${acao} agora. Tente novamente.` });
}

/** GET /contas_pagar/:id/rateios/recalculo — antes e depois do rateio, sem gravar (115.21). */
module.exports.recalculoRateio = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.rateios))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = await rateioRecalculo.previa(t.CODIGO);
		res.json({ ...r, titulo: { ...r.titulo, codigo: helper.verificarCodificarPk(r.titulo.codigo) } });
	} catch (erro) {
		return erroRateio(res, erro, 'calcular o rateio');
	}
};

/** GET /contas_pagar/rateios/divergentes — títulos em que a soma do rateio não bate com o valor (115.21). */
module.exports.rateiosDivergentes = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.rateios))) return;
		const r = await rateioRecalculo.divergentes({ visiveis: (l) => visiveis(req, l) });
		res.json({ ...r, data: r.data.map((l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo) })) });
	} catch (erro) {
		return erroRateio(res, erro, 'listar os rateios divergentes');
	}
};

/** POST /contas_pagar/rateios/recalcular { codigos } — tudo ou nada, até 300 títulos (115.21). */
module.exports.recalcularRateios = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.rateios))) return;
		const recebidos = (req.body || {}).codigos;
		const codigos = [...new Set((Array.isArray(recebidos) ? recebidos : []).map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter((c) => c > 0))];
		if (codigos.length && codigos.length <= rateioRecalculo.LIMITE) {
			const vistos = new Set(await visiveis(req, codigos));
			const fora = codigos.filter((c) => !vistos.has(c));
			if (fora.length) return res.status(404).json({ message: `Título(s) não encontrado(s): ${fora.map((c) => helper.verificarCodificarPk(c)).join(', ')}. Nenhum rateio foi recalculado.` });
		}
		const feitos = await rateioRecalculo.aplicar(codigos);
		for (const f of feitos) await auditoria.registrar(req, f.log);
		const qtd = feitos.length;
		res.json({
			message: !qtd ? 'Nada a recalcular: o rateio já está certo.' : qtd === 1 ? 'Rateio recalculado pelo valor do título.' : `Rateio de ${qtd} títulos recalculado.`,
			recalculados: feitos.map((f) => helper.verificarCodificarPk(f.codigo)),
		});
	} catch (erro) {
		return erroRateio(res, erro, 'recalcular o rateio');
	}
};

/** GET/POST /contas_pagar/:id/historico — históricos do título (HistoricoPagamentos.pas). */
module.exports.historico = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.consultar))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const linhas = await consultar(`SELECT h.ID id, h.DATA data, TIME_FORMAT(h.HORA, '%H:%i') hora, h.HISTORICO historico, TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) usuario
			FROM ${FIN()}.historico_pagar h LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.VENDEDOR_ID WHERE h.PAGAR_ID = :codigo ORDER BY h.DATA DESC, h.HORA DESC, h.ID DESC`, { codigo: t.CODIGO });
		res.json({ total: linhas.length, data: linhas.map((l) => ({ id: l.id, data: dataIso(l.data), hora: l.hora || '', historico: texto(l.historico), usuario: l.usuario || '' })) });
	} catch (erro) {
		console.error('Históricos do contas a pagar:', erro);
		res.status(500).json({ message: 'Erro ao consultar os históricos.' });
	}
};

module.exports.incluirHistorico = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.alterar))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const historico = String((req.body || {}).historico || '').trim();
		if (!historico) return res.status(422).json({ message: 'Escreva o histórico.', erros: ['Escreva o histórico.'] });
		if (historico.length > 5000) return res.status(422).json({ message: 'O histórico deve ter até 5.000 caracteres.' });
		const agora = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });
		await financeiro.query(`INSERT INTO ${FIN()}.historico_pagar (PAGAR_ID, VENDEDOR_ID, DATA, HORA, HISTORICO) VALUES (:codigo, :usuario, :data, :hora, :historico)`,
			{ replacements: { codigo: t.CODIGO, usuario: Number(req.userId) || 0, data: agora.slice(0, 10), hora: agora.slice(11, 19), historico } });
		await auditoria.registrar(req, { tabela: 'ct_pagar', entidade: 'Contas a pagar', registroId: t.CODIGO, acao: 'A', descricao: `doc. ${texto(t.DOCUMENTO)} - histórico incluído`,
			antes: { historico_incluido: '' }, depois: { historico_incluido: historico }, rotulos: { historico_incluido: 'Histórico incluído' } });
		res.status(201).json({ ok: true });
	} catch (erro) {
		console.error('Incluir histórico do contas a pagar:', erro);
		res.status(500).json({ message: 'Não foi possível incluir o histórico.' });
	}
};

/** POST /contas_pagar/:id/duplicar — como a duplicação do desktop (PAGAR.pas): vencimento e lançamento hoje, sem baixa nem aprovação. */
const COPIADOS = ['FILIAL', 'TIPO_PAGAMENTO', 'PARCIAL', 'FORNECEDOR', 'COMPRADOR', 'VALOR', 'SERIE', 'CENTRO_CUSTO', 'DEPART', 'HISTORICO', 'ID_PROJETO', 'ID_ATIVIDADE', 'RETRABALHO_ID', 'APROVADOR_ID', 'PROVISAO', 'MOEDA_ID', 'indice_moeda', 'VALOR_MOEDA_CONVERTIDO'];
module.exports.duplicar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.novo))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const colunas = COPIADOS.filter((c) => Object.prototype.hasOwnProperty.call(t, c));
		const dia = hoje();
		// O título duplicado nasce em aberto (VALOR_PAGO 0, sem data de pagamento) — baixas-somente-leitura
		const [novo] = await financeiro.query(`INSERT INTO ${FIN()}.ct_pagar (${colunas.join(', ')}, DOCUMENTO, PARCELA, VENCIMENTO, DATA_LANCAMENTO, COMPETENCIA, VALOR_PAGO, DESCONTO, JUROS, CHAVE_MVTO, LIBERADO_PAGAMENTO)
			SELECT ${colunas.join(', ')}, LEFT(CONCAT(TRIM(DOCUMENTO), '*'), 30), PARCELA, :dia, :dia, :competencia, 0, 0, 0, 0, 'N' FROM ${FIN()}.ct_pagar WHERE CODIGO = :codigo`,
		{ replacements: { codigo: t.CODIGO, dia, competencia: `${dia.slice(5, 7)}/${dia.slice(0, 4)}` }, type: QueryTypes.INSERT });
		await auditoria.registrar(req, { tabela: 'ct_pagar', entidade: 'Contas a pagar', registroId: novo, acao: 'I', descricao: `doc. ${texto(t.DOCUMENTO)}* (duplicado do título ${t.CODIGO})`,
			depois: { origem: `Título ${t.CODIGO}`, valor: r2(t.VALOR) }, rotulos: { origem: 'Duplicado de', valor: 'Valor' } });
		res.status(201).json({ codigo: helper.verificarCodificarPk(novo), message: `O título foi duplicado! Novo contas a pagar gerado: ${novo}.` });
	} catch (erro) {
		console.error('Duplicar contas a pagar:', erro);
		res.status(500).json({ message: 'Não foi possível duplicar o título agora.' });
	}
};

/** GET /contas_pagar/:id/recibo — dados do recibo do pagamento (Recibo.pas): empresa, fornecedor, valor e referência. */
module.exports.recibo = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.recibo))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		if (!pago(t)) return res.status(409).json({ message: 'O recibo é emitido para títulos pagos.' });
		const [[e], [f]] = await Promise.all([
			consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro,
				TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(TELEFONE) telefone FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: t.FILIAL }),
			consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro,
				TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep FROM ${PUB()}.cad_forn WHERE CODIGO = :fornecedor`, { fornecedor: t.FORNECEDOR }),
		]);
		const acrescimo = r2(n(t.JUROS) + n(t.VALOR_MULTA));
		const vencimento = dataIso(t.VENCIMENTO);
		const referencia = `Pagamento do documento: ${texto(t.DOCUMENTO)}; Parcela: ${n(t.PARCELA)}; Vencimento: ${vencimento ? vencimento.split('-').reverse().join('/') : ''}${texto(t.HISTORICO) ? ` - ${texto(t.HISTORICO)}` : ''}${acrescimo > 0 ? `; Acrescido do valor: ${acrescimo.toFixed(2).replace('.', ',')}` : ''}`;
		res.json({ empresa: e || {}, fornecedor: f || {}, valor: r2(t.VALOR_PAGO), data_pagamento: dataIso(t.DATA_PGTO), referencia, codigo: t.CODIGO });
	} catch (erro) {
		console.error('Recibo do contas a pagar:', erro);
		res.status(500).json({ message: 'Erro ao montar o recibo.' });
	}
};
