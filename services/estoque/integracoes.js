/*
 * Aviso às integrações depois que o estoque de um produto num setor mudou — o mesmo que o SAX desktop faz no fim
 * de AjustEstSetor (_Shared/FuncoesProdutos.pas): uma pendência em pendencias_integracao para cada integração de
 * e-commerce/marketplace que a empresa usa (regras de uFuncoesIntegracoes.pas: integração ativa, estoque ligado,
 * produto marcado para a integração e, em algumas, setor de estoque da integração) e a fila da API SAX
 * (fila_api_sax, parametro_api_sax 1 com FILA_ATIVA = 'S' e o setor entre os setores da fila).
 *
 * Diferenças conscientes em relação ao desktop:
 *   - fila_api_sax: o desktop compara o código da linha de prod_setor com o setor da fila (engano que faz quase nunca
 *     enfileirar); aqui vale o setor. Uma linha por produto ainda não consumida (o índice único da tabela não
 *     impede repetição com DATA_CONSUMO nula).
 *   - MKX: o desktop tenta enviar na hora e só grava a pendência se falhar; aqui grava a pendência direto.
 *   - VirtueMart: o desktop usa a empresa do login; aqui, todas as empresas com a integração ativa.
 *   - Loja Integrada: o desktop compara o setor da integração usando o código da empresa no lugar do código da
 *     integração (engano); aqui vale o código da integração.
 *
 * Roda depois do commit da gravação do estoque; uma falha aqui só vai para o console (não desfaz o estoque).
 */

const tabelasPorBanco = new Map();

async function tabelasExistentes(seq, banco) {
	if (!tabelasPorBanco.has(banco)) {
		const linhas = await seq.query('SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco', { replacements: { banco }, type: 'SELECT' });
		tabelasPorBanco.set(banco, new Set(linhas.map((l) => String(l.t).toLowerCase())));
	}
	return tabelasPorBanco.get(banco);
}

/**
 * Cada integração: tabelas de que depende e a função que devolve as linhas a gravar
 * ({ objeto, idObjeto, api, prioridade, empresa, valor }). `c` = { q, PRI, PUB, produto, setor, ps }.
 */
