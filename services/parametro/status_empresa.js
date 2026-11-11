const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Listas de status por empresa (parâmetros do tipo 'status_lista' do catálogo, utils/parametros_catalogo.js): uma linha
 * por status escolhido (empresa_id = FILIAL, status_id = publico.cad_status.CODIGO) em principal.<tabela>. Lista
 * vazia = todos os status.
 *
 *   empresa_param_status_separacao    separação no aplicativo de celular (services/vendas/pedidos.js)
 *   empresa_param_status_conferencia  conferência no SAX Separação (Windows, que lê a tabela direto)
 *
 * Usado pela aba do aplicativo (POST /empresa_parametros) e pelas Regras das telas (PUT /parametros_sistema/empresa):
 * as duas gravam a mesma lista. Linhas com status_id NULL (órfãos que o script do banco anulou) são ignoradas na
 * leitura e somem na próxima gravação.
 */
const TABELAS = { separacao: 'empresa_param_status_separacao', conferencia: 'empresa_param_status_conferencia' };
const NOMES = Object.values(TABELAS);

function conferirTabela(tabela) {
	if (!NOMES.includes(tabela)) throw new Error(`Lista de status desconhecida: ${tabela}`);
	return tabela;
}

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

/** A tabela existe nesta base? (sem o script do banco, a lista não pode ser gravada) */
async function existe(tabela) {
	return (await consultar(`SHOW TABLES LIKE '${conferirTabela(tabela)}'`)).length > 0;
}

/** Map filial -> [códigos em ordem] das empresas informadas; tabela que não existe = listas vazias. */
async function ler(tabela, filiais) {
	const mapa = new Map();
	const lista = (Array.isArray(filiais) ? filiais : [filiais]).map(Number).filter((f) => Number.isInteger(f) && f > 0);
	if (!lista.length || !(await existe(tabela))) return mapa;
	const linhas = await consultar(`SELECT empresa_id, status_id FROM ${tabela} WHERE empresa_id IN (:filiais) AND status_id IS NOT NULL ORDER BY status_id`, { filiais: lista });
	for (const l of linhas) mapa.set(Number(l.empresa_id), [...(mapa.get(Number(l.empresa_id)) || []), Number(l.status_id)]);
	return mapa;
}

/** Códigos que não existem no cadastro de status (publico.cad_status). */
async function inexistentes(codigos) {
	const lista = [...new Set((codigos || []).map(Number))];
	if (!lista.length) return [];
	const banco = `${require('../../utils/banco_empresa').prefixo() || 'homologacao'}_publico`;
	const existentes = (await consultar(`SELECT CODIGO codigo FROM ${banco}.cad_status WHERE CODIGO IN (:codigos)`, { codigos: lista })).map((x) => Number(x.codigo));
	return lista.filter((c) => !existentes.includes(c));
}

/** "status 5, 9 não existem" (vazio quando todos existem). */
const mensagemInexistentes = (faltam) => (faltam.length ? `status ${faltam.join(', ')} não existe${faltam.length > 1 ? 'm' : ''}` : '');

/** Troca a lista da empresa pelos códigos informados (vazio = todos os status). */
async function gravar(tabela, filial, codigos) {
	conferirTabela(tabela);
	const unicos = [...new Set((codigos || []).map(Number).filter((c) => Number.isInteger(c) && c >= 0))].sort((a, b) => a - b);
	await principal.transaction(async (transaction) => {
		await principal.query(`DELETE FROM ${tabela} WHERE empresa_id = :filial`, { replacements: { filial }, transaction });
		if (unicos.length) {
			await principal.query(`INSERT INTO ${tabela} (empresa_id, status_id, data_cadastro) VALUES ${unicos.map((_, i) => `(:filial, :s${i}, NOW())`).join(', ')}`,
				{ replacements: { filial, ...Object.fromEntries(unicos.map((c, i) => [`s${i}`, c])) }, transaction });
		}
	});
	return unicos;
}

module.exports = { TABELAS, NOMES, existe, ler, inexistentes, mensagemInexistentes, gravar };
