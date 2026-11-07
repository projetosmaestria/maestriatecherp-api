const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const estoqueUnidades = require('../../services/estoque/unidades');
const regras = require('../../services/compras/solicitacao_compra');
const c = require('./solicitacao_compra');

/*
 * Compras > Solicitações de compra: prévia (resumo), mudança de situação em lote (Atender, Rejeitar com motivo,
 * Voltar para aguardando — 343.06), exclusão em lote (343.04), conferência para "Criar cotação com as selecionadas"
 * (029.02) e as notificações ao solicitante. Tudo ou nada: se alguma selecionada não puder, nada é gravado e a
 * resposta 409 lista as que impedem (impedidas: [{ codigo, motivo }]).
 *
 * notificarSituacao() também é usada por cotacao_compra_acoes.js quando a cotação gera o orçamento e marca as
 * solicitações como atendidas.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const LIMITE_LOTE = 500;

function codigosDoCorpo(req) {
	const lista = Array.isArray(req.body && req.body.codigos) ? req.body.codigos : [];
	return [...new Set(lista.map((x) => regras.inteiro(x)).filter(Boolean))];
}

/** Carrega as pedidas visíveis; as que não aparecem viram impedimento "não encontrada". */
async function carregarPedidas(req, codigos, transaction) {
	const visivel = await c.visibilidade(req);
	const lista = await c.carregarVarias(codigos, { visivel, transaction, travar: !!transaction });
	const porCodigo = new Map(lista.map((s) => [Number(s.codigo), s]));
	const faltando = codigos.filter((x) => !porCodigo.has(x)).map((x) => ({ codigo: x, motivo: 'não encontrada (ou de empresa não liberada para você)' }));
	return { lista, faltando };
}

/**
 * Avisa os solicitantes (sino) que as solicitações foram atendidas ou rejeitadas, sem avisar quem fez a ação.
 * Nunca derruba a gravação: falha só vai para o log.
 */
async function notificarSituacao(lista, situacao, { usuario = 0, origem = '' } = {}) {
	for (const n of regras.notificacoes(lista, situacao, { usuario, origem })) {
		try {
			await notificacao.criar(n.usuario, n.dados);
		} catch (erro) {
			console.error('Notificação da solicitação de compra:', erro.message);
		}
	}
}

/**
 * Para cotacao_compra_acoes.js: solicitações aguardando de uma cotação e produtos (lidas dentro da transação, antes
 * de marcar como atendidas), para depois chamar atendidasPelaCotacao().
 */
async function aguardandoDaCotacao(cotacao, produtos, transaction) {
	if (!cotacao || !produtos || !produtos.length) return [];
	return consultar(`SELECT s.CODIGO codigo, s.SOLICITANTE solicitante, s.PRODUTO produto, TRIM(p.DESCRICAO) descricao, s.FILIAL filial,
		s.QUANTIDADE quantidade, s.SITUACAO situacao
		FROM ${P()}_principal.solic_compra s LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = s.PRODUTO
		WHERE s.LIG_ID_COTACAO = :cotacao AND s.PRODUTO IN (:produtos) AND s.SITUACAO = 'W'`, { cotacao, produtos }, transaction).catch(() => []);
}

/** Depois que a cotação gerou o orçamento: histórico de cada solicitação atendida e aviso aos solicitantes. */
async function atendidasPelaCotacao(req, lista, { cotacao, orcamentos = [] } = {}) {
	if (!lista || !lista.length) return;
	const origem = `pela cotação ${cotacao}${orcamentos.length === 1 ? ` (orçamento ${orcamentos[0]})` : ''}`;
	for (const s of lista) {
		await auditoria.registrar(req, {
			...c.LOG, registroId: s.codigo, acao: 'A', descricao: `atendida pela cotação ${cotacao}${s.orcamento ? `, orçamento ${s.orcamento}` : ''}`,
			antes: { situacao: regras.SITUACOES.W }, depois: { situacao: regras.SITUACOES.A },
		}).catch((e) => console.error('Auditoria da solicitação de compra:', e.message));
	}
	await notificarSituacao(lista, 'A', { usuario: Number(req.userId) || 0, origem });
}