const INTEGRACOES = [
	{
		api: 'PRECODE', tabelas: ['principal.empresas_setores_precode', 'publico.produto_precode_filial'],
		async linhas(c) {
			const emp = await c.q(`SELECT e.FILIAL FROM ${c.PRI}.empresas e WHERE e.INTEGRACAO_PRECODE = 'ATIVO'
				AND NOT (COALESCE(e.INTEGRAR_ESTOQUE_PRECODE, 'S') = 'N' AND COALESCE(e.INTEGRAR_ESTOQUE_PRECODE_V3, 'N') = 'N' AND COALESCE(e.INTEGRAR_TIPO_ESTOQUE_PRECODE, 'N') = 'N')
				AND EXISTS (SELECT 1 FROM ${c.PRI}.empresas_setores_precode s WHERE s.EMPRESA_ID = e.FILIAL AND s.SETOR_ID = :setor)
				AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_precode_filial p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = e.FILIAL AND p.INTEGRAR_PRECODE = 'S')`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.ps, prioridade: 8, empresa: e.FILIAL }));
		},
	},
	{
		api: 'MKX', tabelas: [],
		async linhas(c) {
			const [p] = await c.q(`SELECT DESTACAR FROM ${c.PUB}.cad_prod WHERE CODIGO = :produto`);
			if (!p || p.DESTACAR !== 'S') return [];
			const emp = await c.q(`SELECT FILIAL FROM ${c.PRI}.empresas WHERE INTEGRACAO_MKX = 'ATIVO'`);
			return emp.map((e) => ({ objeto: 'PRODUTO', idObjeto: c.produto, prioridade: 6, empresa: e.FILIAL }));
		},
	},
	{
		api: 'MERCOS', tabelas: ['principal.integracao_mercos'],
		async linhas(c) {
			const [p] = await c.q(`SELECT DESTACAR, ATIVO FROM ${c.PUB}.cad_prod WHERE CODIGO = :produto`);
			if (!p || p.DESTACAR === 'N' || p.ATIVO !== 'S') return [];
			const emp = await c.q(`SELECT EMPRESA_ID FROM ${c.PRI}.integracao_mercos WHERE INTEGRACAO_MERCOS = 'ATIVO'
				AND COALESCE(INTEGRAR_ESTOQUE_PRODUTO, 'S') <> 'N' AND SINCRONIZAR_SITE_MERCOS = 'S'`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.ps, prioridade: 15, empresa: e.EMPRESA_ID }));
		},
	},
	{
		api: 'VIRTUEMART', tabelas: [],
		async linhas(c) {
			const [p] = await c.q(`SELECT DESTACAR, VIRTUEMART_ID FROM ${c.PUB}.cad_prod WHERE CODIGO = :produto`);
			if (!p || (p.DESTACAR !== 'S' && !Number(p.VIRTUEMART_ID))) return [];
			const emp = await c.q(`SELECT FILIAL FROM ${c.PRI}.empresas WHERE INTEGRACAO_VIRTUEMART_ATIVA = 'S'`);
			return emp.map((e) => ({ objeto: 'PRODUTO', idObjeto: c.produto, prioridade: 5, empresa: e.FILIAL }));
		},
	},
	{
		api: 'MAGENTO', tabelas: ['publico.produto_magento_filial'],
		async linhas(c) {
			const emp = await c.q(`SELECT e.FILIAL FROM ${c.PRI}.empresas e WHERE e.INTEGRACAO_MAGENTO_ATIVA = 'S' AND COALESCE(e.INTEGRAR_ESTOQUE_MAGENTO, 'S') <> 'N'
				AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_magento_filial p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = e.FILIAL AND p.INTEGRAR_MAGENTO = 'S')`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.produto, prioridade: 7, empresa: e.FILIAL }));
		},
	},
	{
		api: 'WAPSTORE', tabelas: ['principal.integracao_wapstore'],
		async linhas(c) {
			const [p] = await c.q(`SELECT INTEGRAR_WAPSTORE FROM ${c.PUB}.cad_prod WHERE CODIGO = :produto`);
			if (!p || p.INTEGRAR_WAPSTORE !== 'S') return [];
			const emp = await c.q(`SELECT EMPRESA_ID FROM ${c.PRI}.integracao_wapstore WHERE ATIVO = 'S' AND INTEGRAR_ESTOQUE = 'S'`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.produto, prioridade: 7, empresa: e.EMPRESA_ID }));
		},
	},
	{
		api: 'INTEGRA_COMMERCE', tabelas: ['principal.integracao_integracommerce', 'publico.produto_integracommerce_filial'],
		async linhas(c) {
			const emp = await c.q(`SELECT i.EMPRESA_ID FROM ${c.PRI}.integracao_integracommerce i WHERE i.ATIVO = 'S'
				AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_integracommerce_filial p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID AND p.INTEGRAR_INTEGRACOMMERCE = 'S')`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.produto, prioridade: 6, empresa: e.EMPRESA_ID }));
		},
	},
	{
		api: 'SKYHUB', tabelas: ['principal.integracao_skyhub'],
		async linhas(c) {
			const [p] = await c.q(`SELECT INTEGRAR_SKYHUB FROM ${c.PUB}.cad_prod WHERE CODIGO = :produto`);
			if (!p || p.INTEGRAR_SKYHUB !== 'S') return [];
			const emp = await c.q(`SELECT EMPRESA_ID FROM ${c.PRI}.integracao_skyhub WHERE ATIVO = 'S'`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.produto, prioridade: 6, empresa: e.EMPRESA_ID }));
		},
	},
	{
		api: 'COMMERCEPLUS', tabelas: ['principal.integracao_commerceplus', 'principal.integracao_commerceplus_setor_e', 'publico.produto_commerceplus_filial'],
		async linhas(c) {
			const emp = await c.q(`SELECT i.EMPRESA_ID FROM ${c.PRI}.integracao_commerceplus i WHERE i.ATIVO = 'S'
				AND EXISTS (SELECT 1 FROM ${c.PRI}.integracao_commerceplus_setor_e s WHERE s.INTEGRACAO_COMMERCEPLUS_ID = i.ID AND s.SETOR_ESTOQUE_ID = :setor)
				AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_commerceplus_filial p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID AND p.INTEGRAR_COMMERCEPLUS = 'S')`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.ps, prioridade: 8, empresa: e.EMPRESA_ID }));
		},
	},
	{
		// Só a empresa processada pelo SAX Web (pedido_distribuidor vem no script da web): o envio leva o produto inteiro
		api: 'DISTRIBUIDOR', tabelas: ['principal.integracao_distribuidor', 'principal.pedido_distribuidor', 'publico.produto_distribuidor'],
		async linhas(c) {
			const emp = await c.q(`SELECT DISTINCT i.EMPRESA_ID FROM ${c.PRI}.integracao_distribuidor i WHERE i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND i.INTEGRAR_PRODUTO = 'S'
				AND FIND_IN_SET(:setor, i.SETORES_ESTOQUE) AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_distribuidor p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID)`);
			return emp.map((e) => ({ objeto: 'PRODUTO', idObjeto: c.produto, prioridade: 1, empresa: e.EMPRESA_ID }));
		},
	},
	{
		api: 'ANYMARKET', tabelas: ['principal.integracao_anymarket', 'principal.integracao_anymarket_setor_est', 'publico.produto_anymarket_filial'],
		async linhas(c) {
			const emp = await c.q(`SELECT i.EMPRESA_ID FROM ${c.PRI}.integracao_anymarket i WHERE i.ATIVO = 'S' AND i.INTEGRAR_ESTOQUE = 'S'
				AND EXISTS (SELECT 1 FROM ${c.PRI}.integracao_anymarket_setor_est s JOIN ${c.PRI}.integracao_anymarket ia ON ia.ID = s.INTEGRACAO_ANYMARKET_ID
					WHERE s.SETOR_ESTOQUE_ID = :setor AND ia.EMPRESA_ID = i.EMPRESA_ID)
				AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_anymarket_filial p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID AND p.INTEGRAR_ANYMARKET = 'S')`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.ps, prioridade: 12, empresa: e.EMPRESA_ID }));
		},
	},
	...[
		['TRAYCORP', 'integracao_traycorp', 'produto_traycorp_filial', 'INTEGRAR_TRAYCORP', 7, "= 'S'", true],
		['TRAY', 'integracao_tray', 'produto_tray_filial', 'INTEGRAR_TRAY', 8, "= 'S'", true],
		['VTEX', 'integracao_vtex', 'produto_vtex_filial', 'INTEGRAR_VTEX', 7, "<> 'N'", false],
		['SISECOMMERCE', 'integracao_sisecommerce', 'produto_sisecommerce_filial', 'INTEGRAR_SISECOMMERCE', 2, "= 'S'", false],
		['WEBCONTINENTAL', 'integracao_webcontinental', 'produto_webcontinental_filial', 'INTEGRAR_WEBCONTINENTAL', 2, "= 'S'", true],
	].map(([api, tabela, tabProduto, coluna, prioridade, estoque, comValor]) => ({
		api, tabelas: [`principal.${tabela}`, `publico.${tabProduto}`],
		async linhas(c) {
			const emp = await c.q(`SELECT i.EMPRESA_ID FROM ${c.PRI}.${tabela} i WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_ESTOQUE, 'S') ${estoque}
				AND EXISTS (SELECT 1 FROM ${c.PUB}.${tabProduto} p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID AND p.${coluna} = 'S')`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.produto, prioridade, empresa: e.EMPRESA_ID, valor: comValor ? String(c.produto) : '' }));
		},
	})),
	{
		// Tray, só na empresa processada pelo SAX Web (pedido_tray vem no script da web): estoque dos kits que têm o produto
		api: 'TRAY', tabelas: ['principal.integracao_tray', 'principal.pedido_tray', 'publico.padronizado_tray_filial'],
		async linhas(c) {
			const kits = await c.q(`SELECT DISTINCT i.EMPRESA_ID, f.PADRONIZADO_ID AS kit FROM ${c.PRI}.integracao_tray i
				JOIN ${c.PUB}.padronizado_tray_filial f ON f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_TRAY = 'S'
				JOIN ${c.PUB}.ite_padr k ON k.PADRONIZADO = f.PADRONIZADO_ID AND k.PROD_SERV = :produto
				WHERE i.ATIVO = 'S' AND i.PROCESSADO_POR = 'WEB' AND i.INTEGRAR_ESTOQUE = 'S'`);
			return kits.map((e) => ({ objeto: 'ESTOQUE_PADRONIZADO', idObjeto: e.kit, prioridade: 0, empresa: e.EMPRESA_ID, valor: String(e.kit) }));
		},
	},
	{
		// Magento 2: produto marcado na empresa ou variação de grade marcada (a variação vai à loja com a grade, etapa 6)
		api: 'MAGENTO2', tabelas: ['principal.integracao_magento2', 'publico.produto_magento2_filial', 'publico.grade_magento2_filial'],
		async linhas(c) {
			const emp = await c.q(`SELECT i.EMPRESA_ID FROM ${c.PRI}.integracao_magento2 i WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_ESTOQUE, 'S') <> 'N'
				AND (EXISTS (SELECT 1 FROM ${c.PUB}.produto_magento2_filial p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID AND p.INTEGRAR_MAGENTO2 = 'S')
				  OR EXISTS (SELECT 1 FROM ${c.PUB}.cad_prod cp JOIN ${c.PUB}.grade_magento2_filial g ON g.GRADE_ID = cp.GRADE AND g.EMPRESA_ID = i.EMPRESA_ID AND g.INTEGRAR_MAGENTO2 = 'S'
				    WHERE cp.CODIGO = :produto AND IFNULL(cp.GRADE, 0) > 0))`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.produto, prioridade: 8, empresa: e.EMPRESA_ID, valor: '' }));
		},
	},
	{
		api: 'LOJA_INTEGRADA', tabelas: ['principal.integracao_lojaintegrada', 'principal.integracao_lojaintegrada_set_es', 'publico.produto_lojaintegrada_filial'],
		async linhas(c) {
			const emp = await c.q(`SELECT i.EMPRESA_ID FROM ${c.PRI}.integracao_lojaintegrada i WHERE i.ATIVO = 'S'
				AND EXISTS (SELECT 1 FROM ${c.PRI}.integracao_lojaintegrada_set_es s WHERE s.INTEGRACAO_LOJAINTEGRADA_ID = i.ID AND s.SETOR_ESTOQUE_ID = :setor)
				AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_lojaintegrada_filial p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID AND p.INTEGRAR_LOJAINTEGRADA = 'S')`);
			return emp.map((e) => ({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.ps, prioridade: 7, empresa: e.EMPRESA_ID, valor: String(c.ps) }));
		},
	},
	{
		api: 'PLUG4MARKET', tabelas: ['principal.integracao_plug4market', 'publico.produto_plug4market_anuncio', 'publico.padronizado_plug4market_anuncio'],
		async linhas(c) {
			const emp = await c.q(`SELECT i.EMPRESA_ID FROM ${c.PRI}.integracao_plug4market i WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_ESTOQUE, 'S') <> 'N'
				AND EXISTS (SELECT 1 FROM ${c.PUB}.produto_plug4market_anuncio p WHERE p.PRODUTO_ID = :produto AND p.EMPRESA_ID = i.EMPRESA_ID AND p.INTEGRAR_PLUG4MARKET = 'S')`);
			const linhas = [];
			for (const e of emp) {
				const padronizados = await c.q(`SELECT DISTINCT ip.PADRONIZADO FROM ${c.PUB}.ite_padr ip
					JOIN ${c.PUB}.cad_padr cp ON cp.CODIGO = ip.PADRONIZADO
					JOIN ${c.PUB}.padronizado_plug4market_anuncio ppa ON ppa.PADRONIZADO_ID = ip.PADRONIZADO
					WHERE cp.PROD_SERV = 'P' AND ppa.INTEGRAR_PLUG4MARKET = 'S' AND ip.PROD_SERV = :produto AND ppa.EMPRESA_ID = :empresa`, { empresa: e.EMPRESA_ID });
				padronizados.forEach((p) => linhas.push({ objeto: 'ESTOQUE_PADRONIZADO', idObjeto: p.PADRONIZADO, prioridade: 7, empresa: e.EMPRESA_ID }));
				linhas.push({ objeto: 'ESTOQUE_PRODUTO', idObjeto: c.produto, prioridade: 3, empresa: e.EMPRESA_ID });
			}
			return linhas;
		},
	},
];

