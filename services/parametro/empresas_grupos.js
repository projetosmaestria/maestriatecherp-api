const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametrosCliente = require('../../utils/parametros_cliente');

/*
 * Grupos de produtos por empresa (SAX desktop: Configurações > Supervisor, u_cadastroParametrosGruposProdutos.pas), na
 * mesma tabela do desktop: principal.empresas_grupos (EMPRESA_ID, GRUPO_ID). Usados no Relatório de Estoque e Entrega
 * Futura: ao escolher a empresa, a tela oferece marcar os grupos dela.
 */

const PUBLICO = bancoEmpresa.banco('publico');

class ErroGrupos extends Error {
	constructor(problemas) {
		super(problemas.join('; '));
		this.problemas = problemas;
	}
}

const SEM_TABELA = 'Os grupos de produtos por empresa ainda não existem nesta base: atualize o banco pelo MaestriaTech desktop ou peça ao suporte.';
const consultar = (sql, replacements = {}, transaction = undefined) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const semTabela = (erro) => (erro && (erro.original || erro).errno) === 1146;

// A empresas_grupos não tem chave estrangeira: sem conferir, daria para gravar grupos de uma empresa que não existe
const empresaExiste = async (filial) => (await consultar('SELECT FILIAL FROM empresas WHERE FILIAL = :filial', { filial })).length > 0;

/**
 * Empresa que a tela já traz escolhida: a do login quando o parâmetro do sistema "Exigir a empresa nos cadastros"
 * (EXIGIR_EMPRESA) está em Sim, como o FormShow do desktop; senão, 0 (o usuário escolhe).
 */
async function empresaInicial() {
	const [p] = await consultar('SELECT EXIGIR_EMPRESA exigir FROM parametros LIMIT 1');
	if (!p || p.exigir !== 'S') return 0;
	const login = await parametrosCliente.empresaDoLogin();
	return login ? Number(login.filial) || 0 : 0;
}

/** Grupos gravados da empresa, com o nome (grupo excluído do cadastro volta com `inexistente`). */
async function daEmpresa(filial, transaction) {
	try {
		const linhas = await consultar(`SELECT DISTINCT eg.GRUPO_ID codigo, TRIM(g.NOME) nome, g.CODIGO existente
			FROM empresas_grupos eg LEFT JOIN ${PUBLICO}.cad_pgru g ON g.CODIGO = eg.GRUPO_ID
			WHERE eg.EMPRESA_ID = :filial AND eg.GRUPO_ID IS NOT NULL ORDER BY g.NOME`, { filial }, transaction);
		return linhas.map((l) => ({ codigo: l.codigo, nome: l.existente ? l.nome : 'Grupo não encontrado no cadastro', inexistente: !l.existente }));
	} catch (erro) {
		if (semTabela(erro)) return [];
		throw erro;
	}
}

/** Códigos de grupo do corpo da requisição, sem repetir. Lança ErroGrupos com o que não for um grupo cadastrado. */
async function validar(grupos) {
	if (!Array.isArray(grupos)) throw new ErroGrupos(['Informe a lista de grupos.']);
	const codigos = [...new Set(grupos.map(Number))];
	if (codigos.some((c) => !Number.isInteger(c) || c <= 0)) throw new ErroGrupos(['Há um grupo com código inválido na lista.']);
	if (!codigos.length) return codigos;
	const existentes = await consultar(`SELECT CODIGO codigo FROM ${PUBLICO}.cad_pgru WHERE CODIGO IN (:codigos)`, { codigos });
	const cadastrados = new Set(existentes.map((g) => Number(g.codigo)));
	const faltam = codigos.filter((c) => !cadastrados.has(c));
	if (faltam.length) throw new ErroGrupos([`Grupo não encontrado no cadastro: ${faltam.join(', ')}. Retire da lista para gravar.`]);
	return codigos;
}

/** Troca a lista de grupos da empresa. Devolve { antes, depois }. */
async function gravar(filial, grupos) {
	const codigos = await validar(grupos);
	try {
		return await principal.transaction(async (transaction) => {
			// A linha da empresa serve de trava: duas gravações ao mesmo tempo não misturam as listas
			await consultar('SELECT FILIAL FROM empresas WHERE FILIAL = :filial FOR UPDATE', { filial }, transaction);
			const antes = await daEmpresa(filial, transaction);
			await principal.query('DELETE FROM empresas_grupos WHERE EMPRESA_ID = :filial', { replacements: { filial }, transaction });
			if (codigos.length) {
				await principal.query(`INSERT INTO empresas_grupos (EMPRESA_ID, GRUPO_ID) VALUES ${codigos.map((_, i) => `(:filial, :g${i})`).join(', ')}`,
					{ replacements: { filial, ...Object.fromEntries(codigos.map((c, i) => [`g${i}`, c])) }, transaction });
			}
			return { antes, depois: await daEmpresa(filial, transaction) };
		});
	} catch (erro) {
		if (semTabela(erro)) throw new ErroGrupos([SEM_TABELA]);
		throw erro;
	}
}

module.exports = { ErroGrupos, empresaExiste, empresaInicial, daEmpresa, gravar };
