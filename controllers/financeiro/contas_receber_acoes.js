const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const { textoBanco } = require('../../utils/texto_banco');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const receber = require('./contas_receber');
const rateioServico = require('../../services/financeiro/rateio');
const situacoes = require('../../services/financeiro/titulo_situacoes');
const comprovanteServico = require('../../services/financeiro/baixa/comprovante');
const filiais = require('../../utils/filiais_usuario');
const modelos = require('../../services/documentos/modelos');
const motor = require('../../services/documentos/motor');
const recebimentoDoc = require('../../services/documentos/provedores/recebimento');
const indiceTitulo = require('../../services/financeiro/indice_titulo');

/*
 * Prévia e "Mais ações" da listagem de Financeiro > Contas a receber (as do menu da consulta de recebimentos do SAX
 * desktop, FINANCEIRO/u_consultaReceber.pas), com as permissões do desktop:
 *
 *   GET    /contas_receber/:id/resumo                      102.01  prévia: título, cliente, valores, situação, origem, cobrança e baixa
 *   GET    /contas_receber/:id/baixa                       120.08  detalhes da baixa: contas/caixa, cheques e créditos usados
 *   GET    /contas_receber/:id/agrupamento                 102.07  títulos de origem e de destino de um agrupamento/desmembramento
 *   GET    /contas_receber/:id/rateios                     102.01  rateio do título (plano, centro, projeto, atividade); pode_alterar com 102.33
 *   PUT    /contas_receber/:id/rateios                     102.33  grava o rateio (services/financeiro/rateio.js)
 *   GET    /contas_receber/:id/historico_cobranca          102.06  históricos de cobrança (hist_cob)
 *   POST   /contas_receber/:id/historico_cobranca          102.06  inclui um histórico de cobrança (com promessa de pagamento)
 *   DELETE /contas_receber/:id/historico_cobranca/:hist    102.23  exclui um histórico de cobrança
 *   POST   /contas_receber/:id/duplicar                    102.02  novo título com os dados deste (documento com '*', vencimento e lançamento hoje)
 *   GET    /contas_receber/:id/recibo                      142.02 (baixado) / 102.15 (não baixado)  dados do recibo
 *   GET    /contas_receber/:id/comprovante                 142.02  dados do comprovante de pagamento (todos os títulos da baixa)
 *   GET    /contas_receber/:id/recibo/documento            142.02  recibo personalizado (Modelos de documentos) pronto para o PDF
 *   GET    /contas_receber/recibo_modelos                  102.01  empresas com modelo de recibo personalizado para o usuário
 *
 * Todas seguem as empresas liberadas e a visibilidade do contas a receber (vendedor/departamento, origem e 142.04).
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
	const t = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const texto = (v) => textoBanco(v).trim();
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas';
const PERMISSOES = {
	novo: { codigo: '102.02', acao: 'duplicar títulos a receber', funcao: '102 - Geral &gt; Marcar Novo (102.02)' },
	cobranca: { codigo: '102.06', acao: 'consultar e incluir históricos de cobrança', funcao: '102 - Geral &gt; Marcar Histórico de cobrança (102.06)' },
	excluirCobranca: { codigo: '102.23', acao: 'excluir históricos de cobrança', funcao: '102 - Geral &gt; Marcar Excluir Histórico de Cobrança (102.23)' },
	agrupamento: { codigo: '102.07', acao: 'ver o agrupamento de títulos', funcao: '102 - Geral &gt; Marcar Origem (102.07)' },
	reciboAberto: { codigo: '102.15', acao: 'emitir recibo de títulos ainda não baixados', funcao: '102 - Geral &gt; Marcar Emitir Recibo (não-baixados) (102.15)' },
	reciboBaixado: { codigo: '142.02', acao: 'emitir recibo de títulos baixados', funcao: '142 - Baixados &gt; Marcar Emitir Recibo (142.02)' },
	rateios: { codigo: '102.33', acao: 'ratear títulos a receber', funcao: '102 - Geral &gt; Marcar Ratear (102.33)' },
	baixa: { codigo: '120.08', acao: 'ver os detalhes da baixa', caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de contas', funcao: '120 - Conciliação / Lançamentos &gt; Marcar Detalhes (120.08)' },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho || CAMINHO} &gt; ${p.funcao}</small>`;
const pode = async (req, p) => req.supervisor === 'S' || req.restrito || helper.verificarPermissao(p.codigo, req.userId);
async function exigir(req, res, ...lista) {
	for (const p of lista) {
		if (!(await pode(req, p))) { res.status(403).json({ message: aviso(p), permissao: p.codigo }); return false; }
	}
	return true;
}

/** Título da rota com as colunas em maiúsculas (SELECT *), já conferido pela regra de visibilidade. */
async function tituloDaRota(req, res) {
	const t = await receber.tituloDaRota(req, res);
	if (!t) return null;
	const [linha] = await consultar(`SELECT * FROM ${FIN()}.ct_receb WHERE CODIGO = :codigo`, { codigo: t.codigo });
	return linha || null;
}
const recebido = (t) => receber.baixado(t);