/**
 * POST /solicitacoes_compra/situacao — { codigos: [..], situacao: 'A' | 'R' | 'W', motivo } — atende, rejeita (motivo
 * obrigatório) ou volta para aguardando (sem cotação ligada). Exige 343.06. Tudo ou nada (409 com as impedidas).
 */
async function situacao(req, res) {
	try {
		if (!(await c.exigir(req, res, 'situacao', 'alterar a situação de solicitações de compra'))) return;
		const nova = String((req.body && req.body.situacao) || '').toUpperCase();
		if (!regras.SITUACOES[nova]) return res.status(422).json({ message: 'Situação inválida.' });
		const codigos = codigosDoCorpo(req);
		if (!codigos.length) return res.status(422).json({ message: 'Marque pelo menos uma solicitação.' });
		if (codigos.length > LIMITE_LOTE) return res.status(422).json({ message: `No máximo ${LIMITE_LOTE} solicitações por vez.` });
		let motivo = '';
		if (nova === 'R') {
			const m = regras.validarMotivo(req.body && req.body.motivo);
			if (m.erro) return res.status(422).json({ message: m.erro, erros: [m.erro] });
			motivo = m.motivo;
		}

		let antes = [];
		let impedidas = [];
		await db_principal.transaction(async (transaction) => {
			const { lista, faltando } = await carregarPedidas(req, codigos, transaction);
			impedidas = [...faltando, ...lista.map((s) => ({ codigo: s.codigo, motivo: regras.bloqueioSituacao(s, nova) })).filter((x) => x.motivo)];
			if (impedidas.length) return;
			antes = lista;
			await executar(`UPDATE ${P()}_principal.solic_compra SET SITUACAO = :nova, MOTIVO_REJEICAO = :motivo WHERE CODIGO IN (:codigos)`,
				{ nova, motivo: nova === 'R' ? c.paraLatin1(motivo) : null, codigos }, transaction);
		});
		const verbo = { A: 'atendida', R: 'rejeitada', W: 'voltou para aguardando' }[nova];
		if (impedidas.length) {
			return res.status(409).json({
				message: `Nenhuma solicitação foi alterada: ${impedidas.length === 1 ? 'uma das marcadas não pode' : `${impedidas.length} das marcadas não podem`} mudar de situação.`,
				impedidas: impedidas.sort((a, b) => a.codigo - b.codigo),
			});
		}
		for (const s of antes) {
			await auditoria.registrar(req, {
				...c.LOG, registroId: s.codigo, acao: 'A', descricao: verbo,
				antes: { situacao: s.situacao_nome, motivo_rejeicao: s.motivo_rejeicao || '' },
				depois: { situacao: regras.SITUACOES[nova], motivo_rejeicao: nova === 'R' ? motivo : '' },
			});
		}
		await notificarSituacao(antes.map((s) => ({ ...s, motivo })), nova, { usuario: Number(req.userId) || 0 });
		const qtd = antes.length;
		const plural = { A: 'atendidas', R: 'rejeitadas', W: 'voltaram para aguardando' }[nova];
		res.json({ message: qtd === 1 ? `Solicitação ${antes[0].codigo} ${verbo}.` : `${qtd} solicitações ${plural}.`, codigos: antes.map((s) => s.codigo) });
	} catch (erro) {
		console.error('Erro ao alterar a situação de solicitações de compra:', erro);
		res.status(500).json({ message: 'Erro ao alterar a situação. Nada foi gravado.' });
	}
}

