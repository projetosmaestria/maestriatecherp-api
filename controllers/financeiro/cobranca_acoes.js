const Sequelize = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const cobranca = require('./cobranca');
const dados = require('../../services/financeiro/cobranca/dados');
const boletoPdf = require('../../services/financeiro/cobranca/boleto_pdf');

/*
 * Financeiro > Recebimentos > Cobranças: ações sobre os títulos selecionados (desktop: ImprimeDuplicatas.pas).
 * - 2ª via do boleto em PDF (boleto já gerado pelo SAX desktop: linha digitável gravada no título);
 * - alterar o tipo de recebimento (113.02), com a conferência do nosso número do desktop (Cad.VerificaNossoNum).
 * O envio por e-mail/WhatsApp, a carta de cobrança, a duplicata e o recibo ficam em cobranca_envio.js e cobranca_impressos.js.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: Sequelize.QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const LIMITE_PDF = 200;

const nomeTitulo = (x) => `${n(x.codigo)}${t(x.documento) ? ` (doc. ${t(x.documento)}${n(x.parcela) ? `, parcela ${n(x.parcela)}` : ''})` : ''}`;

/**
 * Boletos (2ª via) dos títulos selecionados. Devolve { boletos, titulos } ou responde 422 listando os que não têm
 * boleto gerado, e devolve null.
 */
async function boletosDaSelecao(req, res, codigos) {
	const titulos = await cobranca.titulosDaSelecao(req, res, codigos, LIMITE_PDF);
	if (!titulos) return null;
	const problemas = titulos.map((x) => ({ x, motivo: dados.motivoSemBoleto(x) })).filter((p) => p.motivo);
	if (problemas.length) {
		const lista = problemas.map((p) => `${nomeTitulo(p.x)}: ${p.motivo}`);
		res.status(422).json({ message: `Não há 2ª via para ${problemas.length === 1 ? 'o título' : `${problemas.length} títulos`} selecionado${problemas.length === 1 ? '' : 's'}. Desmarque ${problemas.length === 1 ? 'esse título' : 'esses títulos'} e tente de novo.`, erros: lista });
		return null;
	}
	const apoio = await dados.apoio(titulos);
	return { titulos, boletos: titulos.map((x) => dados.montarBoleto(x, apoio)), apoio };
}