/** GET /contas_receber/:id/resumo */
module.exports.resumo = async function (req, res) {
	try {
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = { codigo: t.CODIGO, cliente: t.CLIENTE, filial: t.FILIAL, plano: t.CENTRO_CUSTO, depart: t.DEPART, tipo: t.TIPO_RECEBIMENTO, nf: n(t.CHAVE_MVTO), vendedor: n(t.VENDEDOR), serie: n(t.SERIE), projeto: n(t.ID_PROJETO), conta_desconto: n(t.CONTA_DESCONTO) };
		const [[c], [nomes], [nf], [rateio], [cobranca], [movimento], [pix], [promessa]] = await Promise.all([
			consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(CPF) cpf, TRIM(TELEFONE_COM) telefone, TRIM(TELEFONE_RES) telefone_res, TRIM(CELULAR) celular,
				TRIM(EMAIL) email, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep, BLOQUEADO bloqueado, ATIVO ativo
				FROM ${PUB()}.cad_clie WHERE CODIGO = :cliente`, r),
			consultar(`SELECT (SELECT TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) FROM ${PRI()}.empresas WHERE FILIAL = :filial) empresa,
				(SELECT TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) FROM ${PRI()}.plano_financeiro WHERE CODIGO = :plano AND :plano > 0) plano,
				(SELECT TRIM(NOME) FROM ${PRI()}.centro_custo WHERE CODIGO = :depart AND :depart > 0) centro_custo,
				(SELECT TRIM(NOME) FROM ${FIN()}.tip_rece WHERE CODIGO = :tipo AND :tipo > 0 LIMIT 1) tipo_recebimento,
				(SELECT COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) FROM ${PUB()}.cad_vend WHERE CODIGO = :vendedor AND :vendedor > 0) vendedor,
				(SELECT TRIM(NOME) FROM ${PRI()}.series WHERE CODIGO = :serie AND :serie > 0) serie,
				(SELECT TRIM(DESCRICAO) FROM ${PUB()}.projeto WHERE ID_PROJETO = :projeto AND :projeto > 0) projeto,
				(SELECT TRIM(NOME) FROM ${FIN()}.ct_mvto WHERE CODIGO = :conta_desconto AND :conta_desconto > 0) conta_desconto`, r).catch(() => [{}]),
			r.nf ? consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.DATA_EMISSAO data, nf.TOTAL_NF total, TRIM(s.NOME) serie FROM ${PRI()}.cad_nf nf LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE WHERE nf.CODIGO = :nf`, r).catch(() => [null]) : [null],
			consultar(`SELECT COUNT(*) linhas, COALESCE(SUM(VALOR), 0) valor FROM ${FIN()}.ct_rateio WHERE RECEBER_ID = :codigo`, r),
			consultar(`SELECT COUNT(*) total, MAX(CONCAT(DATA_LANCAMENTO, ' ', HORA_LANCAMENTO)) ultimo FROM ${FIN()}.hist_cob WHERE CODIGO_CR = :codigo`, r).catch(() => [{}]),
			recebido(t) ? consultar(`SELECT TRIM(cm.NOME) conta, mv.DATA_MVTO data FROM ${FIN()}.contas_mvtos x
				JOIN ${FIN()}.mv_conta mv ON mv.CODIGO = x.MVTO_CONTA LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = mv.CONTA
				WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'R' ORDER BY x.CODIGO DESC LIMIT 1`, r) : [null],
			consultar(`SELECT EMV emv FROM ${FIN()}.conta_receber_pix WHERE CONTA_RECEBER_ID = :codigo AND IFNULL(EMV, '') <> '' ORDER BY ID DESC LIMIT 1`, r).catch(() => [null]),
			consultar(`SELECT MAX(PROMESSA_PAGAMENTO) data FROM ${PRI()}.promessa_cliente WHERE CLIENTE_ID = :cliente`, r).catch(() => [null]),
		]);
		const [param] = await consultar(`SELECT EXIBIR_NOME_CLI_FOR v FROM ${PRI()}.parametros LIMIT 1`).catch(() => [null]);
		// Cobrança registrada pelo SAX Web: situação do boleto no banco (selo e ações da prévia)
		const cobrancaFiltros = require('./cobranca_filtros');
		const cobrancaRegistrada = await cobrancaFiltros.cobrancaRegistradaEmUso();
		const boletoBanco = cobrancaRegistrada ? cobrancaFiltros.boletoBanco((await cobrancaFiltros.boletosNoBanco([t.CODIGO])).get(n(t.CODIGO))) : null;
		const usaIndice = await indiceTitulo.ligado();
		res.json({
			cobranca_registrada: cobrancaRegistrada, boleto_banco: boletoBanco,
			usa_indice: usaIndice, tem_indice: usaIndice && n(t.INDICE_FINANCEIRO_ID) > 0, tem_moeda: n(t.MOEDA_ID) > 0,
			codigo: helper.verificarCodificarPk(t.CODIGO), documento: texto(t.DOCUMENTO), parcela: n(t.PARCELA), filial: t.FILIAL, empresa: (nomes && nomes.empresa) || '',
			nome_exibido: param && String(param.v || '').toUpperCase() === 'F' ? 'F' : 'R',
			cliente: { codigo: helper.verificarCodificarPk(t.CLIENTE), ...(c || {}) },
			valor: r2(t.VALOR), valor_pago: r2(t.VALOR_PAGO), juros: r2(t.JUROS), desconto: r2(t.DESCONTO), acrescimo: r2(t.ACRESCIMO), multa: r2(t.VALOR_MULTA),
			vencimento: dataIso(t.VENCIMENTO), lancamento: dataIso(t.DATA_LANCAMENTO), competencia: receber.competenciaDesktop(t.COMPETENCIA) || texto(t.COMPETENCIA),
			data_pagamento: dataIso(t.DATA_PGTO), situacao: receber.situacaoDe(t), provisao: t.PROVISAO === 'S', antecipado: t.RECEBIMENTO_ANTECIPADO === 'S',
			historico: receber.textoHistorico(t.HISTORICO).trim(),
			plano: (nomes && nomes.plano) || '', centro_custo: (nomes && nomes.centro_custo) || '', tipo_recebimento: (nomes && nomes.tipo_recebimento) || '',
			vendedor: (nomes && nomes.vendedor) || '', serie: (nomes && nomes.serie) || '', projeto: (nomes && nomes.projeto) || '',
			num_bloqueto: texto(t.NUM_BLOQUETO), linha_digitavel: texto(t.LINHA_DIGITAVEL), pix: pix && pix.emv ? String(pix.emv) : '',
			promessa: dataIso(t.PROMESSADEPAGAMENTO) || null, promessa_cliente: promessa ? dataIso(promessa.data) : null,
			cobranca: { em_remessa: t.EM_REMESSA === 'S', impresso: t.IMPRESSO === 'S', cartorio: dataIso(t.CARTORIO), caucao: dataIso(t.CAUCAO), perdido: dataIso(t.INADIMPLENCIA), protesto: situacoes.emProtesto(t.DATA_PROTESTO_ENT, t.DATA_PROTESTO_SAI) ? dataIso(t.DATA_PROTESTO_ENT) : null, motivo_perdido: dataIso(t.INADIMPLENCIA) ? texto(t.OBS_PERDIDO) : '',
				descontado: dataIso(t.DATA_DESCONTO) ? { data: dataIso(t.DATA_DESCONTO), conta: (nomes && nomes.conta_desconto) || '' } : null },
			nota: nf && nf.codigo ? { codigo: nf.codigo, numero: nf.numero, serie: nf.serie || '', data: dataIso(nf.data), total: r2(nf.total) } : null,
			agrupamento: { origem: n(t.AGRUP_ORIGEM), destino: n(t.AGRUP_DESTINO) },
			rateio: { linhas: n(rateio && rateio.linhas), valor: r2(rateio && rateio.valor) },
			historicos_cobranca: n(cobranca && cobranca.total), ultimo_historico: cobranca && cobranca.ultimo ? String(cobranca.ultimo).slice(0, 16) : null,
			baixa: recebido(t) ? { conta: (movimento && movimento.conta) || (n(t.COD_CAIXA) ? 'Caixa' : ''), data: dataIso(t.DATA_PGTO) } : null,
		});
	} catch (erro) {
		console.error('Resumo do contas a receber:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do título.' });
	}
};

