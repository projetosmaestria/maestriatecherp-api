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
 * Pendência (fora da etapa A de Custos e preços): o desktop, ao gravar preço, inclui também pendências de Precode, MKX,
 * IntegraCommerce, Skyhub, Commerceplus, TrayCorp, Tray, Plug4Market, SISECommerce, Webcontinental, Loja Integrada,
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
async function aoGravarCusto(dados) { // eslint-disable-line no-unused-vars
}

module.exports = { aoGravarPreco, aoGravarCusto, INTEGRACOES };