/** Exclui as solicitações (tudo ou nada); devolve a resposta HTTP. */
async function excluirLista(req, res, codigos) {
	if (!codigos.length) return res.status(422).json({ message: 'Marque pelo menos uma solicitação.' });
	if (codigos.length > LIMITE_LOTE) return res.status(422).json({ message: `No máximo ${LIMITE_LOTE} solicitações por vez.` });
	let antes = [];
	let impedidas = [];
	await db_principal.transaction(async (transaction) => {
		const { lista, faltando } = await carregarPedidas(req, codigos, transaction);
		impedidas = [...faltando, ...lista.map((s) => ({ codigo: s.codigo, motivo: regras.bloqueioExclusao(s) })).filter((x) => x.motivo)];
		if (impedidas.length) return;
		antes = lista;
		await executar(`DELETE FROM ${P()}_principal.solic_compra WHERE CODIGO IN (:codigos)`, { codigos }, transaction);
	});
	if (impedidas.length) {
		const uma = codigos.length === 1;
		return res.status(409).json({
			message: uma ? `A solicitação ${impedidas[0].codigo} não pode ser excluída: ${impedidas[0].motivo}.` : `Nenhuma solicitação foi excluída: ${impedidas.length === 1 ? "uma das marcadas não pode" : `${impedidas.length} das marcadas não podem`} ser excluída${impedidas.length === 1 ? "" : "s"}.`,
			impedidas: impedidas.sort((a, b) => a.codigo - b.codigo),
		});
	}
	for (const s of antes) await auditoria.registrar(req, { ...c.LOG, registroId: s.codigo, acao: 'E', antes: regras.paraLog(s) });
	return res.json({ message: antes.length === 1 ? `Solicitação ${antes[0].codigo} excluída.` : `${antes.length} solicitações excluídas.` });
}

/** POST /solicitacoes_compra/excluir — { codigos } (343.04). */
async function excluirVarias(req, res) {
	try {
		if (!(await c.exigir(req, res, 'excluir', 'excluir solicitações de compra'))) return;
		await excluirLista(req, res, codigosDoCorpo(req));
	} catch (erro) {
		console.error('Erro ao excluir solicitações de compra:', erro);
		res.status(500).json({ message: 'Erro ao excluir. Nada foi excluído.' });
	}
}

/** DELETE /solicitacoes_compra/:id (343.04). */
async function excluir(req, res) {
	try {
		if (!(await c.exigir(req, res, 'excluir', 'excluir solicitações de compra'))) return;
		await excluirLista(req, res, [regras.inteiro(req.params.id)].filter(Boolean));
	} catch (erro) {
		console.error('Erro ao excluir solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao excluir a solicitação.' });
	}
}

/**
 * POST /solicitacoes_compra/para_cotacao — { codigos } — confere se as marcadas podem ir para uma cotação nova
 * (aguardando, sem cotação, produto sem grade, todas da mesma empresa). Exige 343.01 e 029.02. 409 com as impedidas.
 */
async function paraCotacao(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		if (!(await c.exigir(req, res, 'cotacao', 'incluir cotações de compra'))) return;
		const codigos = codigosDoCorpo(req);
		if (!codigos.length) return res.status(422).json({ message: 'Marque pelo menos uma solicitação.' });
		if (codigos.length > LIMITE_LOTE) return res.status(422).json({ message: `No máximo ${LIMITE_LOTE} solicitações por vez.` });
		const { lista, faltando } = await carregarPedidas(req, codigos);
		const grades = lista.length ? await consultar(`SELECT CODIGO c FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:p) AND COALESCE(GRADE, 0) > 0`, { p: lista.map((s) => s.produto) }) : [];
		const comGrade = new Set(grades.map((g) => Number(g.c)));
		const impedidas = [...faltando];
		for (const s of lista) {
			if (s.situacao !== 'W') impedidas.push({ codigo: s.codigo, motivo: `está ${s.situacao_nome.toLowerCase()}` });
			else if (s.em_cotacao) impedidas.push({ codigo: s.codigo, motivo: `já está na cotação ${s.cotacao}` });
			else if (comGrade.has(Number(s.produto))) impedidas.push({ codigo: s.codigo, motivo: 'produto com grade (cotado pelo SAX desktop)' });
		}
		const empresas = [...new Set(lista.map((s) => Number(s.filial)))];
		if (!impedidas.length && empresas.length > 1) {
			return res.status(409).json({ message: `As marcadas são de ${empresas.length} empresas (${empresas.join(', ')}). Uma cotação é de uma empresa só: marque as solicitações de uma empresa por vez.` });
		}
		// Mesmo produto em duas solicitações: a cotação tem um item por produto (a tela da cotação soma e liga a primeira)
		const porProduto = new Map();
		for (const s of lista) {
			if (porProduto.has(Number(s.produto))) impedidas.push({ codigo: s.codigo, motivo: `mesmo produto da solicitação ${porProduto.get(Number(s.produto))} (a cotação tem um item por produto; leve uma de cada vez)` });
			else porProduto.set(Number(s.produto), s.codigo);
		}
		if (impedidas.length) {
			return res.status(409).json({ message: 'Algumas das marcadas não podem ir para uma cotação nova.', impedidas: impedidas.sort((a, b) => a.codigo - b.codigo) });
		}
		res.json({ filial: empresas[0], codigos: lista.map((s) => s.codigo) });
	} catch (erro) {
		console.error('Erro ao conferir solicitações para a cotação:', erro);
		res.status(500).json({ message: 'Erro ao conferir as solicitações.' });
	}
}