/** GET /contas_receber/:id/baixa — como MostraRecebPaga.pas (modo recebimento). */
module.exports.baixa = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.baixa))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		if (!recebido(t)) return res.status(409).json({ message: 'Este título ainda não foi recebido.' });
		const r = { codigo: t.CODIGO };
		const [contas, caixa, creditos, cheques, cartoes] = await Promise.all([
			consultar(`SELECT mv.DATA_MVTO data, mv.VALOR valor, mv.CREDITO_DEBITO tipo, TRIM(CONVERT(CAST(mv.HISTORICO AS CHAR CHARACTER SET latin1) USING utf8)) historico, TRIM(cm.NOME) conta,
				mv.CONCILIADO conciliado FROM ${FIN()}.contas_mvtos x JOIN ${FIN()}.mv_conta mv ON mv.CODIGO = x.MVTO_CONTA LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = mv.CONTA
				WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'R' ORDER BY mv.DATA_MVTO, mv.CODIGO`, r),
			consultar(`SELECT m.VALOR valor, m.CREDITO_DEBITO tipo, m.TIPO_RECEBIMENTO especie, m.COD_MOVCAIXA sessao, TRIM(cx.NOME) caixa
				FROM ${FIN()}.caixas_mvtos x JOIN ${FIN()}.mv_caixa m ON m.CODIGO = x.MVTO_CAIXA LEFT JOIN ${FIN()}.mov_caixa mc ON mc.CODIGO = m.COD_MOVCAIXA
				LEFT JOIN ${FIN()}.ct_mvto cx ON cx.CODIGO = mc.COD_CX WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'R' ORDER BY m.CODIGO`, r).catch(() => []),
			consultar(`SELECT cc.DATA data, cc.VALOR valor, TRIM(CONVERT(CAST(cc.HISTORICO AS CHAR CHARACTER SET latin1) USING utf8)) historico FROM ${FIN()}.contas_cred x
				JOIN ${FIN()}.cred_clie cc ON cc.CODIGO = x.CREDITO WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'R'`, r).catch(() => []),
			consultar(`SELECT TRIM(ch.NUM_CHEQUE) numero, ch.VALOR valor, ch.VENCIMENTO vencimento, TRIM(ch.EMITENTE) emitente FROM ${FIN()}.contas_cheques x
				JOIN ${FIN()}.cheques ch ON ch.CODIGO = x.CHEQ_EMIT_RECEB WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'R' AND x.EMIT_RECEB = 'R'`, r).catch(() => []),
			consultar(`SELECT cm.VALOR_BRUTO valor, cm.DATA_LANCAMENTO data FROM ${FIN()}.contas_cartoes x JOIN ${FIN()}.cartao_mvtos cm ON cm.CODIGO = x.CARTAO WHERE x.CT_RECEB = :codigo`, r).catch(() => []),
		]);
		res.json({
			data_pagamento: dataIso(t.DATA_PGTO), valor: r2(t.VALOR), valor_pago: r2(t.VALOR_PAGO), juros: r2(t.JUROS), desconto: r2(t.DESCONTO),
			multa: r2(t.VALOR_MULTA), acrescimo: r2(t.ACRESCIMO), caixa: n(t.COD_CAIXA) > 0,
			contas: contas.map((c) => ({ data: dataIso(c.data), valor: r2(c.valor), tipo: c.tipo, historico: c.historico || '', conta: c.conta || '', conciliado: c.conciliado === 'S' })),
			// mv_caixa não tem data: vale a do recebimento
			lancamentos_caixa: caixa.map((c) => ({ data: dataIso(t.DATA_PGTO), valor: r2(c.valor), tipo: c.tipo, especie: c.especie, sessao: c.sessao, caixa: c.caixa || '' })),
			creditos: creditos.map((c) => ({ data: dataIso(c.data), valor: r2(c.valor), historico: c.historico || '' })),
			cheques: cheques.map((c) => ({ numero: c.numero, valor: r2(c.valor), vencimento: dataIso(c.vencimento), emitente: c.emitente || '' })),
			cartoes: cartoes.map((c) => ({ data: dataIso(c.data), valor: r2(c.valor) })),
		});
	} catch (erro) {
		console.error('Baixa do contas a receber:', erro);
		res.status(500).json({ message: 'Erro ao consultar a baixa do título.' });
	}
};

