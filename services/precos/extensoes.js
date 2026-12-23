/*
 * Ponto de extensão do serviço de preços: chamado depois de cada gravação de preço (dentro da transação de quem
 * gravou: reajuste, tabela de preços, desbloqueio, cadastro do produto...). Grava as pendências de integração do preço
 * na mesma transação, sem chamar nenhuma loja (as filas enviam depois). Uma falha aqui só vai para o console: nunca
 * desfaz a gravação do preço.
 *
 * Integrações (INTEGRACOES, no molde de services/estoque/integracoes.js):
 *   MAGENTO2  PRECO_PRODUTO (prioridade 6, ID_OBJETO = produto) para cada empresa com a integração ligada, "integrar
 *             preços" diferente de N, a tabela gravada entre as tabelas da integração (integracao_magento2_tabela_preco)
 *             e o produto marcado para a loja na empresa (produto_magento2_filial) — regra de InserePendenciaIntegracao
 *             Magento2 (uFuncoesIntegracoes.pas), só que restrita às tabelas que a loja recebe.
 *
 *   LOJA_INTEGRADA  PRECO_PRODUTO (prioridade 8, ID_OBJETO = produto) para cada empresa com a integração ligada,
 *             "enviar os preços" diferente de N, a tabela gravada igual à "Tabela de preço do produto" da integração
 *             (TABELA_PRECO_PRODUTO_ID) e o produto marcado para a loja na empresa (produto_lojaintegrada_filial) — regra
 *             de InserePendenciaIntegracaoLojaIntegrada, só que restrita à tabela que a loja recebe. Preço de grade: cada
 *             variação marcada. aoGravarCusto: com "enviar o custo" (ENVIAR_CUSTO diferente de N), o custo novo também
 *             põe o preço na fila (o corpo leva o custo médio).
 *
 *   SISECOMMERCE  PRECO_PRODUTO (prioridade 1, ID_OBJETO = produto, como InserePendenciaIntegracaoSISeCommerce) para cada
 *             empresa com a integração ligada, "enviar os preços" diferente de N, a tabela gravada igual à "Tabela de
 *             preço do produto" (TABELA_PRECO_PRODUTO_ID) e o produto marcado na empresa (produto_sisecommerce_filial).
 *             O desktop punha na fila qualquer tabela; a SIS não recebe custo (aoGravarCusto não a chama).
 *   COMMERCEPLUS  PRECO_PRODUTO (prioridade 7, ID_OBJETO = produto, como InserePendenciaIntegracaoCommerceplus) com as
 *             mesmas regras da SIS (produto_commerceplus_filial). Vale também para a empresa processada pelo desktop.
 *   DISTRIBUIDOR  PRODUTO (prioridade 1, ID_OBJETO = produto: o envio leva nome, preço e estoque juntos) para cada empresa
 *             processada pelo SAX Web com o envio de produtos ligado, a tabela gravada igual à da integração e o produto com
 *             vínculo (produto_distribuidor). A empresa do desktop não entra: lá o envio é pelo botão.
 *   MERCOS    PRECO_PRODUTO (prioridade 16, ID_OBJETO = produto) para cada empresa com a integração ativa e "Somente
 *             sincronizar itens com o campo Site" marcado, produto ativo e com "Site" e a tabela gravada marcada "Site" —
 *             regra de InserePendenciaIntegracaoMercos. A fila da web (services/integracao/mercos/fila.js) envia o preço
 *             em todas as tabelas do site; o desktop processa as empresas dele. Não recebe o custo.
 *   ANYMARKET  PRECO_PRODUTO (prioridade 11, ID_OBJETO = produto) para cada empresa com a integração ligada, "integrar
 *             preços" (INTEGRAR_PRECO_PRODUTO) diferente de N, a tabela gravada igual à "Tabela de preço do produto" da
 *             integração (TABELA_PRECO_PRODUTO_ID) e o produto marcado na empresa (produto_anymarket_filial) ou a grade
 *             dele (grade_anymarket_filial) — regra de InserePendenciaIntegracaoAnyMarket, restrita à tabela enviada.
 *             aoGravarCusto: produto com o preço controlado pelo custo (CONTROLE_PRECO = COST: o custo vai no
 *             PUT /v2/stocks) também entra na fila.
 *
 * Pendência (fora da etapa A de Custos e preços): o desktop, ao gravar preço, inclui também pendências de Precode, MKX,
 * IntegraCommerce, Skyhub, TrayCorp, Tray, Plug4Market, Webcontinental,
 * VTEX, a fila da API SAX (fila_api_sax, objeto preço do produto) e atualiza o preço dos padronizados (parâmetro
 * ATUALIZAR_PRECO_PADRONIZADO) — DADOS.pas:14794-14812. Entram em INTEGRACOES quando forem refeitas. Preço de grade
 * (grade_tabprecos, aoGravarPreco({ grade })): MAGENTO2 põe na fila o preço de cada variação da grade (etapa 6).
 */