/* ---------- Prévia ---------- */

/** Estoque atual e real por setor (empresas liberadas) com a fórmula de Parâmetros, como a aba Estoque do desktop. */
async function estoquePorSetor(req, produto) {
	const { lerFormula, calcularPosicao } = require('./movimentacao_estoque').estoqueReal;
	const setores = await consultar(`
		SELECT DISTINCT st.CODIGO setor, TRIM(st.NOME) nome, st.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
		  FROM ${P()}_principal.prod_setor ps
		  JOIN ${P()}_principal.setores st ON st.CODIGO = ps.SETOR AND COALESCE(st.ATIVO, 'S') = 'S'
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = st.FILIAL
		 WHERE ps.PRODUTO = :produto AND ps.LIG_COD_REFERENCIA = 0${await filiais.condicao(req, 'st.FILIAL')}
		 ORDER BY st.FILIAL, st.NOME LIMIT 12`, { produto });
	if (!setores.length) return { setores: [], total_atual: 0, total_real: 0, formula: '' };
	const formula = await lerFormula();
	const linhas = await Promise.all(setores.map(async (s) => {
		const pos = await calcularPosicao({ setores: [s.setor], produto }, formula);
		const p = pos.get(produto) || pos.get(String(produto)) || [...pos.values()][0] || {};
		return { ...s, atual: numero(p.estoque_atual), real: numero(p.estoque_real) };
	}));
	const visiveis = linhas.filter((l) => l.atual || l.real);
	return {
		setores: visiveis,
		total_atual: linhas.reduce((t, l) => t + l.atual, 0),
		total_real: linhas.reduce((t, l) => t + l.real, 0),
		componentes: formula.componentes.filter((x) => x.ativo).map((x) => x.nome),
	};
}