const resumoTitulo = (t) => ({
	codigo: helper.verificarCodificarPk(t.CODIGO), documento: texto(t.DOCUMENTO), parcela: n(t.PARCELA), valor: r2(t.VALOR), vencimento: dataIso(t.VENCIMENTO),
	valor_pago: r2(t.VALOR_PAGO), data_pagamento: dataIso(t.DATA_PGTO),
});

/** GET /contas_receber/:id/agrupamento — originais (AGRUP_DESTINO = grupo) e resultantes (AGRUP_ORIGEM = grupo). */
module.exports.agrupamento = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.agrupamento))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const [origem, destino] = await Promise.all([
			n(t.AGRUP_ORIGEM) ? consultar(`SELECT * FROM ${FIN()}.ct_receb WHERE AGRUP_DESTINO = :g ORDER BY VENCIMENTO, CODIGO`, { g: n(t.AGRUP_ORIGEM) }) : [],
			n(t.AGRUP_DESTINO) ? consultar(`SELECT * FROM ${FIN()}.ct_receb WHERE AGRUP_ORIGEM = :g ORDER BY VENCIMENTO, CODIGO`, { g: n(t.AGRUP_DESTINO) }) : [],
		]);
		res.json({ origem: origem.map(resumoTitulo), destino: destino.map(resumoTitulo), agrupado: n(t.AGRUP_DESTINO) > 0, gerado: n(t.AGRUP_ORIGEM) > 0 });
	} catch (erro) {
		console.error('Agrupamento do contas a receber:', erro);
		res.status(500).json({ message: 'Erro ao consultar o agrupamento.' });
	}
};

