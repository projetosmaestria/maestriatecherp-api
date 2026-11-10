const helper = require('../../../utils/helper.util');
const { ErroFiltro } = require('../../../utils/filtro_avancado');
const vinculos = require('../../../controllers/compra/produto_vinculos');
const regras = require('./regras');
const consulta = require('./consulta');
const { lerAlteracoes } = require('./alteracoes');

/*
 * Prévia da alteração: lê os produtos escolhidos, calcula o "de → para" de cada um e o que impede gravar algum
 * (bloqueios). A efetivação roda a mesma análise dentro da transação, com as linhas travadas.
 */

const { consultar } = consulta;
const MAX_NIVEIS = 20;

/** Códigos escolhidos: { codigos: [...] } (marcados na grid) ou { filtros: {...} } (todos os filtrados). */
async function resolverSelecao(req, selecao = {}) {
	if (selecao.filtros) return consulta.codigosDosFiltros(req, selecao.filtros, regras.LIMITE * 4 + 1);
	return regras.listaCodigos(selecao.codigos, helper.verificarDecodificarPk).slice(0, regras.LIMITE * 4 + 1);
}

/** Descendentes do componente na estrutura (todos os níveis): Map(produto -> caminho desde o componente). */
async function descendentes(componente, t) {
	const caminhos = new Map([[componente, [componente]]]);
	let nivel = [componente];
	for (let i = 0; i < MAX_NIVEIS && nivel.length; i += 1) {
		const filhos = await consultar('SELECT PRODUTO p, SUBPRODUTO s FROM com_prod WHERE PRODUTO IN (:nivel)', { nivel }, t);
		const proximo = [];
		for (const f of filhos) {
			const s = Number(f.s);
			if (caminhos.has(s)) continue;
			caminhos.set(s, [...caminhos.get(Number(f.p)), s]);
			proximo.push(s);
		}
		nivel = proximo;
	}
	return caminhos;
}

/** Dados da descrição personalizada de cada produto: grade, grupo/subgrupo (os novos, se mudam) e características. */
async function dadosDescricao(produtos, a, t) {
	const codigos = produtos.map((p) => Number(p.codigo));
	const grades = [...new Set(produtos.map((p) => Number(p.grade)).filter(Boolean))];
	const gruposIds = [...new Set(produtos.map((p) => (a.grupo ? a.grupo.codigo : Number(p.grupo))).filter(Boolean))];
	const [listaGrades, grupos, subgrupos, caracs] = await Promise.all([
		grades.length ? consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(DESCR_REDUZ) descricao_reduzida FROM grades WHERE CODIGO IN (:grades)', { grades }, t) : [],
		gruposIds.length ? consultar('SELECT CODIGO codigo, TRIM(NOME) descricao, TRIM(NOME_REDUZIDO) descricao_reduzida FROM cad_pgru WHERE CODIGO IN (:g)', { g: gruposIds }, t) : [],
		gruposIds.length ? consultar('SELECT COD_GRUPO grupo, CODIGO codigo, TRIM(DESCRICAO) descricao, TRIM(DESCRICAO_REDUZIDA) descricao_reduzida FROM subgrupos WHERE COD_GRUPO IN (:g)', { g: gruposIds }, t) : [],
		// Mesma consulta do desktop (itens da grade do produto com o valor da característica)
		consultar(`SELECT ig.PRODUTO produto, TRIM(cg.DESCRICAO) descricao, TRIM(cg.DESCRICAO_REDUZIDA) descricao_reduzida, TRIM(ic.VALOR) valor, TRIM(ic.VALOR_REDUZIDO) valor_reduzido
			FROM itens_grade ig
			JOIN cad_prod p ON p.CODIGO = ig.PRODUTO
			JOIN caracteristicas_grade cgr ON cgr.CARAC = ig.CARAC AND cgr.GRADE_ID = p.GRADE
			JOIN itens_carac ic ON ic.CARAC = ig.CARAC AND ic.VALOR = ig.VALOR
			JOIN carac_grade cg ON cg.CODIGO = cgr.CARAC
			WHERE ig.PRODUTO IN (:codigos)`, { codigos }, t),
	]);
	const porGrade = new Map(listaGrades.map((g) => [Number(g.codigo), g]));
	const porGrupo = new Map(grupos.map((g) => [Number(g.codigo), g]));
	const porSubgrupo = new Map(subgrupos.map((s) => [`${s.grupo}:${s.codigo}`, s]));
	const caracteristicas = new Map();
	caracs.forEach((c) => {
		const mapa = caracteristicas.get(Number(c.produto)) || {};
		mapa[regras.semAcento(c.descricao)] = c;
		caracteristicas.set(Number(c.produto), mapa);
	});
	return (p, subgrupoFinal) => {
		const grupo = a.grupo ? a.grupo.codigo : Number(p.grupo);
		return {
			produto: { codigo: p.codigo, descricao: p.descricao, descricao_reduzida: p.descr_reduz },
			grade: Number(p.grade) ? porGrade.get(Number(p.grade)) : null,
			grupo: porGrupo.get(grupo) || null,
			subgrupo: subgrupoFinal ? porSubgrupo.get(`${grupo}:${subgrupoFinal}`) || null : null,
			caracteristicas: caracteristicas.get(Number(p.codigo)) || {},
		};
	};
}

