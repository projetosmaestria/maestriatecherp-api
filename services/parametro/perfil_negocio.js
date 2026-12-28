const { QueryTypes } = require('sequelize');
// A conexão é pedida na hora do uso: o catálogo de parâmetros carrega este arquivo, e quem só lê o catálogo (testes de
// outras telas, com o banco simulado em parte) não pode depender dela
const principal = { query: (...args) => require('../../databases/sq_principal').query(...args) };
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * "Tipo de sistema da empresa" no SAX Web (Empresas > Parâmetros da empresa > Regras das telas).
 *
 * Na tela é um campo só, com os perfis de negócio. No banco são duas colunas de principal.empresas:
 *   PERFIL_NEGOCIO  o perfil (script_planejamento_estrategico.sql), que escolhe o modelo de indicadores do
 *                   BI > Planejamento estratégico;
 *   SISTEMA         a coluna do desktop (O oficina, P padrão, L livraria, E educação), que continua valendo para o
 *                   desktop e para as regras antigas do SAX Web (marca como "Editora/Marca", modelo e marca no serviço,
 *                   contrato pedagógico). Ela é ajustada aqui a cada gravação, a partir do perfil escolhido.
 * "Livraria" não é um perfil: é uma variação do Varejo (opção VAREJO_LIVRARIA da tela = PERFIL_NEGOCIO VAREJO com
 * SISTEMA L).
 */

const PRI = bancoEmpresa.banco('principal');
const CHAVE = 'TIPO_SISTEMA';
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const PERFIS = {
	INDUSTRIA: 'Indústria',
	DISTRIBUICAO: 'Distribuição e atacado',
	VAREJO: 'Varejo e loja virtual',
	ASSINATURA: 'Serviços por assinatura',
	SERVICOS_TECNICOS: 'Serviços técnicos e oficina',
	PROJETOS: 'Projetos e engenharia',
	EDUCACAO: 'Educação',
	IMOBILIARIA: 'Imobiliária',
	ALIMENTACAO: 'Alimentação',
};

// Opções da tela, na ordem em que aparecem ('' primeiro: é o valor de quem ainda não escolheu)
const OPCOES = {
	'': 'Ainda não escolhido',
	INDUSTRIA: PERFIS.INDUSTRIA,
	DISTRIBUICAO: PERFIS.DISTRIBUICAO,
	VAREJO: PERFIS.VAREJO,
	VAREJO_LIVRARIA: `${PERFIS.VAREJO}: livraria`,
	ASSINATURA: PERFIS.ASSINATURA,
	SERVICOS_TECNICOS: PERFIS.SERVICOS_TECNICOS,
	PROJETOS: PERFIS.PROJETOS,
	EDUCACAO: PERFIS.EDUCACAO,
	IMOBILIARIA: PERFIS.IMOBILIARIA,
	ALIMENTACAO: PERFIS.ALIMENTACAO,
};

const ehPerfil = (d) => !!d && d.perfilNegocio === true;
const letra = (v) => String(v || '').trim().toUpperCase();

/** Opção da tela a partir das duas colunas. Sem perfil gravado, vale o que a coluna do desktop diz. */
function opcaoDe(perfil, sistema) {
	const p = letra(perfil);
	const s = letra(sistema);
	if (!PERFIS[p]) return { O: 'SERVICOS_TECNICOS', E: 'EDUCACAO', L: 'VAREJO_LIVRARIA' }[s] || '';
	return p === 'VAREJO' && s === 'L' ? 'VAREJO_LIVRARIA' : p;
}

/** Colunas gravadas para a opção da tela. "Ainda não escolhido" limpa o perfil e não mexe na coluna do desktop. */
function colunasDe(opcao) {
	const o = String(opcao || '');
	if (!o) return { PERFIL_NEGOCIO: null };
	if (o === 'VAREJO_LIVRARIA') return { PERFIL_NEGOCIO: 'VAREJO', SISTEMA: 'L' };
	return { PERFIL_NEGOCIO: o, SISTEMA: { SERVICOS_TECNICOS: 'O', EDUCACAO: 'E' }[o] || 'P' };
}

// A coluna do perfil existe nesta base? (requer na hora: parametros_cliente carrega o catálogo, que carrega este arquivo)
async function existe() {
	const colunas = await require('../../utils/parametros_cliente').colunasExistentes('empresas', ['PERFIL_NEGOCIO']);
	return colunas.includes('PERFIL_NEGOCIO');
}

/** Leitura para a tela: função (filial) => { TIPO_SISTEMA }, só quando o catálogo pedido tem o parâmetro. */
async function ler(cat, filiais) {
	const chaves = Object.keys(cat).filter((k) => ehPerfil(cat[k]));
	const lista = (Array.isArray(filiais) ? filiais : [filiais]).map(Number).filter((f) => Number.isInteger(f) && f > 0);
	const mapa = new Map();
	if (chaves.length && lista.length) {
		const temPerfil = await existe();
		const linhas = await consultar(`SELECT FILIAL filial, SISTEMA sistema, ${temPerfil ? 'PERFIL_NEGOCIO' : 'NULL'} perfil FROM ${PRI}.empresas WHERE FILIAL IN (:filiais)`, { filiais: lista });
		for (const l of linhas) mapa.set(Number(l.filial), opcaoDe(l.perfil, l.sistema));
	}
	return (filial) => Object.fromEntries(chaves.map((k) => [k, mapa.get(Number(filial)) || '']));
}

/** Perfil de negócio de uma empresa (chave de PERFIS) ou '' quando ainda não foi escolhido. */
async function daEmpresa(filial) {
	const valor = (await ler({ [CHAVE]: { perfilNegocio: true } }, [filial]))(filial)[CHAVE];
	return valor === 'VAREJO_LIVRARIA' ? 'VAREJO' : valor;
}

async function problemas(cat, valores) {
	const chaves = Object.keys(valores).filter((k) => ehPerfil(cat[k]));
	if (!chaves.length || (await existe())) return [];
	return chaves.map((k) => `${cat[k].rotulo}: este parâmetro ainda não existe nesta base (peça ao suporte para aplicar o script do banco)`);
}

async function gravar(cat, valores, filial) {
	const chave = Object.keys(valores).find((k) => ehPerfil(cat[k]));
	if (!chave) return;
	const colunas = colunasDe(valores[chave]);
	const nomes = Object.keys(colunas);
	await principal.query(`UPDATE ${PRI}.empresas SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE FILIAL = :filial`, { replacements: { ...colunas, filial } });
}

module.exports = { CHAVE, PERFIS, OPCOES, ehPerfil, opcaoDe, colunasDe, existe, ler, daEmpresa, problemas, gravar };