const tabelasExistentes = new Map(); // banco → Set(tabelas)

async function existem(t, bancoNome, nomes) {
	// O nome vem de bancoEmpresa.banco() (objeto com toString e crases): o information_schema compara com o texto puro
	const banco = String(bancoNome).replace(/`/g, '');
	if (!tabelasExistentes.has(banco)) {
		const seq = (t && t.sequelize) || require('../../databases/sq_principal');
		const linhas = await seq.query('SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco', { replacements: { banco }, type: 'SELECT', transaction: t });
		tabelasExistentes.set(banco, new Set(linhas.map((l) => String(l.t).toLowerCase())));
	}
	return nomes.every((n) => tabelasExistentes.get(banco).has(n));
}

const colunasExistentes = new Map(); // banco.tabela.coluna → true

async function temColuna(t, bancoNome, tabela, coluna) {
	const banco = String(bancoNome).replace(/`/g, '');
	const chave = `${banco}.${tabela}.${coluna}`;
	if (colunasExistentes.get(chave)) return true;
	const seq = (t && t.sequelize) || require('../../databases/sq_principal');
	const linhas = await seq.query('SELECT 1 x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela AND COLUMN_NAME = :coluna',
		{ replacements: { banco, tabela, coluna }, type: 'SELECT', transaction: t });
	if (linhas.length) colunasExistentes.set(chave, true);
	return linhas.length > 0;
}