async function filaApiSax(c) {
	const [param] = await c.q(`SELECT FILA_ATIVA FROM ${c.PRI}.parametro_api_sax WHERE ID = 1`);
	if (!param || param.FILA_ATIVA !== 'S') return 0;
	const [setor] = await c.q(`SELECT 1 ok FROM ${c.PRI}.parametro_api_sax_setor_estoque_fila f JOIN ${c.PRI}.setores s ON s.CODIGO = f.SETOR_ESTOQUE_ID
		WHERE f.PARAMETRO_API_SAX_ID = 1 AND f.SETOR_ESTOQUE_ID = :setor LIMIT 1`);
	if (!setor) return 0;
	await c.exec(`INSERT INTO ${c.PRI}.fila_api_sax (DATA_OCORRENCIA, OBJETO, OBJETO_ID, DATA_CONSUMO)
		SELECT NOW(), 'ESTOQUE_PRODUTO', :produto, NULL FROM DUAL
		WHERE NOT EXISTS (SELECT 1 FROM ${c.PRI}.fila_api_sax WHERE OBJETO = 'ESTOQUE_PRODUTO' AND OBJETO_ID = :produto
			AND (DATA_CONSUMO IS NULL OR DATA_CONSUMO = '1899-12-30 00:00:00'))`);
	return 1;
}