/** GET /solicitacoes_compra/:id/resumo — dados para a prévia da listagem. */
async function resumo(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const s = await c.carregar(req.params.id, { visivel: await c.visibilidade(req) });
		if (!s) return res.status(404).json({ message: 'Solicitação de compra não encontrada.' });
		const verCusto = await c.pode(req, 'custos');
		const ff = await filiais.condicao(req, 'nf.FILIAL');
		const [estoque, outras, [compra], [produto], cotacao, permissoes, decimais] = await Promise.all([
			estoquePorSetor(req, Number(s.produto)).catch((e) => { console.error('Prévia da solicitação (estoque):', e.message); return null; }),
			consultar(`SELECT s.CODIGO codigo, DATE_FORMAT(s.DATA, '%Y-%m-%d') data, s.QUANTIDADE quantidade, s.FILIAL filial,
				${c.nomeColaborador('v')} solicitante_nome, COALESCE(s.LIG_ID_COTACAO, 0) cotacao
				FROM ${P()}_principal.solic_compra s LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = s.SOLICITANTE AND s.SOLICITANTE > 0
				WHERE s.PRODUTO = :produto AND s.SITUACAO = 'W' AND s.CODIGO <> :codigo${await c.visibilidade(req)}
				ORDER BY s.CODIGO DESC LIMIT 10`, { produto: s.produto, codigo: s.codigo }),
			// Quantidade, unidade e unitário na unidade da nota (mvto_produtos guarda a quantidade na unidade base)
			consultar(`SELECT nf.CODIGO nota_codigo, nf.NUMERO_NF numero, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data,
				${estoqueUnidades.sql.colunasItem('m')}, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor
				FROM ${P()}_principal.mvto_produtos m
				JOIN ${P()}_principal.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
				JOIN ${P()}_principal.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'C'
				LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR
				WHERE m.PRODUTO = :produto AND m.TIPO = 'F' AND COALESCE(m.CANCELADA, 'N') = 'N' AND COALESCE(nf.CANCELADA, 'N') <> 'S' AND nf.CLI_FOR = 'F'${ff}
				ORDER BY m.DATA_MVTO DESC, nf.CODIGO DESC LIMIT 1`, { produto: s.produto }).catch(() => []),
			consultar(`SELECT p.ULT_CUSTO ult_custo, p.ESTOQUE_MIN estoque_min, p.ATIVO ativo,
				(SELECT TRIM(g.NOME) FROM ${P()}_publico.cad_pgru g WHERE g.CODIGO = p.GRUPO AND p.GRUPO > 0) grupo,
				(SELECT TRIM(m.DESCRICAO) FROM ${P()}_publico.cad_pmar m WHERE m.CODIGO = p.MARCA AND p.MARCA > 0) marca
				FROM ${P()}_publico.cad_prod p WHERE p.CODIGO = :produto`, { produto: s.produto }).catch(() => []),
			s.cotacao ? cotacaoLigada(s) : null,
			c.permissoesDoUsuario(req),
			c.decimaisDaEmpresa(s.filial),
		]);
		const aviso = c.mensagemPermissao('ver os custos dos produtos', c.PERMISSAO.custos);
		res.json({
			...s,
			produto_link: require('../../utils/helper.util').verificarCodificarPk(s.produto),
			produto_info: produto ? { grupo: produto.grupo || '', marca: produto.marca || '', estoque_min: numero(produto.estoque_min), ativo: produto.ativo } : null,
			estoque,
			outras_aguardando: outras.map((o) => ({ ...o, quantidade: numero(o.quantidade), cotacao: Number(o.cotacao) || null })),
			ultima_compra: compra ? { ...compra, ...estoqueUnidades.camposItem(compra), unitario: verCusto ? numero(compra.unitario) : null } : null,
			custos: verCusto ? { ultimo_custo: numero(produto && produto.ult_custo) } : { bloqueado: true, mensagem: aviso },
			cotacao_info: cotacao,
			bloqueio_alteracao: regras.bloqueioAlteracao(s) || null,
			bloqueio_exclusao: regras.bloqueioExclusao(s) || null,
			permissoes,
			decimais_quantidade: decimais,
		});
	} catch (erro) {
		console.error('Erro ao montar a prévia da solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar a prévia da solicitação.' });
	}
}

/** Cotação ligada: situação, quantidade cotada e o orçamento gerado para o produto (fornecedor escolhido). */
async function cotacaoLigada(s) {
	const [k] = await consultar(`SELECT c.CODIGO codigo, c.SITUACAO situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data,
		(SELECT pc.QUANTIDADE FROM ${P()}_principal.pro_cota pc WHERE pc.COTACAO = c.CODIGO AND pc.PRODUTO = :produto LIMIT 1) quantidade
		FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = :cotacao`, { cotacao: s.cotacao, produto: s.produto });
	if (!k) return null;
	const orcamentos = await consultar(`SELECT fc.ORCAMENTO orcamento, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor
		FROM ${P()}_principal.valor_cota v
		JOIN ${P()}_principal.for_cota fc ON fc.COTACAO = v.COTACAO AND fc.FORNECEDOR = v.FORNECEDOR AND fc.ORCAMENTO > 0
		LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = v.FORNECEDOR
		WHERE v.COTACAO = :cotacao AND v.PROD_SERV = 'P' AND v.COD_PROD_SERV = :produto AND v.MARCADO = 'S'`, { cotacao: s.cotacao, produto: s.produto }).catch(() => []);
	const nomes = { EA: 'Em aberto', AP: 'Aprovada', RE: 'Cancelada' };
	return { ...k, quantidade: k.quantidade === null ? null : numero(k.quantidade), situacao_nome: nomes[k.situacao] || k.situacao, orcamentos };
}

module.exports = { situacao, excluir, excluirVarias, paraCotacao, resumo, notificarSituacao, aguardandoDaCotacao, atendidasPelaCotacao };
