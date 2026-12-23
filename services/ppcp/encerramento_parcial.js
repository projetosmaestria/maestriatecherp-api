const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const estoque = require('../estoque/movimento');
const balancoEstoque = require('../estoque/balanco');
const ajusteEmpenho = require('./ajuste_empenho');

/*
 * Encerramento parcial da ordem de produção e o estorno dele (SAX desktop: PCP/u_consultaOrdemProducao.pas,
 * EncerramentoParcial1Click e EstornarEncerramentoParcial1Click; u_dm_ordem_producao.MovimentarEstoqueProdutoAcabado e
 * informarLoteSerieProducao). Só regras, sem HTTP: quem chama confere permissão (424.08/424.09) e visibilidade.
 * Decisões de 22/12/2026 em docs/ppcp_op/encerramento_parcial.md.
 *
 *   await prever(id, { req })          → dados da janela "Encerramento parcial"
 *   await encerrarParcial(id, { req, setorAcabado, apontamentos, lotes })
 *   await preverEstorno(id)            → o último encerramento parcial (o que o estorno desfaz)
 *   await estornarParcial(id, { req, apontamento })
 * Erros: ErroParcial (status, message, extra) ou ErroEstoque da rotina de estoque.
 *
 * Encerrar: cada apontamento com produção da última operação, ainda não encerrado, vira uma entrada (P) do produto
 * acabado, ligada ao apontamento por mvto_produtos.ENCERRAMENTO_PARCIAL_ID (e mvto_lotes_series), e fica marcado com
 * apontamento_detalhe.ENCERRAMENTO_PARCIAL = 'S'. A OP continua aberta; componentes e custo médio só no encerramento.
 * Estornar: um apontamento por vez, do último para o primeiro.
 *
 * Diferenças do desktop (correções): tudo numa transação; o produto com lote soma no estoque só a quantidade parcial (o
 * desktop somava a quantidade da OP inteira a cada apontamento e diminuía o saldo do lote); apontamento com produzido 0
 * não impede os outros nem gera movimento zerado; o custo médio não muda no parcial, qualquer que seja o parâmetro; o
 * estorno devolve só os lotes daquele apontamento.
 */

class ErroParcial extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PROD = () => bancoEmpresa.banco('producao');
const q = (sql, replacements, transaction) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const exec = (sql, replacements, transaction) => dbPrincipal.query(sql, { replacements, transaction });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const LOG = { tabela: 'producoes', entidade: 'Ordem de produção', rotulos: { encerrado_parcial: 'Quantidade encerrada parcialmente' } };

async function lerOp(id, t = null) {
	const [op] = await q(`SELECT o.CODIGO, o.PRODUTO, o.QUANTIDADE, o.SITUACAO, o.FILIAL, IFNULL(o.SETOR_PRODUTO_ACABADO_ID, 0) SETOR_ACABADO
		FROM ${PROD()}.producoes o WHERE o.CODIGO = :id${t ? ' FOR UPDATE' : ''}`, { id }, t);
	if (!op) throw new ErroParcial(404, `Ordem de produção ${id} não encontrada.`);
	return op;
}

async function lerProduto(codigo, t) {
	const [p] = await q(`SELECT p.CODIGO, TRIM(p.DESCRICAO) DESCRICAO, p.CONTR_LOTE_SERIE, p.MARCA, p.GRUPO, u.SIGLA, u.ITEM ITEM_UNID, u.FATOR_VAL, u.FATOR_QTDE
		FROM ${PUB()}.cad_prod p LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1
		WHERE p.CODIGO = :codigo LIMIT 1`, { codigo }, t);
	if (!p) throw new ErroParcial(422, `O produto ${codigo} da ordem não está cadastrado.`);
	return p;
}

