const publico = require('../../../databases/sq_publico');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Pendências de integração da Alteração dinâmica de produtos (uFuncoesIntegracoes.pas, chamadas no fim do
 * AlteraGrupoProd.btnEfetuarClick e nos botões de pendência manual). Cada integração só recebe a pendência nas filiais
 * em que está ativa e em que o produto está marcado para ela; a prioridade é a posição do objeto na lista de cada
 * integração, como no desktop. As linhas vão em lote para principal.pendencias_integracao (a chave única OBJETO,
 * ID_OBJETO, EMPRESA_ID, VALOR, tabela_preco_id, API só renova DATA_CADASTRO de uma pendência que já está na fila).
 *
 * Diferenças conscientes: o desktop só gerava as pendências quando a ÚLTIMA alteração da lista mudava alguma linha
 * (a variável era sobrescrita a cada passo); aqui valem todos os produtos alterados. Uma integração que falhar vai só
 * para o console, como no desktop (não desfaz a alteração).
 */

const { consultar } = consulta;

// Colunas opcionais das tabelas de integração (bases antigas não têm todas), guardadas por empresa
const cacheColunas = new Map();
async function temColuna(schema, tabela, coluna) {
	const chave = `${schema}.${tabela}`;
	if (!cacheColunas.has(chave)) {
		const nome = String(schema).replace(/`/g, '');
		const linhas = await consultar('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :nome AND TABLE_NAME = :tabela', { nome, tabela });
		cacheColunas.set(chave, new Set(linhas.map((l) => String(l.c).toUpperCase())));
	}
	return cacheColunas.get(chave).has(coluna);
}

async function inserirLote(t, linhas) {
	for (let i = 0; i < linhas.length; i += 500) {
		const lote = linhas.slice(i, i + 500);
		await publico.query(`INSERT INTO ${cat.PRI()}.pendencias_integracao
			(ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
			VALUES ${lote.map(() => "(?, ?, ?, NOW(), ?, ?, ?, 0, '')").join(', ')}
			ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
		{ replacements: lote.flatMap((l) => [l.id, l.objeto, l.api, l.empresa, l.prioridade, String(l.valor ?? '')]), transaction: t });
	}
}

/**
 * Regras do aviso depois da alteração (ordem do desktop). Cada uma devolve as linhas { id, objeto, api, empresa,
 * prioridade, valor } para os produtos `codigos`; `c` = { e (estrutura), PUB, PRI, empresaLogada }.
 */
const REGRAS_ALTERACAO = [
	{
		api: 'VIRTUEMART', precisa: (e) => e.empresas.INTEGRACAO_VIRTUEMART_ATIVA && (e.cad_prod.DESTACAR || e.cad_prod.VIRTUEMART_ID),
		async linhas(t, codigos, c) {
			const [emp] = await consultar(`SELECT FILIAL f FROM ${c.PRI}.empresas WHERE FILIAL = :f AND INTEGRACAO_VIRTUEMART_ATIVA = 'S'`, { f: c.empresaLogada }, t);
			if (!emp) return [];
			const cond = [c.e.cad_prod.DESTACAR ? "p.DESTACAR = 'S'" : null, c.e.cad_prod.VIRTUEMART_ID ? 'COALESCE(p.VIRTUEMART_ID, 0) <> 0' : null].filter(Boolean).join(' OR ');
			const ps = await consultar(`SELECT p.CODIGO id FROM ${c.PUB}.cad_prod p WHERE p.CODIGO IN (:codigos) AND (${cond})`, { codigos }, t);
			return ps.map((p) => ({ id: p.id, objeto: 'PRODUTO', prioridade: 5, empresa: emp.f }));
		},
	},
	{
		api: 'MAGENTO', precisa: (e) => e.empresas.INTEGRACAO_MAGENTO_ATIVA && e.publico.has('produto_magento_filial'),
		async linhas(t, codigos, c) {
			const ps = await consultar(`SELECT pm.PRODUTO_ID id, e.FILIAL empresa, p.GRADE grade FROM ${c.PRI}.empresas e
				JOIN ${c.PUB}.produto_magento_filial pm ON pm.EMPRESA_ID = e.FILIAL AND pm.INTEGRAR_MAGENTO = 'S' AND pm.PRODUTO_ID IN (:codigos)
				JOIN ${c.PUB}.cad_prod p ON p.CODIGO = pm.PRODUTO_ID
				WHERE e.INTEGRACAO_MAGENTO_ATIVA = 'S'`, { codigos }, t);
			const linhas = ps.map((p) => ({ id: p.id, objeto: 'PRODUTO', prioridade: 5, empresa: p.empresa }));
			// Produto de grade: a grade também vai (nas filiais em que a grade está marcada para o Magento)
			const grades = [...new Set(ps.map((p) => Number(p.grade)).filter(Boolean))];
			if (grades.length && c.e.publico.has('grade_magento_filial')) {
				const gs = await consultar(`SELECT gm.GRADE_ID id, e.FILIAL empresa FROM ${c.PRI}.empresas e
					JOIN ${c.PUB}.grade_magento_filial gm ON gm.EMPRESA_ID = e.FILIAL AND gm.INTEGRAR_MAGENTO = 'S' AND gm.GRADE_ID IN (:grades)
					WHERE e.INTEGRACAO_MAGENTO_ATIVA = 'S'`, { grades }, t);
				gs.forEach((g) => linhas.push({ id: g.id, objeto: 'GRADE', prioridade: 8, empresa: g.empresa }));
			}
			return linhas;
		},
	},
	{
		// Magento 2 (InserePendenciaIntegracaoMagento2): produto marcado na filial → PRODUTO; variação de grade marcada → GRADE
		api: 'MAGENTO2', precisa: (e) => e.principal.has('integracao_magento2') && e.publico.has('produto_magento2_filial'),
		async linhas(t, codigos, c) {
			const ps = await consultar(`SELECT DISTINCT pm.PRODUTO_ID id, i.EMPRESA_ID empresa FROM ${c.PRI}.integracao_magento2 i
				JOIN ${c.PUB}.produto_magento2_filial pm ON pm.EMPRESA_ID = i.EMPRESA_ID AND pm.INTEGRAR_MAGENTO2 = 'S' AND pm.PRODUTO_ID IN (:codigos)
				WHERE i.ATIVO = 'S'`, { codigos }, t);
			const linhas = ps.map((p) => ({ id: p.id, objeto: 'PRODUTO', prioridade: 5, empresa: p.empresa }));
			if (c.e.publico.has('grade_magento2_filial')) {
				const gs = await consultar(`SELECT DISTINCT gm.GRADE_ID id, i.EMPRESA_ID empresa FROM ${c.PRI}.integracao_magento2 i
					JOIN ${c.PUB}.cad_prod p ON p.CODIGO IN (:codigos) AND IFNULL(p.GRADE, 0) > 0
					JOIN ${c.PUB}.grade_magento2_filial gm ON gm.GRADE_ID = p.GRADE AND gm.EMPRESA_ID = i.EMPRESA_ID AND gm.INTEGRAR_MAGENTO2 = 'S'
					WHERE i.ATIVO = 'S'`, { codigos }, t);
				gs.forEach((g) => linhas.push({ id: g.id, objeto: 'GRADE', prioridade: 11, empresa: g.empresa }));
			}
			return linhas;
		},
	},
	{
		api: 'PRECODE', precisa: (e) => e.precode,
		async linhas(t, codigos, c) {
			const produto = c.e.empresas.INTEGRAR_PRODUTO_PRECODE ? "AND COALESCE(e.INTEGRAR_PRODUTO_PRECODE, '') <> 'N'" : '';
			const ps = await consultar(`SELECT pp.PRODUTO_ID id, e.FILIAL empresa FROM ${c.PRI}.empresas e
				JOIN ${c.PUB}.produto_precode_filial pp ON pp.EMPRESA_ID = e.FILIAL AND pp.INTEGRAR_PRECODE = 'S' AND pp.PRODUTO_ID IN (:codigos)
				WHERE e.INTEGRACAO_PRECODE = 'ATIVO' ${produto} GROUP BY pp.PRODUTO_ID, e.FILIAL`, { codigos }, t);
			// STATUS_PRODUTO: o desktop não confere nada (a validação está comentada) — todas as filiais Precode
			const filiais = await consultar(`SELECT FILIAL f FROM ${c.PRI}.empresas WHERE INTEGRACAO_PRECODE = 'ATIVO'`, {}, t);
			return [
				...ps.map((p) => ({ id: p.id, objeto: 'PRODUTO', prioridade: 5, empresa: p.empresa })),
				...codigos.flatMap((id) => filiais.map((f) => ({ id, objeto: 'STATUS_PRODUTO', prioridade: 6, empresa: f.f }))),
			];
		},
	},
	{
		api: 'WAPSTORE', precisa: (e) => e.principal.has('integracao_wapstore') && e.cad_prod.INTEGRAR_WAPSTORE,
		async linhas(t, codigos, c) {
			// Produto já criado na Wapstore só vai de novo com "Alterar produto" na filial (sem a coluna, não vai)
			const alterar = await temColuna(c.PRI, 'integracao_wapstore', 'ALTERAR_PRODUTO') ? "i.ALTERAR_PRODUTO = 'S'" : '0 = 1';
			const jaCriado = c.e.cad_prod.WAPSTORE_ID ? `(COALESCE(p.WAPSTORE_ID, 0) = 0 OR ${alterar})` : '1 = 1';
			const ps = await consultar(`SELECT p.CODIGO id, i.EMPRESA_ID empresa FROM ${c.PRI}.integracao_wapstore i
				JOIN ${c.PUB}.cad_prod p ON p.CODIGO IN (:codigos) AND p.INTEGRAR_WAPSTORE = 'S' AND ${jaCriado}
				WHERE i.ATIVO = 'S'${await temColuna(c.PRI, 'integracao_wapstore', 'INTEGRAR_PRODUTO') ? " AND i.INTEGRAR_PRODUTO = 'S'" : ''}`, { codigos }, t);
			return ps.map((p) => ({ id: p.id, objeto: 'PRODUTO', prioridade: 6, empresa: p.empresa }));
		},
	},
	{
		api: 'CORPEM', precisa: (e) => e.principal.has('integracao_corpem') && e.cad_prod.INTEGRAR_CORPEM,
		async linhas(t, codigos, c) {
			const ps = await consultar(`SELECT p.CODIGO id, i.EMPRESA_ID empresa FROM ${c.PRI}.integracao_corpem i
				JOIN ${c.PUB}.cad_prod p ON p.CODIGO IN (:codigos) AND p.INTEGRAR_CORPEM = 'S' WHERE i.ATIVO = 'S'`, { codigos }, t);
			return ps.map((p) => ({ id: p.id, objeto: 'PRODUTO', prioridade: 1, empresa: p.empresa }));
		},
	},
	...[
		// Integrações com a tabela "produto_<x>_filial" por filial (a coluna "integrar" = 'S')
		{ api: 'INTEGRA_COMMERCE', integracao: 'integracao_integracommerce', tabela: 'produto_integracommerce_filial', marca: "x.INTEGRAR_INTEGRACOMMERCE = 'S'", prioridade: 5 },
		{ api: 'ANYMARKET', integracao: 'integracao_anymarket', tabela: 'produto_anymarket_filial', marca: "x.INTEGRAR_ANYMARKET = 'S'", opcionais: { x: ["ATUALIZAR_CADASTRO_PRODUTO = 'S'"], i: ["INTEGRAR_PRODUTO = 'S'"] }, prioridade: 9 },
		{ api: 'TRAYCORP', integracao: 'integracao_traycorp', tabela: 'produto_traycorp_filial', marca: "x.INTEGRAR_TRAYCORP = 'S'", prioridade: 6, valorId: true },
		{ api: 'TRAY', integracao: 'integracao_tray', tabela: 'produto_tray_filial', marca: "x.INTEGRAR_TRAY = 'S'", prioridade: 7, valorId: true },
		{ api: 'PLUG4MARKET', integracao: 'integracao_plug4market', tabela: 'produto_plug4market_anuncio', marca: "x.INTEGRAR_PLUG4MARKET = 'S'", prioridade: 1, anuncio: true },
		{ api: 'WEBCONTINENTAL', integracao: 'integracao_webcontinental', tabela: 'produto_webcontinental_filial', marca: "x.INTEGRAR_WEBCONTINENTAL = 'S'", prioridade: 1, valorId: true },
	].map((r) => ({
		api: r.api, precisa: (e) => e.principal.has(r.integracao) && e.publico.has(r.tabela),
		async linhas(t, codigos, c) {
			const ps = await produtosMarcados(t, codigos, c, r);
			const linhas = ps.map((p) => ({ id: p.id, objeto: 'PRODUTO', prioridade: r.prioridade, empresa: p.empresa, valor: r.valorId ? String(p.id) : '' }));
			if (r.anuncio) ps.forEach((p) => linhas.push({ id: p.id, objeto: 'ANUNCIO_PRODUTO', prioridade: 5, empresa: p.empresa }));
			return linhas;
		},
	})),
];

/**
 * Produtos marcados para a integração em cada filial ativa (`empresa` restringe a uma filial). `r.opcionais`: condições
 * em colunas que bases antigas não têm ({ x: produto, i: integração }); sem a coluna, a condição não entra.
 */
async function produtosMarcados(t, codigos, c, r, empresa = 0) {
	const extra = [r.extra || ''];
	let marca = r.marca;
	for (const [apelido, conds] of Object.entries(r.opcionais || {})) {
		for (const cond of conds) {
			const [schema, tabela] = apelido === 'x' ? [c.PUB, r.tabela] : [c.PRI, r.integracao];
			if (!await temColuna(schema, tabela, cond.split(' ')[0])) continue;
			if (apelido === 'x') marca += ` AND x.${cond}`; else extra.push(`AND i.${cond}`);
		}
	}
	return consultar(`SELECT DISTINCT x.PRODUTO_ID id, i.EMPRESA_ID empresa FROM ${c.PRI}.${r.integracao} i
		JOIN ${c.PUB}.${r.tabela} x ON x.EMPRESA_ID = i.EMPRESA_ID AND ${marca} AND x.PRODUTO_ID IN (:codigos)
		WHERE i.ATIVO = 'S' ${extra.join(' ')}${empresa ? ' AND i.EMPRESA_ID = :empresa' : ''}`, { codigos, empresa }, t);
}

async function contexto(req) {
	return { e: await consulta.estrutura(), PUB: cat.PUB(), PRI: cat.PRI(), empresaLogada: Number(req && req.empresa) || 0 };
}

function resumir(linhas) {
	const mapa = new Map();
	linhas.forEach((l) => {
		const k = `${l.api}|${l.objeto}`;
		mapa.set(k, (mapa.get(k) || 0) + 1);
	});
	return [...mapa].map(([k, quantidade]) => { const [api, objeto] = k.split('|'); return { api, objeto, quantidade }; });
}

/** Pendências depois de alterar os produtos `codigos` (todas as integrações). Devolve o resumo por API/objeto. */
async function avisarAlterados(req, t, codigos) {
	if (!codigos.length) return [];
	const c = await contexto(req);
	if (!c.e.principal.has('pendencias_integracao')) return [];
	const todas = [];
	for (const regra of REGRAS_ALTERACAO) {
		if (!regra.precisa(c.e)) continue;
		try {
			const linhas = (await regra.linhas(t, codigos, c)).map((l) => ({ ...l, api: regra.api, empresa: Number(l.empresa) }));
			await inserirLote(t, linhas);
			todas.push(...linhas);
		} catch (erro) {
			console.error(`Alteração dinâmica de produtos: falha nas pendências ${regra.api}:`, erro.message || erro);
		}
	}
	return resumir(todas);
}

/* ------------------------------------------------------------------ pendências manuais (botões da tela) */

const PLUG4 = { integracao: 'integracao_plug4market', tabela: 'produto_plug4market_anuncio', marca: "x.INTEGRAR_PLUG4MARKET = 'S'" };
const MANUAIS = {
	// Xkey Marketplace (Plug4Market): só a filial escolhida
	plug4_produto: { api: 'PLUG4MARKET', rotulo: 'produto e anúncio do MaestriaTech Marketplace', objetos: [['PRODUTO', 1], ['ANUNCIO_PRODUTO', 5]] },
	plug4_foto: { api: 'PLUG4MARKET', rotulo: 'fotos do MaestriaTech Marketplace', objetos: [['FOTO_PRODUTO', 4]] },
	plug4_estoque: { api: 'PLUG4MARKET', rotulo: 'estoque do MaestriaTech Marketplace', objetos: [['ESTOQUE_PRODUTO', 3]], estoque: true },
	precode_estoque: { api: 'PRECODE', rotulo: 'estoque da Precode' },
};

async function pendenciasPlug4(t, codigos, empresa, tipo, c) {
	const m = MANUAIS[tipo];
	const r = { ...PLUG4, extra: m.estoque && await temColuna(c.PRI, 'integracao_plug4market', 'INTEGRAR_ESTOQUE') ? "AND COALESCE(i.INTEGRAR_ESTOQUE, '') <> 'N'" : '' };
	const ps = await produtosMarcados(t, codigos, c, r, empresa);
	const linhas = ps.flatMap((p) => m.objetos.map(([objeto, prioridade]) => ({ id: p.id, objeto, prioridade, empresa: p.empresa })));
	// Estoque: os padronizados (kits) com o produto, marcados para o Xkey Marketplace na filial, também vão
	if (m.estoque && ps.length && ['ite_padr', 'cad_padr', 'padronizado_plug4market_anuncio'].every((x) => c.e.publico.has(x))) {
		const padr = await consultar(`SELECT DISTINCT ip.PADRONIZADO id FROM ${c.PUB}.ite_padr ip
			JOIN ${c.PUB}.cad_padr cp ON cp.CODIGO = ip.PADRONIZADO AND cp.PROD_SERV = 'P'
			JOIN ${c.PUB}.padronizado_plug4market_anuncio ppa ON ppa.PADRONIZADO_ID = ip.PADRONIZADO AND ppa.INTEGRAR_PLUG4MARKET = 'S' AND ppa.EMPRESA_ID = :empresa
			WHERE ip.PROD_SERV IN (:codigos)`, { codigos: ps.map((p) => p.id), empresa }, t).catch(() => []);
		padr.forEach((p) => linhas.push({ id: p.id, objeto: 'ESTOQUE_PADRONIZADO', prioridade: 7, empresa }));
	}
	return linhas;
}

async function pendenciasEstoquePrecode(t, codigos, empresa, c) {
	const flags = ['INTEGRAR_ESTOQUE_PRECODE', 'INTEGRAR_ESTOQUE_PRECODE_V3', 'INTEGRAR_TIPO_ESTOQUE_PRECODE'].every((f) => c.e.empresas[f])
		? "AND NOT (COALESCE(e.INTEGRAR_ESTOQUE_PRECODE, 'S') = 'N' AND COALESCE(e.INTEGRAR_ESTOQUE_PRECODE_V3, 'N') = 'N' AND COALESCE(e.INTEGRAR_TIPO_ESTOQUE_PRECODE, 'N') = 'N')" : '';
	const [emp] = await consultar(`SELECT e.FILIAL f FROM ${c.PRI}.empresas e WHERE e.FILIAL = :empresa AND e.INTEGRACAO_PRECODE = 'ATIVO' ${flags}`, { empresa }, t);
	if (!emp || !c.e.principal.has('empresas_setores_precode')) return [];
	// Uma pendência por linha de estoque (prod_setor) nos setores da Precode da filial
	const ps = await consultar(`SELECT DISTINCT ps.CODIGO id FROM ${c.PRI}.prod_setor ps
		WHERE ps.PRODUTO IN (:codigos) AND ps.SETOR IN (SELECT s.SETOR_ID FROM ${c.PRI}.empresas_setores_precode s WHERE s.EMPRESA_ID = :empresa)
		AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_precode_filial pp WHERE pp.PRODUTO_ID = ps.PRODUTO AND pp.EMPRESA_ID = :empresa AND pp.INTEGRAR_PRECODE = 'S')`, { codigos, empresa }, t);
	return ps.map((p) => ({ id: p.id, objeto: 'ESTOQUE_PRODUTO', prioridade: 8, empresa }));
}

/** Pendência manual `tipo` (MANUAIS) para os produtos na filial. Devolve { linhas, resumo }. */
async function gerarManual(req, t, tipo, codigos, empresa) {
	const c = await contexto(req);
	const m = MANUAIS[tipo];
	const linhas = (m.api === 'PRECODE' ? await pendenciasEstoquePrecode(t, codigos, empresa, c) : await pendenciasPlug4(t, codigos, empresa, tipo, c))
		.map((l) => ({ ...l, api: m.api, empresa: Number(l.empresa) }));
	await inserirLote(t, linhas);
	return { linhas: linhas.length, resumo: resumir(linhas) };
}

module.exports = { avisarAlterados, gerarManual, MANUAIS, REGRAS_ALTERACAO, interno: { contexto, pendenciasPlug4, pendenciasEstoquePrecode } };