/**
 * GET /contas_receber/:id/rateios — janela de rateio: abre para quem vê o título (visibilidade do contas a receber);
 * `pode_alterar` diz se o usuário tem "Ratear" (102.33). Sem ela a janela é só leitura e gravar mostra o aviso.
 */
module.exports.rateios = async function (req, res) {
	try {
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const dados = await rateioServico.consultaTela(null, 'R', t.CODIGO);
		const podeAlterar = !!(await pode(req, PERMISSOES.rateios));
		res.json({ ...dados, pode_alterar: podeAlterar, aviso_permissao: podeAlterar ? '' : aviso(PERMISSOES.rateios) });
	} catch (erro) {
		console.error('Rateios do contas a receber:', erro);
		res.status(500).json({ message: 'Erro ao consultar o rateio.' });
	}
};

/**
 * PUT /contas_receber/:id/rateios { linhas: [{ id?, plano, centro?, projeto?, atividade?, valor }] } — grava o rateio
 * (lista vazia remove). 102.33; 409 para título recebido, parcial ou agrupado; 422 com `erros` (soma, repetição, vínculos).
 */
module.exports.salvarRateios = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.rateios))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = await financeiro.transaction((transaction) => rateioServico.salvar(transaction, { tipo: 'R', codigo: t.CODIGO, linhas: (req.body || {}).linhas, usuario: req.userId }));
		await auditoria.registrar(req, r.log);
		res.json({ message: r.depois.length ? 'Rateio gravado.' : 'Rateio removido: vale o plano financeiro e o centro de custo do título.', linhas: r.depois.length });
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error('Gravar rateio do contas a receber:', erro);
		res.status(500).json({ message: 'Não foi possível gravar o rateio agora.' });
	}
};

/** GET /contas_receber/:id/historico_cobranca — históricos de cobrança (uHistoricoCobrancaContaReceber.pas). */
module.exports.historicoCobranca = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.cobranca))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const linhas = await consultar(`SELECT h.CODIGO id, h.DATA_LANCAMENTO data, TIME_FORMAT(h.HORA_LANCAMENTO, '%H:%i') hora, h.historico_cobranca historico, h.PROMESSADEPAGAMENTO promessa,
				TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) usuario
			FROM ${FIN()}.hist_cob h LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.COD_USUARIO WHERE h.CODIGO_CR = :codigo ORDER BY h.DATA_LANCAMENTO DESC, h.HORA_LANCAMENTO DESC, h.CODIGO DESC`, { codigo: t.CODIGO });
		res.json({
			total: linhas.length,
			pode_excluir: !!(await pode(req, PERMISSOES.excluirCobranca)),
			data: linhas.map((l) => ({ id: l.id, data: dataIso(l.data), hora: l.hora || '', historico: texto(l.historico), promessa: dataIso(l.promessa), usuario: l.usuario || '' })),
		});
	} catch (erro) {
		console.error('Históricos de cobrança do contas a receber:', erro);
		res.status(500).json({ message: 'Erro ao consultar os históricos de cobrança.' });
	}
};