/** Cadastro Precode atual de cada produto na filial (produto_precode_filial + centros) e os IDs Precode. */
async function dadosPrecode(codigos, a, t) {
	const precode = new Map();
	const skus = new Map();
	if (a.cross_docking) {
		const repl = { codigos, empresa: a.cross_docking.empresa };
		const [linhas, centros] = await Promise.all([
			consultar(`SELECT ID id, PRODUTO_ID produto, INTEGRAR_PRECODE integrar, PRECODE_ATIVO site_ativo, SINCRONIZAR_ESTOQUE_PRECODE sincronizar,
					SALDO_DISPONIVEL_PRECODE saldo, VALOR_SALDO_FIXO_PRECODE saldo_fixo, PRAZO_ADICIONAL prazo_adicional, TIPO_ESTOQUE_PRECODE tipo_estoque
				FROM produto_precode_filial WHERE EMPRESA_ID = :empresa AND PRODUTO_ID IN (:codigos) ORDER BY ID`, repl, t),
			consultar('SELECT PRODUTO_ID produto, CENTRO_DISTRIBUICAO_ID centro FROM produto_cd_precode_ids WHERE EMPRESA_ID = :empresa AND PRODUTO_ID IN (:codigos)', repl, t),
		]);
		linhas.forEach((l) => {
			if (precode.has(Number(l.produto))) return; // o desktop usa a primeira linha (CreateEmpresaProduto)
			precode.set(Number(l.produto), { ...l, id: Number(l.id), saldo_fixo: Number(l.saldo_fixo) || 0, centros: [] });
		});
		centros.forEach((c) => { const p = precode.get(Number(c.produto)); if (p) p.centros.push(Number(c.centro)); });
		precode.forEach((p) => p.centros.sort((x, y) => x - y));
	}
	if (a.skus_precode) {
		const linhas = await consultar('SELECT PRODUTO_ID produto, EMPRESA_ID empresa, TRIM(PRECODE_ID) id FROM produto_precode_ids WHERE PRODUTO_ID IN (:codigos) ORDER BY EMPRESA_ID, PRECODE_ID', { codigos }, t);
		linhas.forEach((l) => skus.set(Number(l.produto), [...(skus.get(Number(l.produto)) || []), `${l.empresa}:${l.id}`]));
	}
	return { precode, skus };
}

/**
 * Análise completa. Devolve { status, message, erros } na recusa ou
 * { produtos, itens, alterar, ignorados, bloqueados, novos, alteracoes, extras }.
 */