/** Situação da última operação (maior PRIORIDADE) e os apontamentos dela, com o que já foi encerrado e o que falta. */
async function lerProducao(id, t = null) {
	const operacoes = await q(`SELECT TRIM(a.COD_BARRAS) cod_barras, UPPER(TRIM(a.SITUACAO)) situacao FROM ${PROD()}.apontamento a
		WHERE a.PRODUCAO = :id AND a.PRIORIDADE = (SELECT MAX(x.PRIORIDADE) FROM ${PROD()}.apontamento x WHERE x.PRODUCAO = a.PRODUCAO)`, { id }, t);
	const barras = [...new Set(operacoes.map((o) => o.cod_barras).filter(Boolean))];
	const detalhes = barras.length ? await q(`SELECT d.ID_APONTAMENTO id, d.PRODUZIDO produzido, d.PERDIDO perdido, IF(d.ENCERRAMENTO_PARCIAL = 'S', 'S', 'N') encerrado,
			DATE_FORMAT(d.DATA_FIM, '%Y-%m-%d') data_fim, d.HORA_FIM hora_fim
		FROM ${PROD()}.apontamento_detalhe d WHERE d.LIG_ID_OPERACAO IN (:barras) ORDER BY d.ID_APONTAMENTO${t ? ' FOR UPDATE' : ''}`, { barras }, t) : [];
	const soma = (lista) => arred(lista.reduce((s, d) => s + numero(d.produzido), 0));
	const pendentes = detalhes.filter((d) => d.encerrado !== 'S' && numero(d.produzido) > 0)
		.map((d) => ({ id: numero(d.id), produzido: numero(d.produzido), perdido: numero(d.perdido), data: d.data_fim || '', hora: d.hora_fim ? String(d.hora_fim).slice(0, 5) : '' }));
	return {
		operacoes: operacoes.length, iniciada: operacoes.some((o) => o.situacao !== 'NAO INICIADA'), pendentes,
		produzido: soma(detalhes), encerrado: soma(detalhes.filter((d) => d.encerrado === 'S')), a_encerrar: soma(pendentes),
	};
}

/** Por que não dá para encerrar parcialmente agora (null = pode). */
function impedimento(op, p) {
	if (op.SITUACAO !== 'A') return new ErroParcial(409, 'Esta ordem de produção já está encerrada: o encerramento parcial é só para ordem aberta.');
	if (!p.operacoes) return new ErroParcial(409, 'Esta ordem de produção não tem operações: o encerramento parcial usa o que foi apontado na última operação.');
	if (!p.iniciada) return new ErroParcial(409, 'A última operação desta ordem ainda não foi iniciada: aponte a produção antes do encerramento parcial.');
	if (!p.pendentes.length) return new ErroParcial(409, p.encerrado > 0
		? 'Tudo o que foi produzido na última operação já foi encerrado parcialmente.'
		: 'A última operação desta ordem ainda não tem quantidade produzida apontada.');
	if (p.produzido >= arred(op.QUANTIDADE)) {
		return new ErroParcial(409, `A última operação já produziu ${qtd(p.produzido)} de ${qtd(op.QUANTIDADE)}: a ordem está completa. Use "Encerrar ordem".`, { encerrar_ordem: true });
	}
	return null;
}

/** Custo unitário da entrada parcial, como o desktop: custo × (previsto + perdido) dos componentes ÷ quantidade da OP. */
async function custoUnitario(op, t) {
	const [c] = await q(`SELECT COALESCE(SUM(pp.CUSTO * (pp.QUANTIDADE + pp.PERDIDO)), 0) total FROM ${PROD()}.ajuste_empenho pp WHERE pp.PRODUCAO = :id`, { id: op.CODIGO }, t);
	return numero(op.QUANTIDADE) > 0 ? arred(numero(c && c.total) / numero(op.QUANTIDADE), 5) : 0;
}

/** Setor do acabado, a regra do encerramento: o único setor do usuário, o da OP ou o escolhido na tela. */
const setorDefinido = (setores, op) => (setores.length === 1 ? numero(setores[0].codigo) : numero(op.SETOR_ACABADO));