const INTEGRACOES = [
	{
		api: 'MAGENTO2',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!(await existem(transaction, PRI, ['integracao_magento2', 'integracao_magento2_tabela_preco']))) return 0;
			// Produto: marcado na empresa, ou variação de grade marcada. Grade (preço de grade, etapa 6): cada variação dela.
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'MAGENTO2', NOW(), i.EMPRESA_ID, 6, '', 0, ''
				  FROM ${PRI}.integracao_magento2 i
				  JOIN ${PRI}.integracao_magento2_tabela_preco t ON t.INTEGRACAO_MAGENTO2_ID = i.ID AND t.TABELA_PRECO_ID IN (:tabelas)
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'}
				 WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_PRECO, 'S') <> 'N'
				   AND (EXISTS (SELECT 1 FROM ${PUB}.produto_magento2_filial f WHERE f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_MAGENTO2 = 'S')
				     OR (IFNULL(p.GRADE, 0) > 0 AND EXISTS (SELECT 1 FROM ${PUB}.grade_magento2_filial gf WHERE gf.GRADE_ID = p.GRADE AND gf.EMPRESA_ID = i.EMPRESA_ID AND gf.INTEGRAR_MAGENTO2 = 'S')))
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'LOJA_INTEGRADA',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!(await existem(transaction, PRI, ['integracao_lojaintegrada']))) return 0;
			if (!(await existem(transaction, PUB, ['produto_lojaintegrada_filial']))) return 0;
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'LOJA_INTEGRADA', NOW(), i.EMPRESA_ID, 8, '', 0, ''
				  FROM ${PRI}.integracao_lojaintegrada i
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'}
				  JOIN ${PUB}.produto_lojaintegrada_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_LOJAINTEGRADA = 'S'
				 WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_PRECO, 'S') <> 'N' ${tabelas ? 'AND i.TABELA_PRECO_PRODUTO_ID IN (:tabelas)' : "AND COALESCE(i.ENVIAR_CUSTO, 'S') <> 'N'"}
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'SISECOMMERCE',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!tabelas) return 0;
			if (!(await existem(transaction, PRI, ['integracao_sisecommerce']))) return 0;
			if (!(await existem(transaction, PUB, ['produto_sisecommerce_filial']))) return 0;
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'SISECOMMERCE', NOW(), i.EMPRESA_ID, 1, '', 0, ''
				  FROM ${PRI}.integracao_sisecommerce i
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'}
				  JOIN ${PUB}.produto_sisecommerce_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_SISECOMMERCE = 'S'
				 WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_PRECO, 'S') <> 'N' AND i.TABELA_PRECO_PRODUTO_ID IN (:tabelas)
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'TRAY',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!tabelas) return 0;
			if (!(await existem(transaction, PRI, ['integracao_tray']))) return 0;
			if (!(await existem(transaction, PUB, ['produto_tray_filial']))) return 0;
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'TRAY', NOW(), i.EMPRESA_ID, 9, CAST(p.CODIGO AS CHAR), 0, ''
				  FROM ${PRI}.integracao_tray i
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'}
				  JOIN ${PUB}.produto_tray_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_TRAY = 'S'
				 WHERE i.ATIVO = 'S' AND i.INTEGRAR_PRECO_PRODUTO = 'S' AND i.TABELA_PRECO_PRODUTO_ID IN (:tabelas)
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'WAPSTORE',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!tabelas) return 0;
			if (!(await existem(transaction, PRI, ['integracao_wapstore']))) return 0;
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'WAPSTORE', NOW(), i.EMPRESA_ID, 8, CAST(p.CODIGO AS CHAR), 0, ''
				  FROM ${PRI}.integracao_wapstore i
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'} AND p.INTEGRAR_WAPSTORE = 'S' AND p.WAPSTORE_ID > 0
				 WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_PRECO_PRODUTO, 'S') <> 'N' AND (i.TABELA_PRECO_ID IN (:tabelas) OR i.TABELA_PRECO_ESPECIAL_ID IN (:tabelas))
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'COMMERCEPLUS',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!tabelas) return 0;
			if (!(await existem(transaction, PRI, ['integracao_commerceplus']))) return 0;
			if (!(await existem(transaction, PUB, ['produto_commerceplus_filial']))) return 0;
			// INTEGRAR_PRECO é coluna da web: na base sem o script da integração vale o desktop (envia sempre)
			const chave = await temColuna(transaction, PRI, 'integracao_commerceplus', 'INTEGRAR_PRECO') ? "AND COALESCE(i.INTEGRAR_PRECO, 'S') <> 'N'" : '';
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'COMMERCEPLUS', NOW(), i.EMPRESA_ID, 7, '', 0, ''
				  FROM ${PRI}.integracao_commerceplus i
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'}
				  JOIN ${PUB}.produto_commerceplus_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_COMMERCEPLUS = 'S'
				 WHERE i.ATIVO = 'S' ${chave} AND i.TABELA_PRECO_PRODUTO_ID IN (:tabelas)
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'DISTRIBUIDOR',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!tabelas) return 0;
			// pedido_distribuidor vem no script da web, com as colunas usadas aqui
			if (!(await existem(transaction, PRI, ['integracao_distribuidor', 'pedido_distribuidor']))) return 0;
			if (!(await existem(transaction, PUB, ['produto_distribuidor']))) return 0;
			const { sqlFila } = require('../integracao/distribuidor/enfileirar');
			const [r] = await seq.query(sqlFila(`${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'} AND i.TABELA_PRECO_PRODUTO_ID IN (:tabelas)`, { principal: PRI, publico: PUB }),
				{ replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'MERCOS',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!tabelas) return 0; // a Mercos não recebe o custo
			if (!(await existem(transaction, PRI, ['integracao_mercos']))) return 0;
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'MERCOS', NOW(), i.EMPRESA_ID, 16, '', 0, ''
				  FROM ${PRI}.integracao_mercos i
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'} AND IFNULL(p.DESTACAR, 'N') <> 'N' AND IFNULL(p.ATIVO, 'S') <> 'N'
				 WHERE i.INTEGRACAO_MERCOS = 'ATIVO' AND i.SINCRONIZAR_SITE_MERCOS = 'S'
				   AND EXISTS (SELECT 1 FROM ${PUB}.tab_precos t WHERE t.CODIGO IN (:tabelas) AND IFNULL(t.SITE, 'N') = 'S')
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
	{
		api: 'ANYMARKET',
		async gravar({ produto, grade, tabelas, transaction, PRI, PUB, seq }) {
			if (!(await existem(transaction, PRI, ['integracao_anymarket']))) return 0;
			if (!(await existem(transaction, PUB, ['produto_anymarket_filial', 'grade_anymarket_filial']))) return 0;
			// tabelas = null (custo gravado): só os produtos com o preço controlado pelo custo (CONTROLE_PRECO = COST)
			const custo = tabelas ? '' : " AND 'COST' IN (IFNULL(f.CONTROLE_PRECO, ''), IFNULL(gf.CONTROLE_PRECO, ''))";
			const [r] = await seq.query(`INSERT INTO ${PRI}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
				SELECT DISTINCT p.CODIGO, 'PRECO_PRODUTO', 'ANYMARKET', NOW(), i.EMPRESA_ID, 11, '', 0, ''
				  FROM ${PRI}.integracao_anymarket i
				  JOIN ${PUB}.cad_prod p ON ${grade ? 'p.GRADE = :grade' : 'p.CODIGO = :produto'}
				  LEFT JOIN ${PUB}.produto_anymarket_filial f ON f.PRODUTO_ID = p.CODIGO AND f.EMPRESA_ID = i.EMPRESA_ID AND f.INTEGRAR_ANYMARKET = 'S'
				  LEFT JOIN ${PUB}.grade_anymarket_filial gf ON gf.GRADE_ID = p.GRADE AND IFNULL(p.GRADE, 0) > 0 AND gf.EMPRESA_ID = i.EMPRESA_ID AND gf.INTEGRAR_ANYMARKET = 'S'
				 WHERE i.ATIVO = 'S' AND COALESCE(i.INTEGRAR_PRECO_PRODUTO, 'S') <> 'N' AND (f.ID IS NOT NULL OR gf.ID IS NOT NULL)
				   ${tabelas ? 'AND i.TABELA_PRECO_PRODUTO_ID IN (:tabelas)' : custo}
				ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { replacements: { produto: produto || 0, grade: grade || 0, tabelas }, transaction });
			return Number(r && r.affectedRows) || 0;
		},
	},
];

/**
 * @param {{produto?:number, grade?:number, tabelas:number[], origem:string, transaction:object}} dados
 * @returns {Promise<number>} pendências gravadas
 */
async function aoGravarPreco(dados) {
	const produto = Number(dados && dados.produto) || 0;
	const grade = produto ? 0 : Number(dados && dados.grade) || 0;
	const tabelas = [...new Set(((dados && dados.tabelas) || []).map(Number).filter((n) => n > 0))];
	if ((!produto && !grade) || !tabelas.length) return 0;
	let total = 0;
	try {
		const bancoEmpresa = require('../../utils/banco_empresa');
		const transaction = dados.transaction || null;
		const seq = (transaction && transaction.sequelize) || require('../../databases/sq_principal');
		const ctx = { produto, grade, tabelas, transaction, seq, PRI: bancoEmpresa.banco('principal'), PUB: bancoEmpresa.banco('publico') };
		for (const integracao of INTEGRACOES) {
			try { total += await integracao.gravar(ctx); } catch (erro) { console.error(`[precos] pendência ${integracao.api} do preço do ${produto ? `produto ${produto}` : `grade ${grade}`}:`, erro.message); }
		}
	} catch (erro) {
		console.error('[precos] pendências de integração do preço:', erro.message);
	}
	return total;
}

/**
 * @param {{produto:number, custo:number, origem:string, transaction:object}} dados
 * @returns {Promise<void>}
 */
async function aoGravarCusto(dados) {
	const produto = Number(dados && dados.produto) || 0;
	if (!produto) return 0;
	try {
		const bancoEmpresa = require('../../utils/banco_empresa');
		const transaction = dados.transaction || null;
		const seq = (transaction && transaction.sequelize) || require('../../databases/sq_principal');
		const ctx = { produto, grade: 0, tabelas: null, transaction, seq, PRI: bancoEmpresa.banco('principal'), PUB: bancoEmpresa.banco('publico') };
		// Só as integrações que mandam o custo junto com o preço (tabelas = null: o gravar() filtra por "enviar o custo"
		// na Loja Integrada e por CONTROLE_PRECO = COST na AnyMarket)
		let total = 0;
		for (const integracao of INTEGRACOES.filter((i) => ['LOJA_INTEGRADA', 'ANYMARKET'].includes(i.api))) {
			try { total += await integracao.gravar(ctx); } catch (erro) { console.error(`[precos] pendência ${integracao.api} do custo do produto ${produto}:`, erro.message); }
		}
		return total;
	} catch (erro) {
		console.error(`[precos] pendência de integração do custo do produto ${produto}:`, erro.message);
		return 0;
	}
}

module.exports = { aoGravarPreco, aoGravarCusto, INTEGRACOES };
