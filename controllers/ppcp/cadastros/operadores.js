const { PRODUCAO, PUBLICO, comNome, contar, qtd } = require('./util');

/*
 * PPCP > Cadastros > Operadores (operadores). Regras do desktop (CadOperadores.pas / Operadores.pas): descrição
 * obrigatória, situação ativo/inativo e o colaborador (cad_vend) ligado ao operador (0 = sem colaborador, como grava o
 * desktop). Em uso (não exclui): recursos do tipo operador (recursos.TIPO = 'O' e COD_TIPO = operadores.CODIGO);
 * nesse caso o caminho é inativar.
 */

const SITUACOES = { A: 'Ativo', I: 'Inativo' };
const QTD_RECURSOS = () => qtd(`${PRODUCAO}.recursos r`, "r.TIPO = 'O' AND r.COD_TIPO = o.CODIGO");

module.exports = {
	chave: 'operadores',
	tela: 'ppcp_operadores',
	item: '1009',
	tabela: 'operadores',
	alias: 'o',
	nome: { singular: 'operador', plural: 'operadores', artigo: 'o' },
	semUso: 'desmarque-o e exclua os demais, ou inative o cadastro',

	select: () => `o.CODIGO codigo, o.DESCRICAO descricao, o.STATUS status, IF(o.STATUS = 'I', 'N', 'S') ativo, o.OPERADOR operador,
		IF(o.OPERADOR > 0, TRIM(v.NOME), NULL) nome_colaborador, IF(o.OPERADOR > 0, TRIM(v.APELIDO), NULL) apelido_colaborador,
		${QTD_RECURSOS()} qtd_recursos`,
	joins: () => `LEFT JOIN ${PUBLICO}.cad_vend v ON v.CODIGO = o.OPERADOR`,
	busca: { textos: ['o.DESCRICAO', 'v.NOME', 'v.APELIDO'], codigos: ['o.CODIGO'] },
	filtros: {
		ativo: (v) => (v === 'S' ? ["o.STATUS <> 'I'", {}] : v === 'N' ? ["o.STATUS = 'I'", {}] : null),
	},
	ordenacoes: { codigo: 'o.CODIGO', descricao: 'o.DESCRICAO', nome_colaborador: 'v.NOME', ativo: 'o.STATUS', qtd_recursos: 'qtd_recursos' },
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'o.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'o.DESCRICAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: "IF(o.STATUS = 'I', 'N', 'S')" },
		colaborador: { rotulo: 'Nome do colaborador', grupo: 'Colaborador', tipo: 'texto', sql: 'IF(o.OPERADOR > 0, v.NOME, NULL)' },
		tem_colaborador: { rotulo: 'Ligado a um colaborador', grupo: 'Colaborador', tipo: 'sn', sql: "IF(o.OPERADOR > 0, 'S', 'N')" },
		get qtd_recursos() { return { rotulo: 'Recursos que usam o operador', grupo: 'Uso', tipo: 'numero', sql: QTD_RECURSOS() }; },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Operador', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		colaborador: { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'texto', padrao: true, dado: 'nome_colaborador', ordem: 'nome_colaborador' },
		qtd_recursos: { rotulo: 'Recursos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_recursos', ordem: 'qtd_recursos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Sem colaborador ligado', definicao: { op: 'E', itens: [{ campo: 'tem_colaborador', operador: 'nao' }] } },
		{ nome: 'Sem recurso', definicao: { op: 'E', itens: [{ campo: 'qtd_recursos', operador: 'igual', valor: 0 }] } },
	],

	async montar(body, { v }) {
		return {
			dados: {
				DESCRICAO: v.texto('descricao', 'a descrição', { max: 150, obrigatorio: true }),
				STATUS: body.ativo === 'N' ? 'I' : 'A',
				OPERADOR: await v.vinculo('operador', 'o colaborador', `SELECT CODIGO FROM ${PUBLICO}.cad_vend WHERE CODIGO = :codigo`),
			},
		};
	},

	usos: () => [
		{ nome: 'recurso(s) do tipo operador', sql: contar(`${PRODUCAO}.recursos`, "TIPO = 'O' AND COD_TIPO = :codigo") },
	],
	rotulos: { descricao: 'Descrição', ativo: 'Situação', operador: 'Colaborador' },
	paraLog: (r) => ({ descricao: r.descricao, ativo: SITUACOES[r.status] || 'Ativo', operador: comNome(r.operador, r.nome_colaborador) }),
	descricao: (r) => r.descricao,
};