/** POST /contas_receber/:id/historico_cobranca { historico, promessa? (AAAA-MM-DD) } */
module.exports.incluirHistoricoCobranca = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.cobranca))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const historico = String((req.body || {}).historico || '').trim();
		const promessa = dataIso((req.body || {}).promessa);
		const erros = [];
		if (!historico) erros.push('Escreva o histórico de cobrança.');
		if (historico.length > 5000) erros.push('O histórico deve ter até 5.000 caracteres.');
		if ((req.body || {}).promessa && !promessa) erros.push('Data da promessa de pagamento inválida.');
		if (promessa && promessa < hoje()) erros.push('A promessa de pagamento não pode ser em data passada.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
		const momento = agora();
		await financeiro.transaction(async (transaction) => {
			await financeiro.query(`INSERT INTO ${FIN()}.hist_cob (CODIGO_CR, DATA_LANCAMENTO, HORA_LANCAMENTO, historico_cobranca, PROMESSADEPAGAMENTO, COD_USUARIO)
				VALUES (:codigo, :data, :hora, :historico, :promessa, :usuario)`,
			{ replacements: { codigo: t.CODIGO, data: momento.slice(0, 10), hora: momento.slice(11, 19), historico, promessa: promessa ? `${promessa} 00:00:00` : null, usuario: Number(req.userId) || 0 }, transaction });
			// A promessa mais recente fica também no título (coluna PROMESSADEPAGAMENTO, como o desktop)
			if (promessa) await financeiro.query(`UPDATE ${FIN()}.ct_receb SET PROMESSADEPAGAMENTO = :promessa WHERE CODIGO = :codigo`, { replacements: { promessa: `${promessa} 00:00:00`, codigo: t.CODIGO }, transaction });
		});
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Conta a receber', registroId: t.CODIGO, acao: 'A', descricao: `doc. ${texto(t.DOCUMENTO)} - histórico de cobrança incluído`,
			antes: { historico_cobranca: '', promessa: dataIso(t.PROMESSADEPAGAMENTO) || '' }, depois: { historico_cobranca: historico, promessa: promessa || dataIso(t.PROMESSADEPAGAMENTO) || '' },
			rotulos: { historico_cobranca: 'Histórico de cobrança incluído', promessa: 'Promessa de pagamento' },
		});
		res.status(201).json({ ok: true });
	} catch (erro) {
		console.error('Incluir histórico de cobrança:', erro);
		res.status(500).json({ message: 'Não foi possível incluir o histórico de cobrança.' });
	}
};

/** DELETE /contas_receber/:id/historico_cobranca/:hist */
module.exports.excluirHistoricoCobranca = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.excluirCobranca))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const [h] = await consultar(`SELECT CODIGO id, historico_cobranca historico FROM ${FIN()}.hist_cob WHERE CODIGO = :id AND CODIGO_CR = :codigo`, { id: n(req.params.hist), codigo: t.CODIGO });
		if (!h) return res.status(404).json({ message: 'Histórico de cobrança não encontrado.' });
		await financeiro.query(`DELETE FROM ${FIN()}.hist_cob WHERE CODIGO = :id`, { replacements: { id: h.id } });
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Conta a receber', registroId: t.CODIGO, acao: 'A', descricao: `doc. ${texto(t.DOCUMENTO)} - histórico de cobrança excluído`,
			antes: { historico_cobranca: texto(h.historico) }, depois: { historico_cobranca: '' }, rotulos: { historico_cobranca: 'Histórico de cobrança excluído' },
		});
		res.json({ ok: true });
	} catch (erro) {
		console.error('Excluir histórico de cobrança:', erro);
		res.status(500).json({ message: 'Não foi possível excluir o histórico de cobrança.' });
	}
};

/** POST /contas_receber/:id/duplicar — como a duplicação do desktop: documento com '*', vencimento, lançamento e competência de hoje, em aberto. */
const COPIADOS = ['FILIAL', 'CLIENTE', 'VALOR', 'TIPO_EQUIFAX', 'HISTORICO', 'CENTRO_CUSTO', 'SERIE', 'DEPART', 'TIPO_RECEBIMENTO', 'VENDEDOR', 'ACRESCIMO', 'PARCELA', 'PROVISAO',
	'ID_PROJETO', 'ID_ATIVIDADE', 'VALORDESCONTOPONTUALIDADE', 'CARENCIADESCONTOPONTUALIDADE', 'RESPONSAVEL_FINANCEIRO_ID', 'MOEDA_ID', 'indice_moeda', 'VALOR_MOEDA_CONVERTIDO'];