/** Marca o boleto como impresso (desktop: IMPRESSO = 'S' ao imprimir), só nos que ainda não estavam. */
async function marcarImpresso(titulos) {
	const pendentes = titulos.filter((x) => t(x.impresso) !== 'S').map((x) => n(x.codigo));
	if (pendentes.length) await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET IMPRESSO = 'S' WHERE CODIGO IN (:l)`, { replacements: { l: pendentes } });
}

/** POST /cobranca/boleto/pdf { codigos: [..] } — 2ª via dos boletos em um PDF (um por página). */
module.exports.boletoPdf = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.acessar))) return;
		const r = await boletosDaSelecao(req, res, req.body && req.body.codigos);
		if (!r) return;
		const pdf = await boletoPdf.gerar(r.boletos, { titulo: r.boletos.length === 1 ? `Boleto ${r.boletos[0].documento}` : 'Boletos' });
		await marcarImpresso(r.titulos);
		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader('Content-Disposition', `inline; filename="${r.boletos.length === 1 ? `boleto-${r.boletos[0].codigo}` : 'boletos'}.pdf"`);
		res.send(pdf);
	} catch (erro) {
		console.error('2ª via do boleto:', erro);
		res.status(500).json({ message: 'Erro ao gerar a 2ª via do boleto.' });
	}
};

/** GET /cobranca/tipos_recebimento?filial= — tipos ativos (só código, nome, empresa e se gera cobrança). */
module.exports.tiposRecebimento = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.acessar))) return;
		const filial = n(req.query.filial);
		const linhas = await consultar(`SELECT T.CODIGO codigo, TRIM(T.NOME) nome, T.FILIAL filial, IF(T.COBRANCA = 'S' OR TRIM(T.TIPO_COBR) <> '', 'S', 'N') cobranca,
			TRIM(C.BANCO) banco FROM ${FIN()}.tip_rece T LEFT JOIN ${FIN()}.ct_mvto C ON C.CODIGO = T.CONTA
			WHERE T.ATIVO <> 'N' ${filial ? 'AND T.FILIAL = :filial' : ''} ORDER BY T.FILIAL, T.NOME`, { filial });
		res.json({ data: linhas });
	} catch (erro) {
		console.error('Tipos de recebimento da cobrança:', erro);
		res.status(500).json({ message: 'Erro ao carregar os tipos de recebimento.' });
	}
};

/**
 * PUT /cobranca/tipo_recebimento { codigos: [..], tipo_recebimento } — troca o tipo de recebimento dos títulos (113.02).
 * Como o desktop (AlteraTipo): o acréscimo do título passa a ser o do tipo novo, e um título com bloqueto não pode
 * ficar com o mesmo nosso número de outro título do mesmo banco e cedente. A mais que o desktop: só títulos em aberto
 * e o tipo precisa ser da mesma empresa do título (422 com a lista).
 */
module.exports.alterarTipo = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.alterarTipo))) return;
		const corpo = req.body || {};
		const titulos = await cobranca.titulosDaSelecao(req, res, corpo.codigos);
		if (!titulos) return;
		const codigoTipo = n(corpo.tipo_recebimento);
		const [tipo] = codigoTipo ? await consultar(`SELECT T.CODIGO codigo, TRIM(T.NOME) nome, T.FILIAL filial, T.ATIVO ativo, T.ACRESCIMO acrescimo,
			TRIM(T.CEDENTE) cedente, TRIM(C.BANCO) banco FROM ${FIN()}.tip_rece T LEFT JOIN ${FIN()}.ct_mvto C ON C.CODIGO = T.CONTA WHERE T.CODIGO = :c`, { c: codigoTipo }) : [];
		if (!tipo || t(tipo.ativo) === 'N') return res.status(422).json({ message: 'Escolha um tipo de recebimento ativo.', erros: ['Tipo de recebimento não encontrado ou inativo.'] });

		const erros = [];
		titulos.forEach((x) => {
			if (n(x.valor_pago) > 0 || dados.dataIso(x.data_pagamento)) erros.push(`${nomeTitulo(x)}: já foi recebido.`);
			if (n(x.filial) !== n(tipo.filial)) erros.push(`${nomeTitulo(x)}: é da empresa ${n(x.filial)} e o tipo de recebimento é da empresa ${n(tipo.filial)}.`);
		});
		// Nosso número repetido no banco/cedente do tipo novo (desktop: Cad.VerificaNossoNum)
		const comBloqueto = titulos.filter((x) => t(x.num_bloqueto));
		if (comBloqueto.length) {
			const repetidos = await consultar(`SELECT CR.CODIGO codigo, TRIM(CR.NUM_BLOQUETO) bloqueto FROM ${FIN()}.ct_receb CR
				LEFT JOIN ${FIN()}.tip_rece TR ON TR.CODIGO = CR.TIPO_RECEBIMENTO LEFT JOIN ${FIN()}.ct_mvto CM ON CM.CODIGO = TR.CONTA
				WHERE CM.BANCO = :banco AND TR.CEDENTE = :cedente AND CR.NUM_BLOQUETO IN (:nns) AND CR.CODIGO NOT IN (:codigos)`,
			{ banco: t(tipo.banco), cedente: t(tipo.cedente), nns: comBloqueto.map((x) => t(x.num_bloqueto)), codigos: titulos.map((x) => n(x.codigo)) });
			repetidos.forEach((r) => {
				const dono = comBloqueto.find((x) => t(x.num_bloqueto) === t(r.bloqueto));
				erros.push(`${nomeTitulo(dono)}: o bloqueto (nosso número) ${t(r.bloqueto)} já está associado ao título ${n(r.codigo)} nesse banco.`);
			});
		}
		if (erros.length) return res.status(422).json({ message: 'O tipo de recebimento não foi alterado em nenhum título.', erros });

		const acrescimo = Math.round(n(tipo.acrescimo) * 100) / 100;
		const nomesTipos = new Map((await consultar(`SELECT CODIGO c, TRIM(NOME) nome FROM ${FIN()}.tip_rece WHERE CODIGO IN (:l)`,
			{ l: [...new Set([codigoTipo, ...titulos.map((x) => n(x.tipo_recebimento))])] })).map((x) => [n(x.c), x.nome]));
		const rotuloTipo = (c) => (n(c) ? `${n(c)} - ${nomesTipos.get(n(c)) || ''}` : '');
		await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET ACRESCIMO = :acrescimo, TIPO_RECEBIMENTO = :tipo WHERE CODIGO IN (:l)`,
			{ replacements: { acrescimo, tipo: codigoTipo, l: titulos.map((x) => n(x.codigo)) } });
		for (const x of titulos) {
			await auditoria.registrar(req, {
				tabela: 'ct_receb', entidade: 'Conta a receber', registroId: x.codigo, acao: 'A',
				rotulos: { tipo_recebimento: 'Tipo de recebimento', acrescimo: 'Acréscimo' },
				antes: { tipo_recebimento: rotuloTipo(x.tipo_recebimento), acrescimo: Math.round(n(x.acrescimo) * 100) / 100 },
				depois: { tipo_recebimento: rotuloTipo(codigoTipo), acrescimo },
				descricao: `doc. ${t(x.documento)} - Cobranças: alterar tipo de recebimento`,
			});
		}
		res.json({ message: `Tipo de recebimento alterado para "${tipo.nome}" em ${titulos.length === 1 ? '1 título' : `${titulos.length} títulos`}.`, alterados: titulos.length });
	} catch (erro) {
		console.error('Alterar tipo de recebimento (cobrança):', erro);
		res.status(500).json({ message: 'Erro ao alterar o tipo de recebimento.' });
	}
};

module.exports._interno = { boletosDaSelecao, marcarImpresso, nomeTitulo };
