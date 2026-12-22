const b = require('../dfe/banco');
const auditoria = require('../../../utils/auditoria');
const { PRI, PUB, FIN, ErroDarf } = require('./estrutura');
const regras = require('./regras');

/*
 * O DARF no contas a pagar (decisões 7 a 12 de docs/fiscal/darf_cbs.md):
 *   - título criado quando a Receita gera o DARF: favorecido = fornecedor do parâmetro da empresa (a Receita Federal),
 *     vencimento = data máxima de pagamento, valor = total, linha digitável e PIX no histórico e o PDF em anexo (o mesmo
 *     anexo que o desktop mostra em Pagamentos). Nunca em produção restrita;
 *   - DARF das notas do fornecedor com "abater": o valor de cada nota entra no DESCONTO do título aberto daquela nota
 *     (ct_pagar.CHAVE_MVTO = cad_nf.CODIGO), do vencimento mais antigo em diante;
 *   - "Gerar de novo": o título do DARF anterior é excluído se ainda não foi pago nem enviado ao banco, e o abatimento
 *     é desfeito.
 */

const LOG = {
	tabela: 'ct_pagar', entidade: 'Conta a pagar',
	rotulos: { documento: 'Documento', fornecedor: 'Fornecedor', valor: 'Valor', vencimento: 'Vencimento', competencia: 'Competência', desconto: 'Desconto', historico: 'Histórico', plano: 'Plano financeiro', centro: 'Centro de custo' },
};
const ascii = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E\n]/g, '');
const reqSistema = (usuario) => ({ userId: Number(usuario) || 0, headers: {}, origemAuditoria: 'SAXWEB DARF CBS' });
const mesAno = (iso) => (iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

/** Parâmetros da empresa para o título: { fornecedor, plano, centro, forma } (0 = em branco). */
async function parametros(filial, t = null) {
	const [p] = await b.consultar(`SELECT darf_cbs_fornecedor f, darf_cbs_plano_financeiro p, darf_cbs_centro_custo c, darf_cbs_forma_pagamento m
		FROM ${PRI}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, { filial: Number(filial) || 0 }, t).catch(() => []);
	return { fornecedor: Number(p && p.f) || 0, plano: Number(p && p.p) || 0, centro: Number(p && p.c) || 0, forma: Number(p && p.m) || 0 };
}

/** O que impede criar o título nesta empresa (lista vazia = pode). Usado na prévia e ao gerar. */
async function problemasTitulo(filial, t = null) {
	const p = await parametros(filial, t);
	const problemas = [];
	if (!p.fornecedor) problemas.push('Escolha o fornecedor "Receita Federal" em Empresas > Parâmetros da empresa > Regras das telas > Contábil: DARF da CBS.');
	else {
		const [f] = await b.consultar(`SELECT CODIGO FROM ${PUB}.cad_forn WHERE CODIGO = :c`, { c: p.fornecedor }, t);
		if (!f) problemas.push(`O fornecedor ${p.fornecedor} do parâmetro do DARF não existe mais. Escolha outro em Parâmetros da empresa.`);
	}
	return problemas;
}

/** Texto do histórico (ASCII: o desktop lê o BLOB em latin1). */
function historico(d) {
	const tipo = d.TIPO === 'CONTRIBUINTE' ? `saldo da CBS do periodo ${mesAno(d.PERIODO_ISO)}` : 'CBS das notas do fornecedor (recolhimento como adquirente)';
	const partes = [`DARF da CBS gerado pelo MaestriaTech: ${tipo}.`, `Pagar ate ${String(d.VENCIMENTO_ISO).split('-').reverse().join('/')}.`,
		`Linha digitavel: ${regras.linhaFormatada(regras.linhaDigitavel(d.CODIGO_BARRAS))}`];
	if (d.CHAVE_PIX) partes.push(`PIX copia e cola: ${d.CHAVE_PIX}`);
	partes.push('Tributo: pague pelo internet banking ou PIX (fora da remessa de pagamentos).');
	return ascii(partes.join('\n'));
}

async function temTabela(nome, banco, t) {
	const [l] = await b.consultar('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :nome', { banco, nome }, t);
	return Number(l.n) > 0;
}

/**
 * Cria o título do DARF gerado (d = linha de cbs_darf com PERIODO_ISO e VENCIMENTO_ISO). Devolve { pagarId, anexoId }
 * ou lança ErroDarf 422 com o motivo (o DARF continua gerado).
 */
async function criar(d, t) {
	const problemas = await problemasTitulo(d.FILIAL, t);
	if (problemas.length) throw new ErroDarf(422, problemas.join(' '), { erros: problemas });
	const p = await parametros(d.FILIAL, t);
	const documento = (d.TIPO === 'CONTRIBUINTE' ? `DARF CBS ${mesAno(d.PERIODO_ISO)}` : `DARF CBS RAD ${d.ID}`).slice(0, 30);
	const competencia = d.TIPO === 'CONTRIBUINTE' ? mesAno(d.PERIODO_ISO) : mesAno(d.VENCIMENTO_ISO);
	// baixas-somente-leitura: o título do DARF nasce em aberto (VALOR_PAGO 0); a baixa é feita depois, pelo serviço único
	const pagarId = await b.inserir(`INSERT INTO ${FIN}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, DEPART, TIPO_PAGAMENTO, PARCELA,
			DATA_LANCAMENTO, COMPETENCIA, PARCIAL, DESCONTO, JUROS, VALOR_PAGO)
		VALUES (:filial, :documento, :fornecedor, :valor, :vencimento, :historico, :plano, :centro, :forma, 1, CURDATE(), :competencia, 'N', 0, 0, 0)`, {
		filial: d.FILIAL, documento, fornecedor: p.fornecedor, valor: regras.r2(d.VALOR_TOTAL), vencimento: d.VENCIMENTO_ISO, historico: historico(d),
		plano: p.plano, centro: p.centro, forma: p.forma, competencia,
	}, t);
	const codigo44 = regras.codigoBarras44(d.CODIGO_BARRAS);
	if (codigo44 && await temTabela('pagamento_titulo', `${String(FIN).replace(/`/g, '')}`, t)) {
		// Código de barras de tributo (começa com 8): a remessa recusa com a explicação; a tela mostra a linha digitável
		await b.executar(`INSERT INTO ${FIN}.pagamento_titulo (PAGAR_ID, CODIGO_BARRAS, LINHA_DIGITAVEL, BOLETO_VALOR, BOLETO_VENCIMENTO, BENEFICIARIO_NOME, ATUALIZADO_EM, ATUALIZADO_POR)
			VALUES (:id, :cb, :linha, :valor, :vencimento, 'Receita Federal', NOW(), :usuario)`,
		{ id: pagarId, cb: codigo44, linha: regras.linhaDigitavel(d.CODIGO_BARRAS), valor: regras.r2(d.VALOR_TOTAL), vencimento: d.VENCIMENTO_ISO, usuario: Number(d.USUARIO_ID) || 0 }, t);
	}
	let anexoId = null;
	if (d.PDF && d.PDF.length) {
		anexoId = await b.inserir(`INSERT INTO ${PRI}.anexo (DESCRICAO, TIPO_ARQUIVO, ARQUIVO, DATA_CADASTRO, DATA_ALTERACAO) VALUES (:descricao, '.PDF', :pdf, CURDATE(), CURDATE())`,
			{ descricao: `${documento}.pdf`.slice(0, 50), pdf: d.PDF }, t);
		await b.inserir(`INSERT INTO ${PRI}.anexo_conta_pagar (CONTA_PAGAR_ID, ANEXO_ID) VALUES (:p, :a)`, { p: pagarId, a: anexoId }, t);
	}
	return { pagarId, anexoId, documento, fornecedor: p.fornecedor, competencia };
}

/** Log de auditoria da inclusão do título (fora da transação). */
function registrarInclusao(d, r) {
	return auditoria.registrar(reqSistema(d.USUARIO_ID), {
		...LOG, registroId: r.pagarId, acao: 'I', descricao: `doc. ${r.documento} (DARF da CBS ${d.ID})`,
		depois: { documento: r.documento, fornecedor: r.fornecedor, valor: regras.r2(d.VALOR_TOTAL), vencimento: d.VENCIMENTO_ISO, competencia: r.competencia },
	});
}

/** Títulos abertos da nota de compra (saldo = valor - desconto), do vencimento mais antigo em diante. */
async function abertosDaNota(nota, t = null) {
	if (!(Number(nota) > 0)) return [];
	const linhas = await b.consultar(`SELECT P.CODIGO, P.VALOR, P.DESCONTO, DATE_FORMAT(P.VENCIMENTO, '%Y-%m-%d') VENCIMENTO, P.DOCUMENTO, P.FILIAL
		FROM ${FIN}.ct_pagar P WHERE P.CHAVE_MVTO = :nota AND P.VALOR_PAGO = 0 AND (P.DATA_PGTO IS NULL OR P.DATA_PGTO = '0000-00-00') AND P.AGRUP_DESTINO = 0
		ORDER BY P.VENCIMENTO, P.CODIGO`, { nota: Number(nota) }, t);
	return linhas.map((l) => ({ codigo: Number(l.CODIGO), valor: regras.r2(l.VALOR), desconto: regras.r2(l.DESCONTO), saldo: regras.r2(l.VALOR - l.DESCONTO), vencimento: l.VENCIMENTO, documento: l.DOCUMENTO, filial: Number(l.FILIAL) }));
}

/**
 * Abate nos títulos do fornecedor o valor de cada nota do DARF (docs: linhas de cbs_darf_documento com "parte").
 * Devolve [{ documentoId, codigo, valor, antes, depois }] e o que não coube em "sobras".
 */
async function abater(docs, t) {
	const feitos = [];
	const sobras = [];
	for (const doc of docs) {
		const titulos = await abertosDaNota(doc.NOTA, t);
		const { itens, resto } = regras.abatimentos(titulos, doc.parte);
		for (const i of itens) {
			const tit = titulos.find((x) => x.codigo === i.codigo);
			// baixas-somente-leitura: só soma o abatimento no DESCONTO do título em aberto; VALOR_PAGO = 0 é a trava do WHERE
			await b.executar(`UPDATE ${FIN}.ct_pagar SET DESCONTO = DESCONTO + :v WHERE CODIGO = :c AND VALOR_PAGO = 0`, { v: i.valor, c: i.codigo }, t);
			feitos.push({ documentoId: Number(doc.ID), codigo: i.codigo, valor: i.valor, antes: tit.desconto, depois: regras.r2(tit.desconto + i.valor) });
		}
		// Um título por nota guarda o abatimento (o primeiro); o detalhe de cada um vai para o log do título
		if (itens.length) {
			await b.executar(`UPDATE ${PRI}.cbs_darf_documento SET ABATIDO_PAGAR_ID = :c, VALOR_ABATIDO = :v WHERE ID = :id`,
				{ c: itens[0].codigo, v: regras.r2(itens.reduce((s, x) => s + x.valor, 0)), id: doc.ID }, t);
		}
		if (resto > 0) sobras.push({ chave: doc.CHAVE, valor: resto });
	}
	return { feitos, sobras };
}

/** Log de cada abatimento no título do fornecedor. */
async function registrarAbatimentos(d, feitos, desfeito = false) {
	for (const f of feitos) {
		await auditoria.registrar(reqSistema(d.USUARIO_ID), {
			...LOG, registroId: f.codigo, acao: 'A', antes: { desconto: f.antes }, depois: { desconto: f.depois },
			descricao: desfeito ? `DARF da CBS ${d.ID} substituído: abatimento de ${f.valor.toFixed(2)} desfeito` : `CBS da nota recolhida pelo DARF ${d.ID}: ${f.valor.toFixed(2)} abatido do fornecedor`,
		});
	}
}

/** Desfaz o abatimento de um DARF (substituído): tira do DESCONTO o que foi somado, se o título ainda não foi pago. */
async function desfazerAbatimento(darfId, t) {
	const linhas = await b.consultar(`SELECT D.ID, D.ABATIDO_PAGAR_ID, D.VALOR_ABATIDO, P.DESCONTO, P.VALOR_PAGO FROM ${PRI}.cbs_darf_documento D
		JOIN ${FIN}.ct_pagar P ON P.CODIGO = D.ABATIDO_PAGAR_ID WHERE D.DARF_ID = :id AND D.VALOR_ABATIDO > 0`, { id: darfId }, t);
	const feitos = [];
	const pagos = [];
	for (const l of linhas) {
		if (Number(l.VALOR_PAGO) > 0) { pagos.push(Number(l.ABATIDO_PAGAR_ID)); continue; }
		const v = regras.r2(Math.min(l.VALOR_ABATIDO, l.DESCONTO));
		// baixas-somente-leitura: só devolve o abatimento do DESCONTO do título em aberto; VALOR_PAGO = 0 é a trava do WHERE
		await b.executar(`UPDATE ${FIN}.ct_pagar SET DESCONTO = GREATEST(0, DESCONTO - :v) WHERE CODIGO = :c AND VALOR_PAGO = 0`, { v, c: l.ABATIDO_PAGAR_ID }, t);
		await b.executar(`UPDATE ${PRI}.cbs_darf_documento SET VALOR_ABATIDO = 0, ABATIDO_PAGAR_ID = NULL WHERE ID = :id`, { id: l.ID }, t);
		feitos.push({ codigo: Number(l.ABATIDO_PAGAR_ID), valor: v, antes: regras.r2(l.DESCONTO), depois: regras.r2(Math.max(0, l.DESCONTO - v)) });
	}
	return { feitos, pagos };
}

/** Título do DARF: situação para a tela ({ codigo, pago, valor_pago, data_pagamento, existe }). */
async function situacao(pagarId, t = null) {
	if (!(Number(pagarId) > 0)) return null;
	const [p] = await b.consultar(`SELECT CODIGO, VALOR, VALOR_PAGO, IF(DATA_PGTO IS NULL OR DATA_PGTO = '0000-00-00', NULL, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d')) PAGO_EM
		FROM ${FIN}.ct_pagar WHERE CODIGO = :c`, { c: Number(pagarId) }, t);
	if (!p) return { codigo: Number(pagarId), existe: false, pago: false };
	return { codigo: Number(p.CODIGO), existe: true, pago: Number(p.VALOR_PAGO) > 0 || !!p.PAGO_EM, valor: regras.r2(p.VALOR), valor_pago: regras.r2(p.VALOR_PAGO), data_pagamento: p.PAGO_EM };
}

/**
 * "Gerar de novo": exclui o título do DARF anterior se ainda não foi pago nem está no banco (remessa). Devolve
 * { excluido: true } ou { excluido: false, motivo }.
 */
async function excluirDoSubstituido(d, t) {
	const s = await situacao(d.PAGAR_ID, t);
	if (!s || !s.existe) return { excluido: false, motivo: null };
	if (s.pago) return { excluido: false, motivo: `O título ${s.codigo} do DARF anterior já foi baixado e continua no contas a pagar.` };
	try {
		await b.executar(`DELETE FROM ${PRI}.anexo WHERE ID IN (SELECT ANEXO_ID FROM (SELECT ANEXO_ID FROM ${PRI}.anexo_conta_pagar WHERE CONTA_PAGAR_ID = :c) x)`, { c: s.codigo }, t);
		await b.executar(`DELETE FROM ${FIN}.ct_pagar WHERE CODIGO = :c AND VALOR_PAGO = 0`, { c: s.codigo }, t);
		if (await temTabela('pagamento_titulo', `${String(FIN).replace(/`/g, '')}`, t)) await b.executar(`DELETE FROM ${FIN}.pagamento_titulo WHERE PAGAR_ID = :c`, { c: s.codigo }, t);
	} catch (e) {
		// O banco recusa título em remessa ou agendado (gatilho pagamento_ct_pagar_bd)
		return { excluido: false, motivo: `O título ${s.codigo} do DARF anterior não pôde ser excluído: ${String(e.parent ? e.parent.sqlMessage || e.message : e.message).slice(0, 200)}` };
	}
	return { excluido: true, codigo: s.codigo };
}

function registrarExclusao(d, codigo) {
	return auditoria.registrar(reqSistema(d.USUARIO_ID), { ...LOG, registroId: codigo, acao: 'E', descricao: `DARF da CBS ${d.ID} substituído: título excluído`, antes: { valor: regras.r2(d.VALOR_TOTAL) } });
}

module.exports = {
	parametros, problemasTitulo, criar, registrarInclusao, abertosDaNota, abater, registrarAbatimentos, desfazerAbatimento, situacao, excluirDoSubstituido, registrarExclusao, historico, LOG,
};