async function analisar(req, body, transaction) {
	const { problemas, alteracoes: a, novos } = await lerAlteracoes(body, transaction);
	if (problemas.length) return { status: 422, message: problemas.join(' '), erros: problemas };

	let codigos;
	try {
		codigos = await resolverSelecao(req, body.selecao || {});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return { status: 422, message: erro.message, erros: [erro.message] };
		throw erro;
	}
	if (!codigos.length) return { status: 422, message: 'Selecione ao menos um produto.', erros: ['Selecione ao menos um produto.'] };
	if (codigos.length > regras.LIMITE) {
		const msg = `A alteração dinâmica atende até ${regras.LIMITE} produtos por vez e a seleção tem ${codigos.length > regras.LIMITE * 4 ? `mais de ${regras.LIMITE * 4}` : codigos.length}. Refine os filtros (grupo, marca, grade...) e faça em mais de uma etapa.`;
		return { status: 422, message: msg, erros: [msg] };
	}
	const produtos = await consulta.lerProdutos(codigos, transaction);
	const achados = new Set(produtos.map((p) => Number(p.codigo)));
	const faltando = codigos.filter((c) => !achados.has(c));
	if (faltando.length) {
		const msg = `Produto(s) não encontrado(s): ${faltando.slice(0, 20).join(', ')}${faltando.length > 20 ? '…' : ''}. Eles podem ter sido excluídos; atualize a lista.`;
		return { status: 422, message: msg, erros: [msg] };
	}

	// Subgrupos: os pares (grupo, subgrupo) que existem, para validar o código no grupo de cada produto
	const paresSubgrupo = new Map();
	if (a.subgrupo || a.grupo) {
		const grupos = [...new Set([...produtos.map((p) => Number(p.grupo)), ...(a.grupo ? [a.grupo.codigo] : [])])];
		(await consultar('SELECT COD_GRUPO g, CODIGO s, TRIM(DESCRICAO) nome FROM subgrupos WHERE COD_GRUPO IN (:grupos)', { grupos }, transaction))
			.forEach((l) => paresSubgrupo.set(`${l.g}:${l.s}`, l.nome));
	}
	const cestsNovos = a.class_fiscal ? new Set((await vinculos.cestsDoNcm(a.class_fiscal.codigo, transaction)).lista.map((c) => c.cest)) : null;
	let comComponente = new Set();
	let caminhos = new Map();
	if (a.estrutura) {
		comComponente = new Set((await consultar('SELECT DISTINCT PRODUTO p FROM com_prod WHERE SUBPRODUTO = :s AND PRODUTO IN (:codigos)', { s: a.estrutura.subproduto, codigos }, transaction)).map((l) => Number(l.p)));
		if (a.estrutura.acao === 'inserir') caminhos = await descendentes(a.estrutura.subproduto, transaction);
	}
	const descricaoDe = a.descricao ? await dadosDescricao(produtos, a, transaction) : null;
	const { precode, skus } = await dadosPrecode(codigos, a, transaction);

	const extras = new Map();
	const itens = produtos.map((p) => {
		const codigo = Number(p.codigo);
		const grupoFinal = a.grupo ? a.grupo.codigo : Number(p.grupo);
		const extra = {};
		// Subgrupo final: o novo (validado no grupo do produto) ou o atual, se ainda existe no grupo novo
		let subgrupoFinal = Number(p.subgrupo);
		if (a.subgrupo) {
			subgrupoFinal = a.subgrupo.codigo;
			if (subgrupoFinal) {
				extra.subgrupoValido = paresSubgrupo.has(`${grupoFinal}:${subgrupoFinal}`);
				extra.subgrupoRotulo = extra.subgrupoValido ? `${paresSubgrupo.get(`${grupoFinal}:${subgrupoFinal}`)} (${subgrupoFinal})` : null;
			}
		} else if (a.grupo && subgrupoFinal) {
			extra.subgrupoValido = paresSubgrupo.has(`${grupoFinal}:${subgrupoFinal}`);
			if (!extra.subgrupoValido) subgrupoFinal = 0;
		}
		extra.subgrupoFinal = subgrupoFinal;
		if (a.class_fiscal && p.cest) extra.cestInvalido = !cestsNovos.has(String(p.cest).replace(/\./g, ''));
		if (a.estrutura) {
			extra.temComponente = comComponente.has(codigo);
			// O componente já tem este produto na estrutura dele (em qualquer nível): incluir faria um ciclo
			if (a.estrutura.acao === 'inserir' && !extra.temComponente && caminhos.has(codigo)) extra.ciclo = caminhos.get(codigo);
		}
		if (descricaoDe) {
			const r = regras.montarDescricao(a.descricao.modelo, descricaoDe(p, subgrupoFinal));
			extra.descricao = r.descricao;
			extra.descricaoFaltando = r.faltando;
		}
		if (a.cross_docking) extra.precode = precode.get(codigo) || null;
		if (a.skus_precode) extra.skus = skus.get(codigo) || [];
		extras.set(codigo, extra);
		const { mudancas, bloqueios } = regras.mudancasDo(p, a, extra);
		return {
			codigo, descricao: p.descricao, referencia: p.num_original || '', grupo: p.grupo_nome || '',
			mudancas, bloqueios, bloqueado: bloqueios.length > 0, ignorado: !bloqueios.length && !mudancas.length,
		};
	});
	const bloqueados = itens.filter((i) => i.bloqueado);
	const alterar = itens.filter((i) => !i.bloqueado && !i.ignorado).length;
	return { produtos, itens, alterar, ignorados: itens.filter((i) => i.ignorado).length, bloqueados, novos, alteracoes: a, extras };
}

module.exports = { analisar, resolverSelecao, descendentes };