async function prever(id, { req } = {}) {
	const op = await lerOp(id);
	const p = await lerProducao(id);
	const erro = impedimento(op, p);
	if (erro) throw erro;
	const [produto, setores, todos, custo, [par]] = await Promise.all([
		lerProduto(op.PRODUTO), ajusteEmpenho.setoresDoUsuario(req),
		q(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO > 0 ORDER BY NOME`), custoUnitario(op),
		q(`SELECT SETOR_PRODUTO_ACABADO_PCP_ID setor FROM ${PRI()}.parametros LIMIT 1`),
	]);
	const setor = setorDefinido(setores, op);
	return {
		codigo: op.CODIGO, quantidade: numero(op.QUANTIDADE), produzido: p.produzido, encerrado_parcial: p.encerrado, a_encerrar: p.a_encerrar,
		produto: { codigo: op.PRODUTO, descricao: produto.DESCRICAO, unidade: produto.SIGLA || '', lote_serie: produto.CONTR_LOTE_SERIE === 'S' },
		apontamentos: p.pendentes, custo_unitario: custo,
		setor_acabado: { codigo: setor, nome: (todos.find((s) => numero(s.codigo) === setor) || {}).nome || '', escolher: !setor, sugestao: numero(par && par.setor) || null },
		setores,
	};
}

/**
 * apontamentos: ids mostrados na tela (se a lista mudou depois, 409 para conferir de novo);
 * lotes: [{ apontamento, lotes: [{ lote, serie, validade, fabricacao, quantidade } | { lote_serie_id, quantidade }] }].
 */
async function encerrarParcial(id, { req, setorAcabado = 0, apontamentos = null, lotes = null } = {}) {
	const r = await dbPrincipal.transaction(async (t) => {
		const op = await lerOp(id, t);
		const p = await lerProducao(id, t);
		const erro = impedimento(op, p);
		if (erro) throw erro;
		if (Array.isArray(apontamentos)) {
			const vistos = apontamentos.map(numero).sort((a, b) => a - b).join(',');
			if (vistos !== p.pendentes.map((a) => a.id).sort((a, b) => a - b).join(',')) throw new ErroParcial(409, 'Os apontamentos desta ordem mudaram depois que a janela foi aberta. Abra o encerramento parcial de novo e confira.');
		}
		const produto = await lerProduto(op.PRODUTO, t);
		const setores = await ajusteEmpenho.setoresDoUsuario(req, t);
		let setor = setorDefinido(setores, op);
		if (!setor) {
			setor = numero(setorAcabado);
			if (!setores.some((s) => numero(s.codigo) === setor)) throw new ErroParcial(422, 'Escolha o setor do produto acabado.', { campo: 'setor_acabado' });
		}
		const bloqueio = await balancoEstoque.bloqueio({ marca: produto.MARCA, grupo: produto.GRUPO, setor }, { transaction: t });
		if (bloqueio) throw new ErroParcial(409, bloqueio);

		const controla = produto.CONTR_LOTE_SERIE === 'S';
		const informados = new Map((Array.isArray(lotes) ? lotes : []).map((l) => [numero(l.apontamento), Array.isArray(l.lotes) ? l.lotes : []]));
		if (controla) {
			const faltam = p.pendentes.filter((a) => !(informados.get(a.id) || []).length);
			if (faltam.length) {
				throw new ErroParcial(422, `Informe os lotes/séries do produto acabado ${produto.CODIGO} - ${produto.DESCRICAO}.`, {
					lotes_necessarios: faltam.map((a) => ({ tipo: 'acabado', ent_sai: 'E', item: a.id, produto: numero(produto.CODIGO), descricao: produto.DESCRICAO, unidade: produto.SIGLA || '', quantidade: a.produzido, setor, lotes: [] })),
				});
			}
		}

		const custo = await custoUnitario(op, t);
		for (const a of p.pendentes) {
			await estoque.movimentar({
				chave: id, item: id, tipo: 'P', entSai: 'E', produto: produto.CODIGO, setor, quantidade: a.produzido,
				unidade: produto.SIGLA || 'UND', itemUnid: numero(produto.ITEM_UNID), fatorVal: numero(produto.FATOR_VAL) || 1, fatorQtde: numero(produto.FATOR_QTDE) || 1,
				valor: custo, custoMedio: custo, ultCusto: custo, complemento: `Ordem Produção: ${id}`,
				colunas: { ENCERRAMENTO_PARCIAL_ID: a.id }, documento: { tipo: 'PPCP', chave: id, item: a.id }, observacao: `encerramento parcial, apontamento ${a.id}`,
				...(controla ? { lotes: informados.get(a.id).map((l) => ({ ...l, producaoId: id })) } : {}),
			}, { transaction: t, req, filial: op.FILIAL });
		}
		await exec(`UPDATE ${PROD()}.apontamento_detalhe SET ENCERRAMENTO_PARCIAL = 'S' WHERE ID_APONTAMENTO IN (:ids)`, { ids: p.pendentes.map((a) => a.id) }, t);
		return { p, produto, setor };
	});
	const total = arred(r.p.encerrado + r.p.a_encerrar);
	await auditoria.registrar(req, {
		...LOG, registroId: id, acao: 'A', antes: { encerrado_parcial: qtd(r.p.encerrado) }, depois: { encerrado_parcial: qtd(total) },
		descricao: `encerramento parcial de ${qtd(r.p.a_encerrar)} no setor ${r.setor}; apontamento(s) ${r.p.pendentes.map((a) => a.id).join(', ')}`,
	});
	return {
		mensagem: `Encerramento parcial da ordem ${id}: ${qtd(r.p.a_encerrar)} ${r.produto.SIGLA || ''} entraram no estoque.`.replace(/ {2,}/g, ' '),
		quantidade: r.p.a_encerrar, encerrado_parcial: total, movimentos: r.p.pendentes.length, setor: r.setor,
	};
}

/* ------------------------------------------------------------------ estorno */

async function ultimoParcial(id, t = null) {
	const [m] = await q(`SELECT m.CODIGO codigo, m.ENCERRAMENTO_PARCIAL_ID apontamento, m.PRODUTO produto, m.SETOR setor, m.QUANTIDADE quantidade, m.FATOR_QTDE fator,
			DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, m.HORA_MVTO hora, TRIM(s.NOME) setor_nome, TRIM(p.DESCRICAO) descricao, p.MARCA marca, p.GRUPO grupo
		FROM ${PRI()}.mvto_produtos m LEFT JOIN ${PRI()}.setores s ON s.CODIGO = m.SETOR LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
		WHERE m.CHAVE_MVTO = :id AND m.TIPO = 'P' AND m.ENCERRAMENTO_PARCIAL_ID > 0 AND m.LOTE_MONTAGEM_ID IS NULL
		ORDER BY m.ENCERRAMENTO_PARCIAL_ID DESC LIMIT 1`, { id }, t);
	return m || null;
}

const documento = (m) => arred(numero(m.quantidade) / (numero(m.fator) || 1));

async function conferirEstorno(id, t = null) {
	const op = await lerOp(id, t);
	if (op.SITUACAO !== 'A') throw new ErroParcial(409, 'Esta ordem de produção já está encerrada. Para desfazer, use "Estornar encerramento", que desfaz também os encerramentos parciais.');
	const m = await ultimoParcial(id, t);
	if (!m) throw new ErroParcial(409, 'Esta ordem de produção não tem encerramento parcial para estornar.');
	// Lotes gravados pelo desktop (TIPO A, chave 0): o saldo do lote e o do setor foram gravados de outro jeito
	const [d] = await q(`SELECT COUNT(*) total FROM ${PRI()}.mvto_lotes_series WHERE PRODUCAO_ID = :id AND ENCERRAMENTO_PARCIAL_ID = :parcial AND NOT (CHAVE_MVTO = :id AND TIPO = 'P')`, { id, parcial: m.apontamento }, t);
	if (numero(d && d.total)) throw new ErroParcial(409, 'Este encerramento parcial foi feito no MaestriaTech desktop com lotes/séries: estorne pelo MaestriaTech desktop (PPCP > Ordem de Produção > Estornar Encerramento Parcial).');
	return { op, m };
}

async function preverEstorno(id) {
	const { op, m } = await conferirEstorno(id);
	const [[n], lotes, produto] = await Promise.all([
		q(`SELECT COUNT(*) total FROM ${PRI()}.mvto_produtos WHERE CHAVE_MVTO = :id AND TIPO = 'P' AND ENCERRAMENTO_PARCIAL_ID > 0 AND LOTE_MONTAGEM_ID IS NULL`, { id }),
		q(`SELECT TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie, x.QUANTIDADE quantidade FROM ${PRI()}.mvto_lotes_series x JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = x.LOTE_SERIE
			WHERE x.CHAVE_MVTO = :id AND x.TIPO = 'P' AND x.ENCERRAMENTO_PARCIAL_ID = :parcial`, { id, parcial: m.apontamento }),
		lerProduto(op.PRODUTO),
	]);
	return {
		codigo: op.CODIGO, apontamento: numero(m.apontamento), quantidade: documento(m), unidade: produto.SIGLA || '', produto: { codigo: m.produto, descricao: m.descricao || '' },
		setor: { codigo: numero(m.setor), nome: m.setor_nome || '' }, data: m.data, hora: String(m.hora || '').slice(0, 5), restantes: numero(n && n.total) - 1,
		lotes: lotes.map((l) => ({ ...l, quantidade: numero(l.quantidade) })),
	};
}

/** apontamento: o mostrado na tela; se já não for o último encerramento parcial, 409 para conferir de novo. */
async function estornarParcial(id, { req, apontamento = null } = {}) {
	const r = await dbPrincipal.transaction(async (t) => {
		const { op, m } = await conferirEstorno(id, t);
		if (apontamento && numero(apontamento) !== numero(m.apontamento)) throw new ErroParcial(409, 'Os encerramentos parciais desta ordem mudaram depois que a janela foi aberta. Abra o estorno de novo e confira.');
		const bloqueio = await balancoEstoque.bloqueio({ marca: m.marca, grupo: m.grupo, setor: m.setor }, { transaction: t });
		if (bloqueio) throw new ErroParcial(409, bloqueio);
		const antes = (await lerProducao(id, t)).encerrado;
		const quantidade = documento(m);

		const { permiteNegativo } = await estoque.saldoParaSaida({ produto: m.produto, setor: m.setor, fatorQtde: numero(m.fator) || 1, filial: op.FILIAL }, { transaction: t });
		const lotes = await q(`SELECT LOTE_SERIE id FROM ${PRI()}.mvto_lotes_series WHERE CHAVE_MVTO = :id AND TIPO = 'P' AND ENCERRAMENTO_PARCIAL_ID = :parcial`, { id, parcial: m.apontamento }, t);
		const e = await estoque.estornar(m.codigo, { transaction: t, req, documento: { tipo: 'PPCP', chave: id, item: numero(m.apontamento) }, observacao: `estorno do encerramento parcial, apontamento ${m.apontamento}` });
		// Conferido depois de aplicar (na unidade do setor); o erro desfaz a transação. Setor: só quando a empresa não permite
		// estoque negativo; lote/série: sempre, como em toda saída por lote
		if (!permiteNegativo && e && e.diferenca < 0 && e.saldoDepois < -1e-7) {
			throw new ErroParcial(422, `Estoque insuficiente para estornar: o setor ${m.setor_nome || m.setor} tem ${qtd(e.saldoAntes)} e o estorno tira ${qtd(-e.diferenca)}. Parte do produto já saiu do estoque, e a empresa não permite estoque negativo (Empresas > Parâmetros da empresa > Regras das telas > Estoque).`);
		}
		const negativos = lotes.length ? await q(`SELECT TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie FROM ${PRI()}.lote_serie_setor e JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = e.LOTE_SERIE
			WHERE e.SETOR = :setor AND e.LOTE_SERIE IN (:lotes) AND e.ESTOQUE < -0.0000001`, { setor: m.setor, lotes: lotes.map((l) => l.id) }, t) : [];
		if (negativos.length) throw new ErroParcial(422, `Estoque insuficiente para estornar: já houve saída do lote/série ${negativos.map((l) => [l.lote, l.serie].filter(Boolean).join('/')).join(', ')} deste encerramento parcial.`);
		await exec(`UPDATE ${PROD()}.apontamento_detalhe SET ENCERRAMENTO_PARCIAL = 'N' WHERE ID_APONTAMENTO = :parcial`, { parcial: m.apontamento }, t);
		return { antes, depois: (await lerProducao(id, t)).encerrado, quantidade, m };
	});
	await auditoria.registrar(req, {
		...LOG, registroId: id, acao: 'A', antes: { encerrado_parcial: qtd(r.antes) }, depois: { encerrado_parcial: qtd(r.depois) },
		descricao: `estorno do encerramento parcial de ${qtd(r.quantidade)} no setor ${r.m.setor}; apontamento ${r.m.apontamento}`,
	});
	return { mensagem: `Encerramento parcial estornado: ${qtd(r.quantidade)} saíram do estoque do setor ${r.m.setor_nome || r.m.setor}.`, quantidade: r.quantidade, encerrado_parcial: r.depois };
}

module.exports = { prever, encerrarParcial, preverEstorno, estornarParcial, ErroParcial };
