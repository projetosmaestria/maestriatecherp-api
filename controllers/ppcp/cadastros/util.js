const bancoEmpresa = require('../../../utils/banco_empresa');
const roteiro = require('../../../services/ppcp/roteiro');

/* Auxiliares das definições dos cadastros auxiliares do PPCP (./index.js). */

const PRODUCAO = bancoEmpresa.banco('producao');
const PUBLICO = bancoEmpresa.banco('publico');

// Texto legível para o log: "código - nome" ou vazio quando não há vínculo
const comNome = (codigo, nome) => (Number(codigo) ? `${codigo}${nome ? ` - ${String(nome).trim()}` : ''}` : '');
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
// Opções de lista para o catálogo do filtro avançado
const opcoesDe = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const caseDe = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} END`;
const contar = (tabela, condicao) => `SELECT COUNT(*) qtd FROM ${tabela} WHERE ${condicao}`;
const qtd = (tabela, condicao) => `(SELECT COUNT(*) FROM ${tabela} WHERE ${condicao})`;

/*
 * Colunas criadas por scripts que podem não ter rodado no cliente: ATIVO dos cadastros
 * (scripts_banco/script_ppcp_cadastros_ativo_indices.sql) e itemoperacao.FERRAMENTA_TIPO (roteiros).
 * O motor confere antes de montar o SQL (preparar) e as definições leem o resultado na hora (tem).
 */
const conferidas = bancoEmpresa.porEmpresa(() => ({}));
async function preparar(tabela, coluna = 'ATIVO') {
	conferidas()[`${tabela}.${coluna}`] = await roteiro.temColuna(tabela, coluna);
}
const tem = (tabela, coluna = 'ATIVO') => {
	try { return !!conferidas()[`${tabela}.${coluna}`]; } catch (e) { return false; }
};
/** Situação do cadastro (S/N): a coluna ATIVO quando existe; senão todos ativos. */
const ativoSql = (alias, tabela) => (tem(tabela) ? `IF(${alias}.ATIVO = 'N', 'N', 'S')` : "'S'");
/** Só os ativos (para oferecer em novos vínculos), quando a coluna existe. */
const soAtivos = (alias, tabela) => (tem(tabela) ? ` AND COALESCE(${alias}.ATIVO, 'S') <> 'N'` : '');

/** Filtro rápido "Situação" (S ativos, N inativos, vazio todos). */
const filtroAtivo = (alias, tabela) => (v) => {
	if (!tem(tabela) || !['S', 'N'].includes(v)) return null;
	return [v === 'S' ? `COALESCE(${alias}.ATIVO, 'S') <> 'N'` : `${alias}.ATIVO = 'N'`, {}];
};

// Horários de trabalho ("calendário" das células e recursos; tabela horario do desktop) para o formulário e os filtros.
// ativo = 'N': o formulário só mostra o inativo para quem já o usa (as definições conferem horario.ATIVO com preparar)
const calendarios = ({ consultar }) => consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(Descricao)) texto, ${ativoSql('horario', 'horario')} ativo FROM ${PRODUCAO}.horario ORDER BY Descricao`).catch(() => []);

/** Horário de trabalho inativo escolhido agora (não é o que a célula/recurso já tinha): a gravação recusa. */
async function horarioInativoNovo(consultar, tabela, codigoAtual, calendario) {
	if (!calendario || !tem('horario')) return false;
	if (codigoAtual) {
		const [atual] = await consultar(`SELECT CALENDARIO c FROM ${PRODUCAO}.${tabela} WHERE CODIGO = :codigo`, { codigo: codigoAtual });
		if (atual && Number(atual.c) === Number(calendario)) return false;
	}
	const [h] = await consultar(`SELECT ATIVO a FROM ${PRODUCAO}.horario WHERE CODIGO = :codigo`, { codigo: calendario });
	return !!h && h.a === 'N';
}

module.exports = { PRODUCAO, PUBLICO, comNome, simNao, opcoesDe, caseDe, calendarios, horarioInativoNovo, contar, qtd, preparar, tem, ativoSql, soAtivos, filtroAtivo };
