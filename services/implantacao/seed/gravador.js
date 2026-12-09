const servidores = require('../servidor');

/*
 * Gravação direta do seed numa base nova (prefixo informado, fora do contexto de empresa da requisição: a empresa ainda não
 * existe no cadastro central). Uma conexão mysql2 no servidor de destino.
 *
 * - tabela('cad_vend') acha o banco do prefixo que tem a tabela (publico, principal, financeiro...); com o mesmo nome em dois
 *   bancos, informe { banco }.
 * - inserir() grava só as colunas que existem na tabela (a estrutura muda entre versões: o seed não quebra se uma coluna
 *   ainda não existe) e usa o valor padrão da coluna nas que a linha não informa. Devolve o primeiro código gerado.
 */

async function criarGravador(servidor, prefixo) {
	const conexao = await servidores.conectar(servidor);
	// Sem modo estrito: as colunas de texto sem valor padrão (OBSERVACOES...) recebem '' como no desktop
	await conexao.query("SET SESSION sql_mode = ''");
	// tip_rece.CONTA e outras chaves herdadas da engepad (o desktop grava 0 para "sem vínculo"): o seed grava na ordem certa,
	// mas sem a conferência para os campos que ficam em 0
	await conexao.query('SET SESSION FOREIGN_KEY_CHECKS = 0');
	const bancoDe = new Map();
	const colunasDe = new Map();

	const [tabelas] = await conexao.query('SELECT table_schema AS s, table_name AS t FROM information_schema.tables WHERE table_schema LIKE ? AND table_type = ?',
		[`${prefixo.replace(/_/g, '\\_')}\\_%`, 'BASE TABLE']);
	for (const { s, t } of tabelas) {
		const banco = s.slice(prefixo.length + 1);
		if (!bancoDe.has(t)) bancoDe.set(t, []);
		bancoDe.get(t).push(banco);
	}

	function tabela(nome, banco = null) {
		const bancos = bancoDe.get(nome) || [];
		const escolhido = banco || (bancos.length === 1 ? bancos[0] : null);
		if (!escolhido || !bancos.includes(escolhido)) {
			throw new servidores.ErroImplantacao(bancos.length > 1 ? `A tabela ${nome} existe em mais de um banco: informe qual.` : `A tabela ${nome} não existe na base ${prefixo}.`, 500);
		}
		return `\`${prefixo}_${escolhido}\`.\`${nome}\``;
	}

	async function colunas(nome, banco = null) {
		const chave = tabela(nome, banco);
		if (!colunasDe.has(chave)) {
			const [linhas] = await conexao.query(`SHOW COLUMNS FROM ${chave}`);
			colunasDe.set(chave, new Set(linhas.map((l) => l.Field)));
		}
		return colunasDe.get(chave);
	}

	const sql = async (texto, params = []) => (await conexao.query(texto, params))[0];

	/** Grava as linhas (objetos coluna -> valor). Devolve o primeiro código gerado (insertId). */
	async function inserir(nome, linhas, { banco = null } = {}) {
		if (!linhas.length) return 0;
		const existentes = await colunas(nome, banco);
		const campos = [...new Set(linhas.flatMap((l) => Object.keys(l)))].filter((c) => existentes.has(c));
		if (!campos.length) return 0;
		const valores = [];
		const grupos = linhas.map((l) => `(${campos.map((c) => {
			if (l[c] === undefined) return 'DEFAULT';
			valores.push(l[c]);
			return '?';
		}).join(', ')})`);
		const r = await sql(`INSERT INTO ${tabela(nome, banco)} (${campos.map((c) => `\`${c}\``).join(', ')}) VALUES ${grupos.join(', ')}`, valores);
		return r.insertId;
	}

	/** Atualiza as colunas que existem (ignora as demais). */
	async function atualizar(nome, campos, onde, params = [], { banco = null } = {}) {
		const existentes = await colunas(nome, banco);
		const usados = Object.keys(campos).filter((c) => existentes.has(c));
		if (!usados.length) return;
		await sql(`UPDATE ${tabela(nome, banco)} SET ${usados.map((c) => `\`${c}\` = ?`).join(', ')} WHERE ${onde}`, [...usados.map((c) => campos[c]), ...params]);
	}

	const temColuna = async (nome, coluna, banco = null) => (await colunas(nome, banco)).has(coluna);

	return { sql, inserir, atualizar, tabela, colunas, temColuna, fechar: () => conexao.end().catch(() => {}) };
}

module.exports = { criarGravador };