/**
 * Enfileira os avisos de estoque. alvos = [{ produto, setor, ps (prod_setor.CODIGO) }]; seq = instância Sequelize da
 * empresa (a da transação); prefixo = prefixo do banco (lido antes, porque roda depois do commit).
 * Devolve { pendencias, fila }.
 */
async function avisar(seq, prefixo, alvos) {
	const PRI = `${prefixo}_principal`;
	const PUB = `${prefixo}_publico`;
	const resultado = { pendencias: 0, fila: 0 };
	if (!alvos.length) return resultado;
	const tabPri = await tabelasExistentes(seq, PRI);
	const tabPub = await tabelasExistentes(seq, PUB);
	const existe = (t) => {
		const [banco, nome] = t.split('.');
		return (banco === 'publico' ? tabPub : tabPri).has(nome.toLowerCase());
	};
	const unicos = new Map(alvos.map((a) => [`${a.produto}:${a.setor}`, a]));
	for (const alvo of unicos.values()) {
		const base = { produto: Number(alvo.produto), setor: Number(alvo.setor) };
		const c = {
			PRI, PUB, produto: base.produto, setor: base.setor, ps: Number(alvo.ps) || 0,
			q: (sql, extra = {}) => seq.query(sql, { replacements: { ...base, ...extra }, type: 'SELECT' }),
			exec: (sql, extra = {}) => seq.query(sql, { replacements: { ...base, ...extra } }),
		};
		for (const integracao of INTEGRACOES) {
			if (!integracao.tabelas.every(existe)) continue;
			try {
				const linhas = await integracao.linhas(c);
				for (const l of linhas) {
					if (!Number(l.idObjeto)) continue;
					await c.exec(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
						VALUES (:id, :objeto, :api, NOW(), :empresa, :prioridade, :valor, 0, '')
						ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
					{ id: l.idObjeto, objeto: l.objeto, api: integracao.api, empresa: l.empresa, prioridade: l.prioridade, valor: l.valor || '' });
					resultado.pendencias++;
				}
			} catch (erro) {
				console.error(`[estoque] aviso à integração ${integracao.api} (produto ${c.produto}, setor ${c.setor}):`, erro.message);
			}
		}
		if (existe('principal.parametro_api_sax') && existe('principal.fila_api_sax')) {
			try { resultado.fila += await filaApiSax(c); } catch (erro) { console.error(`[estoque] fila_api_sax (produto ${c.produto}):`, erro.message); }
		}
	}
	return resultado;
}

module.exports = { avisar, INTEGRACOES };