module.exports.duplicar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.novo))) return;
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const colunas = COPIADOS.filter((c) => Object.prototype.hasOwnProperty.call(t, c));
		const dia = hoje();
		// baixas-somente-leitura: o título duplicado nasce em aberto (VALOR_PAGO 0, sem data de pagamento), sem nota, remessa, boleto nem agrupamento
		const [novo] = await financeiro.query(`INSERT INTO ${FIN()}.ct_receb (${colunas.join(', ')}, DOCUMENTO, VENCIMENTO, DATA_LANCAMENTO, COMPETENCIA, VALOR_PAGO, DESCONTO, JUROS, CHAVE_MVTO,
				NUM_BLOQUETO, IMPRES_DUPLIC, IMPRESSO, EM_REMESSA, PARCIAL, AGRUP_ORIGEM, AGRUP_DESTINO)
			SELECT ${colunas.join(', ')}, LEFT(CONCAT(TRIM(DOCUMENTO), '*'), 50), :dia, :dia, :competencia, 0, 0, 0, 0, '', 'N', 'N', 'N', 'N', 0, 0 FROM ${FIN()}.ct_receb WHERE CODIGO = :codigo`,
		{ replacements: { codigo: t.CODIGO, dia, competencia: `${dia.slice(5, 7)}/${dia.slice(0, 4)}` }, type: QueryTypes.INSERT });
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Conta a receber', registroId: novo, acao: 'I', descricao: `doc. ${texto(t.DOCUMENTO)}* (duplicado do título ${t.CODIGO})`,
			depois: { origem: `Título ${t.CODIGO}`, valor: r2(t.VALOR), vencimento: dia }, rotulos: { origem: 'Duplicado de', valor: 'Valor', vencimento: 'Vencimento' },
		});
		res.status(201).json({ codigo: helper.verificarCodificarPk(novo), message: `O título foi duplicado. Novo título a receber: ${novo}.` });
	} catch (erro) {
		console.error('Duplicar contas a receber:', erro);
		res.status(500).json({ message: 'Não foi possível duplicar o título agora.' });
	}
};

// Valor por extenso (reais e centavos) para o recibo
function extenso(valor) {
	const u = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
	const d = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
	const c = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
	const ate999 = (x) => {
		if (x === 100) return 'cem';
		const partes = [];
		if (x >= 100) partes.push(c[Math.floor(x / 100)]);
		const r = x % 100;
		if (r >= 20) { partes.push(d[Math.floor(r / 10)]); if (r % 10) partes.push(u[r % 10]); } else if (r) partes.push(u[r]);
		return partes.join(' e ');
	};
	const inteiro = Math.floor(valor);
	const centavos = Math.round((valor - inteiro) * 100);
	const grupos = [[1e9, 'bilhão', 'bilhões'], [1e6, 'milhão', 'milhões'], [1e3, 'mil', 'mil'], [1, '', '']];
	let resto = inteiro;
	const partes = [];
	for (const [div, s, p] of grupos) {
		const q = Math.floor(resto / div);
		resto %= div;
		if (!q) continue;
		partes.push({ q, texto: div === 1e3 && q === 1 ? 'mil' : `${ate999(q)}${s ? ` ${q === 1 ? s : p}` : ''}` });
	}
	// "e" antes do último grupo quando ele é menor que cem ou centena redonda (mil e duzentos; mil duzentos e trinta)
	const juntos = partes.map((x, i) => (i === 0 ? x.texto : `${x.q < 100 || x.q % 100 === 0 ? ' e ' : ' '}${x.texto}`)).join('');
	const milhao = inteiro >= 1e6 && inteiro % 1e6 === 0 ? ' de' : '';
	let t = partes.length ? `${juntos}${milhao} ${inteiro === 1 ? 'real' : 'reais'}` : '';
	if (centavos) t += `${t ? ' e ' : ''}${ate999(centavos)} centavo${centavos === 1 ? '' : 's'}`;
	return t || 'zero real';
}

/** GET /contas_receber/:id/recibo — dados do recibo (Recibo1Click): empresa, cliente, valor, extenso e referência. */
module.exports.recibo = async function (req, res) {
	try {
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const pago = recebido(t);
		if (!(await exigir(req, res, pago ? PERMISSOES.reciboBaixado : PERMISSOES.reciboAberto))) return;
		const [[e], [c]] = await Promise.all([
			consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro,
				TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep, TRIM(TELEFONE) telefone FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: t.FILIAL }),
			consultar(`SELECT TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(CPF) cpf, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep
				FROM ${PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente: t.CLIENTE }),
		]);
		const valor = pago ? r2(t.VALOR_PAGO) : r2(n(t.VALOR) - n(t.DESCONTO) + n(t.JUROS) + n(t.VALOR_MULTA) + n(t.ACRESCIMO));
		const vencimento = dataIso(t.VENCIMENTO);
		const historico = receber.textoHistorico(t.HISTORICO).trim();
		const referencia = `Recebimento do documento: ${texto(t.DOCUMENTO)}; Parcela: ${n(t.PARCELA)}; Vencimento: ${vencimento ? vencimento.split('-').reverse().join('/') : ''}${historico ? ` - ${historico}` : ''}`;
		res.json({
			codigo: helper.verificarCodificarPk(t.CODIGO), documento: texto(t.DOCUMENTO), filial: t.FILIAL, baixado: pago, empresa: e || {}, cliente: c || {},
			valor, valor_extenso: extenso(valor), data: pago ? dataIso(t.DATA_PGTO) : hoje(), referencia,
		});
	} catch (erro) {
		console.error('Recibo do contas a receber:', erro);
		res.status(500).json({ message: 'Erro ao montar o recibo.' });
	}
};

/** Comprovante do título da rota (142.02), só com o que o usuário pode ver; responde o erro e devolve null. */
async function comprovanteDaRota(req, res) {
	if (!(await exigir(req, res, PERMISSOES.reciboBaixado))) return null;
	const t = await tituloDaRota(req, res);
	if (!t) return null;
	if (!recebido(t)) { res.status(409).json({ message: 'Este título ainda não foi recebido: o comprovante sai depois da baixa.' }); return null; }
	const [permitidas, acesso, condicaoFilial] = await Promise.all([filiais.permitidas(req), receber.acessoRecebimentos(req), filiais.condicao(req, 'r.FILIAL')]);
	return comprovanteServico.montar(t, {
		visivel: (x) => (permitidas === null || permitidas.includes(n(x.FILIAL))) && receber.tituloLiberado(acesso, x),
		condicaoAbertas: `${condicaoFilial}${receber.condicaoAcesso(acesso, 'r')}`,
	});
}

/** GET /contas_receber/:id/comprovante — comprovante de pagamento (relatorioComprovanteReceb80col.fr3). Só leitura. */
module.exports.comprovante = async function (req, res) {
	try {
		const c = await comprovanteDaRota(req, res);
		if (!c) return;
		const dados = await recebimentoDoc.dados(c);
		res.json({ ...c, empresa: dados.empresa, cliente: dados.cliente, extenso: extenso(c.totais.pago), local_data: dados.recebimento.local_data });
	} catch (erro) {
		console.error('Comprovante de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao montar o comprovante de pagamento.' });
	}
};

/** GET /contas_receber/:id/recibo/documento?modelo= — recibo no modelo da empresa (HTML pronto para o PDF). */
module.exports.reciboDocumento = async function (req, res) {
	try {
		const c = await comprovanteDaRota(req, res);
		if (!c) return;
		const [modelo, disponiveis] = await Promise.all([modelos.escolher(req, recebimentoDoc.TIPO, c.filial, req.query.modelo), modelos.disponiveis(req, recebimentoDoc.TIPO, c.filial)]);
		const titulo = `Recibo ${c.titulos.length === 1 ? c.titulos[0].documento || c.codigo : c.codigo}`;
		const montado = motor.montar(modelo, recebimentoDoc.TIPO, await recebimentoDoc.dados(c), titulo);
		res.json({
			html: montado.html, orientacao: montado.orientacao, titulo, nome_arquivo: `recibo-${c.codigo}`,
			modelo: { codigo: modelo.codigo, descricao: modelo.descricao },
			modelos: disponiveis.map((m) => ({ codigo: m.codigo, descricao: m.descricao, padrao: m.padrao })),
		});
	} catch (erro) {
		if (erro instanceof modelos.ErroModelo) return res.status(erro.tipo === 'nao_encontrado' ? 404 : 422).json({ message: erro.message });
		console.error('Recibo personalizado:', erro);
		res.status(500).json({ message: 'Erro ao montar o recibo personalizado.' });
	}
};

/** GET /contas_receber/recibo_modelos — empresas com modelo de recibo que o usuário pode usar (0 = todas as empresas). */
module.exports.reciboModelos = async function (req, res) {
	try {
		const acesso = await receber.acessoRecebimentos(req);
		res.json({ filiais: acesso.permitido ? await modelos.empresasComModelo(req, recebimentoDoc.TIPO) : [] });
	} catch (erro) {
		console.error('Modelos de recibo:', erro);
		res.status(500).json({ message: 'Erro ao consultar os modelos de recibo.' });
	}
};

module.exports._interno = { extenso };
